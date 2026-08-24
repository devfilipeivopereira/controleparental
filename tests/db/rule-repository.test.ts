import { newDb } from "pg-mem";
import type { Pool } from "pg";
import { beforeEach, describe, expect, test } from "vitest";
import { runMigrations } from "../../src/db/migrations.js";
import { RuleRepository } from "../../src/db/rule-repository.js";

let pool: Pool;
let repository: RuleRepository;

const ruleInput = {
  name: "YouTube",
  enabled: true,
  scheduleEnabled: true,
  quotaEnabled: true,
  targets: [{ kind: "service" as const, id: "youtube" }],
  days: Array.from({ length: 7 }, (_, index) => ({
    weekday: index + 1,
    quotaMinutes: index < 5 ? 60 : 120,
    windows: index === 0 ? [{ start: "18:00", end: "20:00" }] : [],
  })),
};

beforeEach(async () => {
  const database = newDb();
  const adapter = database.adapters.createPg();
  pool = new adapter.Pool() as Pool;
  await runMigrations(pool);
  repository = new RuleRepository(pool);
});

describe("RuleRepository", () => {
  test("persists and reconstructs a complete weekly rule", async () => {
    const created = await repository.create(ruleInput, "11111111-1111-4111-8111-111111111111");
    const loaded = await repository.getById(created.id);

    expect(loaded?.name).toBe("YouTube");
    expect(loaded?.targets).toEqual([
      expect.objectContaining({ kind: "service", id: "youtube" }),
    ]);
    expect(loaded?.days).toHaveLength(7);
    expect(loaded?.days[0]?.windows).toEqual([{ start: "18:00", end: "20:00" }]);
  });

  test("prevents the same managed target from belonging to another rule", async () => {
    await repository.create(ruleInput, "11111111-1111-4111-8111-111111111111");

    await expect(
      repository.create(
        { ...ruleInput, name: "Outro YouTube" },
        "11111111-1111-4111-8111-111111111111",
      ),
    ).rejects.toThrow("já pertence");
  });

  test("replaces an existing temporary override atomically", async () => {
    const created = await repository.create(ruleInput, "11111111-1111-4111-8111-111111111111");
    await repository.setOverride(created.id, {
      mode: "allow",
      expiresAt: new Date("2026-08-24T20:00:00Z"),
      createdBy: "11111111-1111-4111-8111-111111111111",
    });
    await repository.setOverride(created.id, {
      mode: "block",
      expiresAt: new Date("2026-08-24T21:00:00Z"),
      createdBy: "11111111-1111-4111-8111-111111111111",
    });

    expect((await repository.getById(created.id))?.override).toEqual(
      expect.objectContaining({ mode: "block", expiresAt: new Date("2026-08-24T21:00:00Z") }),
    );
    const audit = await pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM parental_control.audit_events WHERE action = 'override.set'",
    );
    expect(Number(audit.rows[0]?.count)).toBe(2);
  });

  test("updates a rule and replaces its policies and targets transactionally", async () => {
    const created = await repository.create(ruleInput, "11111111-1111-4111-8111-111111111111");
    const updated = await repository.update(
      created.id,
      {
        ...ruleInput,
        name: "Vídeos",
        quotaEnabled: false,
        targets: [{ kind: "domain" as const, id: "videos.example.com" }],
        days: ruleInput.days.map((day) => ({ ...day, quotaMinutes: null })),
      },
      "11111111-1111-4111-8111-111111111111",
    );

    expect(updated).toEqual(
      expect.objectContaining({
        name: "Vídeos",
        quotaEnabled: false,
        targets: [expect.objectContaining({ kind: "domain", id: "videos.example.com" })],
      }),
    );
  });

  test("preserves synchronization metadata for targets kept during an update", async () => {
    const created = await repository.create(ruleInput, "11111111-1111-4111-8111-111111111111");
    await repository.markTargetApplied(created.targets[0]!.recordId, true, true);

    const updated = await repository.update(
      created.id,
      { ...ruleInput, name: "YouTube atualizado" },
      "11111111-1111-4111-8111-111111111111",
    );

    expect(updated.targets[0]).toEqual(
      expect.objectContaining({
        recordId: created.targets[0]!.recordId,
        createdByPanel: true,
        lastAppliedActive: true,
      }),
    );
  });

  test("returns released targets while deleting a rule", async () => {
    const created = await repository.create(ruleInput, "11111111-1111-4111-8111-111111111111");
    await repository.markTargetApplied(created.targets[0]!.recordId, true, true);

    const released = await repository.remove(
      created.id,
      "11111111-1111-4111-8111-111111111111",
    );

    expect(released).toEqual([
      expect.objectContaining({ id: "youtube", lastAppliedActive: true, createdByPanel: true }),
    ]);
    expect(await repository.getById(created.id)).toBeNull();
  });
});
