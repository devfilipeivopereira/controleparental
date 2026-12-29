import type { AllowDomainRepository } from "../db/allow-domain-repository.js";
import type { RuleRecord, RuleRepository, RuleTargetRecord } from "../db/rule-repository.js";
import type { ServiceDomainRepository } from "../db/service-domain-repository.js";
import type { SyncRepository } from "../db/sync-repository.js";
import { domainMatches, normalizeDomain } from "../domain/domain-matcher.js";
import {
  INDEFINITE_EXPIRY,
  isIndefinite,
  resolveActiveOverride,
  stackOverride,
  type OverrideEntry,
  type OverrideStack,
} from "../domain/override-stack.js";
import type { PolicyReason } from "../domain/policy-engine.js";
import { hasTotalBlock } from "../domain/service-domain-policy.js";
import type { Catalog, CatalogServiceItem } from "../integrations/catalog-service.js";
import type {
  ManagedTargetKind,
  NextDnsLogEvent,
  ProtectionSettings,
  RemoteState,
} from "../integrations/nextdns-client.js";
import { isPanelService } from "../integrations/panel-services.js";
import type { RemoteStateCache } from "../integrations/remote-state.js";
import {
  categoryForService,
  relatedCategoriesForService,
  type ServiceGroup,
} from "../integrations/service-metadata.js";
import { logger } from "../logger.js";
import type { PolicyReconciler } from "../worker/policy-reconciler.js";

export interface ControlRef {
  kind: ManagedTargetKind;
  id: string;
}

export type ControlMode = "allow" | "block" | "auto";

export interface ControlItem extends ControlRef {
  name: string;
  group: ServiceGroup | null;
  iconKey: string | null;
  aliases: string[];
  state: "blocked" | "allowed";
  /** `pending`: ainda sendo aplicado no NextDNS; `error`: a última tentativa falhou. */
  applied: "ok" | "pending" | "error";
  reason: PolicyReason | "category" | "service" | "nextdns" | "unmanaged";
  /** Ação manual em vigor. `until: null` significa "até eu mudar". */
  manual: { mode: "allow" | "block"; until: string | null } | null;
  nextChangeAt: string | null;
  rule: {
    id: string;
    name: string;
    targetCount: number;
    enabled: boolean;
    scheduleEnabled: boolean;
    quotaEnabled: boolean;
    usedMinutes: number;
    limitMinutes: number | null;
  } | null;
  /** Outros bloqueios que mantêm o item fechado mesmo com a própria regra liberada. */
  blockedBy: Array<ControlRef & { name: string }>;
  /** Liberado individualmente apesar de a categoria estar bloqueada. */
  exception: boolean;
  /** Endereços da Allowlist que continuam abertos mesmo com o serviço bloqueado. */
  allowlistConflicts: string[];
  totalBlock: boolean;
  /** Serviço com bloqueio total disponível, mas fechado só pela categoria: pode haver brechas. */
  partial: boolean;
  domainCount: number;
}

export interface ControlsPayload {
  items: ControlItem[];
  sync: { state: string; lastSuccessAt: Date | null };
  /** Falso quando o NextDNS não pôde ser lido e a tela mostra só o que o painel sabe. */
  remoteAvailable: boolean;
}

export interface ControlSnapshot extends ControlRef {
  ruleId: string | null;
  enabled: boolean;
  override: { mode: "allow" | "block"; expiresAt: string; resume: Array<{ mode: "allow" | "block"; expiresAt: string }> } | null;
  externalActive: boolean;
}

export interface DomainDiagnosis {
  domain: string;
  verdict: "blocked" | "allowed" | "unknown";
  causes: Array<{ label: string; control: (ControlRef & { name: string }) | null }>;
  allowedBy: string | null;
  recent: Array<{ at: string; domain: string; status: string; reasons: string[] }>;
}

export interface BlockedDomain {
  domain: string;
  count: number;
  lastAt: string;
  reasons: string[];
}

export interface AllowlistItem {
  domain: string;
  active: boolean;
  managed: "exception" | "suspended" | null;
}

export interface ControlNextDnsClient {
  setTargetState(target: ControlRef, active: boolean): Promise<boolean>;
  updateProtections(patch: Partial<ProtectionSettings>): Promise<void>;
  addAllowDomain(domain: string): Promise<void>;
  setAllowDomainActive(domain: string, active: boolean): Promise<void>;
  removeAllowDomain(domain: string): Promise<void>;
  searchLogs(input: { search?: string; status?: "blocked"; limit?: number }): Promise<NextDnsLogEvent[]>;
}

interface ControlServiceOptions {
  rules: RuleRepository;
  sync: SyncRepository;
  serviceDomains: ServiceDomainRepository;
  allowDomains: AllowDomainRepository;
  catalog: { getCatalog(): Promise<Catalog> };
  reconciler: Pick<PolicyReconciler, "getStatuses" | "reconcile">;
  remote: RemoteStateCache;
  nextDns: ControlNextDnsClient;
}

const REPAIR_INTERVAL_MS = 2 * 60_000;
const key = (ref: ControlRef): string => `${ref.kind}:${ref.id}`;
const isWithin = (domain: string, parents: readonly string[]): boolean =>
  parents.some((parent) => domain === parent || domain.endsWith(`.${parent}`));

function continuousDays() {
  return Array.from({ length: 7 }, (_, index) => ({
    weekday: index + 1,
    quotaMinutes: null,
    windows: [],
  }));
}

export class ControlService {
  private lastRepairAt = 0;

  constructor(private readonly options: ControlServiceOptions) {}

  async list(now = new Date()): Promise<ControlsPayload> {
    const [rules, statuses, catalog, remote, sync, managedDomains, allowDomains] = await Promise.all([
      this.options.rules.list(),
      this.options.reconciler.getStatuses(now),
      this.options.catalog.getCatalog(),
      this.options.remote.get(),
      this.options.sync.get(),
      this.options.serviceDomains.listEntries(),
      this.options.allowDomains.list(),
    ]);
    const statusByRule = new Map(statuses.map((status) => [status.ruleId, status]));
    const ruleByTarget = new Map<string, { rule: RuleRecord; target: RuleTargetRecord }>();
    for (const rule of rules) {
      for (const target of rule.targets) ruleByTarget.set(key(target), { rule, target });
    }
    const servicesById = new Map(catalog.services.map((service) => [service.id, service]));

    const activeByPolicy = (ref: ControlRef): boolean => {
      const managed = ruleByTarget.get(key(ref));
      if (managed) return statusByRule.get(managed.rule.id)?.decision === "blocked";
      return this.remoteActive(remote, ref);
    };
    const blockedCategories = new Map(
      catalog.categories
        .filter((category) => activeByPolicy({ kind: "category", id: category.id }))
        .map((category) => [category.id, category.name]),
    );
    const blockedServices = catalog.services.filter((service) =>
      activeByPolicy({ kind: "service", id: service.id }),
    );

    const describe = (
      ref: ControlRef,
      name: string,
      service: CatalogServiceItem | undefined,
    ): ControlItem => {
      const managed = ruleByTarget.get(key(ref));
      const status = managed ? statusByRule.get(managed.rule.id) : undefined;
      const active = managed ? resolveActiveOverride(managed.rule.override, now) : null;
      const explicitAllow = status?.reason === "override_allow";
      const ownDomains = service?.blockingDomains ?? (ref.kind === "domain" ? [ref.id] : []);

      const blockedBy: ControlItem["blockedBy"] = [];
      if (ref.kind !== "category" && ownDomains.length > 0) {
        for (const other of blockedServices) {
          if (other.id === ref.id && ref.kind === "service") continue;
          if (ownDomains.every((domain) => isWithin(domain, other.blockingDomains))) {
            blockedBy.push({ kind: "service", id: other.id, name: other.name });
          }
        }
      }
      const category = service ? categoryForService(service.id) : null;
      const coveringCategory = category ? blockedCategories.get(category) : undefined;
      if (category && coveringCategory && !explicitAllow) {
        blockedBy.push({ kind: "category", id: category, name: coveringCategory });
      }
      const relatedBlocked = service
        ? relatedCategoriesForService(service.id).some((id) => blockedCategories.has(id))
        : false;
      const exception = explicitAllow && relatedBlocked && blockedBy.length === 0;

      const ownBlock = activeByPolicy(ref);
      const blocked = ownBlock || blockedBy.length > 0;
      const conflicts =
        blocked && remote
          ? [...remote.allowlist]
              .filter(
                ([domain, isActive]) =>
                  isActive &&
                  (isWithin(domain, ownDomains) || ownDomains.some((own) => isWithin(own, [domain]))),
              )
              .map(([domain]) => domain)
          : [];
      const totalBlock = service ? hasTotalBlock(service.id) : false;

      let applied: ControlItem["applied"] =
        status?.appliedState === "error" ? "error" : status?.appliedState === "pending" ? "pending" : "ok";
      const touchesAllowlist = exception || totalBlock;
      const allowRows = touchesAllowlist
        ? allowDomains.filter((entry) => isWithin(entry.domain, ownDomains))
        : [];
      if (allowRows.some((entry) => entry.lastError)) applied = "error";
      else if (applied === "ok" && exception && allowRows.length === 0) applied = "pending";
      else if (
        applied === "ok" &&
        totalBlock &&
        ownBlock &&
        conflicts.some((domain) => isWithin(domain, ownDomains))
      ) {
        applied = "pending";
      }

      let reason: ControlItem["reason"] = status?.reason ?? (ownBlock ? "nextdns" : "unmanaged");
      if (!ownBlock && blockedBy.length > 0) {
        reason = blockedBy[0]!.kind === "category" ? "category" : "service";
      }

      return {
        ...ref,
        name,
        group: service?.group ?? null,
        iconKey: service?.iconKey ?? null,
        aliases: service?.aliases ?? [],
        state: blocked ? "blocked" : "allowed",
        applied,
        reason,
        manual:
          active && managed?.rule.enabled
            ? {
                mode: active.mode,
                until: isIndefinite(active.expiresAt) ? null : active.expiresAt.toISOString(),
              }
            : null,
        nextChangeAt: status?.nextTransitionAt?.toISOString() ?? null,
        rule:
          managed && status
            ? {
                id: managed.rule.id,
                name: managed.rule.name,
                targetCount: managed.rule.targets.length,
                enabled: managed.rule.enabled,
                scheduleEnabled: managed.rule.scheduleEnabled,
                quotaEnabled: managed.rule.quotaEnabled,
                usedMinutes: status.usedMinutes,
                limitMinutes: status.limitMinutes,
              }
            : null,
        blockedBy,
        exception,
        allowlistConflicts: conflicts,
        totalBlock,
        partial: totalBlock && blocked && !ownBlock,
        domainCount: ownDomains.length,
      };
    };

    const claimed = new Set(managedDomains.map((entry) => entry.domain));
    const customDomains = new Set([
      ...rules.flatMap((rule) =>
        rule.targets.filter((target) => target.kind === "domain").map((target) => target.id),
      ),
      ...[...(remote?.denylist ?? [])]
        .filter(([domain, isActive]) => isActive && !claimed.has(domain))
        .map(([domain]) => domain),
    ]);
    const items = [
      ...catalog.categories.map((category) =>
        describe({ kind: "category", id: category.id }, category.name, undefined),
      ),
      ...catalog.services.map((service) =>
        describe({ kind: "service", id: service.id }, service.name, servicesById.get(service.id)),
      ),
      ...[...customDomains].sort().map((domain) => describe({ kind: "domain", id: domain }, domain, undefined)),
    ];
    if (remote) this.repairDrift(remote, rules, managedDomains, items);
    return {
      items,
      sync: { state: sync.state, lastSuccessAt: sync.lastSuccessAt },
      remoteAvailable: remote !== null,
    };
  }

  /** Aplica a mesma ação a vários itens e devolve o necessário para desfazê-la. */
  async apply(
    refs: ControlRef[],
    mode: ControlMode,
    until: Date | null,
    userId: string,
    now = new Date(),
  ): Promise<ControlSnapshot[]> {
    if (until && until <= now) throw new Error("O horário escolhido já passou");
    const [catalog, remote] = await Promise.all([
      this.options.catalog.getCatalog(),
      this.options.remote.get(),
    ]);
    const unique = new Map<string, ControlRef>();
    for (const ref of refs) {
      const normalized = { kind: ref.kind, id: ref.kind === "domain" ? normalizeDomain(ref.id) : ref.id };
      if (!this.nameOf(catalog, normalized)) throw new Error(`Item não encontrado: ${ref.id}`);
      unique.set(key(normalized), normalized);
    }

    const rules = await this.options.rules.list();
    const undo: ControlSnapshot[] = [];
    const touchedRules = new Set<string>();
    for (const ref of unique.values()) {
      const rule = rules.find((candidate) =>
        candidate.targets.some((target) => key(target) === key(ref)),
      );
      // Uma regra com vários alvos muda por inteiro; aplicar de novo empilharia a mesma ação.
      if (rule && touchedRules.has(rule.id)) continue;
      const snapshot: ControlSnapshot = {
        ...ref,
        ruleId: rule?.id ?? null,
        enabled: rule?.enabled ?? false,
        override: rule?.override ? serializeOverride(rule.override) : null,
        externalActive: !rule && this.remoteActive(remote, ref),
      };
      const changed = rule
        ? await this.changeRule(rule, mode, until, userId, now)
        : await this.changeUnmanaged(ref, catalog, snapshot.externalActive, mode, until, userId, now);
      if (rule) touchedRules.add(rule.id);
      if (changed) undo.push(snapshot);
    }
    this.options.remote.invalidate();
    return undo;
  }

  async undo(snapshots: ControlSnapshot[], userId: string): Promise<void> {
    const rules = await this.options.rules.list();
    for (const snapshot of snapshots) {
      const ref = { kind: snapshot.kind, id: snapshot.id };
      const current = rules.find((rule) => rule.targets.some((target) => key(target) === key(ref)));
      if (snapshot.ruleId) {
        if (current?.id !== snapshot.ruleId) continue;
        await this.options.rules.setControlState(
          current.id,
          { enabled: snapshot.enabled, override: parseOverride(snapshot.override) },
          userId,
          "control.undone",
          { name: current.name },
        );
        continue;
      }
      if (current) await this.options.rules.remove(current.id, userId);
      if (snapshot.externalActive) {
        await this.options.rules.cancelTargetRelease(ref);
        await this.options.nextDns.setTargetState(ref, true);
      }
    }
    this.options.remote.invalidate();
  }

  async getProtections(): Promise<ProtectionSettings | null> {
    return (await this.options.remote.get())?.protections ?? null;
  }

  async updateProtections(patch: Partial<ProtectionSettings>): Promise<ProtectionSettings | null> {
    await this.options.nextDns.updateProtections(patch);
    this.options.remote.invalidate();
    return this.getProtections();
  }

  async listAllowlist(): Promise<AllowlistItem[]> {
    const [remote, managed] = await Promise.all([
      this.options.remote.get(),
      this.options.allowDomains.list(),
    ]);
    if (!remote) throw new Error("O NextDNS não respondeu; tente novamente em instantes");
    const origins = new Map(managed.map((entry) => [entry.domain, entry.origin]));
    return [...remote.allowlist].map(([domain, active]) => {
      const origin = origins.get(domain);
      return {
        domain,
        active,
        managed:
          origin === "suspended"
            ? "suspended"
            : origin === "created" || origin === "activated"
              ? "exception"
              : null,
      };
    });
  }

  async allowDomain(input: string): Promise<string> {
    const domain = normalizeDomain(input);
    const current = (await this.options.remote.get(0))?.allowlist.get(domain);
    if (current === undefined) await this.options.nextDns.addAllowDomain(domain);
    else if (!current) await this.options.nextDns.setAllowDomainActive(domain, true);
    this.options.remote.invalidate();
    return domain;
  }

  async removeAllowedDomain(input: string): Promise<string> {
    const domain = normalizeDomain(input);
    const managed = (await this.options.allowDomains.list()).find(
      (entry) => entry.domain === domain && entry.origin !== "existing",
    );
    if (managed) {
      throw new Error("Este endereço está sendo controlado por um bloqueio ou liberação do painel");
    }
    await this.options.nextDns.removeAllowDomain(domain);
    this.options.remote.invalidate();
    return domain;
  }

  /** Explica por que um endereço abre ou não, cruzando listas, regras e consultas recentes. */
  async diagnose(input: string): Promise<DomainDiagnosis> {
    const domain = normalizeDomain(input);
    const [payload, catalog, remote, events] = await Promise.all([
      this.list(),
      this.options.catalog.getCatalog(),
      this.options.remote.get(),
      this.options.nextDns.searchLogs({ search: domain, limit: 100 }),
    ]);
    const matching = events.filter((event) => safeMatches(event.domain, domain));
    const allowedBy =
      [...(remote?.allowlist ?? [])].find(
        ([entry, active]) => active && safeMatches(domain, entry),
      )?.[0] ?? null;

    const causes: DomainDiagnosis["causes"] = [];
    for (const item of payload.items) {
      if (item.state !== "blocked" || item.kind === "category") continue;
      const service = catalog.services.find((candidate) => candidate.id === item.id);
      const domains = item.kind === "domain" ? [item.id] : (service?.blockingDomains ?? []);
      if (!isWithin(domain, domains)) continue;
      const controls = item.reason === "category" || item.reason === "service" ? item.blockedBy : [item];
      for (const control of controls) {
        if (causes.some((cause) => cause.control && key(cause.control) === key(control))) continue;
        causes.push({
          label: control.name,
          control: { kind: control.kind, id: control.id, name: control.name },
        });
      }
    }
    const latest = matching[0];
    if (latest?.status === "blocked") {
      for (const reason of latest.reasons ?? []) {
        if (reason.id === "denylist" || reason.id.startsWith("service:")) continue;
        const categoryId = reason.id.startsWith("category:") ? reason.id.slice("category:".length) : null;
        const item = categoryId
          ? payload.items.find((candidate) => candidate.kind === "category" && candidate.id === categoryId)
          : undefined;
        if (item && causes.some((cause) => cause.control && key(cause.control) === key(item))) continue;
        // O registro pode ser anterior a uma liberação que acabou de ser feita.
        if (item && item.state === "allowed") continue;
        causes.push({
          label: item?.name ?? (reason.id === "bypass-methods" ? "Bloqueio de VPN e atalhos" : `Filtro ${reason.name}`),
          control: item ? { kind: item.kind, id: item.id, name: item.name } : null,
        });
      }
    }
    const verdict = allowedBy
      ? "allowed"
      : causes.length > 0
        ? "blocked"
        : latest
          ? "allowed"
          : "unknown";
    return {
      domain,
      verdict,
      causes: verdict === "allowed" ? [] : causes,
      allowedBy,
      recent: matching.slice(0, 8).map((event) => ({
        at: event.timestamp,
        domain: event.domain,
        status: event.status,
        reasons: (event.reasons ?? []).map((reason) => reason.name),
      })),
    };
  }

  async recentBlocked(): Promise<BlockedDomain[]> {
    const events = await this.options.nextDns.searchLogs({ status: "blocked", limit: 300 });
    const grouped = new Map<string, BlockedDomain>();
    for (const event of events) {
      const current = grouped.get(event.domain);
      if (current) {
        current.count += 1;
        continue;
      }
      grouped.set(event.domain, {
        domain: event.domain,
        count: 1,
        lastAt: event.timestamp,
        reasons: (event.reasons ?? []).map((reason) => reason.name),
      });
    }
    return [...grouped.values()].slice(0, 40);
  }

  private async changeRule(
    rule: RuleRecord,
    mode: ControlMode,
    until: Date | null,
    userId: string,
    now: Date,
  ): Promise<boolean> {
    const continuous = !rule.scheduleEnabled && !rule.quotaEnabled;
    let override: OverrideStack | null;
    if (mode === "auto" || (mode === "block" && !until && continuous)) {
      override = null;
    } else {
      const next: OverrideEntry = { mode, expiresAt: until ?? INDEFINITE_EXPIRY };
      // Regra desativada equivale a "liberado sem prazo" e não respeita exceções.
      const current: OverrideStack | null = rule.enabled
        ? rule.override
        : { mode: "allow", expiresAt: INDEFINITE_EXPIRY };
      override = { ...next, resume: stackOverride(current, next, now) };
    }
    await this.options.rules.setControlState(
      rule.id,
      { enabled: true, override },
      userId,
      `control.${mode}`,
      { name: rule.name, until: until?.toISOString() ?? null },
    );
    return true;
  }

  private async changeUnmanaged(
    ref: ControlRef,
    catalog: Catalog,
    externalActive: boolean,
    mode: ControlMode,
    until: Date | null,
    userId: string,
    now: Date,
  ): Promise<boolean> {
    if (mode === "auto") return false;
    if (mode === "allow" && !until && ref.kind !== "service") {
      if (externalActive) await this.options.rules.requestExternalRelease(ref, userId);
      return externalActive;
    }
    const rule = await this.options.rules.create(
      {
        name: (this.nameOf(catalog, ref) ?? ref.id).slice(0, 80),
        enabled: true,
        scheduleEnabled: false,
        quotaEnabled: false,
        targets: [ref],
        days: continuousDays(),
      },
      userId,
    );
    if (mode === "block" && !until) return true;
    // Antes da ação o item estava liberado: é para lá que um bloqueio temporário deve voltar.
    const next: OverrideEntry = { mode, expiresAt: until ?? INDEFINITE_EXPIRY };
    const before: OverrideStack = { mode: "allow", expiresAt: INDEFINITE_EXPIRY };
    await this.options.rules.setControlState(
      rule.id,
      { enabled: true, override: { ...next, resume: stackOverride(before, next, now) } },
      userId,
      `control.${mode}`,
      { name: rule.name, until: until?.toISOString() ?? null },
    );
    return true;
  }

  private nameOf(catalog: Catalog, ref: ControlRef): string | null {
    if (ref.kind === "domain") return ref.id;
    const source = ref.kind === "service" ? catalog.services : catalog.categories;
    return source.find((item) => item.id === ref.id)?.name ?? null;
  }

  private remoteActive(remote: RemoteState | null, ref: ControlRef): boolean {
    if (!remote) return false;
    const list =
      ref.kind === "service" ? remote.services : ref.kind === "category" ? remote.categories : remote.denylist;
    return list.get(ref.id) === true;
  }

  /**
   * Compara o que o painel acredita ter aplicado com o que o NextDNS mostra. Se alguém mudou o
   * perfil por fora, corrige agora em vez de esperar a verificação periódica.
   */
  private repairDrift(
    remote: RemoteState,
    rules: RuleRecord[],
    managedDomains: Awaited<ReturnType<ServiceDomainRepository["listEntries"]>>,
    items: ControlItem[],
  ): void {
    // A folga evita confundir uma escrita recém-feita com uma mudança externa.
    const comparableBefore = remote.fetchedAt.getTime() - 5_000;
    const drifted = (
      ref: ControlRef,
      entry: { lastAppliedActive: boolean | null; lastAppliedAt: Date | null; lastError: string | null },
    ): boolean =>
      entry.lastAppliedActive !== null &&
      entry.lastAppliedAt !== null &&
      entry.lastAppliedAt.getTime() < comparableBefore &&
      !entry.lastError &&
      this.remoteActive(remote, ref) !== entry.lastAppliedActive;

    const affected = new Set<string>();
    for (const rule of rules) {
      for (const target of rule.targets) {
        const native = items.find((item) => key(item) === key(target));
        const panelOnly = target.kind === "service" && isPanelService(target.id);
        if (!panelOnly && drifted(target, target)) affected.add(key(target));
        else if (native && target.kind === "service") {
          const domains = managedDomains.filter((entry) => entry.targetIds.includes(target.recordId));
          if (domains.some((entry) => drifted({ kind: "domain", id: entry.domain }, entry))) {
            affected.add(key(target));
          }
        }
      }
    }
    if (affected.size === 0) return;
    for (const item of items) {
      if (affected.has(key(item)) && item.applied === "ok") item.applied = "pending";
    }
    if (Date.now() - this.lastRepairAt < REPAIR_INTERVAL_MS) return;
    this.lastRepairAt = Date.now();
    logger.info("Divergência com o NextDNS detectada; reaplicando", { items: [...affected] });
    this.options.reconciler
      .reconcile(undefined, { forceDrift: true })
      .then(() => this.options.remote.invalidate())
      .catch((error: unknown) => logger.warn("Falha ao corrigir divergência", { error }));
  }
}

function safeMatches(candidate: string, parent: string): boolean {
  try {
    return domainMatches(candidate, parent);
  } catch {
    return false;
  }
}

function serializeOverride(override: OverrideStack): NonNullable<ControlSnapshot["override"]> {
  return {
    mode: override.mode,
    expiresAt: override.expiresAt.toISOString(),
    resume: (override.resume ?? []).map((entry) => ({
      mode: entry.mode,
      expiresAt: entry.expiresAt.toISOString(),
    })),
  };
}

function parseOverride(override: ControlSnapshot["override"]): OverrideStack | null {
  if (!override) return null;
  return {
    mode: override.mode,
    expiresAt: new Date(override.expiresAt),
    resume: override.resume.map((entry) => ({
      mode: entry.mode,
      expiresAt: new Date(entry.expiresAt),
    })),
  };
}
