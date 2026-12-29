import { expect, test } from "@playwright/test";

test("login, regra, exceção, histórico e dashboard", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill("admin@example.com");
  await page.getByLabel("Senha").fill("preview123");
  await page.getByRole("button", { name: "Entrar no painel" }).click();

  await expect(page.getByRole("heading", { name: "Bloquear e liberar" })).toBeVisible();
  let controlRequests = 0;
  await page.route("**/api/controls", async (route) => {
    controlRequests += 1;
    if (controlRequests === 1) {
      await route.fulfill({ status: 401, contentType: "application/json", body: '{"error":"Sessão expirada"}' });
    } else {
      await route.continue();
    }
  });
  await page.reload();
  await expect.poll(() => controlRequests).toBe(2);
  await expect(page.getByRole("heading", { name: "Bloquear e liberar" })).toBeVisible();
  await page.unroute("**/api/controls");

  await page.getByRole("link", { name: "Horários e cotas" }).click();
  await page.getByRole("link", { name: "Nova regra" }).click();
  await page.getByRole("button", { name: "Usar categoria ou domínio" }).click();
  await page.getByLabel("Nome da regra").fill("Streaming da família");
  await page.getByPlaceholder("exemplo.com").fill("example.com");
  await page.getByRole("button", { name: "Adicionar" }).click();
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.getByRole("button", { name: "Criar regras" }).click();

  const streamingCard = page.getByRole("article", { name: "Regra Streaming da família" });
  await expect(streamingCard.getByRole("heading", { name: "Streaming da família" })).toBeVisible();
  await expect(streamingCard.getByText("example.com")).toBeVisible();
  await streamingCard.getByRole("button", { name: "Bloquear 30 min" }).click();
  await expect(streamingCard.getByText("Bloqueio temporário")).toBeVisible();
  await expect(streamingCard.getByText("Bloqueado")).toBeVisible();

  await page.getByRole("link", { name: "Histórico" }).click();
  await expect(page.getByRole("heading", { name: "Histórico" })).toBeVisible();
  await page.getByRole("link", { name: "Auditoria" }).click();
  await expect(page.getByRole("heading", { name: "Auditoria" })).toBeVisible();
  await page.getByRole("link", { name: "Horários e cotas" }).click();
  await expect(page.getByRole("heading", { name: "Streaming da família" })).toBeVisible();
});
