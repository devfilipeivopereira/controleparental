import { describe, expect, test } from "vitest";

import { filterCatalogServices } from "../../web/service-catalog.js";
import type { CatalogService } from "../../web/types.js";

const services: CatalogService[] = [
  {
    id: "youtube",
    name: "YouTube",
    domains: ["youtube.com"],
    group: "streaming",
    iconKey: "youtube",
  },
  {
    id: "google-chat",
    name: "Google Chat",
    domains: ["chat.google.com"],
    group: "messaging",
    iconKey: "googlechat",
  },
  {
    id: "facebook",
    name: "Facebook",
    domains: ["facebook.com"],
    group: "social",
    iconKey: "facebook",
    configuredRuleId: "rule-1",
  },
];

describe("service catalog filtering", () => {
  test("matches names without accents or punctuation", () => {
    expect(filterCatalogServices(services, "you tube", "all").map((item) => item.id)).toEqual([
      "youtube",
    ]);
  });

  test("filters by visual group", () => {
    expect(filterCatalogServices(services, "", "messaging").map((item) => item.id)).toEqual([
      "google-chat",
    ]);
  });

  test("keeps configured services searchable", () => {
    expect(filterCatalogServices(services, "face", "all")[0]).toEqual(
      expect.objectContaining({ id: "facebook", configuredRuleId: "rule-1" }),
    );
  });
});
