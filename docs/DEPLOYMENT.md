# Implantação no Docker Swarm

## Topologia esperada

- Docker Swarm com um nó manager;
- rede overlay externa `FilipeNet`;
- Traefik existente nos entrypoints públicos;
- PostgreSQL 15 do Supabase acessível como `supabase_supabase_db`;
- Supabase Auth/Kong acessível como `supabase_supabase_kong:8000`;
- Docker secrets externos;
- nenhum `ports:` publicado pela aplicação.

A stack usa `dns.filipeivopereira.com`, `websecure`, `letsencryptresolver` e a porta interna 3000.

## Dados necessários

Prepare sem adicionar ao Git:

- UUID do único administrador Supabase;
- ID do perfil NextDNS;
- chave de API NextDNS;
- senha exclusiva da role PostgreSQL;
- chave anônima do projeto Supabase.

Para ativação assistida, esses dados podem ficar em `.env.activation.local`, que é ignorado pelo repositório. Não envie secrets em issues, commits, logs de CI ou argumentos que apareçam no histórico do shell.

## Pré-verificações

1. Confirme que o perfil NextDNS filtra toda a rede pretendida.
2. Em NextDNS, confirme que logs estão habilitados.
3. Confirme que a opção de ocultar nomes de domínio está desativada.
4. Não altere as configurações de logs automaticamente; se estiverem incorretas, obtenha confirmação explícita.
5. Crie o registro A `dns.filipeivopereira.com` apontando para `167.86.110.57`.
6. Valide que `FilipeNet`, Traefik, Supabase e Portainer estão saudáveis.

## Banco de dados

Execute o bootstrap como administrador do PostgreSQL. A senha é passada como variável `psql` e não deve ser salva no arquivo SQL:

```sh
docker exec -i "$(docker ps --filter name=supabase_supabase_db -q | head -n1)" \
  psql -U postgres -d postgres -v app_password="SENHA_EXCLUSIVA" \
  < deploy/bootstrap.sql
```

O bootstrap cria ou atualiza a role `parental_control_app`, prepara o schema e revoga acesso público. A aplicação executa automaticamente as migrações ainda não registradas em `parental_control.schema_migrations`.

## Docker secrets

Crie cada secret somente se ele ainda não existir:

```sh
printf '%s' 'SENHA_EXCLUSIVA' | docker secret create parental_db_password -
printf '%s' 'CHAVE_NEXTDNS' | docker secret create nextdns_api_key -
printf '%s' 'CHAVE_ANON_SUPABASE' | docker secret create supabase_anon_key -
```

Confirme apenas os nomes, nunca os valores:

```sh
docker secret ls --format '{{.Name}}'
```

## Imagem e stack

```sh
docker build -t nextdns-parental-control:0.3.0 .

export APP_IMAGE=nextdns-parental-control:0.3.0
export ADMIN_USER_ID=UUID_DO_ADMIN
export NEXTDNS_PROFILE_ID=ID_DO_PERFIL

docker stack deploy -c deploy/stack.yml nextdns-parental
```

Como a stack usa imagem local em Swarm de nó único, mantenha a tag disponível nesse nó. Em cluster multinó, publique a imagem em um registry e atualize `APP_IMAGE`.

## Validação inicial

Implante com o banco sem regras e verifique:

```sh
docker service ls
docker service ps nextdns-parental_app --no-trunc
docker service inspect nextdns-parental_app --format '{{json .Endpoint.Ports}}'
curl --fail https://dns.filipeivopereira.com/health
```

O campo de portas deve ser `null`. Na tela Integração:

1. execute **Testar conexão**;
2. confirme `logs.enabled=true` e domínios visíveis;
3. execute **Sincronizar agora**;
4. verifique que nenhuma regra ou configuração externa foi modificada.

Depois de atualizar uma instalação existente, valide também a migração aditiva `004_service_domain_enforcement.sql` e confirme que as regras anteriores foram preservadas:

```sh
docker service logs --since 10m nextdns-parental_app
curl --fail https://dns.filipeivopereira.com/health
```

Abra o catálogo e confira o indicador **Proteção ampla**. Em uma regra autorizada para teste, uma transição de bloqueio deve ativar o serviço nativo e os domínios consolidados; a liberação deve manter intactas entradas que já existiam fora do painel.

## Piloto controlado e opcional

Não execute este piloto automaticamente. Obtenha autorização do responsável pela rede para gerar a consulta DNS e criar a regra temporária.

1. Crie uma regra para `example.com` com janela curta.
2. Use cota de um minuto.
3. Gere uma consulta DNS durante a janela.
4. Confirme consumo estimado e bloqueio por cota.
5. Teste liberação por 15 minutos e remoção da exceção.
6. Reinicie a task e confira checkpoint, backfill e deduplicação.
7. Exclua a regra e confirme que a entrada criada pelo painel foi removida.

## Uptime Kuma

Crie um monitor HTTP(S) para:

```text
https://dns.filipeivopereira.com/health
```

Use intervalo compatível com a operação, aceite apenas HTTP 200 e não configure autenticação ou headers com secrets.

## Rollback

Mantenha pelo menos a imagem anterior no nó:

```sh
docker service rollback nextdns-parental_app
```

O Swarm também executa rollback automático quando uma atualização não estabiliza em 45 segundos. A migração 005 é aditiva e a 0.2.0 funciona com ela, mas não desfaz mudanças na Allowlist; siga antes a seção "Bloqueio total e exceções na Allowlist" de [OPERATIONS.md](OPERATIONS.md). A migração 004 é aditiva e pode permanecer no banco durante rollback para 0.1.9; antes de uma reversão que envolva migração destrutiva futura, consulte o procedimento específico da versão.

## Referências oficiais

- [API NextDNS](https://nextdns.github.io/api/)
- [Catálogo NextDNS de serviços](https://github.com/nextdns/services)
- [Docker Swarm](https://docs.docker.com/engine/swarm/)
- [Roteamento Traefik no Swarm](https://doc.traefik.io/traefik/reference/routing-configuration/other-providers/swarm/)
- [Supabase Auth](https://supabase.com/docs/guides/auth)
