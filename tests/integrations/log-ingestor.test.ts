import { newDb } from "pg-mem";
import type { Pool } from "pg";
import { describe, expect, test, vi } from "vitest";
import { runMigrations } from "../../src/db/migrations.js";
import { RuleRepository } from "../../src/db/rule-repository.js";
import { SyncRepository } from "../../src/db/sync-repository.js";
import { UsageRepository } from "../../src/db/usage-repository.js";
import { NextDnsLogIngestor, type NextDnsLogSource } from "../../src/worker/log-ingestor.js";

describe("NextDnsLogIngestor", () => {
  test("backs off exponentially after consecutive stream failures", async () => {
    const state = {
      lastEventId: null,
      lastEventAt: null,
      lastSuccessAt: null,
      state: "initializing" as const,
      lastError: null,
      degradedSince: null,
      updatedAt: new Date(),
    };
    const rules = { list: vi.fn(async () => []) } as unknown as RuleRepository;
    const usage = {} as UsageRepository;
    const sync = {
      get: vi.fn(async () => state),
      markHealthy: vi.fn(async (input: { lastEventId: string | null; lastEventAt: Date | null }) => {
        state.lastEventId = input.lastEventId;
        state.lastEventAt = input.lastEventAt;
      }),
      markDegraded: vi.fn(async () => undefined),
    } as unknown as SyncRepository;
    let streamAttempts = 0;
    const source: NextDnsLogSource = {
      async getLogsPage() {
        return { events: [], nextCursor: null, streamId: "stream-backoff" };
      },
      async *streamLogs() {
        streamAttempts += 1;
        throw new Error("HTTP 429");
      },
    };
    const ingestor = new NextDnsLogIngestor({
      source,
      ruleRepository: rules,
      usageRepository: usage,
      syncRepository: sync,
      getServiceDomains: async () => new Map(),
      timezone: "America/Sao_Paulo",
    });
    const controller = new AbortController();
    vi.useFakeTimers();

    try {
      const running = ingestor.run(controller.signal);
      await vi.advanceTimersByTimeAsync(0);
      expect(streamAttempts).toBe(1);

      await vi.advanceTimersByTimeAsync(5_000);
      expect(streamAttempts).toBe(2);

      await vi.advanceTimersByTimeAsync(9_999);
      expect(streamAttempts).toBe(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(streamAttempts).toBe(3);

      controller.abort();
      await vi.advanceTimersByTimeAsync(20_000);
      await running;
    } finally {
      vi.useRealTimers();
    }
  });

  test("uses only the recovery window when a new installation has no rules", async () => {
    const database = newDb();
    const adapter = database.adapters.createPg();
    const pool = new adapter.Pool() as Pool;
    await runMigrations(pool);
    const rules = new RuleRepository(pool);
    const usage = new UsageRepository(pool);
    const sync = new SyncRepository(pool);
    const requestedFrom: Date[] = [];
    const source: NextDnsLogSource = {
      async getLogsPage(input) {
        requestedFrom.push(input.from);
        if (requestedFrom.length > 1) {
          throw new Error("cursor posterior ao stream.id não deveria ser consultado");
        }
        return {
          events: [
            {
              timestamp: "2026-08-24T13:59:00Z",
              domain: "example.com",
              status: "default" as const,
            },
          ],
          nextCursor: "cursor-after-latest",
          streamId: "stream-empty",
        };
      },
      async *streamLogs() {},
    };
    const getServiceDomains = vi.fn(async () => new Map<string, string[]>());
    const ingestor = new NextDnsLogIngestor({
      source,
      ruleRepository: rules,
      usageRepository: usage,
      syncRepository: sync,
      getServiceDomains,
      timezone: "America/Sao_Paulo",
    });

    await ingestor.backfill(new Date("2026-08-24T14:00:00Z"));

    expect(requestedFrom).toEqual([new Date("2026-08-24T13:55:00Z")]);
    expect(getServiceDomains).not.toHaveBeenCalled();
    expect((await sync.get()).lastEventId).toBe("stream-empty");
    expect((await sync.get()).state).toBe("healthy");
  });

  test("stops pagination when NextDNS returns an empty page with another cursor", async () => {
    const database = newDb();
    const adapter = database.adapters.createPg();
    const pool = new adapter.Pool() as Pool;
    await runMigrations(pool);
    const rules = new RuleRepository(pool);
    const usage = new UsageRepository(pool);
    const sync = new SyncRepository(pool);
    let requests = 0;
    const source: NextDnsLogSource = {
      async getLogsPage() {
        requests += 1;
        if (requests === 1) {
          return {
            events: [
              {
                timestamp: "2026-08-24T13:59:00Z",
                domain: "example.com",
                status: "default" as const,
              },
            ],
            nextCursor: "cursor-1",
            streamId: null,
          };
        }
        if (requests === 2) {
          return {
            events: [],
            nextCursor: "cursor-2",
            streamId: "stream-latest",
          };
        }
        throw new Error("paginação não deveria continuar após uma página vazia");
      },
      async *streamLogs() {},
    };
    const ingestor = new NextDnsLogIngestor({
      source,
      ruleRepository: rules,
      usageRepository: usage,
      syncRepository: sync,
      getServiceDomains: async () => new Map(),
      timezone: "America/Sao_Paulo",
    });

    await ingestor.backfill(new Date("2026-08-24T14:00:00Z"));

    expect(requests).toBe(2);
    expect((await sync.get()).lastEventId).toBe("stream-latest");
    expect((await sync.get()).state).toBe("healthy");
  });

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

  test("writes the stream checkpoint in batches instead of once per DNS query", async () => {
    const state = {
      lastEventId: "stream-1" as string | null,
      lastEventAt: null as Date | null,
      lastSuccessAt: null,
      state: "healthy" as const,
      lastError: null,
      degradedSince: null,
      updatedAt: new Date(),
    };
    const markHealthy = vi.fn(async (input: { lastEventId: string | null; lastEventAt: Date | null }) => {
      state.lastEventId = input.lastEventId;
      state.lastEventAt = input.lastEventAt;
    });
    const sync = {
      get: vi.fn(async () => state),
      markHealthy,
      markDegraded: vi.fn(async () => undefined),
    } as unknown as SyncRepository;
    const source: NextDnsLogSource = {
      async getLogsPage() {
        return { events: [], nextCursor: null, streamId: null };
      },
      async *streamLogs() {
        for (let index = 0; index < 500; index += 1) {
          yield {
            timestamp: new Date(Date.UTC(2026, 7, 24, 13, 0, index % 60)).toISOString(),
            domain: `site-${index}.example`,
            status: "default" as const,
            streamId: `event-${index}`,
          };
        }
      },
    };
    const ingestor = new NextDnsLogIngestor({
      source,
      ruleRepository: { list: vi.fn(async () => []) } as unknown as RuleRepository,
      usageRepository: {} as UsageRepository,
      syncRepository: sync,
      getServiceDomains: async () => new Map(),
      timezone: "America/Sao_Paulo",
    });

    await ingestor.consumeStreamOnce(new AbortController().signal);

    expect(markHealthy.mock.calls.length).toBeLessThanOrEqual(2);
    expect(state.lastEventId).toBe("event-499");
  });
});

