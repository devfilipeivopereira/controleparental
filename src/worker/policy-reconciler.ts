import type { RuleRepository, RuleTargetRecord } from "../db/rule-repository.js";
import type { SyncHealth, SyncRepository } from "../db/sync-repository.js";
import type { UsageRepository } from "../db/usage-repository.js";
import { evaluatePolicy, type PolicyReason } from "../domain/policy-engine.js";
import { expandWeeklyWindow } from "../domain/schedule.js";
import { getLocalTimeParts, localDateMinuteToDate } from "../domain/time.js";
import type { ManagedTarget } from "../integrations/nextdns-client.js";

interface TargetStateClient {
  setTargetState(target: ManagedTarget, active: boolean): Promise<boolean>;
  setTargetStateDetailed?(
    target: ManagedTarget,
    active: boolean,
  ): Promise<{ changed: boolean; created: boolean }>;
  removeCreatedDomain?(domain: string): Promise<void>;
}

interface PolicyReconcilerOptions {
  ruleRepository: RuleRepository;
  usageRepository: UsageRepository;
  syncRepository: SyncRepository;
  nextDns: TargetStateClient;
  timezone: string;
  logFailureGraceMinutes: number;
}

export interface RuleStatus {
  ruleId: string;
  name: string;
  decision: "allowed" | "blocked";
  reason: PolicyReason;
  usedMinutes: number;
  limitMinutes: number | null;
  nextTransitionAt: Date | null;
  appliedState: "allowed" | "blocked" | "error";
  syncHealth: SyncHealth;
}

export class PolicyReconciler {
  private static readonly DRIFT_CHECK_INTERVAL_MS = 15 * 60_000;

  constructor(private readonly options: PolicyReconcilerOptions) {}

  async reconcile(now = new Date()): Promise<RuleStatus[]> {
    const [rules, sync] = await Promise.all([
      this.options.ruleRepository.list(),
      this.options.syncRepository.get(),
    ]);
    const local = getLocalTimeParts(now, this.options.timezone);
    const logsUnavailableSince =
      sync.state === "degraded" ? (sync.degradedSince ?? sync.updatedAt) : null;
    const statuses: RuleStatus[] = [];

    for (const rule of rules) {
      const usedMinutes = await this.options.usageRepository.countUsageMinutes(rule.id, local.localDate);
      const quotaByWeekday = Object.fromEntries(
        rule.days.map((day) => [day.weekday, day.quotaMinutes ?? 0]),
      );
      const windows = rule.days.flatMap((day) =>
        day.windows.flatMap((window) =>
          expandWeeklyWindow({ weekday: day.weekday, start: window.start, end: window.end }),
        ),
      );
      const decision = evaluatePolicy({
        rule: {
          enabled: rule.enabled,
          scheduleEnabled: rule.scheduleEnabled,
          quotaEnabled: rule.quotaEnabled,
          windows,
          quotaByWeekday,
        },
        now,
        timezone: this.options.timezone,
        usedMinutes,
        logsUnavailableSince,
        logFailureGraceMinutes: this.options.logFailureGraceMinutes,
        override: rule.override,
      });

      let appliedState: RuleStatus["appliedState"] = decision.blocked ? "blocked" : "allowed";
      for (const target of rule.targets) {
        if (
          !rule.enabled &&
          target.kind === "domain" &&
          target.createdByPanel &&
          this.options.nextDns.removeCreatedDomain
        ) {
          try {
            await this.options.nextDns.removeCreatedDomain(target.id);
            await this.options.ruleRepository.markTargetApplied(
              target.recordId,
              false,
              false,
              null,
              true,
            );
          } catch (error) {
            appliedState = "error";
            await this.options.ruleRepository.markTargetApplied(
              target.recordId,
              target.lastAppliedActive ?? false,
              false,
              error instanceof Error ? error.message : String(error),
            );
          }
          continue;
        }

        const lastAppliedAt = target.lastAppliedAt?.getTime() ?? null;
        const checkedRecently =
          lastAppliedAt !== null &&
          Math.max(0, now.getTime() - lastAppliedAt) < PolicyReconciler.DRIFT_CHECK_INTERVAL_MS;
        const alreadyApplied = target.lastAppliedActive === decision.blocked;
        if (alreadyApplied && checkedRecently && !target.lastError) continue;

        try {
          const managedTarget = { kind: target.kind, id: target.id };
          const result = this.options.nextDns.setTargetStateDetailed
            ? await this.options.nextDns.setTargetStateDetailed(managedTarget, decision.blocked)
            : {
                changed: await this.options.nextDns.setTargetState(managedTarget, decision.blocked),
                created: target.lastAppliedActive === null,
              };
          await this.options.ruleRepository.markTargetApplied(
            target.recordId,
            decision.blocked,
            target.createdByPanel || (result.changed && result.created),
          );
        } catch (error) {
          appliedState = "error";
          await this.options.ruleRepository.markTargetApplied(
            target.recordId,
            target.lastAppliedActive ?? false,
            target.createdByPanel,
            error instanceof Error ? error.message : String(error),
          );
        }
      }

      const day = rule.days.find((candidate) => candidate.weekday === local.weekday);
      statuses.push({
        ruleId: rule.id,
        name: rule.name,
        decision: decision.blocked ? "blocked" : "allowed",
        reason: decision.reason,
        usedMinutes,
        limitMinutes: rule.quotaEnabled ? (day?.quotaMinutes ?? null) : null,
        nextTransitionAt: this.nextTransition(
          rule,
          windows,
          decision.blocked,
          usedMinutes,
          logsUnavailableSince,
          now,
        ),
        appliedState,
        syncHealth: sync.state,
      });
    }
    return statuses;
  }

  private nextTransition(
    rule: Awaited<ReturnType<RuleRepository["getById"]>> & {},
    windows: Array<{ weekday: number; startMinute: number; endMinute: number }>,
    currentlyBlocked: boolean,
    usedMinutes: number,
    logsUnavailableSince: Date | null,
    now: Date,
  ): Date | null {
    const candidates: Date[] = [];
    if (rule.override && rule.override.expiresAt > now) candidates.push(rule.override.expiresAt);
    if (logsUnavailableSince) {
      const graceEnd = new Date(
        logsUnavailableSince.getTime() + this.options.logFailureGraceMinutes * 60_000,
      );
      if (graceEnd > now) candidates.push(graceEnd);
    }
    const currentLocal = getLocalTimeParts(now, this.options.timezone);
    const [year, month, day] = currentLocal.localDate.split("-").map(Number) as [number, number, number];
    for (let offset = 0; offset <= 8; offset += 1) {
      const calendar = new Date(Date.UTC(year, month - 1, day + offset));
      const localDate = calendar.toISOString().slice(0, 10);
      const weekday = ((calendar.getUTCDay() + 6) % 7) + 1;
      const minutes = new Set<number>([0]);
      for (const window of windows.filter((item) => item.weekday === weekday)) {
        minutes.add(window.startMinute);
        minutes.add(window.endMinute);
      }
      for (const minute of minutes) {
        try {
          const candidate = localDateMinuteToDate(localDate, minute, this.options.timezone);
          if (candidate > now) candidates.push(candidate);
        } catch {
          // Transições em minutos inexistentes durante mudança de fuso são ignoradas.
        }
      }
    }
    for (const candidate of candidates.sort((a, b) => a.getTime() - b.getTime())) {
      const candidateLocal = getLocalTimeParts(candidate, this.options.timezone);
      const quotaUsed = candidateLocal.localDate === currentLocal.localDate ? usedMinutes : 0;
      const evaluated = evaluatePolicy({
        rule: {
          enabled: rule.enabled,
          scheduleEnabled: rule.scheduleEnabled,
          quotaEnabled: rule.quotaEnabled,
          windows,
          quotaByWeekday: Object.fromEntries(rule.days.map((item) => [item.weekday, item.quotaMinutes ?? 0])),
        },
        now: new Date(candidate.getTime() + 1_000),
        timezone: this.options.timezone,
        usedMinutes: quotaUsed,
        logsUnavailableSince,
        logFailureGraceMinutes: this.options.logFailureGraceMinutes,
        override: rule.override,
      });
      if (evaluated.blocked !== currentlyBlocked) return candidate;
    }
    return null;
  }

  async releaseTargets(targets: RuleTargetRecord[]): Promise<void> {
    for (const target of targets) {
      if (target.kind === "domain" && target.createdByPanel && this.options.nextDns.removeCreatedDomain) {
        await this.options.nextDns.removeCreatedDomain(target.id);
      } else {
        await this.options.nextDns.setTargetState({ kind: target.kind, id: target.id }, false);
      }
    }
  }
}
