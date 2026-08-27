import { z } from "zod";
import { normalizeDomain } from "./domain-matcher.js";

const clockSchema = z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, "Horário inválido");

const targetSchema = z.object({
  kind: z.enum(["service", "category", "domain"]),
  id: z.string().trim().min(1).max(253),
});

const daySchema = z.object({
  weekday: z.number().int().min(1).max(7),
  quotaMinutes: z.number().int().min(1).max(1440).nullable(),
  windows: z.array(
    z.object({
      start: clockSchema,
      end: clockSchema,
    }),
  ),
});

interface PolicyConfiguration {
  scheduleEnabled: boolean;
  quotaEnabled: boolean;
  days: Array<z.infer<typeof daySchema>>;
}

function validatePolicyConfiguration(
  value: PolicyConfiguration,
  context: z.RefinementCtx,
): void {
  const weekdays = new Set(value.days.map((day) => day.weekday));
  if (value.days.length !== 7 || weekdays.size !== 7) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: "A regra deve conter os sete dias da semana",
      path: ["days"],
    });
  }

  if (value.quotaEnabled && value.days.some((day) => day.quotaMinutes === null)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Informe uma cota para os sete dias",
      path: ["days"],
    });
  }

  if (value.scheduleEnabled && !value.days.some((day) => day.windows.length > 0)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: "A agenda precisa de ao menos uma janela permitida",
      path: ["days"],
    });
  }
}

const ruleInputSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    enabled: z.boolean(),
    scheduleEnabled: z.boolean(),
    quotaEnabled: z.boolean(),
    targets: z.array(targetSchema).min(1).max(50),
    days: z.array(daySchema),
  })
  .superRefine((value, context) => {
    validatePolicyConfiguration(value, context);

    if (value.quotaEnabled && value.targets.some((target) => target.kind === "category")) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Categorias não podem usar cota",
        path: ["targets"],
      });
    }

  });

const bulkServiceRuleInputSchema = z
  .object({
    serviceIds: z
      .array(z.string().trim().min(1).max(80))
      .min(1, "Selecione ao menos um serviço")
      .max(50, "Selecione no máximo 50 serviços"),
    enabled: z.boolean(),
    scheduleEnabled: z.boolean(),
    quotaEnabled: z.boolean(),
    days: z.array(daySchema),
  })
  .superRefine((value, context) => {
    validatePolicyConfiguration(value, context);
    if (!value.scheduleEnabled && !value.quotaEnabled) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Ative agenda ou cota para criar serviços em lote",
        path: ["scheduleEnabled"],
      });
    }
  });

export type RuleInput = z.infer<typeof ruleInputSchema>;
export type RuleTargetInput = RuleInput["targets"][number];
export type BulkServiceRuleInput = z.infer<typeof bulkServiceRuleInputSchema>;

export function parseRuleInput(input: unknown): RuleInput {
  const parsed = ruleInputSchema.parse(input);
  const targets = parsed.targets.map((target) => ({
    ...target,
    id:
      target.kind === "domain"
        ? normalizeDomain(target.id)
        : target.id.toLowerCase().replaceAll(" ", "-"),
  }));
  const uniqueTargets = new Set(targets.map((target) => `${target.kind}:${target.id}`));
  if (uniqueTargets.size !== targets.length) {
    throw new Error("A regra contém alvos duplicados");
  }
  return { ...parsed, targets };
}

export function parseBulkServiceRuleInput(input: unknown): BulkServiceRuleInput {
  const parsed = bulkServiceRuleInputSchema.parse(input);
  const serviceIds = parsed.serviceIds.map((id) =>
    id.toLowerCase().replace(/\s+/g, "-"),
  );
  if (new Set(serviceIds).size !== serviceIds.length) {
    throw new Error("O lote contém serviços duplicados");
  }
  return { ...parsed, serviceIds };
}
