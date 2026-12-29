import React, { type ReactNode, useEffect, useRef, useState } from "react";

import { DURATIONS, formatMoment } from "../controls";

export interface Period {
  minutes?: number;
  until?: string;
}

export function BottomSheet({
  label,
  onClose,
  children,
}: {
  label: string;
  onClose(): void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="bottom-sheet"
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="bottom-sheet-body">{children}</div>
    </dialog>
  );
}

function endOfToday(): Date {
  const date = new Date();
  date.setHours(23, 59, 0, 0);
  return date;
}

/** Botões de duração mais o horário exato; compartilhado pelas ações temporárias. */
export function PeriodButtons({
  verb,
  onPick,
}: {
  verb: string;
  onPick(period: Period, suffix: string): void;
}) {
  const [time, setTime] = useState("");
  const until = time ? new Date(time) : null;
  const valid = until !== null && !Number.isNaN(until.getTime()) && until > new Date();
  const untilDate = (date: Date) =>
    onPick({ until: date.toISOString() }, ` até ${formatMoment(date.toISOString()).replace(/^às /, "")}`);
  return (
    <>
      <div className="period-grid">
        {DURATIONS.map(({ minutes, label }) => (
          <button
            type="button"
            key={minutes}
            aria-label={`${verb} por ${label}`}
            onClick={() => onPick({ minutes }, ` por ${label}`)}
          >
            {label}
          </button>
        ))}
        <button type="button" aria-label={`${verb} até o fim do dia`} onClick={() => untilDate(endOfToday())}>
          Hoje
        </button>
      </div>
      <div className="period-until">
        <label>
          <span>Ou até</span>
          <input
            type="datetime-local"
            aria-label={`${verb} até um horário`}
            value={time}
            onChange={(event) => setTime(event.target.value)}
          />
        </label>
        <button type="button" className="quiet" disabled={!valid} onClick={() => until && untilDate(until)}>
          {verb}
        </button>
      </div>
    </>
  );
}

export function DurationPicker({
  title,
  description,
  onClose,
  onPick,
}: {
  title: string;
  description: string;
  onClose(): void;
  onPick(period: Period, suffix: string): void;
}) {
  return (
    <BottomSheet label={title} onClose={onClose}>
      <header className="sheet-head">
        <div>
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
      </header>
      <h3>Por quanto tempo?</h3>
      <PeriodButtons verb="Aplicar" onPick={onPick} />
      <button type="button" className="quiet sheet-close" onClick={onClose}>Cancelar</button>
    </BottomSheet>
  );
}
