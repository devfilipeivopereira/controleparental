# Catálogo de Serviços e Regras Individuais Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Entregar os 43 serviços oficiais do NextDNS com logotipos locais, criação transacional de regras individuais, edição que atualiza o funcionamento e uma experiência mobile-first com várias janelas e cotas por dia.

**Architecture:** O backend continuará usando o snapshot oficial semanal, enriquecido por metadados locais e um fallback completo gerado. O repositório persistirá lotes e liberações pendentes em transações, enquanto o reconciliador separará leitura de status de escrita no NextDNS. O frontend será dividido em catálogo, logotipo, agenda, cota e cartão de regra, mantendo os endpoints existentes para categorias e domínios.

**Tech Stack:** Node.js 24, TypeScript, Express 5, PostgreSQL 15/pg-mem, Zod, React 19, Vite 7, Simple Icons 16.28.0, Vitest 3, Playwright 1.62 e Docker Swarm.

---

## Mapa de arquivos

### Catálogo

- Criar `src/integrations/service-metadata.ts`: nomes em português, grupos visuais e aliases dos 43 IDs.
- Criar `src/integrations/nextdns-services.snapshot.json`: fallback completo gerado a partir do repositório oficial.
- Criar `scripts/update-bundled-catalog.ts`: atualização validada do fallback versionado.
- Modificar `src/integrations/catalog-service.ts`: decorar itens, validar snapshots antigos e evitar downloads quando o commit não mudou.
- Modificar `package.json` e `package-lock.json`: scripts de catálogo e Simple Icons.

### Domínio, banco e worker

- Modificar `src/domain/rule-schema.ts`: contrato do lote de serviços.
- Criar `migrations/003_pending_target_releases.sql`: fila durável de liberações após edição/exclusão.
- Modificar `src/db/rule-repository.ts`: criação em lote, auditoria antes/depois, cancelamento da exceção e fila de liberação.
- Modificar `src/worker/policy-reconciler.ts`: status somente leitura, processamento da fila e drift a cada seis horas.
- Modificar `src/http/app.ts` e `src/index.ts`: endpoint em lote, catálogo enriquecido e dashboard sem reconciliação externa.

### Interface

- Criar `web/assets/service-icons.generated.ts`: somente os ícones usados, gerados no repositório.
- Criar `scripts/update-service-icons.ts`: gera o registro local a partir de Simple Icons.
- Criar `web/service-icons.ts`: resolução de alias e fallback.
- Criar `web/components/ServiceLogo.tsx`: logotipo acessível.
- Criar `web/components/ServiceCatalog.tsx`: busca, filtros e seleção múltipla.
- Criar `web/components/WeeklyScheduleEditor.tsx`: múltiplas janelas e cópia entre dias.
- Criar `web/components/QuotaEditor.tsx`: entrada em horas e minutos por dia.
- Criar `web/components/RuleCard.tsx`: estado e ações da regra.
- Criar `web/rule-form.ts`: transformação pura dos formulários e payloads.
- Modificar `web/pages/RuleEditor.tsx`, `web/pages/Dashboard.tsx`, `web/components/Layout.tsx`, `web/types.ts` e `web/styles/main.css`.

### Testes e documentação

- Criar `tests/domain/bulk-rule-schema.test.ts`.
- Criar `tests/web/service-icons.test.ts` e `tests/web/rule-form.test.ts`.
- Modificar testes de catálogo, repositório, reconciliador, HTTP e E2E.
- Modificar `scripts/preview.ts`, `playwright.config.ts`, `README.md`, `docs/API.md`, `docs/ARCHITECTURE.md`, `docs/DEVELOPMENT.md` e `docs/THIRD_PARTY_NOTICES.md`.

## Task 1: Catálogo oficial completo, metadados e fallback

**Files:**
- Create: `src/integrations/service-metadata.ts`
- Create: `src/integrations/nextdns-services.snapshot.json`
- Create: `scripts/update-bundled-catalog.ts`
- Modify: `src/integrations/catalog-service.ts`
- Modify: `package.json`
- Test: `tests/integrations/catalog-service.test.ts`

- [ ] **Step 1: Escrever os testes que falham para os 43 serviços e cache por commit**

Adicionar casos que exigem um fallback completo e que impedem baixar novamente os arquivos quando o SHA do repositório não mudou:

```ts
test("ships all official services in the bundled fallback", async () => {
  const service = new CatalogService({
    pool,
    fetcher: async () => new Response("offline", { status: 503 }),
  });
  const catalog = await service.getCatalog(true);
  expect(catalog.services).toHaveLength(43);
  expect(catalog.services).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: "chatgpt", name: "ChatGPT", group: "other" }),
      expect.objectContaining({ id: "leagueoflegends", name: "League of Legends", group: "gaming" }),
      expect.objectContaining({ id: "youtube", name: "YouTube", group: "streaming" }),
    ]),
  );
});

test("checks only the tree when the stored source commit is unchanged", async () => {
  await pool.query(
    `INSERT INTO parental_control.catalog_snapshot (singleton, source_commit, payload, refreshed_at)
     VALUES (TRUE, $1, $2::jsonb, $3)`,
    ["same-sha", JSON.stringify({ services: [{ id: "youtube", name: "Youtube", domains: ["youtube.com"] }], categories: [] }), new Date(0)],
  );
  const fetcher = vi.fn(async () => new Response(JSON.stringify({ sha: "same-sha", tree: [] }), { status: 200 }));
  const catalog = await new CatalogService({ pool, fetcher, refreshHours: 0 }).getCatalog();
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(catalog.services[0]).toEqual(expect.objectContaining({ name: "YouTube", group: "streaming" }));
});
```

- [ ] **Step 2: Rodar o teste e confirmar a falha esperada**

Run: `npm test -- tests/integrations/catalog-service.test.ts`

Expected: FAIL porque o fallback atual contém 16 serviços e não expõe `group`.

- [ ] **Step 3: Criar o registro de apresentação dos 43 IDs**

Usar um tipo fechado e validar que todo serviço conhecido recebe nome e grupo:

```ts
export type ServiceGroup = "social" | "gaming" | "streaming" | "messaging" | "shopping" | "other";

export interface ServicePresentation {
  name: string;
  group: ServiceGroup;
  iconKey: string;
  aliases?: string[];
}

export const SERVICE_PRESENTATION: Record<string, ServicePresentation> = {
  "9gag": { name: "9GAG", group: "social", iconKey: "9gag" },
  amazon: { name: "Amazon", group: "shopping", iconKey: "amazon" },
  bereal: { name: "BeReal", group: "social", iconKey: "bereal" },
  blizzard: { name: "Blizzard", group: "gaming", iconKey: "blizzard" },
  chatgpt: { name: "ChatGPT", group: "other", iconKey: "openai", aliases: ["openai"] },
  dailymotion: { name: "Dailymotion", group: "streaming", iconKey: "dailymotion" },
  discord: { name: "Discord", group: "messaging", iconKey: "discord" },
  disneyplus: { name: "Disney+", group: "streaming", iconKey: "disneyplus" },
  ebay: { name: "eBay", group: "shopping", iconKey: "ebay" },
  facebook: { name: "Facebook", group: "social", iconKey: "facebook" },
  fortnite: { name: "Fortnite", group: "gaming", iconKey: "fortnite" },
  "google-chat": { name: "Google Chat", group: "messaging", iconKey: "googlechat" },
  hbomax: { name: "HBO Max", group: "streaming", iconKey: "max", aliases: ["hbomax"] },
  hulu: { name: "Hulu", group: "streaming", iconKey: "hulu" },
  imgur: { name: "Imgur", group: "social", iconKey: "imgur" },
  instagram: { name: "Instagram", group: "social", iconKey: "instagram" },
  leagueoflegends: { name: "League of Legends", group: "gaming", iconKey: "leagueoflegends" },
  mastodon: { name: "Mastodon", group: "social", iconKey: "mastodon" },
  messenger: { name: "Messenger", group: "messaging", iconKey: "messenger" },
  minecraft: { name: "Minecraft", group: "gaming", iconKey: "minecraft" },
  netflix: { name: "Netflix", group: "streaming", iconKey: "netflix" },
  pinterest: { name: "Pinterest", group: "social", iconKey: "pinterest" },
  "playstation-network": { name: "PlayStation Network", group: "gaming", iconKey: "playstation" },
  primevideo: { name: "Prime Video", group: "streaming", iconKey: "primevideo" },
  reddit: { name: "Reddit", group: "social", iconKey: "reddit" },
  roblox: { name: "Roblox", group: "gaming", iconKey: "roblox" },
  signal: { name: "Signal", group: "messaging", iconKey: "signal" },
  skype: { name: "Skype", group: "messaging", iconKey: "skype" },
  snapchat: { name: "Snapchat", group: "social", iconKey: "snapchat" },
  spotify: { name: "Spotify", group: "streaming", iconKey: "spotify" },
  steam: { name: "Steam", group: "gaming", iconKey: "steam" },
  telegram: { name: "Telegram", group: "messaging", iconKey: "telegram" },
  tiktok: { name: "TikTok", group: "social", iconKey: "tiktok" },
  tinder: { name: "Tinder", group: "social", iconKey: "tinder" },
  tumblr: { name: "Tumblr", group: "social", iconKey: "tumblr" },
  twitch: { name: "Twitch", group: "streaming", iconKey: "twitch" },
  twitter: { name: "X (Twitter)", group: "social", iconKey: "x", aliases: ["twitter"] },
  vimeo: { name: "Vimeo", group: "streaming", iconKey: "vimeo" },
  vk: { name: "VK", group: "social", iconKey: "vk" },
  whatsapp: { name: "WhatsApp", group: "messaging", iconKey: "whatsapp" },
  xboxlive: { name: "Xbox Live", group: "gaming", iconKey: "xbox" },
  youtube: { name: "YouTube", group: "streaming", iconKey: "youtube" },
  zoom: { name: "Zoom", group: "messaging", iconKey: "zoom" },
};
```

IDs futuros recebem `humanize(id)`, grupo `other` e `iconKey` igual ao ID.

- [ ] **Step 4: Criar o atualizador reprodutível do snapshot**

O script buscará a árvore, baixará somente `services/<id>`, normalizará linhas, exigirá todos os IDs do registro e gravará JSON ordenado:

```ts
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { SERVICE_PRESENTATION } from "../src/integrations/service-metadata.js";

const treeResponse = await fetch("https://api.github.com/repos/nextdns/services/git/trees/main?recursive=1", {
  headers: { Accept: "application/vnd.github+json", "User-Agent": "nextdns-parental-control" },
});
if (!treeResponse.ok) throw new Error(`GitHub HTTP ${treeResponse.status}`);
const tree = await treeResponse.json() as { sha: string; tree: Array<{ path: string; type: string }> };
const paths = tree.tree.filter(item => item.type === "blob" && /^services\/[^/]+$/.test(item.path)).map(item => item.path).sort();
const services = await Promise.all(paths.map(async path => {
  const response = await fetch(`https://raw.githubusercontent.com/nextdns/services/main/${path}`);
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  const domains = [...new Set((await response.text()).split(/\r?\n/).map(line => line.trim().toLowerCase()).filter(line => line && !line.startsWith("#")))].sort();
  return { id: path.slice("services/".length), domains };
}));
const missing = Object.keys(SERVICE_PRESENTATION).filter(id => !services.some(service => service.id === id));
if (missing.length) throw new Error(`Serviços ausentes: ${missing.join(", ")}`);
await writeFile(resolve("src/integrations/nextdns-services.snapshot.json"), `${JSON.stringify({ sourceCommit: tree.sha, services }, null, 2)}\n`, "utf8");
```

Adicionar `"catalog:update": "tsx scripts/update-bundled-catalog.ts"` e executar `npm run catalog:update`.

- [ ] **Step 5: Enriquecer o serviço e economizar downloads semanais**

`CatalogServiceItem` passa a incluir `group` e `iconKey`. Tanto GitHub quanto banco e fallback passam por `decorateService`. `refreshFromGithub(stored)` retorna o snapshot armazenado com `refreshedAt` renovado quando `tree.sha === stored.sourceCommit`, sem baixar os blobs.

- [ ] **Step 6: Rodar testes, typecheck e commit**

Run: `npm test -- tests/integrations/catalog-service.test.ts && npm run typecheck`

Expected: PASS.

Commit:

```powershell
git add package.json package-lock.json scripts/update-bundled-catalog.ts src/integrations tests/integrations/catalog-service.test.ts
git commit -m "feat: completar catálogo oficial de serviços"
```

## Task 2: Contrato seguro para criação em lote

**Files:**
- Modify: `src/domain/rule-schema.ts`
- Create: `tests/domain/bulk-rule-schema.test.ts`

- [ ] **Step 1: Escrever os testes de validação do lote**

```ts
const sevenDays = Array.from({ length: 7 }, (_, index) => ({
  weekday: index + 1,
  quotaMinutes: null,
  windows: [{ start: "18:00", end: "20:00" }],
}));
const validBatch = {
  serviceIds: ["youtube"],
  enabled: true,
  scheduleEnabled: true,
  quotaEnabled: false,
  days: sevenDays,
};

test("normalizes a valid batch with independent service ids", () => {
  const parsed = parseBulkServiceRuleInput({
    serviceIds: [" YouTube ", "NETFLIX"],
    enabled: true,
    scheduleEnabled: true,
    quotaEnabled: false,
    days: sevenDays,
  });
  expect(parsed.serviceIds).toEqual(["youtube", "netflix"]);
});

test.each([
  { serviceIds: ["youtube", "youtube"], message: "duplicados" },
  { serviceIds: [], message: "serviço" },
  { serviceIds: Array.from({ length: 51 }, (_, index) => `service-${index}`), message: "50" },
])("rejects an invalid batch", ({ serviceIds, message }) => {
  expect(() => parseBulkServiceRuleInput({ ...validBatch, serviceIds })).toThrow(message);
});
```

- [ ] **Step 2: Rodar o teste e confirmar a falha**

Run: `npm test -- tests/domain/bulk-rule-schema.test.ts`

Expected: FAIL porque `parseBulkServiceRuleInput` ainda não existe.

- [ ] **Step 3: Extrair validações semanais e implementar o parser**

Reutilizar `daySchema` e a mesma validação de agenda/cota:

```ts
const bulkServiceRuleInputSchema = z.object({
  serviceIds: z.array(z.string().trim().min(1).max(80)).min(1, "Selecione ao menos um serviço").max(50),
  enabled: z.boolean(),
  scheduleEnabled: z.boolean(),
  quotaEnabled: z.boolean(),
  days: z.array(daySchema),
}).superRefine(validatePolicyConfiguration);

export function parseBulkServiceRuleInput(input: unknown): BulkServiceRuleInput {
  const parsed = bulkServiceRuleInputSchema.parse(input);
  const serviceIds = parsed.serviceIds.map(id => id.toLowerCase().replaceAll(" ", "-"));
  if (new Set(serviceIds).size !== serviceIds.length) throw new Error("O lote contém serviços duplicados");
  return { ...parsed, serviceIds };
}
```

- [ ] **Step 4: Rodar testes e commit**

Run: `npm test -- tests/domain/bulk-rule-schema.test.ts tests/domain/rule-schema.test.ts`

Expected: PASS.

Commit:

```powershell
git add src/domain/rule-schema.ts tests/domain/bulk-rule-schema.test.ts
git commit -m "feat: validar criação individual em lote"
```

## Task 3: Persistência transacional e liberações duráveis

**Files:**
- Create: `migrations/003_pending_target_releases.sql`
- Modify: `src/db/rule-repository.ts`
- Modify: `tests/db/rule-repository.test.ts`

- [ ] **Step 1: Escrever testes que exigem atomicidade, cancelamento de exceção e fila**

Adicionar quatro casos:

```ts
const adminId = "11111111-1111-4111-8111-111111111111";
const netflixInput = {
  ...ruleInput,
  name: "Netflix",
  targets: [{ kind: "service" as const, id: "netflix" }],
};
const override = {
  mode: "allow" as const,
  expiresAt: new Date("2026-08-25T20:00:00Z"),
  createdBy: adminId,
};

test("creates one independent rule per service in one transaction", async () => {
  const created = await repository.createMany([
    ruleInput,
    { ...ruleInput, name: "Netflix", targets: [{ kind: "service", id: "netflix" }] },
  ], adminId);
  expect(created.map(rule => rule.name)).toEqual(["YouTube", "Netflix"]);
  expect(created.every(rule => rule.targets.length === 1)).toBe(true);
});

test("rolls back the complete batch on a target conflict", async () => {
  await repository.create(ruleInput, adminId);
  await expect(repository.createMany([
    { ...ruleInput, name: "Netflix", targets: [{ kind: "service", id: "netflix" }] },
    { ...ruleInput, name: "Outro YouTube" },
  ], adminId)).rejects.toThrow("já pertence");
  expect((await repository.list()).map(rule => rule.name)).toEqual(["YouTube"]);
});

test("clears the override and queues a removed target during update", async () => {
  const created = await repository.create(ruleInput, adminId);
  await repository.setOverride(created.id, override);
  await repository.update(created.id, netflixInput, adminId);
  expect((await repository.getById(created.id))?.override).toBeNull();
  expect(await repository.listPendingTargetReleases()).toEqual([
    expect.objectContaining({ kind: "service", id: "youtube" }),
  ]);
});
```

O quarto caso excluirá uma regra e confirmará que a liberação continua registrada depois do `DELETE` em `rules`.

- [ ] **Step 2: Rodar os testes e confirmar a falha**

Run: `npm test -- tests/db/rule-repository.test.ts`

Expected: FAIL pela ausência de `createMany`, cancelamento na edição e fila durável.

- [ ] **Step 3: Adicionar a migração aditiva**

```sql
CREATE TABLE parental_control.pending_target_releases (
  id uuid PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('service', 'category', 'domain')),
  external_id text NOT NULL,
  created_by_panel boolean NOT NULL DEFAULT false,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  requested_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, external_id)
);
CREATE INDEX pending_target_releases_due_idx
  ON parental_control.pending_target_releases (next_attempt_at, requested_at);
```

- [ ] **Step 4: Refatorar inserção e implementar `createMany`**

Criar `insertRule(client, rule, userId)` e fazer `create` delegar a `createMany([input], userId)`. `createMany` valida todos os itens antes de `BEGIN`, insere cada regra e auditoria e só então confirma.

```ts
async createMany(inputs: unknown[], userId: string): Promise<RuleRecord[]> {
  const rules = inputs.map(parseRuleInput);
  const ids = rules.map(() => randomUUID());
  const client = await this.pool.connect();
  try {
    await client.query("BEGIN");
    for (const [index, rule] of rules.entries()) await this.insertRule(client, ids[index]!, rule, userId);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw this.mapConflict(error);
  } finally {
    client.release();
  }
  return Promise.all(ids.map(async id => (await this.getById(id))!));
}
```

- [ ] **Step 5: Tornar edição e exclusão recuperáveis**

Dentro da mesma transação de `update`:

- carregar configuração anterior e alvos com metadados;
- enfileirar cada alvo removido com `INSERT ... ON CONFLICT DO UPDATE`;
- remover qualquer liberação pendente para alvos reintroduzidos;
- apagar `overrides` e auditar `override.cleared` quando aplicável;
- auditar `{ before, after, overrideCleared }`.

Adicionar métodos `listPendingTargetReleases(now, limit)`, `completeTargetRelease(id)` e `failTargetRelease(id, error, nextAttemptAt)`.

- [ ] **Step 6: Rodar testes, migrações e commit**

Run: `npm test -- tests/db/rule-repository.test.ts && npm run typecheck`

Expected: PASS com rollback integral e fila persistida.

Commit:

```powershell
git add migrations/003_pending_target_releases.sql src/db/rule-repository.ts tests/db/rule-repository.test.ts
git commit -m "feat: persistir lotes e liberações pendentes"
```

## Task 4: Status somente leitura e reconciliação econômica

**Files:**
- Modify: `src/worker/policy-reconciler.ts`
- Modify: `src/index.ts`
- Modify: `tests/worker/policy-reconciler.test.ts`

- [ ] **Step 1: Escrever testes de leitura sem NextDNS e backoff da fila**

```ts
const adminId = "11111111-1111-4111-8111-111111111111";

test("calculates dashboard statuses without contacting NextDNS", async () => {
  await rules.create(input, adminId);
  const setTargetState = vi.fn();
  const reconciler = new PolicyReconciler({
    ruleRepository: rules,
    usageRepository: usage,
    syncRepository: sync,
    nextDns: { setTargetState },
    timezone: "America/Sao_Paulo",
    logFailureGraceMinutes: 30,
  });
  const statuses = await reconciler.getStatuses(new Date("2026-08-24T15:01:00Z"));
  expect(statuses[0]).toEqual(expect.objectContaining({ ruleId: expect.any(String), appliedState: "pending" }));
  expect(setTargetState).not.toHaveBeenCalled();
});

test("retries a queued target release without losing it on failure", async () => {
  const rule = await rules.create(input, adminId);
  await rules.remove(rule.id, adminId);
  const setTargetState = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(false);
  const reconciler = new PolicyReconciler({
    ruleRepository: rules,
    usageRepository: usage,
    syncRepository: sync,
    nextDns: { setTargetState },
    timezone: "America/Sao_Paulo",
    logFailureGraceMinutes: 30,
  });
  const now = new Date("2026-08-24T15:01:00Z");
  const future = new Date("2026-08-24T15:04:00Z");
  const later = new Date("2026-08-24T15:10:00Z");
  await reconciler.reconcile(now);
  expect((await rules.listPendingTargetReleases(future))[0]).toEqual(expect.objectContaining({ attempts: 1 }));
  await reconciler.reconcile(future);
  expect(await rules.listPendingTargetReleases(later)).toEqual([]);
});
```

Adicionar um caso que confirma ausência de drift antes de seis horas e drift forçado por `reconcile(now, { forceDrift: true })`.

- [ ] **Step 2: Rodar os testes e confirmar a falha**

Run: `npm test -- tests/worker/policy-reconciler.test.ts`

Expected: FAIL porque leitura e reconciliação ainda são o mesmo método.

- [ ] **Step 3: Separar cálculo e aplicação**

Criar um método privado `evaluateRules(now)` compartilhado por:

```ts
async getStatuses(now = new Date()): Promise<RuleStatus[]> {
  return (await this.evaluateRules(now)).map(context => context.status);
}

async reconcile(now = new Date(), options: { forceDrift?: boolean } = {}): Promise<RuleStatus[]> {
  await this.releasePendingTargets(now);
  const contexts = await this.evaluateRules(now);
  for (const context of contexts) await this.applyContext(context, now, options.forceDrift === true);
  return contexts.map(context => context.status);
}
```

Estender `appliedState` para `allowed | blocked | pending | error`. O cálculo somente leitura usa `lastAppliedActive` e `lastError`; nenhuma função do `nextDns` é chamada.

- [ ] **Step 4: Reduzir drift automático e processar liberações**

Definir `DRIFT_CHECK_INTERVAL_MS = 6 * 60 * 60_000`. Para falha da fila, usar backoff persistido de `min(6h, 2^attempts minutos)`; domínio criado pelo painel é removido, demais alvos são apenas desativados.

Em `src/index.ts`, manter a reconciliação por minuto para transições e usar `forceDrift: true` somente em “Sincronizar agora”.

- [ ] **Step 5: Rodar testes e commit**

Run: `npm test -- tests/worker/policy-reconciler.test.ts tests/integrations/nextdns-client.test.ts`

Expected: PASS e zero chamadas externas em `getStatuses`.

Commit:

```powershell
git add src/worker/policy-reconciler.ts src/index.ts tests/worker/policy-reconciler.test.ts
git commit -m "feat: separar status da reconciliação NextDNS"
```

## Task 5: API de lote, catálogo configurado e edição efetiva

**Files:**
- Modify: `src/http/app.ts`
- Modify: `tests/http/app.test.ts`

- [ ] **Step 1: Escrever testes HTTP que falham**

Cobrir:

```ts
test("creates independent service rules through the protected bulk endpoint", async () => {
  const app = makeApp();
  const response = await request(app)
    .post("/api/rules/bulk")
    .set("Cookie", "pc_access=access-token; pc_csrf=csrf-token")
    .set("x-csrf-token", "csrf-token")
    .send({
      serviceIds: ["youtube", "netflix"],
      enabled: true,
      scheduleEnabled: true,
      quotaEnabled: false,
      days: baseRule.days,
    })
    .expect(201);
  expect(response.body.rules).toHaveLength(2);
  expect(response.body.rules.map((rule: RuleRecord) => rule.targets[0].id)).toEqual(["youtube", "netflix"]);
});

test("serves dashboard state without running reconciliation", async () => {
  const getStatuses = vi.fn().mockResolvedValue([]);
  const reconcile = vi.fn().mockResolvedValue([]);
  const app = makeApp(undefined, undefined, { getStatuses, reconcile });
  await request(app).get("/api/dashboard").set("Cookie", "pc_access=access-token").expect(200);
  expect(getStatuses).toHaveBeenCalledTimes(1);
  expect(reconcile).not.toHaveBeenCalled();
});

test("marks catalog services that already have an individual rule", async () => {
  const app = makeApp();
  const rules = new RuleRepository(pool);
  await rules.create(baseRule, adminId);
  const response = await request(app).get("/api/catalog").set("Cookie", "pc_access=access-token").expect(200);
  expect(response.body.services.find((item: { id: string }) => item.id === "youtube").configuredRuleId).toBeTruthy();
});
```

Atualizar o helper `makeApp` para aceitar um terceiro argumento parcial do reconciliador e fornecer mocks padrão para `getStatuses` e `reconcile`.

Adicionar CSRF inválido, ID inexistente, lote acima de 50, rollback por conflito e edição que retorna com `override: null`.

- [ ] **Step 2: Rodar o teste e confirmar a falha**

Run: `npm test -- tests/http/app.test.ts`

Expected: FAIL por ausência do endpoint, `getStatuses` e enriquecimento.

- [ ] **Step 3: Implementar `POST /api/rules/bulk`**

O handler valida, consulta o catálogo local, rejeita IDs ausentes, gera um `RuleInput` por serviço e chama `createMany`:

```ts
const bulk = parseBulkServiceRuleInput(request.body);
const catalog = await dependencies.catalog.getCatalog();
const byId = new Map(catalog.services.map(service => [service.id, service]));
const missing = bulk.serviceIds.filter(id => !byId.has(id));
if (missing.length) throw new Error(`Serviços não encontrados: ${missing.join(", ")}`);
const rules = await dependencies.rules.createMany(bulk.serviceIds.map(id => ({
  name: byId.get(id)!.name,
  enabled: bulk.enabled,
  scheduleEnabled: bulk.scheduleEnabled,
  quotaEnabled: bulk.quotaEnabled,
  targets: [{ kind: "service" as const, id }],
  days: bulk.days,
})), request.user!.id);
await dependencies.reconciler.reconcile();
response.status(201).json({ rules });
```

Aplicar CSRF e um rate limit dedicado de 20 lotes por 15 minutos.

- [ ] **Step 4: Tornar GETs locais e atualizar rotas mutáveis**

- `/api/dashboard` chama `getStatuses`, nunca `reconcile`.
- `/api/catalog` combina snapshot e regras locais para `configuredRuleId`.
- `PUT /api/rules/:id` salva primeiro; a fila durável libera o alvo antigo durante a reconciliação.
- `DELETE /api/rules/:id` enfileira e exclui em transação; reconciliação processa a fila.

- [ ] **Step 5: Rodar testes de segurança e commit**

Run: `npm test -- tests/http/app.test.ts tests/db/rule-repository.test.ts && npm run typecheck`

Expected: PASS.

Commit:

```powershell
git add src/http/app.ts tests/http/app.test.ts
git commit -m "feat: expor regras individuais em lote"
```

## Task 6: Logotipos locais e catálogo visual

**Files:**
- Create: `scripts/update-service-icons.ts`
- Create: `web/assets/service-icons.generated.ts`
- Create: `web/service-icons.ts`
- Create: `web/components/ServiceLogo.tsx`
- Create: `web/components/ServiceCatalog.tsx`
- Create: `tests/web/service-icons.test.ts`
- Create: `docs/THIRD_PARTY_NOTICES.md`
- Modify: `package.json`
- Modify: `package-lock.json`
- Modify: `web/types.ts`
- Modify: `web/styles/main.css`

- [ ] **Step 1: Instalar a fonte de ícones somente para geração**

Run: `npm install --save-dev simple-icons@16.28.0`

Expected: `package-lock.json` atualizado sem vulnerabilidades.

- [ ] **Step 2: Escrever o teste do registro visual**

```ts
test.each(["youtube", "netflix", "tiktok", "instagram", "whatsapp", "roblox", "steam"])(
  "resolves a local brand mark for %s",
  serviceId => expect(resolveServiceIcon(serviceId)).toEqual(expect.objectContaining({ path: expect.any(String), hex: expect.stringMatching(/^[0-9A-F]{6}$/i) })),
);

test("returns deterministic initials when the brand icon is unavailable", () => {
  expect(serviceVisualFallback("novo-servico", "Novo Serviço")).toEqual(expect.objectContaining({ initials: "NS" }));
});
```

- [ ] **Step 3: Criar o gerador de ícones selecionados**

`scripts/update-service-icons.ts` importa o namespace de `simple-icons`, resolve a tabela `id -> exportName`, grava somente `{title, hex, path}` usados em `web/assets/service-icons.generated.ts` e imprime os IDs que usarão fallback. Adicionar `"icons:update": "tsx scripts/update-service-icons.ts"` e executar `npm run icons:update`.

O mapa inclui os 43 IDs; ChatGPT usa `siOpenai`, Twitter usa `siX`, Xbox Live usa `siXbox` e PlayStation Network usa `siPlaystation`.

- [ ] **Step 4: Implementar logotipo e catálogo acessíveis**

`ServiceLogo` usa SVG local quando presente:

```tsx
export function ServiceLogo({ service, size = 40 }: Props) {
  const icon = resolveServiceIcon(service.id, service.iconKey);
  if (!icon) return <span className="service-logo fallback" style={{ width: size, height: size }} aria-hidden>{initials(service.name)}</span>;
  return <span className="service-logo" style={{ width: size, height: size, color: `#${icon.hex}` }} aria-hidden>
    <svg viewBox="0 0 24 24" focusable="false"><path fill="currentColor" d={icon.path} /></svg>
  </span>;
}
```

`ServiceCatalog` recebe `services`, `selectedIds`, `onToggle` e `onEditExisting`. Usa busca normalizada sem acentos, filtros Todos/Redes/Jogos/Streaming/Mensagens/Compras/Outros, botões com `aria-pressed` e barra fixa com a quantidade selecionada.

- [ ] **Step 5: Registrar licença e rodar testes**

`docs/THIRD_PARTY_NOTICES.md` registra Simple Icons 16.28.0, CC0-1.0 e o aviso de marcas do projeto.

Run: `npm test -- tests/web/service-icons.test.ts && npm run typecheck && npm run build:web`

Expected: PASS; o navegador não contém URLs de CDN de logotipos.

- [ ] **Step 6: Commit**

```powershell
git add package.json package-lock.json scripts/update-service-icons.ts web/assets web/service-icons.ts web/components/ServiceLogo.tsx web/components/ServiceCatalog.tsx web/types.ts web/styles/main.css tests/web/service-icons.test.ts docs/THIRD_PARTY_NOTICES.md
git commit -m "feat: adicionar catálogo visual com logotipos locais"
```

## Task 7: Editor individual com várias janelas e cotas por dia

**Files:**
- Create: `web/rule-form.ts`
- Create: `web/components/WeeklyScheduleEditor.tsx`
- Create: `web/components/QuotaEditor.tsx`
- Modify: `web/pages/RuleEditor.tsx`
- Modify: `web/styles/main.css`
- Create: `tests/web/rule-form.test.ts`

- [ ] **Step 1: Escrever testes das transformações do formulário**

```ts
const initialDays = () => Array.from({ length: 7 }, (_, index) => ({
  weekday: index + 1,
  quotaMinutes: 60,
  windows: [{ start: "18:00", end: "20:00" }],
}));
const state = {
  enabled: true,
  scheduleEnabled: true,
  quotaEnabled: true,
  days: initialDays().map(day => day.weekday === 1 ? { ...day, quotaMinutes: 90 } : day),
};

test("builds one bulk payload without merging service usage", () => {
  expect(buildBulkPayload(state, ["youtube", "netflix"])).toEqual(expect.objectContaining({
    serviceIds: ["youtube", "netflix"],
    days: expect.arrayContaining([expect.objectContaining({ weekday: 1, quotaMinutes: 90 })]),
  }));
});

test("converts quota between hours/minutes and total minutes", () => {
  expect(quotaToParts(135)).toEqual({ hours: 2, minutes: 15 });
  expect(partsToQuota({ hours: 2, minutes: 15 })).toBe(135);
});

test("copies multiple windows to selected weekdays without sharing array references", () => {
  const copied = copyDayConfiguration(days, 0, [2, 3]);
  expect(copied[1]?.windows).toEqual(days[0]?.windows);
  expect(copied[1]?.windows).not.toBe(days[0]?.windows);
});
```

- [ ] **Step 2: Rodar testes e confirmar a falha**

Run: `npm test -- tests/web/rule-form.test.ts`

Expected: FAIL porque as funções ainda não existem.

- [ ] **Step 3: Implementar componentes semanais focados**

`WeeklyScheduleEditor` mostra um seletor de dia no celular e todos os dias no desktop, preserva zero ou mais janelas e oferece adicionar, duplicar, remover e copiar para dias escolhidos.

`QuotaEditor` apresenta dois campos numéricos por dia (`0–24` horas e `0–59` minutos), exige total entre 1 e 1440 e usa `partsToQuota` antes do envio.

- [ ] **Step 4: Refatorar `RuleEditor`**

Fluxo novo:

- criação abre `ServiceCatalog` e permite até 50 serviços;
- serviço configurado navega para `/regras/:configuredRuleId`;
- novo lote não exige nome, pois cada regra recebe o nome do serviço;
- categorias e domínios ficam em “Outros controles” e usam `POST /api/rules`;
- edição carrega uma regra, permite substituir seu único serviço e usa `PUT /api/rules/:id`;
- regras legadas com vários alvos permanecem editáveis no fluxo antigo;
- botões ficam desabilitados durante envio e erros são associados à etapa.

No envio de serviço novo:

```ts
await api<{ rules: Rule[] }>("/api/rules/bulk", {
  method: "POST",
  body: JSON.stringify(buildBulkPayload(formState, selectedServiceIds)),
});
```

- [ ] **Step 5: Rodar testes, typecheck e build**

Run: `npm test -- tests/web/rule-form.test.ts && npm run typecheck && npm run build:web`

Expected: PASS.

- [ ] **Step 6: Commit**

```powershell
git add web/rule-form.ts web/components/WeeklyScheduleEditor.tsx web/components/QuotaEditor.tsx web/pages/RuleEditor.tsx web/styles/main.css tests/web/rule-form.test.ts
git commit -m "feat: criar e editar limites individuais no celular"
```

## Task 8: Dashboard móvel, ações e navegação

**Files:**
- Create: `web/components/RuleCard.tsx`
- Modify: `web/pages/Dashboard.tsx`
- Modify: `web/components/Layout.tsx`
- Modify: `web/styles/main.css`
- Modify: `web/types.ts`

- [ ] **Step 1: Extrair o cartão individual da regra**

`RuleCard` recebe `rule`, `status`, `service`, `onReload` e mostra logotipo, nome, decisão, motivo, saldo, próxima transição e saúde aplicada. A ação principal é contextual; editar é link direto e excluir exige confirmação explícita.

```tsx
<ServiceLogo service={service ?? fallbackService(rule.name)} size={48} />
<span className={`state-pill ${status.decision}`}>{status.decision === "allowed" ? "Liberado" : "Bloqueado"}</span>
<Link className="rule-edit" to={`/regras/${rule.id}`}>Editar regra</Link>
```

- [ ] **Step 2: Tornar atualização do dashboard local e consciente da visibilidade**

Carregar imediatamente, atualizar a cada 60 segundos somente com `document.visibilityState === "visible"` e recarregar no evento `visibilitychange`. Como `/api/dashboard` agora é somente leitura local, nenhuma atualização chama NextDNS.

- [ ] **Step 3: Ajustar navegação e CSS mobile-first**

Navegação inferior: Início (`/`), Serviços (`/regras/nova`), Histórico (`/historico`) e Ajustes (`/integracao`). Auditoria permanece no menu desktop e acessível por Ajustes.

CSS obrigatório:

```css
.service-card,.rule-primary-action,.mobile-nav a { min-height:44px; }
.service-card { display:grid; grid-template-columns:auto 1fr auto; align-items:center; gap:12px; }
.editor-actions { position:sticky; bottom:calc(64px + env(safe-area-inset-bottom)); z-index:8; }
@media (max-width:600px) {
  .page { padding-inline:16px; }
  .service-catalog-grid,.rule-grid { grid-template-columns:1fr; }
  .day-panel:not(.active) { display:none; }
  .quota-fields { grid-template-columns:1fr 1fr; }
}
@media (prefers-reduced-motion:reduce) { *,*::before,*::after { scroll-behavior:auto!important; transition-duration:.01ms!important; } }
```

Garantir `padding-bottom` com `env(safe-area-inset-bottom)`, foco visível e ausência de hover obrigatório.

- [ ] **Step 4: Rodar typecheck/build e commit**

Run: `npm run typecheck && npm run build:web`

Expected: PASS.

Commit:

```powershell
git add web/components/RuleCard.tsx web/pages/Dashboard.tsx web/components/Layout.tsx web/styles/main.css web/types.ts
git commit -m "feat: adaptar dashboard e navegação para celular"
```

## Task 9: E2E, documentação e verificação completa

**Files:**
- Modify: `scripts/preview.ts`
- Modify: `tests/e2e/parental-control.spec.ts`
- Create: `tests/e2e/mobile-catalog.spec.ts`
- Modify: `playwright.config.ts`
- Modify: `README.md`
- Modify: `docs/API.md`
- Modify: `docs/ARCHITECTURE.md`
- Modify: `docs/DEVELOPMENT.md`

- [ ] **Step 1: Atualizar o preview para o contrato somente leitura**

O mock implementará `getStatuses` separadamente de `reconcile`, retornará o catálogo completo e permitirá que o E2E use o endpoint em lote sem chamar NextDNS.

- [ ] **Step 2: Escrever o E2E desktop do lote e da edição**

O teste fará login, pesquisará YouTube e Netflix, selecionará ambos, adicionará duas janelas na segunda-feira, definirá 1h30, criará o lote, abrirá YouTube, aplicará exceção, editará para 2h15 e confirmará que a exceção foi cancelada.

```ts
await page.getByPlaceholder("Buscar serviço").fill("YouTube");
await page.getByRole("button", { name: /Selecionar YouTube/ }).click();
await page.getByPlaceholder("Buscar serviço").fill("Netflix");
await page.getByRole("button", { name: /Selecionar Netflix/ }).click();
await page.getByRole("button", { name: "Configurar 2 serviços" }).click();
await page.getByRole("button", { name: "Adicionar janela" }).click();
await page.getByLabel("Horas de segunda-feira").fill("1");
await page.getByLabel("Minutos de segunda-feira").fill("30");
```

- [ ] **Step 3: Escrever o E2E móvel**

Definir viewport `375x812`, validar filtros fixos, alvos de toque, criação, navegação inferior e ausência de overflow. Repetir a verificação estrutural em `320x720`:

```ts
expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
await expect(page.getByRole("navigation", { name: "Navegação principal" })).toBeVisible();
```

- [ ] **Step 4: Atualizar documentação pública**

- `README.md`: 43 serviços, regras individuais, logotipos locais e edição.
- `docs/API.md`: `POST /api/rules/bulk`, payload, resposta e `configuredRuleId`.
- `docs/ARCHITECTURE.md`: fila durável, status somente leitura e drift de seis horas.
- `docs/DEVELOPMENT.md`: `npm run catalog:update`, `npm run icons:update` e testes móveis.

- [ ] **Step 5: Rodar a pipeline local completa**

Run:

```powershell
npm run typecheck
npm test
npm run build
npm run test:e2e
docker build -t nextdns-parental-control:0.1.9 .
docker run --rm --read-only --user 1000:1000 nextdns-parental-control:0.1.9 node -e "Promise.all([import('./dist/server/http/app.js'),import('./dist/server/integrations/nextdns-client.js')]).then(()=>console.log('image-smoke-ok'))"
```

Expected: typecheck, todos os testes, builds, E2E e smoke passam; saída final `image-smoke-ok`.

- [ ] **Step 6: Commit de documentação e aceitação**

```powershell
git add scripts/preview.ts tests/e2e playwright.config.ts README.md docs/API.md docs/ARCHITECTURE.md docs/DEVELOPMENT.md
git commit -m "test: validar catálogo e edição responsiva"
```

## Task 10: Revisão, integração, publicação e deploy

**Files:**
- Modify: `package.json`
- Modify: `package-lock.json`
- Modify: `deploy/stack.yml`
- Modify: `README.md`
- Modify: `docs/DEPLOYMENT.md`

- [ ] **Step 1: Atualizar a versão da imagem para 0.1.9**

Run: `npm version 0.1.9 --no-git-tag-version`

Atualizar a imagem padrão em `deploy/stack.yml`, README e guia de implantação para `nextdns-parental-control:0.1.9`.

- [ ] **Step 2: Executar revisão de segurança e diff**

Run:

```powershell
git diff --check
git status --short
rg -n "NEXTDNS_API_KEY\s*=\s*\S+|SUPABASE_ANON_KEY\s*=\s*\S+|DATABASE_PASSWORD\s*=\s*\S+" --glob '!*.local' --glob '!.env*'
```

Expected: nenhum whitespace inválido e nenhuma credencial real encontrada.

- [ ] **Step 3: Reexecutar a pipeline depois do versionamento**

Run: `npm run typecheck && npm test && npm run build && npm run test:e2e`

Expected: PASS.

- [ ] **Step 4: Commit da versão**

```powershell
git add package.json package-lock.json deploy/stack.yml README.md docs/DEPLOYMENT.md
git commit -m "release: preparar controle parental 0.1.9"
```

- [ ] **Step 5: Finalizar a branch com `superpowers:finishing-a-development-branch`**

Integrar a branch aprovada em `main`, preservar a worktree até a validação de produção e executar `git push origin main`.

- [ ] **Step 6: Implantar sem expor secrets**

No nó manager, construir `nextdns-parental-control:0.1.9` a partir do commit publicado, reutilizar `ADMIN_USER_ID`, `NEXTDNS_PROFILE_ID` e Docker secrets já instalados e executar:

```sh
APP_IMAGE=nextdns-parental-control:0.1.9 docker stack deploy -c deploy/stack.yml nextdns-parental
docker service ps nextdns-parental_app --no-trunc
docker service inspect nextdns-parental_app --format '{{json .Endpoint.Ports}}'
curl --fail https://dns.filipeivopereira.com/health
```

Expected: serviço `1/1`, portas `null`, HTTPS 200 e imagem anterior ainda disponível para rollback.

- [ ] **Step 7: Testar login e leitura sem gerar regras**

Fazer login com o administrador já configurado, abrir dashboard e catálogo, confirmar os 43 serviços e editar somente se houver regra existente. Não criar tráfego DNS de piloto nem modificar configuração de logs sem nova autorização.
