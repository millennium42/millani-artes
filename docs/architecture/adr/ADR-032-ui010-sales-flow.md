# ADR-032 — jornada de venda pela interface

Status: Aceito em 27/11/2026 para implementar UI-010, autorizada pela solicitação humana da jornada de vendas.

## Contexto

SAL-020 e os casos de uso de itens já persistem snapshots e finalizam uma venda com pagamentos e recebível em transação. Falta ligar essa regra a uma tela local. A venda precisa consultar templates ativos, clientes e contas, receber vários itens e pagamentos, e informar saldo pendente sem duplicar regras financeiras no frontend.

## Decisão

Adicionar somente comandos Tauri explícitos para listar o catálogo de venda, adicionar item de produto ou item livre, remover item e finalizar venda. Todos ficam na janela/webview local main, passam por Request com campos exatos, usam a trava compartilhada para escrita e devolvem códigos de erro estáticos. Usar os casos de uso e AdapterSqliteSaleStore existentes; não expor SQL no frontend, plugin, API genérica, rede, filesystem ou capability ampla. Reutilizar list_accounts. Valores monetários e quantidades cruzam IPC como strings decimais canônicas.

O frontend é um fluxo único em Movimentações → Vendas; mostra snapshots retornados pelo backend, aceita pagamentos separados com conta e contexto próprios e só solicita cliente/data quando houver saldo pendente, validado pelo total autoritativo do backend. O vencimento enviado é data civil e o comando Rust converte segundo a regra de negócio aceita em 27/11/2026.

## Alternativas consideradas

- Calcular descontos, total e saldo apenas em React: rejeitado porque duplicaria regras financeiras e permitiria divergência do domínio.
- Conceder plugin SQL ou invocação genérica: rejeitado por ampliar desnecessariamente o acesso do webview.
- Criar um estado de venda novo no frontend: rejeitado; reutilizar os casos de uso e store de venda já existentes.

## Consequências e limites

Adicionar grants locais apenas para os comandos desta jornada e testes de autoridade local/remote/window/webview. O banco permanece fonte de verdade e a finalização mantém atomicidade já provada em SAL-020. Rascunhos abertos não têm fluxo de listagem, retomada ou descarte nesta fatia; se o aplicativo fechar antes da finalização, o rascunho pode permanecer aberto no banco sem ser retomável pela UI. Não alterar schema, migrations ou dependências. Esta decisão não declara a jornada validada, liberada ou executada em Tauri; isso depende das evidências da UI-010.

Revisar se houver retomada de rascunho, cancelamento de venda aberta, novo canal/webview, persistência local de rascunho ou mudança na semântica de desconto/vencimento.
