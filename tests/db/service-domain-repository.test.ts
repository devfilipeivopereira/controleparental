import { newDb } from "pg-mem";
import type { Pool } from "pg";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { runMigrations } from "../../src/db/migrations.js";
import { RuleRepository } from "../../src/db/rule-repository.js";
import { ServiceDomainRepository } from "../../src/db/service-domain-repository.js";

const adminId = "11111111-1111-4111-8111-111111111111";
const days = Array.from({ length: 7 }, (_, index) => ({
  weekday: index + 1,
  quotaMinutes: null,
  windows: [{ start: "00:00", end: "23:59" }],
}));

let pool: Pool;
let rules: RuleRepository;
let domains: ServiceDomainRepository;

beforeEach(async () => {
  const database = newDb();
  const adapter = database.adapters.createPg();
  pool = new adapter.Pool() as Pool;
  await runMigrations(pool);
  rules = new RuleRepository(pool);
  domains = new ServiceDomainRepository(pool);
});

async function createServiceRule(name: string, serviceId: string) {
  return rules.create(
    {
      name,
      enabled: true,
      scheduleEnabled: true,
      quotaEnabled: false,
      targets: [{ kind: "service", id: serviceId }],
      days,
    },
    adminId,
  );
}

describe("ServiceDomainRepository", () => {
  test("persists claims and keeps an orphan for durable cleanup after rule deletion", async () => {
    const rule = await createServiceRule("YouTube", "youtube");
    const target = rule.targets[0]!;
    await domains.replaceClaims(target.recordId, "youtube", [
      { domain: "youtube.com", source: "official" },
      { domain: "ggpht.com", source: "supplemental" },
    ]);
    await domains.markApplied("youtube.com", true, true);

    expect(await domains.listEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          domain: "youtube.com",
          targetIds: [target.recordId],
          createdByPanel: true,
          lastAppliedActive: true,
        }),
      ]),
    );
    expect(await domains.getCoverageState(target.recordId, true)).toBe("pending");

    await domains.markApplied("ggpht.com", true, true);
    expect(await domains.getCoverageState(target.recordId, true)).toBe("complete");

    await rules.remove(rule.id, adminId);
    expect(await domains.listEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ domain: "youtube.com", targetIds: [] }),
        expect.objectContaining({ domain: "ggpht.com", targetIds: [] }),
      ]),
    );
  });

  test("aggregates a shared domain across independent service targets", async () => {
    const youtube = await createServiceRule("YouTube", "youtube");
    const messenger = await createServiceRule("Messenger", "messenger");
    const shared = [{ domain: "shared.example.com", source: "supplemental" as const }];

    await domains.replaceClaims(youtube.targets[0]!.recordId, "youtube", shared);
    await domains.replaceClaims(messenger.targets[0]!.recordId, "messenger", shared);

    expect((await domains.listEntries())[0]?.targetIds.sort()).toEqual(
      [youtube.targets[0]!.recordId, messenger.targets[0]!.recordId].sort(),
    );
    await rules.remove(youtube.id, adminId);
    expect((await domains.listEntries())[0]?.targetIds).toEqual([
      messenger.targets[0]!.recordId,
    ]);
  });

  test("turns domains removed by a catalog update into cleanup candidates", async () => {
    const rule = await createServiceRule("YouTube", "youtube");
    const targetId = rule.targets[0]!.recordId;
    await domains.replaceClaims(targetId, "youtube", [
      { domain: "youtube.com", source: "official" },
      { domain: "old.example.com", source: "official" },
    ]);

    await domains.replaceClaims(targetId, "youtube", [
      { domain: "youtube.com", source: "official" },
    ]);

    expect(await domains.listEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ domain: "youtube.com", targetIds: [targetId] }),
        expect.objectContaining({ domain: "old.example.com", targetIds: [] }),
      ]),
    );
  });

  test("reports domain errors and removes only orphaned local state", async () => {
    const rule = await createServiceRule("YouTube", "youtube");
    const targetId = rule.targets[0]!.recordId;
    await domains.replaceClaims(targetId, "youtube", [
      { domain: "youtube.com", source: "official" },
    ]);
    await domains.markApplied("youtube.com", false, false, "NextDNS indisponível");

    expect(await domains.getCoverageState(targetId, false)).toBe("error");
    await expect(domains.removeLocalEntry("youtube.com")).resolves.toBe(false);
    await rules.remove(rule.id, adminId);
    await expect(domains.removeLocalEntry("youtube.com")).resolves.toBe(true);
    expect(await domains.listEntries()).toEqual([]);
  });

  test("does not write when an unchanged claim set is synchronized again", async () => {
    const rule = await createServiceRule("YouTube", "youtube");
    const targetId = rule.targets[0]!.recordId;
    const claims = [
      { domain: "youtube.com", source: "official" as const },
      { domain: "ggpht.com", source: "supplemental" as const },
    ];
    await domains.replaceClaims(targetId, "youtube", claims);
    const originalConnect = pool.connect.bind(pool);
    let writes = 0;
    vi.spyOn(pool, "connect").mockImplementation(async () => {
      const client = await originalConnect();
      const originalQuery = client.query.bind(client);
      client.query = ((...args: Parameters<typeof client.query>) => {
        const sql = typeof args[0] === "string" ? args[0] : args[0].text;
        if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) writes += 1;
        return originalQuery(...args);
      }) as typeof client.query;
      return client;
    });

    await domains.replaceClaims(targetId, "youtube", claims);

    expect(writes).toBe(0);
  });

  test("transfers panel ownership to an existing managed service domain", async () => {
    const rule = await createServiceRule("YouTube", "youtube");
    await domains.replaceClaims(rule.targets[0]!.recordId, "youtube", [
      { domain: "youtube.com", source: "official" },
    ]);

    expect(await domains.hasClaims("youtube.com")).toBe(true);
    await domains.adoptOwnership("youtube.com");

    expect(await domains.listEntries()).toEqual([
      expect.objectContaining({ domain: "youtube.com", createdByPanel: true }),
    ]);
  });
});
