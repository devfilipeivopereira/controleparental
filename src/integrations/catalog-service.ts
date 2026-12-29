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
import { logger } from "../logger.js";
import { isPanelService, PANEL_SERVICES } from "./panel-services.js";

export interface CatalogServiceItem {
  id: string;
  name: string;
  domains: string[];
  blockingDomains: string[];
  blockingEntries: ServiceBlockingDomain[];
  blockingDomainCount: number;
  protectionMode: "broad";
  /** `nextdns`: tem controle nativo; `panel`: aplicado somente pela Denylist. */
  origin: "nextdns" | "panel";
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
    origin: isPanelService(service.id) ? "panel" : "nextdns",
    group: presentation.group,
    iconKey: presentation.iconKey,
    ...(presentation.aliases ? { aliases: presentation.aliases } : {}),
  };
}

/** Junta aos serviços oficiais os que o painel mantém por conta própria. */
function decorateServices(official: Array<{ id: string; domains: string[] }>): CatalogServiceItem[] {
  const officialIds = new Set(official.map((service) => service.id));
  return [
    ...official,
    ...PANEL_SERVICES.filter((service) => !officialIds.has(service.id)).map((service) => ({
      id: service.id,
      domains: [...service.domains],
    })),
  ].map(decorateService);
}

function parseDomains(contents: string): string[] {
  return sanitizeServiceDomains(contents.split(/\r?\n/));
}

function bundledCatalog(): Catalog {
  const snapshot = bundledSnapshot as BundledSnapshot;
  return {
    services: decorateServices(snapshot.services),
    categories: CATEGORIES,
    sourceCommit: snapshot.sourceCommit,
    refreshedAt: new Date(0),
    source: "bundled",
  };
}

class CatalogRefreshError extends Error {
  constructor(
    message: string,
    readonly retryAfterMs: number | null = null,
  ) {
    super(message);
  }
}

/** Lê o prazo de liberação informado pelo GitHub em respostas 403/429 de limite de uso. */
function rateLimitDelayMs(response: Response): number | null {
  const retryAfter = Number(response.headers.get("retry-after"));
  if (Number.isFinite(retryAfter) && retryAfter > 0) return retryAfter * 1_000;
  const reset = Number(response.headers.get("x-ratelimit-reset"));
  if (Number.isFinite(reset) && reset > 0) return Math.max(0, reset * 1_000 - Date.now());
  return null;
}

export class CatalogService {
  private static readonly FETCH_TIMEOUT_MS = 15_000;
  private static readonly DOWNLOAD_CONCURRENCY = 6;
  private readonly pool: Pool;
  private readonly fetcher: typeof fetch;
  private readonly refreshMilliseconds: number;
  private cached: Catalog | null = null;
  private loading: Promise<Catalog> | null = null;
  private refreshing: Promise<Catalog | null> | null = null;
  private consecutiveFailures = 0;
  private nextRefreshAttemptAt = 0;

  constructor(options: CatalogServiceOptions) {
    this.pool = options.pool;
    this.fetcher = options.fetcher ?? fetch;
    this.refreshMilliseconds = (options.refreshHours ?? 168) * 60 * 60 * 1_000;
  }

  /**
   * Devolve o catálogo da memória (ou do banco, na primeira leitura) sem esperar o GitHub.
   * Um catálogo vencido é atualizado em segundo plano, uma tentativa por vez e com espera
   * crescente após falhas; `forceRefresh` aguarda a atualização.
   */
  async getCatalog(forceRefresh = false): Promise<Catalog> {
    const current = await this.current();
    if (forceRefresh) {
      return (await this.refresh()) ?? current;
    }
    if (this.isStale(current) && Date.now() >= this.nextRefreshAttemptAt) {
      void this.refresh();
    }
    return current;
  }

  /** Aguarda a atualização em segundo plano em andamento, se houver. */
  async settled(): Promise<void> {
    await this.refreshing;
  }

  private isStale(catalog: Catalog): boolean {
    return Date.now() - catalog.refreshedAt.getTime() >= this.refreshMilliseconds;
  }

  private current(): Promise<Catalog> {
    if (this.cached) return Promise.resolve(this.cached);
    if (!this.loading) {
      this.loading = this.readStored()
        .then((stored) => {
          this.cached ??= stored ?? bundledCatalog();
          return this.cached;
        })
        .finally(() => {
          this.loading = null;
        });
    }
    return this.loading;
  }

  private refresh(): Promise<Catalog | null> {
    if (!this.refreshing) {
      this.refreshing = (async () => {
        try {
          const stored =
            this.cached && this.cached.source !== "bundled" ? this.cached : await this.readStored();
          const refreshed = await this.refreshFromGithub(stored);
          this.cached = refreshed;
          this.consecutiveFailures = 0;
          this.nextRefreshAttemptAt = 0;
          logger.info("Catálogo de serviços atualizado", {
            source: refreshed.source,
            services: refreshed.services.length,
          });
          return refreshed;
        } catch (error) {
          this.consecutiveFailures += 1;
          const backoffMs = Math.min(
            24 * 60 * 60_000,
            30 * 60_000 * 2 ** (this.consecutiveFailures - 1),
          );
          const retryAfterMs = error instanceof CatalogRefreshError ? error.retryAfterMs : null;
          this.nextRefreshAttemptAt = Date.now() + Math.max(backoffMs, retryAfterMs ?? 0);
          logger.warn("Não foi possível atualizar o catálogo; mantendo a versão atual", {
            error,
            nextAttemptAt: new Date(this.nextRefreshAttemptAt),
          });
          return null;
        }
      })().finally(() => {
        this.refreshing = null;
      });
    }
    return this.refreshing;
  }

  private async refreshFromGithub(stored: Catalog | null): Promise<Catalog> {
    const treeResponse = await this.fetcher(TREE_URL, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "nextdns-parental-control" },
      signal: AbortSignal.timeout(CatalogService.FETCH_TIMEOUT_MS),
    });
    if (!treeResponse.ok) {
      throw new CatalogRefreshError(
        `Falha ao atualizar catálogo: HTTP ${treeResponse.status}`,
        treeResponse.status === 403 || treeResponse.status === 429
          ? rateLimitDelayMs(treeResponse)
          : null,
      );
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

    const download = async (path: string): Promise<{ id: string; domains: string[] } | null> => {
      const response = await this.fetcher(`${RAW_BASE_URL}${path}`, {
        signal: AbortSignal.timeout(CatalogService.FETCH_TIMEOUT_MS),
      });
      if (!response.ok) {
        throw new CatalogRefreshError(`Falha ao baixar ${path}: HTTP ${response.status}`);
      }
      const domains = parseDomains(await response.text());
      if (domains.length === 0) return null;
      const id = path.slice("services/".length);
      return { id, domains };
    };
    const downloaded: Array<{ id: string; domains: string[] } | null> = [];
    for (let index = 0; index < paths.length; index += CatalogService.DOWNLOAD_CONCURRENCY) {
      downloaded.push(
        ...(await Promise.all(
          paths.slice(index, index + CatalogService.DOWNLOAD_CONCURRENCY).map(download),
        )),
      );
    }

    const refreshedAt = new Date();
    const rawServices = downloaded.filter(
      (service): service is { id: string; domains: string[] } => service !== null,
    );
    const catalog: Catalog = {
      services: decorateServices(rawServices),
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
      .map((service) => ({ id: service.id, domains: service.domains }));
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
      services: decorateServices(services),
      categories: categories.length > 0 ? categories : CATEGORIES,
      sourceCommit: row.source_commit,
      refreshedAt: new Date(row.refreshed_at),
      source: "database",
    };
  }
}
