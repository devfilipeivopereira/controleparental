import { expect, test, type Page } from "@playwright/test";

async function login(page: Page) {
  await page.goto("/");
  await page.getByLabel("E-mail").fill("admin@example.com");
  await page.getByLabel("Senha").fill("preview123");
  await page.getByRole("button", { name: "Entrar no painel" }).click();
  await expect(page.getByRole("heading", { name: "Bloquear e liberar" })).toBeVisible();
}

const fitsViewport = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test.describe("sessão no celular", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("sai pelo cabeçalho e não volta ao painel sem novo login", async ({ page, context }) => {
    await login(page);
    const logout = page.getByRole("button", { name: "Sair do painel" });
    await expect(logout).toBeVisible();
    expect(await fitsViewport(page)).toBe(true);

    await logout.click();
    await expect(page.getByRole("heading", { name: "Bem-vindo de volta" })).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);
    const names = (await context.cookies()).map((cookie) => cookie.name);
    expect(names).not.toContain("pc_access");
    expect(names).not.toContain("pc_refresh");

    await page.goto("/");
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByLabel("E-mail")).toBeVisible();
  });

  test("mantém o botão de saída visível em 320 pixels", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    await login(page);
    await expect(page.getByRole("button", { name: "Sair do painel" })).toBeVisible();
    expect(await fitsViewport(page)).toBe(true);
  });
});

test("sai pela tela de ajustes e o botão voltar não reabre o painel", async ({ page }) => {
  await login(page);
  await page.getByRole("link", { name: "Ajustes" }).click();
  const account = page.getByRole("region", { name: "Sessão deste aparelho" });
  await account.getByRole("button", { name: "Sair com segurança" }).click();
  await expect(page.getByRole("heading", { name: "Bem-vindo de volta" })).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByLabel("E-mail")).toBeVisible();
});

test("renova o token CSRF perdido sem pedir novo login", async ({ page, context }) => {
  await login(page);
  await context.clearCookies({ name: "pc_csrf" });
  await page.getByRole("link", { name: "Ajustes" }).click();
  await page.getByRole("button", { name: "Sincronizar agora" }).click();
  await expect(page.getByRole("status")).toHaveText("Sincronização concluída.");

  const csrf = (await context.cookies()).find((cookie) => cookie.name === "pc_csrf");
  expect(csrf?.value).toMatch(/^[A-Za-z0-9_-]{16,}$/);
});

test("sai mesmo quando o acesso já tinha expirado", async ({ page, context }) => {
  await login(page);
  await context.clearCookies({ name: "pc_access" });
  await context.clearCookies({ name: "pc_csrf" });
  await page.getByRole("button", { name: "Sair com segurança" }).click();
  await expect(page.getByRole("heading", { name: "Bem-vindo de volta" })).toBeVisible();
  const names = (await context.cookies()).map((cookie) => cookie.name);
  expect(names).not.toContain("pc_refresh");
});
