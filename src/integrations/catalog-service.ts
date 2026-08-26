import type { Pool } from "pg";

import {
  buildServiceDomainPolicy,
  sanitizeServiceDomains,
  type ServiceBlockingDomain,
} from "../domain/service-domain-policy.js";
import bundledSnapshot from "./nextdns-services.snapshot.json" with { type: "json" };
import {
  presentationForService,
  type ServiceGroup,
} from "./service-metadata.js";

export interface CatalogServiceItem {
  id: string;
  name: string;
  domains: string[];
  blockingDomains: string[];
  blockingEntries: ServiceBlockingDomain[];
  blockingDomainCount: number;
  protectionMode: "broad";
  group: ServiceGroup;
  iconKey: string;
  aliases?: string[];
}

export interface CatalogCategory {
  id: string;
  name: string;
}

export interface Catalog {
  services: CatalogServiceItem[];
  categories: CatalogCategory[];
  sourceCommit: string | null;
  refreshedAt: Date;
  source: "github" | "database" | "bundled";
}

interface CatalogServiceOptions {
  pool: Pool;
  fetcher?: typeof fetch;
  refreshHours?: number;
}

interface GithubTreeResponse {
  sha?: string;
  tree?: Array<{ path?: string; type?: string }>;
}

const TREE_URL = "https://api.github.com/repos/nextdns/services/git/trees/main?recursive=1";
const RAW_BASE_URL = "https://raw.githubusercontent.com/nextdns/services/main/";

const CATEGORIES: CatalogCategory[] = [
  { id: "porn", name: "Conteúdo adulto" },
  { id: "gambling", name: "Apostas" },
  { id: "dating", name: "Relacionamentos" },
  { id: "piracy", name: "Pirataria" },
  { id: "social-networks", name: "Redes sociais" },
  { id: "gaming", name: "Jogos" },
  { id: "video-streaming", name: "Streaming de vídeo" },
];

interface BundledSnapshot {
  sourceCommit: string;
  services: Array<{ id: string; domains: string[] }>;
}

function decorateService(service: {
  id: string;
  domains: string[];
}): CatalogServiceItem {
  const presentation = presentationForService(service.id);
  const policy = buildServiceDomainPolicy(service.id, service.domains);
  return {
    id: service.id,
    name: presentation.name,
    domains: policy.domains,
    blockingDomains: policy.blockingDomains,
    blockingEntries: policy.blockingEntries,
    blockingDomainCount: policy.blockingDomains.length,
    protectionMode: "broad",
    group: presentation.group,
    iconKey: presentation.iconKey,
    ...(presentation.aliases ? { aliases: presentation.aliases } : {}),
  };
}

function parseDomains(contents: string): string[] {
  return sanitizeServiceDomains(contents.split(/\r?\n/));
}

function bundledCatalog(): Catalog {
  const snapshot = bundledSnapshot as BundledSnapshot;
  return {
    services: snapshot.services.map(decorateService),
    categories: CATEGORIES,
    sourceCommit: snapshot.sourceCommit,
    refreshedAt: new Date(0),
    source: "bundled",
  };
}

export class CatalogService {
  private readonly pool: Pool;
  private readonly fetcher: typeof fetch;
  private readonly refreshMilliseconds: number;

  constructor(options: CatalogServiceOptions) {
    this.pool = options.pool;
    this.fetcher = options.fetcher ?? fetch;
    this.refreshMilliseconds = (options.refreshHours ?? 168) * 60 * 60 * 1_000;
  }

  async getCatalog(forceRefresh = false): Promise<Catalog> {
    const stored = await this.readStored();
    const stale = !stored || Date.now() - stored.refreshedAt.getTime() >= this.refreshMilliseconds;

    if (!forceRefresh && !stale) {
      return stored;
    }

    try {
      return await this.refreshFromGithub(stored);
    } catch {
      return stored ?? bundledCatalog();
    }
  }

  private async refreshFromGithub(stored: Catalog | null): Promise<Catalog> {
    const treeResponse = await this.fetcher(TREE_URL, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "nextdns-parental-control" },
    });
    if (!treeResponse.ok) {
      throw new Error(`Falha ao atualizar catálogo: HTTP ${treeResponse.status}`);
    }

    const tree = (await treeResponse.json()) as GithubTreeResponse;
    if (stored && tree.sha && stored.sourceCommit === tree.sha) {
      const refreshedAt = new Date();
      await this.pool.query(
        `UPDATE parental_control.catalog_snapshot
         SET refreshed_at = $1
         WHERE singleton = TRUE`,
        [refreshedAt],
      );
      return { ...stored, refreshedAt, source: "database" };
    }
    const paths = (tree.tree ?? [])
      .filter((item) => item.type === "blob" && /^services\/[^/]+$/.test(item.path ?? ""))
      .map((item) => item.path as string)
      .sort();

    if (paths.length === 0) {
      throw new Error("Catálogo oficial vazio");
    }

    const downloaded = await Promise.all(
      paths.map(async (path): Promise<{ id: string; domains: string[] } | null> => {
        const response = await this.fetcher(`${RAW_BASE_URL}${path}`);
        if (!response.ok) {
          throw new Error(`Falha ao baixar ${path}: HTTP ${response.status}`);
        }
        const domains = parseDomains(await response.text());
        if (domains.length === 0) return null;
        const id = path.slice("services/".length);
        return { id, domains };
      }),
    );

    const refreshedAt = new Date();
    const rawServices = downloaded.filter(
      (service): service is { id: string; domains: string[] } => service !== null,
    );
    const catalog: Catalog = {
      services: rawServices.map(decorateService),
      categories: CATEGORIES,
      sourceCommit: tree.sha ?? null,
      refreshedAt,
      source: "github",
    };

    await this.pool.query(
      `INSERT INTO parental_control.catalog_snapshot
        (singleton, source_commit, payload, refreshed_at)
       VALUES (TRUE, $1, $2::jsonb, $3)
       ON CONFLICT (singleton) DO UPDATE SET
         source_commit = EXCLUDED.source_commit,
         payload = EXCLUDED.payload,
         refreshed_at = EXCLUDED.refreshed_at`,
      [catalog.sourceCommit, JSON.stringify({ services: rawServices, categories: catalog.categories }), refreshedAt],
    );

    return catalog;
  }

  private async readStored(): Promise<Catalog | null> {
    const result = await this.pool.query<{
      source_commit: string | null;
      payload:
        | {
            services: Array<Partial<CatalogServiceItem> & { id?: unknown; domains?: unknown }>;
            categories: CatalogCategory[];
          }
        | string;
      refreshed_at: Date | string;
    }>(
      `SELECT source_commit, payload, refreshed_at
       FROM parental_control.catalog_snapshot
       WHERE singleton = TRUE`,
    );

    const row = result.rows[0];
    if (!row) return null;
    const payload = (typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload) as {
      services?: unknown;
      categories?: unknown;
    };
    if (!Array.isArray(payload.services) || !Array.isArray(payload.categories)) return null;
    const services = payload.services
      .filter(
        (service: unknown): service is { id: string; domains: string[] } =>
          typeof service === "object" &&
          service !== null &&
          "id" in service &&
          "domains" in service &&
          typeof service.id === "string" &&
          Array.isArray(service.domains) &&
          service.domains.every((domain: unknown) => typeof domain === "string"),
      )
      .map((service) => decorateService({ id: service.id, domains: service.domains }));
    if (services.length === 0) return null;
    const categories = payload.categories.filter(
      (category: unknown): category is CatalogCategory =>
        typeof category === "object" &&
        category !== null &&
        "id" in category &&
        "name" in category &&
        typeof category.id === "string" &&
        typeof category.name === "string",
    );

    return {
      services,
      categories: categories.length > 0 ? categories : CATEGORIES,
      sourceCommit: row.source_commit,
      refreshedAt: new Date(row.refreshed_at),
      source: "database",
    };
  }
}
