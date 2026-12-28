import pg from "pg";

import type { AppConfig } from "../config/config.js";

export function createPool(
  config: AppConfig["database"],
  onIdleClientError: (error: Error) => void = () => undefined,
): pg.Pool {
  const pool = new pg.Pool({
    host: config.host,
    port: config.port,
    database: config.name,
    user: config.user,
    password: config.password,
    ssl: config.ssl ? { rejectUnauthorized: false } : false,
    max: Math.min(config.maxConnections, 5),
    // Conexões ficam aquecidas entre os ciclos de 10 s e 60 s dos workers.
    idleTimeoutMillis: 120_000,
    connectionTimeoutMillis: 10_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 30_000,
    statement_timeout: 30_000,
    application_name: "nextdns-parental-control",
  });
  // Sem este listener, uma conexão ociosa encerrada pelo PostgreSQL (reinício do Supabase,
  // queda de rede) emite "error" sem tratamento e derruba o processo inteiro.
  pool.on("error", onIdleClientError);
  return pool;
}
