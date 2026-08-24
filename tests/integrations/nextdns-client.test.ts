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
});
