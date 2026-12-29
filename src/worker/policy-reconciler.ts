import type {
  RuleRecord,
  RuleRepository,
  RuleTargetRecord,
} from "../db/rule-repository.js";
import type {
  ManagedServiceDomainEntry,
  ServiceDomainRepository,
} from "../db/service-domain-repository.js";
import type { AllowExceptions } from "./allow-exceptions.js";
import { isIndefinite } from "../domain/override-stack.js";
import { relatedCategoriesForService } from "../integrations/service-metadata.js";
import type { SyncHealth, SyncRepository } from "../db/sync-repository.js";
import type { UsageRepository } from "../db/usage-repository.js";
import { evaluatePolicy, type PolicyReason } from "../domain/policy-engine.js";
import { expandWeeklyWindow } from "../domain/schedule.js";
import { getLocalTimeParts, localDateMinuteToDate } from "../domain/time.js";
import type { ManagedTarget } from "../integrations/nextdns-client.js";
import {
  managedTargetKey,
  type ManagedTargetStateRequest,
  type ManagedTargetStateResult,
} from "../integrations/nextdns-client.js";
import { hasTotalBlock, type ServiceBlockingDomain } from "../domain/service-domain-policy.js";

interface TargetStateClient {
  setTargetState(target: ManagedTarget, active: boolean): Promise<boolean>;
  setTargetStateDetailed?(
    target: ManagedTarget,
    active: boolean,
  ): Promise<{ changed: boolean; created: boolean }>;
  removeCreatedDomain?(domain: string): Promise<void>;
  syncTargetStates?(
    requests: ManagedTargetStateRequest[],
  ): Promise<Map<string, ManagedTargetStateResult>>;
}

interface PolicyReconcilerOptions {
  ruleRepository: RuleRepository;
  usageRepository: UsageRepository;
  syncRepository: SyncRepository;
  nextDns: TargetStateClient;
  timezone: string;
  logFailureGraceMinutes: number;
  serviceDomains?: ServiceDomainRepository;
  getServiceDomains?: () => Promise<Map<string, ServiceBlockingDomain[]>>;
  /** Libera pela Allowlist serviços soltos explicitamente enquanto a categoria segue bloqueada. */
  allowExceptions?: AllowExceptions;
  /** Categorias ativas no NextDNS, inclusive as ligadas fora do painel. */
  getRemoteCategories?: () => Promise<Map<string, boolean> | null>;
}

export interface RuleStatus {
  ruleId: string;
  name: string;
  decision: "allowed" | "blocked";
  reason: PolicyReason;
  usedMinutes: number;
  limitMinutes: number | null;
  nextTransitionAt: Date | null;
  appliedState: "allowed" | "blocked" | "pending" | "error";
  syncHealth: SyncHealth;
}

interface EvaluatedRule {
  rule: RuleRecord;
  desiredActive: boolean;
  status: RuleStatus;
}

interface ReconcileRequest {
  now: Date | undefined;
  forceDrift: boolean;
  resolve(statuses: RuleStatus[]): void;
  reject(error: unknown): void;
}

export class PolicyReconciler {
  private static readonly DRIFT_CHECK_INTERVAL_MS = 6 * 60 * 60_000;
  private readonly queue: ReconcileRequest[] = [];
  private draining = false;

  constructor(private readonly options: PolicyReconcilerOptions) {}

  async getStatuses(now = new Date()): Promise<RuleStatus[]> {
    return (await this.evaluateRules(now)).map((context) => context.status);
  }

  /**
   * Aplica as regras no NextDNS. Execuções nunca se sobrepõem: pedidos feitos durante uma
   * execução são agrupados em uma única execução seguinte, que enxerga o estado mais recente.
   * Assim o timer, as alterações do painel e a sincronização manual não disputam o mesmo alvo.
   */
  reconcile(now?: Date, options: { forceDrift?: boolean } = {}): Promise<RuleStatus[]> {
    return new Promise<RuleStatus[]>((resolve, reject) => {
      this.queue.push({ now, forceDrift: Boolean(options.forceDrift), resolve, reject });
      if (!this.draining) void this.drain();
    });
  }

  private async drain(): Promise<void> {
    this.draining = true;
    try {
      while (this.queue.length > 0) {
        const batch = this.queue.splice(0);
        const explicitNow = batch.reduce<Date | undefined>(
          (latest, request) =>
            request.now && (!latest || request.now > latest) ? request.now : latest,
          undefined,
        );
        try {
          const statuses = await this.reconcileNow(explicitNow ?? new Date(), {
            forceDrift: batch.some((request) => request.forceDrift),
          });
          for (const request of batch) request.resolve(statuses);
        } catch (error) {
          for (const request of batch) request.reject(error);
        }
      }
    } finally {
      this.draining = false;
    }
  }

  private async reconcileNow(
    now: Date,
    options: { forceDrift?: boolean },
  ): Promise<RuleStatus[]> {
    await this.releasePendingTargets(now);
    const contexts = await this.evaluateRules(now);

    if (this.options.serviceDomains && this.options.getServiceDomains) {
      return this.reconcileBroadDomains(contexts, now, options);
    }

    for (const context of contexts) {
      let appliedState: RuleStatus["appliedState"] = context.desiredActive
        ? "blocked"
        : "allowed";
      for (const target of context.rule.targets) {
        if (
          !context.rule.enabled &&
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
          !options.forceDrift &&
          lastAppliedAt !== null &&
          Math.max(0, now.getTime() - lastAppliedAt) <
            PolicyReconciler.DRIFT_CHECK_INTERVAL_MS;
        const alreadyApplied = target.lastAppliedActive === context.desiredActive;
        if (alreadyApplied && checkedRecently && !target.lastError) continue;

        try {
          const managedTarget = { kind: target.kind, id: target.id };
          const result = this.options.nextDns.setTargetStateDetailed
            ? await this.options.nextDns.setTargetStateDetailed(
                managedTarget,
                context.desiredActive,
              )
            : {
                changed: await this.options.nextDns.setTargetState(
                  managedTarget,
                  context.desiredActive,
                ),
                created: target.lastAppliedActive === null,
              };
          await this.options.ruleRepository.markTargetApplied(
            target.recordId,
            context.desiredActive,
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
      context.status.appliedState = appliedState;
    }

    return contexts.map((context) => context.status);
  }

  private async reconcileBroadDomains(
    contexts: EvaluatedRule[],
    now: Date,
    options: { forceDrift?: boolean },
  ): Promise<RuleStatus[]> {
    const serviceDomains = this.options.serviceDomains!;
    const catalogDomains = await this.options.getServiceDomains!();
    const desiredByTargetId = new Map<string, boolean>();
    const enabledByTargetId = new Map<string, boolean>();
    const directDomainClaims = new Map<
      string,
      Array<{ desiredActive: boolean; enabled: boolean }>
    >();

    for (const context of contexts) {
      for (const target of context.rule.targets) {
        desiredByTargetId.set(target.recordId, context.desiredActive);
        enabledByTargetId.set(target.recordId, context.rule.enabled);
        if (target.kind === "domain") {
          const claims = directDomainClaims.get(target.id) ?? [];
          claims.push({
            desiredActive: context.desiredActive,
            enabled: context.rule.enabled,
          });
          directDomainClaims.set(target.id, claims);
        }
        if (target.kind !== "service") continue;
        const domains = catalogDomains.get(target.id);
        if (!domains || domains.length === 0) {
          await this.options.ruleRepository.markTargetApplied(
            target.recordId,
            target.lastAppliedActive ?? false,
            target.createdByPanel,
            `O catálogo não contém domínios válidos para ${target.id}`,
          );
          continue;
        }
        await serviceDomains.replaceClaims(target.recordId, target.id, domains);
      }
    }

    const targetOperations: Array<{
      target: RuleTargetRecord;
      desiredActive: boolean;
      request: ManagedTargetStateRequest;
      removeOwnership: boolean;
    }> = [];
    for (const context of contexts) {
      for (const target of context.rule.targets) {
        const removeOwnership =
          !context.rule.enabled && target.kind === "domain" && target.createdByPanel;
        const due = removeOwnership || this.isDueForCheck(
          target.lastAppliedActive,
          target.lastAppliedAt,
          target.lastError,
          context.desiredActive,
          now,
          options.forceDrift,
        );
        if (!due) continue;
        targetOperations.push({
          target,
          desiredActive: context.desiredActive,
          request: {
            kind: target.kind,
            id: target.id,
            active: context.desiredActive,
            ...(removeOwnership ? { remove: true } : {}),
          },
          removeOwnership,
        });
      }
    }

    const managedEntries = await serviceDomains.listEntries();
    const domainOperations: Array<{
      entry: ManagedServiceDomainEntry;
      desiredActive: boolean;
      orphan: boolean;
      request: ManagedTargetStateRequest;
    }> = [];
    for (const entry of managedEntries) {
      const directClaims = directDomainClaims.get(entry.domain) ?? [];
      const desiredActive =
        entry.targetIds.some((targetId) => desiredByTargetId.get(targetId) === true) ||
        directClaims.some((claim) => claim.desiredActive);
      const orphan = entry.targetIds.length === 0 && directClaims.length === 0;
      const claimedByEnabledRule =
        entry.targetIds.some((targetId) => enabledByTargetId.get(targetId) === true) ||
        directClaims.some((claim) => claim.enabled);
      const shouldRemove = (orphan || !claimedByEnabledRule) && entry.createdByPanel;
      const due = shouldRemove || orphan || this.isDueForCheck(
        entry.lastAppliedActive,
        entry.lastAppliedAt,
        entry.lastError,
        desiredActive,
        now,
        options.forceDrift,
      );
      if (!due) continue;
      domainOperations.push({
        entry,
        desiredActive,
        orphan,
        request: {
          kind: "domain",
          id: entry.domain,
          active: desiredActive,
          ...(shouldRemove ? { remove: true } : {}),
        },
      });
    }

    const requests = this.mergeRequests([
      ...targetOperations.map((operation) => operation.request),
      ...domainOperations.map((operation) => operation.request),
    ]);
    const results = await this.syncRequests(requests);

    for (const operation of targetOperations) {
      const result = results.get(managedTargetKey(operation.request));
      if (!result || result.error) {
        await this.options.ruleRepository.markTargetApplied(
          operation.target.recordId,
          operation.target.lastAppliedActive ?? false,
          operation.target.createdByPanel,
          result?.error?.message ?? "Resultado ausente na sincronização NextDNS",
        );
        continue;
      }
      const appliedRequest = requests.find(
        (request) => managedTargetKey(request) === managedTargetKey(operation.request),
      )!;
      await this.options.ruleRepository.markTargetApplied(
        operation.target.recordId,
        appliedRequest.active,
        operation.target.createdByPanel || (result.changed && result.created),
        null,
        operation.removeOwnership && (result.removed || !result.changed),
      );
    }

    for (const operation of domainOperations) {
      const key = managedTargetKey(operation.request);
      const result = results.get(key);
      if (!result || result.error) {
        await serviceDomains.markApplied(
          operation.entry.domain,
          operation.entry.lastAppliedActive ?? false,
          operation.entry.createdByPanel,
          result?.error?.message ?? "Resultado ausente na sincronização NextDNS",
        );
        continue;
      }
      if (operation.orphan) {
        await serviceDomains.removeLocalEntry(operation.entry.domain);
        continue;
      }
      const appliedRequest = requests.find((request) => managedTargetKey(request) === key)!;
      await serviceDomains.markApplied(
        operation.entry.domain,
        appliedRequest.active,
        operation.entry.createdByPanel || (result.changed && result.created),
        null,
        Boolean(appliedRequest.remove && (result.removed || !result.changed)),
      );
    }

    await this.syncAllowExceptions(contexts, catalogDomains, desiredByTargetId, options.forceDrift);

    return (await this.evaluateRules(now)).map((context) => context.status);
  }

  /**
   * Bloquear a categoria Jogos derruba todos os jogos; liberar só o Roblox exige colocá-lo na
   * Allowlist, que tem precedência no NextDNS. Domínios exigidos por outro bloqueio do painel
   * ficam de fora: a exceção vale contra a categoria, não contra outro serviço bloqueado.
   */
  private async syncAllowExceptions(
    contexts: EvaluatedRule[],
    catalogDomains: Map<string, ServiceBlockingDomain[]>,
    desiredByTargetId: Map<string, boolean>,
    forceDrift = false,
  ): Promise<void> {
    if (!this.options.allowExceptions) return;
    const released = contexts
      .filter((context) => context.status.reason === "override_allow")
      .flatMap((context) => context.rule.targets.filter((target) => target.kind === "service"));
    const desired = new Set<string>();
    if (released.length > 0) {
      const blockedCategories = new Set<string>();
      const managedCategories = new Set<string>();
      for (const context of contexts) {
        for (const target of context.rule.targets) {
          if (target.kind !== "category") continue;
          managedCategories.add(target.id);
          if (context.desiredActive) blockedCategories.add(target.id);
        }
      }
      for (const [id, active] of (await this.options.getRemoteCategories?.()) ?? []) {
        if (active && !managedCategories.has(id)) blockedCategories.add(id);
      }
      const blockedDomains = contexts.flatMap((context) =>
        context.rule.targets.flatMap((target) => {
          if (desiredByTargetId.get(target.recordId) !== true) return [];
          if (target.kind === "domain") return [target.id];
          if (target.kind !== "service") return [];
          return (catalogDomains.get(target.id) ?? []).map((entry) => entry.domain);
        }),
      );
      const overlaps = (left: string, right: string) =>
        left === right || left.endsWith(`.${right}`) || right.endsWith(`.${left}`);
      for (const target of released) {
        if (!relatedCategoriesForService(target.id).some((id) => blockedCategories.has(id))) continue;
        for (const { domain } of catalogDomains.get(target.id) ?? []) {
          if (!blockedDomains.some((blocked) => overlaps(domain, blocked))) desired.add(domain);
        }
      }
    }
    const suspendUnder = new Set(
      contexts
        .filter((context) => context.desiredActive)
        .flatMap((context) => context.rule.targets)
        .filter((target) => target.kind === "service" && hasTotalBlock(target.id))
        .flatMap((target) => (catalogDomains.get(target.id) ?? []).map((entry) => entry.domain)),
    );
    await this.options.allowExceptions.sync(
      { allow: desired, suspendUnder },
      { force: forceDrift },
    );
  }

  private mergeRequests(requests: ManagedTargetStateRequest[]): ManagedTargetStateRequest[] {
    const merged = new Map<string, ManagedTargetStateRequest>();
    for (const request of requests) {
      const key = managedTargetKey(request);
      const existing = merged.get(key);
      if (!existing) {
        merged.set(key, request);
        continue;
      }
      const active = existing.active || request.active;
      merged.set(key, {
        kind: request.kind,
        id: request.id,
        active,
        ...(!active && existing.remove && request.remove ? { remove: true } : {}),
      });
    }
    return [...merged.values()];
  }

  private async syncRequests(
    requests: ManagedTargetStateRequest[],
  ): Promise<Map<string, ManagedTargetStateResult>> {
    if (requests.length === 0) return new Map();
    if (this.options.nextDns.syncTargetStates) {
      return this.options.nextDns.syncTargetStates(requests);
    }
    const results = new Map<string, ManagedTargetStateResult>();
    for (const request of requests) {
      const key = managedTargetKey(request);
      try {
        if (
          request.remove &&
          request.kind === "domain" &&
          this.options.nextDns.removeCreatedDomain
        ) {
          await this.options.nextDns.removeCreatedDomain(request.id);
          results.set(key, { changed: true, created: false, removed: true });
          continue;
        }
        const result = this.options.nextDns.setTargetStateDetailed
          ? await this.options.nextDns.setTargetStateDetailed(request, request.active)
          : {
              changed: await this.options.nextDns.setTargetState(request, request.active),
              created: false,
            };
        results.set(key, { ...result, removed: false });
      } catch (error) {
        results.set(key, {
          changed: false,
          created: false,
          removed: false,
          error: error instanceof Error ? error : new Error(String(error)),
        });
      }
    }
    return results;
  }

  private isDueForCheck(
    lastAppliedActive: boolean | null,
    lastAppliedAt: Date | null,
    lastError: string | null,
    desiredActive: boolean,
    now: Date,
    forceDrift = false,
  ): boolean {
    const lastAppliedTimestamp = lastAppliedAt?.getTime() ?? null;
    const checkedRecently =
      !forceDrift &&
      lastAppliedTimestamp !== null &&
      Math.max(0, now.getTime() - lastAppliedTimestamp) <
        PolicyReconciler.DRIFT_CHECK_INTERVAL_MS;
    return Boolean(lastError) || lastAppliedActive !== desiredActive || !checkedRecently;
  }

  private async evaluateRules(now: Date): Promise<EvaluatedRule[]> {
    const [rules, sync] = await Promise.all([
      this.options.ruleRepository.list(),
      this.options.syncRepository.get(),
    ]);
    const local = getLocalTimeParts(now, this.options.timezone);
    const logsUnavailableSince =
      sync.state === "degraded" ? (sync.degradedSince ?? sync.updatedAt) : null;
    const contexts: EvaluatedRule[] = [];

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

      const day = rule.days.find((candidate) => candidate.weekday === local.weekday);
      const desiredActive = decision.blocked;
      const appliedState: RuleStatus["appliedState"] = rule.targets.some(
        (target) => target.lastError,
      )
        ? "error"
        : rule.targets.every((target) => target.lastAppliedActive === desiredActive)
          ? desiredActive
            ? "blocked"
            : "allowed"
          : "pending";
      const status: RuleStatus = {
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
      };
      if (this.options.serviceDomains) {
        for (const target of rule.targets.filter((candidate) => candidate.kind === "service")) {
          const coverage = await this.options.serviceDomains.getCoverageState(
            target.recordId,
            desiredActive,
          );
          if (coverage === "error") status.appliedState = "error";
          else if (coverage === "pending" && status.appliedState !== "error") {
            status.appliedState = "pending";
          }
        }
      }
      contexts.push({ rule, desiredActive, status });
    }
    return contexts;
  }

  private async releasePendingTargets(now: Date): Promise<void> {
    const releases = await this.options.ruleRepository.listPendingTargetReleases(now);
    for (const release of releases) {
      try {
        if (
          release.kind === "domain" &&
          this.options.serviceDomains &&
          await this.options.serviceDomains.hasClaims(release.externalId)
        ) {
          if (release.createdByPanel) {
            await this.options.serviceDomains.adoptOwnership(release.externalId);
          }
          await this.options.ruleRepository.completeTargetRelease(release.id);
          continue;
        }
        if (
          release.kind === "domain" &&
          release.createdByPanel &&
          this.options.nextDns.removeCreatedDomain
        ) {
          await this.options.nextDns.removeCreatedDomain(release.externalId);
        } else {
          await this.options.nextDns.setTargetState(
            { kind: release.kind, id: release.externalId },
            false,
          );
        }
        await this.options.ruleRepository.completeTargetRelease(release.id);
      } catch (error) {
        const delayMinutes = Math.min(360, 2 ** Math.min(release.attempts, 8));
        await this.options.ruleRepository.failTargetRelease(
          release.id,
          error,
          new Date(now.getTime() + delayMinutes * 60_000),
        );
      }
    }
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
    if (rule.override) {
      for (const entry of [rule.override, ...rule.override.resume]) {
        if (entry.expiresAt > now && !isIndefinite(entry.expiresAt)) candidates.push(entry.expiresAt);
      }
    }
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
