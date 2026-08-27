import { isWithinSchedule, type WeeklyWindow } from "./schedule.js";
import { getLocalTimeParts } from "./time.js";

export type PolicyReason =
  | "disabled"
  | "override_block"
  | "override_allow"
  | "always_blocked"
  | "logs_degraded"
  | "outside_schedule"
  | "quota_exhausted"
  | "allowed";

export interface PolicyRule {
  enabled: boolean;
  scheduleEnabled: boolean;
  quotaEnabled: boolean;
  windows: WeeklyWindow[];
  quotaByWeekday: Record<number, number>;
}

export interface PolicyOverride {
  mode: "allow" | "block";
  expiresAt: Date;
}

export interface PolicyEvaluationInput {
  rule: PolicyRule;
  now: Date;
  timezone: string;
  usedMinutes: number;
  logsUnavailableSince: Date | null;
  logFailureGraceMinutes: number;
  override: PolicyOverride | null;
}

export interface PolicyDecision {
  blocked: boolean;
  reason: PolicyReason;
}

export function evaluatePolicy(input: PolicyEvaluationInput): PolicyDecision {
  if (!input.rule.enabled) {
    return { blocked: false, reason: "disabled" };
  }

  const activeOverride =
    input.override && input.override.expiresAt.getTime() > input.now.getTime()
      ? input.override
      : null;
  if (activeOverride?.mode === "block") {
    return { blocked: true, reason: "override_block" };
  }
  if (activeOverride?.mode === "allow") {
    return { blocked: false, reason: "override_allow" };
  }

  if (!input.rule.scheduleEnabled && !input.rule.quotaEnabled) {
    return { blocked: true, reason: "always_blocked" };
  }

  if (input.rule.quotaEnabled) {
    const graceMilliseconds = input.logFailureGraceMinutes * 60_000;
    if (
      input.logsUnavailableSince &&
      input.now.getTime() - input.logsUnavailableSince.getTime() > graceMilliseconds
    ) {
      return { blocked: true, reason: "logs_degraded" };
    }
  }

  if (
    input.rule.scheduleEnabled &&
    !isWithinSchedule(input.now, input.timezone, input.rule.windows)
  ) {
    return { blocked: true, reason: "outside_schedule" };
  }

  if (input.rule.quotaEnabled) {
    const weekday = getLocalTimeParts(input.now, input.timezone).weekday;
    const quota = input.rule.quotaByWeekday[weekday] ?? 0;
    if (input.usedMinutes >= quota) {
      return { blocked: true, reason: "quota_exhausted" };
    }
  }

  return { blocked: false, reason: "allowed" };
}
