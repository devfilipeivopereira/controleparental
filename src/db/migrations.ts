import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { Pool } from "pg";

export async function runMigrations(
  pool: Pool,
  migrationsDirectory = resolve(process.cwd(), "migrations"),
): Promise<void> {
  const schema = await pool.query(
    "SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname = 'parental_control'",
  );
  if (!schema.rowCount) {
    await pool.query("CREATE SCHEMA parental_control");
  }
  await pool.query(`
    CREATE TABLE IF NOT EXISTS parental_control.schema_migrations (
      filename text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  const filenames = (await readdir(migrationsDirectory))
    .filter((filename) => filename.endsWith(".sql"))
    .sort();

  for (const filename of filenames) {
    const applied = await pool.query<{ filename: string }>(
      "SELECT filename FROM parental_control.schema_migrations WHERE filename = $1",
      [filename],
    );
    if (applied.rowCount) {
      continue;
    }
    const sql = await readFile(resolve(migrationsDirectory, filename), "utf8");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query(
        "INSERT INTO parental_control.schema_migrations (filename) VALUES ($1) ON CONFLICT DO NOTHING",
        [filename],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}
