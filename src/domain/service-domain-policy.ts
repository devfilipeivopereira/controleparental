import { normalizeDomain } from "./domain-matcher.js";

export type ServiceDomainSource = "official" | "supplemental";

export interface ServiceBlockingDomain {
  domain: string;
  source: ServiceDomainSource;
}

export interface ServiceDomainPolicy {
  domains: string[];
  blockingDomains: string[];
  blockingEntries: ServiceBlockingDomain[];
}

const SUPPLEMENTAL_DOMAINS: Readonly<Record<string, readonly string[]>> = {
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
    "playstation.co.uk",
    "playstation-cloud.com",
    "playstationplus.com",
    "playstationstore.com",
    "scee.com",
    "gaikai.com",
    // Login da PSN no console e no aplicativo; o restante de sony.com não é afetado.
    "account.sony.com",
  ],
  whatsapp: [
    "whatsapp.com",
    "whatsapp.net",
    "wa.me",
    "whatsapp.biz",
    "whatsapp.cc",
    "whatsapp.com.br",
    "whatsapp.info",
    "whatsapp.org",
    "whatsapp.tv",
    "whatsapp-plus.info",
    "whatsappbrand.com",
  ],
};

/**
 * Serviços com garantia de bloqueio total: enquanto bloqueados, entradas da Allowlist do usuário
 * dentro dos domínios do serviço ficam suspensas, porque no NextDNS a Allowlist sempre vence.
 */
const TOTAL_BLOCK_SERVICES = new Set(["playstation-network", "whatsapp"]);

export function hasTotalBlock(serviceId: string): boolean {
  return TOTAL_BLOCK_SERVICES.has(serviceId);
}

export function sanitizeServiceDomains(domains: readonly string[]): string[] {
  const normalized = domains.flatMap((domain) => {
    const withoutComment = domain.replace(/\s+#.*$/, "").trim();
    if (!withoutComment) return [];
    try {
      return [normalizeDomain(withoutComment)];
    } catch {
      return [];
    }
  });
  return [...new Set(normalized)].sort();
}

export function supplementalDomainsForService(serviceId: string): string[] {
  return [...(SUPPLEMENTAL_DOMAINS[serviceId] ?? [])];
}

export function buildServiceDomainPolicy(
  serviceId: string,
  officialDomains: readonly string[],
): ServiceDomainPolicy {
  const official = sanitizeServiceDomains(officialDomains);
  const officialSet = new Set(official);
  const supplemental = sanitizeServiceDomains(supplementalDomainsForService(serviceId));
  const domains = sanitizeServiceDomains([...official, ...supplemental]);
  const blockingDomains = domains.filter(
    (candidate) =>
      !domains.some(
        (parent) => parent !== candidate && candidate.endsWith(`.${parent}`),
      ),
  );

  return {
    domains,
    blockingDomains,
    blockingEntries: blockingDomains.map((domain) => ({
      domain,
      source: officialSet.has(domain) ? "official" : "supplemental",
    })),
  };
}
