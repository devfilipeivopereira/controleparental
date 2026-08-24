import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { loadConfig } from "../../src/config/config.js";

describe("application config", () => {
  test("loads sensitive values from secret files", async () => {
    const directory = await mkdtemp(join(tmpdir(), "parental-config-"));
    const dbSecret = join(directory, "db");
    const nextDnsSecret = join(directory, "nextdns");
    const supabaseSecret = join(directory, "supabase");
    await Promise.all([
      writeFile(dbSecret, "db-password\n"),
      writeFile(nextDnsSecret, "nextdns-key\n"),
      writeFile(supabaseSecret, "anon-key\n"),
    ]);

    const config = await loadConfig({
      NODE_ENV: "test",
      DATABASE_PASSWORD_FILE: dbSecret,
      NEXTDNS_API_KEY_FILE: nextDnsSecret,
      SUPABASE_ANON_KEY_FILE: supabaseSecret,
      NEXTDNS_PROFILE_ID: "abc123",
      ADMIN_USER_ID: "11111111-1111-4111-8111-111111111111",
    });

    expect(config.database.password).toBe("db-password");
    expect(config.nextdns.apiKey).toBe("nextdns-key");
    expect(config.supabase.anonKey).toBe("anon-key");
    expect(config.timezone).toBe("America/Sao_Paulo");
  });

  test("rejects missing production secrets", async () => {
    await expect(loadConfig({ NODE_ENV: "production" })).rejects.toThrow(
      "NEXTDNS_PROFILE_ID",
    );
  });
});
