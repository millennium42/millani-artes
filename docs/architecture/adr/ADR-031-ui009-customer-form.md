# ADR-031 — cadastro de cliente pela interface

Status: aceita sob autorização humana explícita para desenvolver UI-008–UI-016. Limita a integração de UI-009; não comprova implementação nem liberação.

## Contexto

`create_customer`, `CustomerCreationStore` e `AdapterSqliteCustomerStore` já existem. O aplicativo local ainda não expõe a operação. O contrato de CUS-003 permite telefone ausente e valida estritamente o formato quando informado; CUS-005 valida antes dos ports e grava cliente + auditoria atomicamente.

## Decisões

- Expor somente `create_customer`, registrando o comando Tauri em `build.rs`/`invoke_handler` e adicionando `allow-create-customer` à capability existente `main-local-deny`, local e selecionada para `webviews=["main"]`. Preservar deny-by-default e todos os grants já existentes.
- Receber `tauri::ipc::Request` e aceitar exatamente `name` string e `phone` string ou null. Rejeitar body não JSON, campo ausente/extra ou tipo incorreto antes de chamar o caso de uso. Usar apenas códigos estáticos (`CUSTOMER_INVALID`, `CUSTOMER_NAME_INVALID`, `CUSTOMER_PHONE_INVALID`, `CUSTOMER_CREATE_FAILED`), sem refletir payload ou PII.
- Encaminhar nome e telefone literalmente ao `application::create_customer`; telefone vazio na interface representa ausência (`None`). Não mascarar, limpar ou reimplementar a lista de DDDs na UI.
- Reutilizar `AdapterSqliteCustomerStore`, `initialize_database_at`, `AppDatabaseWriteLock`, `SystemUuidGenerator` e `SystemClock`. Recuperar o adapter com conexão fresca após falha de store. O comando retorna sucesso vazio somente após a transação de cliente + auditoria.
- Não incluir o ID nem retornar dados pessoais à UI após salvar. Não adicionar listagem, busca, edição, desativação ou consumo de cliente em venda neste ADR.
- Reutilizar React, CSS, testes e infraestrutura Tauri existentes. Sem migration, dependência, plugin, rota ou design system.
- A decisão E4 `EXC-UI-008-016-REMOTE-GATES-DEFERRED` permite desenvolvimento local antes do recibo de UI-008 e adia consulta a CI remota até depois de 29/11/2026. Não altera checks locais nem status honesto de release.

## Alternativas consideradas

- Expor SQL/adapters ao frontend ou criar um caminho fora de `create_customer`: rejeitado por quebrar as fronteiras de aplicação/domínio e duplicar o controle de auditoria.
- Usar uma capability ampla ou um comando genérico de clientes: rejeitado por conceder autoridade desnecessária.
- Aplicar máscara/normalização ou replicar validação DDD em React: rejeitado por alterar o texto e criar uma segunda regra autoritativa.
- Retornar Customer/id após criar: rejeitado porque a UI só precisa confirmar a persistência e não precisa transportar PII/identidade.

## Consequências e revisão

A interface pode solicitar um cadastro mínimo local preservando o contrato CUS-005; não há consulta/lista para venda nesta fatia. Testes de autoridade provam apenas o par local/main na topologia atual, sem inferir isolamento de janelas futuras. Não declarar E2E além do teste efetivamente executado, segurança geral, instalação ou conformidade WCAG. A liberação depende de checks, revisão, CI source/final nos SHAs exatos e receipt/readback posterior; reabrir se fluxo, dados, topologia, grants ou escopo crescerem.
