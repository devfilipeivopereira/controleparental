import { createServer } from "node:http";
import { AddressInfo } from "node:net";
import { afterEach, describe, expect, test } from "vitest";
import { SupabaseAuthClient } from "../../src/integrations/supabase-auth.js";

let closeServer: (() => Promise<void>) | undefined;
afterEach(async () => closeServer?.());

async function authServer(userId: string): Promise<string> {
  const server = createServer((request, response) => {
    expect(request.headers.apikey).toBe("anon-key");
    response.setHeader("content-type", "application/json");
    if (request.url?.includes("grant_type=refresh_token")) {
      response.end(
        JSON.stringify({
          access_token: "refreshed-access",
          refresh_token: "refreshed-refresh",
          expires_in: 3600,
          user: { id: userId, email: "admin@example.com" },
        }),
      );
    } else if (request.url?.startsWith("/auth/v1/token")) {
      response.end(
        JSON.stringify({
          access_token: "access-token",
          refresh_token: "refresh-token",
          expires_in: 3600,
          user: { id: userId, email: "admin@example.com" },
        }),
      );
    } else if (request.url === "/auth/v1/user") {
      expect(request.headers.authorization).toBe("Bearer access-token");
      response.end(JSON.stringify({ id: userId, email: "admin@example.com" }));
    } else if (request.url === "/auth/v1/logout") {
      expect(request.method).toBe("POST");
      expect(request.headers.authorization).toBe("Bearer access-token");
      response.statusCode = 204;
      response.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closeServer = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe("SupabaseAuthClient", () => {
  test("logs in and verifies the configured administrator UUID", async () => {
    const adminId = "11111111-1111-4111-8111-111111111111";
    const client = new SupabaseAuthClient({
      baseUrl: await authServer(adminId),
      anonKey: "anon-key",
      adminUserId: adminId,
    });

    const session = await client.login("admin@example.com", "password");
    expect(session).toEqual(expect.objectContaining({ accessToken: "access-token", userId: adminId }));
    expect(await client.getUser("access-token")).toEqual({ id: adminId, email: "admin@example.com" });
  });

  test("rejects a valid Supabase user who is not the configured administrator", async () => {
    const client = new SupabaseAuthClient({
      baseUrl: await authServer("22222222-2222-4222-8222-222222222222"),
      anonKey: "anon-key",
      adminUserId: "11111111-1111-4111-8111-111111111111",
    });

    await expect(client.login("other@example.com", "password")).rejects.toThrow("não autorizado");
  });

  test("refreshes and revokes an administrator session", async () => {
    const adminId = "11111111-1111-4111-8111-111111111111";
    const client = new SupabaseAuthClient({
      baseUrl: await authServer(adminId),
      anonKey: "anon-key",
      adminUserId: adminId,
    });

    expect(await client.refresh("refresh-token")).toEqual(
      expect.objectContaining({ accessToken: "refreshed-access", userId: adminId }),
    );
    await expect(client.logout("access-token")).resolves.toBeUndefined();
  });
});
