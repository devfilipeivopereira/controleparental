import { type FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { api } from "../api";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { formatMoment } from "../controls";
import type { ControlRef } from "../types";

interface Diagnosis {
  domain: string;
  verdict: "blocked" | "allowed" | "unknown";
  causes: Array<{ label: string; control: (ControlRef & { name: string }) | null }>;
  allowedBy: string | null;
  recent: Array<{ at: string; domain: string; status: string; reasons: string[] }>;
}
interface BlockedDomain { domain: string; count: number; lastAt: string; reasons: string[] }
interface AllowedDomain { domain: string; active: boolean; managed: "exception" | "suspended" | null }

const VERDICTS = {
  blocked: "Está bloqueado",
  allowed: "Está liberado",
  unknown: "Nenhum bloqueio encontrado",
} as const;

export function Sites() {
  const [searchParams] = useSearchParams();
  const [domain, setDomain] = useState(searchParams.get("dominio") ?? "");
  const [diagnosis, setDiagnosis] = useState<Diagnosis | null>(null);
  const [blocked, setBlocked] = useState<BlockedDomain[] | null>(null);
  const [allowed, setAllowed] = useState<AllowedDomain[] | null>(null);
  const [filter, setFilter] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const loadBlocked = useCallback(async () => {
    setBlocked((await api<{ items: BlockedDomain[] }>("/api/blocked-recent")).items);
  }, []);
  useEffect(() => {
    const report = (caught: unknown) =>
      setError(caught instanceof Error ? caught.message : "Falha ao carregar");
    loadBlocked().catch(report);
    api<{ items: AllowedDomain[] }>("/api/allowlist").then((result) => setAllowed(result.items), report);
  }, [loadBlocked]);

  async function run(action: () => Promise<string>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      setMessage(await action());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível concluir");
    } finally {
      setBusy(false);
    }
  }

  const diagnose = async (value: string) => {
    const result = await api<Diagnosis>(`/api/diagnose?domain=${encodeURIComponent(value)}`);
    setDiagnosis(result);
    setDomain(result.domain);
    return "";
  };
  const allow = (value: string) =>
    run(async () => {
      const result = await api<{ domain: string; items: AllowedDomain[] }>("/api/allowlist", {
        method: "POST",
        body: JSON.stringify({ domain: value }),
      });
      setAllowed(result.items);
      if (diagnosis) await diagnose(diagnosis.domain);
      return `${result.domain} agora é sempre permitido.`;
    });
  const control = (ref: ControlRef & { name: string }, mode: "allow" | "block") =>
    run(async () => {
      await api("/api/controls/apply", {
        method: "POST",
        timeoutMs: 30_000,
        body: JSON.stringify({ items: [{ kind: ref.kind, id: ref.id }], mode }),
      });
      if (diagnosis) await diagnose(diagnosis.domain);
      return `${ref.name} ${mode === "allow" ? "liberado" : "bloqueado"}.`;
    });
  const remove = (value: string) =>
    run(async () => {
      const result = await api<{ items: AllowedDomain[] }>(`/api/allowlist/${encodeURIComponent(value)}`, {
        method: "DELETE",
      });
      setAllowed(result.items);
      setRemoving(null);
      return `${value} saiu da lista de permitidos.`;
    });

  const visibleAllowed = useMemo(
    () => (allowed ?? []).filter((item) => item.domain.includes(filter.trim().toLowerCase())),
    [allowed, filter],
  );

  return (
    <div className="page sites-page">
      <header className="controls-head">
        <div>
          <h1>Sites e diagnóstico</h1>
          <p className="muted">Descubra por que algo não abre e resolva aqui mesmo.</p>
        </div>
      </header>

      <form
        className="diagnose-form"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          if (domain.trim()) void run(() => diagnose(domain.trim()));
        }}
      >
        <label>
          <span>Endereço do site</span>
          <input
            value={domain}
            onChange={(event) => setDomain(event.target.value)}
            placeholder="exemplo.com"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            inputMode="url"
          />
        </label>
        <button type="submit" className="primary" disabled={busy || !domain.trim()}>Verificar</button>
      </form>
      {message && <div className="notice" role="status">{message}</div>}
      {error && <div className="error-box" role="alert">{error}</div>}

      {diagnosis && (
        <section className={`diagnosis ${diagnosis.verdict}`} aria-label={`Diagnóstico de ${diagnosis.domain}`}>
          <h2>{diagnosis.domain}</h2>
          <p className="diagnosis-verdict">{VERDICTS[diagnosis.verdict]}</p>
          {diagnosis.allowedBy && <p>Está na lista de sempre permitidos ({diagnosis.allowedBy}).</p>}
          {diagnosis.causes.length > 0 && (
            <ul className="cause-list">
              {diagnosis.causes.map((cause) => (
                <li key={cause.label}>
                  <span>Bloqueado por <strong>{cause.label}</strong></span>
                  {cause.control && (
                    <button type="button" className="quiet" disabled={busy} onClick={() => void control(cause.control!, "allow")}>
                      Liberar {cause.control.name}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          <div className="diagnosis-actions">
            {diagnosis.verdict !== "allowed" && (
              <button type="button" className="primary" disabled={busy} onClick={() => void allow(diagnosis.domain)}>
                Permitir só este site
              </button>
            )}
            {diagnosis.verdict !== "blocked" && !diagnosis.allowedBy && (
              <button
                type="button"
                className="primary danger-solid"
                disabled={busy}
                onClick={() => void control({ kind: "domain", id: diagnosis.domain, name: diagnosis.domain }, "block")}
              >
                Bloquear este site
              </button>
            )}
          </div>
          {diagnosis.recent.length > 0 && (
            <details>
              <summary>Últimas consultas</summary>
              <ul className="log-list">
                {diagnosis.recent.map((entry, index) => (
                  <li key={`${entry.at}-${index}`}>
                    <span>{entry.domain}</span>
                    <small>
                      {entry.status === "blocked" ? `Bloqueado: ${entry.reasons.join(", ")}` : "Abriu"} · {formatMoment(entry.at)}
                    </small>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}

      <section className="control-section" aria-labelledby="recent-title">
        <div className="control-section-head">
          <h2 id="recent-title">Bloqueados há pouco</h2>
          <div className="group-actions">
            <button type="button" disabled={busy} onClick={() => void run(async () => { await loadBlocked(); return ""; })}>
              Atualizar
            </button>
          </div>
        </div>
        {blocked?.length === 0 && <p className="controls-empty">Nenhum bloqueio recente.</p>}
        <ul className="site-list">
          {(blocked ?? []).map((entry) => (
            <li key={entry.domain}>
              <span>
                <strong>{entry.domain}</strong>
                <small>{entry.reasons.join(", ")} · {entry.count}× · {formatMoment(entry.lastAt)}</small>
              </span>
              <button
                type="button"
                className="quiet"
                disabled={busy}
                aria-label={`Verificar ${entry.domain}`}
                onClick={() => {
                  window.scrollTo({ top: 0 });
                  void run(() => diagnose(entry.domain));
                }}
              >
                Verificar
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="control-section" aria-labelledby="allowed-title">
        <div className="control-section-head">
          <h2 id="allowed-title">Sempre permitidos {allowed ? `(${allowed.length})` : ""}</h2>
        </div>
        <p className="muted">Têm prioridade sobre qualquer bloqueio, inclusive o de categorias.</p>
        {(allowed?.length ?? 0) > 8 && (
          <label className="search-field">
            <span className="sr-only">Filtrar permitidos</span>
            <input type="search" value={filter} placeholder="Filtrar permitidos" onChange={(event) => setFilter(event.target.value)} />
          </label>
        )}
        <ul className="site-list">
          {visibleAllowed.map((item) => (
            <li key={item.domain}>
              <span>
                <strong>{item.domain}</strong>
                {item.managed === "suspended" && <small>Suspenso enquanto durar o bloqueio total</small>}
                {item.managed === "exception" && <small>Liberado junto com um serviço</small>}
                {!item.managed && !item.active && <small>Desativado no NextDNS</small>}
              </span>
              {!item.managed && (
                <button type="button" className="quiet danger" disabled={busy} aria-label={`Remover ${item.domain}`} onClick={() => setRemoving(item.domain)}>
                  Remover
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
      <ConfirmDialog
        open={removing !== null}
        title={`Remover ${removing ?? ""}?`}
        description="O endereço volta a seguir os bloqueios normais da rede."
        confirmLabel="Remover"
        busyLabel="Removendo…"
        busy={busy}
        onCancel={() => setRemoving(null)}
        onConfirm={() => removing && void remove(removing)}
      />
    </div>
  );
}
