# Catálogo visual e regras individuais por serviço

**Data:** 25 de agosto de 2026

**Status:** design aprovado

**Aplicação:** Controle Parental NextDNS

## 1. Objetivo

Ampliar o painel para expor todo o catálogo oficial de serviços conhecidos do NextDNS, com busca, categorias e logotipos, e permitir criar, bloquear, liberar e editar uma regra independente para cada serviço.

Cada regra deve aceitar cotas próprias por dia da semana e várias janelas de acesso no mesmo dia. O fluxo deve ser especialmente confortável em celulares e não deve gerar chamadas desnecessárias ao NextDNS.

## 2. Fontes e limites da integração

- Os identificadores e domínios dos serviços vêm do repositório oficial [`nextdns/services`](https://github.com/nextdns/services).
- Bloqueio e liberação usam os endpoints filhos de `parentalControl/services` descritos na [API do NextDNS](https://nextdns.github.io/api/), sem substituir o array completo.
- O catálogo validado fica em cache no banco e possui snapshot empacotado como fallback.
- A API do NextDNS continua isolada atrás do adaptador existente por ainda ser beta.
- Cotas representam atividade estimada a partir de DNS, não duração exata de tela.

## 3. Decisões aprovadas

1. Todo o catálogo oficial será disponibilizado; as imagens de referência cobrem os 43 serviços oficiais existentes na data desta especificação.
2. Cada serviço terá regra, agenda, cota, estado e histórico próprios.
3. A seleção de vários serviços criará várias regras independentes com a mesma configuração inicial.
4. Depois da criação, cada regra poderá ser editada separadamente.
5. Salvar uma edição cancelará uma liberação ou um bloqueio temporário existente.
6. O painel será mobile-first e usará logotipos locais, sem buscar imagens no navegador.
7. O NextDNS só receberá escrita quando houver transição ou divergência real.

## 4. Catálogo de serviços

### 4.1 Conteúdo

O catálogo exibirá todos os IDs válidos encontrados no snapshot oficial. Na data desta especificação, os 43 serviços oficiais coincidem com os serviços visíveis nas imagens de referência:

- 9GAG, Amazon, BeReal, Blizzard, ChatGPT, Dailymotion, Discord, Disney+, eBay, Facebook, Fortnite e Google Chat;
- HBO Max/Max, Hulu, Imgur, Instagram, League of Legends, Mastodon, Messenger, Minecraft, Netflix e Pinterest;
- PlayStation Network, Prime Video, Reddit, Roblox, Signal, Skype, Snapchat, Spotify, Steam e Telegram;
- TikTok, Tinder, Tumblr, Twitch, Twitter/X, Vimeo, VK, WhatsApp, Xbox Live, YouTube e Zoom.

Novos IDs adicionados futuramente ao repositório oficial entrarão após a atualização e validação semanal do snapshot. A presença no catálogo não cria regra automaticamente e não altera o perfil NextDNS.

### 4.2 Metadados de apresentação

Cada item terá:

- `id` oficial;
- nome localizado para exibição;
- domínios do snapshot oficial;
- categoria visual do painel;
- chave de logotipo e aliases opcionais.

As categorias visuais — redes sociais, jogos, streaming, mensagens, compras e outros — servem somente à navegação. Elas não substituem as categorias de bloqueio do NextDNS.

### 4.3 Logotipos

- Um registro local relacionará IDs e aliases a SVGs de marca empacotados no build.
- Não haverá CDN de logotipos nem requisição de imagem para terceiros em tempo de execução.
- Aliases cobrirão casos como `twitter`/`x`, `hbomax`/`max` e `playstation-network`.
- Itens sem correspondência usarão um fallback determinístico com iniciais e contraste acessível.
- Os ativos devem manter seus avisos de licença e ser tratados como identificação das marcas, sem sugerir afiliação.
- SVGs serão decorativos quando o nome estiver visível e terão alternativa acessível nos demais contextos.

## 5. Fluxo de criação em lote

### 5.1 Seleção

A primeira etapa do editor oferecerá:

- campo de busca por nome;
- filtros por categoria;
- cartões selecionáveis com logotipo, nome e estado;
- indicação de “Já configurado” para serviços que já pertencem a uma regra;
- barra de ação fixa com quantidade selecionada e “Configurar selecionados”.

Um serviço já configurado não poderá ser selecionado novamente. A ação disponível será “Editar existente”.

### 5.2 Modelo compartilhado, regras separadas

Agenda e cota configuradas nas etapas seguintes são um modelo inicial. A confirmação chama um endpoint transacional `POST /api/rules/bulk`, que cria uma regra por serviço.

Contrato proposto:

```ts
type BulkServiceRuleInput = {
  serviceIds: string[];
  enabled: boolean;
  scheduleEnabled: boolean;
  quotaEnabled: boolean;
  policies: RuleInput['policies'];
};
```

Regras do endpoint:

- validar todos os IDs contra o snapshot ativo;
- rejeitar IDs repetidos ou já pertencentes a outra regra;
- criar todas as regras dentro de uma única transação;
- não deixar criação parcial em caso de erro;
- derivar o nome inicial da regra do nome do serviço;
- registrar uma auditoria por regra criada;
- enfileirar uma única reconciliação agregada após o commit.

O limite operacional de seleção em lote será definido no plano técnico com base nos limites atuais de validação e payload. Ele não limitará a quantidade total de serviços que podem existir no catálogo.

## 6. Regra individual e edição

Uma nova regra criada a partir do catálogo terá exatamente um alvo do tipo serviço. Regras legadas com vários alvos continuarão legíveis para não alterar dados históricos automaticamente; a interface poderá orientar sua separação.

Cada cartão de regra oferecerá:

- estado atual, motivo e saúde da sincronização;
- minutos usados, limite e saldo do dia;
- próxima transição;
- bloquear agora;
- liberar temporariamente;
- ativar ou desativar;
- editar;
- excluir.

Ao salvar uma edição:

1. validar o payload e a exclusividade do alvo;
2. persistir a nova versão em transação;
3. remover a exceção temporária anterior na mesma transação;
4. registrar valores anteriores e novos na auditoria;
5. recalcular a decisão imediatamente;
6. reconciliar somente a diferença necessária com o NextDNS.

Se o serviço for substituído, o reconciliador libera o alvo antigo e passa a gerenciar o novo. Falhas externas não desfazem a edição já validada: a regra fica com estado “sincronização pendente” e é repetida de forma idempotente com backoff.

## 7. Agenda e cotas

### 7.1 Janelas

Cada dia da semana aceitará zero ou mais janelas. Exemplos válidos:

- `08:00–10:00`;
- `13:30–15:00`;
- `19:00–20:30`;
- `22:00–01:00`, atravessando a meia-noite.

O editor terá ações para adicionar, duplicar e remover janelas e para copiar a configuração de um dia para outros dias.

### 7.2 Cotas

- A cota é individual por regra e serviço.
- Cada dia pode ter um limite diferente.
- A entrada será feita em horas e minutos, convertida internamente para minutos.
- Agenda e cota precisam permitir o acesso simultaneamente.
- A precedência de decisão existente permanece: bloqueio temporário, liberação temporária, falha prolongada de logs, horário, cota e liberação.

## 8. Experiência responsiva

### 8.1 Navegação

No celular, a navegação principal será inferior, com Início, Serviços, Histórico e Ajustes. No desktop, poderá permanecer lateral ou superior conforme o espaço disponível.

### 8.2 Dashboard

- cartões compactos com logotipo, nome, estado e saldo;
- ação principal contextual: “Bloquear agora” ou “Liberar”;
- menu secundário para editar, desativar e excluir;
- prioridade visual para bloqueios, limite próximo do fim, falha de sincronização e próxima transição;
- busca e filtros fixos durante a rolagem quando isso não reduzir a área útil.

### 8.3 Editor

- uma coluna no celular;
- um dia da semana por vez;
- barra inferior fixa para avançar ou salvar;
- áreas de toque com pelo menos 44 px;
- nenhuma ação dependente de hover;
- foco visível, navegação por teclado e mensagens associadas aos campos;
- respeito a `prefers-reduced-motion`.

Breakpoints serão orientados pelo conteúdo, com verificação mínima em 320 px, 375 px, 768 px e desktop.

## 9. Economia de solicitações

- `GET /api/catalog`, dashboard e editor leem banco/cache local.
- Navegar ou atualizar a página não consulta o NextDNS.
- O catálogo oficial é verificado no máximo uma vez por semana e reutiliza o último snapshot válido.
- A atualização do catálogo usará cache condicional quando suportado pela origem.
- Os logs permanecem em uma conexão SSE duradoura; a busca paginada ocorre apenas no catch-up e na reconexão.
- O reconciliador escreve somente em transição ou drift.
- `/health` não faz chamadas externas.
- A sincronização manual terá autenticação, CSRF e rate limit.

## 10. Erros e estados intermediários

- Erro de validação permanece junto ao campo correspondente.
- Conflitos de serviço identificam a regra existente e oferecem acesso à edição.
- Falha do lote não cria regras parciais.
- Falha de sincronização externa mostra estado pendente sem perder a configuração salva.
- O dashboard diferencia estado desejado, estado aplicado e saúde da integração.
- Botões de criação e edição ficam protegidos contra duplo envio.
- Logs e auditoria não incluem segredos nem tokens.

## 11. Testes de aceitação

### 11.1 Unidade

- classificação, ordenação e busca do catálogo;
- aliases e fallback de logotipo;
- múltiplas janelas, sobreposição, meia-noite e fuso `America/Sao_Paulo`;
- cotas diferentes por dia e precedência;
- cancelamento da exceção durante edição.

### 11.2 Integração

- atualização e fallback do snapshot;
- criação em lote totalmente transacional;
- rejeição de duplicidade e alvo inválido;
- troca de serviço com liberação do alvo anterior;
- edição sem drift não produz escrita externa;
- edição com mudança de decisão produz somente as escritas necessárias;
- falha externa mantém sincronização pendente e retenta com backoff.

### 11.3 Segurança

- autenticação, UUID autorizado, CSRF e rate limit no novo endpoint;
- payload limitado e validado;
- ausência de chave NextDNS, credenciais ou tokens no frontend e nos logs.

### 11.4 E2E e visual

- pesquisar e filtrar serviços;
- selecionar vários serviços e criar regras independentes;
- editar uma regra e confirmar o novo funcionamento;
- criar várias janelas no mesmo dia;
- bloquear e liberar temporariamente;
- validar os fluxos em 320 px, 375 px, tablet e desktop;
- confirmar que dashboard e navegação não geram chamadas ao NextDNS.

## 12. Critérios de conclusão

- Todo serviço do snapshot oficial aparece no catálogo ou é rejeitado com motivo validado.
- Os 43 serviços das imagens de referência aparecem com nome correto e, quando disponível, logotipo local.
- Seleção múltipla cria regras individuais e editáveis.
- Cada regra aceita cota própria e várias janelas por dia.
- Edição cancela exceção anterior e atualiza o estado desejado imediatamente.
- A interface é utilizável com uma mão em celular pequeno e continua eficiente no desktop.
- Testes, typecheck, builds e smoke test da imagem passam.
- Documentação pública, operacional e da API é atualizada antes do deploy.
- Deploy não abre portas novas, preserva os demais serviços e mantém rollback disponível.

## 13. Fora de escopo

- Medir tempo real de tela ou tráfego de rede além da estimativa por DNS.
- Aplicar cotas por dispositivo; os limites continuam compartilhados pela rede.
- Alterar configurações do perfil NextDNS não gerenciadas pelo painel.
- Carregar logotipos de serviços externos em tempo de execução.
- Fazer migração destrutiva automática de regras legadas agrupadas.
