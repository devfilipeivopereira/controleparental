import { describe, expect, test } from "vitest";
import { domainMatches, normalizeDomain } from "../../src/domain/domain-matcher.js";

describe("domain matcher", () => {
  test("normalizes case, whitespace, trailing dots and international domains", () => {
    expect(normalizeDomain("  YouTube.COM. ")).toBe("youtube.com");
    expect(normalizeDomain("https://Exemplo.com.br/caminho")).toBe("exemplo.com.br");
    expect(normalizeDomain("ação.com.br")).toBe("xn--ao-siap.com.br");
  });

  test("matches a domain and its subdomains without matching lookalikes", () => {
    expect(domainMatches("youtube.com", "youtube.com")).toBe(true);
    expect(domainMatches("music.youtube.com", "youtube.com")).toBe(true);
    expect(domainMatches("notyoutube.com", "youtube.com")).toBe(false);
  });

  test("rejects invalid domain input", () => {
    expect(() => normalizeDomain("not a domain")).toThrow("Domínio inválido");
    expect(() => normalizeDomain("localhost")).toThrow("Domínio inválido");
  });
});
