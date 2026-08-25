import { describe, expect, test } from "vitest";

import {
  buildBulkPayload,
  copyDayConfiguration,
  enableQuotaDefaults,
  partsToQuota,
  quotaToParts,
} from "../../web/rule-form.js";
import type { DayPolicy } from "../../web/types.js";

const days: DayPolicy[] = Array.from({ length: 7 }, (_, index) => ({
  weekday: index + 1,
  quotaMinutes: index === 0 ? 90 : 60,
  windows:
    index === 0
      ? [
          { start: "08:00", end: "10:00" },
          { start: "18:00", end: "20:00" },
        ]
      : [{ start: "18:00", end: "20:00" }],
}));

describe("rule form transformations", () => {
  test("converts quota between total minutes and hour fields", () => {
    expect(quotaToParts(135)).toEqual({ hours: 2, minutes: 15 });
    expect(partsToQuota({ hours: 2, minutes: 15 })).toBe(135);
    expect(partsToQuota({ hours: 24, minutes: 30 })).toBe(1440);
  });

  test("copies multiple windows without sharing array references", () => {
    const copied = copyDayConfiguration(days, 1, [2, 3]);

    expect(copied[1]?.windows).toEqual(days[0]?.windows);
    expect(copied[2]?.windows).toEqual(days[0]?.windows);
    expect(copied[1]?.windows).not.toBe(days[0]?.windows);
    expect(copied[1]?.windows[0]).not.toBe(days[0]?.windows[0]);
  });

  test("builds one template without merging selected service usage", () => {
    expect(
      buildBulkPayload(
        {
          enabled: true,
          scheduleEnabled: true,
          quotaEnabled: true,
          days,
        },
        ["youtube", "netflix"],
      ),
    ).toEqual({
      serviceIds: ["youtube", "netflix"],
      enabled: true,
      scheduleEnabled: true,
      quotaEnabled: true,
      days,
    });
  });

  test("removes windows and quotas when their controls are disabled", () => {
    const payload = buildBulkPayload(
      {
        enabled: true,
        scheduleEnabled: false,
        quotaEnabled: true,
        days,
      },
      ["youtube"],
    );
    expect(payload.days.every((day) => day.windows.length === 0)).toBe(true);
    expect(payload.days[0]?.quotaMinutes).toBe(90);
  });

  test("materializes a one-hour default when quota is enabled after creation", () => {
    const withoutQuota = days.map((day) => ({ ...day, quotaMinutes: null }));

    expect(enableQuotaDefaults(withoutQuota).every((day) => day.quotaMinutes === 60)).toBe(true);
  });
});
