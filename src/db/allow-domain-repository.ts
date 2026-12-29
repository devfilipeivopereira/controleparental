import type { Pool } from "pg";

/**
 * - `created`: entrada criada pelo painel; é removida ao final da exceção.
 * - `activated`: entrada que existia desativada; volta a ficar desativada.
 * - `existing`: entrada do usuário que já estava ativa; nunca é alterada.
 * - `suspended`: entrada ativa do usuário desligada durante um bloqueio total; volta a ficar ativa.
 */
export type AllowDomainOrigin = "created" | "activated" | "existing" | "suspended";

export interface ManagedAllowDomain {
  domain: string;
  origin: AllowDomainOrigin;
  lastError: string | null;
}

export class AllowDomainRepository {
  constructor(private readonly pool: Pool) {}

  async list(): Promise<ManagedAllowDomain[]> {
    const result = await this.pool.query<{
      domain: string;
      origin: AllowDomainOrigin;
      last_error: string | null;
    }>(
      `SELECT domain, origin, last_error
       FROM parental_control.managed_allow_domains
       ORDER BY domain`,
    );
    return result.rows.map((row) => ({
      domain: row.domain,
      origin: row.origin,
      lastError: row.last_error,
    }));
  }

  /** Registra a propriedade antes da escrita remota, para nunca perder o que precisa ser desfeito. */
  async track(domain: string, origin: AllowDomainOrigin): Promise<void> {
    await this.pool.query(
      `INSERT INTO parental_control.managed_allow_domains (domain, origin, last_error)
       VALUES ($1, $2, $3)
       ON CONFLICT (domain) DO NOTHING`,
      [domain, origin, origin === "existing" ? null : "Aplicação pendente"],
    );
  }

  async setError(domain: string, error: string | null): Promise<void> {
    await this.pool.query(
      "UPDATE parental_control.managed_allow_domains SET last_error = $2 WHERE domain = $1",
      [domain, error?.slice(0, 1_000) ?? null],
    );
  }

  async untrack(domain: string): Promise<void> {
    await this.pool.query("DELETE FROM parental_control.managed_allow_domains WHERE domain = $1", [
      domain,
    ]);
  }
}
