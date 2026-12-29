import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { AddressInfo } from "node:net";
import { afterEach, describe, expect, test } from "vitest";
import { NextDnsClient } from "../../src/integrations/nextdns-client.js";

let closeServer: (() => Promise<void>) | undefined;

afterEach(async () => {
  await closeServer?.();
  closeServer = undefined;
});

async function fakeApi(
  handler: (request: IncomingMessage, response: ServerResponse, body: string) => void,
): Promise<string> {
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += String(chunk)));
    request.on("end", () => handler(request, response, body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closeServer = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe("NextDnsClient", () => {
  test("reconciles a domain batch with one collection read and differential writes", async () => {
    const calls: Array<{ method?: string; url?: string; body: string }> = [];
    const baseUrl = await fakeApi((request, response, body) => {
      calls.push({ method: request.method, url: request.url, body });
      response.setHeader("content-type", "application/json");
      if (request.method === "GET") {
        response.end(JSON.stringify({ data: [{ id: "youtube.com", active: true }] }));
        return;
      }
      response.statusCode = 204;
      response.end();
    });
    const client = new NextDnsClient({ apiKey: "secret", profileId: "abc123", baseUrl });

    const results = await client.syncTargetStates([
      { kind: "domain", id: "youtube.com", active: true },
      { kind: "domain", id: "googlevideo.com", active: true },
    ]);

    expect(calls.filter((call) => call.method === "GET")).toHaveLength(1);
    expect(calls.filter((call) => call.method === "POST")).toEqual([
      {
        method: "POST",
        url: "/profiles/abc123/denylist",
        body: JSON.stringify({ id: "googlevideo.com", active: true }),
      },
    ]);
    expect(results.get("domain:youtube.com")).toEqual(
      expect.objectContaining({ changed: false, created: false }),
    );
    expect(results.get("domain:googlevideo.com")).toEqual(
      expect.objectContaining({ changed: true, created: true }),
    );
  });

  test("writes at most four domains at a time and announces every write", async () => {
    let open = 0;
    let peak = 0;
    const baseUrl = await fakeApi((request, response) => {
      response.setHeader("content-type", "application/json");
      if (request.method === "GET") return void response.end(JSON.stringify({ data: [] }));
      open += 1;
      peak = Math.max(peak, open);
      setTimeout(() => {
        open -= 1;
        response.statusCode = 204;
        response.end();
      }, 20);
    });
    const client = new NextDnsClient({ apiKey: "secret", profileId: "abc123", baseUrl });
    let writes = 0;
    client.onWrite = () => (writes += 1);

    const requests = Array.from({ length: 12 }, (_, index) => ({
      kind: "domain" as const,
      id: `site${index}.example`,
      active: true,
    }));
    const results = await client.syncTargetStates(requests);

    expect(results.size).toBe(12);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(4);
    expect(writes).toBe(12);
  });

  test("never asks NextDNS for a service that only the panel knows", async () => {
    let calls = 0;
    const baseUrl = await fakeApi((_request, response) => {
      calls += 1;
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ data: [] }));
    });
    const client = new NextDnsClient({ apiKey: "secret", profileId: "abc123", baseUrl });

    const results = await client.syncTargetStates([
      { kind: "service", id: "youtube-kids", active: true },
    ]);

    expect(calls).toBe(0);
    expect(results.get("service:youtube-kids")).toMatchObject({ changed: false });
  });

  test("isolates item errors and continues the remaining batch", async () => {
    const written: string[] = [];
    const baseUrl = await fakeApi((request, response, body) => {
      response.setHeader("content-type", "application/json");
      if (request.method === "GET") {
        response.end(JSON.stringify({ data: [] }));
        return;
      }
      const parsed = JSON.parse(body) as { id: string };
      written.push(parsed.id);
      if (parsed.id === "broken.example") {
        response.end(JSON.stringify({ errors: [{ code: "invalid", detail: "invalid domain" }] }));
        return;
      }
      response.statusCode = 204;
      response.end();
    });
    const client = new NextDnsClient({ apiKey: "secret", profileId: "abc123", baseUrl });

    const results = await client.syncTargetStates([
      { kind: "domain", id: "broken.example", active: true },
      { kind: "domain", id: "working.example", active: true },
    ]);

    expect(written).toEqual(["broken.example", "working.example"]);
    expect(results.get("domain:broken.example")?.error?.message).toBe("invalid domain");
    expect(results.get("domain:working.example")?.changed).toBe(true);
  });

  test("removes an observed domain without creating absent inactive entries", async () => {
    const methods: string[] = [];
    const baseUrl = await fakeApi((request, response) => {
      methods.push(request.method ?? "");
      response.setHeader("content-type", "application/json");
      if (request.method === "GET") {
        response.end(JSON.stringify({ data: [{ id: "old.example", active: false }] }));
        return;
      }
      response.statusCode = 204;
      response.end();
    });
    const client = new NextDnsClient({ apiKey: "secret", profileId: "abc123", baseUrl });

    const results = await client.syncTargetStates([
      { kind: "domain", id: "old.example", active: false, remove: true },
      { kind: "domain", id: "absent.example", active: false },
    ]);

    expect(methods).toEqual(["GET", "DELETE"]);
    expect(results.get("domain:old.example")?.removed).toBe(true);
    expect(results.get("domain:absent.example")?.changed).toBe(false);
  });

  test("patches an existing service using the child endpoint and API key", async () => {
    const calls: Array<{ method?: string; url?: string; key?: string; body: string }> = [];
    const baseUrl = await fakeApi((request, response, body) => {
      calls.push({
        method: request.method,
        url: request.url,
        key: request.headers["x-api-key"] as string,
        body,
      });
      if (request.method === "GET") {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ data: [{ id: "youtube", active: false }] }));
      } else {
        response.statusCode = 204;
        response.end();
      }
    });
    const client = new NextDnsClient({ apiKey: "secret", profileId: "abc123", baseUrl });

    expect(await client.setTargetState({ kind: "service", id: "youtube" }, true)).toBe(true);
    expect(calls[1]).toEqual({
      method: "PATCH",
      url: "/profiles/abc123/parentalControl/services/youtube",
      key: "secret",
      body: JSON.stringify({ active: true }),
    });
  });

  test("does not write when the observed state already matches", async () => {
    let calls = 0;
    const baseUrl = await fakeApi((_request, response) => {
      calls += 1;
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ data: [{ id: "netflix", active: true }] }));
    });
    const client = new NextDnsClient({ apiKey: "secret", profileId: "abc123", baseUrl });

    expect(await client.setTargetState({ kind: "service", id: "netflix" }, true)).toBe(false);
    expect(calls).toBe(1);
  });

  test("treats an errors envelope with HTTP 200 as failure", async () => {
    const baseUrl = await fakeApi((_request, response) => {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ errors: [{ code: "invalid", detail: "invalid profile" }] }));
    });
    const client = new NextDnsClient({ apiKey: "secret", profileId: "bad", baseUrl });

    await expect(client.getProfile()).rejects.toThrow("invalid profile");
  });

  test("retries server failures and eventually returns data", async () => {
    let attempts = 0;
    const baseUrl = await fakeApi((_request, response) => {
      attempts += 1;
      response.setHeader("content-type", "application/json");
      if (attempts < 3) {
        response.statusCode = 500;
        response.end(JSON.stringify({ errors: [{ code: "internal" }] }));
      } else {
        response.end(JSON.stringify({ data: { id: "abc123", name: "Casa" } }));
      }
    });
    const client = new NextDnsClient({
      apiKey: "secret",
      profileId: "abc123",
      baseUrl,
      retryDelayMs: 0,
    });

    expect(await client.getProfile()).toEqual({ id: "abc123", name: "Casa" });
    expect(attempts).toBe(3);
  });

  test("does not retry malformed successful responses", async () => {
    let attempts = 0;
    const baseUrl = await fakeApi((_request, response) => {
      attempts += 1;
      response.setHeader("content-type", "application/json");
      response.end("not-json");
    });
    const client = new NextDnsClient({
      apiKey: "secret",
      profileId: "abc123",
      baseUrl,
      retryDelayMs: 0,
    });

    await expect(client.getProfile()).rejects.toThrow();
    expect(attempts).toBe(1);
  });

  test("treats deletion of an already absent managed domain as success", async () => {
    const baseUrl = await fakeApi((request, response) => {
      expect(request.method).toBe("DELETE");
      expect(request.url).toBe("/profiles/abc123/denylist/example.com");
      response.statusCode = 404;
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ errors: [{ code: "notFound" }] }));
    });
    const client = new NextDnsClient({ apiKey: "secret", profileId: "abc123", baseUrl });

    await expect(client.removeCreatedDomain("example.com")).resolves.toBeUndefined();
  });

  test("loads a paginated logs page and exposes the stream checkpoint", async () => {
    const baseUrl = await fakeApi((request, response) => {
      expect(request.url).toContain("/profiles/abc123/logs?");
      expect(request.url).toContain("sort=asc");
      expect(request.url).toContain("limit=1000");
      expect(request.url).toContain("cursor=next-page");
      response.setHeader("content-type", "application/json");
      response.end(
        JSON.stringify({
          data: [{ timestamp: "2026-08-24T13:00:00Z", domain: "youtube.com", status: "default" }],
          meta: { pagination: { cursor: null }, stream: { id: "stream-42" } },
        }),
      );
    });
    const client = new NextDnsClient({ apiKey: "secret", profileId: "abc123", baseUrl });

    const page = await client.getLogsPage({
      from: new Date("2026-08-24T12:00:00Z"),
      cursor: "next-page",
    });
    expect(page.events[0]?.domain).toBe("youtube.com");
    expect(page.nextCursor).toBeNull();
    expect(page.streamId).toBe("stream-42");
  });

  test("parses SSE log events and carries their resume id", async () => {
    const baseUrl = await fakeApi((request, response) => {
      expect(request.url).toBe("/profiles/abc123/logs/stream?id=checkpoint");
      response.setHeader("content-type", "text/event-stream");
      response.end(
        'id: event-2\ndata: {"timestamp":"2026-08-24T13:00:00Z","domain":"youtube.com","status":"default"}\n\n',
      );
    });
    const client = new NextDnsClient({ apiKey: "secret", profileId: "abc123", baseUrl });
    const events = [];
    for await (const event of client.streamLogs("checkpoint", new AbortController().signal)) {
      events.push(event);
    }

    expect(events).toEqual([
      expect.objectContaining({ domain: "youtube.com", streamId: "event-2" }),
    ]);
  });

  test("ends a silent stream quietly so the ingestor can reconnect", async () => {
    const baseUrl = await fakeApi((_request, response) => {
      response.setHeader("content-type", "text/event-stream");
      response.write(
        'id: event-1\ndata: {"timestamp":"2026-08-24T13:00:00Z","domain":"youtube.com","status":"default"}\n\n',
      );
      // A conexão fica aberta sem enviar mais nada, como após uma queda silenciosa de rede.
    });
    const client = new NextDnsClient({
      apiKey: "secret",
      profileId: "abc123",
      baseUrl,
      streamIdleTimeoutMs: 200,
    });
    const startedAt = Date.now();
    const events = [];
    for await (const event of client.streamLogs(null, new AbortController().signal)) {
      events.push(event);
    }

    expect(events).toEqual([expect.objectContaining({ streamId: "event-1" })]);
    expect(Date.now() - startedAt).toBeLessThan(5_000);
  });

  test("retries a network failure before giving up", async () => {
    const client = new NextDnsClient({
      apiKey: "secret",
      profileId: "abc123",
      baseUrl: "http://127.0.0.1:9",
      retryDelayMs: 0,
    });

    await expect(client.getProfile()).rejects.toThrow("NextDNS inacessível");
  });
});

