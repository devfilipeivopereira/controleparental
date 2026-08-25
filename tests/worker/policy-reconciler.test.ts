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
  test("calculates dashboard statuses without contacting NextDNS", async () => {
    await rules.create(input, "11111111-1111-4111-8111-111111111111");
    const setTargetState = vi.fn().mockResolvedValue(false);
    const reconciler = new PolicyReconciler({
      ruleRepository: rules,
      usageRepository: usage,
      syncRepository: sync,
      nextDns: { setTargetState },
      timezone: "America/Sao_Paulo",
      logFailureGraceMinutes: 30,
    });
    const method = (
      reconciler as unknown as {
        getStatuses?: (now: Date) => Promise<Array<{ appliedState: string }>>;
      }
    ).getStatuses;
    expect(method).toBeTypeOf("function");

    const statuses = await method!.call(reconciler, new Date("2026-08-24T15:01:00Z"));

    expect(statuses[0]).toEqual(expect.objectContaining({ appliedState: "pending" }));
    expect(setTargetState).not.toHaveBeenCalled();
  });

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

  test("retries a queued target release without losing it on failure", async () => {
    const rule = await rules.create(input, "11111111-1111-4111-8111-111111111111");
    await rules.remove(rule.id, "11111111-1111-4111-8111-111111111111");
    const setTargetState = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(false);
    const reconciler = new PolicyReconciler({
      ruleRepository: rules,
      usageRepository: usage,
      syncRepository: sync,
      nextDns: { setTargetState },
      timezone: "America/Sao_Paulo",
      logFailureGraceMinutes: 30,
    });
    const now = new Date();

    await reconciler.reconcile(now);

    const afterFailure = await rules.listPendingTargetReleases(
      new Date(now.getTime() + 10 * 60_000),
    );
    expect(afterFailure).toEqual([
      expect.objectContaining({ externalId: "youtube", attempts: 1, lastError: "offline" }),
    ]);
    await reconciler.reconcile(new Date(now.getTime() + 10 * 60_000));
    expect(
      await rules.listPendingTargetReleases(new Date(now.getTime() + 20 * 60_000)),
    ).toEqual([]);
    expect(setTargetState).toHaveBeenCalledTimes(2);
  });

  test("checks drift after six hours or when a manual sync forces it", async () => {
    const rule = await rules.create(
      { ...input, quotaEnabled: false, days: input.days.map((day) => ({ ...day, quotaMinutes: null })) },
      "11111111-1111-4111-8111-111111111111",
    );
    await rules.markTargetApplied(rule.targets[0]!.recordId, false, false);
    const setTargetStateDetailed = vi.fn().mockResolvedValue({ changed: false, created: false });
    const reconciler = new PolicyReconciler({
      ruleRepository: rules,
      usageRepository: usage,
      syncRepository: sync,
      nextDns: { setTargetState: vi.fn().mockResolvedValue(false), setTargetStateDetailed },
      timezone: "America/Sao_Paulo",
      logFailureGraceMinutes: 30,
    });
    const oneHourLater = new Date(Date.now() + 60 * 60_000);

    await reconciler.reconcile(oneHourLater);
    expect(setTargetStateDetailed).not.toHaveBeenCalled();
    await (
      reconciler.reconcile as unknown as (
        now: Date,
        options: { forceDrift: boolean },
      ) => Promise<unknown>
    )(oneHourLater, { forceDrift: true });
    expect(setTargetStateDetailed).toHaveBeenCalledTimes(1);
  });
});
