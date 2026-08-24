import { createParser } from "eventsource-parser";

export type ManagedTargetKind = "service" | "category" | "domain";

export interface ManagedTarget {
  kind: ManagedTargetKind;
  id: string;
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

  constructor(private readonly options: NextDnsClientOptions) {
    this.baseUrl = (options.baseUrl ?? "https://api.nextdns.io").replace(/\/$/, "");
    this.retryDelayMs = options.retryDelayMs ?? 250;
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
    const endpoint = this.targetEndpoint(target.kind);
    const current = await this.request<Array<{ id: string; active?: boolean }>>(endpoint);
    const observed = current.data.find((item) => item.id === target.id);
    if (!observed && !active) {
      return { changed: false, created: false };
    }
    if (observed?.active === active) {
      return { changed: false, created: false };
    }
    if (observed) {
      await this.request(
        `${endpoint}/${encodeURIComponent(target.id)}`,
        { method: "PATCH", body: JSON.stringify({ active }) },
      );
    } else {
      await this.request(endpoint, {
        method: "POST",
        body: JSON.stringify({ id: target.id, active }),
      });
    }
    return { changed: true, created: !observed };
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

  async *streamLogs(streamId: string | null, signal: AbortSignal): AsyncIterable<NextDnsLogEvent> {
    const profile = encodeURIComponent(this.options.profileId);
    const query = streamId ? `?id=${encodeURIComponent(streamId)}` : "";
    const response = await fetch(`${this.baseUrl}/profiles/${profile}/logs/stream${query}`, {
      headers: {
        Accept: "text/event-stream",
        "Cache-Control": "no-cache",
        "X-Api-Key": this.options.apiKey,
      },
      signal,
    });
    if (!response.ok || !response.body) {
      throw new NextDnsApiError(`Falha no stream de logs: HTTP ${response.status}`, response.status);
    }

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
      const chunk = await reader.read();
      if (chunk.done) break;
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
  }

  async removeCreatedDomain(domain: string): Promise<void> {
    const endpoint = this.targetEndpoint("domain");
    await this.request(`${endpoint}/${encodeURIComponent(domain)}`, { method: "DELETE" });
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
    let lastError: unknown;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const response = await fetch(`${this.baseUrl}${path}`, {
          ...init,
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-Api-Key": this.options.apiKey,
            ...init.headers,
          },
          signal: init.signal ?? AbortSignal.timeout(15_000),
        });
        const text = await response.text();
        const envelope = text ? (JSON.parse(text) as ApiEnvelope<T>) : {};

        if ((response.status === 429 || response.status >= 500) && attempt < 3) {
          await this.delay(attempt);
          continue;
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
      } catch (error) {
        lastError = error;
        if (error instanceof NextDnsApiError || attempt === 3) {
          throw error;
        }
        await this.delay(attempt);
      }
    }
    throw lastError;
  }

  private async delay(attempt: number): Promise<void> {
    if (this.retryDelayMs <= 0) return;
    await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs * 2 ** (attempt - 1)));
  }
}
