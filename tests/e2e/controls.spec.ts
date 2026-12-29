import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 375, height: 812 } });

async function login(page: Page) {
  await page.goto("/");
  await page.getByLabel("E-mail").fill("admin@example.com");
  await page.getByLabel("Senha").fill("preview123");
  await page.getByRole("button", { name: "Entrar no painel" }).click();
  await expect(page.getByRole("switch", { name: "Acesso a Jogos" })).toBeVisible();
}

const access = (page: Page, name: string) =>
  page.getByRole("switch", { name: `Acesso a ${name}`, exact: true });
const allowlist = async (page: Page) =>
  ((await (await page.request.get("/api/allowlist")).json()) as {
    items: Array<{ domain: string; active: boolean }>;
  }).items;

test("bloqueia, desfaz e libera com um toque", async ({ page }) => {
  await login(page);
  await access(page, "Netflix").click();
  await expect(page.getByText("Netflix bloqueado")).toBeVisible();
  await expect(access(page, "Netflix")).toHaveAttribute("aria-checked", "false");

  await page.getByRole("button", { name: "Desfazer" }).click();
  await expect(page.getByText("Desfeito. Tudo voltou como estava.")).toBeVisible();
  await expect(access(page, "Netflix")).toHaveAttribute("aria-checked", "true");

  await access(page, "Netflix").click();
  await expect(access(page, "Netflix")).toHaveAttribute("aria-checked", "false");
  await expect(page.getByText("Netflix bloqueado")).toBeVisible();
  await page.reload();
  await expect(access(page, "Netflix")).toHaveAttribute("aria-checked", "false");
  await access(page, "Netflix").click();
  await expect(page.getByText("Netflix liberado")).toBeVisible();
  await expect(access(page, "Netflix")).toHaveAttribute("aria-checked", "true");
});

test("mostra e libera uma categoria ligada direto no NextDNS", async ({ page }) => {
  await login(page);
  await expect(page.getByText("Ligado direto no NextDNS")).toBeVisible();
  await access(page, "Apostas").click();
  await expect(page.getByText("Apostas liberado")).toBeVisible();
  await page.getByRole("button", { name: "Desfazer" }).click();
  await expect(access(page, "Apostas")).toHaveAttribute("aria-checked", "false");
});

test("bloqueia Jogos, libera só o Roblox por um tempo e fecha tudo de novo", async ({ page }) => {
  await login(page);
  await access(page, "Jogos").click();
  await expect(page.getByText("Jogos bloqueado", { exact: true })).toBeVisible();
  await page.getByPlaceholder(/Buscar/).fill("roblox");
  await expect(page.getByText("Bloqueado junto com Jogos")).toBeVisible();

  await page.getByRole("button", { name: "Opções de Roblox" }).click();
  await page.getByRole("button", { name: "Liberar por 30 min" }).click();
  await expect(access(page, "Roblox")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByText(/Só este, até/)).toBeVisible();

  await page.getByPlaceholder(/Buscar/).fill("minecraft");
  await expect(access(page, "Minecraft")).toHaveAttribute("aria-checked", "false");
  await page.getByPlaceholder(/Buscar/).fill("");
  await page.getByRole("button", { name: "Bloquear todos: Jogos" }).click();
  await expect(access(page, "Roblox")).toHaveAttribute("aria-checked", "false");
  await page.getByRole("button", { name: "Liberar todos: Jogos" }).click();
  await expect(access(page, "Minecraft")).toHaveAttribute("aria-checked", "true");
  await expect(access(page, "Roblox")).toHaveAttribute("aria-checked", "true");
});

test("fecha PlayStation e WhatsApp por completo e devolve o que estava permitido", async ({ page }) => {
  await login(page);
  const isActive = async () =>
    (await allowlist(page)).find((item) => item.domain === "ps5.np.playstation.net")?.active;
  expect(await isActive()).toBe(true);

  for (const name of ["PlayStation Network", "WhatsApp"]) {
    await access(page, name).click();
    await expect(page.getByText(`${name} bloqueado`)).toBeVisible();
    await page.getByRole("button", { name: `Opções de ${name}` }).click();
    await expect(page.getByText(/Bloqueio total ativo/)).toBeVisible();
    await page.getByRole("button", { name: "Fechar" }).click();
  }
  expect(await isActive()).toBe(false);

  for (const name of ["PlayStation Network", "WhatsApp"]) {
    await access(page, name).click();
    await expect(page.getByText(`${name} liberado`)).toBeVisible();
  }
  expect(await isActive()).toBe(true);
});

test("pede confirmação só para liberar conteúdo adulto", async ({ page }) => {
  await login(page);
  await access(page, "Conteúdo adulto").click();
  await expect(page.getByText("Conteúdo adulto bloqueado")).toBeVisible();
  await access(page, "Conteúdo adulto").click();
  const dialog = page.getByRole("dialog", { name: "Liberar conteúdo adulto?" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Cancelar" }).click();
  await expect(access(page, "Conteúdo adulto")).toHaveAttribute("aria-checked", "false");
});

test("explica um bloqueio e permite o site", async ({ page }) => {
  await login(page);
  await page.getByRole("navigation", { name: "Navegação principal" })
    .getByRole("link", { name: "Sites" }).click();
  await page.getByLabel("Endereço do site").fill("anuncios.example");
  await page.getByRole("button", { name: "Verificar", exact: true }).click();
  const diagnosis = page.getByRole("region", { name: "Diagnóstico de anuncios.example" });
  await expect(diagnosis.getByText("Filtro OISD")).toBeVisible();
  await diagnosis.getByRole("button", { name: "Permitir só este site" }).click();
  await expect(diagnosis.getByText("Está liberado")).toBeVisible();

  await page.getByRole("button", { name: "Remover anuncios.example" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remover", exact: true }).click();
  await expect(page.getByText("anuncios.example saiu da lista de permitidos.")).toBeVisible();
});

test("cabe em 320 pixels com alvos de toque grandes e sem erros", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().includes("401")) errors.push(message.text());
  });
  await page.setViewportSize({ width: 320, height: 720 });
  await login(page);
  const box = await access(page, "Jogos").boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(44);
  expect(box?.width).toBeGreaterThanOrEqual(44);
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  expect(await fits()).toBe(true);
  await page.getByRole("button", { name: "Opções de WhatsApp" }).click();
  expect(await fits()).toBe(true);
  await page.getByRole("button", { name: "Fechar" }).click();
  for (const path of ["/regras", "/sites", "/integracao"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await fits()).toBe(true);
  }
  expect(errors).toEqual([]);
});
