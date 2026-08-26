import type { Pool } from "pg";

import { normalizeDomain } from "../domain/domain-matcher.js";
import type { ServiceBlockingDomain } from "../domain/service-domain-policy.js";

export interface ManagedServiceDomainEntry {
  domain: string;
  targetIds: string[];
  createdByPanel: boolean;
  lastAppliedActive: boolean | null;
  lastAppliedAt: Date | null;
  lastError: string | null;
}

export type ServiceDomainCoverageState = "complete" | "pending" | "error";

export class ServiceDomainRepository {
  constructor(private readonly pool: Pool) {}

  async replaceClaims(
    targetId: string,
    serviceId: string,
    domains: ServiceBlockingDomain[],
  ): Promise<void> {
    const desired = new Map<string, ServiceBlockingDomain["source"]>();
    for (const entry of domains) {
      const domain = normalizeDomain(entry.domain);
      const current = desired.get(domain);
      desired.set(domain, current === "official" ? current : entry.source);
    }

    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const current = await client.query<{ domain: string; source: ServiceBlockingDomain["source"] }>(
        `SELECT domain, source
         FROM parental_control.service_domain_claims
         WHERE target_id = $1`,
        [targetId],
      );
      const currentByDomain = new Map(current.rows.map((row) => [row.domain, row.source]));

      for (const domain of currentByDomain.keys()) {
        if (!desired.has(domain)) {
          await client.query(
            `DELETE FROM parental_control.service_domain_claims
             WHERE target_id = $1 AND domain = $2`,
            [targetId, domain],
          );
        }
      }

      for (const [domain, source] of desired) {
        if (!currentByDomain.has(domain)) {
          await client.query(
            `INSERT INTO parental_control.managed_service_domains (domain)
             VALUES ($1)
             ON CONFLICT (domain) DO NOTHING`,
            [domain],
          );
          await client.query(
            `INSERT INTO parental_control.service_domain_claims
              (target_id, service_id, domain, source)
             VALUES ($1, $2, $3, $4)`,
            [targetId, serviceId, domain, source],
          );
        } else if (currentByDomain.get(domain) !== source) {
          await client.query(
            `UPDATE parental_control.service_domain_claims
             SET service_id = $2, source = $4
             WHERE target_id = $1 AND domain = $3`,
            [targetId, serviceId, domain, source],
          );
        }
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async listEntries(): Promise<ManagedServiceDomainEntry[]> {
    const [entries, claims] = await Promise.all([
      this.pool.query<{
        domain: string;
        created_by_panel: boolean;
        last_applied_active: boolean | null;
        last_applied_at: Date | null;
        last_error: string | null;
      }>(
        `SELECT domain, created_by_panel, last_applied_active, last_applied_at, last_error
         FROM parental_control.managed_service_domains
         ORDER BY domain`,
      ),
      this.pool.query<{ domain: string; target_id: string }>(
        `SELECT domain, target_id
         FROM parental_control.service_domain_claims
         ORDER BY domain, target_id`,
      ),
    ]);
    const targetIdsByDomain = new Map<string, string[]>();
    for (const claim of claims.rows) {
      const targetIds = targetIdsByDomain.get(claim.domain) ?? [];
      targetIds.push(claim.target_id);
      targetIdsByDomain.set(claim.domain, targetIds);
    }
    return entries.rows.map((entry) => ({
      domain: entry.domain,
      targetIds: targetIdsByDomain.get(entry.domain) ?? [],
      createdByPanel: entry.created_by_panel,
      lastAppliedActive: entry.last_applied_active,
      lastAppliedAt: entry.last_applied_at,
      lastError: entry.last_error,
    }));
  }

  async markApplied(
    domain: string,
    active: boolean,
    createdByPanel: boolean,
    error: string | null = null,
    clearOwnership = false,
  ): Promise<void> {
    await this.pool.query(
      `UPDATE parental_control.managed_service_domains SET
         last_applied_active = $2,
         created_by_panel = CASE WHEN $5 THEN false ELSE created_by_panel OR $3 END,
         last_applied_at = now(),
         last_error = $4
       WHERE domain = $1`,
      [normalizeDomain(domain), active, createdByPanel, error, clearOwnership],
    );
  }

  async removeLocalEntry(domain: string): Promise<boolean> {
    const normalized = normalizeDomain(domain);
    const claimed = await this.pool.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM parental_control.service_domain_claims WHERE domain = $1
       ) AS exists`,
      [normalized],
    );
    if (claimed.rows[0]?.exists) return false;
    const removed = await this.pool.query<{ domain: string }>(
      `DELETE FROM parental_control.managed_service_domains
       WHERE domain = $1
       RETURNING domain`,
      [normalized],
    );
    return removed.rowCount === 1;
  }

  async hasClaims(domain: string): Promise<boolean> {
    const result = await this.pool.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM parental_control.service_domain_claims WHERE domain = $1
       ) AS exists`,
      [normalizeDomain(domain)],
    );
    return result.rows[0]?.exists === true;
  }

  async adoptOwnership(domain: string): Promise<void> {
    await this.pool.query(
      `UPDATE parental_control.managed_service_domains
       SET created_by_panel = true
       WHERE domain = $1
         AND EXISTS (
           SELECT 1 FROM parental_control.service_domain_claims WHERE domain = $1
         )`,
      [normalizeDomain(domain)],
    );
  }

  async getCoverageState(
    targetId: string,
    desiredActive: boolean,
  ): Promise<ServiceDomainCoverageState> {
    const result = await this.pool.query<{
      last_applied_active: boolean | null;
      last_error: string | null;
    }>(
      `SELECT domains.last_applied_active, domains.last_error
       FROM parental_control.service_domain_claims claims
       JOIN parental_control.managed_service_domains domains ON domains.domain = claims.domain
       WHERE claims.target_id = $1`,
      [targetId],
    );
    if (result.rows.some((row) => row.last_error)) return "error";
    if (
      result.rows.length > 0 &&
      result.rows.every((row) => row.last_applied_active === desiredActive)
    ) {
      return "complete";
    }
    return "pending";
  }
}
