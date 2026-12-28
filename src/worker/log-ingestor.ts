import { createHash } from "node:crypto";
import type { RuleRecord, RuleRepository } from "../db/rule-repository.js";
import type { SyncRepository } from "../db/sync-repository.js";
import type { UsageRepository } from "../db/usage-repository.js";
import { matchControlledTargets } from "../domain/log-matcher.js";
import { startOfLocalDay } from "../domain/time.js";
import type { LogsPage, NextDnsLogEvent } from "../integrations/nextdns-client.js";
import { logger, sleep } from "../logger.js";

export interface NextDnsLogSource {
  getLogsPage(input: { from: Date; cursor?: string }): Promise<LogsPage>;
  streamLogs(streamId: string | null, signal: AbortSignal): AsyncIterable<NextDnsLogEvent>;
}

interface LogIngestorOptions {
  source: NextDnsLogSource;
  ruleRepository: RuleRepository;
  usageRepository: UsageRepository;
  syncRepository: SyncRepository;
  getServiceDomains: () => Promise<Map<string, string[]>>;
  timezone: string;
  /** Intervalo mínimo entre gravações do checkpoint durante o stream. */
  checkpointIntervalMs?: number;
  /** Ciclos (backfill + stream) mais curtos que isso aguardam `minimumCyclePauseMs`. */
  minimumCycleMs?: number;
  minimumCyclePauseMs?: number;
}

export class NextDnsLogIngestor {
  private matcherCache: {
    expiresAt: number;
    rules: RuleRecord[];
    serviceDomains: Map<string, string[]>;
  } | null = null;
  private readonly checkpointIntervalMs: number;
  private readonly minimumCycleMs: number;
  private readonly minimumCyclePauseMs: number;

  constructor(private readonly options: LogIngestorOptions) {
    this.checkpointIntervalMs = options.checkpointIntervalMs ?? 15_000;
    this.minimumCycleMs = options.minimumCycleMs ?? 10_000;
    this.minimumCyclePauseMs = options.minimumCyclePauseMs ?? 5_000;
  }

  async backfill(now = new Date()): Promise<void> {
    try {
      const state = await this.options.syncRepository.get();
      let shouldProcessEvents = true;
      let from: Date;
      if (state.lastEventAt) {
        from = new Date(state.lastEventAt.getTime() - 5 * 60_000);
      } else {
        const rules = await this.options.ruleRepository.list();
        shouldProcessEvents = rules.some((rule) => rule.enabled && rule.targets.length > 0);
        from = shouldProcessEvents
          ? startOfLocalDay(now, this.options.timezone)
          : new Date(now.getTime() - 5 * 60_000);
      }
      let cursor: string | undefined;
      let streamId = state.lastEventId;
      let lastEventAt = state.lastEventAt;
      do {
        const page = await this.options.source.getLogsPage({ from, ...(cursor ? { cursor } : {}) });
        for (const event of page.events) {
          if (shouldProcessEvents) await this.processEvent(event);
          const timestamp = new Date(event.timestamp);
          if (!Number.isNaN(timestamp.getTime()) && (!lastEventAt || timestamp > lastEventAt)) {
            lastEventAt = timestamp;
          }
        }
        streamId = page.streamId ?? streamId;
        cursor =
          page.events.length > 0 && !page.streamId
            ? (page.nextCursor ?? undefined)
            : undefined;
      } while (cursor);
      await this.options.syncRepository.markHealthy({ lastEventId: streamId, lastEventAt });
    } catch (error) {
      await this.options.syncRepository.markDegraded(error);
      throw error;
    }
  }

  /**
   * Consome o stream SSE até ele terminar. O checkpoint é gravado no máximo a cada
   * `checkpointIntervalMs` e sempre ao sair; eventos repetidos após uma queda são
   * descartados pelo fingerprint, então um checkpoint ligeiramente antigo é seguro.
   */
  async consumeStreamOnce(signal: AbortSignal): Promise<void> {
    const state = await this.options.syncRepository.get();
    type Checkpoint = { lastEventId: string | null; lastEventAt: Date | null };
    let pending = null as Checkpoint | null;
    let lastFlushAt = 0;
    const flush = async (): Promise<void> => {
      if (!pending) return;
      const checkpoint = pending;
      pending = null;
      lastFlushAt = Date.now();
      await this.options.syncRepository.markHealthy(checkpoint);
    };
    try {
      for await (const event of this.options.source.streamLogs(state.lastEventId, signal)) {
        await this.processEvent(event);
        const eventAt = new Date(event.timestamp);
        pending = {
          lastEventId: event.streamId ?? pending?.lastEventId ?? state.lastEventId,
          lastEventAt: Number.isNaN(eventAt.getTime()) ? (pending?.lastEventAt ?? null) : eventAt,
        };
        if (Date.now() - lastFlushAt >= this.checkpointIntervalMs) await flush();
      }
      await flush();
    } catch (error) {
      await flush().catch(() => undefined);
      if (!signal.aborted) await this.options.syncRepository.markDegraded(error);
      throw error;
    }
  }

  async run(signal: AbortSignal): Promise<void> {
    let retryDelayMs = 5_000;
    let failing = false;
    while (!signal.aborted) {
      const startedAt = Date.now();
      try {
        await this.backfill();
        await this.consumeStreamOnce(signal);
        retryDelayMs = 5_000;
        if (failing) {
          failing = false;
          logger.info("Coleta de logs NextDNS recuperada");
        }
        if (Date.now() - startedAt < this.minimumCycleMs) {
          await sleep(this.minimumCyclePauseMs, signal);
        }
      } catch (error) {
        if (signal.aborted) break;
        failing = true;
        logger.throttled("log-ingestor", 5 * 60_000, "warn", "Falha na coleta de logs NextDNS", {
          error,
          retryInMs: retryDelayMs,
        });
        await sleep(retryDelayMs, signal);
        retryDelayMs = Math.min(retryDelayMs * 2, 5 * 60_000);
      }
    }
  }

  private async processEvent(event: NextDnsLogEvent): Promise<void> {
    const eventAt = new Date(event.timestamp);
    if (Number.isNaN(eventAt.getTime())) return;
    const { rules, serviceDomains } = await this.getMatcherContext();
    let matches;
    try {
      matches = matchControlledTargets(event.domain, rules, serviceDomains, event.reasons ?? []);
    } catch {
      return;
    }
    for (const match of matches) {
      const fingerprint = createHash("sha256")
        .update(
          [
            match.ruleId,
            event.timestamp,
            event.domain,
            event.status,
            event.client ?? "",
            event.device?.id ?? "",
          ].join("|"),
        )
        .digest("hex");
      await this.options.usageRepository.recordMatchedEvent({
        fingerprint,
        ruleId: match.ruleId,
        targetId: match.targetId,
        eventAt,
        domain: event.domain,
        rootDomain: event.root ?? null,
        status: event.status,
        reasons: event.reasons ?? [],
        timezone: this.options.timezone,
        activityWindowMinutes: match.activityWindowMinutes,
      });
    }
  }

  private async getMatcherContext(): Promise<{
    rules: RuleRecord[];
    serviceDomains: Map<string, string[]>;
  }> {
    const now = Date.now();
    if (this.matcherCache && this.matcherCache.expiresAt > now) return this.matcherCache;
    const [rules, serviceDomains] = await Promise.all([
      this.options.ruleRepository.list(),
      this.options.getServiceDomains(),
    ]);
    this.matcherCache = { rules, serviceDomains, expiresAt: now + 10_000 };
    return this.matcherCache;
  }
}
