import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";

import cookieParser from "cookie-parser";
import express, { type NextFunction, type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import { ZodError, z } from "zod";

import type { AuditRepository } from "../db/audit-repository.js";
import type { RuleRepository } from "../db/rule-repository.js";
import type { SyncRepository } from "../db/sync-repository.js";
import type { UsageRepository } from "../db/usage-repository.js";
import type { AuthSession } from "../integrations/supabase-auth.js";
import type { PolicyReconciler } from "../worker/policy-reconciler.js";
import { parseBulkServiceRuleInput } from "../domain/rule-schema.js";
import type { Catalog } from "../integrations/catalog-service.js";

interface AuthProvider {
  login(email: string, password: string): Promise<AuthSession>;
  refresh(refreshToken: string): Promise<AuthSession>;
  logout(accessToken: string): Promise<void>;
  getUser(accessToken: string): Promise<{ id: string; email: string }>;
}

interface AppDependencies {
  production: boolean;
  publicBaseUrl: string;
  auth: AuthProvider;
  rules: RuleRepository;
  usage: UsageRepository;
  sync: SyncRepository;
  audit?: AuditRepository;
  catalog: { getCatalog(forceRefresh?: boolean): Promise<Catalog> };
  reconciler: Pick<PolicyReconciler, "reconcile" | "getStatuses"> &
    Partial<Pick<PolicyReconciler, "releaseTargets">>;
  nextDns: { getProfile(): Promise<Record<string, unknown>> };
  syncNow(): Promise<void>;
  staticDirectory?: string;
}

type AuthenticatedRequest = Request & { user?: { id: string; email: string } };

const loginSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(8).max(256),
});
const overrideSchema = z.object({
  mode: z.enum(["allow", "block"]),
  expiresAt: z.coerce.date(),
});
const paginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});

function csrfMatches(request: Request): boolean {
  const cookie = request.cookies.pc_csrf as string | undefined;
  const header = request.header("x-csrf-token");
  if (!cookie || !header) return false;
  const left = Buffer.from(cookie);
  const right = Buffer.from(header);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function createApp(dependencies: AppDependencies) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          imgSrc: ["'self'", "data:"],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
        },
      },
      crossOriginEmbedderPolicy: false,
    }),
  );
  app.use(express.json({ limit: "64kb" }));
  app.use(cookieParser());

  const cookieOptions = {
    httpOnly: true,
    secure: dependencies.production,
    sameSite: "strict" as const,
    path: "/",
  };
  const setSession = (response: Response, session: AuthSession): void => {
    response.cookie("pc_access", session.accessToken, {
      ...cookieOptions,
      maxAge: session.expiresIn * 1_000,
    });
    response.cookie("pc_refresh", session.refreshToken, {
      ...cookieOptions,
      maxAge: 30 * 24 * 60 * 60 * 1_000,
    });
    response.cookie("pc_csrf", randomBytes(24).toString("base64url"), {
      ...cookieOptions,
      httpOnly: false,
      maxAge: 30 * 24 * 60 * 60 * 1_000,
    });
  };
  const clearSession = (response: Response): void => {
    response.clearCookie("pc_access", cookieOptions);
    response.clearCookie("pc_refresh", cookieOptions);
    response.clearCookie("pc_csrf", { ...cookieOptions, httpOnly: false });
  };
  const clearAccess = (response: Response): void => {
    response.clearCookie("pc_access", cookieOptions);
  };

  const authenticate = async (request: AuthenticatedRequest, response: Response, next: NextFunction) => {
    const accessToken = request.cookies.pc_access as string | undefined;
    if (!accessToken) return response.status(401).json({ error: "Autenticação necessária" });
    try {
      request.user = await dependencies.auth.getUser(accessToken);
      return next();
    } catch {
      clearAccess(response);
      return response.status(401).json({ error: "Sessão inválida ou expirada" });
    }
  };
  const requireCsrf = (request: Request, response: Response, next: NextFunction) => {
    if (!csrfMatches(request)) return response.status(403).json({ error: "Token CSRF inválido" });
    return next();
  };

  app.get("/health", (_request, response) => response.json({ status: "ok" }));

  const loginLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Muitas tentativas de login; aguarde alguns minutos" },
  });
  const bulkRuleLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: 20,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Muitos lotes criados; aguarde alguns minutos" },
  });
  app.post("/api/auth/login", loginLimiter, async (request, response, next) => {
    try {
      const input = loginSchema.parse(request.body);
      const session = await dependencies.auth.login(input.email, input.password);
      setSession(response, session);
      await dependencies.audit?.record({
        userId: session.userId,
        action: "auth.login",
        entityType: "session",
      });
      response.json({ user: { id: session.userId, email: session.email } });
    } catch (error) {
      next(error);
    }
  });
  app.post("/api/auth/refresh", requireCsrf, async (request, response, next) => {
    try {
      const refreshToken = request.cookies.pc_refresh as string | undefined;
      if (!refreshToken) return response.status(401).json({ error: "Sessão não renovável" });
      const session = await dependencies.auth.refresh(refreshToken);
      setSession(response, session);
      return response.json({ user: { id: session.userId, email: session.email } });
    } catch (error) {
      clearSession(response);
      return next(error);
    }
  });
  app.post("/api/auth/logout", authenticate, requireCsrf, async (request, response) => {
    try {
      await dependencies.audit?.record({
        userId: (request as AuthenticatedRequest).user!.id,
        action: "auth.logout",
        entityType: "session",
      });
      await dependencies.auth.logout(request.cookies.pc_access as string);
    } finally {
      clearSession(response);
    }
    response.status(204).end();
  });
  app.get("/api/auth/me", authenticate, (request: AuthenticatedRequest, response) => {
    response.json({ user: request.user });
  });

  const api = express.Router();
  api.use(authenticate);
  api.get("/dashboard", async (_request, response) => {
    const [rules, statuses, sync] = await Promise.all([
      dependencies.rules.list(),
      dependencies.reconciler.getStatuses(),
      dependencies.sync.get(),
    ]);
    response.json({ rules, statuses, sync });
  });
  api.get("/catalog", async (_request, response) => {
    const [catalog, rules] = await Promise.all([
      dependencies.catalog.getCatalog(),
      dependencies.rules.list(),
    ]);
    const configured = new Map<string, string>();
    for (const rule of rules) {
      for (const target of rule.targets) {
        if (target.kind === "service") configured.set(target.id, rule.id);
      }
    }
    response.json({
      ...catalog,
      services: catalog.services.map((service) => ({
        ...service,
        ...(configured.has(service.id)
          ? { configuredRuleId: configured.get(service.id) }
          : {}),
      })),
    });
  });
  api.get("/rules", async (_request, response) => response.json({ rules: await dependencies.rules.list() }));
  api.get("/rules/:id", async (request, response) => {
    const rule = await dependencies.rules.getById(request.params.id as string);
    if (!rule) return response.status(404).json({ error: "Regra não encontrada" });
    return response.json({ rule });
  });
  api.post("/rules", requireCsrf, async (request: AuthenticatedRequest, response) => {
    const rule = await dependencies.rules.create(request.body, request.user!.id);
    await dependencies.reconciler.reconcile();
    response.status(201).json({ rule });
  });
  api.post(
    "/rules/bulk",
    bulkRuleLimiter,
    requireCsrf,
    async (request: AuthenticatedRequest, response) => {
      const input = parseBulkServiceRuleInput(request.body);
      const catalog = await dependencies.catalog.getCatalog();
      const byId = new Map(catalog.services.map((service) => [service.id, service]));
      const missing = input.serviceIds.filter((id) => !byId.has(id));
      if (missing.length > 0) {
        throw new Error(`Serviços não encontrados: ${missing.join(", ")}`);
      }
      const rules = await dependencies.rules.createMany(
        input.serviceIds.map((id) => ({
          name: byId.get(id)!.name,
          enabled: input.enabled,
          scheduleEnabled: input.scheduleEnabled,
          quotaEnabled: input.quotaEnabled,
          targets: [{ kind: "service" as const, id }],
          days: input.days,
        })),
        request.user!.id,
      );
      await dependencies.reconciler.reconcile();
      response.status(201).json({ rules });
    },
  );
  api.put("/rules/:id", requireCsrf, async (request: AuthenticatedRequest, response) => {
    const id = request.params.id as string;
    const existing = await dependencies.rules.getById(id);
    if (!existing) return response.status(404).json({ error: "Regra não encontrada" });
    const rule = await dependencies.rules.update(id, request.body, request.user!.id);
    await dependencies.reconciler.reconcile();
    response.json({ rule });
  });
  api.delete("/rules/:id", requireCsrf, async (request: AuthenticatedRequest, response) => {
    const rule = await dependencies.rules.getById(request.params.id as string);
    if (!rule) return response.status(404).json({ error: "Regra não encontrada" });
    await dependencies.rules.remove(rule.id, request.user!.id);
    await dependencies.reconciler.reconcile();
    return response.status(204).end();
  });
  api.post("/rules/:id/override", requireCsrf, async (request: AuthenticatedRequest, response) => {
    const input = overrideSchema.parse(request.body);
    if (input.expiresAt <= new Date()) throw new Error("A exceção precisa expirar no futuro");
    await dependencies.rules.setOverride(request.params.id as string, {
      ...input,
      createdBy: request.user!.id,
    });
    await dependencies.reconciler.reconcile();
    response.status(204).end();
  });
  api.delete("/rules/:id/override", requireCsrf, async (request: AuthenticatedRequest, response) => {
    await dependencies.rules.clearOverride(request.params.id as string, request.user!.id);
    await dependencies.reconciler.reconcile();
    response.status(204).end();
  });
  api.get("/history", async (request, response) => {
    const pagination = paginationSchema.parse(request.query);
    const date = (value: unknown): Date | undefined =>
      typeof value === "string" && value ? new Date(value) : undefined;
    const from = date(request.query.from);
    const to = date(request.query.to);
    response.json(
      await dependencies.usage.listHistory({
        ...pagination,
        ...(typeof request.query.ruleId === "string" ? { ruleId: request.query.ruleId } : {}),
        ...(typeof request.query.domain === "string" ? { domain: request.query.domain } : {}),
        ...(typeof request.query.status === "string" ? { status: request.query.status } : {}),
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
      }),
    );
  });
  api.get("/audit", async (request, response) => {
    if (!dependencies.audit) return response.json({ items: [], total: 0 });
    const pagination = paginationSchema.parse(request.query);
    return response.json(
      await dependencies.audit.list({
        ...pagination,
        ...(typeof request.query.action === "string" ? { action: request.query.action } : {}),
      }),
    );
  });
  api.get("/integration/status", async (_request, response) => {
    response.json({ sync: await dependencies.sync.get() });
  });
  api.post("/integration/test", requireCsrf, async (request: AuthenticatedRequest, response) => {
    const profile = await dependencies.nextDns.getProfile();
    const settings = profile.settings as
      | { logs?: { enabled?: boolean; drop?: { domain?: boolean } } }
      | undefined;
    const logsEnabled = settings?.logs?.enabled === true;
    const domainsVisible = settings?.logs?.drop?.domain === false;
    await dependencies.audit?.record({
      userId: request.user!.id,
      action: "integration.tested",
      entityType: "nextdns",
      details: { logsEnabled, domainsVisible },
    });
    response.json({
      ok: true,
      logs: { enabled: logsEnabled, domainsVisible, ready: logsEnabled && domainsVisible },
    });
  });
  api.post("/integration/sync", requireCsrf, async (request: AuthenticatedRequest, response) => {
    await dependencies.syncNow();
    await dependencies.audit?.record({
      userId: request.user!.id,
      action: "integration.synced",
      entityType: "nextdns",
    });
    response.status(202).json({ ok: true });
  });
  app.use("/api", api);

  const staticDirectory = dependencies.staticDirectory;
  if (staticDirectory && existsSync(staticDirectory)) {
    app.use((request, response, next) => {
      const isClientRoute =
        request.method === "GET" &&
        !request.path.startsWith("/api") &&
        request.path !== "/health" &&
        path.extname(request.path) === "";
      if (!isClientRoute) return next();
      return response.sendFile("index.html", { root: staticDirectory });
    });
    app.use(express.static(staticDirectory, { index: false, maxAge: dependencies.production ? "1h" : 0 }));
  }

  app.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
    if (error instanceof ZodError) {
      return response.status(400).json({ error: "Dados inválidos", issues: error.issues });
    }
    const message = error instanceof Error ? error.message : "Erro inesperado";
    const status = /autentica|credencial|senha|não autorizado/i.test(message) ? 401 : 400;
    return response.status(status).json({ error: message.slice(0, 500) });
  });

  return app;
}
