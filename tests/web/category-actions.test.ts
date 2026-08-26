import { describe, expect, test } from "vitest";

import {
  buildQuickCategoryRule,
  indexConfiguredCategories,
} from "../../web/category-actions.js";

describe("quick category actions", () => {
  test("builds a permanent category rule without schedule or quota", () => {
    expect(buildQuickCategoryRule({ id: "gaming", name: "Jogos" })).toEqual({
      name: "Jogos",
      enabled: true,
      scheduleEnabled: false,
      quotaEnabled: false,
      targets: [{ kind: "category", id: "gaming" }],
      days: Array.from({ length: 7 }, (_, index) => ({
        weekday: index + 1,
        quotaMinutes: null,
        windows: [],
      })),
    });
  });

  test("maps every configured category to its existing rule", () => {
    const result = indexConfiguredCategories([
      {
        id: "rule-1",
        name: "Lazer",
        enabled: true,
        scheduleEnabled: false,
        quotaEnabled: false,
        targets: [
          { kind: "category", id: "gaming" },
          { kind: "category", id: "social-networks" },
        ],
        days: [],
      },
    ]);

    expect(result.get("gaming")).toBe("rule-1");
    expect(result.get("social-networks")).toBe("rule-1");
  });
});
