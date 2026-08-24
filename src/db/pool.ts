import pg from "pg";

import type { AppConfig } from "../config/config.js";

export function createPool(config: AppConfig["database"]): pg.Pool {
  return new pg.Pool({
    host: config.host,
    port: config.port,
    database: config.name,
    user: config.user,
    password: config.password,
    ssl: config.ssl ? { rejectUnauthorized: false } : false,
    max: Math.min(config.maxConnections, 5),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    application_name: "nextdns-parental-control",
  });
}
