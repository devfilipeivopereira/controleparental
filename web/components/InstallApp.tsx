import { useState } from "react";

import { install, installSteps, platformOf, useInstallState } from "../install";
import * as remember from "../remember";

const DISMISSED_KEY = "tdc:instalar-dispensado";

function Steps() {
  return (
    <ol className="install-steps">
      {installSteps(platformOf(navigator.userAgent)).map((step) => <li key={step}>{step}</li>)}
    </ol>
  );
}

/** Convite na tela inicial do painel, só no celular e até ser dispensado. */
export function InstallBanner() {
  const state = useInstallState();
  const [hidden, setHidden] = useState(() => remember.read(DISMISSED_KEY));
  const [showSteps, setShowSteps] = useState(false);
  if (hidden || state === "running" || state === "installed") return null;
  if (platformOf(navigator.userAgent) === "desktop") return null;
  return (
    <section className="install-banner" aria-label="Instalar o aplicativo">
      <img src="/icons/icon-192.png" width="44" height="44" alt="" />
      <div>
        <strong>Tenha o painel na tela inicial</strong>
        <small>Abre com um toque, em tela cheia.</small>
      </div>
      <div className="install-actions">
        {state === "ready" ? (
          <button type="button" className="primary" onClick={() => void install()}>Instalar</button>
        ) : (
          <button
            type="button"
            className="primary"
            aria-expanded={showSteps}
            onClick={() => setShowSteps((current) => !current)}
          >
            Como instalar
          </button>
        )}
        <button
          type="button"
          className="quiet"
          onClick={() => {
            remember.write(DISMISSED_KEY, true);
            setHidden(true);
          }}
        >
          Agora não
        </button>
      </div>
      {showSteps && state !== "ready" && <Steps />}
    </section>
  );
}

/** Sempre disponível em Ajustes, mesmo depois de dispensar o convite. */
export function InstallSettings() {
  const state = useInstallState();
  return (
    <section className="account-card install-card" aria-labelledby="install-title">
      <div>
        <h2 id="install-title">Aplicativo na tela inicial</h2>
        {state === "running" && <p>Você já está usando o aplicativo instalado neste aparelho.</p>}
        {state === "installed" && <p>Já instalado neste aparelho. Procure “Tempo de Casa” na tela inicial.</p>}
        {state === "ready" && <p>Abre com um toque e em tela cheia, sem a barra do navegador.</p>}
        {state === "manual" && <Steps />}
        {platformOf(navigator.userAgent) === "android" && (
          <p className="install-tip">
            Segure o ícone para ver os atalhos “Hora de estudar”, “Pausar bloqueios” e “Verificar um site”.
          </p>
        )}
      </div>
      {state === "ready" && (
        <button type="button" className="primary" onClick={() => void install()}>Instalar</button>
      )}
    </section>
  );
}
