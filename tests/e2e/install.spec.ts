import { devices, expect, test, type Page } from "@playwright/test";

const { defaultBrowserType: _browser, ...pixel } = devices["Pixel 7"];
test.use(pixel);

async function login(page: Page) {
  await page.getByLabel("E-mail").fill("admin@example.com");
  await page.getByLabel("Senha").fill("preview123");
  await page.getByRole("button", { name: "Entrar no painel" }).click();
  await expect(page.getByRole("switch", { name: "Acesso a Jogos" })).toBeVisible();
}

test("o navegador aceita o manifesto e os ícones", async ({ page }) => {
  await page.goto("/");
  const session = await page.context().newCDPSession(page);
  const manifest = await session.send("Page.getAppManifest");
  expect(manifest.url).toContain("/manifest.webmanifest");
  expect(manifest.errors).toEqual([]);
  const { installabilityErrors } = await session.send("Page.getInstallabilityErrors");
  // O navegador de teste abre em janela anônima, onde nenhuma página pode ser instalada.
  expect(installabilityErrors.map((error) => error.errorId).filter((id) => id !== "in-incognito")).toEqual([]);
});

test("instala com um toque quando o navegador oferece", async ({ page }) => {
  await page.goto("/");
  await login(page);
  const banner = page.getByRole("region", { name: "Instalar o aplicativo" });
  await banner.getByRole("button", { name: "Como instalar" }).click();
  await expect(banner.getByText(/Adicionar à tela inicial/)).toBeVisible();

  await page.evaluate(() => {
    const event = new Event("beforeinstallprompt", { cancelable: true });
    Object.assign(event, {
      prompt: () => {
        window.dispatchEvent(new Event("appinstalled"));
        return Promise.resolve({ outcome: "accepted" });
      },
    });
    window.dispatchEvent(event);
  });
  await banner.getByRole("button", { name: "Instalar", exact: true }).click();
  await expect(banner).toHaveCount(0);
  await page.goto("/integracao");
  await expect(page.getByText(/Já instalado neste aparelho/)).toBeVisible();
});

test("o convite dispensado não volta, mas continua em Ajustes", async ({ page }) => {
  await page.goto("/");
  await login(page);
  const banner = page.getByRole("region", { name: "Instalar o aplicativo" });
  await banner.getByRole("button", { name: "Agora não" }).click();
  await page.reload();
  await expect(page.getByRole("switch", { name: "Acesso a Jogos" })).toBeVisible();
  await expect(banner).toHaveCount(0);
  await page.goto("/integracao");
  await expect(page.getByRole("heading", { name: "Aplicativo na tela inicial" })).toBeVisible();
});

test("o atalho só abre a escolha do tempo, sem bloquear nada", async ({ page }) => {
  await page.goto("/");
  await login(page);
  const changes: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET") changes.push(request.url());
  });
  await page.goto("/?acao=estudar");
  await expect(page.getByRole("heading", { name: "Hora de estudar" })).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  expect(changes).toEqual([]);
});

test("avisa quando não há internet em vez de mostrar estado velho", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(async () => void (await navigator.serviceWorker.ready));
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await context.setOffline(true);
  await page.goto("/regras");
  await expect(page.getByRole("heading", { name: "Sem conexão" })).toBeVisible();
  await context.setOffline(false);
  await page.getByRole("link", { name: "Tentar de novo" }).click();
  await expect(page.getByRole("button", { name: "Entrar no painel" })).toBeVisible();
});
