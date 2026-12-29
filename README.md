# Controle parental NextDNS

Painel privado para agenda exata e cota diária estimada por atividade DNS. A aplicação usa NextDNS para aplicar bloqueios, Supabase Auth para autenticação e o PostgreSQL 15 do Supabase no schema isolado `parental_control`.

## Funcionalidades

- Regras para serviços conhecidos, categorias NextDNS e domínios personalizados.
- Tela inicial **Bloquear e liberar**: um toque por serviço, categoria ou site, com busca, filtros, ações por grupo, desfazer e retorno automático.
- Estado real do NextDNS: o que foi ligado fora do painel também aparece e pode ser liberado.
- Bloqueio total de PlayStation Network e WhatsApp, inclusive contra endereços da lista de permitidos.
- Diagnóstico de "por que este site não abre?", bloqueios recentes e lista de sempre permitidos.
- Catálogo com os 43 serviços oficiais e 14 mantidos pelo painel (Kwai, Free Fire, Threads, YouTube Kids, Shopee e outros), com logotipos coloridos locais.
- Bloqueio amplo em duas camadas para serviços: controle nativo NextDNS e Denylist com todos os domínios oficiais conhecidos e complementos versionados.
- Uma leitura por coleção durante a reconciliação e somente escritas divergentes, mesmo quando uma regra cobre dezenas de domínios.
- Seleção de vários serviços com criação de uma regra e uma cota independentes para cada um.
- Várias janelas por dia, inclusive intervalos que atravessam a meia-noite.
- Cotas diárias diferentes para cada dia da semana.
- Edição completa de serviço, agenda e cota; salvar uma edição cancela a exceção temporária anterior.
- Exclusão de qualquer regra pelo próprio cartão, com confirmação e liberação durável dos alvos gerenciados.
- Exceções de liberação ou bloqueio por 15, 30, 60 minutos ou até um horário.
- Histórico das consultas DNS relacionadas aos alvos controlados.
- Auditoria de login, regras, exceções e sincronizações manuais.
- Coleta paginada e contínua dos logs NextDNS com checkpoint e deduplicação.
- Interface mobile-first em português, validada em larguras de 320 e 375 pixels e protegida por um único administrador Supabase.
- Sessão resiliente: renovação automática, botão **Sair** também no celular e em Ajustes, e tolerância a quedas curtas do Supabase Auth sem derrubar o acesso.

## Instalar no celular

No Android, abra o painel no **Chrome** e toque em **Instalar** no convite da tela inicial (ou em Ajustes). Se o botão não aparecer, use o menu ⋮ → **Adicionar à tela inicial** → **Instalar**. O painel ganha ícone próprio, abre em tela cheia e, ao segurar o ícone, mostra os atalhos "Hora de estudar", "Pausar bloqueios" e "Verificar um site". No iPhone, use Safari → Compartilhar → **Adicionar à Tela de Início**.

O aplicativo instalado é o próprio painel: atualiza sozinho e precisa de internet. Sem conexão, ele avisa em vez de mostrar um estado antigo.

## Novidades da 0.4.0

- **Aplicativo na tela inicial** do Android e do iPhone, com ícone, tela cheia e atalhos.

## Novidades da 0.3.0

- **Desbloquear funciona sempre**: um bloqueio de 30 minutos não apaga mais a liberação que existia antes; ao terminar, tudo volta ao estado anterior. Há também "liberar até eu mudar", sem precisar inventar uma data distante.
- **Nada escondido**: categorias e serviços ligados direto no site do NextDNS aparecem como bloqueados e podem ser liberados no mesmo botão. Se o perfil for alterado por fora, o painel percebe e corrige.
- **Mais específico**: com Jogos bloqueado é possível liberar só o Roblox, por um tempo ou até mudar. O painel usa a Allowlist enquanto a exceção durar e limpa tudo depois.
- **Bloqueio total**: PlayStation Network (incluindo o login em `account.sony.com`) e WhatsApp suspendem os endereços permitidos que furariam o bloqueio e os devolvem ao liberar.
- **Atalhos**: "Hora de estudar" e "Pausar bloqueios", com volta automática.
- **Sites e diagnóstico**: explica a causa de um bloqueio e resolve na mesma tela.
- **Proteções da rede** em Ajustes: impedir VPN, busca segura e YouTube restrito.

## Novidades da 0.2.0

- **Sair funciona sempre**: o logout não depende de token válido nem de CSRF, revoga só a sessão do aparelho e volta ao login mesmo offline; o botão aparece no cabeçalho do celular e em Ajustes.
- **Sem quedas de sessão por instabilidade**: falhas de rede ou do Supabase Auth retornam 503 e mantêm os cookies; sessões já validadas seguem por até 15 minutos; o acesso dura no máximo 12 horas e é renovado sozinho, com CSRF preservado.
- **Menos travamentos**: alterações respondem em até ~8 s e a aplicação no NextDNS continua em segundo plano; reconciliações nunca rodam em paralelo; a listagem de regras faz 5 consultas fixas em vez de várias por regra; o catálogo não bloqueia requisições nem insiste no GitHub quando o limite é atingido.
- **Processo estável no Swarm**: healthcheck leve com `wget`, limite de 1 CPU, reconexão ao banco na partida, pool PostgreSQL que não derruba o processo, keep-alive compatível com o Traefik, stream de logs que se recupera sozinho e checkpoint gravado a cada 15 s em vez de a cada evento.
- **Logs estruturados** em JSON para diagnóstico com `docker service logs`.

## Documentação

- [Arquitetura e modelo de decisão](docs/ARCHITECTURE.md)
- [Referência da API HTTP](docs/API.md)
- [Implantação no Docker Swarm](docs/DEPLOYMENT.md)
- [Operação, backup e recuperação](docs/OPERATIONS.md)
- [Modelo de segurança](docs/SECURITY.md)
- [Desenvolvimento, testes e CI](docs/DEVELOPMENT.md)
- [Avisos e fontes de dados de terceiros](docs/THIRD_PARTY_NOTICES.md)
- [Desenho aprovado do bloqueio amplo](docs/superpowers/specs/2026-08-26-bloqueio-amplo-servicos-design.md)
- [Desenho aprovado das ações rápidas](docs/superpowers/specs/2026-08-26-exclusao-regras-bloqueio-rapido-categorias-design.md)

## Links oficiais e do projeto

- Aplicação: [dns.filipeivopereira.com](https://dns.filipeivopereira.com)
- Código-fonte: [devfilipeivopereira/controleparental](https://github.com/devfilipeivopereira/controleparental)
- API NextDNS: [nextdns.github.io/api](https://nextdns.github.io/api/)
- Catálogo de serviços NextDNS: [github.com/nextdns/services](https://github.com/nextdns/services)
- Metadados de parental control NextDNS: [github.com/nextdns/metadata](https://github.com/nextdns/metadata)
- Supabase Auth: [supabase.com/docs/guides/auth](https://supabase.com/docs/guides/auth)
- Docker Swarm: [docs.docker.com/engine/swarm](https://docs.docker.com/engine/swarm/)
- Traefik com Swarm: [documentação oficial](https://doc.traefik.io/traefik/reference/routing-configuration/other-providers/swarm/)
- Portainer para Swarm: [documentação oficial](https://docs.portainer.io/admin/environments/add/swarm)
- Uptime Kuma: [github.com/louislam/uptime-kuma](https://github.com/louislam/uptime-kuma)

## Limites conhecidos

- A agenda é exata; a cota é uma estimativa de atividade DNS em janelas de cinco minutos.
- Uma conexão TCP/QUIC já estabelecida pode continuar até precisar resolver DNS novamente.
- Categorias amplas aceitam agenda, mas não cota.
- Após 30 minutos sem logs, regras com cota tentam bloquear até a coleta se recuperar.
- O bloqueio vale para quem usa o DNS da casa. No 4G/5G, ou com outro DNS configurado no aparelho, ele não se aplica; "Impedir VPN e atalhos" reduz os desvios.
- WhatsApp e consoles podem manter uma conexão já aberta por alguns minutos, e aplicativos que guardam endereços IP só são barrados por completo com uma regra no roteador.
- YouTube Kids e YouTube Music usam servidores do YouTube: dá para bloqueá-los separadamente, mas não para mantê-los abertos com o YouTube bloqueado. YouTube Shorts não tem endereço próprio e não pode ser separado por DNS.
- O painel controla um perfil NextDNS; não há regras diferentes por aparelho.
- O modo amplo pode afetar serviços relacionados ao bloquear domínios compartilhados, como `ggpht.com`, `facebook.net`, `fbcdn.net` e domínios corporativos da Sony.
- A lista é atualizada e verificável, mas nenhum bloqueio DNS consegue prometer cobertura eterna de domínios e conexões futuras de terceiros.

## Desenvolvimento

Requer Node.js 24+; a imagem de produção usa Node.js 24.

```sh
npm ci
npm test
npm run typecheck
npm run build
npm run catalog:update
npm run icons:update
npx playwright install chromium
npm run test:e2e
```

O workflow `.github/workflows/ci.yml` executa typecheck, testes unitários/de integração, build completo, E2E em Chromium, build da imagem e smoke test do runtime.

Variáveis e secrets necessários estão documentados em `.env.example` e `deploy/stack.yml`. Nunca armazene valores reais no repositório.

## Implantação no Swarm

O procedimento completo e os critérios de validação estão em [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). O resumo abaixo serve apenas como referência rápida.

1. Confirme no NextDNS que os logs estão habilitados e que nomes de domínio não estão ocultos. Não altere essa configuração sem autorização explícita.
2. Crie um registro DNS A: `dns.filipeivopereira.com` → `167.86.110.57`.
3. Crie a role usando uma senha nova, transmitida apenas ao `psql`:

   ```sh
   docker exec -i "$(docker ps --filter name=supabase_supabase_db -q | head -n1)" \
     psql -U postgres -d postgres -v app_password="SENHA_FORTE" < deploy/bootstrap.sql
   ```

4. Crie os secrets externos uma única vez:

   ```sh
   printf '%s' 'SENHA_FORTE' | docker secret create parental_db_password -
   printf '%s' 'CHAVE_NEXTDNS' | docker secret create nextdns_api_key -
   printf '%s' 'CHAVE_ANON_SUPABASE' | docker secret create supabase_anon_key -
   ```

5. Exporte `ADMIN_USER_ID`, `NEXTDNS_PROFILE_ID` e `APP_IMAGE`; construa a imagem e implante:

   ```sh
   docker build -t nextdns-parental-control:0.4.0 .
   docker stack deploy -c deploy/stack.yml nextdns-parental
   ```

O serviço não publica portas e se conecta somente à rede externa `FilipeNet`. O Traefik encaminha HTTPS para a porta interna 3000.

## Piloto opcional

- Suba inicialmente sem regras e teste a conexão na tela Integração.
- Não gere tráfego de teste automaticamente. Só faça o piloto após autorização do responsável pela rede.
- Quando autorizado, crie uma regra para `example.com` com janela curta e cota de um minuto.
- Valide liberação temporária e reinicie a task pelo Portainer para confirmar checkpoint/backfill.
- Confirme com `docker service ls`, `docker service ps`, `/health` e `ss -lntup` que serviços existentes seguem saudáveis e nenhuma nova porta foi publicada.

O coletor economiza chamadas mantendo uma única conexão SSE. Em uma instalação sem regras e sem checkpoint, consulta apenas os cinco minutos anteriores; a paginação termina ao receber uma página vazia, mesmo que a API beta ainda devolva outro cursor. O dashboard calcula estados apenas com dados locais, atualiza no máximo uma vez por minuto quando a aba está visível e não consulta o NextDNS. A reconciliação só escreve em transições/divergências, lê cada coleção remota uma vez por lote e faz a verificação de drift a cada seis horas.

## Backup e restauração

Instale `deploy/backup-parental-control.sh` em `/usr/local/bin` e acrescente sua execução ao backup diário existente. Os dumps ficam em `/opt/backups/parental-control`, com retenção própria de sete dias. Teste o arquivo com `pg_restore --list`.

A restauração exige `RESTORE_CONFIRM=sim` e substitui apenas o schema `parental_control`:

```sh
RESTORE_CONFIRM=sim /usr/local/bin/restore-parental-control.sh /opt/backups/parental-control/ARQUIVO.dump
```

## Rollback

Mantenha a tag anterior da imagem. O Swarm faz rollback automático se a atualização falhar; manualmente use `docker service rollback nextdns-parental_app`. Migrações são aditivas e versionadas em `migrations/`.

## Licenciamento e uso

Este repositório contém a aplicação de controle da rede particular. Ele não inclui chaves NextDNS, senhas, tokens Supabase, dados de logs ou exportações do banco.
