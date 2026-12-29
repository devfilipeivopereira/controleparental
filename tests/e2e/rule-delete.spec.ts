import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 375, height: 812 } });

test("exclui uma regra pelo cartão somente depois da confirmação", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("E-mail").fill("admin@example.com");
  await page.getByLabel("Senha").fill("preview123");
  await page.getByRole("button", { name: "Entrar no painel" }).click();
  await page.getByRole("switch", { name: "Acesso a Pirataria" }).click();
  await expect(page.getByText("Pirataria bloqueado")).toBeVisible();
  await page.getByRole("link", { name: "Horários" }).click();

  const card = page.getByRole("article", { name: "Regra Pirataria" });
  await expect(card.getByText("Bloqueio contínuo", { exact: true }).first()).toBeVisible();
  const dialog = page.getByRole("dialog", { name: "Excluir regra Pirataria?" });
  await card.getByRole("button", { name: "Excluir Pirataria" }).click();
  await expect(dialog).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancelar" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(card).toBeVisible();

  await card.getByRole("button", { name: "Excluir Pirataria" }).click();
  await page.getByRole("button", { name: "Excluir regra" }).click();
  await expect(card).toHaveCount(0);
  await page.getByRole("link", { name: "Início" }).click();
  await expect(page.getByRole("switch", { name: "Acesso a Pirataria" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
});
