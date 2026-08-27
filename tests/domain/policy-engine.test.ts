import { describe, expect, test } from "vitest";
import { evaluatePolicy, type PolicyRule } from "../../src/domain/policy-engine.js";

const mondayEvening = new Date("2026-08-24T21:30:00Z");
const baseRule: PolicyRule = {
  enabled: true,
  scheduleEnabled: true,
  quotaEnabled: true,
  windows: [{ weekday: 1, startMinute: 1080, endMinute: 1200 }],
  quotaByWeekday: { 1: 60, 2: 60, 3: 60, 4: 60, 5: 60, 6: 120, 7: 120 },
};

describe("policy engine", () => {
  test("blocks continuously when neither schedule nor quota is enabled", () => {
    const result = evaluatePolicy({
      rule: {
        ...baseRule,
        scheduleEnabled: false,
        quotaEnabled: false,
        windows: [],
        quotaByWeekday: {},
      },
      now: mondayEvening,
      timezone: "America/Sao_Paulo",
      usedMinutes: 0,
      logsUnavailableSince: null,
      logFailureGraceMinutes: 30,
      override: null,
    });

    expect(result).toEqual({ blocked: true, reason: "always_blocked" });
  });

  test("applies block override before allow override and normal policy", () => {
    const result = evaluatePolicy({
      rule: baseRule,
      now: mondayEvening,
      timezone: "America/Sao_Paulo",
      usedMinutes: 60,
      logsUnavailableSince: null,
      logFailureGraceMinutes: 30,
      override: { mode: "block", expiresAt: new Date("2026-08-24T22:30:00Z") },
    });
    expect(result).toEqual({ blocked: true, reason: "override_block" });
  });

  test("allows an active temporary release even when quota is exhausted", () => {
    const result = evaluatePolicy({
      rule: baseRule,
      now: mondayEvening,
      timezone: "America/Sao_Paulo",
      usedMinutes: 60,
      logsUnavailableSince: null,
      logFailureGraceMinutes: 30,
      override: { mode: "allow", expiresAt: new Date("2026-08-24T22:30:00Z") },
    });
    expect(result).toEqual({ blocked: false, reason: "override_allow" });
  });

  test("blocks quota rules after the log failure grace period", () => {
    const result = evaluatePolicy({
      rule: baseRule,
      now: mondayEvening,
      timezone: "America/Sao_Paulo",
      usedMinutes: 10,
      logsUnavailableSince: new Date("2026-08-24T20:59:00Z"),
      logFailureGraceMinutes: 30,
      override: null,
    });
    expect(result).toEqual({ blocked: true, reason: "logs_degraded" });
  });

  test("blocks outside the schedule before evaluating remaining quota", () => {
    const result = evaluatePolicy({
      rule: baseRule,
      now: new Date("2026-08-24T20:30:00Z"),
      timezone: "America/Sao_Paulo",
      usedMinutes: 10,
      logsUnavailableSince: null,
      logFailureGraceMinutes: 30,
      override: null,
    });
    expect(result).toEqual({ blocked: true, reason: "outside_schedule" });
  });

  test("allows when schedule, quota and logs are healthy", () => {
    const result = evaluatePolicy({
      rule: baseRule,
      now: mondayEvening,
      timezone: "America/Sao_Paulo",
      usedMinutes: 59,
      logsUnavailableSince: null,
      logFailureGraceMinutes: 30,
      override: null,
    });
    expect(result).toEqual({ blocked: false, reason: "allowed" });
  });

  test("keeps quota rules available during the log failure grace period", () => {
    const result = evaluatePolicy({
      rule: baseRule,
      now: mondayEvening,
      timezone: "America/Sao_Paulo",
      usedMinutes: 10,
      logsUnavailableSince: new Date("2026-08-24T21:10:00Z"),
      logFailureGraceMinutes: 30,
      override: null,
    });
    expect(result).toEqual({ blocked: false, reason: "allowed" });
  });
});
