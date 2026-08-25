import { useState } from "react";
import type { DayPolicy } from "../types";

const weekdays = [
  "Segunda-feira",
  "Terça-feira",
  "Quarta-feira",
  "Quinta-feira",
  "Sexta-feira",
  "Sábado",
  "Domingo",
];

interface Props {
  days: DayPolicy[];
  enabled: boolean;
  onEnabledChange(enabled: boolean): void;
  onChange(days: DayPolicy[]): void;
}

export function WeeklyScheduleEditor({ days, enabled, onEnabledChange, onChange }: Props) {
  const [activeWeekday, setActiveWeekday] = useState(1);

  function updateDay(weekday: number, update: (day: DayPolicy) => DayPolicy) {
    onChange(days.map((day) => (day.weekday === weekday ? update(day) : day)));
  }

  function updateWindow(
    weekday: number,
    index: number,
    patch: Partial<{ start: string; end: string }>,
  ) {
    updateDay(weekday, (day) => ({
      ...day,
      windows: day.windows.map((window, item) =>
        item === index ? { ...window, ...patch } : window,
      ),
    }));
  }

  function addWindow(weekday: number) {
    updateDay(weekday, (day) => ({
      ...day,
      windows: [...day.windows, { start: "20:30", end: "21:30" }],
    }));
  }

  function duplicateWindow(weekday: number, index: number) {
    updateDay(weekday, (day) => ({
      ...day,
      windows: [
        ...day.windows.slice(0, index + 1),
        { ...day.windows[index]! },
        ...day.windows.slice(index + 1),
      ],
    }));
  }

  function removeWindow(weekday: number, index: number) {
    updateDay(weekday, (day) => ({
      ...day,
      windows: day.windows.filter((_, item) => item !== index),
    }));
  }

  function copyDay(sourceWeekday: number, targetWeekday: number) {
    const source = days.find((day) => day.weekday === sourceWeekday);
    if (!source) return;
    updateDay(targetWeekday, (target) => ({
      ...target,
      windows: source.windows.map((window) => ({ ...window })),
    }));
  }

  return (
    <section className="form-card schedule-editor">
      <div className="switch-row">
        <div>
          <h2>Agenda semanal</h2>
          <p>O acesso fica disponível somente dentro das janelas configuradas.</p>
        </div>
        <label className="switch-control">
          <span className="sr-only">Ativar agenda semanal</span>
          <input
            type="checkbox"
            checked={enabled}
            onChange={(event) => onEnabledChange(event.target.checked)}
          />
        </label>
      </div>
      <div className="weekday-tabs" aria-label="Dia da semana">
        {days.map((day, index) => (
          <button
            type="button"
            key={day.weekday}
            className={activeWeekday === day.weekday ? "active" : ""}
            aria-pressed={activeWeekday === day.weekday}
            onClick={() => setActiveWeekday(day.weekday)}
          >
            {weekdays[index]!.slice(0, 3)}
          </button>
        ))}
      </div>
      <div className="weekly-panels">
        {days.map((day, dayIndex) => (
          <section
            className={`day-panel${activeWeekday === day.weekday ? " active" : ""}`}
            key={day.weekday}
          >
            <header>
              <div>
                <strong>{weekdays[dayIndex]}</strong>
                <small>{day.windows.length} {day.windows.length === 1 ? "janela" : "janelas"}</small>
              </div>
              <details>
                <summary>Copiar horários</summary>
                <div className="copy-day-menu">
                  {days
                    .filter((target) => target.weekday !== day.weekday)
                    .map((target) => (
                      <button
                        type="button"
                        key={target.weekday}
                        onClick={() => copyDay(day.weekday, target.weekday)}
                      >
                        Copiar para {weekdays[target.weekday - 1]}
                      </button>
                    ))}
                </div>
              </details>
            </header>
            <div className="window-list">
              {day.windows.map((window, windowIndex) => (
                <div className="window-row expanded" key={`${day.weekday}-${windowIndex}`}>
                  <label>
                    <span>Início</span>
                    <input
                      aria-label={`Início da janela ${windowIndex + 1} de ${weekdays[dayIndex]}`}
                      type="time"
                      value={window.start}
                      disabled={!enabled}
                      onChange={(event) =>
                        updateWindow(day.weekday, windowIndex, { start: event.target.value })
                      }
                    />
                  </label>
                  <span className="window-separator">até</span>
                  <label>
                    <span>Fim</span>
                    <input
                      aria-label={`Fim da janela ${windowIndex + 1} de ${weekdays[dayIndex]}`}
                      type="time"
                      value={window.end}
                      disabled={!enabled}
                      onChange={(event) =>
                        updateWindow(day.weekday, windowIndex, { end: event.target.value })
                      }
                    />
                  </label>
                  <div className="window-actions">
                    <button
                      type="button"
                      disabled={!enabled}
                      onClick={() => duplicateWindow(day.weekday, windowIndex)}
                      aria-label={`Duplicar janela ${windowIndex + 1} de ${weekdays[dayIndex]}`}
                    >
                      Duplicar
                    </button>
                    <button
                      type="button"
                      disabled={!enabled}
                      onClick={() => removeWindow(day.weekday, windowIndex)}
                      aria-label={`Remover janela ${windowIndex + 1} de ${weekdays[dayIndex]}`}
                    >
                      Remover
                    </button>
                  </div>
                </div>
              ))}
              {day.windows.length === 0 && (
                <p className="day-empty">Sem acesso programado neste dia.</p>
              )}
              <button
                type="button"
                className="add-window"
                disabled={!enabled}
                onClick={() => addWindow(day.weekday)}
              >
                + Adicionar janela
              </button>
            </div>
          </section>
        ))}
      </div>
    </section>
  );
}
