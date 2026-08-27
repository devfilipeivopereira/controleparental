# Exclusão de regras e bloqueio rápido de categorias Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Permitir bloquear uma categoria continuamente com um toque no dashboard e excluir qualquer regra pelo cartão após confirmação acessível.

**Architecture:** O frontend ganhará um módulo puro para construir o payload e indexar categorias configuradas, uma seção de ação rápida e um diálogo reutilizável. Os fluxos usarão `POST /api/rules` e `DELETE /api/rules/:id`; o backend existente continuará responsável por exclusividade, auditoria e fila durável de liberação.

**Domain rule:** Uma regra ativa com `scheduleEnabled: false` e `quotaEnabled: false` representa bloqueio contínuo e produz o motivo `always_blocked`. O schema aceitará essa combinação e o motor de política a avaliará depois de desativação e exceções temporárias.

**Tech Stack:** React 19, TypeScript, Express, PostgreSQL, Vitest, React DOM Server, Playwright e CSS responsivo.

---

### Task 1: Modelar ações rápidas de categoria

**Files:**
- Create: `web/category-actions.ts`
- Create: `tests/web/category-actions.test.ts`

- [ ] **Step 1: Escrever os testes que falham**

Criar testes para o payload contínuo e o índice de regras:

```ts
import { describe, expect, test } from "vitest";
import {
  buildQuickCategoryRule,
  indexConfiguredCategories,
} from "../../web/category-actions.js";

describe("quick category actions", () => {
  test("builds a permanent category rule without schedule or quota", () => {
    expect(buildQuickCategoryRule({ id: "gaming", name: "Jogos" })).toEqual({
      name: "Jogos",
      enabled: true,
      scheduleEnabled: false,
      quotaEnabled: false,
      targets: [{ kind: "category", id: "gaming" }],
      days: Array.from({ length: 7 }, (_, index) => ({
        weekday: index + 1,
        quotaMinutes: null,
        windows: [],
      })),
    });
  });

  test("maps every configured category to its existing rule", () => {
    const result = indexConfiguredCategories([
      {
        id: "rule-1",
        name: "Lazer",
        enabled: true,
        scheduleEnabled: false,
        quotaEnabled: false,
        targets: [
          { kind: "category", id: "gaming" },
          { kind: "category", id: "social-networks" },
        ],
        days: [],
      },
    ]);
    expect(result.get("gaming")).toBe("rule-1");
    expect(result.get("social-networks")).toBe("rule-1");
  });
});
```

- [ ] **Step 2: Confirmar o estado RED**

Run: `npx vitest run tests/web/category-actions.test.ts`

Expected: FAIL porque `web/category-actions.ts` ainda não existe.

- [ ] **Step 3: Implementar as funções puras**

Criar `web/category-actions.ts` com tipos derivados de `Catalog` e `Rule`:

```ts
import type { Catalog, Rule } from "./types";

export function buildQuickCategoryRule(category: Catalog["categories"][number]) {
  return {
    name: category.name,
    enabled: true,
    scheduleEnabled: false,
    quotaEnabled: false,
    targets: [{ kind: "category" as const, id: category.id }],
    days: Array.from({ length: 7 }, (_, index) => ({
      weekday: index + 1,
      quotaMinutes: null,
      windows: [],
    })),
  };
}

export function indexConfiguredCategories(rules: Rule[]): Map<string, string> {
  const result = new Map<string, string>();
  for (const rule of rules) {
    for (const target of rule.targets) {
      if (target.kind === "category") result.set(target.id, rule.id);
    }
  }
  return result;
}
```

- [ ] **Step 4: Confirmar o estado GREEN**

Run: `npx vitest run tests/web/category-actions.test.ts`

Expected: 2 testes aprovados.

- [ ] **Step 5: Commit**

```bash
git add web/category-actions.ts tests/web/category-actions.test.ts
git commit -m "feat: model quick category actions"
```

### Task 2: Criar o bloqueio rápido no dashboard

**Files:**
- Create: `web/components/QuickCategoryBlock.tsx`
- Create: `tests/web/quick-category-block.test.ts`
- Create: `tests/e2e/quick-category-delete.spec.ts`
- Modify: `web/pages/Dashboard.tsx`
- Modify: `web/styles/main.css`

- [ ] **Step 1: Escrever o teste estático que falha**

Renderizar o componente com React DOM Server e verificar os estados acessíveis:

```ts
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { QuickCategoryBlock } from "../../web/components/QuickCategoryBlock.js";

test("renders block and manage states for categories", () => {
  const markup = renderToStaticMarkup(createElement(QuickCategoryBlock, {
    categories: [
      { id: "gaming", name: "Jogos" },
      { id: "social-networks", name: "Redes sociais" },
    ],
    rules: [{
      id: "rule-1",
      name: "Jogos",
      enabled: true,
      scheduleEnabled: false,
      quotaEnabled: false,
      targets: [{ kind: "category", id: "gaming" }],
      days: [],
    }],
    onRefresh: async () => undefined,
    onManage: () => undefined,
  }));
  expect(markup).toContain("Bloqueio rápido de categorias");
  expect(markup).toContain('aria-label="Gerenciar categoria Jogos"');
  expect(markup).toContain('aria-label="Bloquear categoria Redes sociais"');
});
```

No mesmo passo, criar o primeiro fluxo Playwright em `tests/e2e/quick-category-delete.spec.ts`: autenticar, tocar em `Bloquear categoria Jogos`, esperar o cartão `Regra Jogos` e confirmar que o botão muda para `Gerenciar categoria Jogos`.

- [ ] **Step 2: Confirmar o estado RED**

Run: `npx vitest run tests/web/quick-category-block.test.ts; npm run test:e2e -- tests/e2e/quick-category-delete.spec.ts`

Expected: FAIL porque `QuickCategoryBlock` e o fluxo rápido ainda não existem.

- [ ] **Step 3: Implementar o componente**

O componente deve:

```ts
interface Props {
  categories: Catalog["categories"];
  rules: Rule[];
  onRefresh(): Promise<void>;
  onManage(ruleId: string): void;
}
```

- calcular `configured` com `indexConfiguredCategories`;
- guardar `busyCategoryId` e `error`;
- em categoria configurada, executar `onManage(ruleId)`;
- em categoria livre, fazer uma única chamada `api("/api/rules", { method: "POST", body: JSON.stringify(buildQuickCategoryRule(category)) })`;
- bloquear novos cliques enquanto houver ação;
- em sucesso, chamar `onRefresh()`;
- em conflito ou outro erro, mostrar `role="alert"`, chamar `onRefresh()` e restaurar o botão;
- renderizar `Bloquear`, `Bloqueando…` ou `Gerenciar`.

- [ ] **Step 4: Integrar ao dashboard**

Em `Dashboard.tsx`:

```tsx
const navigate = useNavigate();
// ...
<QuickCategoryBlock
  categories={catalog.categories}
  rules={data?.rules ?? []}
  onRefresh={loadDashboard}
  onManage={(ruleId) => navigate(`/regras/${ruleId}`)}
/>
```

Posicionar a seção entre a faixa de saúde e a grade de regras. Se o catálogo falhar, guardar `catalogError` separado e exibir a indisponibilidade dentro da seção, sem substituir o erro do dashboard.

- [ ] **Step 5: Aplicar o layout responsivo**

Adicionar classes `.quick-category-panel`, `.quick-category-head`, `.quick-category-list`, `.quick-category-button` e seus estados. Em desktop usar grid compacto; até 600 px usar `display:flex`, rolagem horizontal, `scroll-snap-type:x proximity`, botões com pelo menos 44 px e margem que não conflite com a navegação inferior.

- [ ] **Step 6: Confirmar o estado GREEN**

Run: `npx vitest run tests/web/category-actions.test.ts tests/web/quick-category-block.test.ts`

Expected: 3 testes aprovados.

- [ ] **Step 7: Commit**

```bash
git add web/components/QuickCategoryBlock.tsx web/pages/Dashboard.tsx web/styles/main.css tests/web/quick-category-block.test.ts tests/e2e/quick-category-delete.spec.ts
git commit -m "feat: add quick category blocking"
```

### Task 3: Excluir regra pelo cartão com confirmação

**Files:**
- Create: `web/components/ConfirmDialog.tsx`
- Create: `tests/web/confirm-dialog.test.ts`
- Modify: `tests/e2e/quick-category-delete.spec.ts`
- Modify: `web/components/RuleCard.tsx`
- Modify: `web/styles/main.css`

- [ ] **Step 1: Escrever o teste do diálogo que falha**

```ts
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { ConfirmDialog } from "../../web/components/ConfirmDialog.js";

test("labels a destructive confirmation without making it the initial action", () => {
  const markup = renderToStaticMarkup(createElement(ConfirmDialog, {
    open: true,
    title: "Excluir regra YouTube?",
    description: "O bloqueio será removido.",
    confirmLabel: "Excluir regra",
    busyLabel: "Excluindo…",
    busy: false,
    onCancel: () => undefined,
    onConfirm: () => undefined,
  }));
  expect(markup).toContain("<dialog");
  expect(markup).toContain('aria-labelledby="confirm-dialog-title"');
  expect(markup).toContain('aria-describedby="confirm-dialog-description"');
  expect(markup).toContain("autofocus");
  expect(markup).toContain("Excluir regra");
});
```

Estender o E2E para abrir `Excluir Jogos`, cancelar e conservar o cartão; depois abrir novamente, confirmar `Excluir regra`, esperar o cartão desaparecer e o botão da categoria voltar a `Bloquear categoria Jogos`.

- [ ] **Step 2: Confirmar o estado RED**

Run: `npx vitest run tests/web/confirm-dialog.test.ts; npm run test:e2e -- tests/e2e/quick-category-delete.spec.ts`

Expected: FAIL porque `ConfirmDialog` e a ação de exclusão ainda não existem.

- [ ] **Step 3: Implementar o diálogo acessível**

Usar `<dialog>` nativo com `showModal()`/`close()` sincronizados por `useEffect`. O botão `Cancelar` deve ter `autoFocus`, o evento `cancel` deve chamar `onCancel`, e `busy` deve impedir fechamento ou confirmação repetida. Os IDs do título e da descrição devem ser estáveis.

- [ ] **Step 4: Integrar exclusão ao cartão**

Em `RuleCard.tsx`:

- adicionar `confirmingDelete` ao estado;
- adicionar botão `Excluir` no cabeçalho com `aria-label={`Excluir ${status.name}`}`;
- abrir `ConfirmDialog` com título `Excluir regra ${status.name}?`;
- explicar que o bloqueio será removido e os alvos serão liberados;
- ao confirmar, fechar o diálogo, chamar `DELETE /api/rules/:id` pelo `run()` existente e atualizar o dashboard;
- conservar o cartão e usar `.card-error` quando a chamada falhar.

- [ ] **Step 5: Estilizar as ações e o modal**

Adicionar `.rule-card-links`, `.rule-delete`, `.confirm-dialog`, `.confirm-dialog-backdrop`, `.confirm-dialog-actions`. Em telas pequenas, manter `Editar` e `Excluir` lado a lado com alvos de 44 px, modal com largura `min(92vw, 430px)` e ações empilhadas apenas abaixo de 360 px.

- [ ] **Step 6: Confirmar o estado GREEN**

Run: `npx vitest run tests/web/confirm-dialog.test.ts tests/web/quick-category-block.test.ts`

Expected: testes aprovados sem warnings de renderização.

- [ ] **Step 7: Commit**

```bash
git add web/components/ConfirmDialog.tsx web/components/RuleCard.tsx web/styles/main.css tests/web/confirm-dialog.test.ts tests/e2e/quick-category-delete.spec.ts
git commit -m "feat: delete rules from dashboard cards"
```

### Task 4: Registrar os contratos existentes de exclusividade e liberação

**Files:**
- Modify: `tests/http/app.test.ts`
- Modify: `tests/db/rule-repository.test.ts`

- [ ] **Step 1: Escrever testes de caracterização HTTP e de persistência**

Adicionar um teste que cria uma categoria contínua pelo `POST /api/rules`, tenta criar a mesma categoria novamente e espera `400` com mensagem segura de alvo já configurado. Adicionar outro que exclui a regra por `DELETE /api/rules/:id`, verifica `204`, ausência em `getById`, presença em `listPendingTargetReleases()` e evento `rule.deleted` na auditoria. Esses contratos já existem no backend; os testes apenas os tornam explícitos para proteger o novo frontend.

Payload exato:

```ts
const categoryRule = {
  name: "Jogos",
  enabled: true,
  scheduleEnabled: false,
  quotaEnabled: false,
  targets: [{ kind: "category", id: "gaming" }],
  days: Array.from({ length: 7 }, (_, index) => ({
    weekday: index + 1,
    quotaMinutes: null,
    windows: [],
  })),
};
```

- [ ] **Step 2: Rodar os testes de caracterização**

Run: `npx vitest run tests/http/app.test.ts tests/db/rule-repository.test.ts`

Expected: os contratos existentes passam sem alteração de produção.

- [ ] **Step 3: Confirmar GREEN**

Run: `npx vitest run tests/http/app.test.ts tests/db/rule-repository.test.ts`

Expected: todos os testes aprovados.

- [ ] **Step 4: Commit**

```bash
git add tests/http/app.test.ts tests/db/rule-repository.test.ts
git commit -m "test: secure category creation and rule deletion"
```

### Task 5: Completar a validação móvel ponta a ponta

**Files:**
- Modify: `tests/e2e/quick-category-delete.spec.ts`

- [ ] **Step 1: Completar o E2E nos dois viewports**

O fluxo de 375 × 812 já criado deve conter:

```ts
await page.goto("/");
await page.getByLabel("E-mail").fill("admin@example.com");
await page.getByLabel("Senha").fill("preview123");
await page.getByRole("button", { name: "Entrar no painel" }).click();
await page.getByRole("button", { name: "Bloquear categoria Jogos" }).click();
await expect(page.getByRole("button", { name: "Gerenciar categoria Jogos" })).toBeVisible();
const card = page.getByRole("article", { name: "Regra Jogos" });
await card.getByRole("button", { name: "Excluir Jogos" }).click();
await page.getByRole("button", { name: "Cancelar" }).click();
await expect(card).toBeVisible();
await card.getByRole("button", { name: "Excluir Jogos" }).click();
await page.getByRole("button", { name: "Excluir regra" }).click();
await expect(card).toHaveCount(0);
await expect(page.getByRole("button", { name: "Bloquear categoria Jogos" })).toBeVisible();
```

Repetir a verificação de largura em 320 px:

```ts
await page.setViewportSize({ width: 320, height: 720 });
expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
```

- [ ] **Step 2: Executar o teste móvel completo**

Run: `npm run test:e2e -- tests/e2e/quick-category-delete.spec.ts`

Expected: PASS em 375 e 320 pixels.

- [ ] **Step 3: Ajustar somente regressões descobertas pelo E2E**

Corrigir nomes acessíveis, atualização do dashboard, foco ou CSS sem mudar o contrato aprovado.

- [ ] **Step 4: Confirmar GREEN novamente**

Run: `npm run test:e2e -- tests/e2e/quick-category-delete.spec.ts`

Expected: fluxo completo aprovado em Chromium.

- [ ] **Step 5: Commit**

```bash
git add tests/e2e/quick-category-delete.spec.ts web
git commit -m "test: cover quick category and deletion flows"
```

### Task 6: Documentar, versionar e verificar a entrega

**Files:**
- Modify: `README.md`
- Modify: `docs/API.md`
- Modify: `docs/OPERATIONS.md`
- Modify: `package.json`
- Modify: `package-lock.json`
- Modify: `deploy/stack.yml`
- Modify: `deploy/.env.deploy.example`

- [ ] **Step 1: Atualizar documentação e versão**

Documentar:

- bloqueio contínuo de categoria pelo dashboard;
- estado `Gerenciar` e prevenção de duplicidade;
- confirmação e liberação durável na exclusão;
- ausência de chamadas periódicas adicionais;
- procedimento de validação e rollback.

Subir a versão para `0.1.11` em `package.json`, lockfile, stack e exemplo de deploy.

- [ ] **Step 2: Rodar validação completa**

Run:

```bash
npm run typecheck
npm test
npm run build
npm run test:e2e
git diff --check
```

Expected: typecheck sem erros, todos os testes Vitest e Playwright aprovados, builds concluídos e nenhum erro de whitespace.

- [ ] **Step 3: Commit da release**

```bash
git add README.md docs/API.md docs/OPERATIONS.md package.json package-lock.json deploy/stack.yml deploy/.env.deploy.example
git commit -m "release: document quick controls in 0.1.11"
```

- [ ] **Step 4: Revisar integração e implantação**

Confirmar branch limpa, executar revisão final, integrar por fast-forward na `main`, enviar ao GitHub e aguardar CI. Antes do rollout, criar e validar `pg_dump --schema=parental_control`; construir e testar a imagem `nextdns-parental-control:0.1.11`; atualizar apenas a imagem do serviço `nextdns-parental_app`; validar `/health`, login, regras preservadas, catálogo, 1/1 réplica, ausência de portas novas, rede `FilipeNet`, limites de 0.25 CPU/256 MiB e imagem `0.1.10` disponível para rollback.
