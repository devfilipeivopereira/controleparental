import { useEffect, useState } from "react";
import { api } from "../api";

interface IntegrationStatus {
  sync?: { state: string; lastSuccessAt: string | null; lastError: string | null };
}

export function Integration() {
  const [status, setStatus] = useState<IntegrationStatus>({});
  const [message, setMessage] = useState("");
  async function load() { setStatus(await api("/api/integration/status")); }
  useEffect(() => { void load(); }, []);
  async function action(path: string, label: string) {
    setMessage(`${label}…`);
    try {
      const result = await api<{ logs?: { enabled: boolean; domainsVisible: boolean; ready: boolean } }>(path, { method: "POST" });
      if (path.endsWith("/test") && result.logs && !result.logs.ready) {
        const missing = [!result.logs.enabled && "habilitar logs", !result.logs.domainsVisible && "mostrar domínios"].filter(Boolean).join(" e ");
        setMessage(`Conexão válida. Antes de usar cotas, confirme no NextDNS: ${missing}. Nenhuma configuração foi alterada.`);
      } else {
        setMessage(`${label} concluído.`);
      }
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Falha na operação");
    }
  }
  return <div className="page"><header className="page-head"><div><p className="eyebrow">NEXTDNS</p><h1>Integração</h1><p className="muted">As credenciais ficam protegidas no servidor e nunca são exibidas aqui.</p></div></header><section className="integration-card"><div className="integration-icon">N</div><div><h2>Perfil da rede</h2><p><span className={`dot ${status.sync?.state === "healthy" ? "ok" : "warn"}`}/>{status.sync?.state ?? "Inicializando"}</p><small>{status.sync?.lastSuccessAt ? `Última sincronização ${new Date(status.sync.lastSuccessAt).toLocaleString("pt-BR")}` : "Sem sincronização concluída"}</small></div><div className="integration-actions"><button className="quiet" onClick={() => void action("/api/integration/test", "Teste de conexão")}>Testar conexão</button><button className="primary" onClick={() => void action("/api/integration/sync", "Sincronização")}>Sincronizar agora</button></div></section>{message && <div className="notice">{message}</div>}<section className="info-grid"><article><span>01</span><h3>Agenda exata</h3><p>O painel ativa ou desativa os alvos nos horários definidos.</p></article><article><span>02</span><h3>Cota estimada</h3><p>Consultas DNS são agrupadas em janelas de cinco minutos.</p></article><article><span>03</span><h3>Falha segura</h3><p>Após 30 minutos sem logs, regras com cota tentam bloquear.</p></article></section></div>;
}
