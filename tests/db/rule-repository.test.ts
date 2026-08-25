import { newDb } from "pg-mem";
import type { Pool } from "pg";
import { beforeEach, describe, expect, test } from "vitest";
import { runMigrations } from "../../src/db/migrations.js";
import { RuleRepository } from "../../src/db/rule-repository.js";

let pool: Pool;
let repository: RuleRepository;
const adminId = "11111111-1111-4111-8111-111111111111";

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
  async function createMany(inputs: unknown[]) {
    const method = (repository as unknown as { createMany?: Function }).createMany;
    expect(method).toBeTypeOf("function");
    return method!.call(repository, inputs, adminId) as ReturnType<RuleRepository["list"]>;
  }

  async function listPending(now = new Date("2030-08-25T12:00:00Z")) {
    const method = (
      repository as unknown as {
        listPendingTargetReleases?: Function;
      }
    ).listPendingTargetReleases;
    expect(method).toBeTypeOf("function");
    return method!.call(repository, now) as Promise<
      Array<{ id: string; kind: string; externalId: string; attempts: number }>
    >;
  }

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

  test("creates one independent rule per service in one transaction", async () => {
    const created = await createMany([
      ruleInput,
      {
        ...ruleInput,
        name: "Netflix",
        targets: [{ kind: "service" as const, id: "netflix" }],
      },
    ]);

    expect(created.map((rule) => rule.name)).toEqual(["YouTube", "Netflix"]);
    expect(created.every((rule) => rule.targets.length === 1)).toBe(true);
  });

  test("rolls back the complete batch on a target conflict", async () => {
    await repository.create(ruleInput, adminId);

    await expect(
      createMany([
        {
          ...ruleInput,
          name: "Netflix",
          targets: [{ kind: "service" as const, id: "netflix" }],
        },
        { ...ruleInput, name: "Outro YouTube" },
      ]),
    ).rejects.toThrow("já pertence");
    expect((await repository.list()).map((rule) => rule.name)).toEqual(["YouTube"]);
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

  test("clears an override and queues a removed target during update", async () => {
    const created = await repository.create(ruleInput, adminId);
    await repository.setOverride(created.id, {
      mode: "allow",
      expiresAt: new Date("2026-08-25T20:00:00Z"),
      createdBy: adminId,
    });

    const updated = await repository.update(
      created.id,
      {
        ...ruleInput,
        name: "Netflix",
        targets: [{ kind: "service" as const, id: "netflix" }],
      },
      adminId,
    );

    expect(updated.override).toBeNull();
    expect(await listPending()).toEqual([
      expect.objectContaining({ kind: "service", externalId: "youtube", attempts: 0 }),
    ]);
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

  test("keeps a target release durable after deleting its rule", async () => {
    const created = await repository.create(ruleInput, adminId);
    await repository.remove(created.id, adminId);

    expect(await repository.getById(created.id)).toBeNull();
    expect(await listPending()).toEqual([
      expect.objectContaining({ kind: "service", externalId: "youtube" }),
    ]);
  });
});
