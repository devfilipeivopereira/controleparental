import { createHash } from "node:crypto";

import { AuthUnavailableError, type AuthSession } from "../integrations/supabase-auth.js";

export interface SessionUser {
  id: string;
  email: string;
}

export interface SessionAuthProvider {
  getUser(accessToken: string): Promise<SessionUser>;
  refresh(refreshToken: string): Promise<AuthSession>;
}

export type VerificationResult =
  | { status: "valid"; user: SessionUser; source: "cache" | "remote" | "grace" }
  | { status: "invalid" }
  | { status: "unavailable" };

interface SessionGuardOptions {
  /** Por quanto tempo uma validação remota é reutilizada sem consultar o Supabase. */
  freshMs?: number;
  /** Validação antiga aceita apenas quando o Supabase está indisponível. */
  graceMs?: number;
  /** Janela em que renovações repetidas do mesmo refresh token recebem a mesma sessão. */
  refreshMemoMs?: number;
  maxEntries?: number;
  now?: () => number;
}

export function tokenFingerprint(token: string): string {
  return createHash("sha256").update(token).digest("base64url");
}

/** Lê `exp` e `sub` sem validar a assinatura; serve apenas para evitar chamadas inúteis. */
export function decodeJwtClaims(token: string): { exp?: number; sub?: string } | null {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as unknown;
    if (!claims || typeof claims !== "object") return null;
    const { exp, sub } = claims as { exp?: unknown; sub?: unknown };
    return {
      ...(typeof exp === "number" ? { exp } : {}),
      ...(typeof sub === "string" ? { sub } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * Valida sessões no Supabase sem depender dele a cada requisição.
 *
 * - Uma validação bem-sucedida vale por `freshMs` (padrão 60 s).
 * - Quando o Supabase está fora do ar, uma validação de até `graceMs` (padrão 15 min) mantém
 *   o administrador conectado; sem ela a resposta é "indisponível", nunca "sessão inválida".
 * - Somente uma recusa explícita do Supabase invalida a sessão.
 */
export class SessionGuard {
  private readonly verified = new Map<string, { user: SessionUser; verifiedAt: number }>();
  private readonly verifying = new Map<string, Promise<SessionUser>>();
  private readonly refreshing = new Map<string, Promise<AuthSession>>();
  private readonly freshMs: number;
  private readonly graceMs: number;
  private readonly refreshMemoMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;

  constructor(
    private readonly auth: SessionAuthProvider,
    options: SessionGuardOptions = {},
  ) {
    this.freshMs = options.freshMs ?? 60_000;
    this.graceMs = options.graceMs ?? 15 * 60_000;
    this.refreshMemoMs = options.refreshMemoMs ?? 10_000;
    this.maxEntries = options.maxEntries ?? 200;
    this.now = options.now ?? Date.now;
  }

  async verify(accessToken: string): Promise<VerificationResult> {
    const key = tokenFingerprint(accessToken);
    const claims = decodeJwtClaims(accessToken);
    if (claims?.exp !== undefined && claims.exp * 1_000 <= this.now()) {
      this.verified.delete(key);
      return { status: "invalid" };
    }
    const cached = this.verified.get(key);
    if (cached && this.now() - cached.verifiedAt < this.freshMs) {
      return { status: "valid", user: cached.user, source: "cache" };
    }
    try {
      const user = await this.remoteVerify(key, accessToken);
      this.remember(key, user);
      return { status: "valid", user, source: "remote" };
    } catch (error) {
      if (error instanceof AuthUnavailableError) {
        const previous = this.verified.get(key);
        if (previous && this.now() - previous.verifiedAt < this.graceMs) {
          return { status: "valid", user: previous.user, source: "grace" };
        }
        return { status: "unavailable" };
      }
      this.verified.delete(key);
      return { status: "invalid" };
    }
  }

  /** Renova uma única vez por refresh token, mesmo com várias abas pedindo juntas. */
  refresh(refreshToken: string): Promise<AuthSession> {
    const key = tokenFingerprint(refreshToken);
    const existing = this.refreshing.get(key);
    if (existing) return existing;
    const promise = this.auth.refresh(refreshToken);
    this.refreshing.set(key, promise);
    promise.then(
      (session) => {
        this.rememberSession(session);
        const timer = setTimeout(() => {
          if (this.refreshing.get(key) === promise) this.refreshing.delete(key);
        }, this.refreshMemoMs);
        timer.unref();
      },
      () => {
        if (this.refreshing.get(key) === promise) this.refreshing.delete(key);
      },
    );
    return promise;
  }

  rememberSession(session: AuthSession): void {
    this.remember(tokenFingerprint(session.accessToken), {
      id: session.userId,
      email: session.email,
    });
  }

  cachedUser(accessToken: string): SessionUser | null {
    return this.verified.get(tokenFingerprint(accessToken))?.user ?? null;
  }

  forget(accessToken: string): void {
    this.verified.delete(tokenFingerprint(accessToken));
  }

  private remoteVerify(key: string, accessToken: string): Promise<SessionUser> {
    const existing = this.verifying.get(key);
    if (existing) return existing;
    const promise = this.auth.getUser(accessToken).finally(() => {
      this.verifying.delete(key);
    });
    this.verifying.set(key, promise);
    return promise;
  }

  private remember(key: string, user: SessionUser): void {
    this.verified.delete(key);
    this.verified.set(key, { user, verifiedAt: this.now() });
    while (this.verified.size > this.maxEntries) {
      const oldest = this.verified.keys().next().value;
      if (oldest === undefined) break;
      this.verified.delete(oldest);
    }
  }
}
