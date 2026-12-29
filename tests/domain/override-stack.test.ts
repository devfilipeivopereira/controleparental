import { describe, expect, test } from "vitest";

import {
  INDEFINITE_EXPIRY,
  isIndefinite,
  resolveActiveOverride,
  stackOverride,
} from "../../src/domain/override-stack.js";

const now = new Date("2026-12-28T12:00:00Z");
const after = (minutes: number) => new Date(now.getTime() + minutes * 60_000);

describe("override stack", () => {
  test("returns to a longer release after a temporary block ends", () => {
    const release = { mode: "allow" as const, expiresAt: after(600) };
    const block = { mode: "block" as const, expiresAt: after(30) };
    const stacked = { ...block, resume: stackOverride(release, block, now) };

    expect(resolveActiveOverride(stacked, now)?.mode).toBe("block");
    expect(resolveActiveOverride(stacked, after(31))).toEqual(release);
    expect(resolveActiveOverride(stacked, after(601))).toBeNull();
  });

  test("replaces an action of the same kind instead of extending it", () => {
    const release = { mode: "allow" as const, expiresAt: INDEFINITE_EXPIRY };
    expect(stackOverride(release, { mode: "allow", expiresAt: after(30) }, now)).toEqual([]);
  });

  test("drops actions that end before the new one", () => {
    const release = { mode: "allow" as const, expiresAt: after(10) };
    expect(stackOverride(release, { mode: "block", expiresAt: after(30) }, now)).toEqual([]);
  });

  test("keeps deeper actions that are still useful", () => {
    const stack = {
      mode: "block" as const,
      expiresAt: after(30),
      resume: [{ mode: "allow" as const, expiresAt: INDEFINITE_EXPIRY }],
    };
    const next = { mode: "block" as const, expiresAt: after(60) };
    expect(stackOverride(stack, next, now)).toEqual(stack.resume);
    expect(isIndefinite(INDEFINITE_EXPIRY)).toBe(true);
    expect(isIndefinite(after(60 * 24 * 365))).toBe(false);
  });
});
