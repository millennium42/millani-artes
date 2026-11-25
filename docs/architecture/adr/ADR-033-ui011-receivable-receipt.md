# ADR-033 — recebimento local de pendências

Status: decisão técnica aceita sob a autorização humana explícita para desenvolver UI-008–UI-016. Delimita a UI-011; não comprova implementação ou liberação.

## Contexto

RCV-010 já registra que o recebimento posterior reutiliza `record_receivable_receipt` e o adapter transacional. A aplicação atual projeta o total devedor do dashboard, mas não expõe recebíveis individuais nem a operação pela interface.

## Decisões

- Acrescentar somente `list_open_receivables` e `record_receivable_receipt`, cada um com grant gerado e explícito na capability local `main-local-deny` para webview `main`.
- Reutilizar a leitura/cálculo canônicos do devido incluindo recibos e reduções por devolução. Retornar somente ID de recebível, ID de venda, nome de cliente, vencimento e saldo positivo em strings de i64; não consultar telefone nem saldo de conta.
- Validar requests de escrita via `tauri::ipc::Request`: JSON exato, IDs de 16 bytes, centavos como texto decimal canônico, contexto `home|factory`; responder somente com códigos estáticos.
- Reutilizar `record_receivable_receipt`, `AdapterSqliteReceivableReceiptStore`, `list_accounts`, `AppDatabaseWriteLock`, UUID, relógio e recuperação já usada pelos setup states. O recibo, entrada e auditorias seguem a transação existente.
- UI registra uma parcela por vez, escolhe conta/contexto explicitamente, bloqueia reenvio enquanto aguarda e recarrega a projeção após sucesso. A validação de saldo no backend segue autoridade se o saldo mudar após a leitura.
- Não criar tabela, status persistido, migration, dependência, plugin, capability ampla, CRM, histórico/busca de vendas, edição de recibos ou regra financeira nova.
- E4 permite avanço local sem consultar CI/readback até depois de 29/11/2026; E4 visual dispensa inspeção manual e claim WCAG, mantendo testes de semântica/segurança.

## Alternativas rejeitadas

- SQL no frontend ou cálculo monetário duplicado em React: quebraria a autoridade do domínio e a transação existente.
- Um comando genérico CRUD ou listar telefone/saldos/auditoria: concederia autoridade ou dados desnecessários.
- Marcar recebível como fechado em coluna: saldo zero já é uma projeção do principal, recibos e reduções.

## Consequências e revisão

A UI permite localizar e receber pendências sem duplicar regras financeiras. Authority comprova apenas a configuração atual local/main, pois seletores window/webview são OR. Evidência Wry é focal; sem visual, WCAG geral, segurança geral, dados de produção ou invariantes globais. Reabrir se contrato, campos retornados, transação, grants ou topologia crescerem.
