import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { api } from "../api";
import { InstallSettings } from "../components/InstallApp";
import { useLogout } from "../components/Layout";
import { Protections } from "../components/Protections";

interface IntegrationStatus {
  sync?: { state: string; lastSuccessAt: string | null; lastError: string | null };
  version?: string | null;
}

const SYNC_LABELS: Record<string, string> = {
  healthy: "Funcionando",
  degraded: "Com falhas na leitura do NextDNS",
};

interface ActionResult {
  logs?: { enabled: boolean; domainsVisible: boolean; ready: boolean };
  completed?: boolean;
}

export function Integration() {
  const { logout, leaving } = useLogout();
  const [status, setStatus] = useState<IntegrationStatus>({});
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setStatus(await api<IntegrationStatus>("/api/integration/status"));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Não foi possível carregar o estado.");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function action(path: string, label: string, done: string) {
    if (busy) return;
    setBusy(true);
    setMessage(`${label}…`);
    try {
      const result = await api<ActionResult>(path, { method: "POST", timeoutMs: 45_000 });
      if (path.endsWith("/test") && result.logs && !result.logs.ready) {
        const missing = [
          !result.logs.enabled && "habilitar logs",
          !result.logs.domainsVisible && "mostrar domínios",
        ]
          .filter(Boolean)
          .join(" e ");
        setMessage(
          `Conexão válida. Antes de usar cotas, confirme no NextDNS: ${missing}. Nenhuma configuração foi alterada.`,
        );
      } else if (path.endsWith("/sync") && result.completed === false) {
        setMessage("Sincronização em andamento. O estado será atualizado em instantes.");
        window.setTimeout(() => void load(), 15_000);
      } else {
        setMessage(done);
      }
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Falha na operação");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Ajustes</h1>
          <p className="muted">As credenciais ficam protegidas no servidor e nunca são exibidas aqui.</p>
        </div>
      </header>
      <section className="integration-card">
        <div className="integration-icon">N</div>
        <div>
          <h2>Perfil da rede</h2>
          <p>
            <span className={`dot ${status.sync?.state === "healthy" ? "ok" : "warn"}`} />
            {SYNC_LABELS[status.sync?.state ?? ""] ?? "Inicializando"}
          </p>
          <small>
            {status.sync?.lastSuccessAt
              ? `Última sincronização ${new Date(status.sync.lastSuccessAt).toLocaleString("pt-BR")}`
              : "Sem sincronização concluída"}
          </small>
        </div>
        <div className="integration-actions">
          <button
            className="quiet"
            disabled={busy}
            onClick={() => void action("/api/integration/test", "Testando conexão", "Conexão com o NextDNS confirmada.")}
          >
            Testar conexão
          </button>
          <button
            className="primary"
            disabled={busy}
            onClick={() => void action("/api/integration/sync", "Sincronizando", "Sincronização concluída.")}
          >
            Sincronizar agora
          </button>
        </div>
      </section>
      {message && <div className="notice" role="status">{message}</div>}
      <InstallSettings />
      <Protections />
      <section className="info-grid">
        <article><span>01</span><h3>Agenda exata</h3><p>O painel ativa ou desativa os alvos nos horários definidos.</p></article>
        <article><span>02</span><h3>Cota estimada</h3><p>Consultas DNS são agrupadas em janelas de cinco minutos.</p></article>
        <article><span>03</span><h3>Falha segura</h3><p>Após 30 minutos sem logs, regras com cota tentam bloquear.</p></article>
      </section>
      <section className="account-card" aria-labelledby="account-title">
        <div>
          <h2 id="account-title">Sessão deste aparelho</h2>
          <p>Encerre o acesso ao painel neste navegador. Outros aparelhos continuam conectados.</p>
        </div>
        <button className="quiet danger" onClick={() => void logout()} disabled={leaving}>
          {leaving ? "Saindo…" : "Sair com segurança"}
        </button>
      </section>
      <p className="app-version">
        <Link to="/historico">Histórico</Link> · <Link to="/auditoria">Auditoria</Link>
        {status.version ? ` · Versão ${status.version}` : ""}
      </p>
    </div>
  );
}
