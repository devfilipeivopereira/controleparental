import { describe, expect, test } from "vitest";
import { expandActivityWindow, uniqueActivityMinutes } from "../../src/domain/quota.js";

describe("quota activity windows", () => {
  test("merges overlapping five-minute activity windows", () => {
    const events = [new Date("2026-08-24T13:00:00Z"), new Date("2026-08-24T13:03:00Z")];
    const minutes = uniqueActivityMinutes(events, "America/Sao_Paulo", 5);

    expect(minutes).toHaveLength(8);
    expect(minutes[0]).toEqual({ localDate: "2026-08-24", minute: 600 });
    expect(minutes.at(-1)).toEqual({ localDate: "2026-08-24", minute: 607 });
  });

  test("splits activity minutes across the local midnight reset", () => {
    const minutes = expandActivityWindow(
      new Date("2026-08-25T02:58:00Z"),
      "America/Sao_Paulo",
      5,
    );

    expect(minutes.filter((item) => item.localDate === "2026-08-24")).toHaveLength(2);
    expect(minutes.filter((item) => item.localDate === "2026-08-25")).toHaveLength(3);
  });
});
