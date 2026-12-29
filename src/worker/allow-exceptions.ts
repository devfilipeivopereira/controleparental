import type { AllowDomainRepository, ManagedAllowDomain } from "../db/allow-domain-repository.js";

interface AllowlistClient {
  listAllowlist(): Promise<Map<string, boolean>>;
  addAllowDomain(domain: string): Promise<void>;
  setAllowDomainActive(domain: string, active: boolean): Promise<void>;
  removeAllowDomain(domain: string): Promise<void>;
}

export interface AllowlistPlan {
  /** Domínios que precisam estar liberados apesar de uma categoria bloqueada. */
  allow: Set<string>;
  /** Domínios em bloqueio total: entradas da Allowlist iguais ou abaixo deles ficam suspensas. */
  suspendUnder: Set<string>;
}

/**
 * Ajusta a Allowlist somente enquanto uma decisão do painel exigir. Cada linha local registra o
 * que foi feito e o que deve ser desfeito; as demais entradas do usuário nunca são tocadas.
 */
export class AllowExceptions {
  private static readonly CHECK_INTERVAL_MS = 6 * 60 * 60_000;
  private lastCheckedAt = 0;
  private lastPlanKey = "";

  constructor(
    private readonly repository: AllowDomainRepository,
    private readonly client: AllowlistClient,
  ) {}

  async sync(plan: AllowlistPlan, options: { force?: boolean } = {}): Promise<void> {
    const tracked = new Map((await this.repository.list()).map((entry) => [entry.domain, entry]));
    if (plan.allow.size === 0 && plan.suspendUnder.size === 0 && tracked.size === 0) return;
    const planKey = JSON.stringify([[...plan.allow].sort(), [...plan.suspendUnder].sort()]);
    const checkedRecently = Date.now() - this.lastCheckedAt < AllowExceptions.CHECK_INTERVAL_MS;
    if (planKey === this.lastPlanKey && checkedRecently && !options.force) return;

    let remote: Map<string, boolean>;
    try {
      remote = await this.client.listAllowlist();
    } catch (error) {
      // Domínios novos não são registrados: sem ler a lista não dá para saber a quem pertencem.
      for (const domain of tracked.keys()) await this.recordError(domain, error);
      this.lastCheckedAt = 0;
      return;
    }

    const suspends = (domain: string) =>
      !plan.allow.has(domain) &&
      [...plan.suspendUnder].some((parent) => domain === parent || domain.endsWith(`.${parent}`));
    const outcomes = [
      ...(await this.undoFinished(tracked, remote, plan.allow, suspends)),
      ...(await this.applyAllowed(tracked, remote, plan.allow)),
      ...(await this.suspendConflicts(tracked, remote, suspends)),
    ];
    this.lastCheckedAt = outcomes.every(Boolean) ? Date.now() : 0;
    this.lastPlanKey = planKey;
  }

  private async undoFinished(
    tracked: Map<string, ManagedAllowDomain>,
    remote: Map<string, boolean>,
    allow: Set<string>,
    suspends: (domain: string) => boolean,
  ): Promise<boolean[]> {
    const outcomes: boolean[] = [];
    for (const entry of [...tracked.values()]) {
      const stillNeeded =
        entry.origin === "suspended" ? suspends(entry.domain) : allow.has(entry.domain);
      if (stillNeeded) continue;
      outcomes.push(
        await this.attempt(entry.domain, async () => {
          const active = remote.get(entry.domain);
          if (active !== undefined) {
            if (entry.origin === "created") {
              await this.client.removeAllowDomain(entry.domain);
              remote.delete(entry.domain);
            } else if (entry.origin === "activated" && active) {
              await this.client.setAllowDomainActive(entry.domain, false);
              remote.set(entry.domain, false);
            } else if (entry.origin === "suspended" && !active) {
              await this.client.setAllowDomainActive(entry.domain, true);
              remote.set(entry.domain, true);
            }
          }
          await this.repository.untrack(entry.domain);
          tracked.delete(entry.domain);
        }),
      );
    }
    return outcomes;
  }

  private async applyAllowed(
    tracked: Map<string, ManagedAllowDomain>,
    remote: Map<string, boolean>,
    allow: Set<string>,
  ): Promise<boolean[]> {
    const outcomes: boolean[] = [];
    for (const domain of allow) {
      const active = remote.get(domain);
      const entry = tracked.get(domain);
      if (entry && active === true && entry.lastError === null) continue;
      if (entry?.origin === "existing" && active !== true) {
        // O usuário mexeu na entrada durante a exceção; a partir daqui ela passa a ser do painel.
        await this.repository.untrack(domain);
        tracked.delete(domain);
      }
      if (!tracked.has(domain)) {
        await this.repository.track(
          domain,
          active === true ? "existing" : active === false ? "activated" : "created",
        );
      }
      outcomes.push(
        await this.attempt(domain, async () => {
          if (active === undefined) await this.client.addAllowDomain(domain);
          else if (!active) await this.client.setAllowDomainActive(domain, true);
          remote.set(domain, true);
          await this.repository.setError(domain, null);
        }),
      );
    }
    return outcomes;
  }

  private async suspendConflicts(
    tracked: Map<string, ManagedAllowDomain>,
    remote: Map<string, boolean>,
    suspends: (domain: string) => boolean,
  ): Promise<boolean[]> {
    const outcomes: boolean[] = [];
    for (const [domain, active] of remote) {
      if (!suspends(domain)) continue;
      const entry = tracked.get(domain);
      if (!active) {
        if (entry?.origin === "suspended" && entry.lastError) {
          await this.repository.setError(domain, null);
        }
        continue;
      }
      if (!entry) await this.repository.track(domain, "suspended");
      outcomes.push(
        await this.attempt(domain, async () => {
          await this.client.setAllowDomainActive(domain, false);
          await this.repository.setError(domain, null);
        }),
      );
    }
    return outcomes;
  }

  private async attempt(domain: string, work: () => Promise<void>): Promise<boolean> {
    try {
      await work();
      return true;
    } catch (error) {
      await this.recordError(domain, error);
      return false;
    }
  }

  private async recordError(domain: string, error: unknown): Promise<void> {
    await this.repository.setError(domain, error instanceof Error ? error.message : String(error));
  }
}
