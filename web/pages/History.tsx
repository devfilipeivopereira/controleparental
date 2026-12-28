import { FormEvent, useCallback, useEffect, useState } from "react";

import { api } from "../api";

interface HistoryPayload {
  items: Array<Record<string, unknown>>;
  total: number;
}

export function History() {
  const [data, setData] = useState<HistoryPayload>({ items: [], total: 0 });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (domain = "", status = "") => {
    const query = new URLSearchParams({ limit: "50" });
    if (domain) query.set("domain", domain);
    if (status) query.set("status", status);
    setLoading(true);
    try {
      setData(await api<HistoryPayload>(`/api/history?${query}`));
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível carregar o histórico.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function filter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void load(String(form.get("domain") ?? ""), String(form.get("status") ?? ""));
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">ATIVIDADE DNS CONTROLADA</p>
          <h1>Histórico</h1>
          <p className="muted">Consultas bloqueadas aparecem, mas não consomem cota.</p>
        </div>
      </header>
      <form className="filters" onSubmit={filter}>
        <input name="domain" placeholder="Filtrar domínio" />
        <select name="status">
          <option value="">Todos os estados</option>
          <option value="allowed">Permitido</option>
          <option value="default">Padrão</option>
          <option value="blocked">Bloqueado</option>
        </select>
        <button className="quiet" disabled={loading}>Filtrar</button>
      </form>
      {error && <div className="error-box" role="alert">{error}</div>}
      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>Horário</th><th>Regra</th><th>Domínio</th><th>Estado</th></tr>
          </thead>
          <tbody>
            {data.items.map((item, index) => (
              <tr key={String(item.fingerprint ?? index)}>
                <td>{new Date(String(item.eventAt)).toLocaleString("pt-BR")}</td>
                <td>{String(item.ruleName)}</td>
                <td>{String(item.domain)}</td>
                <td>
                  <span className={`state-pill ${item.status === "blocked" ? "blocked" : "allowed"}`}>
                    {String(item.status)}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {data.items.length === 0 && !error && (
          <div className="empty-row">
            {loading ? "Carregando…" : "Nenhum evento controlado encontrado."}
          </div>
        )}
      </div>
    </div>
  );
}
