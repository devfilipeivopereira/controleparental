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
  await card.getByRole("button", { name: "Excluir Jogos" }).click();
  await expect(page.getByRole("dialog", { name: "Excluir regra Jogos?" })).toBeVisible();
  await page.getByRole("button", { name: "Cancelar" }).click();
  await expect(card).toBeVisible();

  await card.getByRole("button", { name: "Excluir Jogos" }).click();
  await page.getByRole("button", { name: "Excluir regra" }).click();
  await expect(card).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Bloquear categoria Jogos" })).toBeVisible();
});
