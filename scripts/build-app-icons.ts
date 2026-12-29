import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "@playwright/test";

/**
 * Desenha o ícone do aplicativo e exporta os PNGs que o manifesto usa.
 * Rode com `npm run icons:app` depois de mudar o desenho.
 */
const output = path.join(import.meta.dirname, "..", "web", "public", "icons");
const PETROL = "#0d4747";

// Casa com um relógio dentro, em uma área de 100 x 100.
const mark = (house: string, clock: string, hands: string) => `
  <path d="M50 10 92 45.500a3 3 0 0 1-1.900 5.300H84V84a6 6 0 0 1-6 6H22a6 6 0 0 1-6-6V50.800H9.900A3 3 0 0 1 8 45.500z"
    fill="${house}" stroke="${house}" stroke-width="3" stroke-linejoin="round"/>
  <circle cx="50" cy="60" r="19" fill="${clock}"/>
  <path d="M50 48.500V60l8 5.500" fill="none" stroke="${hands}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`;

/** `scale` é a parte do ícone ocupada pelo desenho; o Android corta até 20% das bordas. */
function icon(options: { radius: number; scale: number; background: string | null; art: string }): string {
  const offset = (100 - 100 * options.scale) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100%" height="100%">
    ${options.background ? `<rect width="100" height="100" rx="${options.radius}" fill="${options.background}"/>` : ""}
    <g transform="translate(${offset} ${offset}) scale(${options.scale})">${options.art}</g></svg>`;
}

const colored = mark("#f4f1e9", PETROL, "#9fd3b4");
const files = [
  { name: "icon-192.png", size: 192, svg: icon({ radius: 22, scale: 0.68, background: PETROL, art: colored }) },
  { name: "icon-512.png", size: 512, svg: icon({ radius: 22, scale: 0.68, background: PETROL, art: colored }) },
  { name: "maskable-192.png", size: 192, svg: icon({ radius: 0, scale: 0.54, background: PETROL, art: colored }) },
  { name: "maskable-512.png", size: 512, svg: icon({ radius: 0, scale: 0.54, background: PETROL, art: colored }) },
  { name: "apple-touch-icon.png", size: 180, svg: icon({ radius: 0, scale: 0.64, background: PETROL, art: colored }) },
  {
    // Só a silhueta: o Android 13+ pinta com as cores do tema.
    name: "monochrome-512.png",
    size: 512,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100%" height="100%">
      <mask id="m"><g transform="translate(23 23) scale(.54)">${mark("#fff", "#000", "#fff")}</g></mask>
      <rect width="100" height="100" fill="#000" mask="url(#m)"/></svg>`,
  },
];

await mkdir(output, { recursive: true });
const browser = await chromium.launch();
try {
  for (const file of files) {
    const page = await browser.newPage({ viewport: { width: file.size, height: file.size } });
    await page.setContent(`<style>*{margin:0}svg{display:block}</style>${file.svg}`);
    await writeFile(path.join(output, file.name), await page.screenshot({ omitBackground: true }));
    await page.close();
  }
} finally {
  await browser.close();
}
