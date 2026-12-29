import { newDb } from "pg-mem";
import type { Pool } from "pg";
import request from "supertest";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { runMigrations } from "../../src/db/migrations.js";
import { RuleRepository } from "../../src/db/rule-repository.js";
import { SyncRepository } from "../../src/db/sync-repository.js";
import { UsageRepository } from "../../src/db/usage-repository.js";
import { createApp } from "../../src/http/app.js";
import {
  AuthRejectedError,
  AuthUnavailableError,
} from "../../src/integrations/supabase-auth.js";

const adminId = "11111111-1111-4111-8111-111111111111";
const baseRule = {
  name: "YouTube",
  enabled: true,
  scheduleEnabled: true,
  quotaEnabled: false,
  targets: [{ kind: "service", id: "youtube" }],
  days: Array.from({ length: 7 }, (_, index) => ({
    weekday: index + 1,
    quotaMinutes: null,
    windows: [{ start: "18:00", end: "20:00" }],
  })),
};

const continuousCategoryRule = {
  name: "Jogos",
  enabled: true,
  scheduleEnabled: false,
  quotaEnabled: false,
  targets: [{ kind: "category", id: "gaming" }],
  days: Array.from({ length: 7 }, (_, index) => ({
    weekday: index + 1,
    quotaMinutes: null,
    windows: [],
  })),
};

let pool: Pool;

beforeEach(async () => {
  const database = newDb();
  const adapter = database.adapters.createPg();
  pool = new adapter.Pool() as Pool;
  await runMigrations(pool);
});

function makeApp(
  releaseTargets = vi.fn().mockResolvedValue(undefined),
  getUser = vi.fn().mockResolvedValue({ id: adminId, email: "admin@example.com" }),
  reconcilerOverrides: {
    getStatuses?: ReturnType<typeof vi.fn>;
    reconcile?: ReturnType<typeof vi.fn>;
  } = {},
  staticDirectory?: string,
  authOverrides: { login?: ReturnType<typeof vi.fn> } = {},
) {
  const rules = new RuleRepository(pool);
  const usage = new UsageRepository(pool);
  const sync = new SyncRepository(pool);
  return createApp({
    production: true,
    publicBaseUrl: "https://dns.filipeivopereira.com",
    auth: {
      login: vi.fn().mockResolvedValue({
        accessToken: "access-token",
        refreshToken: "refresh-token",
        expiresIn: 3600,
        userId: adminId,
        email: "admin@example.com",
      }),
      refresh: vi.fn().mockResolvedValue({
        accessToken: "new-access",
        refreshToken: "new-refresh",
        expiresIn: 3600,
        userId: adminId,
        email: "admin@example.com",
      }),
      logout: vi.fn().mockResolvedValue(undefined),
      getUser,
      ...authOverrides,
    },
    rules,
    usage,
    sync,
    catalog: {
      getCatalog: vi.fn().mockResolvedValue({
        services: [
          {
            id: "youtube",
            name: "YouTube",
            domains: ["youtube.com"],
            group: "streaming",
            iconKey: "youtube",
          },
          {
            id: "netflix",
            name: "Netflix",
            domains: ["netflix.com"],
            group: "streaming",
            iconKey: "netflix",
          },
        ],
        categories: [],
        sourceCommit: "test",
        refreshedAt: new Date(),
        source: "database",
      }),
    },
    reconciler: {
      getStatuses: reconcilerOverrides.getStatuses ?? vi.fn().mockResolvedValue([]),
      reconcile: reconcilerOverrides.reconcile ?? vi.fn().mockResolvedValue([]),
      releaseTargets,
    },
    nextDns: { getProfile: vi.fn().mockResolvedValue({ id: "profile" }) },
    syncNow: vi.fn().mockResolvedValue(undefined),
    staticDirectory,
  });
}

describe("HTTP app security and API", () => {
  test("exposes a minimal public health response", async () => {
    const response = await request(makeApp()).get("/health").expect(200);
    expect(response.body).toEqual({ status: "ok" });
    expect(JSON.stringify(response.body)).not.toContain("profile");
  });

  test("logs in using secure HttpOnly strict cookies", async () => {
    const response = await request(makeApp())
      .post("/api/auth/login")
      .send({ email: "admin@example.com", password: "very-secret" })
      .expect(200);
    const cookies = response.headers["set-cookie"] as unknown as string[];
    expect(cookies.join("\n")).toMatch(/pc_access=.*HttpOnly.*Secure.*SameSite=Strict/i);
    expect(cookies.join("\n")).toMatch(/pc_refresh=.*HttpOnly.*Secure.*SameSite=Strict/i);
    expect(cookies.join("\n")).toMatch(/pc_csrf=.*Secure.*SameSite=Strict/i);
    expect(response.body).toEqual({ user: { id: adminId, email: "admin@example.com" } });
  });

  test("rejects state changes without CSRF and accepts a matching token", async () => {
    const app = makeApp();
    const cookie = "pc_access=access-token; pc_csrf=csrf-token";
    await request(app).post("/api/rules").set("Cookie", cookie).send(baseRule).expect(403);

    const response = await request(app)
      .post("/api/rules")
      .set("Cookie", cookie)
      .set("x-csrf-token", "csrf-token")
      .send(baseRule)
      .expect(201);
    expect(response.body.rule).toEqual(expect.objectContaining({ name: "YouTube" }));
  });

  test("serves the SPA shell for root and direct client-side routes", async () => {
    const staticDirectory = await mkdtemp(path.join(tmpdir(), "parental-control-spa-"));
    await writeFile(
      path.join(staticDirectory, "index.html"),
      "<!doctype html><html><body>Controle Parental</body></html>",
    );
    const app = makeApp(undefined, undefined, {}, staticDirectory);

    for (const route of ["/", "/login", "/regras/nova", "/regras/rule-1/editar"]) {
      const response = await request(app).get(route).expect(200);
      expect(response.type).toMatch(/html/);
      expect(response.text).toContain("Controle Parental");
    }
  });

  test("lets the installed application notice a new version right away", async () => {
    const staticDirectory = await mkdtemp(path.join(tmpdir(), "parental-control-pwa-"));
    await writeFile(path.join(staticDirectory, "sw.js"), "");
    await writeFile(path.join(staticDirectory, "manifest.webmanifest"), "{}");
    const app = makeApp(undefined, undefined, {}, staticDirectory);

    const worker = await request(app).get("/sw.js").expect(200);
    expect(worker.headers["cache-control"]).toBe("no-cache");
    const manifest = await request(app).get("/manifest.webmanifest").expect(200);
    expect(manifest.headers["cache-control"]).toBe("no-cache");
    expect(manifest.type).toBe("application/manifest+json");
  });

  test("creates independent service rules through the protected bulk endpoint", async () => {
    const app = makeApp();
    const response = await request(app)
      .post("/api/rules/bulk")
      .set("Cookie", "pc_access=access-token; pc_csrf=csrf-token")
      .set("x-csrf-token", "csrf-token")
      .send({
        serviceIds: ["youtube", "netflix"],
        enabled: true,
        scheduleEnabled: true,
        quotaEnabled: false,
        days: baseRule.days,
      })
      .expect(201);

    expect(response.body.rules).toHaveLength(2);
    expect(
      response.body.rules.map((rule: { targets: Array<{ id: string }> }) => rule.targets[0]?.id),
    ).toEqual(["youtube", "netflix"]);
    expect(response.body.rules.every((rule: { targets: unknown[] }) => rule.targets.length === 1)).toBe(
      true,
    );
  });

  test("creates and safely deletes one continuous category rule", async () => {
    const app = makeApp();
    const cookie = "pc_access=access-token; pc_csrf=csrf-token";
    const repository = new RuleRepository(pool);

    const created = await request(app)
      .post("/api/rules")
      .set("Cookie", cookie)
      .set("x-csrf-token", "csrf-token")
      .send(continuousCategoryRule)
      .expect(201);

    expect(created.body.rule).toEqual(
      expect.objectContaining({
        name: "Jogos",
        scheduleEnabled: false,
        quotaEnabled: false,
        targets: [expect.objectContaining({ kind: "category", id: "gaming" })],
      }),
    );

    const conflict = await request(app)
      .post("/api/rules")
      .set("Cookie", cookie)
      .set("x-csrf-token", "csrf-token")
      .send(continuousCategoryRule)
      .expect(400);
    expect(conflict.body.error).toMatch(/já pertence/i);

    await request(app)
      .delete(`/api/rules/${created.body.rule.id}`)
      .set("Cookie", cookie)
      .set("x-csrf-token", "csrf-token")
      .expect(204);

    expect(await repository.getById(created.body.rule.id)).toBeNull();
    expect(
      await repository.listPendingTargetReleases(new Date("2030-08-26T12:00:00Z")),
    ).toEqual([expect.objectContaining({ kind: "category", externalId: "gaming" })]);
    const audit = await pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM parental_control.audit_events WHERE action = 'rule.deleted'",
    );
    expect(Number(audit.rows[0]?.count)).toBe(1);
  });

  test("rejects a bulk write without CSRF", async () => {
    await request(makeApp())
      .post("/api/rules/bulk")
      .set("Cookie", "pc_access=access-token; pc_csrf=csrf-token")
      .send({ serviceIds: ["youtube"] })
      .expect(403);
  });

  test("serves dashboard state without running reconciliation", async () => {
    const getStatuses = vi.fn().mockResolvedValue([]);
    const reconcile = vi.fn().mockResolvedValue([]);
    const app = makeApp(undefined, undefined, { getStatuses, reconcile });

    await request(app)
      .get("/api/dashboard")
      .set("Cookie", "pc_access=access-token")
      .expect(200);

    expect(getStatuses).toHaveBeenCalledTimes(1);
    expect(reconcile).not.toHaveBeenCalled();
  });

  test("marks catalog services that already have a rule", async () => {
    const app = makeApp();
    await new RuleRepository(pool).create(baseRule, adminId);

    const response = await request(app)
      .get("/api/catalog")
      .set("Cookie", "pc_access=access-token")
      .expect(200);

    expect(
      response.body.services.find((service: { id: string }) => service.id === "youtube"),
    ).toEqual(expect.objectContaining({ configuredRuleId: expect.any(String) }));
    expect(
      response.body.services.find((service: { id: string }) => service.id === "netflix"),
    ).not.toHaveProperty("configuredRuleId");
  });

  test("requires an authenticated administrator for private endpoints", async () => {
    await request(makeApp()).get("/api/dashboard").expect(401);
    const response = await request(makeApp())
      .get("/api/auth/me")
      .set("Cookie", "pc_access=access-token")
      .expect(200);
    expect(response.body.user.id).toBe(adminId);
  });

  test("keeps the refresh session when only the access token has expired", async () => {
    const app = makeApp(
      undefined,
      vi.fn().mockRejectedValue(new Error("access token expired")),
    );
    const expired = await request(app)
      .get("/api/auth/me")
      .set("Cookie", "pc_access=expired; pc_refresh=refresh-token; pc_csrf=csrf-token")
      .expect(401);
    const cleared = (expired.headers["set-cookie"] as unknown as string[]).join("\n");
    expect(cleared).toContain("pc_access=");
    expect(cleared).not.toContain("pc_refresh=");
    expect(cleared).not.toContain("pc_csrf=");

    await request(app)
      .post("/api/auth/refresh")
      .set("Cookie", "pc_refresh=refresh-token; pc_csrf=csrf-token")
      .set("x-csrf-token", "csrf-token")
      .expect(200);
  });

  test("rate limits failed login attempts and validates request bodies", async () => {
    const login = vi.fn(async (_email: string, password: string) => {
      if (password !== "very-secret") throw new AuthRejectedError("Invalid login credentials", 400);
      return {
        accessToken: "access-token",
        refreshToken: "refresh-token",
        expiresIn: 3600,
        userId: adminId,
        email: "admin@example.com",
      };
    });
    const app = makeApp(undefined, undefined, {}, undefined, { login });
    await request(app).post("/api/auth/login").send({ email: "not-an-email", password: "short" }).expect(400);
    // Entrar com sucesso em vários aparelhos não bloqueia o responsável.
    for (let attempt = 0; attempt < 12; attempt += 1) {
      await request(app)
        .post("/api/auth/login")
        .set("x-forwarded-for", "198.51.100.23")
        .send({ email: "admin@example.com", password: "very-secret" })
        .expect(200);
    }
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await request(app)
        .post("/api/auth/login")
        .set("x-forwarded-for", "198.51.100.22")
        .send({ email: "admin@example.com", password: "wrong-password" })
        .expect(401);
    }
    await request(app)
      .post("/api/auth/login")
      .set("x-forwarded-for", "198.51.100.22")
      .send({ email: "admin@example.com", password: "very-secret" })
      .expect(429);
  });

  test("creates and replaces a temporary override through the protected endpoint", async () => {
    const app = makeApp();
    const rule = await new RuleRepository(pool).create(baseRule, adminId);
    const cookie = "pc_access=access-token; pc_csrf=csrf-token";
    await request(app)
      .post(`/api/rules/${rule.id}/override`)
      .set("Cookie", cookie)
      .set("x-csrf-token", "csrf-token")
      .send({ mode: "block", expiresAt: new Date(Date.now() + 30 * 60_000).toISOString() })
      .expect(204);
    const response = await request(app)
      .get(`/api/rules/${rule.id}`)
      .set("Cookie", "pc_access=access-token")
      .expect(200);
    expect(response.body.rule.override.mode).toBe("block");
  });

  test("reports log prerequisites without exposing profile credentials", async () => {
    const response = await request(makeApp())
      .post("/api/integration/test")
      .set("Cookie", "pc_access=access-token; pc_csrf=csrf-token")
      .set("x-csrf-token", "csrf-token")
      .expect(200);

    expect(response.body).toEqual({
      ok: true,
      logs: { enabled: false, domainsVisible: false, ready: false },
    });
    expect(JSON.stringify(response.body)).not.toMatch(/profile|key|secret|credential/i);
  });

  test("queues a removed target after updating a rule", async () => {
    const releaseTargets = vi.fn().mockResolvedValue(undefined);
    const app = makeApp(releaseTargets);
    const repository = new RuleRepository(pool);
    const rule = await repository.create(baseRule, adminId);
    const cookie = "pc_access=access-token; pc_csrf=csrf-token";
    await request(app)
      .put(`/api/rules/${rule.id}`)
      .set("Cookie", cookie)
      .set("x-csrf-token", "csrf-token")
      .send({ ...baseRule, targets: [{ kind: "domain", id: "videos.example.com" }] })
      .expect(200);

    const loaded = await repository.getById(rule.id);
    expect(loaded?.targets).toEqual([expect.objectContaining({ id: "videos.example.com" })]);
    expect(releaseTargets).not.toHaveBeenCalled();
    expect(
      await repository.listPendingTargetReleases(new Date("2030-08-25T12:00:00Z")),
    ).toEqual([expect.objectContaining({ kind: "service", externalId: "youtube" })]);
  });
});

describe("session lifecycle", () => {
  const session = {
    accessToken: "access-token",
    refreshToken: "refresh-token",
    expiresIn: 31_536_000,
    userId: adminId,
    email: "admin@example.com",
  };

  function jwt(claims: Record<string, unknown>): string {
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    return `${encode({ alg: "HS256", typ: "JWT" })}.${encode(claims)}.signature`;
  }

  function buildApp(overrides: {
    getUser?: ReturnType<typeof vi.fn>;
    refresh?: ReturnType<typeof vi.fn>;
    logout?: ReturnType<typeof vi.fn>;
    reconcile?: ReturnType<typeof vi.fn>;
    session?: { freshMs?: number; graceMs?: number };
    reconcileBudgetMs?: number;
  } = {}) {
    const auth = {
      login: vi.fn().mockResolvedValue(session),
      refresh: overrides.refresh ?? vi.fn().mockResolvedValue({
        ...session,
        accessToken: "new-access",
        refreshToken: "new-refresh",
      }),
      logout: overrides.logout ?? vi.fn().mockResolvedValue(undefined),
      getUser: overrides.getUser ?? vi.fn().mockResolvedValue({ id: adminId, email: "admin@example.com" }),
    };
    const app = createApp({
      production: true,
      publicBaseUrl: "https://dns.filipeivopereira.com",
      auth,
      rules: new RuleRepository(pool),
      usage: new UsageRepository(pool),
      sync: new SyncRepository(pool),
      catalog: { getCatalog: vi.fn().mockResolvedValue({ services: [], categories: [], sourceCommit: null, refreshedAt: new Date(), source: "database" }) },
      reconciler: {
        getStatuses: vi.fn().mockResolvedValue([]),
        reconcile: overrides.reconcile ?? vi.fn().mockResolvedValue([]),
      },
      nextDns: { getProfile: vi.fn().mockResolvedValue({}) },
      syncNow: vi.fn().mockResolvedValue(undefined),
      ...(overrides.session ? { session: overrides.session } : {}),
      ...(overrides.reconcileBudgetMs !== undefined ? { reconcileBudgetMs: overrides.reconcileBudgetMs } : {}),
    });
    return { app, auth };
  }

  function cookiesOf(response: request.Response): string {
    return ((response.headers["set-cookie"] as unknown as string[] | undefined) ?? []).join("\n");
  }

  test("logs out without any valid token and always clears every session cookie", async () => {
    const { app, auth } = buildApp();
    const response = await request(app).post("/api/auth/logout").expect(204);
    const cleared = cookiesOf(response);
    expect(cleared).toMatch(/pc_access=;/);
    expect(cleared).toMatch(/pc_refresh=;/);
    expect(cleared).toMatch(/pc_csrf=;/);
    expect(auth.logout).not.toHaveBeenCalled();
  });

  test("revokes the Supabase session on logout without requiring the CSRF token", async () => {
    const { app, auth } = buildApp();
    await request(app)
      .post("/api/auth/logout")
      .set("Cookie", "pc_access=access-token; pc_refresh=refresh-token")
      .expect(204);
    expect(auth.logout).toHaveBeenCalledWith("access-token");
  });

  test("still logs out when Supabase cannot revoke the session", async () => {
    const { app } = buildApp({
      logout: vi.fn().mockRejectedValue(new AuthUnavailableError("down")),
    });
    const response = await request(app)
      .post("/api/auth/logout")
      .set("Cookie", "pc_access=access-token; pc_refresh=refresh-token; pc_csrf=csrf")
      .expect(204);
    expect(cookiesOf(response)).toMatch(/pc_refresh=;/);
  });

  test("uses the refresh token to revoke a session whose access cookie already expired", async () => {
    const { app, auth } = buildApp();
    await request(app).post("/api/auth/logout").set("Cookie", "pc_refresh=refresh-token").expect(204);
    expect(auth.refresh).toHaveBeenCalledWith("refresh-token");
    expect(auth.logout).toHaveBeenCalledWith("new-access");
  });

  test("answers 503 and keeps the cookies when Supabase is unavailable", async () => {
    const { app } = buildApp({
      getUser: vi.fn().mockRejectedValue(new AuthUnavailableError("timeout")),
    });
    const response = await request(app)
      .get("/api/auth/me")
      .set("Cookie", "pc_access=access-token; pc_refresh=refresh-token")
      .expect(503);
    expect(response.body.code).toBe("auth_unavailable");
    expect(cookiesOf(response)).not.toContain("pc_access=");
  });

  test("keeps the administrator connected through a short Supabase outage", async () => {
    const getUser = vi
      .fn()
      .mockResolvedValueOnce({ id: adminId, email: "admin@example.com" })
      .mockRejectedValue(new AuthUnavailableError("timeout"));
    const { app } = buildApp({ getUser, session: { freshMs: 0 } });
    await request(app).get("/api/auth/me").set("Cookie", "pc_access=access-token").expect(200);
    await request(app).get("/api/auth/me").set("Cookie", "pc_access=access-token").expect(200);
    expect(getUser).toHaveBeenCalledTimes(2);
  });

  test("reuses a recent validation instead of calling Supabase on every request", async () => {
    const getUser = vi.fn().mockResolvedValue({ id: adminId, email: "admin@example.com" });
    const { app } = buildApp({ getUser });
    for (let index = 0; index < 3; index += 1) {
      await request(app).get("/api/auth/me").set("Cookie", "pc_access=access-token").expect(200);
    }
    expect(getUser).toHaveBeenCalledTimes(1);
  });

  test("rejects an expired JWT locally without calling Supabase", async () => {
    const getUser = vi.fn().mockResolvedValue({ id: adminId, email: "admin@example.com" });
    const { app } = buildApp({ getUser });
    const expired = jwt({ sub: adminId, exp: Math.floor(Date.now() / 1000) - 60 });
    const response = await request(app)
      .get("/api/auth/me")
      .set("Cookie", `pc_access=${expired}`)
      .expect(401);
    expect(response.body.code).toBe("session_expired");
    expect(getUser).not.toHaveBeenCalled();
  });

  test("renews without CSRF, keeps the current CSRF token and slides the session window", async () => {
    const { app } = buildApp();
    const csrf = "abcdefghijklmnopqrstuvwxyz012345";
    const response = await request(app)
      .post("/api/auth/refresh")
      .set("Cookie", `pc_refresh=refresh-token; pc_csrf=${csrf}`)
      .expect(200);
    const cookies = cookiesOf(response);
    expect(cookies).toContain(`pc_csrf=${csrf}`);
    expect(cookies).toMatch(/pc_refresh=new-refresh;[^\n]*Max-Age=2592000/);
    // O token do Supabase vale um ano, mas o cookie de acesso dura no máximo 12 horas.
    expect(cookies).toMatch(/pc_access=new-access;[^\n]*Max-Age=43200/);
  });

  test("renews only once when several tabs refresh with the same token", async () => {
    let resolveRefresh!: (value: typeof session) => void;
    const refresh = vi.fn(
      () => new Promise<typeof session>((resolve) => {
        resolveRefresh = resolve;
      }),
    );
    const { app } = buildApp({ refresh });
    const first = request(app).post("/api/auth/refresh").set("Cookie", "pc_refresh=refresh-token");
    const second = request(app).post("/api/auth/refresh").set("Cookie", "pc_refresh=refresh-token");
    const settled = Promise.all([first.then((r) => r), second.then((r) => r)]);
    await vi.waitFor(() => expect(refresh).toHaveBeenCalled());
    resolveRefresh({ ...session, accessToken: "new-access", refreshToken: "new-refresh" });
    const responses = await settled;
    expect(responses.map((item) => item.status)).toEqual([200, 200]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  test("ends the session when Supabase rejects the refresh token", async () => {
    const { app } = buildApp({
      refresh: vi.fn().mockRejectedValue(new AuthRejectedError("Invalid Refresh Token", 400)),
    });
    const response = await request(app)
      .post("/api/auth/refresh")
      .set("Cookie", "pc_refresh=refresh-token")
      .expect(401);
    expect(response.body.code).toBe("session_expired");
    expect(cookiesOf(response)).toMatch(/pc_refresh=;/);
  });

  test("keeps cookies when the refresh fails only because Supabase is down", async () => {
    const { app } = buildApp({
      refresh: vi.fn().mockRejectedValue(new AuthUnavailableError("down")),
    });
    const response = await request(app)
      .post("/api/auth/refresh")
      .set("Cookie", "pc_refresh=refresh-token")
      .expect(503);
    expect(cookiesOf(response)).not.toContain("pc_refresh=");
  });

  test("returns a machine-readable code when the CSRF token is missing", async () => {
    const { app } = buildApp();
    const response = await request(app)
      .post("/api/rules")
      .set("Cookie", "pc_access=access-token")
      .send(baseRule)
      .expect(403);
    expect(response.body.code).toBe("csrf_invalid");
  });

  test("blocks login and state changes coming from another site", async () => {
    const { app } = buildApp();
    await request(app)
      .post("/api/auth/login")
      .set("Origin", "https://evil.example")
      .send({ email: "admin@example.com", password: "very-secret" })
      .expect(403);
    await request(app)
      .post("/api/rules")
      .set("Origin", "https://evil.example")
      .set("Cookie", "pc_access=access-token; pc_csrf=csrf-token")
      .set("x-csrf-token", "csrf-token")
      .send(baseRule)
      .expect(403);
    await request(app)
      .post("/api/auth/login")
      .set("Host", "dns.filipeivopereira.com")
      .set("Origin", "https://dns.filipeivopereira.com")
      .send({ email: "admin@example.com", password: "very-secret" })
      .expect(200);
  });

  test("answers a change quickly even when NextDNS is slow to apply it", async () => {
    const { app } = buildApp({
      reconcile: vi.fn(() => new Promise(() => undefined)),
      reconcileBudgetMs: 50,
    });
    const startedAt = Date.now();
    await request(app)
      .post("/api/rules")
      .set("Cookie", "pc_access=access-token; pc_csrf=csrf-token")
      .set("x-csrf-token", "csrf-token")
      .send(baseRule)
      .expect(201);
    expect(Date.now() - startedAt).toBeLessThan(2_000);
  });
});
