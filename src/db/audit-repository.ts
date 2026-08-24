import type { Pool } from "pg";

export interface AuditQuery {
  action?: string;
  from?: Date;
  to?: Date;
  limit: number;
  offset: number;
}

export class AuditRepository {
  constructor(private readonly pool: Pool) {}

  async record(input: {
    userId: string | null;
    action: string;
    entityType: string;
    entityId?: string | null;
    details?: Record<string, unknown>;
  }): Promise<void> {
    await this.pool.query(
      `INSERT INTO parental_control.audit_events
        (user_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        input.userId,
        input.action,
        input.entityType,
        input.entityId ?? null,
        JSON.stringify(input.details ?? {}),
      ],
    );
  }

  async list(query: AuditQuery): Promise<{ items: unknown[]; total: number }> {
    const filters: string[] = [];
    const values: unknown[] = [];
    const add = (expression: string, value: unknown): void => {
      values.push(value);
      filters.push(expression.replace("?", `$${values.length}`));
    };
    if (query.action) add("action = ?", query.action);
    if (query.from) add("created_at >= ?", query.from);
    if (query.to) add("created_at < ?", query.to);
    const where = filters.length ? `WHERE ${filters.join(" AND ")}` : "";
    const count = await this.pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM parental_control.audit_events ${where}`,
      values,
    );
    values.push(Math.min(Math.max(query.limit, 1), 100), Math.max(query.offset, 0));
    const items = await this.pool.query(
      `SELECT id, user_id AS "userId", action, entity_type AS "entityType",
              entity_id AS "entityId", details, created_at AS "createdAt"
       FROM parental_control.audit_events ${where}
       ORDER BY created_at DESC, id DESC
       LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values,
    );
    return { items: items.rows, total: Number(count.rows[0]?.count ?? 0) };
  }
}
