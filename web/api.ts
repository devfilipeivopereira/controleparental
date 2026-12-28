export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

export interface ApiOptions extends RequestInit {
  /** Prazo da requisição; depois disso o painel informa lentidão em vez de ficar travado. */
  timeoutMs?: number;
}

const AUTH_PATHS = new Set(["/api/auth/login", "/api/auth/refresh", "/api/auth/logout"]);
const sessionListeners = new Set<() => void>();

/** Avisa quando a sessão terminou de vez (refresh recusado) para o app voltar ao login. */
export function onSessionExpired(listener: () => void): () => void {
  sessionListeners.add(listener);
  return () => sessionListeners.delete(listener);
}

function notifySessionExpired(): void {
  for (const listener of sessionListeners) listener();
}

function cookie(name: string): string {
  const entry = document.cookie.split("; ").find((item) => item.startsWith(`${name}=`));
  return entry ? decodeURIComponent(entry.slice(name.length + 1)) : "";
}

function requestHeaders(init: RequestInit): Headers {
  const method = (init.method ?? "GET").toUpperCase();
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body) headers.set("Content-Type", "application/json");
  if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
    headers.set("x-csrf-token", cookie("pc_csrf"));
  }
  return headers;
}

async function send(path: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(path, {
      ...init,
      // Recalculado a cada tentativa: depois de uma renovação o cookie CSRF pode ser outro.
      headers: requestHeaders(init),
      credentials: "same-origin",
      signal: controller.signal,
    });
  } catch {
    if (controller.signal.aborted) {
      throw new ApiError("O servidor demorou para responder. Tente novamente.", 0, "timeout");
    }
    throw new ApiError(
      "Sem conexão com o servidor. Verifique a internet e tente novamente.",
      0,
      "network",
    );
  } finally {
    window.clearTimeout(timer);
  }
}

interface Attempt {
  response: Response;
  payload: { error?: string; code?: string } & Record<string, unknown>;
}

async function attempt(path: string, init: RequestInit, timeoutMs: number): Promise<Attempt> {
  const method = (init.method ?? "GET").toUpperCase();
  let response: Response;
  try {
    response = await send(path, init, timeoutMs);
  } catch (error) {
    // Ao desbloquear o celular a rede pode levar alguns segundos para voltar.
    if (method !== "GET" || !(error instanceof ApiError) || error.code !== "network") throw error;
    await new Promise((resolve) => window.setTimeout(resolve, 1_500));
    response = await send(path, init, timeoutMs);
  }
  const payload =
    response.status === 204
      ? {}
      : ((await response.json().catch(() => ({}))) as Attempt["payload"]);
  return { response, payload };
}

type RefreshOutcome = "ok" | "expired" | "unavailable";
let refreshInFlight: Promise<RefreshOutcome> | null = null;

function refreshSession(): Promise<RefreshOutcome> {
  if (!refreshInFlight) {
    refreshInFlight = send("/api/auth/refresh", { method: "POST" }, 15_000)
      .then((response): RefreshOutcome => {
        if (response.ok) return "ok";
        return response.status === 401 || response.status === 403 ? "expired" : "unavailable";
      })
      .catch((): RefreshOutcome => "unavailable")
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

export async function api<T>(path: string, options: ApiOptions = {}): Promise<T> {
  const { timeoutMs = 20_000, ...init } = options;
  let { response, payload } = await attempt(path, init, timeoutMs);

  if (!AUTH_PATHS.has(path)) {
    const csrfRejected = response.status === 403 && payload.code === "csrf_invalid";
    if (response.status === 401 || csrfRejected) {
      const outcome = await refreshSession();
      if (outcome === "ok") {
        ({ response, payload } = await attempt(path, init, timeoutMs));
      } else if (outcome === "expired") {
        notifySessionExpired();
        throw new ApiError("Sua sessão expirou. Entre novamente.", 401, "session_expired");
      } else {
        throw new ApiError(
          "Não foi possível renovar o acesso agora. Tente novamente em instantes.",
          503,
          "auth_unavailable",
        );
      }
    }
    if (response.status === 401) notifySessionExpired();
  }

  if (!response.ok) {
    throw new ApiError(
      payload.error ?? "Não foi possível concluir a operação",
      response.status,
      payload.code,
    );
  }
  return (response.status === 204 ? undefined : payload) as T;
}
