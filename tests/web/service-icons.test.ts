import { describe, expect, test } from "vitest";

import {
  initialsForService,
  resolveServiceIcon,
} from "../../web/service-icons.js";

describe("service icon registry", () => {
  test.each([
    "youtube",
    "netflix",
    "tiktok",
    "instagram",
    "whatsapp",
    "roblox",
    "steam",
  ])("resolves a local brand mark for %s", (serviceId) => {
    expect(resolveServiceIcon(serviceId)).toEqual(
      expect.objectContaining({
        path: expect.any(String),
        hex: expect.stringMatching(/^[0-9A-F]{6}$/i),
      }),
    );
  });

  test("uses aliases for renamed services", () => {
    expect(resolveServiceIcon("twitter", "x")).toEqual(resolveServiceIcon("x"));
    expect(resolveServiceIcon("chatgpt", "openai")).toEqual(resolveServiceIcon("openai"));
  });

  test("returns deterministic initials when a brand icon is unavailable", () => {
    expect(initialsForService("Novo Serviço")).toBe("NS");
    expect(initialsForService("9GAG")).toBe("9G");
  });
});
