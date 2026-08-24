import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import type { Rule, RuleStatus } from "../types";

const reason: Record<string, string> = { allowed: "Dentro dos limites", disabled: "Regra desativada", override_allow: "Liberação temporária", override_block: "Bloqueio temporário", logs_degraded: "Logs indisponíveis", outside_schedule: "Fora do horário", quota_exhausted: "Cota esgotada" };
export function Dashboard() {
  const [data, setData] = useState<{ rules: Rule[]; statuses: RuleStatus[]; sync: { state: string; lastSuccessAt: string | null } } | null>(null);
  const [error, setError] = useState("");
  async function load() { try { setData(await api("/api/dashboard")); } catch (e) { setError(e instanceof Error ? e.message : "Falha ao carregar"); } }
  useEffect(() => { void load(); const timer = setInterval(() => void load(), 30000); return () => clearInterval(timer); }, []);
  return <div className="page"><header className="page-head"><div><p className="eyebrow">SEGUNDA-FEIRA, REDE DA CASA</p><h1>Visão geral</h1><p className="muted">O que está disponível agora e quanto tempo ainda resta.</p></div><Link className="primary button-link" to="/regras/nova">Criar regra</Link></header>{error && <div className="error-box">{error}</div>}<section className="health-strip"><span className={`dot ${data?.sync.state === "healthy" ? "ok" : "warn"}`}/><div><strong>{data?.sync.state === "healthy" ? "Sincronização saudável" : "Atenção à sincronização"}</strong><small>{data?.sync.lastSuccessAt ? `Última atividade ${new Date(data.sync.lastSuccessAt).toLocaleString("pt-BR")}` : "Aguardando os primeiros logs"}</small></div></section><div className="rule-grid">{data?.statuses.map(status => { const rule = data.rules.find(item => item.id === status.ruleId); const pct = status.limitMinutes ? Math.min(100, status.usedMinutes / status.limitMinutes * 100) : 0; const hasOverride = Boolean(rule?.override && new Date(rule.override.expiresAt) > new Date()); return <article className="rule-card" key={status.ruleId}><div className="card-top"><span className={`state-pill ${status.decision}`}>{status.decision === "allowed" ? "Liberado" : "Bloqueado"}</span><Link to={`/regras/${status.ruleId}`}>Editar</Link></div><h2>{status.name}</h2><p className="reason">{reason[status.reason] ?? status.reason}</p>{status.limitMinutes !== null ? <><div className="usage"><strong>{status.usedMinutes} min</strong><span>de {status.limitMinutes} min hoje</span></div><div className="meter"><i style={{ width: `${pct}%` }}/></div></> : <div className="schedule-only">Controle por horário</div>}<div className="target-list">{rule?.targets.map(target => <span key={`${target.kind}:${target.id}`}>{target.id}</span>)}</div><Override ruleId={status.ruleId} active={hasOverride} onDone={load}/></article>; })}{data?.rules.length === 0 && <div className="empty"><p className="eyebrow">COMECE PELO ESSENCIAL</p><h2>Nenhuma regra ainda</h2><p>Crie uma regra para jogos, redes sociais, streaming ou seus próprios domínios.</p><Link className="primary button-link" to="/regras/nova">Montar primeira regra</Link></div>}</div></div>;
}
function Override({ ruleId, active, onDone }: { ruleId: string; active: boolean; onDone(): Promise<void> }) {
  const [duration, setDuration] = useState("30");
  const [until, setUntil] = useState("");
  const expiresAt = duration === "until" ? new Date(until) : new Date(Date.now() + Number(duration) * 60_000);
  const valid = !Number.isNaN(expiresAt.getTime()) && expiresAt > new Date();
  const suffix = duration === "until" ? "até o horário" : `${duration} min`;
  async function apply(mode: "allow" | "block") {
    if (!valid) return;
    await api(`/api/rules/${ruleId}/override`, { method: "POST", body: JSON.stringify({ mode, expiresAt: expiresAt.toISOString() }) });
    await onDone();
  }
  async function clear() {
    await api(`/api/rules/${ruleId}/override`, { method: "DELETE" });
    await onDone();
  }
  return <div className="override-actions"><select aria-label="Duração da exceção" value={duration} onChange={event => setDuration(event.target.value)}><option value="15">15 minutos</option><option value="30">30 minutos</option><option value="60">60 minutos</option><option value="until">Até um horário</option></select>{duration === "until" && <input aria-label="Horário final da exceção" type="datetime-local" value={until} onChange={event => setUntil(event.target.value)}/>}<div className="override-buttons"><button className="quiet" disabled={!valid} onClick={() => void apply("allow")}>Liberar {suffix}</button><button className="quiet danger" disabled={!valid} onClick={() => void apply("block")}>Bloquear {suffix}</button></div>{active && <button className="override-clear" onClick={() => void clear()}>Remover exceção ativa</button>}</div>;
}
