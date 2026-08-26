# Segurança

## Fronteiras de confiança

O navegador nunca se conecta diretamente ao NextDNS ou PostgreSQL. Ele conversa somente com o Express através do Traefik. O backend é o único componente que recebe os Docker secrets e acessa integrações externas.

## Autenticação e sessão

- login por e-mail e senha no Supabase Auth;
- autorização adicional por igualdade exata com `ADMIN_USER_ID`;
- access e refresh tokens em cookies `HttpOnly`;
- cookies `Secure` e `SameSite=Strict` em produção;
- refresh automático limitado a uma tentativa por requisição;
- logout revoga a sessão no Supabase e remove todos os cookies;
- dez tentativas de login por IP a cada 15 minutos.

Uma conta Supabase válida que não corresponda ao UUID configurado recebe acesso negado.

## CSRF e navegador

O sistema usa double-submit cookie. Operações mutáveis precisam do cookie `pc_csrf` e do header `x-csrf-token` com comparação constante. A política CSP limita scripts, estilos, imagens e conexões à própria origem; frames e objetos são bloqueados.

Tokens não são armazenados em `localStorage` ou `sessionStorage`.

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
- limite de 0,25 CPU e 256 MiB;
- apenas rede overlay externa `FilipeNet`;
- nenhuma porta publicada;
- HTTPS terminado pelo Traefik.

## Preservação do NextDNS

O painel nunca substitui coleções completas. Antes de escrever, ele lê cada coleção necessária uma vez e compara todos os alvos do lote. Entradas que já existiam não passam a ser propriedade do painel. A remoção automática se limita a domínios comprovadamente criados pelo sistema e sem reivindicação de outra regra.

O modo amplo bloqueia deliberadamente alguns domínios compartilhados. Essa decisão pode afetar páginas ou aplicativos relacionados, mas não autoriza inferir pais genéricos como `googleapis.com`, CDNs inteiras da Akamai/AWS ou outros domínios que não estejam na fonte oficial ou nos complementos aprovados.

Alterações nas opções globais de log não fazem parte da integração e exigem confirmação humana explícita.

## Relato de vulnerabilidade

Não publique chaves, tokens, dumps, domínios familiares ou detalhes de acesso em uma issue pública. Use comunicação privada com o mantenedor e inclua apenas passos de reprodução sanitizados.
