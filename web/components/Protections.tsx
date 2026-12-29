import { useEffect, useState } from "react";

import { api } from "../api";

interface ProtectionState {
  safeSearch: boolean;
  youtubeRestrictedMode: boolean;
  blockBypass: boolean;
}

const OPTIONS: Array<{ id: keyof ProtectionState; name: string; description: string }> = [
  {
    id: "blockBypass",
    name: "Impedir VPN e atalhos",
    description: "Bloqueia VPNs, proxies e outros DNS usados para escapar dos bloqueios.",
  },
  {
    id: "safeSearch",
    name: "Busca segura",
    description: "Filtra resultados explícitos no Google, Bing e outros buscadores.",
  },
  {
    id: "youtubeRestrictedMode",
    name: "YouTube no modo restrito",
    description: "Esconde vídeos adultos e os comentários, sem bloquear o YouTube.",
  },
];

/** Proteções da rede inteira, gravadas direto no perfil NextDNS. */
export function Protections() {
  const [state, setState] = useState<ProtectionState | null>(null);
  const [busy, setBusy] = useState<keyof ProtectionState | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    api<{ protections: ProtectionState | null }>("/api/protections")
      .then((result) => {
        if (!active) return;
        setState(result.protections);
        if (!result.protections) setError("O NextDNS não respondeu; abra esta tela de novo em instantes.");
      })
      .catch((caught: unknown) => {
        if (active) setError(caught instanceof Error ? caught.message : "Falha ao carregar as proteções");
      });
    return () => {
      active = false;
    };
  }, []);

  async function toggle(id: keyof ProtectionState) {
    if (!state || busy) return;
    setBusy(id);
    setError("");
    try {
      const result = await api<{ protections: ProtectionState | null }>("/api/protections", {
        method: "PATCH",
        body: JSON.stringify({ [id]: !state[id] }),
      });
      setState(result.protections ?? { ...state, [id]: !state[id] });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível alterar a proteção");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="control-section protections" aria-labelledby="protections-title">
      <div className="control-section-head">
        <h2 id="protections-title">Proteções da rede</h2>
      </div>
      <ul className="control-list">
        {OPTIONS.map((option) => (
          <li className="control-row" key={option.id}>
            <div className="control-main">
              <span className="control-copy">
                <strong>{option.name}</strong>
                <small>{option.description}</small>
              </span>
            </div>
            <button
              type="button"
              role="switch"
              className="control-switch"
              aria-checked={state?.[option.id] ?? false}
              aria-label={option.name}
              disabled={!state || busy !== null}
              onClick={() => void toggle(option.id)}
            >
              <i aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      {error && <div className="card-error" role="alert">{error}</div>}
    </section>
  );
}
