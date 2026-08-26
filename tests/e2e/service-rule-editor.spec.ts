import { expect, test } from "@playwright/test";

test("seleciona vários serviços e abre a configuração individual", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("E-mail").fill("admin@example.com");
  await page.getByLabel("Senha").fill("preview123");
  await page.getByRole("button", { name: "Entrar no painel" }).click();
  await page.getByRole("link", { name: "Nova regra" }).click();

  const search = page.getByPlaceholder("Buscar serviço");
  await expect(search).toBeVisible();
  await search.fill("WhatsApp");
  await expect(page.getByText("Proteção ampla · 2 domínios")).toBeVisible();
  await page.getByRole("button", { name: "Selecionar WhatsApp" }).click();
  await search.fill("Prime Video");
  await page.getByRole("button", { name: "Selecionar Prime Video" }).click();
  await page.getByRole("button", { name: "Configurar 2 serviços" }).click();

  await expect(page.getByRole("heading", { name: "Agenda semanal" })).toBeVisible();
  await expect(page.getByText("WhatsApp + Prime Video")).toBeVisible();
});
