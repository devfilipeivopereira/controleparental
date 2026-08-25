import { enableQuotaDefaults, partsToQuota, quotaToParts } from "../rule-form";
import type { DayPolicy } from "../types";

const weekdays = [
  "segunda-feira",
  "terça-feira",
  "quarta-feira",
  "quinta-feira",
  "sexta-feira",
  "sábado",
  "domingo",
];

interface Props {
  days: DayPolicy[];
  enabled: boolean;
  disabled?: boolean;
  onEnabledChange(enabled: boolean): void;
  onChange(days: DayPolicy[]): void;
}

export function QuotaEditor({
  days,
  enabled,
  disabled = false,
  onEnabledChange,
  onChange,
}: Props) {
  function update(weekday: number, kind: "hours" | "minutes", value: number) {
    onChange(
      days.map((day) => {
        if (day.weekday !== weekday) return day;
        const parts = quotaToParts(day.quotaMinutes ?? 60);
        return {
          ...day,
          quotaMinutes: partsToQuota({ ...parts, [kind]: value }),
        };
      }),
    );
  }

  function toggle(nextEnabled: boolean) {
    if (nextEnabled) onChange(enableQuotaDefaults(days));
    onEnabledChange(nextEnabled);
  }

  return (
    <section className="form-card quota-editor">
      <div className="switch-row">
        <div>
          <h2>Tempo diário estimado</h2>
          <p>Cada serviço terá sua própria cota; o tempo não é compartilhado.</p>
        </div>
        <label className="switch-control">
          <span className="sr-only">Ativar cota diária</span>
          <input
            type="checkbox"
            checked={enabled && !disabled}
            disabled={disabled}
            onChange={(event) => toggle(event.target.checked)}
          />
        </label>
      </div>
      {disabled && (
        <div className="notice">Categorias amplas aceitam agenda, mas não cota diária.</div>
      )}
      <div className="quota-week">
        {days.map((day, index) => {
          const parts = quotaToParts(day.quotaMinutes ?? 60);
          return (
            <div className="quota-day" key={day.weekday}>
              <strong>{weekdays[index]}</strong>
              <div className="quota-fields">
                <label>
                  <span>Horas</span>
                  <input
                    aria-label={`Horas de ${weekdays[index]}`}
                    type="number"
                    min="0"
                    max="24"
                    inputMode="numeric"
                    value={parts.hours}
                    disabled={!enabled || disabled}
                    onChange={(event) => update(day.weekday, "hours", Number(event.target.value))}
                  />
                </label>
                <label>
                  <span>Minutos</span>
                  <input
                    aria-label={`Minutos de ${weekdays[index]}`}
                    type="number"
                    min="0"
                    max="59"
                    inputMode="numeric"
                    value={parts.minutes}
                    disabled={!enabled || disabled}
                    onChange={(event) => update(day.weekday, "minutes", Number(event.target.value))}
                  />
                </label>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
