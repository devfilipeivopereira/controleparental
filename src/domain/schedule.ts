import { getLocalTimeParts } from "./time.js";

export interface ClockWindowInput {
  weekday: number;
  start: string;
  end: string;
}

export interface WeeklyWindow {
  weekday: number;
  startMinute: number;
  endMinute: number;
}

const CLOCK_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function parseClock(value: string): number {
  const match = CLOCK_PATTERN.exec(value);
  if (!match) {
    throw new Error("Horário inválido; use HH:mm");
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

export function expandWeeklyWindow(input: ClockWindowInput): WeeklyWindow[] {
  if (!Number.isInteger(input.weekday) || input.weekday < 1 || input.weekday > 7) {
    throw new Error("Dia da semana inválido");
  }
  const startMinute = parseClock(input.start);
  const endMinute = parseClock(input.end);
  if (startMinute === endMinute) {
    throw new Error("O início e fim não podem ser iguais");
  }
  if (startMinute < endMinute) {
    return [{ weekday: input.weekday, startMinute, endMinute }];
  }

  return [
    { weekday: input.weekday, startMinute, endMinute: 1440 },
    { weekday: input.weekday === 7 ? 1 : input.weekday + 1, startMinute: 0, endMinute },
  ];
}

export function isWithinSchedule(
  date: Date,
  timezone: string,
  windows: WeeklyWindow[],
): boolean {
  const local = getLocalTimeParts(date, timezone);
  return windows.some(
    (window) =>
      window.weekday === local.weekday &&
      local.minute >= window.startMinute &&
      local.minute < window.endMinute,
  );
}
