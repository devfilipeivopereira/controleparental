export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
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

function send(path: string, init: RequestInit): Promise<Response> {
  return fetch(path, {
    ...init,
    headers: requestHeaders(init),
    credentials: "same-origin",
  });
}

let refreshInFlight: Promise<boolean> | null = null;

function refreshSession(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = send("/api/auth/refresh", { method: "POST" })
      .then((response) => response.ok)
      .catch(() => false)
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response = await send(path, init);
  const mayRefresh = ![
    "/api/auth/login",
    "/api/auth/refresh",
    "/api/auth/logout",
  ].includes(path);
  if (response.status === 401 && mayRefresh && (await refreshSession())) {
    response = await send(path, init);
  }
  if (response.status === 204) return undefined as T;
  const payload = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new ApiError(payload.error ?? "Não foi possível concluir a operação", response.status);
  return payload;
}
