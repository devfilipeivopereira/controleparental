import { readFile } from "node:fs/promises";
import { z } from "zod";

export interface AppConfig {
  nodeEnv: string;
  port: number;
  publicBaseUrl: string;
  timezone: string;
  database: {
    host: string;
    port: number;
    name: string;
    user: string;
    password: string;
    ssl: boolean;
    maxConnections: number;
  };
  nextdns: {
    profileId: string;
    apiKey: string;
  };
  supabase: {
    url: string;
    anonKey: string;
    adminUserId: string;
  };
  catalogRefreshHours: number;
  logFailureGraceMinutes: number;
}

const requiredText = (name: string, value: string | undefined): string => {
  const normalized = value?.trim();
  if (!normalized) {
    throw new Error(`${name} é obrigatório`);
  }
  return normalized;
};

async function loadSecret(
  name: string,
  directValue: string | undefined,
  filePath: string | undefined,
): Promise<string> {
  if (directValue?.trim()) {
    return directValue.trim();
  }
  if (filePath?.trim()) {
    return requiredText(name, await readFile(filePath.trim(), "utf8"));
  }
  throw new Error(`${name} ou ${name}_FILE é obrigatório`);
}

function integer(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isInteger(parsed) ? parsed : fallback;
}

export async function loadConfig(env: NodeJS.ProcessEnv = process.env): Promise<AppConfig> {
  const profileId = requiredText("NEXTDNS_PROFILE_ID", env.NEXTDNS_PROFILE_ID);
  const adminUserId = z
    .string()
    .uuid("ADMIN_USER_ID deve ser um UUID")
    .parse(requiredText("ADMIN_USER_ID", env.ADMIN_USER_ID));
  const [databasePassword, nextdnsApiKey, supabaseAnonKey] = await Promise.all([
    loadSecret("DATABASE_PASSWORD", env.DATABASE_PASSWORD, env.DATABASE_PASSWORD_FILE),
    loadSecret("NEXTDNS_API_KEY", env.NEXTDNS_API_KEY, env.NEXTDNS_API_KEY_FILE),
    loadSecret("SUPABASE_ANON_KEY", env.SUPABASE_ANON_KEY, env.SUPABASE_ANON_KEY_FILE),
  ]);

  return {
    nodeEnv: env.NODE_ENV ?? "development",
    port: integer(env.PORT, 3000),
    publicBaseUrl: env.PUBLIC_BASE_URL ?? "http://localhost:3000",
    timezone: env.TIMEZONE ?? "America/Sao_Paulo",
    database: {
      host: env.DATABASE_HOST ?? "127.0.0.1",
      port: integer(env.DATABASE_PORT, 5432),
      name: env.DATABASE_NAME ?? "postgres",
      user: env.DATABASE_USER ?? "parental_control_app",
      password: databasePassword,
      ssl: ["1", "true", "yes"].includes((env.DATABASE_SSL ?? "false").toLowerCase()),
      maxConnections: Math.min(integer(env.DATABASE_MAX_CONNECTIONS, 5), 5),
    },
    nextdns: { profileId, apiKey: nextdnsApiKey },
    supabase: {
      url: env.SUPABASE_URL ?? "http://supabase_supabase_kong:8000",
      anonKey: supabaseAnonKey,
      adminUserId,
    },
    catalogRefreshHours: integer(env.CATALOG_REFRESH_HOURS, 168),
    logFailureGraceMinutes: integer(env.LOG_FAILURE_GRACE_MINUTES, 30),
  };
}
