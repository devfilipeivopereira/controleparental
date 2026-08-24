import { newDb } from "pg-mem";
import type { Pool } from "pg";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { runMigrations } from "../../src/db/migrations.js";
import { RuleRepository } from "../../src/db/rule-repository.js";
import { SyncRepository } from "../../src/db/sync-repository.js";
import { UsageRepository } from "../../src/db/usage-repository.js";
import { PolicyReconciler } from "../../src/worker/policy-reconciler.js";

let pool: Pool;
let rules: RuleRepository;
let sync: SyncRepository;
let usage: UsageRepository;

const input = {
  name: "YouTube",
  enabled: true,
  scheduleEnabled: true,
  quotaEnabled: true,
  targets: [{ kind: "service" as const, id: "youtube" }],
  days: Array.from({ length: 7 }, (_, index) => ({
    weekday: index + 1,
    quotaMinutes: 1,
    windows: [{ start: "00:00", end: "23:59" }],
  })),
};

beforeEach(async () => {
  const database = newDb();
  const adapter = database.adapters.createPg();
  pool = new adapter.Pool() as Pool;
  await runMigrations(pool);
  rules = new RuleRepository(pool);
  sync = new SyncRepository(pool);
  usage = new UsageRepository(pool);
});

describe("PolicyReconciler", () => {
  test("applies a quota block and reports the dashboard status", async () => {
    const rule = await rules.create(input, "11111111-1111-4111-8111-111111111111");
    await sync.markHealthy({ lastEventId: "stream", lastEventAt: new Date("2026-08-24T15:00:00Z") });
    await pool.query(
      "INSERT INTO parental_control.usage_minutes (rule_id, local_date, minute) VALUES ($1, $2, $3)",
      [rule.id, "2026-08-24", 600],
    );
    const setTargetState = vi.fn().mockResolvedValue(true);
    const reconciler = new PolicyReconciler({
      ruleRepository: rules,
      usageRepository: usage,
      syncRepository: sync,
      nextDns: { setTargetState },
      timezone: "America/Sao_Paulo",
      logFailureGraceMinutes: 30,
    });

    const statuses = await reconciler.reconcile(new Date("2026-08-24T15:01:00Z"));

    expect(statuses[0]).toEqual(
      expect.objectContaining({ decision: "blocked", reason: "quota_exhausted", usedMinutes: 1, limitMinutes: 1 }),
    );
    expect(setTargetState).toHaveBeenCalledWith({ kind: "service", id: "youtube" }, true);
    expect((await rules.getById(rule.id))?.targets[0]?.lastAppliedActive).toBe(true);
    await reconciler.reconcile(new Date("2026-08-24T15:02:00Z"));
    expect(setTargetState).toHaveBeenCalledTimes(1);
  });

  test("fails closed for quota rules after the log grace period", async () => {
    const rule = await rules.create(input, "11111111-1111-4111-8111-111111111111");
    await pool.query(
      "UPDATE parental_control.sync_state SET degraded_since = $1, state = 'degraded' WHERE singleton = true",
      [new Date("2026-08-24T14:30:00Z")],
    );
    const setTargetState = vi.fn().mockResolvedValue(false);
    const reconciler = new PolicyReconciler({
      ruleRepository: rules,
      usageRepository: usage,
      syncRepository: sync,
      nextDns: { setTargetState },
      timezone: "America/Sao_Paulo",
      logFailureGraceMinutes: 30,
    });

    const statuses = await reconciler.reconcile(new Date("2026-08-24T15:01:00Z"));

    expect(statuses[0]?.reason).toBe("logs_degraded");
    expect(statuses[0]?.ruleId).toBe(rule.id);
    expect(setTargetState).toHaveBeenCalledWith({ kind: "service", id: "youtube" }, true);
  });

  test("keeps a quota rule available during the initial log grace period", async () => {
    await rules.create(input, "11111111-1111-4111-8111-111111111111");
    await pool.query(
      "UPDATE parental_control.sync_state SET degraded_since = $1, state = 'degraded' WHERE singleton = true",
      [new Date("2026-08-24T14:50:00Z")],
    );
    const setTargetState = vi.fn().mockResolvedValue(false);
    const reconciler = new PolicyReconciler({
      ruleRepository: rules,
      usageRepository: usage,
      syncRepository: sync,
      nextDns: { setTargetState },
      timezone: "America/Sao_Paulo",
      logFailureGraceMinutes: 30,
    });

    const statuses = await reconciler.reconcile(new Date("2026-08-24T15:01:00Z"));
    expect(statuses[0]?.reason).toBe("allowed");
  });

  test("does not treat an old initializing row as a log outage", async () => {
    await rules.create(input, "11111111-1111-4111-8111-111111111111");
    await pool.query(
      "UPDATE parental_control.sync_state SET updated_at = $1, state = 'initializing' WHERE singleton = true",
      [new Date("2026-08-20T15:00:00Z")],
    );
    const reconciler = new PolicyReconciler({
      ruleRepository: rules,
      usageRepository: usage,
      syncRepository: sync,
      nextDns: { setTargetState: vi.fn().mockResolvedValue(false) },
      timezone: "America/Sao_Paulo",
      logFailureGraceMinutes: 30,
    });

    const statuses = await reconciler.reconcile(new Date("2026-08-24T15:01:00Z"));

    expect(statuses[0]?.reason).toBe("allowed");
  });

  test("removes a panel-created domain when its rule is disabled", async () => {
    const rule = await rules.create(
      {
        ...input,
        enabled: false,
        scheduleEnabled: true,
        quotaEnabled: false,
        targets: [{ kind: "domain" as const, id: "example.com" }],
        days: input.days.map((day) => ({ ...day, quotaMinutes: null })),
      },
      "11111111-1111-4111-8111-111111111111",
    );
    const target = rule.targets[0]!;
    await rules.markTargetApplied(target.recordId, true, true);
    const setTargetState = vi.fn().mockResolvedValue(false);
    const removeCreatedDomain = vi.fn().mockResolvedValue(undefined);
    const reconciler = new PolicyReconciler({
      ruleRepository: rules,
      usageRepository: usage,
      syncRepository: sync,
      nextDns: { setTargetState, removeCreatedDomain },
      timezone: "America/Sao_Paulo",
      logFailureGraceMinutes: 30,
    });

    await reconciler.reconcile(new Date("2026-08-24T15:01:00Z"));

    expect(removeCreatedDomain).toHaveBeenCalledWith("example.com");
    expect(setTargetState).not.toHaveBeenCalled();
    expect((await rules.getById(rule.id))?.targets[0]?.createdByPanel).toBe(false);
  });
});
