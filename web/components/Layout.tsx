import { useEffect, useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";

import { api } from "../api";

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
    settings: "m12 2 1.2 2.5 2.7.6 2.1-1.7 2.6 2.6-1.7 2.1.6.6 2.7L22 12l-2.5 1.2-.6 2.7 1.7 2.1-2.6 2.6-2.1-1.7-2.7.6L12 22l-1.2-2.5-2.7-.6L6 20.6 3.4 18l1.7-2.1-.6-2.7L2 12l2.5-1.2.6-2.7L3.4 6 6 3.4l2.1 1.7 2.7-.6zm0 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6",
  } as const;
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={paths[name]} fill="currentColor" />
    </svg>
  );
}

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
        <div className="brand">
          <span className="brand-mark">T</span>
          <div><strong>Tempo de Casa</strong><small>Controle da rede</small></div>
        </div>
        <nav>
          {desktopLinks.map(([to, label]) => (
            <NavLink key={to} to={to} end={to === "/"}>{label}</NavLink>
          ))}
        </nav>
        <button className="quiet logout" onClick={logout}>Sair com segurança</button>
      </aside>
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
