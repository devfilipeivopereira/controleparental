import { useState } from "react";
import { Link } from "react-router-dom";

import { api } from "../api";
import type { CatalogService, Rule, RuleStatus } from "../types";
import { ConfirmDialog } from "./ConfirmDialog";
import { ServiceLogo } from "./ServiceLogo";

const reasons: Record<string, string> = {
  allowed: "Dentro dos limites",
  disabled: "Regra desativada",
  override_allow: "Liberação temporária",
  override_block: "Bloqueio temporário",
  always_blocked: "Bloqueio contínuo",
  logs_degraded: "Logs indisponíveis",
  outside_schedule: "Fora do horário",
  quota_exhausted: "Cota esgotada",
};

function statePresentation(status: RuleStatus) {
  if (status.appliedState === "pending") return { label: "Aplicando", className: "pending" };
  if (status.reason === "disabled") return { label: "Desativada", className: "disabled" };
  return status.decision === "allowed"
    ? { label: "Liberado", className: "allowed" }
    : { label: "Bloqueado", className: "blocked" };
}

function targetInitial(rule: Rule): string {
  return (rule.name.trim()[0] || "R").toLocaleUpperCase("pt-BR");
}

interface Props {
  rule: Rule;
  status: RuleStatus;
  service?: CatalogService;
  onRefresh(): Promise<void>;
}

export function RuleCard({ rule, status, service, onRefresh }: Props) {
  const [duration, setDuration] = useState("30");
  const [until, setUntil] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState("");
  const state = statePresentation(status);
  const percentage = status.limitMinutes
    ? Math.min(100, (status.usedMinutes / status.limitMinutes) * 100)
    : 0;
  const hasOverride = [rule.override, ...(rule.override?.resume ?? [])].some(
    (entry) => entry && new Date(entry.expiresAt) > new Date(),
  );
  const expiresAt =
    duration === "until"
      ? new Date(until)
      : new Date(Date.now() + Number(duration) * 60_000);
  const valid = !Number.isNaN(expiresAt.getTime()) && expiresAt > new Date();
  const suffix = duration === "until" ? "até o horário" : `${duration} min`;

  async function run(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
      await onRefresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível atualizar a regra");
    } finally {
      setBusy(false);
    }
  }

  function apply(mode: "allow" | "block") {
    if (!valid) return;
    void run(() =>
      api(`/api/rules/${rule.id}/override`, {
        method: "POST",
        body: JSON.stringify({ mode, expiresAt: expiresAt.toISOString() }),
      }),
    );
  }

  async function deleteRule() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/rules/${rule.id}`, { method: "DELETE" });
      await onRefresh();
      setConfirmingDelete(false);
    } catch (caught) {
      setConfirmingDelete(false);
      setError(caught instanceof Error ? caught.message : "Não foi possível excluir a regra");
    } finally {
      setBusy(false);
    }
  }

  return (
    <article
      className={`rule-card rule-card-${state.className}`}
      aria-label={`Regra ${status.name}`}
    >
      <div className="rule-card-head">
        <div className="rule-identity">
          {service ? (
            <ServiceLogo service={service} size={48} />
          ) : (
            <span className="rule-target-mark" aria-hidden="true">{targetInitial(rule)}</span>
          )}
          <div>
            <h2>{status.name}</h2>
            <p className="reason">{reasons[status.reason] ?? status.reason}</p>
          </div>
        </div>
        <div className="rule-card-state">
          <span className={`state-pill ${state.className}`}>{state.label}</span>
          <div className="rule-card-links">
            <Link to={`/regras/${rule.id}`} aria-label={`Editar ${status.name}`}>Editar</Link>
            <button
              type="button"
              className="rule-delete"
              aria-label={`Excluir ${status.name}`}
              disabled={busy}
              onClick={() => setConfirmingDelete(true)}
            >
              Excluir
            </button>
          </div>
        </div>
      </div>

      {status.limitMinutes !== null ? (
        <div className="usage-block">
          <div className="usage">
            <strong>{status.usedMinutes} min</strong>
            <span>de {status.limitMinutes} min hoje</span>
          </div>
          <div
            className="meter"
            role="progressbar"
            aria-label={`Uso de ${status.name}`}
            aria-valuemin={0}
            aria-valuemax={status.limitMinutes}
            aria-valuenow={status.usedMinutes}
          >
            <i style={{ width: `${percentage}%` }} />
          </div>
        </div>
      ) : (
        <div className="schedule-only">
          {rule.scheduleEnabled ? "Controle por horário" : "Bloqueio contínuo"}
        </div>
      )}

      {status.nextTransitionAt && (
        <p className="next-transition">
          Próxima mudança {new Date(status.nextTransitionAt).toLocaleString("pt-BR", {
            weekday: "short",
            hour: "2-digit",
            minute: "2-digit",
          })}
        </p>
      )}
      {!service && (
        <div className="target-list">
          {rule.targets.map((target) => (
            <span key={`${target.kind}:${target.id}`}>{target.id}</span>
          ))}
        </div>
      )}

      <div className="override-actions">
        <label>
          <span>Duração da ação rápida</span>
          <select
            aria-label={`Duração da exceção de ${status.name}`}
            value={duration}
            onChange={(event) => setDuration(event.target.value)}
          >
            <option value="15">15 minutos</option>
            <option value="30">30 minutos</option>
            <option value="60">60 minutos</option>
            <option value="until">Até um horário</option>
          </select>
        </label>
        {duration === "until" && (
          <input
            aria-label={`Horário final da exceção de ${status.name}`}
            type="datetime-local"
            value={until}
            onChange={(event) => setUntil(event.target.value)}
          />
        )}
        <div className="override-buttons">
          <button className="quiet" disabled={!valid || busy} onClick={() => apply("allow")}>
            Liberar {suffix}
          </button>
          <button
            className="quiet danger"
            disabled={!valid || busy}
            onClick={() => apply("block")}
          >
            Bloquear {suffix}
          </button>
        </div>
        {rule.override && hasOverride && new Date(rule.override.expiresAt).getFullYear() >= 2090 && (
          <p className="next-transition">
            {rule.override.mode === "allow" ? "Liberado" : "Bloqueado"} até você mudar.
          </p>
        )}
        {hasOverride && (
          <button
            className="override-clear"
            disabled={busy}
            onClick={() => void run(() => api(`/api/rules/${rule.id}/override`, { method: "DELETE" }))}
          >
            Voltar à programação
          </button>
        )}
        {error && <div className="card-error" role="alert">{error}</div>}
      </div>
      <ConfirmDialog
        open={confirmingDelete}
        title={`Excluir regra ${status.name}?`}
        description="O bloqueio será removido e os alvos serão liberados no próximo ciclo de sincronização."
        confirmLabel="Excluir regra"
        busyLabel="Excluindo…"
        busy={busy}
        onCancel={() => setConfirmingDelete(false)}
        onConfirm={() => void deleteRule()}
      />
    </article>
  );
}
