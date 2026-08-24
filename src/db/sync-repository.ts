import type { Pool } from "pg";

export type SyncHealth = "initializing" | "healthy" | "degraded";

export interface SyncState {
  lastEventId: string | null;
  lastEventAt: Date | null;
  lastSuccessAt: Date | null;
  state: SyncHealth;
  lastError: string | null;
  degradedSince: Date | null;
  updatedAt: Date;
}

export class SyncRepository {
  constructor(private readonly pool: Pool) {}

  async get(): Promise<SyncState> {
    const result = await this.pool.query<{
      last_event_id: string | null;
      last_event_at: Date | null;
      last_success_at: Date | null;
      state: SyncHealth;
      last_error: string | null;
      degraded_since: Date | null;
      updated_at: Date;
    }>("SELECT * FROM parental_control.sync_state WHERE singleton = true");
    const row = result.rows[0];
    if (!row) throw new Error("Estado de sincronização não inicializado");
    return {
      lastEventId: row.last_event_id,
      lastEventAt: row.last_event_at,
      lastSuccessAt: row.last_success_at,
      state: row.state,
      lastError: row.last_error,
      degradedSince: row.degraded_since,
      updatedAt: row.updated_at,
    };
  }

  async markHealthy(input: {
    lastEventId: string | null;
    lastEventAt: Date | null;
  }): Promise<void> {
    await this.pool.query(
      `UPDATE parental_control.sync_state SET
        last_event_id = COALESCE($1, last_event_id),
        last_event_at = COALESCE($2, last_event_at),
        last_success_at = now(),
        state = 'healthy',
        degraded_since = NULL,
        last_error = NULL,
        updated_at = now()
       WHERE singleton = true`,
      [input.lastEventId, input.lastEventAt],
    );
  }

  async markDegraded(error: unknown): Promise<void> {
    await this.pool.query(
      `UPDATE parental_control.sync_state SET
        state = 'degraded',
        degraded_since = COALESCE(degraded_since, now()),
        last_error = $1,
        updated_at = now()
       WHERE singleton = true`,
      [error instanceof Error ? error.message.slice(0, 1000) : String(error).slice(0, 1000)],
    );
  }
}
