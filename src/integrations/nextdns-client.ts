import { createParser } from "eventsource-parser";

export type ManagedTargetKind = "service" | "category" | "domain";

export interface ManagedTarget {
  kind: ManagedTargetKind;
  id: string;
}

export interface ManagedTargetStateRequest extends ManagedTarget {
  active: boolean;
  remove?: boolean;
}

export interface ManagedTargetStateResult {
  changed: boolean;
  created: boolean;
  removed: boolean;
  error?: Error;
}

export function managedTargetKey(target: ManagedTarget): string {
  return `${target.kind}:${target.id}`;
}

export interface NextDnsLogEvent {
  timestamp: string;
  domain: string;
  root?: string;
  status: "default" | "allowed" | "blocked" | "error";
  reasons?: Array<{ id: string; name: string }>;
  client?: string;
  device?: { id?: string; name?: string };
  streamId?: string;
}

export interface LogsPage {
  events: NextDnsLogEvent[];
  nextCursor: string | null;
  streamId: string | null;
}

interface NextDnsClientOptions {
  apiKey: string;
  profileId: string;
  baseUrl?: string;
  retryDelayMs?: number;
  /** Sem nenhum byte do stream por esse tempo, a conexão é reaberta silenciosamente. */
  streamIdleTimeoutMs?: number;
  /** Prazo para o stream responder com os cabeçalhos. */
  streamConnectTimeoutMs?: number;
}

interface ApiError {
  code?: string;
  detail?: string;
}

interface ApiEnvelope<T> {
  data?: T;
  errors?: ApiError[];
  meta?: Record<string, unknown>;
}

export class NextDnsApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly errors: ApiError[] = [],
  ) {
    super(message);
  }
}

export class NextDnsClient {
  private readonly baseUrl: string;
  private readonly retryDelayMs: number;
  private readonly streamIdleTimeoutMs: number;
  private readonly streamConnectTimeoutMs: number;

  constructor(private readonly options: NextDnsClientOptions) {
    this.baseUrl = (options.baseUrl ?? "https://api.nextdns.io").replace(/\/$/, "");
    this.retryDelayMs = options.retryDelayMs ?? 250;
    // Abaixo dos 300 s de bodyTimeout do fetch do Node, que encerraria o stream com erro.
    this.streamIdleTimeoutMs = options.streamIdleTimeoutMs ?? 4 * 60_000;
    this.streamConnectTimeoutMs = options.streamConnectTimeoutMs ?? 30_000;
  }

  async getProfile(): Promise<Record<string, unknown>> {
    const response = await this.request<Record<string, unknown>>(
      `/profiles/${encodeURIComponent(this.options.profileId)}`,
    );
    return response.data;
  }

  async setTargetState(target: ManagedTarget, active: boolean): Promise<boolean> {
    return (await this.setTargetStateDetailed(target, active)).changed;
  }

  async setTargetStateDetailed(
    target: ManagedTarget,
    active: boolean,
  ): Promise<{ changed: boolean; created: boolean }> {
    const result = (await this.syncTargetStates([{ ...target, active }])).get(
      managedTargetKey(target),
    );
    if (!result) throw new Error(`Resultado ausente para ${managedTargetKey(target)}`);
    if (result.error) throw result.error;
    return { changed: result.changed, created: result.created };
  }

  async syncTargetStates(
    requests: ManagedTargetStateRequest[],
  ): Promise<Map<string, ManagedTargetStateResult>> {
    const deduplicated = new Map<string, ManagedTargetStateRequest>();
    for (const request of requests) deduplicated.set(managedTargetKey(request), request);
    const results = new Map<string, ManagedTargetStateResult>();

    for (const kind of ["service", "category", "domain"] as const) {
      const grouped = [...deduplicated.values()].filter((request) => request.kind === kind);
      if (grouped.length === 0) continue;
      const endpoint = this.targetEndpoint(kind);
      let observed: Map<string, { id: string; active?: boolean }>;
      try {
        const current = await this.request<Array<{ id: string; active?: boolean }>>(endpoint);
        observed = new Map(current.data.map((item) => [item.id, item]));
      } catch (error) {
        const normalizedError = error instanceof Error ? error : new Error(String(error));
        for (const request of grouped) {
          results.set(managedTargetKey(request), {
            changed: false,
            created: false,
            removed: false,
            error: normalizedError,
          });
        }
        continue;
      }

      for (const target of grouped) {
        const key = managedTargetKey(target);
        const current = observed.get(target.id);
        try {
          if (target.remove) {
            if (!current) {
              results.set(key, { changed: false, created: false, removed: false });
              continue;
            }
            await this.request(`${endpoint}/${encodeURIComponent(target.id)}`, {
              method: "DELETE",
            });
            observed.delete(target.id);
            results.set(key, { changed: true, created: false, removed: true });
            continue;
          }
          if (!current && !target.active) {
            results.set(key, { changed: false, created: false, removed: false });
            continue;
          }
          if (current?.active === target.active) {
            results.set(key, { changed: false, created: false, removed: false });
            continue;
          }
          if (current) {
            await this.request(`${endpoint}/${encodeURIComponent(target.id)}`, {
              method: "PATCH",
              body: JSON.stringify({ active: target.active }),
            });
            observed.set(target.id, { ...current, active: target.active });
            results.set(key, { changed: true, created: false, removed: false });
          } else {
            await this.request(endpoint, {
              method: "POST",
              body: JSON.stringify({ id: target.id, active: target.active }),
            });
            observed.set(target.id, { id: target.id, active: target.active });
            results.set(key, { changed: true, created: true, removed: false });
          }
        } catch (error) {
          results.set(key, {
            changed: false,
            created: false,
            removed: false,
            error: error instanceof Error ? error : new Error(String(error)),
          });
        }
      }
    }
    return results;
  }

  async getLogsPage(input: { from: Date; cursor?: string }): Promise<LogsPage> {
    const query = new URLSearchParams({
      from: input.from.toISOString(),
      sort: "asc",
      limit: "1000",
      raw: "0",
    });
    if (input.cursor) query.set("cursor", input.cursor);
    const profile = encodeURIComponent(this.options.profileId);
    const response = await this.request<NextDnsLogEvent[]>(`/profiles/${profile}/logs?${query}`);
    const pagination = response.meta?.pagination as { cursor?: string | null } | undefined;
    const stream = response.meta?.stream as { id?: string | null } | undefined;
    return {
      events: response.data,
      nextCursor: pagination?.cursor ?? null,
      streamId: stream?.id ?? null,
    };
  }

  /**
   * Lê o stream SSE de logs. Termina normalmente quando o NextDNS fecha a conexão, quando o
   * sinal é abortado ou quando nada chega por `streamIdleTimeoutMs` (conexão "zumbi" após
   * queda de rede ou NAT). O chamador então refaz o backfill e abre um novo stream.
   */
  async *streamLogs(streamId: string | null, signal: AbortSignal): AsyncIterable<NextDnsLogEvent> {
    if (signal.aborted) return;
    const profile = encodeURIComponent(this.options.profileId);
    const query = streamId ? `?id=${encodeURIComponent(streamId)}` : "";
    const controller = new AbortController();
    const forwardAbort = () => controller.abort();
    signal.addEventListener("abort", forwardAbort, { once: true });
    let idle = false;
    let connectTimedOut = false;
    let timer = setTimeout(() => {
      connectTimedOut = true;
      controller.abort();
    }, this.streamConnectTimeoutMs);
    const armIdleTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        idle = true;
        controller.abort();
      }, this.streamIdleTimeoutMs);
    };

    try {
      let response: Response;
      try {
        response = await fetch(`${this.baseUrl}/profiles/${profile}/logs/stream${query}`, {
          headers: {
            Accept: "text/event-stream",
            "Cache-Control": "no-cache",
            "X-Api-Key": this.options.apiKey,
          },
          signal: controller.signal,
        });
      } catch (error) {
        if (signal.aborted) return;
        if (connectTimedOut) {
          throw new NextDnsApiError("Stream de logs não respondeu a tempo", 504);
        }
        throw error;
      }
      if (!response.ok || !response.body) {
        throw new NextDnsApiError(`Falha no stream de logs: HTTP ${response.status}`, response.status);
      }
      armIdleTimer();

      const queue: NextDnsLogEvent[] = [];
      const parser = createParser({
        maxBufferSize: 1_000_000,
        onEvent: (message) => {
          try {
            const event = JSON.parse(message.data) as NextDnsLogEvent;
            queue.push({ ...event, ...(message.id ? { streamId: message.id } : {}) });
          } catch {
            // A reconexão/backfill recupera qualquer evento inválido ou parcial.
          }
        },
      });
      const decoder = new TextDecoder();
      const reader = response.body.getReader();
      while (!signal.aborted) {
        let chunk: ReadableStreamReadResult<Uint8Array>;
        try {
          chunk = await reader.read();
        } catch (error) {
          if (idle || signal.aborted) break;
          throw error;
        }
        if (chunk.done) break;
        armIdleTimer();
        parser.feed(decoder.decode(chunk.value, { stream: true }));
        while (queue.length) {
          yield queue.shift()!;
        }
      }
      parser.feed(decoder.decode());
      parser.reset({ consume: true });
      while (queue.length) {
        yield queue.shift()!;
      }
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", forwardAbort);
      controller.abort();
    }
  }

  async removeCreatedDomain(domain: string): Promise<void> {
    const endpoint = this.targetEndpoint("domain");
    try {
      await this.request(`${endpoint}/${encodeURIComponent(domain)}`, { method: "DELETE" });
    } catch (error) {
      if (error instanceof NextDnsApiError && error.status === 404) return;
      throw error;
    }
  }

  private targetEndpoint(kind: ManagedTargetKind): string {
    const profile = encodeURIComponent(this.options.profileId);
    if (kind === "domain") {
      return `/profiles/${profile}/denylist`;
    }
    const child = kind === "service" ? "services" : "categories";
    return `/profiles/${profile}/parentalControl/${child}`;
  }

  private async request<T = Record<string, never>>(
    path: string,
    init: RequestInit = {},
  ): Promise<{ data: T; meta?: Record<string, unknown> }> {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      let response: Response;
      let text: string;
      try {
        response = await fetch(`${this.baseUrl}${path}`, {
          ...init,
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-Api-Key": this.options.apiKey,
            ...init.headers,
          },
          signal: init.signal ?? AbortSignal.timeout(15_000),
        });
        text = await response.text();
      } catch (error) {
        // Falha de rede ou tempo esgotado: tenta de novo, depois reporta de forma legível.
        if (init.signal?.aborted) throw error;
        if (attempt < 3) {
          await this.delay(attempt);
          continue;
        }
        throw new NextDnsApiError(
          `NextDNS inacessível: ${error instanceof Error ? error.message : "falha de rede"}`,
          503,
        );
      }
      if ((response.status === 429 || response.status >= 500) && attempt < 3) {
        await this.delay(attempt);
        continue;
      }
      let envelope: ApiEnvelope<T>;
      try {
        envelope = text ? (JSON.parse(text) as ApiEnvelope<T>) : {};
      } catch {
        throw new NextDnsApiError(
          `NextDNS respondeu HTTP ${response.status} em formato inesperado`,
          response.status,
        );
      }
      if (!response.ok || envelope.errors?.length) {
        const detail = envelope.errors?.map((error) => error.detail ?? error.code).join("; ");
        throw new NextDnsApiError(
          detail || `NextDNS respondeu HTTP ${response.status}`,
          response.status,
          envelope.errors,
        );
      }
      return {
        data: envelope.data as T,
        ...(envelope.meta ? { meta: envelope.meta } : {}),
      };
    }
    throw new NextDnsApiError("NextDNS indisponível após novas tentativas", 503);
  }

  private async delay(attempt: number): Promise<void> {
    if (this.retryDelayMs <= 0) return;
    await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs * 2 ** (attempt - 1)));
  }
}
