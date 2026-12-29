import { newDb } from "pg-mem";
import type { Pool } from "pg";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { runMigrations } from "../../src/db/migrations.js";
import { RuleRepository } from "../../src/db/rule-repository.js";
import { ServiceDomainRepository } from "../../src/db/service-domain-repository.js";
import { SyncRepository } from "../../src/db/sync-repository.js";
import { UsageRepository } from "../../src/db/usage-repository.js";
import { PolicyReconciler } from "../../src/worker/policy-reconciler.js";
import {
  managedTargetKey,
  type ManagedTargetStateRequest,
} from "../../src/integrations/nextdns-client.js";

let pool: Pool;
let rules: RuleRepository;
let sync: SyncRepository;
let usage: UsageRepository;
let serviceDomains: ServiceDomainRepository;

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
  serviceDomains = new ServiceDomainRepository(pool);
});

function successfulBatch(requests: ManagedTargetStateRequest[]) {
  return new Map(
    requests.map((request) => [
      managedTargetKey(request),
      {
        changed: true,
        created: request.active,
        removed: Boolean(request.remove),
      },
    ]),
  );
}

describe("PolicyReconciler", () => {
  test("blocks a service through the native control and every broad domain", async () => {
    const rule = await rules.create(input, "11111111-1111-4111-8111-111111111111");
    await sync.markHealthy({ lastEventId: "stream", lastEventAt: new Date("2026-08-24T15:00:00Z") });
    await pool.query(
      "INSERT INTO parental_control.usage_minutes (rule_id, local_date, minute) VALUES ($1, $2, $3)",
      [rule.id, "2026-08-24", 600],
    );
    const syncTargetStates = vi.fn(async (requests: ManagedTargetStateRequest[]) =>
      successfulBatch(requests),
    );
    const reconciler = new PolicyReconciler({
      ruleRepository: rules,
      usageRepository: usage,
      syncRepository: sync,
      serviceDomains,
      getServiceDomains: async () =>
        new Map([
          [
            "youtube",
            [
              { domain: "youtube.com", source: "official" as const },
              { domain: "googlevideo.com", source: "official" as const },
              { domain: "ggpht.com", source: "supplemental" as const },
            ],
          ],
        ]),
      nextDns: { setTargetState: vi.fn().mockResolvedValue(false), syncTargetStates },
      timezone: "America/Sao_Paulo",
      logFailureGraceMinutes: 30,
    });

    const statuses = await reconciler.reconcile(new Date("2026-08-24T15:01:00Z"));

    expect(syncTargetStates).toHaveBeenCalledTimes(1);
    expect(syncTargetStates).toHaveBeenCalledWith(
      expect.arrayContaining([
        { kind: "service", id: "youtube", active: true },
        { kind: "domain", id: "youtube.com", active: true },
        { kind: "domain", id: "googlevideo.com", active: true },
        { kind: "domain", id: "ggpht.com", active: true },
      ]),
    );
    expect(await serviceDomains.listEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ domain: "youtube.com", lastAppliedActive: true }),
        expect.objectContaining({ domain: "googlevideo.com", lastAppliedActive: true }),
        expect.objectContaining({ domain: "ggpht.com", lastAppliedActive: true }),
      ]),
    );
    expect(statuses[0]?.appliedState).toBe("blocked");
    await reconciler.reconcile(new Date("2026-08-24T15:02:00Z"));
    expect(syncTargetStates).toHaveBeenCalledTimes(1);
  });

  test("aggregates a shared service domain into one blocking request", async () => {
    const youtube = await rules.create(
      {
        ...input,
        name: "YouTube",
        scheduleEnabled: true,
        quotaEnabled: false,
        days: input.days.map((day) => ({ ...day, quotaMinutes: null })),
      },
      "11111111-1111-4111-8111-111111111111",
    );
    await rules.create(
      {
        ...input,
        name: "Messenger",
        scheduleEnabled: true,
        quotaEnabled: false,
        targets: [{ kind: "service" as const, id: "messenger" }],
        days: input.days.map((day) => ({ ...day, quotaMinutes: null })),
      },
      "11111111-1111-4111-8111-111111111111",
    );
    await rules.setOverride(youtube.id, {
      mode: "block",
      expiresAt: new Date("2026-08-24T16:00:00Z"),
      createdBy: "11111111-1111-4111-8111-111111111111",
    });
    const syncTargetStates = vi.fn(async (requests: ManagedTargetStateRequest[]) =>
      successfulBatch(requests),
    );
    const shared = [{ domain: "facebook.net", source: "supplemental" as const }];
    const reconciler = new PolicyReconciler({
      ruleRepository: rules,
      usageRepository: usage,
      syncRepository: sync,
      serviceDomains,
      getServiceDomains: async () =>
        new Map([
          ["youtube", shared],
          ["messenger", shared],
        ]),
      nextDns: { setTargetState: vi.fn().mockResolvedValue(false), syncTargetStates },
      timezone: "America/Sao_Paulo",
      logFailureGraceMinutes: 30,
    });

    await reconciler.reconcile(new Date("2026-08-24T15:01:00Z"));

    const domainRequests = syncTargetStates.mock.calls[0]![0].filter(
      (request) => request.kind === "domain" && request.id === "facebook.net",
    );
    expect(domainRequests).toEqual([{ kind: "domain", id: "facebook.net", active: true }]);
  });

  test("cleans panel-created orphan domains after deleting the service rule", async () => {
    const rule = await rules.create(
      {
        ...input,
        scheduleEnabled: true,
        quotaEnabled: false,
        days: input.days.map((day) => ({ ...day, quotaMinutes: null })),
      },
      "11111111-1111-4111-8111-111111111111",
    );
    await serviceDomains.replaceClaims(rule.targets[0]!.recordId, "youtube", [
      { domain: "youtube.com", source: "official" },
    ]);
    await serviceDomains.markApplied("youtube.com", true, true);
    await rules.remove(rule.id, "11111111-1111-4111-8111-111111111111");
    const syncTargetStates = vi.fn(async (requests: ManagedTargetStateRequest[]) =>
      successfulBatch(requests),
    );
    const reconciler = new PolicyReconciler({
      ruleRepository: rules,
      usageRepository: usage,
      syncRepository: sync,
      serviceDomains,
      getServiceDomains: async () => new Map(),
      nextDns: { setTargetState: vi.fn().mockResolvedValue(false), syncTargetStates },
      timezone: "America/Sao_Paulo",
      logFailureGraceMinutes: 30,
    });

    await reconciler.reconcile(new Date("2026-08-24T15:01:00Z"));

    expect(syncTargetStates).toHaveBeenCalledWith([
      { kind: "domain", id: "youtube.com", active: false, remove: true },
    ]);
    expect(await serviceDomains.listEntries()).toEqual([]);
  });

  test("reports a partial broad-domain failure as an application error", async () => {
    const rule = await rules.create(input, "11111111-1111-4111-8111-111111111111");
    await sync.markHealthy({ lastEventId: "stream", lastEventAt: new Date("2026-08-24T15:00:00Z") });
    await pool.query(
      "INSERT INTO parental_control.usage_minutes (rule_id, local_date, minute) VALUES ($1, $2, $3)",
      [rule.id, "2026-08-24", 600],
    );
    const syncTargetStates = vi.fn(async (requests: ManagedTargetStateRequest[]) => {
      const results = successfulBatch(requests);
      results.set("domain:googlevideo.com", {
        changed: false,
        created: false,
        removed: false,
        error: new Error("invalid domain"),
      });
      return results;
    });
    const reconciler = new PolicyReconciler({
      ruleRepository: rules,
      usageRepository: usage,
      syncRepository: sync,
      serviceDomains,
      getServiceDomains: async () =>
        new Map([
          [
            "youtube",
            [
              { domain: "youtube.com", source: "official" as const },
              { domain: "googlevideo.com", source: "official" as const },
            ],
          ],
        ]),
      nextDns: { setTargetState: vi.fn().mockResolvedValue(false), syncTargetStates },
      timezone: "America/Sao_Paulo",
      logFailureGraceMinutes: 30,
    });

    const statuses = await reconciler.reconcile(new Date("2026-08-24T15:01:00Z"));

    expect(statuses[0]?.appliedState).toBe("error");
    expect(await serviceDomains.listEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ domain: "googlevideo.com", lastError: "invalid domain" }),
      ]),
    );
  });

  test("removes panel-created broad domains while a service rule is disabled", async () => {
    const rule = await rules.create(
      {
        ...input,
        enabled: false,
        quotaEnabled: false,
        days: input.days.map((day) => ({ ...day, quotaMinutes: null })),
      },
      "11111111-1111-4111-8111-111111111111",
    );
    const targetId = rule.targets[0]!.recordId;
    await serviceDomains.replaceClaims(targetId, "youtube", [
      { domain: "youtube.com", source: "official" },
    ]);
    await serviceDomains.markApplied("youtube.com", false, true);
    const syncTargetStates = vi.fn(async (requests: ManagedTargetStateRequest[]) =>
      successfulBatch(requests),
    );
    const reconciler = new PolicyReconciler({
      ruleRepository: rules,
      usageRepository: usage,
      syncRepository: sync,
      serviceDomains,
      getServiceDomains: async () =>
        new Map([
          ["youtube", [{ domain: "youtube.com", source: "official" as const }]],
        ]),
      nextDns: { setTargetState: vi.fn().mockResolvedValue(false), syncTargetStates },
      timezone: "America/Sao_Paulo",
      logFailureGraceMinutes: 30,
    });

    await reconciler.reconcile(new Date("2026-08-24T15:01:00Z"));

    expect(syncTargetStates).toHaveBeenCalledWith(
      expect.arrayContaining([
        { kind: "domain", id: "youtube.com", active: false, remove: true },
      ]),
    );
    expect(await serviceDomains.listEntries()).toEqual([
      expect.objectContaining({
        domain: "youtube.com",
        targetIds: [targetId],
        createdByPanel: false,
        lastAppliedActive: false,
      }),
    ]);
  });

  test("does not remove an orphaned service domain still required by a custom-domain rule", async () => {
    const serviceRule = await rules.create(
      {
        ...input,
        quotaEnabled: false,
        days: input.days.map((day) => ({ ...day, quotaMinutes: null })),
      },
      "11111111-1111-4111-8111-111111111111",
    );
    const domainRule = await rules.create(
      {
        ...input,
        name: "YouTube por domínio",
        quotaEnabled: false,
        targets: [{ kind: "domain" as const, id: "youtube.com" }],
        days: input.days.map((day) => ({ ...day, quotaMinutes: null })),
      },
      "11111111-1111-4111-8111-111111111111",
    );
    await rules.setOverride(domainRule.id, {
      mode: "block",
      expiresAt: new Date("2026-08-24T16:00:00Z"),
      createdBy: "11111111-1111-4111-8111-111111111111",
    });
    await serviceDomains.replaceClaims(serviceRule.targets[0]!.recordId, "youtube", [
      { domain: "youtube.com", source: "official" },
    ]);
    await serviceDomains.markApplied("youtube.com", true, true);
    await rules.markTargetApplied(domainRule.targets[0]!.recordId, true, true);
    await rules.remove(serviceRule.id, "11111111-1111-4111-8111-111111111111");
    const syncTargetStates = vi.fn(async (requests: ManagedTargetStateRequest[]) =>
      successfulBatch(requests),
    );
    const reconciler = new PolicyReconciler({
      ruleRepository: rules,
      usageRepository: usage,
      syncRepository: sync,
      serviceDomains,
      getServiceDomains: async () => new Map(),
      nextDns: { setTargetState: vi.fn().mockResolvedValue(false), syncTargetStates },
      timezone: "America/Sao_Paulo",
      logFailureGraceMinutes: 30,
    });

    await reconciler.reconcile(new Date("2026-08-24T15:01:00Z"));

    expect(syncTargetStates).not.toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ kind: "domain", id: "youtube.com", remove: true }),
      ]),
    );
    expect(await serviceDomains.listEntries()).toEqual([
      expect.objectContaining({
        domain: "youtube.com",
        createdByPanel: true,
        lastAppliedActive: true,
      }),
    ]);
  });

  test("transfers a queued custom-domain release to a service claim without deleting it", async () => {
    const serviceRule = await rules.create(
      {
        ...input,
        quotaEnabled: false,
        days: input.days.map((day) => ({ ...day, quotaMinutes: null })),
      },
      "11111111-1111-4111-8111-111111111111",
    );
    // A fila de liberação grava now() real; a reconciliação precisa acontecer depois disso.
    const reconcileAt = new Date(Date.now() + 60_000);
    await rules.setOverride(serviceRule.id, {
      mode: "block",
      expiresAt: new Date(reconcileAt.getTime() + 24 * 60 * 60_000),
      createdBy: "11111111-1111-4111-8111-111111111111",
    });
    const domainRule = await rules.create(
      {
        ...input,
        name: "YouTube por domínio",
        quotaEnabled: false,
        targets: [{ kind: "domain" as const, id: "youtube.com" }],
        days: input.days.map((day) => ({ ...day, quotaMinutes: null })),
      },
      "11111111-1111-4111-8111-111111111111",
    );
    await serviceDomains.replaceClaims(serviceRule.targets[0]!.recordId, "youtube", [
      { domain: "youtube.com", source: "official" },
    ]);
    await serviceDomains.markApplied("youtube.com", true, false);
    await rules.markTargetApplied(serviceRule.targets[0]!.recordId, true, false);
    await rules.markTargetApplied(domainRule.targets[0]!.recordId, true, true);
    await rules.remove(domainRule.id, "11111111-1111-4111-8111-111111111111");
    const removeCreatedDomain = vi.fn().mockResolvedValue(undefined);
    const reconciler = new PolicyReconciler({
      ruleRepository: rules,
      usageRepository: usage,
      syncRepository: sync,
      serviceDomains,
      getServiceDomains: async () =>
        new Map([
          ["youtube", [{ domain: "youtube.com", source: "official" as const }]],
        ]),
      nextDns: {
        setTargetState: vi.fn().mockResolvedValue(false),
        removeCreatedDomain,
        syncTargetStates: vi.fn(async (requests: ManagedTargetStateRequest[]) =>
          successfulBatch(requests),
        ),
      },
      timezone: "America/Sao_Paulo",
      logFailureGraceMinutes: 30,
    });

    await reconciler.reconcile(reconcileAt);

    expect(removeCreatedDomain).not.toHaveBeenCalled();
    expect(await rules.listPendingTargetReleases(new Date("2030-01-01T00:00:00Z"))).toEqual([]);
    expect(await serviceDomains.listEntries()).toEqual([
      expect.objectContaining({ domain: "youtube.com", createdByPanel: true }),
    ]);
  });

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
    // A janela liberada termina às 23:59; nesse minuto a regra bloquearia de verdade.
    let oneHourLater = new Date(Date.now() + 60 * 60_000);
    if (oneHourLater.toISOString().slice(14, 16) === "59") {
      oneHourLater = new Date(oneHourLater.getTime() - 2 * 60_000);
    }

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

  test("never overlaps runs and coalesces requests made during a run", async () => {
    await rules.create(
      { ...input, quotaEnabled: false, days: input.days.map((day) => ({ ...day, quotaMinutes: null })) },
      "11111111-1111-4111-8111-111111111111",
    );
    let active = 0;
    let maxActive = 0;
    let runs = 0;
    let release!: () => void;
    const firstRunGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const syncTargetStates = vi.fn(async (requests: ManagedTargetStateRequest[]) => {
      runs += 1;
      active += 1;
      maxActive = Math.max(maxActive, active);
      if (runs === 1) await firstRunGate;
      active -= 1;
      return successfulBatch(requests);
    });
    const reconciler = new PolicyReconciler({
      ruleRepository: rules,
      usageRepository: usage,
      syncRepository: sync,
      serviceDomains,
      getServiceDomains: async () =>
        new Map([["youtube", [{ domain: "youtube.com", source: "official" as const }]]]),
      nextDns: { setTargetState: vi.fn().mockResolvedValue(false), syncTargetStates },
      timezone: "America/Sao_Paulo",
      logFailureGraceMinutes: 30,
    });

    const first = reconciler.reconcile(undefined, { forceDrift: true });
    await vi.waitFor(() => expect(runs).toBe(1));
    const queued = [
      reconciler.reconcile(undefined, { forceDrift: true }),
      reconciler.reconcile(undefined, { forceDrift: true }),
      reconciler.reconcile(undefined, { forceDrift: true }),
    ];
    release();
    await Promise.all([first, ...queued]);

    expect(maxActive).toBe(1);
    expect(runs).toBe(2);
  });
});
