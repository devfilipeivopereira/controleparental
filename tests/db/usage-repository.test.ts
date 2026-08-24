import { newDb } from "pg-mem";
import type { Pool } from "pg";
import { beforeEach, describe, expect, test } from "vitest";
import { runMigrations } from "../../src/db/migrations.js";
import { RuleRepository } from "../../src/db/rule-repository.js";
import { UsageRepository } from "../../src/db/usage-repository.js";

let pool: Pool;
let usage: UsageRepository;
let ruleId: string;
let targetId: string;

beforeEach(async () => {
  const database = newDb();
  const adapter = database.adapters.createPg();
  pool = new adapter.Pool() as Pool;
  await runMigrations(pool);
  const rule = await new RuleRepository(pool).create(
    {
      name: "Netflix",
      enabled: true,
      scheduleEnabled: false,
      quotaEnabled: true,
      targets: [{ kind: "service", id: "netflix" }],
      days: Array.from({ length: 7 }, (_, index) => ({
        weekday: index + 1,
        quotaMinutes: 60,
        windows: [],
      })),
    },
    "11111111-1111-4111-8111-111111111111",
  );
  ruleId = rule.id;
  targetId = rule.targets[0]!.recordId;
  usage = new UsageRepository(pool);
});

describe("UsageRepository", () => {
  test("deduplicates events and activity minutes", async () => {
    const event = {
      fingerprint: "same-event",
      ruleId,
      targetId,
      eventAt: new Date("2026-08-24T13:00:00Z"),
      domain: "netflix.com",
      rootDomain: "netflix.com",
      status: "default",
      reasons: [],
      timezone: "America/Sao_Paulo",
      activityWindowMinutes: 5,
    };
    await usage.recordMatchedEvent(event);
    await usage.recordMatchedEvent(event);

    expect(await usage.countUsageMinutes(ruleId, "2026-08-24")).toBe(5);
    expect((await usage.listHistory({ ruleId, limit: 10, offset: 0 })).items).toHaveLength(1);
  });

  test("keeps blocked events in history without consuming quota", async () => {
    await usage.recordMatchedEvent({
      fingerprint: "blocked-event",
      ruleId,
      targetId,
      eventAt: new Date("2026-08-24T13:00:00Z"),
      domain: "netflix.com",
      rootDomain: "netflix.com",
      status: "blocked",
      reasons: [{ id: "denylist", name: "Denylist" }],
      timezone: "America/Sao_Paulo",
      activityWindowMinutes: 5,
    });

    expect(await usage.countUsageMinutes(ruleId, "2026-08-24")).toBe(0);
    expect((await usage.listHistory({ ruleId, status: "blocked", limit: 10, offset: 0 })).items[0])
      .toEqual(expect.objectContaining({ domain: "netflix.com", status: "blocked" }));
  });
});
