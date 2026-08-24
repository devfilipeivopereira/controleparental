# API HTTP

## Convenções

- Base: `/api`.
- Formato: JSON.
- A rota `/health` é pública; todas as demais rotas de negócio exigem autenticação.
- Access token e refresh token ficam em cookies `HttpOnly`, `Secure` e `SameSite=Strict`.
- Requisições mutáveis devem enviar `x-csrf-token` com o valor do cookie legível `pc_csrf`.
- O frontend tenta renovar a sessão uma vez ao receber HTTP 401.
- Erros de validação retornam HTTP 400 com `error` e, quando aplicável, `issues`.

## Autenticação

| Método | Rota | Descrição |
| --- | --- | --- |
| `POST` | `/api/auth/login` | Autentica e cria os cookies de sessão |
| `POST` | `/api/auth/refresh` | Renova os cookies usando o refresh token |
| `POST` | `/api/auth/logout` | Revoga e remove a sessão |
| `GET` | `/api/auth/me` | Retorna o usuário administrativo autenticado |

Login:

```json
{
  "email": "responsavel@example.com",
  "password": "senha-do-supabase"
}
```

Somente o usuário cujo UUID é igual a `ADMIN_USER_ID` é aceito, mesmo que outras credenciais Supabase sejam válidas.

## Dashboard e catálogo

| Método | Rota | Descrição |
| --- | --- | --- |
| `GET` | `/api/dashboard` | Regras, estados calculados e saúde da sincronização |
| `GET` | `/api/catalog` | Serviços e categorias disponíveis |

Cada estado do dashboard contém decisão, motivo, uso, limite, próxima transição, estado aplicado e saúde da sincronização.

## Regras

| Método | Rota | Descrição |
| --- | --- | --- |
| `GET` | `/api/rules` | Lista as regras |
| `GET` | `/api/rules/:id` | Busca uma regra |
| `POST` | `/api/rules` | Cria uma regra |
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

Tipos de alvo:

- `service`: identificador do catálogo NextDNS;
- `category`: categoria ampla; não pode ser usada com cota;
- `domain`: domínio normalizado, incluindo seus subdomínios.

## Exceções

| Método | Rota | Descrição |
| --- | --- | --- |
| `POST` | `/api/rules/:id/override` | Cria ou substitui a exceção atual |
| `DELETE` | `/api/rules/:id/override` | Remove a exceção atual |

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
| `GET` | `/api/integration/status` | Checkpoint e saúde da coleta |
| `POST` | `/api/integration/test` | Testa perfil e verifica pré-requisitos de logs |
| `POST` | `/api/integration/sync` | Executa backfill e reconciliação imediatamente |

O teste informa apenas se os logs estão habilitados e se os domínios estão visíveis. Chaves, ID do perfil e credenciais nunca são devolvidos ao navegador.

## Saúde

`GET /health` retorna somente:

```json
{ "status": "ok" }
```

Esse endpoint não revela banco, perfil, checkpoints ou detalhes internos e é o alvo recomendado para Traefik, Docker e Uptime Kuma.
