import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { api } from "../api";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { ControlRow } from "../components/ControlRow";
import { ControlSheet } from "../components/ControlSheet";
import { DurationPicker } from "../components/DurationPicker";
import { InstallBanner } from "../components/InstallApp";
import {
  controlKey,
  filterControls,
  GROUP_LABELS,
  GROUP_ORDER,
  groupTargets,
  releaseTargets,
  type StateFilter,
} from "../controls";
import type {
  ControlItem,
  ControlMode,
  ControlRef,
  ControlSnapshot,
  ControlsPayload,
  ServiceGroup,
} from "../types";

export interface ActionPeriod {
  minutes?: number;
  until?: string;
}

interface Toast {
  id: number;
  message: string;
  hint?: string;
  tone: "ok" | "error";
  undo?: ControlSnapshot[];
}

interface Confirmation {
  title: string;
  description: string;
  confirmLabel: string;
  run(): void;
}

const STATE_FILTERS: Array<{ id: StateFilter; label: string }> = [
  { id: "all", label: "Todos" },
  { id: "blocked", label: "Bloqueados" },
  { id: "allowed", label: "Liberados" },
  { id: "temporary", label: "Temporários" },
];
const STUDY_CATEGORIES = ["social-networks", "gaming", "video-streaming"];
const CACHE_HINT =
  "Se o aparelho ainda mostrar bloqueado, feche e abra o app ou ligue e desligue o modo avião.";

export function Controls() {
  const [data, setData] = useState<ControlsPayload | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [stateFilter, setStateFilter] = useState<StateFilter>("all");
  const [group, setGroup] = useState<ServiceGroup | "all">("all");
  const [optimistic, setOptimistic] = useState<Map<string, "blocked" | "allowed">>(new Map());
  const [sheetKey, setSheetKey] = useState<string | null>(null);
  const [preset, setPreset] = useState<"study" | "release" | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const inFlight = useRef(0);
  const [params, setParams] = useSearchParams();

  // Atalhos do ícone no Android. Só abrem a escolha do tempo; nada muda sem um toque.
  const shortcut = params.get("acao");
  useEffect(() => {
    if (!shortcut) return;
    if (shortcut === "estudar") setPreset("study");
    else if (shortcut === "pausar") setPreset("release");
    setParams({}, { replace: true });
  }, [shortcut, setParams]);

  const load = useCallback(async () => {
    try {
      const payload = await api<ControlsPayload>("/api/controls");
      // Uma leitura iniciada antes de um toque não pode sobrescrever o resultado dele.
      if (inFlight.current === 0) setData(payload);
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Falha ao carregar");
    }
  }, []);

  useEffect(() => {
    void load();
    const refreshIfVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    const timer = window.setInterval(refreshIfVisible, 60_000);
    document.addEventListener("visibilitychange", refreshIfVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshIfVisible);
    };
  }, [load]);

  const pendingPolls = useRef(0);
  const unsettled = Boolean(data?.items.some((item) => item.applied !== "ok"));
  useEffect(() => {
    if (!unsettled) {
      pendingPolls.current = 0;
      return;
    }
    if (pendingPolls.current >= 30) return;
    const timer = window.setTimeout(() => {
      pendingPolls.current += 1;
      if (document.visibilityState === "visible") void load();
    }, 3_000);
    return () => window.clearTimeout(timer);
  }, [unsettled, data, load]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), toast.undo ? 9_000 : 6_000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const items = useMemo(
    () =>
      (data?.items ?? []).map((item): ControlItem => {
        const state = optimistic.get(controlKey(item));
        return state ? { ...item, state, applied: "pending" } : item;
      }),
    [data?.items, optimistic],
  );
  const sheetItem = items.find((item) => controlKey(item) === sheetKey) ?? null;
  const visible = useMemo(
    () => filterControls(items, query, stateFilter, group),
    [items, query, stateFilter, group],
  );
  const counts = useMemo(
    () => ({
      all: items.length,
      blocked: items.filter((item) => item.state === "blocked").length,
      allowed: items.filter((item) => item.state === "allowed").length,
      temporary: items.filter((item) => item.manual?.until).length,
    }),
    [items],
  );

  const send = useCallback(
    async (refs: ControlRef[], mode: ControlMode, period: ActionPeriod, message: string) => {
      if (refs.length === 0) return;
      const keys = refs.map(controlKey);
      if (mode !== "auto") {
        setOptimistic((current) => {
          const next = new Map(current);
          for (const key of keys) next.set(key, mode === "block" ? "blocked" : "allowed");
          return next;
        });
      }
      setToast(null);
      inFlight.current += 1;
      try {
        const result = await api<ControlsPayload & { undo: ControlSnapshot[] }>("/api/controls/apply", {
          method: "POST",
          timeoutMs: 30_000,
          body: JSON.stringify({ items: refs.map(({ kind, id }) => ({ kind, id })), mode, ...period }),
        });
        setData(result);
        setError("");
        setToast({
          id: Date.now(),
          message,
          tone: "ok",
          ...(mode === "allow" ? { hint: CACHE_HINT } : {}),
          ...(result.undo.length > 0 ? { undo: result.undo } : {}),
        });
      } catch (caught) {
        setToast({
          id: Date.now(),
          message: caught instanceof Error ? caught.message : "Não foi possível aplicar",
          tone: "error",
        });
      } finally {
        inFlight.current -= 1;
        setOptimistic((current) => {
          const next = new Map(current);
          for (const key of keys) next.delete(key);
          return next;
        });
      }
    },
    [],
  );

  async function undo(snapshots: ControlSnapshot[]) {
    setToast(null);
    inFlight.current += 1;
    try {
      setData(
        await api<ControlsPayload>("/api/controls/undo", {
          method: "POST",
          timeoutMs: 30_000,
          body: JSON.stringify({ items: snapshots }),
        }),
      );
      setToast({ id: Date.now(), message: "Desfeito. Tudo voltou como estava.", tone: "ok" });
    } catch (caught) {
      setToast({
        id: Date.now(),
        message: caught instanceof Error ? caught.message : "Não foi possível desfazer",
        tone: "error",
      });
    } finally {
      inFlight.current -= 1;
    }
  }

  function act(item: ControlItem, mode: ControlMode, period: ActionPeriod, suffix = "") {
    setSheetKey(null);
    const refs = mode === "allow" ? releaseTargets(item) : [{ kind: item.kind, id: item.id }];
    const names = refs
      .map((ref) => items.find((candidate) => controlKey(candidate) === controlKey(ref))?.name ?? item.name)
      .join(" e ");
    const verb = mode === "auto" ? "voltou ao automático" : mode === "allow" ? "liberado" : "bloqueado";
    const run = () => void send(refs, mode, period, `${names} ${verb}${suffix}`);
    if (mode === "allow" && item.kind === "category" && item.id === "porn") {
      setConfirmation({
        title: "Liberar conteúdo adulto?",
        description: `Sites adultos vão abrir em todos os aparelhos da rede${suffix || " até você bloquear de novo"}.`,
        confirmLabel: "Liberar mesmo assim",
        run,
      });
      return;
    }
    run();
  }

  function toggle(item: ControlItem) {
    act(item, item.state === "blocked" ? "allow" : "block", {});
  }

  function toggleGroup(id: ServiceGroup, mode: "allow" | "block") {
    const refs = groupTargets(items, id, mode);
    void send(refs, mode, {}, `${GROUP_LABELS[id]}: tudo ${mode === "allow" ? "liberado" : "bloqueado"}`);
  }

  function runPreset(period: ActionPeriod, suffix: string) {
    const kind = preset;
    setPreset(null);
    if (kind === "study") {
      const refs = STUDY_CATEGORIES.map((id) => ({ kind: "category" as const, id }));
      void send(refs, "block", period, `Hora de estudar: redes, jogos e vídeos bloqueados${suffix}`);
    } else if (kind === "release") {
      const refs = items
        .filter(
          (item) =>
            item.state === "blocked" &&
            item.id !== "porn" &&
            item.reason !== "category" &&
            item.reason !== "service",
        )
        .map(({ kind: itemKind, id }) => ({ kind: itemKind, id }));
      void send(refs, "allow", period, `Tudo liberado${suffix}, exceto conteúdo adulto`);
    }
  }

  const renderRows = (rows: ControlItem[]) => (
    <ul className="control-list">
      {rows.map((item) => (
        <ControlRow
          key={controlKey(item)}
          item={item}
          busy={optimistic.has(controlKey(item))}
          onToggle={() => toggle(item)}
          onOpen={() => setSheetKey(controlKey(item))}
        />
      ))}
    </ul>
  );

  const categories = visible.filter((item) => item.kind === "category");
  const domains = visible.filter((item) => item.kind === "domain");
  const syncHealthy = data?.sync.state === "healthy";

  return (
    <div className="page controls-page">
      <header className="controls-head">
        <div>
          <h1>Bloquear e liberar</h1>
          <p className="muted">
            {data
              ? `${counts.blocked} ${counts.blocked === 1 ? "bloqueado" : "bloqueados"} · ${counts.allowed} ${counts.allowed === 1 ? "liberado" : "liberados"}`
              : "Carregando o estado da rede…"}
          </p>
        </div>
        <span className={`sync-chip${syncHealthy ? " ok" : ""}`} hidden={!data}>
          <i aria-hidden="true" />
          {syncHealthy ? "Conectado" : "Sincronizando"}
        </span>
      </header>

      {error && (
        <div className="error-box" role="alert">
          {error} <button type="button" className="link-button" onClick={() => void load()}>Tentar de novo</button>
        </div>
      )}
      {data && !data.remoteAvailable && (
        <div className="notice" role="status">
          O NextDNS não respondeu agora. A lista mostra o último estado conhecido pelo painel.
        </div>
      )}

      <InstallBanner />

      <div className="preset-row">
        <button type="button" className="preset" onClick={() => setPreset("study")}>
          <span aria-hidden="true">📚</span>
          <span><strong>Hora de estudar</strong><small>Fecha redes, jogos e vídeos</small></span>
        </button>
        <button type="button" className="preset" onClick={() => setPreset("release")}>
          <span aria-hidden="true">🔓</span>
          <span><strong>Pausar bloqueios</strong><small>Libera tudo, menos adulto</small></span>
        </button>
      </div>

      <div className="control-tools">
        <label className="search-field">
          <span className="sr-only">Buscar serviço, categoria ou site</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Buscar: YouTube, PlayStation, Roblox…"
            autoComplete="off"
          />
        </label>
        <div className="chip-row" role="group" aria-label="Filtrar por estado">
          {STATE_FILTERS.map((filter) => (
            <button
              type="button"
              key={filter.id}
              className={`chip chip-${filter.id}${stateFilter === filter.id ? " active" : ""}`}
              aria-pressed={stateFilter === filter.id}
              onClick={() => setStateFilter(filter.id)}
            >
              {filter.label} <b>{counts[filter.id]}</b>
            </button>
          ))}
        </div>
        <div className="chip-row" role="group" aria-label="Filtrar por grupo">
          {(["all", ...GROUP_ORDER] as const).map((id) => (
            <button
              type="button"
              key={id}
              className={`chip${group === id ? " active" : ""}`}
              aria-pressed={group === id}
              onClick={() => setGroup(id)}
            >
              {id === "all" ? "Todos os grupos" : GROUP_LABELS[id]}
            </button>
          ))}
        </div>
      </div>

      {!data && !error && <p className="controls-empty">Carregando…</p>}

      {categories.length > 0 && (
        <section className="control-section" aria-labelledby="section-categories">
          <div className="control-section-head">
            <h2 id="section-categories">Categorias inteiras</h2>
          </div>
          {renderRows(categories)}
        </section>
      )}

      {GROUP_ORDER.map((id) => {
        const rows = visible
          .filter((item) => item.kind === "service" && item.group === id)
          .sort((left, right) => left.name.localeCompare(right.name, "pt-BR"));
        if (rows.length === 0) return null;
        const toBlock = groupTargets(items, id, "block");
        const toAllow = groupTargets(items, id, "allow");
        return (
          <section className="control-section" key={id} aria-labelledby={`section-${id}`}>
            <div className="control-section-head">
              <h2 id={`section-${id}`}>{GROUP_LABELS[id]}</h2>
              <div className="group-actions">
                <button
                  type="button"
                  disabled={toBlock.length === 0}
                  aria-label={`Bloquear todos: ${GROUP_LABELS[id]}`}
                  onClick={() => toggleGroup(id, "block")}
                >
                  Bloquear todos
                </button>
                <button
                  type="button"
                  disabled={toAllow.length === 0}
                  aria-label={`Liberar todos: ${GROUP_LABELS[id]}`}
                  onClick={() => toggleGroup(id, "allow")}
                >
                  Liberar todos
                </button>
              </div>
            </div>
            {renderRows(rows)}
          </section>
        );
      })}

      {domains.length > 0 && (
        <section className="control-section" aria-labelledby="section-domains">
          <div className="control-section-head">
            <h2 id="section-domains">Sites avulsos</h2>
          </div>
          {renderRows(domains)}
        </section>
      )}

      {data && visible.length === 0 && (
        <div className="controls-empty">
          <p>Nada encontrado com esses filtros.</p>
          {query.includes(".") && (
            <Link className="primary button-link" to={`/sites?dominio=${encodeURIComponent(query.trim())}`}>
              Verificar ou bloquear {query.trim()}
            </Link>
          )}
        </div>
      )}

      {sheetItem && (
        <ControlSheet
          item={sheetItem}
          onClose={() => setSheetKey(null)}
          onAct={(mode, period, suffix) => act(sheetItem, mode, period, suffix)}
        />
      )}
      {preset && (
        <DurationPicker
          title={preset === "study" ? "Hora de estudar" : "Pausar bloqueios"}
          description={
            preset === "study"
              ? "Bloqueia redes sociais, jogos e vídeos. No fim, cada item volta sozinho ao que era."
              : "Libera tudo, menos conteúdo adulto. No fim, os bloqueios voltam sozinhos."
          }
          onClose={() => setPreset(null)}
          onPick={runPreset}
        />
      )}
      <ConfirmDialog
        open={confirmation !== null}
        title={confirmation?.title ?? ""}
        description={confirmation?.description ?? ""}
        confirmLabel={confirmation?.confirmLabel ?? ""}
        busyLabel="Liberando…"
        busy={false}
        onCancel={() => setConfirmation(null)}
        onConfirm={() => {
          confirmation?.run();
          setConfirmation(null);
        }}
      />
      {toast && (
        <div key={toast.id} className={`toast ${toast.tone}`} role={toast.tone === "error" ? "alert" : "status"}>
          <div>
            <strong>{toast.message}</strong>
            {toast.hint && <small>{toast.hint}</small>}
          </div>
          {toast.undo && (
            <button type="button" onClick={() => void undo(toast.undo!)}>Desfazer</button>
          )}
        </div>
      )}
    </div>
  );
}
