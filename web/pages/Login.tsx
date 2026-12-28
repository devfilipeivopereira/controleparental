import { FormEvent, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";

export function Login() {
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    const data = new FormData(event.currentTarget);
    try {
      await api("/api/auth/login", { method: "POST", body: JSON.stringify({ email: data.get("email"), password: data.get("password") }) });
      navigate("/", { replace: true });
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Falha no acesso"); }
    finally { setBusy(false); }
  }
  return <div className="login-page"><section className="login-story"><p className="eyebrow">CONTROLE PARENTAL DA FAMÍLIA</p><h1>Tempo on-line com<br/><em>limites claros.</em></h1><p>Organize horários e cotas da rede sem instalar aplicativos em cada aparelho.</p><div className="story-note"><span>Rede protegida</span><strong>NextDNS</strong></div></section><section className="login-panel"><form onSubmit={submit}><p className="eyebrow">ACESSO DO RESPONSÁVEL</p><h2>Bem-vindo de volta</h2><p className="muted">Use a sua conta administrativa do Supabase.</p><label>E-mail<input name="email" type="email" autoComplete="username" required /></label><label>Senha<input name="password" type="password" autoComplete="current-password" minLength={8} required /></label>{error && <div className="error-box" role="alert">{error}</div>}<button className="primary" disabled={busy}>{busy ? "Entrando…" : "Entrar no painel"}</button><small className="privacy">A senha é validada pelo seu Supabase e nunca fica armazenada neste painel.</small></form></section></div>;
}
