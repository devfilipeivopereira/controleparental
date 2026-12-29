import type { RemoteState } from "./nextdns-client.js";

/**
 * Última leitura do perfil NextDNS. Evita uma chamada por atualização de tela e, se a API
 * falhar, continua devolvendo o que se sabia.
 */
export class RemoteStateCache {
  private value: RemoteState | null = null;
  private loading: Promise<RemoteState | null> | null = null;
  private generation = 0;

  constructor(
    private readonly source: { getRemoteState(): Promise<RemoteState>; onWrite?: () => void },
    private readonly maxAgeMs = 60_000,
    private readonly onError: (error: unknown) => void = () => undefined,
  ) {
    // Uma leitura feita no meio de uma sincronização mostraria o estado anterior por um minuto.
    source.onWrite = () => this.invalidate();
  }

  async get(maxAgeMs = this.maxAgeMs): Promise<RemoteState | null> {
    if (this.value && Date.now() - this.value.fetchedAt.getTime() < maxAgeMs) return this.value;
    if (!this.loading) {
      const generation = this.generation;
      const loading = this.source
        .getRemoteState()
        .then((state) => {
          if (generation === this.generation) this.value = state;
          return state;
        })
        .catch((error: unknown) => {
          this.onError(error);
          return this.value;
        })
        .finally(() => {
          if (this.loading === loading) this.loading = null;
        });
      this.loading = loading;
    }
    return this.loading;
  }

  /** Força nova leitura na próxima consulta, inclusive se já houver uma em andamento. */
  invalidate(): void {
    this.generation += 1;
    this.loading = null;
    if (this.value) this.value = { ...this.value, fetchedAt: new Date(0) };
  }
}
