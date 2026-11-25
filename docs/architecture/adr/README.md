# ADRs

ADRs aceitos registram contexto, decisão, alternativas, consequências, riscos e gatilho de revisão. São decisões de bootstrap (E2: fontes e contexto verificados), não prova de implementação.

- [ADR-027 — registro de entrada pela interface](ADR-027-ui005-entry-form.md): comandos Tauri mínimos e capability local para UI-005.
- [ADR-028 — registro de saída pela interface](ADR-028-ui006-exit-form.md): comando Tauri create_exit e capability local mínima para UI-006.
- [ADR-029 — registro de transferência pela interface](ADR-029-ui007-transfer-form.md): comando Tauri create_transfer e capability local mínima para UI-007.
- [ADR-030 — cadastro de produto pela interface](ADR-030-ui008-product-form.md): contrato do comando create_product e capability local mínima para UI-008.
- [ADR-031 — cadastro de cliente pela interface](ADR-031-ui009-customer-form.md): payload mínimo, integração CUS-005 e capability local para UI-009.
- [ADR-032 — carrinho de venda local](ADR-032-ui010-sale-cart.md): catálogo mínimo, comandos Tauri estreitos e integração com SAL-020 para UI-010.
- [ADR-033 — recebimento local de pendências](ADR-033-ui011-receivable-receipt.md): leitura mínima e recebimento atômico pela interface local para UI-011.
- [ADR-034 — interface local de recorrências](ADR-034-ui012-recurrences.md): competência explícita e transições pelas operações existentes para UI-012.
- [ADR-035 — interface local de devoluções e reembolsos](ADR-035-ui013-returns-refunds.md): devolução, reserva/reembolso e cancelamento explícito pelas operações RET existentes para UI-013.
- [ADR-036 — dashboard financeiro local](ADR-036-ui014-dashboard.md): uma leitura local de DSH-001..009, sem duplicar cálculos ou persistir agregados, para UI-014.
