interface SupabaseAuthOptions {
  baseUrl: string;
  anonKey: string;
  adminUserId: string;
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

export class SupabaseAuthClient {
  private readonly baseUrl: string;

  constructor(private readonly options: SupabaseAuthOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/, "");
  }

  async login(email: string, password: string): Promise<AuthSession> {
    const response = await this.request<TokenResponse>("/auth/v1/token?grant_type=password", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    this.assertAdmin(response.user);
    return {
      accessToken: response.access_token,
      refreshToken: response.refresh_token,
      expiresIn: response.expires_in,
      userId: response.user.id,
      email: response.user.email ?? email,
    };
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
    return {
      accessToken: response.access_token,
      refreshToken: response.refresh_token,
      expiresIn: response.expires_in,
      userId: response.user.id,
      email: response.user.email ?? "",
    };
  }

  async logout(accessToken: string): Promise<void> {
    await this.request<Record<string, never>>("/auth/v1/logout", {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
    });
  }

  private assertAdmin(user: SupabaseUser): void {
    if (user.id !== this.options.adminUserId) {
      throw new Error("Usuário autenticado não autorizado para este painel");
    }
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        apikey: this.options.anonKey,
        ...init.headers,
      },
      signal: AbortSignal.timeout(10_000),
    });
    const payload = (await response.json().catch(() => ({}))) as T & {
      msg?: string;
      message?: string;
      error_description?: string;
    };
    if (!response.ok) {
      throw new Error(
        payload.error_description ?? payload.message ?? payload.msg ?? "Falha na autenticação",
      );
    }
    return payload;
  }
}
