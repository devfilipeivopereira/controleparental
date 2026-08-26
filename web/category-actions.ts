import type { Catalog, Rule } from "./types";

export function buildQuickCategoryRule(category: Catalog["categories"][number]) {
  return {
    name: category.name,
    enabled: true,
    scheduleEnabled: false,
    quotaEnabled: false,
    targets: [{ kind: "category" as const, id: category.id }],
    days: Array.from({ length: 7 }, (_, index) => ({
      weekday: index + 1,
      quotaMinutes: null,
      windows: [],
    })),
  };
}

export function indexConfiguredCategories(rules: Rule[]): Map<string, string> {
  const result = new Map<string, string>();
  for (const rule of rules) {
    for (const target of rule.targets) {
      if (target.kind === "category") result.set(target.id, rule.id);
    }
  }
  return result;
}
