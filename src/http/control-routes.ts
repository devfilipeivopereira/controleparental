import type { NextFunction, Request, RequestHandler, Response, Router } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";

import type { AuditRepository } from "../db/audit-repository.js";
import type { ControlService } from "../control/control-service.js";
import type { SessionUser } from "./session-guard.js";

type AuthenticatedRequest = Request & { user?: SessionUser };

interface ControlRouteDependencies {
  controls: ControlService;
  requireCsrf: RequestHandler | ((request: Request, response: Response, next: NextFunction) => unknown);
  applyChanges(reason: string): Promise<void>;
  recordAudit(input: Parameters<AuditRepository["record"]>[0]): Promise<void>;
}

const MAX_MINUTES = 31 * 24 * 60;
const refSchema = z.object({
  kind: z.enum(["service", "category", "domain"]),
  id: z.string().trim().min(1).max(253),
});
const applySchema = z
  .object({
    items: z.array(refSchema).min(1).max(100),
    mode: z.enum(["allow", "block", "auto"]),
    minutes: z.number().int().min(1).max(MAX_MINUTES).optional(),
    until: z.coerce.date().optional(),
  })
  .refine((value) => !(value.minutes && value.until), "Informe duração ou horário, não os dois")
  .refine(
    (value) => value.mode !== "auto" || (!value.minutes && !value.until),
    "Voltar ao automático não tem duração",
  );
const overrideEntrySchema = z.object({
  mode: z.enum(["allow", "block"]),
  expiresAt: z.string().datetime(),
});
const undoSchema = z.object({
  items: z
    .array(
      refSchema.extend({
        ruleId: z.string().uuid().nullable(),
        enabled: z.boolean(),
        override: overrideEntrySchema
          .extend({ resume: z.array(overrideEntrySchema).max(5) })
          .nullable(),
        externalActive: z.boolean(),
      }),
    )
    .min(1)
    .max(100),
});
const protectionsSchema = z
  .object({
    safeSearch: z.boolean(),
    youtubeRestrictedMode: z.boolean(),
    blockBypass: z.boolean(),
  })
  .partial()
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Nenhuma proteção informada");
const domainSchema = z.object({ domain: z.string().trim().min(3).max(253) });

export function registerControlRoutes(api: Router, dependencies: ControlRouteDependencies): void {
  const { controls, applyChanges, recordAudit } = dependencies;
  const requireCsrf = dependencies.requireCsrf as RequestHandler;
  // Consultas ao registro do NextDNS são feitas sob demanda; o limite evita rajadas na API.
  const logsLimiter = rateLimit({
    windowMs: 60_000,
    limit: 30,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Muitas consultas seguidas; aguarde um minuto" },
  });

  api.get("/controls", async (_request, response) => response.json(await controls.list()));
  api.post("/controls/apply", requireCsrf, async (request: AuthenticatedRequest, response) => {
    const input = applySchema.parse(request.body);
    const until = input.minutes ? new Date(Date.now() + input.minutes * 60_000) : (input.until ?? null);
    const undo = await controls.apply(input.items, input.mode, until, request.user!.id);
    if (undo.length > 0) await applyChanges(`control.${input.mode}`);
    response.json({ undo, ...(await controls.list()) });
  });
  api.post("/controls/undo", requireCsrf, async (request: AuthenticatedRequest, response) => {
    const { items } = undoSchema.parse(request.body);
    await controls.undo(items, request.user!.id);
    await applyChanges("control.undone");
    response.json(await controls.list());
  });

  api.get("/protections", async (_request, response) => {
    response.json({ protections: await controls.getProtections() });
  });
  api.patch("/protections", requireCsrf, async (request: AuthenticatedRequest, response) => {
    const patch = protectionsSchema.parse(request.body);
    const defined = Object.fromEntries(
      Object.entries(patch).filter(([, value]) => value !== undefined),
    ) as Record<string, boolean>;
    const protections = await controls.updateProtections(defined);
    await recordAudit({
      userId: request.user!.id,
      action: "protections.updated",
      entityType: "nextdns",
      details: defined,
    });
    response.json({ protections });
  });

  api.get("/allowlist", async (_request, response) => {
    response.json({ items: await controls.listAllowlist() });
  });
  api.post("/allowlist", requireCsrf, async (request: AuthenticatedRequest, response) => {
    const domain = await controls.allowDomain(domainSchema.parse(request.body).domain);
    await recordAudit({
      userId: request.user!.id,
      action: "allowlist.added",
      entityType: "nextdns",
      details: { name: domain },
    });
    response.status(201).json({ domain, items: await controls.listAllowlist() });
  });
  api.delete("/allowlist/:domain", requireCsrf, async (request: AuthenticatedRequest, response) => {
    const domain = await controls.removeAllowedDomain(request.params.domain as string);
    await recordAudit({
      userId: request.user!.id,
      action: "allowlist.removed",
      entityType: "nextdns",
      details: { name: domain },
    });
    response.json({ domain, items: await controls.listAllowlist() });
  });

  api.get("/diagnose", logsLimiter, async (request, response) => {
    response.json(await controls.diagnose(domainSchema.parse(request.query).domain));
  });
  api.get("/blocked-recent", logsLimiter, async (_request, response) => {
    response.json({ items: await controls.recentBlocked() });
  });
}
