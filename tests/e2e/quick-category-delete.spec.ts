import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 375, height: 812 } });

test("bloqueia e exclui uma categoria pelo dashboard", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("E-mail").fill("admin@example.com");
  await page.getByLabel("Senha").fill("preview123");
  await page.getByRole("button", { name: "Entrar no painel" }).click();

  await page.getByRole("button", { name: "Bloquear categoria Jogos" }).click();

  await expect(page.getByRole("article", { name: "Regra Jogos" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Gerenciar categoria Jogos" })).toBeVisible();

  const card = page.getByRole("article", { name: "Regra Jogos" });
  await expect(card.getByText("Bloqueio contínuo", { exact: true })).toBeVisible();
  await expect(card.getByText("Bloqueio contínuo ativo", { exact: true })).toBeVisible();
  await card.getByRole("button", { name: "Excluir Jogos" }).click();
  await expect(page.getByRole("dialog", { name: "Excluir regra Jogos?" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancelar" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Excluir regra Jogos?" })).toHaveCount(0);
  await expect(card).toBeVisible();

  await card.getByRole("button", { name: "Excluir Jogos" }).click();
  await page.getByRole("button", { name: "Cancelar" }).click();
  await expect(card).toBeVisible();

  await card.getByRole("button", { name: "Excluir Jogos" }).click();
  await page.getByRole("button", { name: "Excluir regra" }).click();
  await expect(card).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Bloquear categoria Jogos" })).toBeVisible();
});

test("mantém categorias rápidas acessíveis em 320 pixels", async ({ page }) => {
  const invalidSvgErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && message.text().includes("<path> attribute d")) {
      invalidSvgErrors.push(message.text());
    }
  });
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/");
  await page.getByLabel("E-mail").fill("admin@example.com");
  await page.getByLabel("Senha").fill("preview123");
  await page.getByRole("button", { name: "Entrar no painel" }).click();

  const gaming = page.getByRole("button", { name: "Bloquear categoria Jogos" });
  await gaming.scrollIntoViewIfNeeded();
  await expect(gaming).toBeVisible();
  const box = await gaming.boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(44);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);
  expect(invalidSvgErrors).toEqual([]);
});
