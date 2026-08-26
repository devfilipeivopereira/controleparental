import { describe, expect, test } from "vitest";

import { domainMatches } from "../../src/domain/domain-matcher.js";
import {
  buildServiceDomainPolicy,
  supplementalDomainsForService,
} from "../../src/domain/service-domain-policy.js";
import snapshot from "../../src/integrations/nextdns-services.snapshot.json" with { type: "json" };

const approvedComplements: Record<string, string[]> = {
  instagram: [
    "instagram.com",
    "www.instagram.com",
    "i.instagram.com",
    "graph.instagram.com",
    "graph-fallback.instagram.com",
    "cdninstagram.com",
  ],
  facebook: [
    "facebook.com",
    "www.facebook.com",
    "m.facebook.com",
    "mbasic.facebook.com",
    "touch.facebook.com",
    "mobile.facebook.com",
    "graph.facebook.com",
    "b-graph.facebook.com",
    "graph-fallback.facebook.com",
    "z-m-graph.facebook.com",
    "connect.facebook.com",
    "connect.facebook.net",
    "fb.com",
    "fb.me",
    "fbcdn.net",
    "fbsbx.com",
    "facebook.net",
  ],
  youtube: [
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "music.youtube.com",
    "kids.youtube.com",
    "studio.youtube.com",
    "youtu.be",
    "youtube-nocookie.com",
    "youtubeeducation.com",
    "youtubei.googleapis.com",
    "youtube.googleapis.com",
    "s.youtube.com",
    "ytimg.com",
    "i.ytimg.com",
    "ggpht.com",
    "googlevideo.com",
  ],
  "playstation-network": [
    "playstation.com",
    "playstation.net",
    "playstation.org",
    "playstationnetwork.com",
    "sonyentertainmentnetwork.com",
    "scea.com",
    "scei.co.jp",
    "sonyinteractive.com",
  ],
};

describe("broad service-domain policies", () => {
  test.each(Object.entries(approvedComplements))(
    "covers every approved %s endpoint",
    (serviceId, approvedDomains) => {
      const official = snapshot.services.find((service) => service.id === serviceId)?.domains ?? [];
      const policy = buildServiceDomainPolicy(serviceId, official);

      expect(policy.domains).toEqual(expect.arrayContaining(approvedDomains));
      for (const domain of approvedDomains) {
        expect(
          policy.blockingDomains.some((blockingDomain) => domainMatches(domain, blockingDomain)),
          `${domain} is not covered by ${serviceId}`,
        ).toBe(true);
      }
    },
  );

  test("covers every official domain for all available services", () => {
    expect(snapshot.services).toHaveLength(43);
    for (const service of snapshot.services) {
      const policy = buildServiceDomainPolicy(service.id, service.domains);
      for (const domain of policy.domains) {
        expect(
          policy.blockingDomains.some((blockingDomain) => domainMatches(domain, blockingDomain)),
          `${domain} is not covered by ${service.id}`,
        ).toBe(true);
      }
    }
  });

  test("uses explicit parents to remove only redundant children", () => {
    const instagram = buildServiceDomainPolicy("instagram", ["instagram.com"]);
    expect(instagram.blockingDomains).toContain("instagram.com");
    expect(instagram.blockingDomains).not.toContain("graph.instagram.com");

    const youtube = buildServiceDomainPolicy("youtube", ["youtube.com"]);
    expect(youtube.blockingDomains).toContain("youtubei.googleapis.com");
    expect(youtube.blockingDomains).not.toContain("googleapis.com");
  });

  test("sanitizes inline comments and ignores non-FQDN service patterns", () => {
    const policy = buildServiceDomainPolicy("example", [
      "nicegram.app # https://github.com/nextdns/services/issues/1",
      "_spotify-connect._tcp.local",
      "youtube",
    ]);

    expect(policy.domains).toEqual(["nicegram.app"]);
  });

  test.each(Object.keys(approvedComplements))(
    "%s exposes versioned supplemental domains",
    (serviceId) => {
      expect(supplementalDomainsForService(serviceId)).toEqual(
        expect.arrayContaining(approvedComplements[serviceId]!),
      );
    },
  );
});
