import { newDb } from "pg-mem";
import type { Pool } from "pg";
import { describe, expect, test, vi } from "vitest";
import { runMigrations } from "../../src/db/migrations.js";
import { CatalogService } from "../../src/integrations/catalog-service.js";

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

    expect(first.services).toEqual([
      { id: "youtube", name: "Youtube", domains: ["googlevideo.com", "youtube.com"] },
    ]);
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
    expect(catalog.services.map((item) => item.id)).toContain("youtube");
    expect(catalog.categories.map((item) => item.id)).toContain("gaming");
  });
});
