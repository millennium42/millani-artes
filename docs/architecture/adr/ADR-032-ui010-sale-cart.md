# ADR-032 — carrinho de venda local

Status: decisão de arquitetura aceita sob autorização humana explícita para desenvolver UI-008–UI-016. A escolha humana de data/hora local explícita do computador para UI-010 está registrada em `BUSINESS_RULES.md` e nesta spec.

## Contexto

SAL-020 e os use cases para adicionar/remover/ler linhas existem, mas não há catálogo de venda, comandos Tauri nem interface. O app já tem grants locais estreitos e uma trava compartilhada de escrita.

## Decisões

- Integrar catálogo somente com produtos ativos e clientes ID/nome; telefone, saldo, audit e SQL não chegam ao frontend. Contas usam `list_accounts` existente.
- Adicionar somente `list_sale_catalog`, `add_product_sale_item`, `add_free_sale_item`, `read_sale`, `remove_sale_item` e `finalize_sale`, cada um com permissão dedicada na capability `main-local-deny` para origem local/webview `main`.
- Requests de escrita leem `tauri::ipc::Request`, exigem JSON exato e valores i64 como strings decimais canônicas. IDs são arrays exatos de 16 bytes. Erros públicos são códigos estáticos; nenhum argumento, PII, SQL ou causa interna é retornado.
- Reutilizar `add_product_item`, `add_free_item`, `read_sale`, `remove_sale_item`, `finalize_sale`, `AdapterSqliteSaleStore`, `AppDatabaseWriteLock`, uuid/clock existentes e as regras SAL-001–020. React calcula somente prévia com inteiros; backend recalcula e valida.
- Persistir cada item da venda aberta via caso de uso, reidratar um único rascunho pelo ID local e impedir envio repetido de venda já finalizada. O storage WebView guarda somente o ID da venda.
- Não criar history/search/CRM de vendas, novos fluxos de recebimento, migration, tabela, dependência, plugin, capability ampla ou saldo direto.
- Para UI-010, usar data e hora explícitas em `datetime-local`, interpretadas no fuso local do computador e convertidas a Unix-ms. Não aplicar fim do dia nem UTC−3 fixo; a regra específica foi escolhida pela usuária e registrada em `BUSINESS_RULES.md`.

## Alternativas

- SQL direto no frontend ou finalização fora de SAL-020: rejeitado por quebrar a camada de aplicação e duplicar regras/transação.
- Retornar telefone/saldos ou conceder um comando genérico de CRUD: rejeitado por expor dados e autoridade desnecessários.
- Armazenar carrinho/centavos somente como números JS: rejeitado por perda de precisão de i64.

## Consequências e revisão

A interface monta e finaliza venda local usando contratos existentes. Authority prova somente configuração atual; seletores window/webview são OR. E2E Wry oculto confirma o fluxo focal, não é inspeção visual, acessibilidade geral, segurança global ou fechamento de invariantes financeiras. E4 permite avançar localmente com CI/readback pendentes até depois de 29/11/2026.
