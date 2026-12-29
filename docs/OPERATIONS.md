# Operação e recuperação

## Rotina diária

Verifique:

- monitor `/health` em estado saudável;
- serviço `nextdns-parental_app` com `1/1` réplica;
- estado da sincronização no dashboard;
- horário da última atividade dos logs;
- ausência de erros persistentes nos alvos;
- ausência de erros persistentes em `managed_service_domains`;
- existência do backup diário.

Comandos úteis:

```sh
docker service ls --filter name=nextdns-parental
docker service ps nextdns-parental_app --no-trunc
docker service logs --since 30m nextdns-parental_app
docker stats --no-stream
```

Os logs da aplicação são linhas JSON (`time`, `level`, `message` e campos) e não devem conter chaves, senhas ou tokens. Falhas repetitivas (Supabase indisponível, stream de logs, pool do banco) são registradas no máximo uma vez por minuto. Ajuste o detalhamento com `LOG_LEVEL` (`debug`, `info`, `warn`, `error`). O driver `json-file` limita cada arquivo a 10 MiB e mantém três arquivos.

```sh
docker service logs --since 1h nextdns-parental_app 2>&1 | grep '"level":"error"'
```

O healthcheck usa `wget` contra `/health` (bem mais leve que iniciar outro processo Node), intervalo de 30 s, prazo de 10 s, 5 tentativas e 90 s de tolerância na partida. A política `restart_policy.condition=any` (sem limite de tentativas) recria a task mesmo quando o Node encerra com código `0`. O processo também:

- tenta conectar ao banco e aplicar migrações por até ~2 minutos antes de desistir (útil quando o Supabase reinicia junto);
- não cai quando uma conexão ociosa do PostgreSQL é encerrada;
- usa keep-alive HTTP maior que o do Traefik, evitando 502 esporádicos;
- encerra com elegância em até 8 s ao receber `SIGTERM` (`stop_grace_period: 20s`).

## Estados de sincronização

- `initializing`: ainda não houve backfill concluído nem falha confirmada;
- `healthy`: a coleta concluiu ou recebeu evento recentemente;
- `degraded`: ocorreu falha na consulta paginada ou no stream.

Regras apenas de horário continuam sendo avaliadas normalmente durante falha de logs. Regras com cota toleram 30 minutos a partir da perda real; depois tentam bloquear até que o backfill recupere o intervalo.

## Sessões

O cookie de acesso vale no máximo 12 horas e é renovado automaticamente pelo refresh, que mantém a sessão por 30 dias desde o último uso. O botão **Sair** fica no menu lateral, no cabeçalho do celular e em **Ajustes → Sessão deste aparelho**; ele sempre volta ao login, mesmo sem conexão com o Supabase.

Se o Supabase Auth estiver fora do ar, quem já estava usando o painel continua por até 15 minutos; os demais veem "Não foi possível confirmar o acesso" com a opção **Tentar novamente**, sem perder a sessão.

## Catálogo de serviços

O catálogo é servido da memória/banco imediatamente e atualizado em segundo plano. Se o GitHub limitar as requisições (HTTP 403/429), a próxima tentativa respeita o horário de liberação informado e um recuo exponencial de 30 minutos até 24 horas, sem repetir chamadas a cada requisição.

## Checkpoint e reconexão

O coletor retoma do último evento persistido menos cinco minutos. O intervalo sobreposto é intencional e seguro porque cada evento recebe fingerprint SHA-256 e inserção idempotente. Depois do backfill, o stream SSE usa o último `stream.id` conhecido.

O checkpoint é gravado no máximo a cada 15 segundos durante o stream (e sempre ao encerrar). Se o stream ficar 4 minutos sem dados, ele é reaberto; falhas consecutivas aguardam de 5 segundos a 5 minutos (recuo exponencial).

Em uma instalação nova sem regras, o primeiro backfill cobre somente cinco minutos. A paginação encerra na primeira página vazia, ainda que o NextDNS retorne outro cursor. Não use sincronização manual repetitiva: em operação normal, a conexão SSE persistente recebe os novos eventos sem polling.

Falhas consecutivas de backfill ou SSE usam backoff exponencial de 5 segundos até o máximo de cinco minutos. Uma resposta `429` não causa reconexões agressivas; o atraso volta a cinco segundos somente depois de um ciclo completo sem falha.

## Bloqueio amplo de serviços

Cada serviço é aplicado no controle parental nativo e na Denylist. O painel mostra a quantidade consolidada de domínios. A contagem pode mudar após a atualização semanal do catálogo oficial.

Não repita **Sincronizar agora** para “reforçar” um bloqueio: um ciclo já lê cada coleção uma vez e escreve somente diferenças. Use a ação quando houver erro, drift suspeito ou após recuperar uma indisponibilidade da API.

Para auditar apenas o estado local, sem chamar NextDNS:

```sql
SELECT domain, created_by_panel, last_applied_active, last_applied_at, last_error
FROM parental_control.managed_service_domains
ORDER BY domain;

SELECT service_id, count(*) AS dominios
FROM parental_control.service_domain_claims
GROUP BY service_id
ORDER BY service_id;
```

Um domínio sem reivindicações é órfão e será limpo no próximo ciclo. Não o apague manualmente do banco: isso perderia a informação de propriedade necessária para uma remoção segura no NextDNS.

## Controle direto e exclusão

Na tela **Bloquear e liberar**, a chave muda o item na hora e **Desfazer** restaura o estado anterior. Tocar no nome abre as opções por tempo, até um horário e a programação. "Aplicando…" indica que o NextDNS ainda não confirmou tudo.

Se algo liberado continuar bloqueado no aparelho, use **Sites → Verificar**. Quando o painel já mostra "liberado", o aparelho está com a resposta antiga guardada: feche e abra o app ou alterne o modo avião.

O botão **Excluir** de cada cartão exige confirmação. Depois do `204`, o cartão é removido e a fila durável libera o alvo no próximo ciclo de reconciliação. Em caso de falha, o cartão permanece no dashboard e pode ser tentado novamente. Não remova linhas diretamente do banco, pois isso ignoraria a fila de liberação e a auditoria.

## Bloqueio total e exceções na Allowlist

Para ver o que o painel alterou na Allowlist:

```sql
SELECT domain, origin, last_error
FROM parental_control.managed_allow_domains
ORDER BY domain;
```

`suspended` são entradas suas desativadas por um bloqueio total; `created` e `activated` existem por causa de um serviço liberado dentro de uma categoria bloqueada. Antes de voltar para uma versão anterior à 0.3.0, libere PlayStation e WhatsApp e encerre essas exceções no painel até a consulta ficar vazia: versões antigas não sabem desfazê-las.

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

### Serviço parcialmente aplicado

1. Confirme se o item nativo ou algum domínio apresenta erro.
2. Consulte `managed_service_domains` sem exibir credenciais.
3. Verifique se a API rejeitou um FQDN ou respondeu com `{errors:[...]}`.
4. Execute uma sincronização manual uma vez.
5. Se o domínio for compartilhado, confirme as outras regras antes de tentar liberá-lo.
