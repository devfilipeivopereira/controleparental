import { expect, test } from "@playwright/test";

test("login, regra, exceção, histórico e dashboard", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill("admin@example.com");
  await page.getByLabel("Senha").fill("preview123");
  await page.getByRole("button", { name: "Entrar no painel" }).click();

  await expect(page.getByRole("heading", { name: "Visão geral" })).toBeVisible();
  let dashboardRequests = 0;
  await page.route("**/api/dashboard", async (route) => {
    dashboardRequests += 1;
    if (dashboardRequests === 1) {
      await route.fulfill({ status: 401, contentType: "application/json", body: '{"error":"Sessão expirada"}' });
    } else {
      await route.continue();
    }
  });
  await page.reload();
  await expect.poll(() => dashboardRequests).toBe(2);
  await expect(page.getByRole("heading", { name: "Visão geral" })).toBeVisible();
  await page.unroute("**/api/dashboard");

  await page.getByRole("link", { name: /Criar regra|Montar primeira regra/ }).first().click();
  await page.getByLabel("Nome da regra").fill("Streaming da família");
  await page.getByPlaceholder("exemplo.com").fill("example.com");
  await page.getByRole("button", { name: "Adicionar" }).click();
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.getByRole("button", { name: "Salvar regra" }).click();

  await expect(page.getByRole("heading", { name: "Streaming da família" })).toBeVisible();
  await expect(page.getByText("example.com")).toBeVisible();
  await page.getByRole("button", { name: "Bloquear 30 min" }).click();
  await expect(page.getByText("Bloqueio temporário")).toBeVisible();
  await expect(page.getByText("Bloqueado")).toBeVisible();

  await page.getByRole("link", { name: "Histórico" }).click();
  await expect(page.getByRole("heading", { name: "Histórico" })).toBeVisible();
  await page.getByRole("link", { name: "Auditoria" }).click();
  await expect(page.getByRole("heading", { name: "Auditoria" })).toBeVisible();
  await page.getByRole("link", { name: "Visão geral" }).click();
  await expect(page.getByRole("heading", { name: "Streaming da família" })).toBeVisible();
});
