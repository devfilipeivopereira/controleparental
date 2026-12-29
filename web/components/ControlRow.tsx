import React from "react";

import { describeControl } from "../controls";
import type { ControlItem } from "../types";
import { ControlMark, ServiceLogo } from "./ServiceLogo";

interface Props {
  item: ControlItem;
  busy: boolean;
  onToggle(): void;
  onOpen(): void;
}

export function ControlIdentity({ item, size = 44 }: { item: ControlItem; size?: number }) {
  return item.kind === "service" ? (
    <ServiceLogo service={item} size={size} />
  ) : (
    <ControlMark kind={item.kind} id={item.id} size={size} />
  );
}

export function ControlRow({ item, busy, onToggle, onOpen }: Props) {
  const allowed = item.state === "allowed";
  const label = item.applied === "pending" ? "Aplicando…" : allowed ? "Liberado" : "Bloqueado";
  return (
    <li className={`control-row ${item.state}${item.applied === "ok" ? "" : ` is-${item.applied}`}`}>
      <button type="button" className="control-main" onClick={onOpen} aria-label={`Opções de ${item.name}`}>
        <ControlIdentity item={item} />
        <span className="control-copy">
          <strong>{item.name}</strong>
          <span className="control-state">{label}</span>
          <small>{describeControl(item)}</small>
        </span>
      </button>
      <button
        type="button"
        role="switch"
        className="control-switch"
        aria-checked={allowed}
        aria-label={`Acesso a ${item.name}`}
        disabled={busy}
        onClick={onToggle}
      >
        <i aria-hidden="true" />
      </button>
    </li>
  );
}
