# API HTTP

## Convenções

- Base: `/api`.
- Formato: JSON.
- A rota `/health` é pública; todas as demais rotas de negócio exigem autenticação.
- Access token e refresh token ficam em cookies `HttpOnly`, `Secure` e `SameSite=Strict`.
- Requisições mutáveis devem enviar `x-csrf-token` com o valor do cookie legível `pc_csrf`.
- O frontend tenta renovar a sessão uma vez ao receber HTTP 401 (ou 403 `csrf_invalid`) e repete a requisição.
- Erros de sessão trazem `code`: `session_expired` (401, faça login de novo), `auth_unavailable` (503, Supabase Auth temporariamente indisponível; os cookies são mantidos), `csrf_invalid` (403) e `origin_forbidden` (403).
- Falhas temporárias de banco ou rede retornam HTTP 503 com `code: "unavailable"`.
- Respostas de `/api` usam `Cache-Control: no-store`.
- Erros de validação retornam HTTP 400 com `error` e, quando aplicável, `issues`.

## Autenticação

| Método | Rota | Descrição |
| --- | --- | --- |
| `POST` | `/api/auth/login` | Autentica e cria os cookies de sessão |
| `POST` | `/api/auth/refresh` | Renova os cookies usando o refresh token (não exige CSRF) |
| `POST` | `/api/auth/logout` | Sempre responde 204 e remove os cookies; revoga a sessão deste aparelho quando possível |
| `GET` | `/api/auth/me` | Retorna o usuário administrativo autenticado |

Login:

```json
{
  "email": "responsavel@example.com",
  "password": "senha-do-supabase"
}
```

Somente o usuário cujo UUID é igual a `ADMIN_USER_ID` é aceito, mesmo que outras credenciais Supabase sejam válidas.

## Controle direto

| Método | Rota | Descrição |
| --- | --- | --- |
| `GET` | `/api/controls` | Todos os serviços, categorias e sites com o estado efetivo e o motivo |
| `POST` | `/api/controls/apply` | Bloqueia, libera ou devolve à programação até 100 itens |
| `POST` | `/api/controls/undo` | Restaura o estado devolvido em `undo` por `apply` |
| `GET` / `PATCH` | `/api/protections` | `safeSearch`, `youtubeRestrictedMode` e `blockBypass` do perfil |
| `GET` / `POST` | `/api/allowlist` | Lista e adiciona endereços sempre permitidos |
| `DELETE` | `/api/allowlist/:domain` | Remove um endereço da lista |
| `GET` | `/api/diagnose?domain=` | Causas do bloqueio e consultas recentes do endereço |
| `GET` | `/api/blocked-recent` | Endereços bloqueados há pouco, agrupados |

```json
{
  "items": [{ "kind": "service", "id": "whatsapp" }],
  "mode": "block",
  "minutes": 60
}
```

`mode` aceita `allow`, `block` ou `auto` (volta à programação). Use `minutes` ou `until` (ISO 8601) para uma ação temporária; sem nenhum dos dois, ela vale até a próxima mudança. A regra é criada quando ainda não existe.

Cada item informa `state` (`blocked`/`allowed`, já considerando categorias, outros serviços e o que foi ligado direto no NextDNS), `applied` (`ok`, `pending`, `error`), `reason`, `manual`, `nextChangeAt`, `blockedBy`, `exception`, `allowlistConflicts`, `totalBlock` e `partial`. `GET /api/controls` lê o perfil NextDNS no máximo uma vez por minuto; se ele não responder, `remoteAvailable` vale `false`.

As duas rotas de consulta ao registro (`diagnose` e `blocked-recent`) aceitam 30 chamadas por minuto.

## Dashboard e catálogo

| Método | Rota | Descrição |
| --- | --- | --- |
| `GET` | `/api/dashboard` | Regras, estados calculados e saúde da sincronização |
| `GET` | `/api/catalog` | Serviços, categorias, grupos, ícones e regra já configurada |

Cada estado do dashboard contém decisão, motivo, uso, limite, próxima transição, estado aplicado e saúde da sincronização.

Cada serviço do catálogo contém `id`, `name`, `domains`, `blockingDomains`, `blockingEntries`, `blockingDomainCount`, `protectionMode`, `group`, `iconKey` e aliases opcionais. `domains` é a lista efetiva usada para reconhecer atividade; `blockingDomains` é a versão consolidada enviada à Denylist; cada item de `blockingEntries` informa origem `official` ou `supplemental`; e `protectionMode` vale `broad`. `origin` diferencia serviços com controle nativo (`nextdns`) dos aplicados só pela Denylist (`panel`). Quando já existe uma regra individual, `configuredRuleId` aponta para a edição dessa regra. Os ícones são empacotados no frontend; esta rota não busca imagens externas.

## Regras

| Método | Rota | Descrição |
| --- | --- | --- |
| `GET` | `/api/rules` | Lista as regras |
| `GET` | `/api/rules/:id` | Busca uma regra |
| `POST` | `/api/rules` | Cria uma regra |
| `POST` | `/api/rules/bulk` | Cria até 50 regras individuais usando uma configuração comum |
| `PUT` | `/api/rules/:id` | Substitui a configuração da regra |
| `DELETE` | `/api/rules/:id` | Libera os alvos e exclui a regra |

Exemplo de `RuleInput`:

```json
{
  "name": "Streaming depois da escola",
  "enabled": true,
  "scheduleEnabled": true,
  "quotaEnabled": true,
  "targets": [
    { "kind": "service", "id": "youtube" }
  ],
  "days": [
    {
      "weekday": 1,
      "quotaMinutes": 60,
      "windows": [
        { "start": "18:00", "end": "20:00" }
      ]
    }
  ]
}
```

O array `days` precisa conter exatamente os sete dias, de 1 (segunda-feira) a 7 (domingo). O exemplo foi abreviado somente para leitura.

Uma regra ativa com `scheduleEnabled: false` e `quotaEnabled: false` representa bloqueio contínuo. Ela recebe o motivo `always_blocked`, pode ser editada depois e continua respeitando desativação e exceções temporárias. Esse formato é usado pelo bloqueio rápido de categorias.

Tipos de alvo:

- `service`: identificador do catálogo NextDNS;
- `category`: categoria ampla; não pode ser usada com cota;
- `domain`: domínio normalizado, incluindo seus subdomínios.

Criação individual em lote:

```json
{
  "serviceIds": ["youtube", "netflix"],
  "enabled": true,
  "scheduleEnabled": true,
  "quotaEnabled": true,
  "days": [
    {
      "weekday": 1,
      "quotaMinutes": 90,
      "windows": [
        { "start": "08:00", "end": "10:00" },
        { "start": "18:00", "end": "20:30" }
      ]
    }
  ]
}
```

O array `days` também deve conter os sete dias. A operação é transacional: se qualquer serviço já estiver em outra regra, nenhuma regra do lote é criada. Cada item recebe seus próprios uso, cota, estado e auditoria. O endpoint tem limite de 20 lotes por 15 minutos.

Ao atualizar uma regra com `PUT`, a exceção temporária existente é cancelada na mesma transação. Alvos removidos entram em uma fila durável de liberação e são reconciliados sem antecipar a alteração no NextDNS.

Ao excluir pelo `DELETE`, a API responde `204` somente depois de registrar a liberação pendente e a auditoria. Configurações NextDNS preexistentes permanecem preservadas.

Para alvos `service`, criar, atualizar, desativar ou excluir aciona reconciliação imediata do serviço nativo e de todos os domínios de bloqueio amplo. A resposta HTTP não contém a chave NextDNS nem detalhes de propriedade interna das entradas remotas.

## Exceções

| Método | Rota | Descrição |
| --- | --- | --- |
| `POST` | `/api/rules/:id/override` | Cria uma exceção; a anterior volta a valer se durar mais |
| `DELETE` | `/api/rules/:id/override` | Remove a exceção atual e as guardadas |

```json
{
  "mode": "allow",
  "expiresAt": "2026-08-24T22:30:00.000Z"
}
```

`mode` aceita `allow` ou `block`; `expiresAt` precisa estar no futuro.

## Histórico e auditoria

| Método | Rota | Parâmetros |
| --- | --- | --- |
| `GET` | `/api/history` | `ruleId`, `domain`, `status`, `from`, `to`, `limit`, `offset` |
| `GET` | `/api/audit` | `action`, `limit`, `offset` |

`limit` varia de 1 a 100. Eventos bloqueados aparecem no histórico, mas somente os estados `default` e `allowed` geram minutos de uso.

## Integração

| Método | Rota | Descrição |
| --- | --- | --- |
| `GET` | `/api/integration/status` | Checkpoint, saúde da coleta e versão da aplicação |
| `POST` | `/api/integration/test` | Testa perfil e verifica pré-requisitos de logs |
| `POST` | `/api/integration/sync` | Executa backfill e reconciliação; responde `202` com `completed: false` se continuar em segundo plano após 15 s |

Criar, editar, excluir regras e exceções respondem em até cerca de 8 segundos: a aplicação no NextDNS continua em segundo plano e o cartão mostra "Aplicando" até concluir. Reconciliações simultâneas são enfileiradas e agrupadas, nunca executadas em paralelo.

O teste informa apenas se os logs estão habilitados e se os domínios estão visíveis. Chaves, ID do perfil e credenciais nunca são devolvidos ao navegador.

## Saúde

`GET /health` retorna somente:

```json
{ "status": "ok" }
```

Esse endpoint não revela banco, perfil, checkpoints ou detalhes internos e é o alvo recomendado para Traefik, Docker e Uptime Kuma.
