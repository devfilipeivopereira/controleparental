import { describe, expect, test } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { filterCatalogServices } from "../../web/service-catalog.js";
import { ServiceCatalog } from "../../web/components/ServiceCatalog.js";
import type { CatalogService } from "../../web/types.js";

const services: CatalogService[] = [
  {
    id: "youtube",
    name: "YouTube",
    domains: ["youtube.com"],
    blockingDomains: ["youtube.com"],
    blockingEntries: [{ domain: "youtube.com", source: "official" }],
    blockingDomainCount: 1,
    protectionMode: "broad",
    group: "streaming",
    iconKey: "youtube",
  },
  {
    id: "google-chat",
    name: "Google Chat",
    domains: ["chat.google.com"],
    blockingDomains: ["chat.google.com"],
    blockingEntries: [{ domain: "chat.google.com", source: "official" }],
    blockingDomainCount: 1,
    protectionMode: "broad",
    group: "messaging",
    iconKey: "googlechat",
  },
  {
    id: "facebook",
    name: "Facebook",
    domains: ["facebook.com"],
    blockingDomains: ["facebook.com", "facebook.net", "fbcdn.net"],
    blockingEntries: [
      { domain: "facebook.com", source: "official" },
      { domain: "facebook.net", source: "supplemental" },
      { domain: "fbcdn.net", source: "supplemental" },
    ],
    blockingDomainCount: 3,
    protectionMode: "broad",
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

  test("renders an accessible broad-protection domain count", () => {
    const markup = renderToStaticMarkup(
      createElement(ServiceCatalog, {
        services: [services[2]!],
        selectedIds: new Set<string>(),
        onToggle: () => undefined,
        onEditExisting: () => undefined,
      }),
    );

    expect(markup).toContain("Proteção ampla, 3 domínios");
    expect(markup).toContain("service-protection");
  });
});
