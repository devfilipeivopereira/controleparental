import { newDb } from "pg-mem";
import type { Pool } from "pg";
import request from "supertest";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { FakeNextDns } from "../../scripts/fake-nextdns.js";
import { ControlService, type ControlItem } from "../../src/control/control-service.js";
import { AllowDomainRepository } from "../../src/db/allow-domain-repository.js";
import { runMigrations } from "../../src/db/migrations.js";
import { RuleRepository } from "../../src/db/rule-repository.js";
import { ServiceDomainRepository } from "../../src/db/service-domain-repository.js";
import { SyncRepository } from "../../src/db/sync-repository.js";
import { UsageRepository } from "../../src/db/usage-repository.js";
import { createApp } from "../../src/http/app.js";
import { CatalogService } from "../../src/integrations/catalog-service.js";
import { RemoteStateCache } from "../../src/integrations/remote-state.js";
import { AllowExceptions } from "../../src/worker/allow-exceptions.js";
import { PolicyReconciler } from "../../src/worker/policy-reconciler.js";

const adminId = "11111111-1111-4111-8111-111111111111";
const cookies = "pc_access=access; pc_csrf=csrf-value";
let nextDns: FakeNextDns;
let app: ReturnType<typeof createApp>;

beforeEach(async () => {
  const pool = new (newDb().adapters.createPg().Pool)() as Pool;
  await runMigrations(pool);
  nextDns = new FakeNextDns();
  const rules = new RuleRepository(pool);
  const usage = new UsageRepository(pool);
  const sync = new SyncRepository(pool);
  const serviceDomains = new ServiceDomainRepository(pool);
  const allowDomains = new AllowDomainRepository(pool);
  const catalog = new CatalogService({
    pool,
    refreshHours: Number.POSITIVE_INFINITY,
    fetcher: async () => new Response("offline", { status: 503 }),
  });
  const remote = new RemoteStateCache(nextDns);
  const reconciler = new PolicyReconciler({
    ruleRepository: rules,
    usageRepository: usage,
    syncRepository: sync,
    nextDns,
    serviceDomains,
    getServiceDomains: async () =>
      new Map((await catalog.getCatalog()).services.map((item) => [item.id, item.blockingEntries])),
    allowExceptions: new AllowExceptions(allowDomains, nextDns),
    getRemoteCategories: async () => (await remote.get())?.categories ?? null,
    timezone: "America/Sao_Paulo",
    logFailureGraceMinutes: 30,
  });
  app = createApp({
    production: true,
    publicBaseUrl: "https://painel.example",
    auth: {
      login: vi.fn(),
      refresh: vi.fn(),
      logout: vi.fn(),
      getUser: vi.fn().mockResolvedValue({ id: adminId, email: "admin@example.com" }),
    },
    rules,
    usage,
    sync,
    catalog,
    reconciler,
    nextDns,
    syncNow: vi.fn().mockResolvedValue(undefined),
    controls: new ControlService({
      rules,
      sync,
      serviceDomains,
      allowDomains,
      catalog,
      reconciler,
      remote,
      nextDns,
    }),
    controlBudgetMs: 20_000,
  });
});

const send = (method: "post" | "patch" | "delete", path: string, body: object = {}) =>
  request(app)[method](path).set("Cookie", cookies).set("X-CSRF-Token", "csrf-value").send(body);
const pick = (body: { items: ControlItem[] }, id: string) =>
  body.items.find((item) => item.id === id);

describe("control routes", () => {
  test("requires a session to read and a CSRF token to change", async () => {
    await request(app).get("/api/controls").expect(401);
    await request(app)
      .post("/api/controls/apply")
      .set("Cookie", cookies)
      .send({ items: [{ kind: "service", id: "netflix" }], mode: "block" })
      .expect(403);
    expect(nextDns.services.size).toBe(0);
  });

  test("answers a total block already finished, not with the state from before it", async () => {
    const items = [{ kind: "service", id: "playstation-network" }];
    // Com algo liberado à mão, a sincronização lê o perfil no meio das escritas.
    const released = [{ kind: "service", id: "whatsapp" }];
    await send("post", "/api/controls/apply", { items: released, mode: "block" }).expect(200);
    await send("post", "/api/controls/apply", { items: released, mode: "allow" }).expect(200);

    const blocked = await send("post", "/api/controls/apply", { items, mode: "block" }).expect(200);
    expect(pick(blocked.body, "playstation-network")).toMatchObject({
      state: "blocked",
      applied: "ok",
      allowlistConflicts: [],
    });
    expect(nextDns.allowlist.get("ps5.np.playstation.net")).toBe(false);

    const undone = await send("post", "/api/controls/undo", { items: blocked.body.undo }).expect(200);
    expect(pick(undone.body, "playstation-network")).toMatchObject({ state: "allowed", applied: "ok" });
    expect(nextDns.allowlist.get("ps5.np.playstation.net")).toBe(true);
  });

  test("rejects malformed actions without touching NextDNS", async () => {
    const items = [{ kind: "service", id: "netflix" }];
    for (const body of [
      { items: [], mode: "block" },
      { items, mode: "apagar" },
      { items, mode: "block", minutes: 0 },
      { items: [{ kind: "perfil", id: "x" }], mode: "block" },
    ]) {
      await send("post", "/api/controls/apply", body).expect(400);
    }
    await send("patch", "/api/protections", { apiKey: "x" }).expect(400);
    expect(nextDns.services.size).toBe(0);
  });

  test("adds and removes an always-allowed site and changes a protection", async () => {
    const added = await send("post", "/api/allowlist", { domain: "https://Aula.Example/entrar" }).expect(201);
    expect(added.body.domain).toBe("aula.example");
    expect(nextDns.allowlist.get("aula.example")).toBe(true);
    await send("delete", "/api/allowlist/aula.example").expect(200);
    expect(nextDns.allowlist.has("aula.example")).toBe(false);
    expect(nextDns.allowlist.get("escola.example")).toBe(true);

    const changed = await send("patch", "/api/protections", { youtubeRestrictedMode: true }).expect(200);
    expect(changed.body.protections).toMatchObject({ youtubeRestrictedMode: true, safeSearch: true });
  });
});
