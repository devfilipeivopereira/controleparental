import path from "node:path";

import { newDb } from "pg-mem";
import type { Pool } from "pg";

import { AuditRepository } from "../src/db/audit-repository.js";
import { runMigrations } from "../src/db/migrations.js";
import { RuleRepository } from "../src/db/rule-repository.js";
import { SyncRepository } from "../src/db/sync-repository.js";
import { UsageRepository } from "../src/db/usage-repository.js";
import { createApp } from "../src/http/app.js";
import { CatalogService } from "../src/integrations/catalog-service.js";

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
const readStatuses = async () =>
  (await rules.list()).map((rule) => {
    const override = rule.override && rule.override.expiresAt > new Date() ? rule.override : null;
    const continuousBlock = !rule.scheduleEnabled && !rule.quotaEnabled;
    const blocked = override ? override.mode === "block" : continuousBlock;
    return {
      ruleId: rule.id,
      name: rule.name,
      decision: blocked ? ("blocked" as const) : ("allowed" as const),
      reason: override
        ? blocked
          ? ("override_block" as const)
          : ("override_allow" as const)
        : continuousBlock
          ? ("always_blocked" as const)
        : ("allowed" as const),
      usedMinutes: 0,
      limitMinutes: rule.quotaEnabled ? (rule.days[0]?.quotaMinutes ?? null) : null,
      nextTransitionAt: null,
      appliedState: blocked ? ("blocked" as const) : ("allowed" as const),
      syncHealth: "initializing" as const,
    };
  });
const app = createApp({
  production: false,
  publicBaseUrl: "http://127.0.0.1:3100",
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
  reconciler: {
    getStatuses: readStatuses,
    reconcile: readStatuses,
    releaseTargets: async () => undefined,
  },
  nextDns: { getProfile: async () => ({ id: "preview" }) },
  syncNow: async () => undefined,
  staticDirectory: path.join(process.cwd(), "dist", "web"),
});
app.listen(3100, "127.0.0.1", () => process.stdout.write("Preview em http://127.0.0.1:3100\n"));
