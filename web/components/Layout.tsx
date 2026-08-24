import { useEffect, useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { api } from "../api";

const links: Array<[string, string]> = [
  ["/", "Visão geral"], ["/regras/nova", "Nova regra"], ["/historico", "Histórico"],
  ["/auditoria", "Auditoria"], ["/integracao", "Integração"],
];

export function Layout() {
  const navigate = useNavigate();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void api("/api/auth/me")
      .then(() => setReady(true))
      .catch(() => navigate("/login", { replace: true }));
  }, [navigate]);
  async function logout() {
    await api("/api/auth/logout", { method: "POST" });
    navigate("/login");
  }
  if (!ready) return <div className="app-loading">Verificando acesso…</div>;
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark">T</span><div><strong>Tempo de Casa</strong><small>Controle da rede</small></div></div>
        <nav>{links.map(([to, label]) => <NavLink key={to} to={to} end={to === "/"}>{label}</NavLink>)}</nav>
        <button className="quiet logout" onClick={logout}>Sair com segurança</button>
      </aside>
      <main className="main"><Outlet /></main>
      <nav className="mobile-nav">{links.slice(0, 4).map(([to, label]) => <NavLink key={to} to={to} end={to === "/"}>{label}</NavLink>)}</nav>
    </div>
  );
}
