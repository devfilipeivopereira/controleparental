import path from "node:path";

import { AuditRepository } from "./db/audit-repository.js";
import { runMigrations } from "./db/migrations.js";
import { createPool } from "./db/pool.js";
import { RuleRepository } from "./db/rule-repository.js";
import { ServiceDomainRepository } from "./db/service-domain-repository.js";
import { SyncRepository } from "./db/sync-repository.js";
import { UsageRepository } from "./db/usage-repository.js";
import { loadConfig } from "./config/config.js";
import { createApp } from "./http/app.js";
import { CatalogService } from "./integrations/catalog-service.js";
import { NextDnsClient } from "./integrations/nextdns-client.js";
import { SupabaseAuthClient } from "./integrations/supabase-auth.js";
import { NextDnsLogIngestor } from "./worker/log-ingestor.js";
import { PolicyReconciler } from "./worker/policy-reconciler.js";

async function main(): Promise<void> {
  const config = await loadConfig();
  const pool = createPool(config.database);
  await pool.query("SELECT 1");
  await runMigrations(pool, path.join(process.cwd(), "migrations"));

  const rules = new RuleRepository(pool);
  const usage = new UsageRepository(pool);
  const sync = new SyncRepository(pool);
  const serviceDomains = new ServiceDomainRepository(pool);
  const audit = new AuditRepository(pool);
  const nextDns = new NextDnsClient({
    apiKey: config.nextdns.apiKey,
    profileId: config.nextdns.profileId,
  });
  const auth = new SupabaseAuthClient({
    baseUrl: config.supabase.url,
    anonKey: config.supabase.anonKey,
    adminUserId: config.supabase.adminUserId,
  });
  const catalog = new CatalogService({
    pool,
    refreshHours: config.catalogRefreshHours,
  });
  const reconciler = new PolicyReconciler({
    ruleRepository: rules,
    usageRepository: usage,
    syncRepository: sync,
    nextDns,
    serviceDomains,
    getServiceDomains: async () => {
      const current = await catalog.getCatalog();
      return new Map(
        current.services.map((service) => [service.id, service.blockingEntries]),
      );
    },
    timezone: config.timezone,
    logFailureGraceMinutes: config.logFailureGraceMinutes,
  });
  const ingestor = new NextDnsLogIngestor({
    source: nextDns,
    ruleRepository: rules,
    usageRepository: usage,
    syncRepository: sync,
    getServiceDomains: async () => {
      const current = await catalog.getCatalog();
      return new Map(current.services.map((service) => [service.id, service.domains]));
    },
    timezone: config.timezone,
  });

  let manualSync: Promise<void> | null = null;
  const syncNow = async (): Promise<void> => {
    if (!manualSync) {
      manualSync = (async () => {
        await ingestor.backfill();
        await reconciler.reconcile(new Date(), { forceDrift: true });
      })().finally(() => {
        manualSync = null;
      });
    }
    await manualSync;
  };

  const app = createApp({
    production: config.nodeEnv === "production",
    publicBaseUrl: config.publicBaseUrl,
    auth,
    rules,
    usage,
    sync,
    audit,
    catalog,
    reconciler,
    nextDns,
    syncNow,
    staticDirectory: path.join(process.cwd(), "dist", "web"),
  });
  const server = app.listen(config.port, "0.0.0.0", () => {
    process.stdout.write(`Controle parental disponível na porta ${config.port}\n`);
  });

  const abortController = new AbortController();
  void ingestor.run(abortController.signal);
  const reconcileTimer = setInterval(() => void reconciler.reconcile(), 60_000);
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    void usage.purge(new Date(now - 30 * 86_400_000), new Date(now - 90 * 86_400_000));
  }, 6 * 60 * 60_000);

  const shutdown = async (): Promise<void> => {
    abortController.abort();
    clearInterval(reconcileTimer);
    clearInterval(cleanupTimer);
    server.close();
    await pool.end();
  };
  process.once("SIGTERM", () => void shutdown());
  process.once("SIGINT", () => void shutdown());
}

main().catch((error: unknown) => {
  process.stderr.write(`Falha ao iniciar: ${error instanceof Error ? error.message : "erro desconhecido"}\n`);
  process.exitCode = 1;
});
