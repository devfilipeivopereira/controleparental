# Bloqueio amplo de serviços — desenho aprovado

**Data:** 2026-08-26  
**Status:** aprovado pelo proprietário  
**Escopo:** reforçar todas as regras de serviço com bloqueio nativo do NextDNS e Denylist gerenciada pelo painel.

## Contexto

O painel atualmente alterna o item nativo em `parentalControl/services`, mas não aplica na Denylist os domínios conhecidos do serviço. Isso torna o bloqueio dependente apenas da lista mantida internamente pelo NextDNS e não permite ao painel verificar individualmente a cobertura complementar solicitada.

O catálogo empacotado está sincronizado com o commit `4b73ad9798dc4f75842c9e21c1c45b04be524412` do repositório oficial [`nextdns/services`](https://github.com/nextdns/services). A fonte contém 43 serviços e 403 linhas de associação; após remover dois padrões que não são FQDN aplicáveis à Denylist e limpar um comentário inline, o snapshot validado contém 401 domínios. A integração usa os endpoints filhos documentados na [API oficial do NextDNS](https://nextdns.github.io/api/), que permanece classificada como beta.

## Objetivos

- Bloquear cada serviço em duas camadas: serviço nativo e Denylist.
- Aplicar todos os domínios conhecidos no catálogo oficial para os 43 serviços disponíveis.
- Acrescentar complementos versionados quando o catálogo oficial não cobrir o modo amplo solicitado.
- Garantir que uma edição de regra altere o funcionamento já no próximo ciclo de reconciliação.
- Preservar entradas externas ao painel e resolver corretamente domínios compartilhados entre regras.
- Evitar leituras e escritas redundantes na API do NextDNS.
- Manter a liberação e a exclusão reversíveis mesmo depois de atualização do catálogo.

## Não objetivos e limitações

- DNS não encerra necessariamente conexões que já estejam abertas.
- Não é possível garantir uma lista eternamente completa: aplicativos alteram domínios, CNAMEs e CDNs. A garantia do painel será sobre o snapshot oficial válido mais recente e os complementos versionados.
- O modo amplo aceita efeitos colaterais em serviços relacionados quando um domínio compartilhado, como `ggpht.com`, `facebook.net`, `fbcdn.net` ou um domínio corporativo da Sony, estiver bloqueado.
- Não serão adicionados domínios genéricos que não constem do catálogo ou dos complementos aprovados. Por exemplo, `googleapis.com` inteiro não será bloqueado.

## Fontes e composição da lista

Cada serviço terá uma lista efetiva formada por:

1. domínios do snapshot oficial `nextdns/services`;
2. complementos locais versionados e testados;
3. normalização para minúsculas, remoção de ponto final e deduplicação;
4. redução segura de subdomínios somente quando o domínio pai também estiver na lista do mesmo serviço.

Exemplo: se `instagram.com` estiver presente, `www.instagram.com` e `graph.instagram.com` continuam cobertos, mas não precisam gerar entradas redundantes. Já `youtube.googleapis.com` não poderá ser reduzido para `googleapis.com`.

O catálogo continuará sendo atualizado semanalmente. Se a atualização falhar, o sistema usará o último snapshot validado. Mudanças no catálogo não apagarão a informação de propriedade das entradas já aplicadas.

## Complementos amplos aprovados

### Instagram

- `instagram.com`
- `www.instagram.com`
- `i.instagram.com`
- `graph.instagram.com`
- `graph-fallback.instagram.com`
- `cdninstagram.com`

### Facebook

- `facebook.com`
- `www.facebook.com`
- `m.facebook.com`
- `mbasic.facebook.com`
- `touch.facebook.com`
- `mobile.facebook.com`
- `graph.facebook.com`
- `b-graph.facebook.com`
- `graph-fallback.facebook.com`
- `z-m-graph.facebook.com`
- `connect.facebook.com`
- `connect.facebook.net`
- `fb.com`
- `fb.me`
- `fbcdn.net`
- `fbsbx.com`
- `facebook.net`

### YouTube

- `youtube.com`
- `www.youtube.com`
- `m.youtube.com`
- `music.youtube.com`
- `kids.youtube.com`
- `studio.youtube.com`
- `youtu.be`
- `youtube-nocookie.com`
- `youtubeeducation.com`
- `youtubei.googleapis.com`
- `youtube.googleapis.com`
- `s.youtube.com`
- `ytimg.com`
- `i.ytimg.com`
- `ggpht.com`
- `googlevideo.com`

### PlayStation Network

- `playstation.com`
- `playstation.net`
- `playstation.org`
- `playstationnetwork.com`
- `sonyentertainmentnetwork.com`
- `scea.com`
- `scei.co.jp`
- `sonyinteractive.com`

## Modelo de domínio e propriedade

Uma regra continua contendo um alvo do tipo `service`; os domínios derivados não aparecem como alvos editáveis separados. O backend expande esse alvo durante a reconciliação.

Será persistida uma reivindicação por alvo de serviço e domínio derivado. A persistência precisa registrar, no mínimo:

- identificador do alvo de serviço;
- identificador estável do serviço;
- domínio normalizado;
- origem (`official` ou `supplemental`);
- estado desejado e último estado aplicado;
- se a entrada da Denylist foi criada pelo painel;
- último erro e momento da aplicação.

O estado agregado de um domínio será bloqueado se qualquer regra ativa o reivindicar. Isso impede que a liberação de uma regra remova um domínio ainda necessário para outra.

Antes de excluir um alvo, suas reivindicações serão copiadas para a fila de liberações pendentes. Assim, a exclusão continua reversível mesmo se o catálogo mudar entre a criação e a remoção da regra.

## Reconciliação

Para cada ciclo com transição, sincronização forçada ou verificação de drift:

1. calcular a decisão de cada regra;
2. expandir serviços para o snapshot efetivo de domínios;
3. agregar as reivindicações por domínio;
4. buscar a lista de serviços nativos uma vez;
5. buscar a Denylist uma vez;
6. comparar o estado remoto com o estado desejado;
7. escrever apenas itens divergentes;
8. registrar a aplicação por serviço e por domínio;
9. processar liberações pendentes sem contrariar reivindicações ainda ativas.

Uma regra de serviço só será considerada totalmente aplicada quando o item nativo e todos os domínios efetivos atingirem o estado desejado. Falhas parciais serão registradas e repetidas no ciclo seguinte com o backoff existente.

Durante uma permissão por horário, cota ou exceção, entradas criadas pelo painel podem permanecer cadastradas como inativas para permitir reativação econômica. Quando o alvo for desativado ou excluído, elas serão removidas se não houver outra reivindicação. Entradas que já existiam antes do painel nunca serão apagadas.

## Economia de chamadas

- Nenhuma chamada de configuração será feita em ciclos sem transição e fora da janela de drift.
- Serviços e Denylist serão lidos em lote, no máximo uma vez por coleção durante uma reconciliação.
- Serão enviados `POST` ou `PATCH` apenas para divergências.
- Subdomínios cobertos por um pai já listado não gerarão escrita redundante.
- A sincronização semanal do catálogo consultará o commit primeiro e só baixará arquivos quando ele mudar.
- A coleta de logs e o catálogo não executarão consultas DNS artificiais.

## Correspondência de logs e cotas

A correspondência de atividade usará a união do catálogo oficial e dos complementos. Um domínio será atribuído ao serviço quando for igual a uma entrada ou subdomínio dela. Isso permite que as cotas reconheçam também os domínios complementares.

Os critérios atuais permanecem:

- apenas consultas `default` ou `allowed` consomem cota;
- consultas bloqueadas aparecem no histórico sem consumir minutos;
- uma consulta abre uma janela de cinco minutos;
- minutos sobrepostos contam uma única vez.

## Interface

O editor continuará criando uma única regra individual por serviço. Para os serviços reforçados, a interface mostrará:

- quantidade de domínios efetivamente cobertos;
- indicação “bloqueio amplo”;
- aviso de que domínios compartilhados podem afetar serviços relacionados;
- estado de aplicação incompleta, se algum domínio falhar.

A edição da regra continuará permitindo múltiplas janelas no mesmo dia, cotas diárias e exceções. Salvar uma edição acionará uma reconciliação imediata.

## Testes de aceitação

- Cada um dos 43 serviços ativa o serviço nativo e sua lista efetiva de domínios.
- Todos os domínios complementares listados neste documento são cobertos diretamente ou por um pai explícito.
- `googleapis.com` não é inferido a partir de subdomínios específicos.
- Um único `GET` da Denylist atende um lote com vários domínios.
- Ciclos estáveis não escrevem na API.
- Um domínio compartilhado permanece bloqueado enquanto houver ao menos uma reivindicação ativa.
- Edição, desativação e exclusão liberam somente o que deixou de ser necessário.
- Entradas preexistentes não são apagadas.
- Mudança do snapshot não impede a liberação de domínios aplicados anteriormente.
- Falha HTTP, resposta `200` com `errors`, `429` e falha parcial preservam estado e são recuperáveis.
- O editor móvel informa cobertura ampla sem perder usabilidade em telas pequenas.

## Implantação e rollback

O deploy seguirá o pipeline existente: typecheck, testes, builds, imagem e smoke test. Antes da atualização, será feito backup do schema e registrada a imagem atual. Após o deploy serão validados:

- login;
- catálogo e contagem de serviços;
- edição de uma regra de teste;
- bloqueio e liberação dos domínios esperados;
- quantidade de chamadas efetuadas;
- saúde do serviço e ausência de novas portas publicadas.

O rollback restaura a imagem anterior. A migração será aditiva para que a versão anterior continue iniciando sem perda dos dados existentes.
