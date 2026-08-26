# Bloqueio Amplo de Serviços Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Aplicar o bloqueio nativo e uma Denylist ampla, rastreável e econômica para todos os serviços do catálogo NextDNS.

**Architecture:** Um módulo puro compõe e reduz os domínios oficiais e suplementares. Uma persistência separada mantém reivindicações por alvo e propriedade das entradas derivadas; o reconciliador agrega o desejo de todas as regras e usa uma operação em lote do cliente NextDNS, com uma leitura por coleção e somente escritas divergentes.

**Tech Stack:** Node.js 24, TypeScript, Express, PostgreSQL 15, React/Vite, Vitest, pg-mem e API NextDNS.

---

## Estrutura de arquivos

- Criar `src/domain/service-domain-policy.ts`: complementos, normalização, deduplicação e redução segura.
- Criar `tests/domain/service-domain-policy.test.ts`: cobertura dos complementos e proteção contra pais genéricos.
- Modificar `src/integrations/catalog-service.ts`: publicar domínios efetivos e domínios otimizados de bloqueio.
- Modificar `tests/integrations/catalog-service.test.ts`: validar decoração ampla do catálogo.
- Criar `migrations/004_service_domain_enforcement.sql`: estados globais e reivindicações por alvo.
- Criar `src/db/service-domain-repository.ts`: sincronização de reivindicações, estado remoto e coleta de órfãos.
- Criar `tests/db/service-domain-repository.test.ts`: propriedade, compartilhamento, mudança de snapshot e cascade.
- Modificar `src/integrations/nextdns-client.ts`: reconciliação em lote por tipo de alvo.
- Modificar `tests/integrations/nextdns-client.test.ts`: uma leitura por lote, escritas diferenciais e erros parciais.
- Modificar `src/worker/policy-reconciler.ts`: expansão, agregação, aplicação e estado composto.
- Modificar `tests/worker/policy-reconciler.test.ts`: bloqueio em duas camadas, compartilhamento, edição e limpeza.
- Modificar `src/index.ts`: injetar catálogo e repositório de domínios no reconciliador e no coletor.
- Modificar `web/types.ts`, `web/components/ServiceCatalog.tsx` e `web/styles/main.css`: indicador móvel de cobertura ampla.
- Modificar `tests/web/service-catalog.test.ts` e `tests/e2e/service-rule-editor.spec.ts`: cobertura da apresentação.
- Modificar `README.md`, `docs/ARCHITECTURE.md`, `docs/API.md`, `docs/OPERATIONS.md`, `docs/DEPLOYMENT.md`, `docs/SECURITY.md` e `docs/THIRD_PARTY_NOTICES.md`: funcionamento, links, efeitos colaterais e operação.

### Task 1: Política pura de domínios

**Files:**
- Create: `src/domain/service-domain-policy.ts`
- Create: `tests/domain/service-domain-policy.test.ts`

- [ ] **Step 1: Write the failing coverage tests**

```ts
import { describe, expect, test } from "vitest";
import {
  buildServiceDomainPolicy,
  supplementalDomainsForService,
} from "../../src/domain/service-domain-policy.js";

test("covers every approved YouTube endpoint without broadening googleapis.com", () => {
  const policy = buildServiceDomainPolicy("youtube", ["youtube.com"]);
  expect(policy.domains).toContain("youtubei.googleapis.com");
  expect(policy.blockingDomains).toContain("youtubei.googleapis.com");
  expect(policy.blockingDomains).not.toContain("googleapis.com");
});

test("uses an explicit parent to cover redundant children", () => {
  const policy = buildServiceDomainPolicy("instagram", ["instagram.com"]);
  expect(policy.domains).toContain("graph.instagram.com");
  expect(policy.blockingDomains).toContain("instagram.com");
  expect(policy.blockingDomains).not.toContain("graph.instagram.com");
});

test.each(["instagram", "facebook", "youtube", "playstation-network"])(
  "%s exposes versioned supplements",
  (serviceId) => expect(supplementalDomainsForService(serviceId).length).toBeGreaterThan(0),
);
```

- [ ] **Step 2: Run the test and verify RED**

Run: `npm test -- tests/domain/service-domain-policy.test.ts`  
Expected: FAIL because `service-domain-policy.ts` does not exist.

- [ ] **Step 3: Implement the policy module**

```ts
const SUPPLEMENTS: Readonly<Record<string, readonly string[]>> = {
  instagram: ["instagram.com", "www.instagram.com", "i.instagram.com", "graph.instagram.com", "graph-fallback.instagram.com", "cdninstagram.com"],
  facebook: ["facebook.com", "www.facebook.com", "m.facebook.com", "mbasic.facebook.com", "touch.facebook.com", "mobile.facebook.com", "graph.facebook.com", "b-graph.facebook.com", "graph-fallback.facebook.com", "z-m-graph.facebook.com", "connect.facebook.com", "connect.facebook.net", "fb.com", "fb.me", "fbcdn.net", "fbsbx.com", "facebook.net"],
  youtube: ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "kids.youtube.com", "studio.youtube.com", "youtu.be", "youtube-nocookie.com", "youtubeeducation.com", "youtubei.googleapis.com", "youtube.googleapis.com", "s.youtube.com", "ytimg.com", "i.ytimg.com", "ggpht.com", "googlevideo.com"],
  "playstation-network": ["playstation.com", "playstation.net", "playstation.org", "playstationnetwork.com", "sonyentertainmentnetwork.com", "scea.com", "scei.co.jp", "sonyinteractive.com"],
};

export function buildServiceDomainPolicy(serviceId: string, officialDomains: string[]) {
  const domains = normalizeAndSort([...officialDomains, ...supplementalDomainsForService(serviceId)]);
  const blockingDomains = domains.filter(
    (candidate) => !domains.some((parent) => parent !== candidate && candidate.endsWith(`.${parent}`)),
  );
  return { domains, blockingDomains };
}
```

- [ ] **Step 4: Run the test and verify GREEN**

Run: `npm test -- tests/domain/service-domain-policy.test.ts`  
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/domain/service-domain-policy.ts tests/domain/service-domain-policy.test.ts
git commit -m "feat: define broad service domain policies"
```

### Task 2: Catálogo efetivo

**Files:**
- Modify: `src/integrations/catalog-service.ts`
- Modify: `tests/integrations/catalog-service.test.ts`
- Modify: `web/types.ts`

- [ ] **Step 1: Write the failing catalog test**

```ts
const youtube = catalog.services.find((service) => service.id === "youtube");
expect(youtube?.domains).toContain("ggpht.com");
expect(youtube?.blockingDomains).toContain("ggpht.com");
expect(youtube?.blockingDomainCount).toBe(youtube?.blockingDomains.length);
```

- [ ] **Step 2: Run the test and verify RED**

Run: `npm test -- tests/integrations/catalog-service.test.ts`  
Expected: FAIL because the catalog has no broad blocking metadata.

- [ ] **Step 3: Decorate every official service**

Change `decorateService` to call `buildServiceDomainPolicy(service.id, service.domains)` and return:

```ts
return {
  id: service.id,
  name: presentation.name,
  domains: policy.domains,
  blockingDomains: policy.blockingDomains,
  blockingDomainCount: policy.blockingDomains.length,
  protectionMode: "broad",
  group: presentation.group,
  iconKey: presentation.iconKey,
};
```

Extend the server and browser `CatalogServiceItem` types with `blockingDomains`, `blockingDomainCount` and `protectionMode`.

- [ ] **Step 4: Run focused tests**

Run: `npm test -- tests/integrations/catalog-service.test.ts tests/web/service-catalog.test.ts`  
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/integrations/catalog-service.ts tests/integrations/catalog-service.test.ts web/types.ts
git commit -m "feat: expose broad protection coverage in catalog"
```

### Task 3: Persistência de entradas derivadas

**Files:**
- Create: `migrations/004_service_domain_enforcement.sql`
- Create: `src/db/service-domain-repository.ts`
- Create: `tests/db/service-domain-repository.test.ts`

- [ ] **Step 1: Write failing repository tests**

```ts
const target = (await rules.create(ruleInput, adminId)).targets[0]!;
await domains.replaceClaims(target.recordId, "youtube", [
  { domain: "youtube.com", source: "official" },
  { domain: "googlevideo.com", source: "official" },
]);
expect(await domains.listEntries()).toEqual(
  expect.arrayContaining([
    expect.objectContaining({ domain: "youtube.com", targetIds: [target.recordId] }),
  ]),
);
await domains.markApplied("youtube.com", true, true);
await rules.remove(rule.id, adminId);
expect(await domains.listEntries()).toEqual(
  expect.arrayContaining([
    expect.objectContaining({ domain: "youtube.com", targetIds: [], createdByPanel: true }),
  ]),
);
```

Add a second target claiming the same domain and assert both target IDs are retained until each target is removed.

- [ ] **Step 2: Run the test and verify RED**

Run: `npm test -- tests/db/service-domain-repository.test.ts`  
Expected: FAIL because migration 004 and repository are absent.

- [ ] **Step 3: Add the additive migration**

```sql
CREATE TABLE parental_control.managed_service_domains (
  domain text PRIMARY KEY,
  created_by_panel boolean NOT NULL DEFAULT false,
  last_applied_active boolean,
  last_applied_at timestamptz,
  last_error text
);

CREATE TABLE parental_control.service_domain_claims (
  target_id uuid NOT NULL REFERENCES parental_control.targets(id) ON DELETE CASCADE,
  service_id text NOT NULL,
  domain text NOT NULL REFERENCES parental_control.managed_service_domains(domain) ON DELETE CASCADE,
  source text NOT NULL CHECK (source IN ('official', 'supplemental')),
  PRIMARY KEY (target_id, domain)
);

CREATE INDEX service_domain_claims_domain_idx
  ON parental_control.service_domain_claims (domain);
```

- [ ] **Step 4: Implement the repository**

Provide these exact methods:

```ts
replaceClaims(
  targetId: string,
  serviceId: string,
  domains: Array<{ domain: string; source: "official" | "supplemental" }>,
): Promise<void>
listEntries(): Promise<Array<{
  domain: string;
  targetIds: string[];
  createdByPanel: boolean;
  lastAppliedActive: boolean | null;
  lastAppliedAt: Date | null;
  lastError: string | null;
}>>
markApplied(domain: string, active: boolean, created: boolean, error?: string | null): Promise<void>
removeLocalEntry(domain: string): Promise<void>
getCoverageState(targetId: string, desiredActive: boolean): Promise<"complete" | "pending" | "error">
```

`replaceClaims` compares the conjunto atual e faz somente inserções e remoções diferentes. `markApplied` preserves ownership using `created_by_panel OR $3`.

- [ ] **Step 5: Run repository tests**

Run: `npm test -- tests/db/service-domain-repository.test.ts tests/db/rule-repository.test.ts`  
Expected: PASS, including cascade after rule deletion.

- [ ] **Step 6: Commit**

```powershell
git add migrations/004_service_domain_enforcement.sql src/db/service-domain-repository.ts tests/db/service-domain-repository.test.ts
git commit -m "feat: persist managed service domain ownership"
```

### Task 4: Cliente NextDNS em lote

**Files:**
- Modify: `src/integrations/nextdns-client.ts`
- Modify: `tests/integrations/nextdns-client.test.ts`

- [ ] **Step 1: Write failing batch tests**

```ts
const results = await client.syncTargetStates([
  { kind: "domain", id: "youtube.com", active: true },
  { kind: "domain", id: "googlevideo.com", active: true },
]);
expect(calls.filter((call) => call.method === "GET")).toHaveLength(1);
expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
expect(results.get("domain:youtube.com")?.changed).toBe(false);
expect(results.get("domain:googlevideo.com")?.created).toBe(true);
```

Add a case where one write returns `{errors:[...]}` and the next item still completes, with the first result containing `error`.

- [ ] **Step 2: Run the test and verify RED**

Run: `npm test -- tests/integrations/nextdns-client.test.ts`  
Expected: FAIL because `syncTargetStates` is absent.

- [ ] **Step 3: Implement grouped reconciliation**

Add:

```ts
export interface ManagedTargetStateRequest extends ManagedTarget {
  active: boolean;
  remove?: boolean;
}

export interface ManagedTargetStateResult {
  changed: boolean;
  created: boolean;
  removed: boolean;
  error?: Error;
}

async syncTargetStates(
  requests: ManagedTargetStateRequest[],
): Promise<Map<string, ManagedTargetStateResult>>
```

Group requests by `kind`, call each collection endpoint once, use the observed snapshot for all comparisons, continue after item-level errors, and key results as `${kind}:${id}`. `remove` issues `DELETE` only when the item exists.

- [ ] **Step 4: Run integration tests**

Run: `npm test -- tests/integrations/nextdns-client.test.ts`  
Expected: PASS with one collection read per kind.

- [ ] **Step 5: Commit**

```powershell
git add src/integrations/nextdns-client.ts tests/integrations/nextdns-client.test.ts
git commit -m "feat: reconcile NextDNS targets in batches"
```

### Task 5: Reconciliador de duas camadas

**Files:**
- Modify: `src/worker/policy-reconciler.ts`
- Modify: `src/index.ts`
- Modify: `tests/worker/policy-reconciler.test.ts`
- Modify: `tests/http/app.test.ts`

- [ ] **Step 1: Write failing reconciler tests**

Create tests that inject `getServiceDomains` and `ServiceDomainRepository` and assert:

```ts
expect(syncTargetStates).toHaveBeenCalledWith(
  expect.arrayContaining([
    { kind: "service", id: "youtube", active: true },
    { kind: "domain", id: "youtube.com", active: true },
    { kind: "domain", id: "googlevideo.com", active: true },
    { kind: "domain", id: "ggpht.com", active: true },
  ]),
);
```

Also assert that two targets sharing a domain produce one active domain request; removing one rule does not remove it; deleting the last claim requests removal only when `createdByPanel` is true; and a domain error changes `appliedState` to `error`.

- [ ] **Step 2: Run the test and verify RED**

Run: `npm test -- tests/worker/policy-reconciler.test.ts`  
Expected: FAIL because the reconciler does not expand services.

- [ ] **Step 3: Implement the aggregate cycle**

Extend options with:

```ts
serviceDomains: ServiceDomainRepository;
getServiceDomains(): Promise<Map<string, string[]>>;
```

For each service target, call `replaceClaims`. Build native requests only for targets due by transition/error/drift. Read all managed entries, calculate `desiredActive` as the logical OR of the decisions of their target IDs, and add only entries due by transition/error/drift. Orphan entries use `{ active: false, remove: createdByPanel }`.

After `syncTargetStates`, persist every result. Delete a local orphan only after a successful remote cleanup. Determine the rule status using both target metadata and `getCoverageState`.

- [ ] **Step 4: Wire production dependencies**

Instantiate `ServiceDomainRepository(pool)` in `src/index.ts`. Inject a provider that returns `service.blockingDomains` from `catalog.getCatalog()` into `PolicyReconciler`; keep `service.domains` for log matching.

- [ ] **Step 5: Run worker and HTTP tests**

Run: `npm test -- tests/worker/policy-reconciler.test.ts tests/http/app.test.ts tests/integrations/log-ingestor.test.ts`  
Expected: PASS.

- [ ] **Step 6: Commit**

```powershell
git add src/worker/policy-reconciler.ts src/index.ts tests/worker/policy-reconciler.test.ts tests/http/app.test.ts
git commit -m "feat: enforce service rules across native and denylist layers"
```

### Task 6: Indicador responsivo de cobertura

**Files:**
- Modify: `web/components/ServiceCatalog.tsx`
- Modify: `web/styles/main.css`
- Modify: `tests/web/service-catalog.test.ts`
- Modify: `tests/e2e/service-rule-editor.spec.ts`

- [ ] **Step 1: Write the failing presentation assertion**

Render a service with `blockingDomainCount: 9` and `protectionMode: "broad"`, then assert that the accessible text includes `Proteção ampla, 9 domínios`.

- [ ] **Step 2: Run the test and verify RED**

Run: `npm test -- tests/web/service-catalog.test.ts`  
Expected: FAIL because the indicator is not rendered.

- [ ] **Step 3: Add compact mobile-first metadata**

Inside `.service-card-copy`, render:

```tsx
<small className="service-protection">
  Proteção ampla · {service.blockingDomainCount} domínios
</small>
```

Add wrapping and a subdued green label in `main.css`; at `max-width:600px`, keep the card single-column list and allow the metadata to wrap without horizontal overflow.

- [ ] **Step 4: Run web and E2E tests**

Run: `npm test -- tests/web/service-catalog.test.ts tests/web/service-icons.test.ts`  
Run: `npm run test:e2e -- tests/e2e/service-rule-editor.spec.ts`  
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add web/components/ServiceCatalog.tsx web/styles/main.css tests/web/service-catalog.test.ts tests/e2e/service-rule-editor.spec.ts
git commit -m "feat: show broad service coverage on mobile"
```

### Task 7: Documentação, verificação e entrega

**Files:**
- Modify: `README.md`
- Modify: `docs/ARCHITECTURE.md`
- Modify: `docs/API.md`
- Modify: `docs/OPERATIONS.md`
- Modify: `docs/DEPLOYMENT.md`
- Modify: `docs/SECURITY.md`
- Modify: `docs/THIRD_PARTY_NOTICES.md`

- [ ] **Step 1: Update documentation with authoritative links**

Document the two-layer behavior, weekly snapshot, ownership, shared-domain warning, rollback and the following links:

- `https://nextdns.github.io/api/`
- `https://github.com/nextdns/services`
- `https://github.com/nextdns/metadata`
- `https://dns.filipeivopereira.com`
- `https://github.com/devfilipeivopereira/controleparental`
- `https://supabase.com/docs/guides/auth`
- `https://doc.traefik.io/traefik/`
- `https://docs.docker.com/engine/swarm/`

- [ ] **Step 2: Run the full local pipeline**

Run: `npm run typecheck`  
Run: `npm test`  
Run: `npm run build`  
Expected: all commands exit 0; all Vitest files pass.

- [ ] **Step 3: Build and smoke-test the image**

Run: `docker build -t nextdns-parental-control:service-domain-enforcement .`  
Run: `docker run --rm --entrypoint node nextdns-parental-control:service-domain-enforcement -e "Promise.all([import('./dist/server/http/app.js'),import('./dist/server/integrations/nextdns-client.js')]).then(()=>console.log('image-smoke-ok'))"`  
Expected: image builds and prints `image-smoke-ok` without secrets.

- [ ] **Step 4: Commit documentation and version**

Increment the patch version and commit all documentation and lockfile changes:

```powershell
git add package.json package-lock.json README.md docs
git commit -m "docs: document broad NextDNS enforcement"
```

- [ ] **Step 5: Review and integrate**

Inspect `git diff main...HEAD`, verify no `.env` or secret is tracked, merge the feature branch into `main`, rerun the fast verification, and push `main` to `origin`.

- [ ] **Step 6: Deploy and validate production**

Back up `parental_control`, build/tag the new image, update `nextdns-parental_app`, wait for `1/1`, verify `https://dns.filipeivopereira.com/health`, login, catalog count, existing rules, Traefik labels, resource limits, network `FilipeNet` and zero published ports. Keep the previous image tag for rollback.
