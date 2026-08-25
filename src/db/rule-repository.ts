import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { parseClock } from "../domain/schedule.js";
import { parseRuleInput, type RuleInput } from "../domain/rule-schema.js";

export interface RuleTargetRecord {
  recordId: string;
  kind: "service" | "category" | "domain";
  id: string;
  displayName: string;
  createdByPanel: boolean;
  lastAppliedActive: boolean | null;
  lastAppliedAt: Date | null;
  lastError: string | null;
}

export interface RuleRecord extends Omit<RuleInput, "targets"> {
  id: string;
  activityWindowMinutes: number;
  targets: RuleTargetRecord[];
  override: { mode: "allow" | "block"; expiresAt: Date; createdBy: string } | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OverrideInput {
  mode: "allow" | "block";
  expiresAt: Date;
  createdBy: string;
}

export interface PendingTargetReleaseRecord {
  id: string;
  kind: RuleTargetRecord["kind"];
  externalId: string;
  createdByPanel: boolean;
  attempts: number;
  nextAttemptAt: Date;
  lastError: string | null;
  requestedAt: Date;
}

function minuteToClock(value: number): string {
  return `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
}

export class RuleRepository {
  constructor(private readonly pool: Pool) {}

  async create(input: unknown, userId: string): Promise<RuleRecord> {
    return (await this.createMany([input], userId))[0]!;
  }

  async createMany(inputs: unknown[], userId: string): Promise<RuleRecord[]> {
    const rules = inputs.map((input) => parseRuleInput(input));
    const requestedKeys = rules.flatMap((rule) =>
      rule.targets.map((target) => `${target.kind}:${target.id}`),
    );
    if (new Set(requestedKeys).size !== requestedKeys.length) {
      throw new Error("Um dos alvos já pertence a outra regra");
    }
    const existingTargets = await this.pool.query<{
      kind: RuleTargetRecord["kind"];
      external_id: string;
    }>("SELECT kind, external_id FROM parental_control.targets");
    if (
      existingTargets.rows.some((target) =>
        requestedKeys.includes(`${target.kind}:${target.external_id}`),
      )
    ) {
      throw new Error("Um dos alvos já pertence a outra regra");
    }
    const ids = rules.map(() => randomUUID());
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      for (const [index, rule] of rules.entries()) {
        await this.insertRule(client, ids[index]!, rule, userId);
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw this.mapConflict(error);
    } finally {
      client.release();
    }
    return Promise.all(ids.map(async (id) => (await this.getById(id))!));
  }

  async getById(id: string): Promise<RuleRecord | null> {
    const rules = await this.pool.query<{
      id: string;
      name: string;
      enabled: boolean;
      schedule_enabled: boolean;
      quota_enabled: boolean;
      activity_window_minutes: number;
      created_at: Date;
      updated_at: Date;
    }>("SELECT * FROM parental_control.rules WHERE id = $1", [id]);
    const row = rules.rows[0];
    if (!row) return null;

    const [targets, days, windows, overrides] = await Promise.all([
      this.pool.query<{
        id: string;
        kind: RuleTargetRecord["kind"];
        external_id: string;
        display_name: string;
        created_by_panel: boolean;
        last_applied_active: boolean | null;
        last_applied_at: Date | null;
        last_error: string | null;
      }>("SELECT * FROM parental_control.targets WHERE rule_id = $1 ORDER BY display_name", [id]),
      this.pool.query<{ weekday: number; quota_minutes: number | null }>(
        "SELECT weekday, quota_minutes FROM parental_control.day_policies WHERE rule_id = $1 ORDER BY weekday",
        [id],
      ),
      this.pool.query<{ weekday: number; start_minute: number; end_minute: number }>(
        "SELECT weekday, start_minute, end_minute FROM parental_control.schedule_windows WHERE rule_id = $1 ORDER BY weekday, start_minute",
        [id],
      ),
      this.pool.query<{ mode: "allow" | "block"; expires_at: Date; created_by: string }>(
        "SELECT mode, expires_at, created_by FROM parental_control.overrides WHERE rule_id = $1",
        [id],
      ),
    ]);

    return {
      id: row.id,
      name: row.name,
      enabled: row.enabled,
      scheduleEnabled: row.schedule_enabled,
      quotaEnabled: row.quota_enabled,
      activityWindowMinutes: row.activity_window_minutes,
      targets: targets.rows.map((target) => ({
        recordId: target.id,
        kind: target.kind,
        id: target.external_id,
        displayName: target.display_name,
        createdByPanel: target.created_by_panel,
        lastAppliedActive: target.last_applied_active,
        lastAppliedAt: target.last_applied_at,
        lastError: target.last_error,
      })),
      days: days.rows.map((day) => ({
        weekday: day.weekday,
        quotaMinutes: day.quota_minutes,
        windows: windows.rows
          .filter((window) => window.weekday === day.weekday)
          .map((window) => ({
            start: minuteToClock(window.start_minute),
            end: minuteToClock(window.end_minute),
          })),
      })),
      override: overrides.rows[0]
        ? {
            mode: overrides.rows[0].mode,
            expiresAt: overrides.rows[0].expires_at,
            createdBy: overrides.rows[0].created_by,
          }
        : null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  async list(): Promise<RuleRecord[]> {
    const ids = await this.pool.query<{ id: string }>(
      "SELECT id FROM parental_control.rules ORDER BY name",
    );
    return (await Promise.all(ids.rows.map((row) => this.getById(row.id)))).filter(
      (rule): rule is RuleRecord => rule !== null,
    );
  }

  async update(id: string, input: unknown, userId: string): Promise<RuleRecord> {
    const rule = parseRuleInput(input);
    const existing = await this.getById(id);
    if (!existing) throw new Error("Regra não encontrada");
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `UPDATE parental_control.rules SET
          name = $2, enabled = $3, schedule_enabled = $4, quota_enabled = $5, updated_at = now()
         WHERE id = $1`,
        [id, rule.name, rule.enabled, rule.scheduleEnabled, rule.quotaEnabled],
      );
      await client.query("DELETE FROM parental_control.day_policies WHERE rule_id = $1", [id]);
      await client.query("DELETE FROM parental_control.schedule_windows WHERE rule_id = $1", [id]);
      const requestedKeys = new Set(rule.targets.map((target) => `${target.kind}:${target.id}`));
      for (const target of existing.targets) {
        if (!requestedKeys.has(`${target.kind}:${target.id}`)) {
          await this.enqueueTargetRelease(client, target);
          await client.query("DELETE FROM parental_control.targets WHERE id = $1", [target.recordId]);
        }
      }
      const existingKeys = new Set(
        existing.targets.map((target) => `${target.kind}:${target.id}`),
      );
      await this.insertTargets(
        client,
        id,
        rule.targets.filter((target) => !existingKeys.has(`${target.kind}:${target.id}`)),
      );
      await this.insertPolicies(client, id, rule);
      if (existing.override) {
        await client.query("DELETE FROM parental_control.overrides WHERE rule_id = $1", [id]);
        await this.audit(client, userId, "override.cleared", "rule", id, {
          reason: "rule.updated",
        });
      }
      await this.audit(client, userId, "rule.updated", "rule", id, {
        before: this.auditSnapshot(existing),
        after: this.auditSnapshot(rule),
        overrideCleared: Boolean(existing.override),
      });
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw this.mapConflict(error);
    } finally {
      client.release();
    }
    return (await this.getById(id))!;
  }

  async remove(id: string, userId: string): Promise<RuleTargetRecord[]> {
    const existing = await this.getById(id);
    if (!existing) throw new Error("Regra não encontrada");
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await this.audit(client, userId, "rule.deleted", "rule", id, { name: existing.name });
      for (const target of existing.targets) {
        await this.enqueueTargetRelease(client, target);
      }
      await client.query("DELETE FROM parental_control.rules WHERE id = $1", [id]);
      await client.query("COMMIT");
      return existing.targets;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async listPendingTargetReleases(
    now = new Date(),
    limit = 50,
  ): Promise<PendingTargetReleaseRecord[]> {
    const result = await this.pool.query<{
      id: string;
      kind: RuleTargetRecord["kind"];
      external_id: string;
      created_by_panel: boolean;
      attempts: number;
      next_attempt_at: Date;
      last_error: string | null;
      requested_at: Date;
    }>(
      `SELECT id, kind, external_id, created_by_panel, attempts,
              next_attempt_at, last_error, requested_at
       FROM parental_control.pending_target_releases
       WHERE next_attempt_at <= $1
       ORDER BY next_attempt_at, requested_at
       LIMIT $2`,
      [now, Math.min(Math.max(limit, 1), 100)],
    );
    return result.rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      externalId: row.external_id,
      createdByPanel: row.created_by_panel,
      attempts: row.attempts,
      nextAttemptAt: row.next_attempt_at,
      lastError: row.last_error,
      requestedAt: row.requested_at,
    }));
  }

  async completeTargetRelease(id: string): Promise<void> {
    await this.pool.query("DELETE FROM parental_control.pending_target_releases WHERE id = $1", [id]);
  }

  async failTargetRelease(id: string, error: unknown, nextAttemptAt: Date): Promise<void> {
    await this.pool.query(
      `UPDATE parental_control.pending_target_releases SET
         attempts = attempts + 1,
         next_attempt_at = $2,
         last_error = $3
       WHERE id = $1`,
      [
        id,
        nextAttemptAt,
        error instanceof Error ? error.message.slice(0, 1000) : String(error).slice(0, 1000),
      ],
    );
  }

  async markTargetApplied(
    targetId: string,
    active: boolean,
    createdByPanel: boolean,
    error: string | null = null,
    clearOwnership = false,
  ): Promise<void> {
    await this.pool.query(
      `UPDATE parental_control.targets SET
         last_applied_active = $2,
         created_by_panel = CASE WHEN $5 THEN false ELSE created_by_panel OR $3 END,
         last_applied_at = now(),
         last_error = $4
       WHERE id = $1`,
      [targetId, active, createdByPanel, error, clearOwnership],
    );
  }

  async setOverride(ruleId: string, input: OverrideInput): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO parental_control.overrides (rule_id, mode, expires_at, created_by)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (rule_id) DO UPDATE SET
           mode = EXCLUDED.mode,
           expires_at = EXCLUDED.expires_at,
           created_by = EXCLUDED.created_by,
           created_at = now()`,
        [ruleId, input.mode, input.expiresAt, input.createdBy],
      );
      await this.audit(client, input.createdBy, "override.set", "rule", ruleId, {
        mode: input.mode,
        expiresAt: input.expiresAt.toISOString(),
      });
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async clearOverride(ruleId: string, userId: string | null = null): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("DELETE FROM parental_control.overrides WHERE rule_id = $1", [ruleId]);
      await this.audit(client, userId, "override.cleared", "rule", ruleId, {});
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async insertRule(
    client: PoolClient,
    id: string,
    rule: RuleInput,
    userId: string,
  ): Promise<void> {
    await client.query(
      `INSERT INTO parental_control.rules
        (id, name, enabled, schedule_enabled, quota_enabled)
       VALUES ($1, $2, $3, $4, $5)`,
      [id, rule.name, rule.enabled, rule.scheduleEnabled, rule.quotaEnabled],
    );
    await this.insertChildren(client, id, rule);
    await this.audit(client, userId, "rule.created", "rule", id, {
      after: this.auditSnapshot(rule),
    });
  }

  private async insertChildren(client: PoolClient, ruleId: string, rule: RuleInput): Promise<void> {
    await this.insertTargets(client, ruleId, rule.targets);
    await this.insertPolicies(client, ruleId, rule);
  }

  private async insertTargets(
    client: PoolClient,
    ruleId: string,
    targets: RuleInput["targets"],
  ): Promise<void> {
    for (const target of targets) {
      await client.query(
        `DELETE FROM parental_control.pending_target_releases
         WHERE kind = $1 AND external_id = $2`,
        [target.kind, target.id],
      );
      await client.query(
        `INSERT INTO parental_control.targets
          (id, rule_id, kind, external_id, display_name)
         VALUES ($1, $2, $3, $4, $5)`,
        [randomUUID(), ruleId, target.kind, target.id, target.id],
      );
    }
  }

  private async enqueueTargetRelease(
    client: PoolClient,
    target: RuleTargetRecord,
  ): Promise<void> {
    await client.query(
      `INSERT INTO parental_control.pending_target_releases
        (id, kind, external_id, created_by_panel)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (kind, external_id) DO UPDATE SET
         created_by_panel = parental_control.pending_target_releases.created_by_panel
           OR EXCLUDED.created_by_panel,
         attempts = 0,
         next_attempt_at = now(),
         last_error = NULL,
         requested_at = now()`,
      [randomUUID(), target.kind, target.id, target.createdByPanel],
    );
  }

  private auditSnapshot(rule: {
    name: string;
    enabled: boolean;
    scheduleEnabled: boolean;
    quotaEnabled: boolean;
    targets: Array<{ kind: RuleTargetRecord["kind"]; id: string }>;
    days: RuleInput["days"];
  }): Record<string, unknown> {
    return {
      name: rule.name,
      enabled: rule.enabled,
      scheduleEnabled: rule.scheduleEnabled,
      quotaEnabled: rule.quotaEnabled,
      targets: rule.targets.map(({ kind, id }) => ({ kind, id })),
      days: rule.days,
    };
  }

  private mapConflict(error: unknown): unknown {
    if (
      (error as { code?: string }).code === "23505" ||
      String(error).includes("duplicate key") ||
      String(error).includes("unique constraint")
    ) {
      return new Error("Um dos alvos já pertence a outra regra");
    }
    return error;
  }

  private async insertPolicies(client: PoolClient, ruleId: string, rule: RuleInput): Promise<void> {
    for (const day of rule.days) {
      await client.query(
        `INSERT INTO parental_control.day_policies (rule_id, weekday, quota_minutes)
         VALUES ($1, $2, $3)`,
        [ruleId, day.weekday, day.quotaMinutes],
      );
      for (const window of day.windows) {
        await client.query(
          `INSERT INTO parental_control.schedule_windows
            (id, rule_id, weekday, start_minute, end_minute)
           VALUES ($1, $2, $3, $4, $5)`,
          [randomUUID(), ruleId, day.weekday, parseClock(window.start), parseClock(window.end)],
        );
      }
    }
  }

  private async audit(
    client: PoolClient,
    userId: string | null,
    action: string,
    entityType: string,
    entityId: string | null,
    details: Record<string, unknown>,
  ): Promise<void> {
    await client.query(
      `INSERT INTO parental_control.audit_events
        (user_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, $3, $4, $5)`,
      [userId, action, entityType, entityId, JSON.stringify(details)],
    );
  }
}
