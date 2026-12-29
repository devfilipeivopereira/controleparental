# Segurança

## Fronteiras de confiança

O navegador nunca se conecta diretamente ao NextDNS ou PostgreSQL. Ele conversa somente com o Express através do Traefik. O backend é o único componente que recebe os Docker secrets e acessa integrações externas.

## Autenticação e sessão

- login por e-mail e senha no Supabase Auth;
- autorização adicional por igualdade exata com `ADMIN_USER_ID`;
- access e refresh tokens em cookies `HttpOnly`;
- cookies `Secure` e `SameSite=Strict` em produção;
- o cookie de acesso dura no máximo 12 horas, mesmo que o Supabase emita tokens mais longos; o refresh e o CSRF formam uma janela deslizante de 30 dias renovada a cada refresh;
- o refresh preserva o token CSRF (renovado apenas no login) e é feito uma única vez para várias abas ou requisições simultâneas;
- a validação do token é reaproveitada por 60 segundos; se o Supabase Auth ficar indisponível, sessões já validadas continuam por até 15 minutos e as demais recebem HTTP 503 sem perder os cookies;
- logout nunca falha: não exige token de acesso nem CSRF (apenas mesma origem), revoga somente a sessão deste aparelho (`scope=local`) quando possível e sempre remove os cookies;
- dez tentativas de login **recusadas** por IP a cada 15 minutos (logins bem-sucedidos não contam).

Uma conta Supabase válida que não corresponda ao UUID configurado recebe acesso negado.

## CSRF e navegador

O sistema usa double-submit cookie. Operações mutáveis precisam do cookie `pc_csrf` e do header `x-csrf-token` com comparação constante. Se o cookie CSRF se perder, a API responde `403` com `code: "csrf_invalid"`; o frontend renova a sessão e repete a operação uma vez. Login, refresh, logout e todas as rotas mutáveis também recusam requisições de outra origem (`Sec-Fetch-Site: cross-site` ou `Origin` diferente do `Host`). A política CSP limita scripts, estilos, imagens e conexões à própria origem; frames e objetos são bloqueados.

Tokens não são armazenados em `localStorage` ou `sessionStorage`.

O aplicativo instalado usa a mesma sessão e os mesmos cookies do navegador. O service worker guarda apenas a página "Sem conexão", nunca dados da família. Os atalhos do ícone só abrem uma tela: um link com `?acao=` não bloqueia nem libera nada sem um toque.

## Secrets

Em produção, use somente:

- `parental_db_password`;
- `supabase_anon_key`;
- `nextdns_api_key`.

O container recebe esses valores em `/run/secrets`. O repositório ignora `.env` e `.env.*`, exceto arquivos de exemplo sem valores reais.

Nunca:

- inclua valores reais em commits ou imagens;
- use a chave NextDNS no frontend;
- exponha credenciais em respostas da API;
- passe secrets em labels Traefik;
- copie dumps ou logs detalhados para o repositório.

Se um secret for exposto, rotacione-o na origem, recrie o Docker secret e force uma atualização do serviço.

## Banco

A role `parental_control_app` possui conexão ao banco e uso/criação somente no schema `parental_control`. O acesso público ao schema é revogado. O pool aceita no máximo cinco conexões.

Migrações rodam em transação e são registradas por nome de arquivo. Datasets NextDNS detalhados são limitados aos alvos controlados e retidos por 30 dias.

## Container e rede

- imagem Node.js 24 Alpine em múltiplos estágios;
- processo executado como usuário `node`;
- filesystem raiz read-only;
- `/tmp` em tmpfs de 16 MiB;
- limite de 1 CPU e 256 MiB (reserva de 0,1 CPU e 96 MiB);
- apenas rede overlay externa `FilipeNet`;
- nenhuma porta publicada;
- HTTPS terminado pelo Traefik.

## Preservação do NextDNS

O painel nunca substitui coleções completas. Antes de escrever, ele lê cada coleção necessária uma vez e compara todos os alvos do lote. Entradas que já existiam não passam a ser propriedade do painel. A remoção automática se limita a domínios comprovadamente criados pelo sistema e sem reivindicação de outra regra.

O modo amplo bloqueia deliberadamente alguns domínios compartilhados. Essa decisão pode afetar páginas ou aplicativos relacionados, mas não autoriza inferir pais genéricos como `googleapis.com`, CDNs inteiras da Akamai/AWS ou outros domínios que não estejam na fonte oficial ou nos complementos aprovados.

Na Allowlist, o painel só altera entradas em três situações: exceção de um serviço dentro de uma categoria bloqueada, bloqueio total de PlayStation Network e WhatsApp, e adição ou remoção pedida na tela Sites. As duas primeiras são registradas antes da escrita e desfeitas ao final; todas passam por sessão, CSRF e auditoria.

Alterações nas opções globais de log não fazem parte da integração e exigem confirmação humana explícita.

## Relato de vulnerabilidade

Não publique chaves, tokens, dumps, domínios familiares ou detalhes de acesso em uma issue pública. Use comunicação privada com o mantenedor e inclua apenas passos de reprodução sanitizados.
