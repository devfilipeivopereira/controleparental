import { newDb } from "pg-mem";
import type { Pool } from "pg";
import { describe, expect, test, vi } from "vitest";
import { runMigrations } from "../../src/db/migrations.js";
import { RuleRepository } from "../../src/db/rule-repository.js";
import { SyncRepository } from "../../src/db/sync-repository.js";
import { UsageRepository } from "../../src/db/usage-repository.js";
import { NextDnsLogIngestor, type NextDnsLogSource } from "../../src/worker/log-ingestor.js";

describe("NextDnsLogIngestor", () => {
  test("backfills paginated logs, resumes the stream and deduplicates overlap", async () => {
    const database = newDb();
    const adapter = database.adapters.createPg();
    const pool = new adapter.Pool() as Pool;
    await runMigrations(pool);
    const rules = new RuleRepository(pool);
    const usage = new UsageRepository(pool);
    const sync = new SyncRepository(pool);
    const rule = await rules.create(
      {
        name: "YouTube",
        enabled: true,
        scheduleEnabled: false,
        quotaEnabled: true,
        targets: [{ kind: "service", id: "youtube" }],
        days: Array.from({ length: 7 }, (_, index) => ({
          weekday: index + 1,
          quotaMinutes: 60,
          windows: [],
        })),
      },
      "11111111-1111-4111-8111-111111111111",
    );
    const firstEvent = {
      timestamp: "2026-08-24T13:00:00Z",
      domain: "music.youtube.com",
      root: "youtube.com",
      status: "default" as const,
    };
    const source: NextDnsLogSource = {
      async getLogsPage(input) {
        return input.cursor
          ? { events: [firstEvent], nextCursor: null, streamId: "stream-42" }
          : { events: [firstEvent], nextCursor: "page-2", streamId: null };
      },
      async *streamLogs(streamId) {
        expect(streamId).toBe("stream-42");
        yield {
          timestamp: "2026-08-24T13:03:00Z",
          domain: "youtube.com",
          root: "youtube.com",
          status: "allowed" as const,
        };
        yield {
          timestamp: "2026-08-24T13:04:00Z",
          domain: "unrelated.example",
          status: "default" as const,
        };
      },
    };
    const getServiceDomains = vi.fn(async () => new Map([["youtube", ["youtube.com"]]]));
    const ingestor = new NextDnsLogIngestor({
      source,
      ruleRepository: rules,
      usageRepository: usage,
      syncRepository: sync,
      getServiceDomains,
      timezone: "America/Sao_Paulo",
    });

    await ingestor.backfill(new Date("2026-08-24T14:00:00Z"));
    expect(await usage.countUsageMinutes(rule.id, "2026-08-24")).toBe(5);
    await ingestor.consumeStreamOnce(new AbortController().signal);
    expect(await usage.countUsageMinutes(rule.id, "2026-08-24")).toBe(8);
    expect((await sync.get()).lastEventId).toBe("stream-42");
    expect((await sync.get()).state).toBe("healthy");
    expect(getServiceDomains).toHaveBeenCalledTimes(1);
  });
});
