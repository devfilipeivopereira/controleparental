import { getLocalTimeParts } from "./time.js";

export interface ActivityMinute {
  localDate: string;
  minute: number;
}

export function expandActivityWindow(
  eventAt: Date,
  timezone: string,
  windowMinutes = 5,
): ActivityMinute[] {
  if (!Number.isInteger(windowMinutes) || windowMinutes < 1 || windowMinutes > 30) {
    throw new Error("Janela de atividade deve estar entre 1 e 30 minutos");
  }

  return Array.from({ length: windowMinutes }, (_, offset) => {
    const local = getLocalTimeParts(new Date(eventAt.getTime() + offset * 60_000), timezone);
    return { localDate: local.localDate, minute: local.minute };
  });
}

export function uniqueActivityMinutes(
  events: Date[],
  timezone: string,
  windowMinutes = 5,
): ActivityMinute[] {
  const unique = new Map<string, ActivityMinute>();
  for (const event of events) {
    for (const minute of expandActivityWindow(event, timezone, windowMinutes)) {
      unique.set(`${minute.localDate}:${minute.minute}`, minute);
    }
  }
  return [...unique.values()].sort(
    (left, right) => left.localDate.localeCompare(right.localDate) || left.minute - right.minute,
  );
}
