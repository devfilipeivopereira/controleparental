# Exclusão de regras e bloqueio rápido de categorias

## Objetivo

Reduzir o número de passos necessários para duas ações frequentes no painel móvel:

- excluir uma regra existente diretamente no dashboard, com confirmação segura;
- bloquear uma categoria NextDNS por tempo indeterminado com um único toque.

As duas ações reutilizam os endpoints existentes e preservam o modelo atual de reconciliação, auditoria e liberação durável de alvos.

## Decisões aprovadas

- A exclusão ficará disponível em cada cartão de regra.
- A exclusão exigirá confirmação que identifique nominalmente a regra e informe que os alvos serão liberados.
- O bloqueio rápido ficará em uma faixa no dashboard, antes da grade de regras.
- Um toque em uma categoria ainda não configurada criará uma regra ativa, sem agenda e sem cota, equivalente a bloqueio contínuo.
- Uma categoria já configurada não poderá ser duplicada; seu botão abrirá a regra existente para edição.
- A interface será otimizada para toque e para larguras de 320 e 375 pixels.

## Interface do dashboard

### Faixa de categorias

O dashboard exibirá uma seção compacta chamada `Bloqueio rápido de categorias`, alimentada por `catalog.categories`. Cada categoria será um botão com três estados:

- `Bloquear`: categoria sem regra, pronta para criação;
- `Bloqueando…`: requisição em andamento, botão desativado;
- `Gerenciar`: categoria já presente em uma regra, abre `/regras/:id`.

Os botões usarão nomes em português fornecidos pelo catálogo e serão organizados em uma faixa horizontal rolável no celular e em grade compacta em telas maiores. O foco visível, a área mínima de toque e os rótulos acessíveis seguirão os componentes existentes.

Ao bloquear, o painel enviará `POST /api/rules` com:

- `name`: nome da categoria;
- `enabled: true`;
- `scheduleEnabled: false`;
- `quotaEnabled: false`;
- um alvo `{ kind: "category", id: category.id }`;
- as sete políticas sem cota e sem janelas.

Após sucesso, o dashboard será recarregado e o botão passará a `Gerenciar`. Em erro, nenhum estado permanente será simulado e a mensagem ficará dentro da própria seção.

No domínio, a combinação `enabled: true`, `scheduleEnabled: false` e `quotaEnabled: false` passa a representar explicitamente um bloqueio contínuo, com motivo `always_blocked`. Essa combinação era rejeitada anteriormente, portanto não altera o significado de nenhuma regra já persistida. Regras desativadas e liberações temporárias continuam tendo precedência sobre o bloqueio contínuo.

### Exclusão no cartão

O cabeçalho do cartão terá ações `Editar` e `Excluir`. `Excluir` abrirá um diálogo modal nativo ao painel, sem executar a API imediatamente. O diálogo exibirá o nome da regra e explicará que o bloqueio será removido e os alvos serão liberados no próximo ciclo de sincronização.

As ações serão:

- `Cancelar`: fecha o diálogo sem alterações;
- `Excluir regra`: envia `DELETE /api/rules/:id`.

Durante a exclusão, os botões ficam desativados e a ação principal mostra `Excluindo…`. O cartão só desaparece depois da confirmação da API e da atualização do dashboard. Em falha, o diálogo fecha, o cartão permanece e apresenta o erro no próprio cartão.

O diálogo terá `role="dialog"`, título associado, descrição associada, foco inicial em `Cancelar`, fechamento por `Escape`, retenção de foco enquanto aberto e devolução do foco ao botão `Excluir` ao cancelar.

## Dados e integração

Não serão criadas tabelas nem rotas novas.

- `GET /api/catalog` já fornece as categorias.
- `GET /api/dashboard` já fornece regras e estados.
- `POST /api/rules` já valida exclusividade de alvos e registra auditoria.
- `DELETE /api/rules/:id` já enfileira a liberação dos alvos, exclui a regra e registra auditoria.

O frontend construirá um índice `categoria -> regra` a partir dos alvos carregados. Esse índice controla o estado `Gerenciar` e evita chamadas duplicadas. A garantia definitiva continua no banco, pelo vínculo exclusivo de alvo; respostas de conflito serão mostradas como erro e seguidas de recarga do dashboard.

Excluir uma regra não removerá configurações NextDNS preexistentes. Entradas criadas pelo painel serão liberadas pela fila durável; entradas preexistentes continuarão preservadas conforme a política atual.

## Eficiência

O recurso não adicionará polling nem chamadas à API NextDNS no navegador. Categorias e regras serão obtidas nas chamadas que o dashboard já faz. Cada bloqueio rápido realizará uma única criação de regra e cada exclusão realizará uma única exclusão, seguida de uma atualização normal do dashboard.

A reconciliação com NextDNS continuará em lote e escreverá apenas divergências, respeitando o limite mensal de solicitações.

## Estados de erro

- Falha ao carregar catálogo: as regras continuam utilizáveis e a faixa informa que as categorias não puderam ser carregadas.
- Falha na criação: o botão volta a `Bloquear`, a mensagem é anunciada e nenhuma regra falsa aparece.
- Conflito por categoria já criada em outra sessão: o dashboard recarrega e passa a oferecer `Gerenciar` quando a regra puder ser encontrada.
- Falha na exclusão: o cartão permanece, o erro é anunciado e uma nova tentativa é permitida.
- Requisições repetidas enquanto uma ação está em andamento são ignoradas no cliente.

## Testes

### Unidade e componentes

- construir corretamente o payload permanente de uma categoria;
- indexar categorias já configuradas e apontar para a regra correspondente;
- impedir segundo disparo enquanto a criação está em andamento;
- abrir, cancelar e confirmar o diálogo de exclusão;
- manter o cartão quando a API de exclusão falhar;
- expor nomes e estados acessíveis.

### HTTP e persistência

- manter a validação que rejeita categoria com cota;
- confirmar que uma categoria não pode pertencer a duas regras;
- confirmar que a exclusão enfileira a liberação do alvo e registra auditoria.

### E2E

- bloquear uma categoria pelo dashboard e abrir a regra criada em `Gerenciar`;
- excluir a regra pelo cartão, cancelar uma primeira tentativa e confirmar a segunda;
- validar o fluxo em 320 e 375 pixels, sem sobreposição com a navegação inferior;
- confirmar que as regras de serviço, ações temporárias e edição continuam funcionando.

## Critérios de aceitação

- Uma categoria nova é bloqueada a partir do dashboard com um toque.
- A regra criada é contínua, editável e não usa cota.
- Uma categoria configurada nunca oferece criação duplicada.
- Toda regra pode ser excluída diretamente do cartão após confirmação.
- Falhas não removem cartões nem criam estados falsos.
- O fluxo é acessível por teclado e adequado para telas de 320 pixels.
- Nenhuma rota, tabela, porta ou chamada periódica adicional é criada.

## Fora de escopo

- cotas para categorias;
- seleção de duração antes do bloqueio rápido;
- exclusão em lote;
- gesto de deslizar para excluir;
- alteração das configurações globais de logs do NextDNS.
