import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { api } from "../api";
import { QuickCategoryBlock } from "../components/QuickCategoryBlock";
import { RuleCard } from "../components/RuleCard";
import type { Catalog, Rule, RuleStatus } from "../types";

interface DashboardPayload {
  rules: Rule[];
  statuses: RuleStatus[];
  sync: { state: string; lastSuccessAt: string | null };
}

const today = new Intl.DateTimeFormat("pt-BR", {
  weekday: "long",
  day: "2-digit",
  month: "long",
}).format(new Date());

export function Dashboard() {
  const navigate = useNavigate();
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [catalog, setCatalog] = useState<Catalog>({ services: [], categories: [] });
  const [catalogError, setCatalogError] = useState("");
  const [error, setError] = useState("");

  const loadDashboard = useCallback(async () => {
    try {
      setData(await api<DashboardPayload>("/api/dashboard"));
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Falha ao carregar");
    }
  }, []);

  const catalogLoaded = useRef(false);
  const loadCatalog = useCallback(async () => {
    try {
      setCatalog(await api<Catalog>("/api/catalog"));
      setCatalogError("");
      catalogLoaded.current = true;
    } catch {
      setCatalogError("Não foi possível carregar as categorias agora.");
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
    void loadCatalog();
    const refreshIfVisible = () => {
      if (document.visibilityState !== "visible") return;
      void loadDashboard();
      if (!catalogLoaded.current) void loadCatalog();
    };
    const timer = window.setInterval(refreshIfVisible, 60_000);
    document.addEventListener("visibilitychange", refreshIfVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshIfVisible);
    };
  }, [loadDashboard, loadCatalog]);

  // Alterações respondem antes de o NextDNS terminar de aplicá-las; enquanto houver
  // cartões "Aplicando", a tela confere de novo em poucos segundos (por até dois minutos).
  const pendingPolls = useRef(0);
  const hasPending = Boolean(data?.statuses.some((status) => status.appliedState === "pending"));
  useEffect(() => {
    if (!hasPending) {
      pendingPolls.current = 0;
      return;
    }
    if (pendingPolls.current >= 24) return;
    const timer = window.setTimeout(() => {
      if (document.visibilityState !== "visible") return;
      pendingPolls.current += 1;
      void loadDashboard();
    }, 5_000);
    return () => window.clearTimeout(timer);
  }, [hasPending, data, loadDashboard]);

  const servicesById = useMemo(
    () => new Map(catalog.services.map((service) => [service.id, service])),
    [catalog.services],
  );
  const rulesById = useMemo(
    () => new Map(data?.rules.map((rule) => [rule.id, rule]) ?? []),
    [data?.rules],
  );
  const syncHealthy = data?.sync.state === "healthy";

  return (
    <div className="page dashboard-page">
      <header className="page-head dashboard-head">
        <div>
          <p className="eyebrow">{today.toLocaleUpperCase("pt-BR")} · REDE DA CASA</p>
          <h1>Visão geral</h1>
          <p className="muted">Veja o estado de cada serviço e ajuste limites em poucos toques.</p>
        </div>
        <Link className="primary button-link" to="/regras/nova">Adicionar serviço</Link>
      </header>
      {error && <div className="error-box" role="alert">{error}</div>}
      <section className={`health-strip${syncHealthy ? " healthy" : ""}`}>
        <span className={`dot ${syncHealthy ? "ok" : "warn"}`} />
        <div>
          <strong>{syncHealthy ? "Sincronização saudável" : "Atenção à sincronização"}</strong>
          <small>
            {data?.sync.lastSuccessAt
              ? `Última atividade ${new Date(data.sync.lastSuccessAt).toLocaleString("pt-BR")}`
              : "Aguardando os primeiros logs"}
          </small>
        </div>
      </section>
      <QuickCategoryBlock
        categories={catalog.categories}
        rules={data?.rules ?? []}
        {...(catalogError ? { loadError: catalogError } : {})}
        onRefresh={loadDashboard}
        onManage={(ruleId) => navigate(`/regras/${ruleId}`)}
      />
      <div className="rule-grid">
        {data?.statuses.map((status) => {
          const rule = rulesById.get(status.ruleId);
          if (!rule) return null;
          const serviceTarget =
            rule.targets.length === 1 && rule.targets[0]?.kind === "service"
              ? rule.targets[0]
              : undefined;
          const service = serviceTarget ? servicesById.get(serviceTarget.id) : undefined;
          return (
            <RuleCard
              key={status.ruleId}
              rule={rule}
              status={status}
              {...(service ? { service } : {})}
              onRefresh={loadDashboard}
            />
          );
        })}
        {data?.rules.length === 0 && (
          <div className="empty">
            <p className="eyebrow">COMECE PELO ESSENCIAL</p>
            <h2>Nenhuma regra ainda</h2>
            <p>Escolha jogos, redes sociais, streaming ou seus próprios domínios.</p>
            <Link className="primary button-link" to="/regras/nova">Escolher serviços</Link>
          </div>
        )}
      </div>
    </div>
  );
}
