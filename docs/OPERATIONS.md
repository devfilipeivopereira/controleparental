# Operação e recuperação

## Rotina diária

Verifique:

- monitor `/health` em estado saudável;
- serviço `nextdns-parental_app` com `1/1` réplica;
- estado da sincronização no dashboard;
- horário da última atividade dos logs;
- ausência de erros persistentes nos alvos;
- existência do backup diário.

Comandos úteis:

```sh
docker service ls --filter name=nextdns-parental
docker service ps nextdns-parental_app --no-trunc
docker service logs --since 30m nextdns-parental_app
docker stats --no-stream
```

Os logs da aplicação não devem conter chaves, senhas ou tokens. O driver `json-file` limita cada arquivo a 10 MiB e mantém três arquivos.

O healthcheck encerra explicitamente após a resposta, aceita até 15 segundos sob o limite de CPU e usa `restart_policy.condition=any`. Assim, uma task que o Swarm encerre após ficar unhealthy é recriada mesmo quando o processo Node conclui o desligamento com código `0`.

## Estados de sincronização

- `initializing`: ainda não houve backfill concluído nem falha confirmada;
- `healthy`: a coleta concluiu ou recebeu evento recentemente;
- `degraded`: ocorreu falha na consulta paginada ou no stream.

Regras apenas de horário continuam sendo avaliadas normalmente durante falha de logs. Regras com cota toleram 30 minutos a partir da perda real; depois tentam bloquear até que o backfill recupere o intervalo.

## Checkpoint e reconexão

O coletor retoma do último evento persistido menos cinco minutos. O intervalo sobreposto é intencional e seguro porque cada evento recebe fingerprint SHA-256 e inserção idempotente. Depois do backfill, o stream SSE usa o último `stream.id` conhecido.

Em uma instalação nova sem regras, o primeiro backfill cobre somente cinco minutos. A paginação encerra na primeira página vazia, ainda que o NextDNS retorne outro cursor. Não use sincronização manual repetitiva: em operação normal, a conexão SSE persistente recebe os novos eventos sem polling.

Falhas consecutivas de backfill ou SSE usam backoff exponencial de 5 segundos até o máximo de cinco minutos. Uma resposta `429` não causa reconexões agressivas; o atraso volta a cinco segundos somente depois de um ciclo completo sem falha.

## Retenção

- eventos DNS detalhados: 30 dias;
- minutos de uso: 30 dias;
- auditoria: 90 dias;
- backups: sete dias pelo script do projeto.

A limpeza da aplicação roda a cada seis horas. Ela atinge somente tabelas do schema `parental_control`.

## Backup

Instale o script com permissão restrita:

```sh
install -m 0700 deploy/backup-parental-control.sh /usr/local/bin/backup-parental-control.sh
```

Adicione-o ao backup diário existente. O script cria dumps custom em `/opt/backups/parental-control` usando `pg_dump --schema=parental_control`.

Execução manual:

```sh
/usr/local/bin/backup-parental-control.sh
```

Validação usando o binário do container PostgreSQL:

```sh
DB_CONTAINER="$(docker ps --filter name=supabase_supabase_db -q | head -n1)"
docker exec -i "$DB_CONTAINER" pg_restore --list \
  < /opt/backups/parental-control/parental_control-AAAAMMDD-HHMMSS.dump \
  > /dev/null
```

## Restauração

A restauração substitui o schema `parental_control`. Faça uma cópia do estado atual e suspenda a aplicação antes de prosseguir:

```sh
docker service scale nextdns-parental_app=0
/usr/local/bin/backup-parental-control.sh
RESTORE_CONFIRM=sim /usr/local/bin/restore-parental-control.sh \
  /opt/backups/parental-control/parental_control-AAAAMMDD-HHMMSS.dump
docker service scale nextdns-parental_app=1
```

Depois, confirme migrações, quantidade de regras, `/health` e uma sincronização manual. A restauração não modifica dados fora do schema `parental_control`.

## Resposta a incidentes

### NextDNS indisponível

1. Não apague o checkpoint.
2. Confirme conectividade e validade da chave sem imprimi-la.
3. Aguarde o backfill automático.
4. Use **Sincronizar agora** quando a API estiver disponível.
5. Verifique eventos duplicados; a contagem deve permanecer idempotente.

### Banco indisponível

1. Confirme o serviço Supabase DB e a rede `FilipeNet`.
2. Não recrie o schema nem troque a role antes de identificar a causa.
3. Valide o último backup.
4. Reinicie a task somente depois de o banco responder.

### Regra em estado incorreto

1. Consulte motivo, estado aplicado e saúde de sincronização no dashboard.
2. Verifique override ativo, janela atual e cota do dia.
3. Execute sincronização manual para detectar drift.
4. Desative a regra para liberar o alvo.
5. Exclua somente depois de confirmar que o alvo foi liberado.
