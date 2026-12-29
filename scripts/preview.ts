import path from "node:path";

import { newDb } from "pg-mem";
import type { Pool } from "pg";

import { ControlService } from "../src/control/control-service.js";
import { AllowDomainRepository } from "../src/db/allow-domain-repository.js";
import { AuditRepository } from "../src/db/audit-repository.js";
import { runMigrations } from "../src/db/migrations.js";
import { RuleRepository } from "../src/db/rule-repository.js";
import { ServiceDomainRepository } from "../src/db/service-domain-repository.js";
import { SyncRepository } from "../src/db/sync-repository.js";
import { UsageRepository } from "../src/db/usage-repository.js";
import { createApp } from "../src/http/app.js";
import { CatalogService } from "../src/integrations/catalog-service.js";
import { RemoteStateCache } from "../src/integrations/remote-state.js";
import { AllowExceptions } from "../src/worker/allow-exceptions.js";
import { PolicyReconciler } from "../src/worker/policy-reconciler.js";
import { FakeNextDns } from "./fake-nextdns.js";

const port = Number(process.env.PREVIEW_PORT ?? 3100);
const database = newDb();
const adapter = database.adapters.createPg();
const pool = new adapter.Pool() as Pool;
await runMigrations(pool);
const rules = new RuleRepository(pool);
const usage = new UsageRepository(pool);
const sync = new SyncRepository(pool);
await sync.markHealthy({ lastEventId: null, lastEventAt: new Date() });
const adminId = "11111111-1111-4111-8111-111111111111";
const session = {
  accessToken: "preview-access",
  refreshToken: "preview-refresh",
  expiresIn: 3600,
  userId: adminId,
  email: "admin@example.com",
};
const catalog = new CatalogService({
  pool,
  refreshHours: Number.POSITIVE_INFINITY,
  fetcher: async () => new Response("offline", { status: 503 }),
});

const nextDns = new FakeNextDns();
const serviceDomains = new ServiceDomainRepository(pool);
const allowDomains = new AllowDomainRepository(pool);
const remote = new RemoteStateCache(nextDns);
const reconciler = new PolicyReconciler({
  ruleRepository: rules,
  usageRepository: usage,
  syncRepository: sync,
  nextDns,
  serviceDomains,
  getServiceDomains: async () =>
    new Map(
      (await catalog.getCatalog()).services.map((service) => [service.id, service.blockingEntries]),
    ),
  allowExceptions: new AllowExceptions(allowDomains, nextDns),
  getRemoteCategories: async () => (await remote.get())?.categories ?? null,
  timezone: "America/Sao_Paulo",
  logFailureGraceMinutes: 30,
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
const app = createApp({
  production: false,
  publicBaseUrl: `http://127.0.0.1:${port}`,
  auth: {
    login: async () => session,
    refresh: async () => session,
    logout: async () => undefined,
    getUser: async () => ({ id: adminId, email: session.email }),
  },
  rules,
  usage,
  sync,
  audit: new AuditRepository(pool),
  catalog,
  reconciler,
  nextDns,
  controls,
  version: "preview",
  syncNow: async () => undefined,
  staticDirectory: path.join(process.cwd(), "dist", "web"),
});
app.listen(port, "127.0.0.1", () => process.stdout.write(`Preview em http://127.0.0.1:${port}\n`));
