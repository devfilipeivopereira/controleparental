import { describe, expect, test } from "vitest";
import {
  expandWeeklyWindow,
  isWithinSchedule,
  type WeeklyWindow,
} from "../../src/domain/schedule.js";
import { localDateMinuteToDate, startOfLocalDay } from "../../src/domain/time.js";

describe("weekly schedule", () => {
  test("converts a São Paulo wall-clock minute back to the correct instant", () => {
    expect(localDateMinuteToDate("2026-08-24", 18 * 60, "America/Sao_Paulo").toISOString()).toBe(
      "2026-08-24T21:00:00.000Z",
    );
  });

  test("splits an overnight window into the following ISO weekday", () => {
    expect(expandWeeklyWindow({ weekday: 7, start: "22:00", end: "01:00" })).toEqual([
      { weekday: 7, startMinute: 1320, endMinute: 1440 },
      { weekday: 1, startMinute: 0, endMinute: 60 },
    ]);
  });

  test("uses start-inclusive and end-exclusive allowed windows", () => {
    const windows: WeeklyWindow[] = [
      { weekday: 1, startMinute: 1080, endMinute: 1200 },
    ];

    expect(isWithinSchedule(new Date("2026-08-24T21:00:00Z"), "America/Sao_Paulo", windows)).toBe(true);
    expect(isWithinSchedule(new Date("2026-08-24T23:00:00Z"), "America/Sao_Paulo", windows)).toBe(false);
  });

  test("rejects equal start and end times", () => {
    expect(() => expandWeeklyWindow({ weekday: 1, start: "10:00", end: "10:00" })).toThrow(
      "início e fim",
    );
  });

  test("finds local midnight as an absolute instant", () => {
    expect(startOfLocalDay(new Date("2026-08-24T14:00:00Z"), "America/Sao_Paulo").toISOString()).toBe(
      "2026-08-24T03:00:00.000Z",
    );
  });
});
