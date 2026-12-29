import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 375, height: 812 } });

test("cria um serviço e administra sua regra pelo dashboard móvel", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("E-mail").fill("admin@example.com");
  await page.getByLabel("Senha").fill("preview123");
  await page.getByRole("button", { name: "Entrar no painel" }).click();

  const navigation = page.getByRole("navigation", { name: "Navegação principal" });
  await expect(navigation.getByRole("link", { name: "Início" })).toBeVisible();
  await expect(navigation.getByRole("link", { name: "Horários" })).toBeVisible();
  await expect(navigation.getByRole("link", { name: "Sites" })).toBeVisible();
  await expect(navigation.getByRole("link", { name: "Histórico" })).toBeVisible();
  await expect(navigation.getByRole("link", { name: "Ajustes" })).toBeVisible();

  await navigation.getByRole("link", { name: "Horários" }).click();
  await page.getByRole("link", { name: "Nova regra" }).click();
  await page.getByPlaceholder("Buscar serviço").fill("YouTube");
  await page.getByRole("button", { name: "Selecionar YouTube", exact: true }).click();
  await page.getByRole("button", { name: "Configurar 1 serviço" }).click();
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.getByRole("button", { name: "Criar regras" }).click();

  const card = page.getByRole("article", { name: "Regra YouTube" });
  await expect(card.getByText("YouTube", { exact: true })).toBeVisible();
  await expect(card.locator(".service-logo")).toBeVisible();
  await expect(card.getByRole("link", { name: "Editar YouTube" })).toBeVisible();
  await expect(page.getByText("Sincronização saudável")).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);

  await card.getByRole("button", { name: "Bloquear 30 min" }).click();
  await expect(card.getByText("Bloqueio temporário")).toBeVisible();
  await expect(card.getByText("Voltar à programação")).toBeVisible();
  await card.getByRole("link", { name: "Editar YouTube" }).click();
  await expect(page.getByRole("heading", { name: "Editar limite" })).toBeVisible();
  await page.getByRole("button", { name: "Configurar 1 serviço" }).click();
  await page.getByRole("button", { name: "+ Adicionar janela" }).click();
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.getByLabel("Ativar cota diária").check();
  await page.getByLabel("Horas de segunda-feira").fill("1");
  await page.getByLabel("Minutos de segunda-feira").fill("30");
  await page.getByRole("button", { name: "Atualizar regra" }).click();

  const updatedCard = page.getByRole("article", { name: "Regra YouTube" });
  await expect(updatedCard.getByText("Bloqueio temporário")).toHaveCount(0);
  await expect(updatedCard.getByText("Voltar à programação")).toHaveCount(0);
  await updatedCard.getByRole("link", { name: "Editar YouTube" }).click();
  await page.getByRole("button", { name: "Configurar 1 serviço" }).click();
  await expect(page.getByLabel(/Início da janela .*segunda-feira/i)).toHaveCount(2);
  await page.getByRole("button", { name: "Continuar" }).click();
  await expect(page.getByLabel("Horas de segunda-feira")).toHaveValue("1");
  await expect(page.getByLabel("Minutos de segunda-feira")).toHaveValue("30");
});

test("mantém login, catálogo e navegação utilizáveis em 320 pixels", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/");
  await page.getByLabel("E-mail").fill("admin@example.com");
  await page.getByLabel("Senha").fill("preview123");
  await page.getByRole("button", { name: "Entrar no painel" }).click();
  await page.getByRole("navigation", { name: "Navegação principal" })
    .getByRole("link", { name: "Horários" })
    .click();
  await page.getByRole("link", { name: "Nova regra" }).click();

  await expect(page.getByPlaceholder("Buscar serviço")).toBeVisible();
  await expect(page.getByRole("button", { name: "Selecionar Discord" })).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);
});
