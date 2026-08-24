import type { Pool } from "pg";
import { expandActivityWindow } from "../domain/quota.js";

export interface MatchedEventInput {
  fingerprint: string;
  ruleId: string;
  targetId: string;
  eventAt: Date;
  domain: string;
  rootDomain: string | null;
  status: string;
  reasons: Array<{ id: string; name: string }>;
  timezone: string;
  activityWindowMinutes: number;
}

export interface HistoryQuery {
  ruleId?: string;
  domain?: string;
  status?: string;
  from?: Date;
  to?: Date;
  limit: number;
  offset: number;
}

export interface HistoryItem {
  fingerprint: string;
  ruleId: string;
  ruleName: string;
  eventAt: Date;
  domain: string;
  rootDomain: string | null;
  status: string;
  reasons: Array<{ id: string; name: string }>;
}

export class UsageRepository {
  constructor(private readonly pool: Pool) {}

  async recordMatchedEvent(input: MatchedEventInput): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const inserted = await client.query<{ fingerprint: string }>(
        `INSERT INTO parental_control.matched_events
          (fingerprint, rule_id, target_id, event_at, domain, root_domain, status, reasons)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (fingerprint) DO NOTHING
         RETURNING fingerprint`,
        [
          input.fingerprint,
          input.ruleId,
          input.targetId,
          input.eventAt,
          input.domain,
          input.rootDomain,
          input.status,
          JSON.stringify(input.reasons),
        ],
      );
      if (!inserted.rowCount) {
        await client.query("COMMIT");
        return false;
      }

      if (input.status === "default" || input.status === "allowed") {
        for (const minute of expandActivityWindow(
          input.eventAt,
          input.timezone,
          input.activityWindowMinutes,
        )) {
          await client.query(
            `INSERT INTO parental_control.usage_minutes (rule_id, local_date, minute)
             VALUES ($1, $2, $3)
             ON CONFLICT (rule_id, local_date, minute) DO NOTHING`,
            [input.ruleId, minute.localDate, minute.minute],
          );
        }
      }
      await client.query("COMMIT");
      return true;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async countUsageMinutes(ruleId: string, localDate: string): Promise<number> {
    const result = await this.pool.query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM parental_control.usage_minutes
       WHERE rule_id = $1 AND local_date = $2`,
      [ruleId, localDate],
    );
    return Number(result.rows[0]?.count ?? 0);
  }

  async listHistory(query: HistoryQuery): Promise<{ items: HistoryItem[]; total: number }> {
    const filters: string[] = [];
    const values: unknown[] = [];
    const add = (sql: string, value: unknown): void => {
      values.push(value);
      filters.push(sql.replace("?", `$${values.length}`));
    };
    if (query.ruleId) add("event.rule_id = ?", query.ruleId);
    if (query.domain) add("event.domain ILIKE ?", `%${query.domain}%`);
    if (query.status) add("event.status = ?", query.status);
    if (query.from) add("event.event_at >= ?", query.from);
    if (query.to) add("event.event_at < ?", query.to);
    const where = filters.length ? `WHERE ${filters.join(" AND ")}` : "";

    const totalResult = await this.pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM parental_control.matched_events event ${where}`,
      values,
    );
    values.push(Math.min(Math.max(query.limit, 1), 100), Math.max(query.offset, 0));
    const result = await this.pool.query<{
      fingerprint: string;
      rule_id: string;
      rule_name: string;
      event_at: Date;
      domain: string;
      root_domain: string | null;
      status: string;
      reasons: Array<{ id: string; name: string }>;
    }>(
      `SELECT event.fingerprint, event.rule_id, rule.name AS rule_name, event.event_at,
              event.domain, event.root_domain, event.status, event.reasons
       FROM parental_control.matched_events event
       JOIN parental_control.rules rule ON rule.id = event.rule_id
       ${where}
       ORDER BY event.event_at DESC, event.fingerprint
       LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values,
    );
    return {
      items: result.rows.map((row) => ({
        fingerprint: row.fingerprint,
        ruleId: row.rule_id,
        ruleName: row.rule_name,
        eventAt: row.event_at,
        domain: row.domain,
        rootDomain: row.root_domain,
        status: row.status,
        reasons: row.reasons,
      })),
      total: Number(totalResult.rows[0]?.count ?? 0),
    };
  }

  async purge(beforeMatchedEvents: Date, beforeAudit: Date): Promise<void> {
    await this.pool.query("DELETE FROM parental_control.matched_events WHERE event_at < $1", [
      beforeMatchedEvents,
    ]);
    await this.pool.query("DELETE FROM parental_control.usage_minutes WHERE local_date < $1", [
      beforeMatchedEvents.toISOString().slice(0, 10),
    ]);
    await this.pool.query("DELETE FROM parental_control.audit_events WHERE created_at < $1", [
      beforeAudit,
    ]);
  }
}
