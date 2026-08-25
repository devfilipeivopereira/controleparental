import { describe, expect, test } from "vitest";

import * as ruleSchema from "../../src/domain/rule-schema.js";

const sevenDays = Array.from({ length: 7 }, (_, index) => ({
  weekday: index + 1,
  quotaMinutes: null,
  windows: [{ start: "18:00", end: "20:00" }],
}));

const validBatch = {
  serviceIds: ["youtube"],
  enabled: true,
  scheduleEnabled: true,
  quotaEnabled: false,
  days: sevenDays,
};

function parser(): (input: unknown) => {
  serviceIds: string[];
  enabled: boolean;
  scheduleEnabled: boolean;
  quotaEnabled: boolean;
  days: typeof sevenDays;
} {
  const candidate = (ruleSchema as Record<string, unknown>).parseBulkServiceRuleInput;
  expect(candidate).toBeTypeOf("function");
  return candidate as ReturnType<typeof parser>;
}

describe("bulk service rule schema", () => {
  test("normalizes a valid batch with independent service ids", () => {
    const parsed = parser()({
      ...validBatch,
      serviceIds: [" YouTube ", "NETFLIX"],
    });

    expect(parsed.serviceIds).toEqual(["youtube", "netflix"]);
  });

  test("rejects duplicate service ids after normalization", () => {
    expect(() =>
      parser()({ ...validBatch, serviceIds: ["YouTube", " youtube "] }),
    ).toThrow("duplicados");
  });

  test("requires at least one and at most fifty services", () => {
    expect(() => parser()({ ...validBatch, serviceIds: [] })).toThrow("serviço");
    expect(() =>
      parser()({
        ...validBatch,
        serviceIds: Array.from({ length: 51 }, (_, index) => `service-${index}`),
      }),
    ).toThrow("50");
  });

  test("reuses weekly schedule and quota validation", () => {
    expect(() =>
      parser()({
        ...validBatch,
        scheduleEnabled: false,
        quotaEnabled: false,
      }),
    ).toThrow("agenda ou cota");
    expect(() =>
      parser()({
        ...validBatch,
        scheduleEnabled: false,
        quotaEnabled: true,
      }),
    ).toThrow("cota para os sete dias");
  });
});
