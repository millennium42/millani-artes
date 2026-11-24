# ADR-029 — transferência pela interface UI-007

Status: aceita sob a autorização humana explícita de concluir UI-001–UI-016, em 23/11/2026. Esta decisão autoriza a fronteira técnica mínima; não comprova implementação nem liberação.

## Contexto

FIN-021 já fornece `create_transfer`, valida a transferência e persiste movimento e auditoria na mesma transação. A aplicação Tauri da main `b49c29fe02faf7278a86d88421e83ef65d34e23b` ainda não registra esse caso de uso no handler, no manifesto de comandos ou na capability local. ADR-028 autoriza somente o comando `create_exit`; UI-007 precisa de uma autorização específica para a nova superfície IPC.

## Decisões

- Expor somente o comando custom `create_transfer`, reutilizando `list_accounts` para mostrar pares de ID e nome. Registrar o novo comando no `generate_handler!` e no manifesto de comandos do build.
- Gerar somente a permissão `allow-create-transfer` e adicioná-la à capability existente `main-local-deny`, que permanece `local: true`, sem seletor de janela e com `webviews: ["main"]`. Não adicionar permissões core, plugins, shell, rede, filesystem, janelas ou comandos adicionais. Os seletores Tauri de janela e webview são OR; esta configuração não promete isolamento de uma futura topologia com múltiplas janelas/webviews. Reavaliar se ela mudar.
- Receber a chamada usando `tauri::ipc::Request`; aceitar somente corpo JSON com exatamente `sourceAccountId`, `destinationAccountId`, `amountCents` e `context`. IDs são arrays de exatamente 16 bytes; centavos são string decimal canônica; contexto é somente o enum existente `home`/`factory`. Rejeitar chaves adicionais, tipo/formato inesperado e corpo não JSON com código estático, sem refletir ou registrar valores.
- Converter a representação e chamar exclusivamente o caso de uso `create_transfer` de FIN-021 através de `TransferCreationStore` e `AdapterSqliteMovementStore`. A UI e o parser IPC não duplicam validade positiva, contas distintas, saldo, classificação, projeção ou regras contábeis; FIN-021 permanece autoridade. O resultado IPC não expõe o movimento criado.
- Usar o lock de escrita já compartilhado, o inicializador SQLite existente e a transação existente. Devolver sucesso somente depois que FIN-021 confirmar o commit. Não dividir a operação entre chamadas de persistência da UI, adicionar retry automático, emitir eventos externos ou criar efeito parcial.
- Mapear rejeição de FIN-021 para mensagem estática `TRANSFER_INVALID`; falhas de lock, store, IDs e relógio para `TRANSFER_CREATE_FAILED`. Não expor SQL, paths, IDs, montantes, payloads nem erros internos à UI ou logs. Não habilitar telemetria.
- A tela usa React, CSS, Tauri e parser de centavos já presentes. A quantia trafega como centavos inteiros em string; não usar `Number`, ponto flutuante ou arredondamento. Nenhuma dependência, capability extra, migration ou design system novo.
- Testar a autoridade do comando e a negação de origens não locais/comandos não selecionados, parsing estrito/erro opaco, persistência transacional sintética e interação acessível. Reutilizar as provas de domínio/SQLite de FIN-021; não as declarar novamente como execução de UI nem como E2E.

## Alternativas consideradas

- Expor adapter ou SQL ao frontend: rejeitado porque atravessaria a fronteira do caso de uso e permitiria persistência fora da unidade transacional.
- Reutilizar uma permissão ampla ou registrar todos os comandos: rejeitado por least privilege.
- Usar argumentos Tauri tipados antes de validar o corpo: rejeitado porque falhas de desserialização anteriores ao handler podem revelar valores recebidos.
- Validar positividade/contas distintas ou calcular saldos na interface: rejeitado por duplicar a regra autoritativa FIN-021 e divergir da fonte financeira.
- Acrescentar descrição, categoria, data, seletor de conta diferente ou idempotência: fora do contrato existente FIN-021 e sem decisão de produto correspondente.

## Consequências e revisão

A interface pode solicitar uma transferência e só anunciar sucesso depois do retorno do caso de uso após commit. Esta autorização não demonstra E2E nativo UI→IPC→SQLite, WCAG geral, isolamento de futuras janelas, instalador ou segurança total. Reabrir o ADR caso sejam necessários outros dados/comandos/permissões, novas origens/janelas, migration, dependência, plugin, telemetria ou mudança de contrato financeiro. A liberação de UI-007 continua sujeita a RED, execução local, review adversarial, CI remoto no SHA final, recibo `release_evidence` publicado/readback em `refs/notes/evidence` e mappings preservados.
