import path from "node:path";

import { loadConfig } from "../src/config/config.js";
import { runMigrations } from "../src/db/migrations.js";
import { createPool } from "../src/db/pool.js";

const config = await loadConfig();
const pool = createPool(config.database);
try {
  await runMigrations(pool, path.join(process.cwd(), "migrations"));
  process.stdout.write("Migrações aplicadas.\n");
} finally {
  await pool.end();
}
