import { useCallback, useEffect, useState } from "react";
import { Navigate, NavLink, Outlet, useNavigate } from "react-router-dom";

import { api, ApiError, onSessionExpired } from "../api";

const desktopLinks: Array<[string, string]> = [
  ["/", "Visão geral"],
  ["/regras/nova", "Nova regra"],
  ["/historico", "Histórico"],
  ["/auditoria", "Auditoria"],
  ["/integracao", "Integração"],
];

const mobileLinks = [
  { to: "/", label: "Início", icon: "home" },
  { to: "/regras/nova", label: "Serviços", icon: "services" },
  { to: "/historico", label: "Histórico", icon: "history" },
  { to: "/integracao", label: "Ajustes", icon: "settings" },
] as const;

function NavIcon({ name }: { name: (typeof mobileLinks)[number]["icon"] }) {
  const paths = {
    home: "M3 10.8 12 3l9 7.8v9.7a.5.5 0 0 1-.5.5H15v-6H9v6H3.5a.5.5 0 0 1-.5-.5z",
    services: "M6.5 3h11v5h-11zm-3 8h7v10h-7zm10 0h7v10h-7z",
    history: "M12 4a8 8 0 1 1-7.4 5H2l3.4-4L9 9H6.7A6 6 0 1 0 12 6zm-1 3h2v5.4l3.5 2.1-1 1.7-4.5-2.7z",
    settings: "m12 2 1.2 2.5 2.7.6 2.1-1.7 2.6 2.6-1.7 2.1.6 2.7L22 12l-2.5 1.2-.6 2.7 1.7 2.1-2.6 2.6-2.1-1.7-2.7.6L12 22l-1.2-2.5-2.7-.6L6 20.6 3.4 18l1.7-2.1-.6-2.7L2 12l2.5-1.2.6-2.7L3.4 6 6 3.4l2.1 1.7 2.7-.6zm0 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6",
  } as const;
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={paths[name]} fill="currentColor" />
    </svg>
  );
}

/** Encerra a sessão no servidor quando possível e sempre volta para o login. */
export function useLogout() {
  const navigate = useNavigate();
  const [leaving, setLeaving] = useState(false);
  const logout = useCallback(async () => {
    if (leaving) return;
    setLeaving(true);
    try {
      await api("/api/auth/logout", { method: "POST", timeoutMs: 10_000 });
    } catch {
      // Mesmo sem resposta do servidor o painel sai; os cookies expiram ou são limpos depois.
    } finally {
      setLeaving(false);
      navigate("/login", { replace: true });
    }
  }, [leaving, navigate]);
  return { logout, leaving };
}

export function Layout() {
  const { logout, leaving } = useLogout();
  const [state, setState] = useState<"checking" | "ready" | "error" | "expired">("checking");
  const [message, setMessage] = useState("");

  // Confere a sessão só ao abrir o painel (ou ao tentar de novo). Depois disso cada chamada
  // à API valida o acesso e, se a sessão acabar, onSessionExpired leva ao login. Revalidar a
  // cada navegação desmontava a página aberta e repetia todas as consultas.
  const verify = useCallback(async () => {
    setState("checking");
    try {
      await api("/api/auth/me");
      setState("ready");
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401) {
        setState("expired");
        return;
      }
      setMessage(caught instanceof Error ? caught.message : "Não foi possível confirmar o acesso.");
      setState("error");
    }
  }, []);

  useEffect(() => {
    void verify();
  }, [verify]);
  useEffect(() => onSessionExpired(() => setState("expired")), []);

  if (state === "expired") return <Navigate to="/login" replace />;
  if (state === "checking") return <div className="app-loading">Verificando acesso…</div>;
  if (state === "error") {
    return (
      <div className="app-loading">
        <section className="access-error" role="alert">
          <p className="eyebrow">CONEXÃO</p>
          <h1>Não foi possível abrir o painel</h1>
          <p className="muted">{message}</p>
          <div className="access-error-actions">
            <button className="primary" onClick={() => void verify()}>Tentar novamente</button>
            <button className="quiet" onClick={() => void logout()} disabled={leaving}>
              {leaving ? "Saindo…" : "Sair"}
            </button>
          </div>
        </section>
      </div>
    );
  }
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">T</span>
          <div><strong>Tempo de Casa</strong><small>Controle da rede</small></div>
        </div>
        <nav>
          {desktopLinks.map(([to, label]) => (
            <NavLink key={to} to={to} end={to === "/"}>{label}</NavLink>
          ))}
        </nav>
        <button className="quiet logout" onClick={() => void logout()} disabled={leaving}>
          {leaving ? "Saindo…" : "Sair com segurança"}
        </button>
      </aside>
      <header className="mobile-top">
        <div className="mobile-brand">
          <span className="brand-mark" aria-hidden="true">T</span>
          <strong>Tempo de Casa</strong>
        </div>
        <button
          className="quiet mobile-logout"
          onClick={() => void logout()}
          disabled={leaving}
          aria-label="Sair do painel"
        >
          {leaving ? "Saindo…" : "Sair"}
        </button>
      </header>
      <main className="main"><Outlet /></main>
      <nav className="mobile-nav" aria-label="Navegação principal">
        {mobileLinks.map(({ to, label, icon }) => (
          <NavLink key={to} to={to} end={to === "/"}>
            <NavIcon name={icon} />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
