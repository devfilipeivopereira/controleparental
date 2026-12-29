import { newDb } from "pg-mem";
import type { Pool } from "pg";
import { describe, expect, test, vi } from "vitest";
import { runMigrations } from "../../src/db/migrations.js";
import { CatalogService } from "../../src/integrations/catalog-service.js";

const official = <T extends { origin: string }>(services: T[]): T[] =>
  services.filter((service) => service.origin === "nextdns");

describe("CatalogService", () => {
  test("refreshes the official service tree and reuses the database snapshot", async () => {
    const database = newDb();
    const adapter = database.adapters.createPg();
    const pool = new adapter.Pool() as Pool;
    await runMigrations(pool);
    const fetcher = vi.fn(async (url: string | URL | Request) => {
      const text = String(url);
      if (text.includes("git/trees")) {
        return new Response(
          JSON.stringify({ sha: "commit-42", tree: [{ type: "blob", path: "services/youtube" }] }),
          { status: 200 },
        );
      }
      return new Response("youtube.com\ngooglevideo.com\n", { status: 200 });
    });
    const service = new CatalogService({ pool, fetcher, refreshHours: 168 });

    const first = await service.getCatalog(true);
    const second = await service.getCatalog(false);

    expect(official(first.services)).toEqual([
      expect.objectContaining({
        id: "youtube",
        name: "YouTube",
        domains: expect.arrayContaining([
          "ggpht.com",
          "googlevideo.com",
          "youtube.com",
          "youtubei.googleapis.com",
        ]),
        blockingDomains: expect.arrayContaining([
          "ggpht.com",
          "googlevideo.com",
          "youtube.com",
          "youtubei.googleapis.com",
        ]),
        protectionMode: "broad",
        group: "streaming",
        iconKey: "youtube",
      }),
    ]);
    expect(first.services[0]?.blockingDomainCount).toBe(
      first.services[0]?.blockingDomains.length,
    );
    expect(first.services[0]?.blockingEntries).toContainEqual({
      domain: "ggpht.com",
      source: "supplemental",
    });
    expect(second.services[0]?.blockingEntries).toContainEqual({
      domain: "ggpht.com",
      source: "supplemental",
    });
    expect(first.sourceCommit).toBe("commit-42");
    expect(second.sourceCommit).toBe("commit-42");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  test("returns a useful bundled fallback when GitHub is unavailable", async () => {
    const database = newDb();
    const adapter = database.adapters.createPg();
    const pool = new adapter.Pool() as Pool;
    await runMigrations(pool);
    const service = new CatalogService({
      pool,
      fetcher: async () => new Response("unavailable", { status: 503 }),
      refreshHours: 168,
    });

    const catalog = await service.getCatalog(true);
    expect(official(catalog.services)).toHaveLength(43);
    expect(catalog.services.length).toBeGreaterThan(43);
    expect(catalog.services).toContainEqual(
      expect.objectContaining({ id: "kwai", name: "Kwai", group: "social", origin: "panel" }),
    );
    expect(catalog.services.map((item) => item.id)).toContain("youtube");
    expect(catalog.categories.map((item) => item.id)).toContain("gaming");
    expect(catalog.services).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "chatgpt", name: "ChatGPT", group: "other" }),
        expect.objectContaining({
          id: "leagueoflegends",
          name: "League of Legends",
          group: "gaming",
        }),
        expect.objectContaining({ id: "youtube", name: "YouTube", group: "streaming" }),
      ]),
    );
  });

  test("checks only the tree when the stored source commit is unchanged", async () => {
    const database = newDb();
    const adapter = database.adapters.createPg();
    const pool = new adapter.Pool() as Pool;
    await runMigrations(pool);
    await pool.query(
      `INSERT INTO parental_control.catalog_snapshot
        (singleton, source_commit, payload, refreshed_at)
       VALUES (TRUE, $1, $2::jsonb, $3)`,
      [
        "same-sha",
        JSON.stringify({
          services: [{ id: "youtube", name: "Youtube", domains: ["youtube.com"] }],
          categories: [],
        }),
        new Date(0),
      ],
    );
    const fetcher = vi.fn(
      async () =>
        new Response(JSON.stringify({ sha: "same-sha", tree: [] }), { status: 200 }),
    );
    const service = new CatalogService({ pool, fetcher, refreshHours: 0 });
    const catalog = await service.getCatalog();
    await service.settled();

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(catalog.services[0]).toEqual(
      expect.objectContaining({
        name: "YouTube",
        group: "streaming",
        protectionMode: "broad",
      }),
    );
  });

  test("serves a stale catalog from memory and backs off after a rate-limited refresh", async () => {
    const database = newDb();
    const adapter = database.adapters.createPg();
    const pool = new adapter.Pool() as Pool;
    await runMigrations(pool);
    await pool.query(
      `INSERT INTO parental_control.catalog_snapshot
        (singleton, source_commit, payload, refreshed_at)
       VALUES (TRUE, $1, $2::jsonb, $3)`,
      [
        "old-sha",
        JSON.stringify({
          services: [{ id: "youtube", domains: ["youtube.com"] }],
          categories: [],
        }),
        new Date("2026-11-04T14:40:43Z"),
      ],
    );
    const fetcher = vi.fn(
      async () =>
        new Response(JSON.stringify({ message: "API rate limit exceeded" }), {
          status: 403,
          headers: { "x-ratelimit-remaining": "0" },
        }),
    );
    const querySpy = vi.spyOn(pool, "query");
    const service = new CatalogService({ pool, fetcher, refreshHours: 168 });

    for (let call = 0; call < 25; call += 1) {
      const catalog = await service.getCatalog();
      expect(official(catalog.services).map((item) => item.id)).toEqual(["youtube"]);
      await service.settled();
    }

    expect(fetcher).toHaveBeenCalledTimes(1);
    // Só a primeira leitura vai ao banco; as demais saem da memória.
    expect(querySpy).toHaveBeenCalledTimes(1);
  });

  test("sanitizes official inline comments before storing a refreshed catalog", async () => {
    const database = newDb();
    const adapter = database.adapters.createPg();
    const pool = new adapter.Pool() as Pool;
    await runMigrations(pool);
    const fetcher = vi.fn(async (url: string | URL | Request) =>
      String(url).includes("git/trees")
        ? new Response(
            JSON.stringify({ sha: "telegram-sha", tree: [{ type: "blob", path: "services/telegram" }] }),
            { status: 200 },
          )
        : new Response("nicegram.app # https://github.com/nextdns/services/issues/1\ntelegram.org\n"),
    );

    const catalog = await new CatalogService({ pool, fetcher }).getCatalog(true);

    expect(catalog.services[0]?.domains).toEqual(["nicegram.app", "telegram.org"]);
  });
});
