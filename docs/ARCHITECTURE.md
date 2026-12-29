# Arquitetura

## Objetivo

O sistema transforma regras de horário e cotas estimadas em estados ativos ou inativos nos alvos de parental control e denylist do NextDNS. O painel controla somente os alvos cadastrados por ele; as demais configurações do perfil NextDNS permanecem intactas.

O NextDNS não informa a duração real de uma sessão. Por isso, horários são determinísticos, enquanto cotas são calculadas por atividade DNS: cada consulta permitida abre uma janela de cinco minutos e minutos sobrepostos contam uma única vez.

## Componentes

```mermaid
flowchart LR
    Browser[Navegador do responsável] -->|HTTPS| Traefik
    Traefik -->|porta interna 3000| App[Node.js + Express + React]
    App -->|Auth REST| SupabaseAuth[Supabase Auth]
    App -->|schema parental_control| Postgres[(PostgreSQL 15)]
    App -->|X-Api-Key| NextDNS[API NextDNS]
    NextDNS -->|logs paginados + SSE| Worker[Coletor de logs]
    Worker --> Postgres
    Reconciler[Reconciliador de políticas] --> Postgres
    Reconciler --> NextDNS
```

O backend e o frontend são entregues em um único container. O Express serve os arquivos compilados do React e expõe a API. Dois processos lógicos em segundo plano compartilham a mesma instância:

- coletor: faz backfill desde o checkpoint menos cinco minutos, percorre cursores até a primeira página vazia e mantém uma única conexão SSE;
- reconciliador: reavalia as regras a cada minuto e verifica divergências no NextDNS a cada seis horas.

Sem checkpoint e sem regras ativas, o coletor não percorre o dia inteiro: começa em `agora - 5 minutos` e não carrega o catálogo de serviços. Essa inicialização reduz chamadas inúteis e evita seguir indefinidamente cursores retornados pela API beta após o fim dos dados.

## Organização do código

| Diretório | Responsabilidade |
| --- | --- |
| `src/domain` | Horários, fuso, cotas, precedência, correspondência de domínios e validação |
| `src/db` | Migrações e repositórios PostgreSQL |
| `src/integrations` | NextDNS, Supabase Auth e catálogo oficial de serviços |
| `src/worker` | Coleta de logs e reconciliação de políticas |
| `src/http` | API Express, autenticação, CSRF e entrega do frontend |
| `web` | Interface React/Vite |
| `migrations` | Evolução versionada do schema `parental_control` |
| `deploy` | Stack Swarm, bootstrap, backup e restauração |

## Modelo de dados

As tabelas principais são:

- `rules`: configuração geral da regra;
- `targets`: serviços, categorias ou domínios e metadados do último estado aplicado;
- `day_policies` e `schedule_windows`: cotas e janelas semanais;
- `overrides`: ação manual atual, no máximo uma por regra; `resume` guarda as anteriores que duram mais;
- `matched_events`: eventos DNS detalhados correspondentes aos alvos controlados;
- `usage_minutes`: minutos estimados, deduplicados por regra, data local e minuto;
- `sync_state`: checkpoint, saúde e início da degradação dos logs;
- `audit_events`: trilha administrativa;
- `catalog_snapshot`: último catálogo oficial validado.
- `pending_target_releases`: fila durável de alvos retirados por edição ou exclusão.
- `managed_service_domains`: estado remoto e propriedade de cada entrada derivada da Denylist;
- `managed_allow_domains`: o que o painel mudou na Allowlist e precisa desfazer;
- `service_domain_claims`: relação entre um alvo de serviço e os domínios que ele exige no snapshot atual.

Um índice único em `(kind, external_id)` impede que um alvo pertença a mais de uma regra.

## Decisão de acesso

A precedência é fixa:

1. regra desativada libera o alvo;
2. bloqueio temporário;
3. liberação temporária;
4. falha dos logs além da tolerância de 30 minutos, apenas para regras com cota;
5. horário;
6. cota;
7. bloqueio contínuo, quando agenda e cota estão desativadas;
8. liberado.

Quando agenda e cota estão ativas, ambas precisam permitir o acesso. Categorias amplas aceitam agenda, mas não cota porque não há correspondência de domínio confiável o bastante para estimar consumo permitido.

Uma regra ativa sem agenda e sem cota é intencionalmente um bloqueio contínuo. O dashboard usa essa forma para bloquear uma categoria em um toque; a regra criada permanece individual e editável. Regra desativada e exceções temporárias continuam com precedência superior.

Uma ação temporária é empilhada sobre a anterior. Bloquear por 30 minutos algo liberado até amanhã volta a liberado depois dos 30 minutos; sem outra ação válida, vale a regra. Ações do mesmo tipo se substituem. "Até eu mudar" é gravado com validade em 2100, uma data que versões anteriores também entendem.

Janelas noturnas são divididas internamente em dois trechos. Todo cálculo diário usa `America/Sao_Paulo`; o saldo reinicia à meia-noite local.

## Aplicação no NextDNS

- serviços: `/parentalControl/services`;
- categorias: `/parentalControl/categories`;
- domínios: `/denylist`.

O adaptador usa endpoints filhos e nunca substitui arrays completos. Para um serviço, a decisão é aplicada em duas camadas: o item nativo em `parentalControl/services` e as entradas efetivas em `denylist`. Uma regra só está completamente aplicada quando as duas camadas atingem o estado desejado.

As reivindicações são agregadas por domínio. Se Facebook e Messenger dependerem do mesmo domínio, uma regra não pode liberá-lo enquanto a outra ainda exigir bloqueio. Ao editar ou excluir um alvo, a chave estrangeira remove sua reivindicação, mas o estado global permanece até o reconciliador desativar ou remover com segurança a entrada órfã.

O cliente lê cada coleção necessária uma vez por lote, calcula todas as diferenças localmente e continua os demais itens quando uma escrita isolada falha. Uma escrita ocorre somente em transição, erro anterior ou verificação periódica de divergência. Entradas derivadas criadas pelo painel são removidas quando ficam órfãs; entradas já existentes são deixadas inativas e nunca são apagadas.

Respostas HTTP 200 com `{errors:[...]}` são tratadas como falha. Somente HTTP 429 e 5xx são repetidos com backoff. A integração permanece isolada porque a API NextDNS é beta.

### Exceções dentro de uma categoria e bloqueio total

No NextDNS a Allowlist vence qualquer bloqueio. O painel usa essa precedência em dois casos, sempre registrando antes o que fará em `managed_allow_domains`:

- **serviço liberado com a categoria bloqueada**: os domínios do serviço entram na Allowlist enquanto a liberação durar, exceto os exigidos por outro serviço bloqueado;
- **bloqueio total** (`playstation-network` e `whatsapp`): entradas ativas da Allowlist dentro dos domínios do serviço são desativadas e reativadas quando o bloqueio termina.

Entradas criadas pelo painel são removidas ao final; entradas do usuário voltam exatamente ao estado anterior e as demais nunca são tocadas.

### Estado real e divergências

`GET /api/controls` cruza as regras com uma leitura do perfil mantida por até 60 segundos. Itens ativos sem regra aparecem como "ligado direto no NextDNS". Quando um alvo gerenciado difere do que o painel aplicou, uma reconciliação completa é disparada, no máximo a cada dois minutos. Todo toque também invalida a última conferência dos alvos da regra, para que a escrita aconteça mesmo que o painel acreditasse já estar no estado pedido.

## Catálogo de serviços

O catálogo é atualizado semanalmente a partir do repositório oficial [`nextdns/services`](https://github.com/nextdns/services), indicado também pelo repositório oficial [`nextdns/metadata`](https://github.com/nextdns/metadata) como fonte dos serviços de parental control. Antes de baixar a árvore completa, o worker compara o commit remoto com o snapshot atual. Um snapshot só substitui o anterior quando é válido e não vazio. Em caso de falha, o sistema usa o último snapshot PostgreSQL ou o snapshot completo com 43 serviços embutido na aplicação.

Cada lista efetiva combina os domínios oficiais e os complementos versionados aprovados para Instagram, Facebook, YouTube e PlayStation Network. Comentários inline e padrões que não são FQDN válidos para a Denylist são descartados. Um subdomínio redundante é consolidado somente quando o pai explícito está na mesma lista; `youtube.googleapis.com`, por exemplo, nunca é ampliado para `googleapis.com`.

Serviços que o NextDNS não oferece ficam em `src/integrations/panel-services.ts`. Eles seguem o mesmo fluxo, mas só pela Denylist, sem controle nativo.

Desde dezembro de 2026 os repositórios `nextdns/services` e `nextdns/metadata` respondem 404. O painel continua com o último snapshot válido e tenta de novo uma vez por dia; complementos novos devem entrar pelas listas versionadas.

Os metadados de grupo, nome, aliases e chave de ícone ficam versionados. Os caminhos SVG derivados de Simple Icons são gerados no build de manutenção e entregues localmente, sem chamadas a CDNs ou APIs de logotipo.

## Economia de solicitações

- `GET /api/controls` reaproveita a leitura do perfil por até 60 segundos; escritas de um lote usam quatro conexões simultâneas.
- `GET /api/dashboard` usa apenas PostgreSQL e o motor local de políticas; não reconcilia nem chama NextDNS.
- A interface atualiza o dashboard a cada 60 segundos somente enquanto a aba está visível.
- O worker mantém uma única conexão SSE e usa checkpoint com sobreposição de cinco minutos e deduplicação.
- Escritas remotas ocorrem apenas em transições, liberações pendentes ou divergência confirmada.
- Vários serviços ou domínios em transição compartilham um único `GET` de serviços, categorias ou Denylist por lote.
- Pais explícitos eliminam escritas redundantes de seus próprios subdomínios sem ampliar a lista para domínios genéricos.
- A leitura de drift ocorre a cada seis horas; “Sincronizar agora” força a verificação quando solicitada pelo administrador.
- O catálogo consulta o GitHub semanalmente e reutiliza o último snapshot validado.
