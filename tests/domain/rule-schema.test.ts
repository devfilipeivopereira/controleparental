import { describe, expect, test } from "vitest";
import { parseRuleInput } from "../../src/domain/rule-schema.js";

const days = Array.from({ length: 7 }, (_, index) => ({
  weekday: index + 1,
  quotaMinutes: 60,
  windows: index === 0 ? [{ start: "18:00", end: "20:00" }] : [],
}));

describe("rule input", () => {
  test("accepts a continuous category block without schedule or quota", () => {
    const rule = parseRuleInput({
      name: "Jogos",
      enabled: true,
      scheduleEnabled: false,
      quotaEnabled: false,
      targets: [{ kind: "category", id: "gaming" }],
      days: days.map((day) => ({ ...day, quotaMinutes: null, windows: [] })),
    });

    expect(rule).toEqual(
      expect.objectContaining({
        scheduleEnabled: false,
        quotaEnabled: false,
        targets: [{ kind: "category", id: "gaming" }],
      }),
    );
  });

  test("normalizes custom domains and accepts seven day policies", () => {
    const rule = parseRuleInput({
      name: "  YouTube à noite  ",
      enabled: true,
      scheduleEnabled: true,
      quotaEnabled: true,
      targets: [{ kind: "domain", id: "YouTube.com." }],
      days,
    });

    expect(rule.name).toBe("YouTube à noite");
    expect(rule.targets[0]?.id).toBe("youtube.com");
    expect(rule.days).toHaveLength(7);
  });

  test("rejects quota rules containing categories", () => {
    expect(() =>
      parseRuleInput({
        name: "Jogos",
        enabled: true,
        scheduleEnabled: false,
        quotaEnabled: true,
        targets: [{ kind: "category", id: "gaming" }],
        days,
      }),
    ).toThrow("Categorias não podem usar cota");
  });

  test("requires all seven unique weekdays when quota is enabled", () => {
    expect(() =>
      parseRuleInput({
        name: "Streaming",
        enabled: true,
        scheduleEnabled: false,
        quotaEnabled: true,
        targets: [{ kind: "service", id: "netflix" }],
        days: days.slice(0, 6),
      }),
    ).toThrow("sete dias");
  });
});
