import { readFileSync } from "node:fs";
import path from "node:path";

import type pg from "pg";

import { ControlService } from "./control/control-service.js";
import { AllowDomainRepository } from "./db/allow-domain-repository.js";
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
import { RemoteStateCache } from "./integrations/remote-state.js";
import { SupabaseAuthClient } from "./integrations/supabase-auth.js";
import { errorMessage, logger, sleep } from "./logger.js";
import { AllowExceptions } from "./worker/allow-exceptions.js";
import { NextDnsLogIngestor } from "./worker/log-ingestor.js";
import { PolicyReconciler } from "./worker/policy-reconciler.js";

function readVersion(): string {
  try {
    const manifest = JSON.parse(
      readFileSync(path.join(process.cwd(), "package.json"), "utf8"),
    ) as { version?: unknown };
    return typeof manifest.version === "string" ? manifest.version : "desconhecida";
  } catch {
    return "desconhecida";
  }
}

const VERSION = readVersion();

/** Aguarda o PostgreSQL ficar disponível (ex.: Supabase reiniciando junto com o host). */
async function prepareDatabase(pool: pg.Pool): Promise<void> {
  const maxAttempts = 12;
  for (let attempt = 1; ; attempt += 1) {
    try {
      await pool.query("SELECT 1");
      await runMigrations(pool, path.join(process.cwd(), "migrations"));
      return;
    } catch (error) {
      if (attempt >= maxAttempts) throw error;
      const delayMs = Math.min(5_000 * attempt, 15_000);
      logger.warn("Banco indisponível na inicialização; nova tentativa", {
        attempt,
        delayMs,
        error,
      });
      await sleep(delayMs);
    }
  }
}

/** Executa um job periódico sem sobreposição e sem deixar rejeições escaparem. */
function every(name: string, intervalMs: number, job: () => Promise<unknown>): NodeJS.Timeout {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    job()
      .catch((error: unknown) => {
        logger.throttled(`job:${name}`, 5 * 60_000, "warn", `Falha no job ${name}`, { error });
      })
      .finally(() => {
        running = false;
      });
  }, intervalMs);
  timer.unref();
  return timer;
}

async function main(): Promise<void> {
  process.on("unhandledRejection", (reason) => {
    logger.error("Promessa rejeitada sem tratamento", { error: reason });
  });
  process.on("uncaughtException", (error) => {
    logger.error("Exceção não tratada; encerrando para o Swarm recriar a task", { error });
    process.exit(1);
  });

  const config = await loadConfig();
  const pool = createPool(config.database, (error) => {
    logger.throttled("pg-idle", 60_000, "warn", "Conexão ociosa com o banco foi encerrada", {
      error,
    });
  });
  await prepareDatabase(pool);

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
  const allowDomains = new AllowDomainRepository(pool);
  const remote = new RemoteStateCache(nextDns, 60_000, (error) => {
    logger.throttled("remote-state", 60_000, "warn", "Não foi possível ler o perfil NextDNS", {
      error,
    });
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
    allowExceptions: new AllowExceptions(allowDomains, nextDns),
    getRemoteCategories: async () => (await remote.get(5 * 60_000))?.categories ?? null,
    timezone: config.timezone,
    logFailureGraceMinutes: config.logFailureGraceMinutes,
  });
  const controls = new ControlService({
    rules,
    sync,
    serviceDomains,
    allowDomains,
    catalog,
    reconciler,
    remote,
    nextDns,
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
        remote.invalidate();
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
    controls,
    version: VERSION,
    staticDirectory: path.join(process.cwd(), "dist", "web"),
  });
  const server = app.listen(config.port, "0.0.0.0", () => {
    logger.info("Controle parental disponível", { port: config.port, version: VERSION });
  });
  // O Traefik reaproveita conexões ociosas por até 90 s. Se o Node fechar antes (padrão 5 s),
  // a requisição que chega nessa janela recebe 502 intermitente.
  server.keepAliveTimeout = 95_000;
  server.headersTimeout = 96_000;
  server.requestTimeout = 120_000;

  const abortController = new AbortController();
  const ingestorDone = ingestor.run(abortController.signal).catch((error: unknown) => {
    logger.error("Coletor de logs encerrado inesperadamente", { error });
  });
  const reconcile = () => reconciler.reconcile();
  const initialReconcile = setTimeout(() => {
    reconcile().catch((error: unknown) => {
      logger.warn("Falha na reconciliação inicial", { error });
    });
  }, 5_000);
  initialReconcile.unref();
  const timers = [
    every("reconcile", 60_000, reconcile),
    every("purge", 6 * 60 * 60_000, async () => {
      const now = Date.now();
      await usage.purge(new Date(now - 30 * 86_400_000), new Date(now - 90 * 86_400_000));
    }),
  ];

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info("Encerrando", { signal });
    const forceExit = setTimeout(() => {
      logger.warn("Encerramento excedeu o prazo; saindo mesmo assim");
      process.exit(0);
    }, 8_000);
    forceExit.unref();
    abortController.abort();
    clearTimeout(initialReconcile);
    for (const timer of timers) clearInterval(timer);
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeIdleConnections();
    });
    await ingestorDone;
    await pool.end().catch(() => undefined);
    process.exit(0);
  };
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  process.once("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((error: unknown) => {
  logger.error("Falha ao iniciar", { error: errorMessage(error) });
  // Sai de imediato (o Swarm recria a task) em vez de esperar handles pendentes.
  process.exit(1);
});
