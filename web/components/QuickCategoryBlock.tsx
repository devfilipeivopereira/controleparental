import React, { useMemo, useState } from "react";

import { api } from "../api";
import {
  buildQuickCategoryRule,
  indexConfiguredCategories,
} from "../category-actions";
import type { Catalog, Rule } from "../types";

interface Props {
  categories: Catalog["categories"];
  rules: Rule[];
  loadError?: string;
  onRefresh(): Promise<void>;
  onManage(ruleId: string): void;
}

export function QuickCategoryBlock({
  categories,
  rules,
  loadError,
  onRefresh,
  onManage,
}: Props) {
  const configured = useMemo(() => indexConfiguredCategories(rules), [rules]);
  const [busyCategoryId, setBusyCategoryId] = useState<string | null>(null);
  const [error, setError] = useState("");

  async function selectCategory(category: Catalog["categories"][number]) {
    const ruleId = configured.get(category.id);
    if (ruleId) {
      onManage(ruleId);
      return;
    }
    if (busyCategoryId) return;

    setBusyCategoryId(category.id);
    setError("");
    try {
      await api("/api/rules", {
        method: "POST",
        body: JSON.stringify(buildQuickCategoryRule(category)),
      });
      await onRefresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível bloquear a categoria");
      try {
        await onRefresh();
      } catch {
        // Mantém a mensagem da ação original quando a recarga também falha.
      }
    } finally {
      setBusyCategoryId(null);
    }
  }

  return (
    <section className="quick-category-panel" aria-labelledby="quick-category-title">
      <div className="quick-category-head">
        <div>
          <p className="eyebrow">UM TOQUE</p>
          <h2 id="quick-category-title">Bloqueio rápido de categorias</h2>
        </div>
        <p>Bloqueie agora e ajuste os horários depois.</p>
      </div>

      {categories.length > 0 ? (
        <div className="quick-category-list">
          {categories.map((category) => {
            const ruleId = configured.get(category.id);
            const busy = busyCategoryId === category.id;
            const action = ruleId ? "Gerenciar" : busy ? "Bloqueando…" : "Bloquear";
            return (
              <button
                type="button"
                key={category.id}
                className={`quick-category-button${ruleId ? " configured" : ""}`}
                aria-label={`${ruleId ? "Gerenciar" : busy ? "Bloqueando" : "Bloquear"} categoria ${category.name}`}
                disabled={Boolean(busyCategoryId) && !ruleId}
                onClick={() => void selectCategory(category)}
              >
                <span className="quick-category-mark" aria-hidden="true">
                  {category.name.slice(0, 1).toLocaleUpperCase("pt-BR")}
                </span>
                <span>
                  <strong>{category.name}</strong>
                  <small>{action}</small>
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <p className="quick-category-empty">{loadError || "Carregando categorias…"}</p>
      )}

      {(error || (loadError && categories.length > 0)) && (
        <div className="card-error" role="alert">{error || loadError}</div>
      )}
    </section>
  );
}
