# Desenvolvimento e testes

## Requisitos

- Node.js 24 ou superior;
- npm compatível com o lockfile;
- PostgreSQL 15 para testes de integração externos ou `pg-mem` para a suíte padrão;
- Chromium do Playwright para E2E;
- Docker para construir a imagem.

## Instalação

```sh
npm ci
npx playwright install chromium
```

O backend exige todas as configurações obrigatórias, inclusive em desenvolvimento. Use variáveis do processo ou caminhos de arquivos secretos. O projeto não carrega `.env` automaticamente.

O comando abaixo inicia Express na porta 3000 e Vite na 5173; o Vite encaminha `/api` e `/health` ao backend:

```sh
npm run dev
```

## Comandos

| Comando | Finalidade |
| --- | --- |
| `npm run typecheck` | Verifica backend e frontend sem emitir arquivos |
| `npm test` | Executa testes unitários, integração e segurança |
| `npm run build` | Compila React e TypeScript do servidor |
| `npm run test:e2e` | Executa o fluxo administrativo em Chromium |
| `npm run preview:mock` | Serve a interface compilada com um NextDNS simulado em memória e o reconciliador real |
| `npm run icons:app` | Redesenha os ícones do aplicativo em `web/public/icons` |
| `npm run migrate` | Aplica migrações no banco configurado |
| `npm run catalog:update` | Atualiza o snapshot oficial versionado de serviços |
| `npm run icons:update` | Regenera os SVGs locais e o aviso de terceiros |

Antes do E2E local, execute `npm run build`, pois o preview serve `dist/web`. Para rodar partes da suíte ao mesmo tempo, dê a cada uma a sua porta: `PREVIEW_PORT=3101 npx playwright test install`.

`web/public` guarda o que o navegador busca por endereço fixo: manifesto, ícones, `sw.js` e a página sem conexão. O service worker não guarda telas nem respostas da API; ao mudar um arquivo da lista `FILES`, troque também o nome do `CACHE`.

## Estratégia de testes

- domínio: fuso, janelas noturnas, virada do dia, domínios e cotas;
- persistência: regras completas, unicidade de alvo, deduplicação, retenção, reivindicações compartilhadas e limpeza de domínios órfãos;
- NextDNS: endpoints filhos, lotes com uma leitura por coleção, paginação, SSE, falhas parciais, `200` com erros, 429/5xx e idempotência;
- autenticação: UUID não autorizado, refresh e logout;
- HTTP: cookies, CSRF, rate limit, validação, overrides e ausência de segredos;
- worker: precedência, tolerância de logs, drift, bloqueio em duas camadas, domínios compartilhados e propriedade de denylist;
- E2E: login, renovação de sessão, bloqueio e liberação com um toque, desfazer, exceção dentro de categoria, bloqueio total, diagnóstico, criação individual e em lote, exclusão confirmada, bloqueio temporário, edição que cancela override, múltiplas janelas, cota persistida, histórico, auditoria e dashboard.
- mobile: controle direto, catálogo, horários, sites, alvos de toque com pelo menos 44 px, diálogo acessível, navegação inferior e ausência de overflow em 320×720 e 375×812.

## CI

O workflow `.github/workflows/ci.yml` roda em Node.js 24:

1. `npm ci`;
2. typecheck;
3. suíte Vitest;
4. builds web e servidor;
5. instalação do Chromium;
6. E2E;
7. build da imagem;
8. smoke test read-only executado como usuário sem privilégios.

Um push não deve ser considerado pronto enquanto todas essas etapas não estiverem verdes.

## Migrações

Crie arquivos SQL numerados em `migrations/` e mantenha mudanças aditivas sempre que possível. Nunca edite uma migração já aplicada em produção; adicione uma nova. Teste tanto banco vazio quanto atualização a partir da versão anterior.

## Convenções de contribuição

- não adicionar SDKs ou APIs de IA;
- não persistir secrets;
- manter o adaptador NextDNS isolado;
- incluir teste de regressão antes de corrigir comportamento;
- preservar configurações NextDNS não gerenciadas;
- executar `git diff --check`, testes, typecheck, build e E2E antes do commit.
