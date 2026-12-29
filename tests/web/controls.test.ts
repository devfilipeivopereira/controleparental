import { describe, expect, test } from "vitest";

import { describeControl, filterControls, groupTargets, releaseTargets } from "../../web/controls.js";
import type { ControlItem } from "../../web/types.js";

function item(overrides: Partial<ControlItem> & Pick<ControlItem, "id">): ControlItem {
  return {
    kind: "service",
    name: overrides.id,
    group: null,
    iconKey: null,
    aliases: [],
    state: "allowed",
    applied: "ok",
    reason: "unmanaged",
    manual: null,
    nextChangeAt: null,
    rule: null,
    blockedBy: [],
    exception: false,
    allowlistConflicts: [],
    totalBlock: false,
    partial: false,
    domainCount: 1,
    ...overrides,
  };
}
const gaming = { kind: "category" as const, id: "gaming", name: "Jogos" };
const rule = {
  id: "r",
  name: "r",
  targetCount: 1,
  enabled: true,
  scheduleEnabled: false,
  quotaEnabled: false,
  usedMinutes: 0,
  limitMinutes: null,
};

describe("filterControls", () => {
  const items = [
    item({ kind: "category", id: "gaming", name: "Jogos" }),
    item({ id: "playstation-network", name: "PlayStation Network", aliases: ["PSN"], group: "gaming", state: "blocked" }),
    item({ id: "hbo", name: "HBO Max", group: "streaming" }),
  ];
  const ids = (...args: [string, Parameters<typeof filterControls>[2], Parameters<typeof filterControls>[3]]) =>
    filterControls(items, ...args).map(({ id }) => id);

  test("searches by nickname, ignoring accents, case and spaces", () => {
    expect(ids("psn", "all", "all")).toEqual(["playstation-network"]);
    expect(ids("PLÁY station", "all", "all")).toEqual(["playstation-network"]);
  });
  test("combines state and group, keeping the category that covers the group", () => {
    expect(ids("", "all", "gaming")).toEqual(["gaming", "playstation-network"]);
    expect(ids("", "blocked", "gaming")).toEqual(["playstation-network"]);
  });
});

describe("releaseTargets", () => {
  test("opens a service held by a category on its own", () => {
    const roblox = item({ id: "roblox", state: "blocked", reason: "category", blockedBy: [gaming] });
    expect(releaseTargets(roblox)).toEqual([{ kind: "service", id: "roblox" }]);
  });
  test("opens the service that holds another one", () => {
    const kids = item({
      id: "youtube-kids",
      state: "blocked",
      reason: "service",
      blockedBy: [{ kind: "service", id: "youtube", name: "YouTube" }],
    });
    expect(releaseTargets(kids)).toEqual([{ kind: "service", id: "youtube" }]);
  });
});

describe("groupTargets", () => {
  const items = [
    item({ kind: "category", id: "gaming", state: "blocked", reason: "always_blocked", rule }),
    item({ id: "roblox", group: "gaming", state: "allowed", reason: "override_allow", rule }),
    item({ id: "steam", group: "gaming", state: "blocked", reason: "category", blockedBy: [gaming] }),
    item({ id: "whatsapp", group: "messaging" }),
  ];
  test("closes only what is still open", () => {
    expect(groupTargets(items, "gaming", "block")).toEqual([{ kind: "service", id: "roblox" }]);
    expect(groupTargets(items, "messaging", "block")).toEqual([{ kind: "service", id: "whatsapp" }]);
  });
  test("releases the cause of the block instead of each service", () => {
    expect(groupTargets(items, "gaming", "allow")).toEqual([{ kind: "category", id: "gaming" }]);
  });
});

describe("describeControl", () => {
  const now = new Date(2026, 11, 28, 20, 0);
  const until = new Date(2026, 11, 28, 20, 30).toISOString();
  test("says when a temporary block ends", () => {
    const blocked = item({
      id: "netflix",
      state: "blocked",
      reason: "override_block",
      manual: { mode: "block", until },
      nextChangeAt: until,
    });
    expect(describeControl(blocked, now)).toBe("Temporário · libera às 20:30");
  });
  test("explains blocks that come from elsewhere", () => {
    expect(describeControl(item({ id: "gambling", state: "blocked", reason: "nextdns" }), now)).toBe(
      "Ligado direto no NextDNS",
    );
    expect(
      describeControl(item({ id: "steam", state: "blocked", reason: "category", blockedBy: [gaming] }), now),
    ).toBe("Bloqueado junto com Jogos");
  });
  test("never hides a failure behind a normal description", () => {
    expect(describeControl(item({ id: "netflix", applied: "error" }), now)).toMatch(/Não foi aplicado/);
  });
});
