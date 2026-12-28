import { useEffect, useState } from "react";

import { api } from "../api";

export function Audit() {
  const [items, setItems] = useState<Array<Record<string, unknown>>>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api<{ items: Array<Record<string, unknown>> }>("/api/audit?limit=50")
      .then((result) => {
        setItems(result.items);
        setError("");
      })
      .catch((caught: unknown) => {
        setError(caught instanceof Error ? caught.message : "Não foi possível carregar a auditoria.");
      })
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">RASTREABILIDADE</p>
          <h1>Auditoria</h1>
          <p className="muted">Alterações administrativas preservadas por 90 dias.</p>
        </div>
      </header>
      {error && <div className="error-box" role="alert">{error}</div>}
      <div className="timeline">
        {items.map((item, index) => (
          <article key={String(item.id ?? index)}>
            <i />
            <div>
              <strong>{String(item.action)}</strong>
              <p>{String(item.entityType)} · {String(item.entityId ?? "sistema")}</p>
              <small>{new Date(String(item.createdAt)).toLocaleString("pt-BR")}</small>
            </div>
          </article>
        ))}
        {items.length === 0 && !error && (
          <div className="empty-row">
            {loading ? "Carregando…" : "Ainda não há alterações registradas."}
          </div>
        )}
      </div>
    </div>
  );
}
