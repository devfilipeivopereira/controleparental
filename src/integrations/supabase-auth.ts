interface SupabaseAuthOptions {
  baseUrl: string;
  anonKey: string;
  adminUserId: string;
  timeoutMs?: number;
}

interface SupabaseUser {
  id: string;
  email?: string;
}

interface TokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  user: SupabaseUser;
}

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  userId: string;
  email: string;
}

/** O Supabase respondeu e recusou a credencial, o token ou o usuário. */
export class AuthRejectedError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "AuthRejectedError";
  }
}

/**
 * O Supabase não respondeu a tempo ou devolveu falha temporária (rede, 5xx ou 429).
 * Não significa que a sessão do usuário é inválida e nunca deve encerrá-la.
 */
export class AuthUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthUnavailableError";
  }
}

export class SupabaseAuthClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(private readonly options: SupabaseAuthOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/, "");
    this.timeoutMs = options.timeoutMs ?? 10_000;
  }

  async login(email: string, password: string): Promise<AuthSession> {
    const response = await this.request<TokenResponse>("/auth/v1/token?grant_type=password", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    this.assertAdmin(response.user);
    return this.toSession(response, email);
  }

  async getUser(accessToken: string): Promise<{ id: string; email: string }> {
    const user = await this.request<SupabaseUser>("/auth/v1/user", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    this.assertAdmin(user);
    return { id: user.id, email: user.email ?? "" };
  }

  async refresh(refreshToken: string): Promise<AuthSession> {
    const response = await this.request<TokenResponse>("/auth/v1/token?grant_type=refresh_token", {
      method: "POST",
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
    this.assertAdmin(response.user);
    return this.toSession(response, "");
  }

  /**
   * Revoga somente a sessão deste navegador (`scope=local`). O mesmo usuário Supabase pode
   * estar conectado em outros aparelhos ou aplicações, que não devem ser derrubados.
   * Uma sessão que o Supabase já não reconhece é tratada como encerrada.
   */
  async logout(accessToken: string): Promise<void> {
    try {
      await this.request<Record<string, never>>("/auth/v1/logout?scope=local", {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
      });
    } catch (error) {
      if (error instanceof AuthRejectedError && [401, 403, 404].includes(error.status)) return;
      throw error;
    }
  }

  private toSession(response: TokenResponse, fallbackEmail: string): AuthSession {
    return {
      accessToken: response.access_token,
      refreshToken: response.refresh_token,
      expiresIn: response.expires_in,
      userId: response.user.id,
      email: response.user.email ?? fallbackEmail,
    };
  }

  private assertAdmin(user: SupabaseUser | undefined): void {
    if (!user || user.id !== this.options.adminUserId) {
      throw new AuthRejectedError("Usuário autenticado não autorizado para este painel", 403);
    }
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          apikey: this.options.anonKey,
          ...init.headers,
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new AuthUnavailableError("Serviço de autenticação indisponível no momento");
    }
    const payload = (await response.json().catch(() => ({}))) as T & {
      msg?: string;
      message?: string;
      error_description?: string;
    };
    if (response.status === 429 || response.status >= 500) {
      throw new AuthUnavailableError("Serviço de autenticação indisponível no momento");
    }
    if (!response.ok) {
      throw new AuthRejectedError(
        payload.error_description ?? payload.message ?? payload.msg ?? "Falha na autenticação",
        response.status,
      );
    }
    return payload;
  }
}
