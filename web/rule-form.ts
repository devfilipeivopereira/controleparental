import type { DayPolicy } from "./types";

export interface QuotaParts {
  hours: number;
  minutes: number;
}

export interface RulePolicyFormState {
  enabled: boolean;
  scheduleEnabled: boolean;
  quotaEnabled: boolean;
  days: DayPolicy[];
}

export interface BulkRulePayload extends RulePolicyFormState {
  serviceIds: string[];
}

export function quotaToParts(totalMinutes: number | null): QuotaParts {
  const total = Math.min(1440, Math.max(0, totalMinutes ?? 0));
  return { hours: Math.floor(total / 60), minutes: total % 60 };
}

export function partsToQuota(parts: QuotaParts): number {
  const hours = Math.min(24, Math.max(0, Math.trunc(parts.hours)));
  const minutes = Math.min(59, Math.max(0, Math.trunc(parts.minutes)));
  return Math.min(1440, Math.max(1, hours * 60 + minutes));
}

export function enableQuotaDefaults(days: DayPolicy[]): DayPolicy[] {
  return days.map((day) => ({
    ...day,
    quotaMinutes: day.quotaMinutes ?? 60,
  }));
}

export function copyDayConfiguration(
  days: DayPolicy[],
  sourceWeekday: number,
  targetWeekdays: number[],
): DayPolicy[] {
  const source = days.find((day) => day.weekday === sourceWeekday);
  if (!source) return days;
  const targets = new Set(targetWeekdays);
  return days.map((day) =>
    targets.has(day.weekday)
      ? {
          ...day,
          quotaMinutes: source.quotaMinutes,
          windows: source.windows.map((window) => ({ ...window })),
        }
      : day,
  );
}

export function buildBulkPayload(
  state: RulePolicyFormState,
  serviceIds: string[],
): BulkRulePayload {
  return {
    serviceIds: [...serviceIds],
    enabled: state.enabled,
    scheduleEnabled: state.scheduleEnabled,
    quotaEnabled: state.quotaEnabled,
    days: state.days.map((day) => ({
      ...day,
      quotaMinutes: state.quotaEnabled ? day.quotaMinutes : null,
      windows: state.scheduleEnabled ? day.windows.map((window) => ({ ...window })) : [],
    })),
  };
}
