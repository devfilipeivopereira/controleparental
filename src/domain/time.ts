const WEEKDAYS: Record<string, number> = {
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
  Sun: 7,
};

export interface LocalTimeParts {
  localDate: string;
  minute: number;
  weekday: number;
}

export function getLocalTimeParts(date: Date, timezone: string): LocalTimeParts {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? "";
  const weekday = WEEKDAYS[value("weekday")];
  const hour = Number(value("hour"));
  const minute = Number(value("minute"));

  if (!weekday || !Number.isInteger(hour) || !Number.isInteger(minute)) {
    throw new Error(`Não foi possível calcular o horário em ${timezone}`);
  }

  return {
    localDate: `${value("year")}-${value("month")}-${value("day")}`,
    minute: hour * 60 + minute,
    weekday,
  };
}

export function startOfLocalDay(date: Date, timezone: string): Date {
  const targetDate = getLocalTimeParts(date, timezone).localDate;
  const [year, month, day] = targetDate.split("-").map(Number) as [number, number, number];
  const desiredWallClock = Date.UTC(year, month - 1, day, 0, 0);
  let guess = desiredWallClock;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const local = getLocalTimeParts(new Date(guess), timezone);
    const [localYear, localMonth, localDay] = local.localDate.split("-").map(Number) as [
      number,
      number,
      number,
    ];
    const observedWallClock = Date.UTC(
      localYear,
      localMonth - 1,
      localDay,
      Math.floor(local.minute / 60),
      local.minute % 60,
    );
    const correction = desiredWallClock - observedWallClock;
    guess += correction;
    if (correction === 0) break;
  }
  return new Date(guess);
}

export function localDateMinuteToDate(localDate: string, minute: number, timezone: string): Date {
  const [year, month, day] = localDate.split("-").map(Number) as [number, number, number];
  const normalizedDay = new Date(Date.UTC(year, month - 1, day, 0, minute));
  const targetDate = normalizedDay.toISOString().slice(0, 10);
  const targetMinute = normalizedDay.getUTCHours() * 60 + normalizedDay.getUTCMinutes();
  let guess = normalizedDay.getTime();
  const desiredWallClock = Date.UTC(
    normalizedDay.getUTCFullYear(),
    normalizedDay.getUTCMonth(),
    normalizedDay.getUTCDate(),
    normalizedDay.getUTCHours(),
    normalizedDay.getUTCMinutes(),
  );
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const observed = getLocalTimeParts(new Date(guess), timezone);
    const [oy, om, od] = observed.localDate.split("-").map(Number) as [number, number, number];
    const observedWallClock = Date.UTC(oy, om - 1, od, Math.floor(observed.minute / 60), observed.minute % 60);
    const correction = desiredWallClock - observedWallClock;
    guess += correction;
    if (correction === 0) break;
  }
  const result = new Date(guess);
  const resultParts = getLocalTimeParts(result, timezone);
  if (resultParts.localDate !== targetDate || resultParts.minute !== targetMinute) {
    throw new Error(`Horário local inexistente em ${timezone}: ${targetDate}`);
  }
  return result;
}
