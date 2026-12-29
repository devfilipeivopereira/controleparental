import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";

import { installSteps, platformOf } from "../../web/install.js";

const publicDirectory = path.join(import.meta.dirname, "..", "..", "web", "public");
const manifest = JSON.parse(
  readFileSync(path.join(publicDirectory, "manifest.webmanifest"), "utf8"),
) as {
  id: string;
  start_url: string;
  scope: string;
  display: string;
  icons: Array<{ src: string; sizes: string; purpose: string }>;
  shortcuts: Array<{ url: string }>;
};

/** Largura e altura ficam nos bytes 16 a 24 de todo PNG. */
function pngSize(file: string): string {
  const bytes = readFileSync(path.join(publicDirectory, file));
  return `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`;
}

describe("home screen installation", () => {
  test("meets what Android requires to install", () => {
    expect(manifest).toMatchObject({ id: "/", start_url: "/", scope: "/", display: "standalone" });
    const available = manifest.icons.map((icon) => `${icon.purpose} ${icon.sizes}`);
    expect(available).toEqual(
      expect.arrayContaining(["any 192x192", "any 512x512", "maskable 192x192", "maskable 512x512"]),
    );
  });

  test("declares the real size of every icon", () => {
    for (const icon of manifest.icons) expect(pngSize(icon.src)).toBe(icon.sizes);
  });

  test("keeps shortcuts inside the application", () => {
    for (const shortcut of manifest.shortcuts) expect(shortcut.url).toMatch(/^\/(?!\/)/);
  });

  test("gives the steps of the device in use", () => {
    expect(platformOf("Mozilla/5.0 (Linux; Android 15; SM-S928B) Chrome/140.0 Mobile")).toBe("android");
    expect(platformOf("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe("ios");
    expect(platformOf("Mozilla/5.0 (X11; Linux x86_64)")).toBe("desktop");
    expect(installSteps("android").join(" ")).toContain("Adicionar à tela inicial");
    expect(installSteps("ios").join(" ")).toContain("Safari");
  });
});
