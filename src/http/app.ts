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
import {
  AuthRejectedError,
  AuthUnavailableError,
  type AuthSession,
} from "../integrations/supabase-auth.js";
import type { PolicyReconciler } from "../worker/policy-reconciler.js";
import { parseBulkServiceRuleInput } from "../domain/rule-schema.js";
import type { Catalog } from "../integrations/catalog-service.js";
import { errorMessage, logger } from "../logger.js";
import type { ControlService } from "../control/control-service.js";
import { registerControlRoutes } from "./control-routes.js";
import { decodeJwtClaims, SessionGuard, type SessionUser } from "./session-guard.js";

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
  /** Controle direto, lista de permitidos e diagnóstico. */
  controls?: ControlService;
  version?: string;
  staticDirectory?: string;
  /** Tempo máximo que uma alteração espera a aplicação no NextDNS antes de responder. */
  reconcileBudgetMs?: number;
  /** Prazo menor para os botões de um toque; a tela acompanha o restante em segundo plano. */
  controlBudgetMs?: number;
  /** Tempo máximo que "Sincronizar agora" espera antes de seguir em segundo plano. */
  syncBudgetMs?: number;
  session?: {
    freshMs?: number;
    graceMs?: number;
    /** Vida máxima do cookie de acesso; ao expirar, o painel renova a sessão. */
    accessCookieMaxAgeMs?: number;
    /** Janela deslizante da sessão: renovada a cada uso do refresh token. */
    sessionMaxAgeMs?: number;
  };
}

type AuthenticatedRequest = Request & { user?: SessionUser };

const SESSION_EXPIRED = "session_expired";
const AUTH_UNAVAILABLE = "auth_unavailable";
const CSRF_INVALID = "csrf_invalid";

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

function readCookie(request: Request, name: string): string | undefined {
  const value = (request.cookies as Record<string, unknown> | undefined)?.[name];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function csrfMatches(request: Request): boolean {
  const cookie = readCookie(request, "pc_csrf");
  const header = request.header("x-csrf-token");
  if (!cookie || !header) return false;
  const left = Buffer.from(cookie);
  const right = Buffer.from(header);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Bloqueia requisições de outros sites; complementa SameSite=Strict e o token CSRF. */
function isSameOrigin(request: Request): boolean {
  if (request.header("sec-fetch-site") === "cross-site") return false;
  const origin = request.header("origin");
  if (!origin || origin === "null") return true;
  try {
    return new URL(origin).host === request.header("host");
  } catch {
    return false;
  }
}

/** Espera a promessa até o prazo; depois disso ela continua em segundo plano. */
async function settleWithin<T>(promise: Promise<T>, milliseconds: number): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), milliseconds);
    timer.unref();
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

const INFRASTRUCTURE_FAILURE =
  /timeout exceeded when trying to connect|connection terminated|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|the database system is (starting up|shutting down)|too many clients/i;

export function createApp(dependencies: AppDependencies) {
  const app = express();
  const reconcileBudgetMs = dependencies.reconcileBudgetMs ?? 8_000;
  const syncBudgetMs = dependencies.syncBudgetMs ?? 15_000;
  const accessCookieMaxAgeMs = dependencies.session?.accessCookieMaxAgeMs ?? 12 * 60 * 60_000;
  const sessionMaxAgeMs = dependencies.session?.sessionMaxAgeMs ?? 30 * 24 * 60 * 60_000;
  const guard = new SessionGuard(dependencies.auth, {
    ...(dependencies.session?.freshMs !== undefined ? { freshMs: dependencies.session.freshMs } : {}),
    ...(dependencies.session?.graceMs !== undefined ? { graceMs: dependencies.session.graceMs } : {}),
  });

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
  app.use("/api", (_request, response, next) => {
    response.setHeader("Cache-Control", "no-store");
    next();
  });

  const cookieOptions = {
    httpOnly: true,
    secure: dependencies.production,
    sameSite: "strict" as const,
    path: "/",
  };
  const setSession = (
    request: Request,
    response: Response,
    session: AuthSession,
    options: { keepCsrf: boolean },
  ): void => {
    const currentCsrf = readCookie(request, "pc_csrf");
    const csrf =
      options.keepCsrf && currentCsrf && /^[A-Za-z0-9_-]{16,128}$/.test(currentCsrf)
        ? currentCsrf
        : randomBytes(24).toString("base64url");
    response.cookie("pc_access", session.accessToken, {
      ...cookieOptions,
      maxAge: Math.max(1_000, Math.min(session.expiresIn * 1_000, accessCookieMaxAgeMs)),
    });
    response.cookie("pc_refresh", session.refreshToken, {
      ...cookieOptions,
      maxAge: sessionMaxAgeMs,
    });
    response.cookie("pc_csrf", csrf, {
      ...cookieOptions,
      httpOnly: false,
      maxAge: sessionMaxAgeMs,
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
  const recordAudit = (input: Parameters<AuditRepository["record"]>[0]): Promise<void> =>
    (dependencies.audit?.record(input) ?? Promise.resolve()).catch((error: unknown) => {
      logger.warn("Falha ao registrar auditoria", { action: input.action, error });
    });

  const authenticate = async (
    request: AuthenticatedRequest,
    response: Response,
    next: NextFunction,
  ) => {
    const accessToken = readCookie(request, "pc_access");
    if (!accessToken) {
      return response.status(401).json({ error: "Autenticação necessária", code: SESSION_EXPIRED });
    }
    const result = await guard.verify(accessToken);
    if (result.status === "valid") {
      request.user = result.user;
      return next();
    }
    if (result.status === "unavailable") {
      logger.throttled("auth-unavailable", 60_000, "warn", "Supabase Auth indisponível ao validar sessão");
      return response.status(503).json({
        error: "Não foi possível confirmar o acesso agora. Tente novamente em instantes.",
        code: AUTH_UNAVAILABLE,
      });
    }
    clearAccess(response);
    return response.status(401).json({ error: "Sessão inválida ou expirada", code: SESSION_EXPIRED });
  };
  const requireCsrf = (request: Request, response: Response, next: NextFunction) => {
    if (!csrfMatches(request)) {
      return response.status(403).json({ error: "Token CSRF inválido", code: CSRF_INVALID });
    }
    return next();
  };
  const requireSameOrigin = (request: Request, response: Response, next: NextFunction) => {
    if (!isSameOrigin(request)) {
      return response.status(403).json({ error: "Origem não permitida", code: "origin_forbidden" });
    }
    return next();
  };
  const reconcileWithinBudget = async (
    reason: string,
    budgetMs = reconcileBudgetMs,
  ): Promise<void> => {
    const run = dependencies.reconciler.reconcile().then(
      () => undefined,
      (error: unknown) => {
        logger.warn("Falha ao aplicar regras no NextDNS", { reason, error });
      },
    );
    await settleWithin(run, budgetMs);
  };

  app.get("/health", (_request, response) => response.json({ status: "ok" }));

  const loginLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: 10,
    // Só tentativas recusadas contam: o responsável não fica bloqueado por entrar em vários aparelhos.
    skipSuccessfulRequests: true,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Muitas tentativas de login; aguarde alguns minutos" },
  });
  const refreshLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: 60,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Muitas renovações de sessão; aguarde alguns minutos" },
  });
  const bulkRuleLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: 20,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Muitos lotes criados; aguarde alguns minutos" },
  });
  app.post("/api/auth/login", loginLimiter, requireSameOrigin, async (request, response, next) => {
    try {
      const input = loginSchema.parse(request.body);
      const session = await dependencies.auth.login(input.email, input.password);
      guard.rememberSession(session);
      setSession(request, response, session, { keepCsrf: false });
      await recordAudit({ userId: session.userId, action: "auth.login", entityType: "session" });
      response.json({ user: { id: session.userId, email: session.email } });
    } catch (error) {
      next(error);
    }
  });
  app.post("/api/auth/refresh", refreshLimiter, requireSameOrigin, async (request, response) => {
    const refreshToken = readCookie(request, "pc_refresh");
    if (!refreshToken) {
      clearSession(response);
      return response.status(401).json({ error: "Sessão não renovável", code: SESSION_EXPIRED });
    }
    try {
      const session = await guard.refresh(refreshToken);
      setSession(request, response, session, { keepCsrf: true });
      return response.json({ user: { id: session.userId, email: session.email } });
    } catch (error) {
      if (error instanceof AuthUnavailableError) {
        logger.throttled("refresh-unavailable", 60_000, "warn", "Supabase Auth indisponível ao renovar sessão");
        return response.status(503).json({
          error: "Não foi possível renovar o acesso agora. Tente novamente em instantes.",
          code: AUTH_UNAVAILABLE,
        });
      }
      clearSession(response);
      return response.status(401).json({
        error: "Sua sessão expirou. Entre novamente.",
        code: SESSION_EXPIRED,
      });
    }
  });
  /**
   * Sempre encerra a sessão local. A revogação no Supabase é feita quando possível,
   * sem exigir token de acesso válido nem token CSRF: sair nunca pode falhar.
   */
  app.post("/api/auth/logout", requireSameOrigin, async (request, response) => {
    let accessToken = readCookie(request, "pc_access");
    const refreshToken = readCookie(request, "pc_refresh");
    let userId: string | null = accessToken ? (guard.cachedUser(accessToken)?.id ?? null) : null;
    try {
      if (!accessToken && refreshToken) {
        // Refresh já recusado significa sessão já encerrada no Supabase: nada a revogar.
        const session = await settleWithin(guard.refresh(refreshToken), 5_000).catch(() => undefined);
        if (session) {
          accessToken = session.accessToken;
          userId = session.userId;
        }
      }
      if (accessToken) {
        guard.forget(accessToken);
        const revoked = await settleWithin(
          dependencies.auth.logout(accessToken).then(() => true),
          5_000,
        );
        if (revoked) userId ??= decodeJwtClaims(accessToken)?.sub ?? null;
      }
    } catch (error) {
      logger.warn("Não foi possível revogar a sessão no Supabase; cookies removidos mesmo assim", {
        error,
      });
    } finally {
      clearSession(response);
    }
    if (userId) await recordAudit({ userId, action: "auth.logout", entityType: "session" });
    response.status(204).end();
  });
  app.get("/api/auth/me", authenticate, (request: AuthenticatedRequest, response) => {
    response.json({ user: request.user });
  });

  const api = express.Router();
  api.use(authenticate);
  api.use((request, response, next) =>
    ["GET", "HEAD", "OPTIONS"].includes(request.method) ? next() : requireSameOrigin(request, response, next),
  );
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
    await reconcileWithinBudget("rule.created");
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
      await reconcileWithinBudget("rules.bulk_created");
      response.status(201).json({ rules });
    },
  );
  api.put("/rules/:id", requireCsrf, async (request: AuthenticatedRequest, response) => {
    const id = request.params.id as string;
    const existing = await dependencies.rules.getById(id);
    if (!existing) return response.status(404).json({ error: "Regra não encontrada" });
    const rule = await dependencies.rules.update(id, request.body, request.user!.id);
    await reconcileWithinBudget("rule.updated");
    return response.json({ rule });
  });
  api.delete("/rules/:id", requireCsrf, async (request: AuthenticatedRequest, response) => {
    const rule = await dependencies.rules.getById(request.params.id as string);
    if (!rule) return response.status(404).json({ error: "Regra não encontrada" });
    await dependencies.rules.remove(rule.id, request.user!.id);
    await reconcileWithinBudget("rule.deleted");
    return response.status(204).end();
  });
  api.post("/rules/:id/override", requireCsrf, async (request: AuthenticatedRequest, response) => {
    const input = overrideSchema.parse(request.body);
    if (input.expiresAt <= new Date()) throw new Error("A exceção precisa expirar no futuro");
    await dependencies.rules.setOverride(request.params.id as string, {
      ...input,
      createdBy: request.user!.id,
    });
    await reconcileWithinBudget("override.set");
    response.status(204).end();
  });
  api.delete("/rules/:id/override", requireCsrf, async (request: AuthenticatedRequest, response) => {
    await dependencies.rules.clearOverride(request.params.id as string, request.user!.id);
    await reconcileWithinBudget("override.cleared");
    response.status(204).end();
  });
  api.get("/history", async (request, response) => {
    const pagination = paginationSchema.parse(request.query);
    const date = (value: unknown): Date | undefined => {
      if (typeof value !== "string" || !value) return undefined;
      const parsed = new Date(value);
      return Number.isNaN(parsed.getTime()) ? undefined : parsed;
    };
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
    response.json({ sync: await dependencies.sync.get(), version: dependencies.version ?? null });
  });
  api.post("/integration/test", requireCsrf, async (request: AuthenticatedRequest, response) => {
    const profile = await dependencies.nextDns.getProfile();
    const settings = profile.settings as
      | { logs?: { enabled?: boolean; drop?: { domain?: boolean } } }
      | undefined;
    const logsEnabled = settings?.logs?.enabled === true;
    const domainsVisible = settings?.logs?.drop?.domain === false;
    await recordAudit({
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
    await recordAudit({
      userId: request.user!.id,
      action: "integration.synced",
      entityType: "nextdns",
    });
    const outcome = await settleWithin(
      dependencies.syncNow().then(
        () => ({ ok: true as const }),
        (error: unknown) => {
          logger.warn("Sincronização manual falhou", { error });
          return { ok: false as const, error };
        },
      ),
      syncBudgetMs,
    );
    if (!outcome) return response.status(202).json({ ok: true, completed: false });
    if (!outcome.ok) throw outcome.error;
    return response.status(202).json({ ok: true, completed: true });
  });
  if (dependencies.controls) {
    registerControlRoutes(api, {
      controls: dependencies.controls,
      requireCsrf,
      applyChanges: (reason) =>
        reconcileWithinBudget(reason, dependencies.controlBudgetMs ?? 4_000),
      recordAudit,
    });
  }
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
      response.setHeader("Cache-Control", "no-cache");
      return response.sendFile("index.html", { root: staticDirectory });
    });
    app.use(
      express.static(staticDirectory, {
        index: false,
        maxAge: dependencies.production ? "1h" : 0,
        setHeaders: (response, filePath) => {
          if (dependencies.production && filePath.includes(`${path.sep}assets${path.sep}`)) {
            response.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          } else if (/(?:sw\.js|\.webmanifest)$/.test(filePath)) {
            // O aplicativo instalado confere estes dois para saber se há versão nova.
            response.setHeader("Cache-Control", "no-cache");
          }
        },
      }),
    );
  }

  app.use((error: unknown, request: Request, response: Response, _next: NextFunction) => {
    if (error instanceof ZodError) {
      return response.status(400).json({ error: "Dados inválidos", issues: error.issues });
    }
    if (error instanceof AuthUnavailableError) {
      return response.status(503).json({ error: error.message, code: AUTH_UNAVAILABLE });
    }
    if (error instanceof AuthRejectedError) {
      return response.status(401).json({ error: error.message });
    }
    const message = errorMessage(error);
    const parserError = error as { status?: unknown; type?: unknown };
    if (
      typeof parserError.type === "string" &&
      typeof parserError.status === "number" &&
      parserError.status >= 400 &&
      parserError.status < 500
    ) {
      // Erros do body-parser (JSON malformado, corpo grande demais etc.).
      return response.status(parserError.status).json({ error: "Requisição inválida" });
    }
    if (INFRASTRUCTURE_FAILURE.test(message)) {
      logger.error("Falha de infraestrutura ao atender requisição", {
        method: request.method,
        path: request.path,
        error,
      });
      return response.status(503).json({
        error: "Serviço temporariamente indisponível. Tente novamente em instantes.",
        code: "unavailable",
      });
    }
    const status = /autentica|credencial|senha|não autorizado/i.test(message) ? 401 : 400;
    return response.status(status).json({ error: message.slice(0, 500) });
  });

  return app;
}
