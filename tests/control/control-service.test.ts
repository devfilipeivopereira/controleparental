import { newDb } from "pg-mem";
import type { Pool } from "pg";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { FakeNextDns } from "../../scripts/fake-nextdns.js";
import { ControlService, type ControlItem } from "../../src/control/control-service.js";
import { AllowDomainRepository } from "../../src/db/allow-domain-repository.js";
import { runMigrations } from "../../src/db/migrations.js";
import { RuleRepository } from "../../src/db/rule-repository.js";
import { ServiceDomainRepository } from "../../src/db/service-domain-repository.js";
import { SyncRepository } from "../../src/db/sync-repository.js";
import { UsageRepository } from "../../src/db/usage-repository.js";
import { CatalogService } from "../../src/integrations/catalog-service.js";
import { RemoteStateCache } from "../../src/integrations/remote-state.js";
import { AllowExceptions } from "../../src/worker/allow-exceptions.js";
import { PolicyReconciler } from "../../src/worker/policy-reconciler.js";

const userId = "11111111-1111-4111-8111-111111111111";
const minutes = (value: number, from = new Date()) => new Date(from.getTime() + value * 60_000);

let nextDns: FakeNextDns;
let rules: RuleRepository;
let allowDomains: AllowDomainRepository;
let reconciler: PolicyReconciler;
let controls: ControlService;
let remote: RemoteStateCache;

beforeEach(async () => {
  const pool = new (newDb().adapters.createPg().Pool)() as Pool;
  await runMigrations(pool);
  nextDns = new FakeNextDns();
  rules = new RuleRepository(pool);
  allowDomains = new AllowDomainRepository(pool);
  const sync = new SyncRepository(pool);
  const serviceDomains = new ServiceDomainRepository(pool);
  const catalog = new CatalogService({
    pool,
    refreshHours: Number.POSITIVE_INFINITY,
    fetcher: async () => new Response("offline", { status: 503 }),
  });
  remote = new RemoteStateCache(nextDns);
  reconciler = new PolicyReconciler({
    ruleRepository: rules,
    usageRepository: new UsageRepository(pool),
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
  controls = new ControlService({
    rules,
    sync,
    serviceDomains,
    allowDomains,
    catalog,
    reconciler,
    remote,
    nextDns,
  });
});

const service = (id: string) => ({ kind: "service" as const, id });
const category = (id: string) => ({ kind: "category" as const, id });

async function run(
  ref: { kind: "service" | "category" | "domain"; id: string },
  mode: "allow" | "block" | "auto",
  until: Date | null = null,
) {
  const undo = await controls.apply([ref], mode, until, userId);
  await reconciler.reconcile();
  return undo;
}

async function item(kind: string, id: string): Promise<ControlItem> {
  const found = (await controls.list()).items.find((entry) => entry.kind === kind && entry.id === id);
  if (!found) throw new Error(`${kind}:${id} ausente`);
  return found;
}

describe("ControlService", () => {
  test("blocks and releases a service without leaving anything behind", async () => {
    await run(service("netflix"), "block");
    expect(nextDns.services.get("netflix")).toBe(true);
    expect(nextDns.denylist.get("netflix.com")).toBe(true);
    expect(await item("service", "netflix")).toMatchObject({ state: "blocked", applied: "ok", manual: null });

    await run(service("netflix"), "allow");
    expect(nextDns.services.get("netflix")).toBe(false);
    expect([...nextDns.denylist.values()].some(Boolean)).toBe(false);
    expect(await item("service", "netflix")).toMatchObject({
      state: "allowed",
      applied: "ok",
      manual: { mode: "allow", until: null },
    });
  });

  test("returns to the previous release when a temporary block ends", async () => {
    await run(category("gaming"), "block");
    await run(category("gaming"), "allow");
    await run(category("gaming"), "block", minutes(30));
    expect(nextDns.categories.get("gaming")).toBe(true);

    await reconciler.reconcile(minutes(31));
    expect(nextDns.categories.get("gaming")).toBe(false);
  });

  test("blocks an unmanaged service only for the chosen period", async () => {
    await run(service("tiktok"), "block", minutes(60));
    expect(nextDns.services.get("tiktok")).toBe(true);
    await reconciler.reconcile(minutes(61));
    expect(nextDns.services.get("tiktok")).toBe(false);
  });

  test("shows and releases a category enabled directly in NextDNS", async () => {
    expect(await item("category", "gambling")).toMatchObject({
      state: "blocked",
      reason: "nextdns",
      rule: null,
    });
    const undo = await run(category("gambling"), "allow");
    expect(nextDns.categories.get("gambling")).toBe(false);
    expect((await item("category", "gambling")).state).toBe("allowed");

    await controls.undo(undo, userId);
    await reconciler.reconcile();
    expect(nextDns.categories.get("gambling")).toBe(true);
    expect(await rules.list()).toEqual([]);
  });

  test("writes again when NextDNS was changed behind the panel's back", async () => {
    await run(service("netflix"), "block");
    await run(service("netflix"), "allow");
    nextDns.services.set("netflix", true);
    nextDns.denylist.set("netflix.com", true);

    await run(service("netflix"), "allow");
    expect(nextDns.services.get("netflix")).toBe(false);
    expect(nextDns.denylist.get("netflix.com") ?? false).toBe(false);
  });

  test("releases one game while its category stays blocked", async () => {
    await run(category("gaming"), "block");
    expect(await item("service", "roblox")).toMatchObject({
      state: "blocked",
      reason: "category",
      blockedBy: [{ kind: "category", id: "gaming", name: "Jogos" }],
    });

    await run(service("roblox"), "allow", minutes(60));
    expect(nextDns.categories.get("gaming")).toBe(true);
    expect(nextDns.allowlist.get("roblox.com")).toBe(true);
    expect(await item("service", "roblox")).toMatchObject({
      state: "allowed",
      exception: true,
      applied: "ok",
    });
    expect((await item("service", "minecraft")).state).toBe("blocked");

    await reconciler.reconcile(minutes(61));
    expect(nextDns.allowlist.has("roblox.com")).toBe(false);
    expect(nextDns.allowlist.get("escola.example")).toBe(true);
  });

  test("suspends allowed PlayStation addresses during a total block and restores them", async () => {
    await run(service("playstation-network"), "block");
    expect(nextDns.services.get("playstation-network")).toBe(true);
    for (const domain of ["playstation.net", "playstation.com", "account.sony.com"]) {
      expect(nextDns.denylist.get(domain)).toBe(true);
    }
    expect(nextDns.allowlist.get("ps5.np.playstation.net")).toBe(false);
    expect(nextDns.allowlist.get("escola.example")).toBe(true);
    expect(await item("service", "playstation-network")).toMatchObject({
      state: "blocked",
      applied: "ok",
      totalBlock: true,
      allowlistConflicts: [],
    });

    await run(service("playstation-network"), "allow");
    expect(nextDns.allowlist.get("ps5.np.playstation.net")).toBe(true);
    expect([...nextDns.denylist.values()].some(Boolean)).toBe(false);
    expect(await allowDomains.list()).toEqual([]);
  });

  test("closes every known WhatsApp address and opens them all again", async () => {
    nextDns.allowlist.set("web.whatsapp.com", true);
    await run(service("whatsapp"), "block");
    for (const domain of ["whatsapp.com", "whatsapp.net", "wa.me"]) {
      expect(nextDns.denylist.get(domain)).toBe(true);
    }
    expect(nextDns.allowlist.get("web.whatsapp.com")).toBe(false);
    expect(await item("service", "whatsapp")).toMatchObject({ state: "blocked", applied: "ok" });

    await run(service("whatsapp"), "allow");
    expect(nextDns.allowlist.get("web.whatsapp.com")).toBe(true);
    expect([...nextDns.denylist.values()].some(Boolean)).toBe(false);
  });

  test("calls a PlayStation block that comes only from the category partial", async () => {
    await run(category("gaming"), "block");
    expect(await item("service", "playstation-network")).toMatchObject({
      state: "blocked",
      partial: true,
      allowlistConflicts: ["ps5.np.playstation.net"],
    });
    await run(service("playstation-network"), "block");
    expect(await item("service", "playstation-network")).toMatchObject({
      partial: false,
      allowlistConflicts: [],
    });
  });

  test("reports a total block as unfinished while an address is still allowed", async () => {
    vi.spyOn(nextDns, "setAllowDomainActive").mockRejectedValueOnce(new Error("HTTP 500"));
    await run(service("playstation-network"), "block");
    expect(await item("service", "playstation-network")).toMatchObject({
      applied: "error",
      allowlistConflicts: ["ps5.np.playstation.net"],
    });
    await reconciler.reconcile();
    remote.invalidate();
    expect(await item("service", "playstation-network")).toMatchObject({
      applied: "ok",
      allowlistConflicts: [],
    });
  });

  test("undo restores the exact manual state of an existing rule", async () => {
    await run(category("gaming"), "block");
    await run(category("gaming"), "allow", minutes(120));
    const before = (await rules.list())[0]!.override;
    const undo = await run(category("gaming"), "block");
    expect(nextDns.categories.get("gaming")).toBe(true);

    await controls.undo(undo, userId);
    await reconciler.reconcile();
    expect(nextDns.categories.get("gaming")).toBe(false);
    expect((await rules.list())[0]!.override).toEqual(before);
  });

  test("explains that YouTube Kids is held by YouTube", async () => {
    await run(service("youtube"), "block");
    expect(await item("service", "youtube-kids")).toMatchObject({
      state: "blocked",
      reason: "service",
      blockedBy: [{ kind: "service", id: "youtube", name: "YouTube" }],
    });
    const diagnosis = await controls.diagnose("www.youtube.com");
    expect(diagnosis).toMatchObject({
      verdict: "blocked",
      causes: [{ control: { kind: "service", id: "youtube" } }],
    });
  });

  test("rejects unknown items and past times", async () => {
    await expect(controls.apply([service("inexistente")], "block", null, userId)).rejects.toThrow(
      "Item não encontrado",
    );
    await expect(
      controls.apply([service("netflix")], "allow", minutes(-1), userId),
    ).rejects.toThrow("já passou");
  });
});
