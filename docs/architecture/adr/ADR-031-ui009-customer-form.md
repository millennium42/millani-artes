# ADR-031 — cadastro de cliente pela interface

Status: accepted sob autorização humana explícita para desenvolver a jornada de vendas em 26/11/2026. Esta decisão limita UI-009; não comprova implementação ou liberação.

## Contexto

`create_customer` e `AdapterSqliteCustomerStore` já validam e persistem cliente mínimo com auditoria na mesma transação. A interface não expõe cliente, mas a jornada de venda pendente exige um cliente. O cadastro previsto no roadmap é anterior ao carrinho de vendas.

## Decisões

- Expor somente `create_customer`, registrando-o em `build.rs` e no `invoke_handler`, com `allow-create-customer` apenas na capability local `main-local-deny` e no webview `main`. Preservar grants existentes e não adicionar permissões de plugin, shell, filesystem, rede, SQL ou origem remota.
- Receber `tauri::ipc::Request` e aceitar exatamente `name` (string) e `phone` (string ou `null`). Rejeitar corpo não JSON, campos ausentes/extras e tipos inválidos antes do caso de uso; retornar apenas códigos estáticos.
- Converter somente `phone: null` em ausência; nome e telefone válidos seguem sem transformação até `application::create_customer`, que permanece a autoridade de domínio.
- Usar `AdapterSqliteCustomerStore`, `AppDatabaseWriteLock`, UUID e relógio do processo. Recuperar o adapter após falha de armazenamento e confirmar sucesso somente depois da transação cliente+auditoria.
- Não expor listagem, edição, desativação, venda, recebível, saldo ou telefone de terceiros nesta etapa.

## Alternativas consideradas

- Criar cliente apenas no React: rejeitado, pois permitiria contornar a validação e não criaria auditoria.
- Reaproveitar grant de produto ou usar permissão ampla: rejeitado por ampliar autoridade.
- Embutir cadastro e vencimento dentro do carrinho antes da política de data/hora: rejeitado; UI-010 deve registrar decisão humana própria.

## Consequências e revisão

O aplicativo poderá criar cliente mínimo local, mas isso não disponibiliza vendas nem estabelece semântica de vencimento. Reabrir esta decisão ao adicionar lista, edição, múltiplos webviews ou o contrato de UI-010.
