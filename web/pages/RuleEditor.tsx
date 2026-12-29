import { type FormEvent, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { QuotaEditor } from "../components/QuotaEditor";
import { ServiceCatalog } from "../components/ServiceCatalog";
import { WeeklyScheduleEditor } from "../components/WeeklyScheduleEditor";
import { buildBulkPayload } from "../rule-form";
import type { Catalog, DayPolicy, Rule, Target } from "../types";

const shortWeekdays = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
const initialDays = (): DayPolicy[] =>
  shortWeekdays.map((_, index) => ({
    weekday: index + 1,
    quotaMinutes: 60,
    windows: [{ start: "18:00", end: "20:00" }],
  }));

type TargetMode = "services" | "custom";

export function RuleEditor() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const requestedService = id ? null : searchParams.get("servico");
  const [step, setStep] = useState(1);
  const [catalog, setCatalog] = useState<Catalog>({ services: [], categories: [] });
  const [mode, setMode] = useState<TargetMode>("services");
  const [name, setName] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [selectedServiceIds, setSelectedServiceIds] = useState<string[]>([]);
  const [customTargets, setCustomTargets] = useState<Target[]>([]);
  const [scheduleEnabled, setScheduleEnabled] = useState(true);
  const [quotaEnabled, setQuotaEnabled] = useState(false);
  const [days, setDays] = useState(initialDays);
  const [domain, setDomain] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void Promise.all([
      api<Catalog>("/api/catalog"),
      id ? api<{ rule: Rule }>(`/api/rules/${id}`) : Promise.resolve(null),
    ])
      .then(([nextCatalog, response]) => {
        if (!active) return;
        setCatalog(nextCatalog);
        const requested = nextCatalog.services.find((service) => service.id === requestedService);
        if (requested && !requested.configuredRuleId) {
          setSelectedServiceIds([requested.id]);
          setStep(2);
        }
        if (response) {
          const rule = response.rule;
          const serviceTargets = rule.targets.filter((target) => target.kind === "service");
          const isIndividualService = serviceTargets.length === 1 && rule.targets.length === 1;
          setMode(isIndividualService ? "services" : "custom");
          setName(rule.name);
          setEnabled(rule.enabled);
          setSelectedServiceIds(serviceTargets.map((target) => target.id));
          setCustomTargets(
            isIndividualService
              ? []
              : rule.targets.map(({ kind, id: targetId }) => ({ kind, id: targetId })),
          );
          setScheduleEnabled(rule.scheduleEnabled);
          setQuotaEnabled(rule.quotaEnabled);
          setDays(rule.days);
        }
      })
      .catch((caught: unknown) => {
        if (active) setError(caught instanceof Error ? caught.message : "Falha ao carregar a regra");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id, requestedService]);

  const selectedSet = useMemo(() => new Set(selectedServiceIds), [selectedServiceIds]);
  const visibleServices = useMemo(
    () =>
      catalog.services.map((service) => {
        if (service.configuredRuleId !== id) return service;
        const { configuredRuleId: _configuredRuleId, ...currentService } = service;
        return currentService;
      }),
    [catalog.services, id],
  );
  const selectedNames = selectedServiceIds
    .map((serviceId) => catalog.services.find((service) => service.id === serviceId)?.name ?? serviceId)
    .join(" + ");
  const hasCategory = customTargets.some((target) => target.kind === "category");

  function toggleService(serviceId: string) {
    if (id) {
      setSelectedServiceIds([serviceId]);
      const service = catalog.services.find((item) => item.id === serviceId);
      if (service) setName(service.name);
      return;
    }
    setSelectedServiceIds((current) =>
      current.includes(serviceId)
        ? current.filter((item) => item !== serviceId)
        : current.length < 50
          ? [...current, serviceId]
          : current,
    );
  }

  function toggleCustomTarget(target: Target) {
    setCustomTargets((current) =>
      current.some((item) => item.kind === target.kind && item.id === target.id)
        ? current.filter((item) => !(item.kind === target.kind && item.id === target.id))
        : [...current, target],
    );
  }

  function addDomain() {
    const value = domain.trim();
    if (!value) return;
    toggleCustomTarget({ kind: "domain", id: value });
    setDomain("");
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError("");
    try {
      if (mode === "services" && !id) {
        await api<{ rules: Rule[] }>("/api/rules/bulk", {
          method: "POST",
          body: JSON.stringify(
            buildBulkPayload(
              { enabled, scheduleEnabled, quotaEnabled, days },
              selectedServiceIds,
            ),
          ),
        });
      } else {
        const targets: Target[] =
          mode === "services"
            ? selectedServiceIds.map((serviceId) => ({ kind: "service", id: serviceId }))
            : customTargets;
        const body = {
          name:
            name.trim() ||
            (mode === "services"
              ? catalog.services.find((service) => service.id === selectedServiceIds[0])?.name
              : undefined),
          enabled,
          scheduleEnabled,
          quotaEnabled: quotaEnabled && !hasCategory,
          targets,
          days: days.map((day) => ({
            ...day,
            quotaMinutes: quotaEnabled && !hasCategory ? (day.quotaMinutes ?? 60) : null,
            windows: scheduleEnabled ? day.windows : [],
          })),
        };
        await api(id ? `/api/rules/${id}` : "/api/rules", {
          method: id ? "PUT" : "POST",
          body: JSON.stringify(body),
        });
      }
      navigate("/regras");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível salvar");
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) return <div className="app-loading">Carregando serviços…</div>;

  return (
    <div className="page editor">
      <header className="page-head editor-head">
        <div>
          <p className="eyebrow">REGRA {id ? "EXISTENTE" : "NOVA"}</p>
          <h1>{id ? "Editar limite" : "Criar limites"}</h1>
          {step > 1 && mode === "services" && selectedNames && (
            <p className="selected-summary">{selectedNames}</p>
          )}
        </div>
        <div className="steps" aria-label="Etapas do editor">
          <span className={step === 1 ? "active" : ""}>1 Serviços</span>
          <span className={step === 2 ? "active" : ""}>2 Agenda</span>
          <span className={step === 3 ? "active" : ""}>3 Tempo</span>
        </div>
      </header>
      <form onSubmit={save}>
        {step === 1 && mode === "services" && (
          <section className="form-card catalog-card">
            <div className="section-intro">
              <div>
                <h2>{id ? "Qual serviço esta regra controla?" : "Escolha os serviços"}</h2>
                <p>
                  {id
                    ? "Escolha um serviço. Salvar atualizará o funcionamento desta regra."
                    : "Cada seleção criará uma regra independente com a mesma configuração inicial."}
                </p>
              </div>
              <button type="button" className="quiet" onClick={() => setMode("custom")}>
                Usar categoria ou domínio
              </button>
            </div>
            {id && (
              <label className="rule-name-field">
                Nome da regra
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  minLength={2}
                  maxLength={80}
                  required
                />
              </label>
            )}
            <ServiceCatalog
              services={visibleServices}
              selectedIds={selectedSet}
              onToggle={toggleService}
              onEditExisting={(ruleId) => navigate(`/regras/${ruleId}`)}
              onContinue={() => setStep(2)}
            />
          </section>
        )}

        {step === 1 && mode === "custom" && (
          <section className="form-card">
            <div className="section-intro">
              <div>
                <h2>Categoria ou domínio</h2>
                <p>Use esta opção para controles amplos ou um grupo de domínios próprios.</p>
              </div>
              {!id && (
                <button type="button" className="quiet" onClick={() => setMode("services")}>
                  Escolher serviços conhecidos
                </button>
              )}
            </div>
            <label>
              Nome da regra
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Ex.: Sites de estudo"
                required
                minLength={2}
                maxLength={80}
              />
            </label>
            <h3>Categorias amplas</h3>
            <div className="choice-grid compact">
              {catalog.categories.map((category) => (
                <button
                  type="button"
                  className={
                    customTargets.some(
                      (target) => target.kind === "category" && target.id === category.id,
                    )
                      ? "choice selected"
                      : "choice"
                  }
                  key={category.id}
                  onClick={() => toggleCustomTarget({ kind: "category", id: category.id })}
                >
                  {category.name}
                </button>
              ))}
            </div>
            <h3>Domínio personalizado</h3>
            <div className="inline">
              <input
                value={domain}
                onChange={(event) => setDomain(event.target.value)}
                placeholder="exemplo.com"
              />
              <button type="button" className="quiet" onClick={addDomain}>
                Adicionar
              </button>
            </div>
            <div className="chips">
              {customTargets.map((target) => (
                <button
                  type="button"
                  key={`${target.kind}:${target.id}`}
                  onClick={() => toggleCustomTarget(target)}
                >
                  {target.id} ×
                </button>
              ))}
            </div>
          </section>
        )}

        {step === 2 && (
          <WeeklyScheduleEditor
            days={days}
            enabled={scheduleEnabled}
            onEnabledChange={setScheduleEnabled}
            onChange={setDays}
          />
        )}

        {step === 3 && (
          <>
            <QuotaEditor
              days={days}
              enabled={quotaEnabled}
              disabled={hasCategory}
              onEnabledChange={setQuotaEnabled}
              onChange={setDays}
            />
            <label className="check rule-enabled-check">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(event) => setEnabled(event.target.checked)}
              />
              Ativar {id ? "esta regra" : "as novas regras"} ao salvar
            </label>
          </>
        )}

        {error && <div className="error-box" role="alert">{error}</div>}
        {/* Na escolha de serviços o catálogo já tem a própria barra fixa ("Configurar…");
            duas barras fixas se sobrepunham no celular e cobriam esse botão. */}
        <footer
          className={`form-actions editor-actions${step === 1 && mode === "services" ? " editor-actions-static" : ""}`}
        >
          <button
            type="button"
            className="quiet"
            onClick={() => (step === 1 ? navigate("/regras") : setStep((current) => current - 1))}
          >
            {step === 1 ? "Cancelar" : "Voltar"}
          </button>
          {step === 1 && mode === "custom" && (
            <button
              type="button"
              className="primary"
              disabled={!name.trim() || customTargets.length === 0}
              onClick={() => setStep(2)}
            >
              Continuar
            </button>
          )}
          {step === 2 && (
            <button type="button" className="primary" onClick={() => setStep(3)}>
              Continuar
            </button>
          )}
          {step === 3 && (
            <button type="submit" className="primary" disabled={submitting}>
              {submitting ? "Salvando…" : id ? "Atualizar regra" : "Criar regras"}
            </button>
          )}
        </footer>
      </form>
    </div>
  );
}
