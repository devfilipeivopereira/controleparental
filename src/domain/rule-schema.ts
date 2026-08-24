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
    if (!value.scheduleEnabled && !value.quotaEnabled) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Ative pelo menos agenda ou cota",
        path: ["scheduleEnabled"],
      });
    }

    const weekdays = new Set(value.days.map((day) => day.weekday));
    if (value.days.length !== 7 || weekdays.size !== 7) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "A regra deve conter os sete dias da semana",
        path: ["days"],
      });
    }

    if (value.quotaEnabled && value.targets.some((target) => target.kind === "category")) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Categorias não podem usar cota",
        path: ["targets"],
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
  });

export type RuleInput = z.infer<typeof ruleInputSchema>;
export type RuleTargetInput = RuleInput["targets"][number];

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
