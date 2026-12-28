type Level = "debug" | "info" | "warn" | "error";

const LEVELS: Record<Level | "silent", number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100,
};

function configuredLevel(): number {
  const requested = process.env.LOG_LEVEL?.trim().toLowerCase();
  if (requested && requested in LEVELS) return LEVELS[requested as Level | "silent"];
  // Os testes automatizados exercitam falhas de propósito; o ruído fica desligado por padrão.
  return process.env.VITEST ? LEVELS.silent : LEVELS.info;
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === "string" ? error : "erro desconhecido";
}

function normalize(value: unknown): unknown {
  if (value instanceof Error) return errorMessage(value).slice(0, 500);
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return value.slice(0, 500);
  return value;
}

function write(level: Level, message: string, fields: Record<string, unknown> = {}): void {
  if (LEVELS[level] < configuredLevel()) return;
  const entry: Record<string, unknown> = { time: new Date().toISOString(), level, message };
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) entry[key] = normalize(value);
  }
  const line = `${JSON.stringify(entry)}\n`;
  if (level === "error" || level === "warn") process.stderr.write(line);
  else process.stdout.write(line);
}

const throttleState = new Map<string, { lastAt: number; suppressed: number }>();

/**
 * Registro estruturado em JSON, uma linha por evento. Nunca envie tokens, senhas ou chaves
 * nos campos: as mensagens vão para `docker service logs`.
 */
export const logger = {
  debug: (message: string, fields?: Record<string, unknown>) => write("debug", message, fields),
  info: (message: string, fields?: Record<string, unknown>) => write("info", message, fields),
  warn: (message: string, fields?: Record<string, unknown>) => write("warn", message, fields),
  error: (message: string, fields?: Record<string, unknown>) => write("error", message, fields),
  /** Registra no máximo uma vez por intervalo e informa quantas ocorrências foram omitidas. */
  throttled(
    key: string,
    intervalMs: number,
    level: Level,
    message: string,
    fields: Record<string, unknown> = {},
  ): void {
    const now = Date.now();
    const state = throttleState.get(key);
    if (state && now - state.lastAt < intervalMs) {
      state.suppressed += 1;
      return;
    }
    const suppressed = state?.suppressed ?? 0;
    throttleState.set(key, { lastAt: now, suppressed: 0 });
    write(level, message, suppressed > 0 ? { ...fields, suppressed } : fields);
  },
};

/** Espera interrompível: resolve antes do prazo quando o sinal é abortado. */
export function sleep(milliseconds: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted || milliseconds <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(done, milliseconds);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });
}
