# Controle parental NextDNS

Painel privado para agenda exata e cota diária estimada por atividade DNS. A aplicação usa NextDNS para aplicar bloqueios, Supabase Auth para autenticação e o PostgreSQL 15 do Supabase no schema isolado `parental_control`.

## Limites conhecidos

- A agenda é exata; a cota é uma estimativa de atividade DNS em janelas de cinco minutos.
- Uma conexão TCP/QUIC já estabelecida pode continuar até precisar resolver DNS novamente.
- Categorias amplas aceitam agenda, mas não cota.
- Após 30 minutos sem logs, regras com cota tentam bloquear até a coleta se recuperar.

## Desenvolvimento

Requer Node.js 24+; a imagem de produção usa Node.js 24.

```sh
npm ci
npm test
npm run typecheck
npm run build
npx playwright install chromium
npm run test:e2e
```

O workflow `.github/workflows/ci.yml` executa typecheck, testes unitários/de integração, build completo, E2E em Chromium, build da imagem e smoke test do runtime.

Variáveis e secrets necessários estão documentados em `.env.example` e `deploy/stack.yml`. Nunca armazene valores reais no repositório.

## Implantação no Swarm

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
   docker build -t nextdns-parental-control:0.1.3 .
   docker stack deploy -c deploy/stack.yml nextdns-parental
   ```

O serviço não publica portas e se conecta somente à rede externa `FilipeNet`. O Traefik encaminha HTTPS para a porta interna 3000.

## Piloto seguro

- Suba inicialmente sem regras e teste a conexão na tela Integração.
- Crie uma regra para `example.com` com janela curta e cota de um minuto.
- Valide liberação temporária e reinicie a task pelo Portainer para confirmar checkpoint/backfill.
- Confirme com `docker service ls`, `docker service ps`, `/health` e `ss -lntup` que serviços existentes seguem saudáveis e nenhuma nova porta foi publicada.

## Backup e restauração

Instale `deploy/backup-parental-control.sh` em `/usr/local/bin` e acrescente sua execução ao backup diário existente. Os dumps ficam em `/opt/backups/parental-control`, com retenção própria de sete dias. Teste o arquivo com `pg_restore --list`.

A restauração exige `RESTORE_CONFIRM=sim` e substitui apenas o schema `parental_control`:

```sh
RESTORE_CONFIRM=sim /usr/local/bin/restore-parental-control.sh /opt/backups/parental-control/ARQUIVO.dump
```

## Rollback

Mantenha a tag anterior da imagem. O Swarm faz rollback automático se a atualização falhar; manualmente use `docker service rollback nextdns-parental_app`. Migrações são aditivas e versionadas em `migrations/`.
