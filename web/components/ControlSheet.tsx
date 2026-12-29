import React, { useState } from "react";
import { Link } from "react-router-dom";

import { describeControl } from "../controls";
import type { ControlItem, ControlMode } from "../types";
import { ControlIdentity } from "./ControlRow";
import { BottomSheet, type Period, PeriodButtons } from "./DurationPicker";

interface Props {
  item: ControlItem;
  onClose(): void;
  onAct(mode: ControlMode, period: Period, suffix?: string): void;
}

export function ControlSheet({ item, onClose, onAct }: Props) {
  const blocked = item.state === "blocked";
  const [mode, setMode] = useState<"allow" | "block">(
    blocked && !item.partial ? "allow" : "block",
  );
  const automatic = Boolean(item.rule?.scheduleEnabled || item.rule?.quotaEnabled);
  const serviceBlockers = item.blockedBy.filter((blocker) => blocker.kind === "service");
  const verb = mode === "allow" ? "Liberar" : "Bloquear";
  return (
    <BottomSheet label={`Opções de ${item.name}`} onClose={onClose}>
      <header className="sheet-head">
        <ControlIdentity item={item} size={56} />
        <div>
          <h2>{item.name}</h2>
          <p className={`sheet-state ${item.state}`}>
            {blocked ? "Bloqueado" : "Liberado"} · {describeControl(item)}
          </p>
        </div>
      </header>

      {serviceBlockers.length > 0 && (
        <p className="sheet-note">
          Este item usa os mesmos endereços de {serviceBlockers.map((blocker) => blocker.name).join(" e ")}.
          Liberar aqui também libera {serviceBlockers.length > 1 ? "esses serviços" : "esse serviço"}.
        </p>
      )}
      {(item.rule?.targetCount ?? 0) > 1 && (
        <p className="sheet-note">
          Faz parte da regra “{item.rule!.name}”, com {item.rule!.targetCount} itens. A ação vale para todos eles.
        </p>
      )}
      {item.partial && (
        <p className="sheet-note warn">
          Fechado apenas pela categoria, o que pode deixar partes do serviço abertas. Use “Bloquear
          totalmente” para fechar também o login e os {item.domainCount} domínios do serviço.
        </p>
      )}
      {item.applied === "pending" && (
        <p className="sheet-note" role="status">Aplicando no NextDNS…</p>
      )}
      {blocked && !item.partial && item.totalBlock && item.allowlistConflicts.length === 0 && item.applied === "ok" && (
        <p className="sheet-note good">
          Bloqueio total ativo: {item.domainCount} domínios fechados e nenhum endereço liberado por
          exceção. Vale para quem usa a rede da casa; no 4G/5G o aparelho sai deste controle, e uma
          conexão já aberta pode durar alguns minutos.
        </p>
      )}
      {blocked && !item.totalBlock && item.allowlistConflicts.length > 0 && (
        <p className="sheet-note warn">
          {item.allowlistConflicts.length === 1 ? "Um endereço continua aberto" : `${item.allowlistConflicts.length} endereços continuam abertos`}{" "}
          porque está na lista “Sempre permitidos”: {item.allowlistConflicts.slice(0, 3).join(", ")}
          {item.allowlistConflicts.length > 3 ? "…" : ""}. <Link to="/sites">Ver lista</Link>
        </p>
      )}

      <div className="mode-tabs" role="group" aria-label="Escolha a ação">
        <button type="button" aria-pressed={mode === "allow"} onClick={() => setMode("allow")}>Liberar</button>
        <button type="button" aria-pressed={mode === "block"} onClick={() => setMode("block")}>Bloquear</button>
      </div>
      <h3>{verb} por um tempo</h3>
      <PeriodButtons verb={verb} onPick={(period, suffix) => onAct(mode, period, suffix)} />
      <p className="sheet-hint">
        {mode === "allow"
          ? "Quando o tempo acabar, volta a bloquear sozinho."
          : "Quando o tempo acabar, volta sozinho ao que era antes."}
      </p>

      <div className="sheet-actions">
        <button
          type="button"
          className={`primary${mode === "block" ? " danger-solid" : ""}`}
          onClick={() => onAct(mode, {})}
        >
          {mode === "block" && item.totalBlock ? "Bloquear totalmente até eu mudar" : `${verb} até eu mudar`}
        </button>
        {automatic && item.manual && (
          <button type="button" className="quiet" onClick={() => onAct("auto", {})}>
            Voltar ao horário programado
          </button>
        )}
        {item.rule ? (
          <Link className="quiet button-link" to={`/regras/${item.rule.id}`}>
            {automatic ? "Editar horários e cota" : "Programar horários e cota"}
          </Link>
        ) : (
          <Link
            className="quiet button-link"
            to={item.kind === "service" ? `/regras/nova?servico=${encodeURIComponent(item.id)}` : "/regras/nova"}
          >
            Programar horários e cota
          </Link>
        )}
        <button type="button" className="quiet sheet-close" onClick={onClose}>Fechar</button>
      </div>
    </BottomSheet>
  );
}
