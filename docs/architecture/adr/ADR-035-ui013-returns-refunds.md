# ADR-035 — interface local de devoluções e reembolsos

Status: decisão técnica aceita sob autorização humana explícita para UI-008–UI-016; delimita UI-013, não comprova implementação ou liberação.

## Contexto

RET-005–RET-013 e migrations 014–017 já implementam quantidade, cálculo, dívida, reserva, reembolso e cancelamento transacionais. Falta integrar essas operações à interface local.

## Decisões

- Uma seção local lista vendas finalizadas não canceladas com quantidade retornável ou reserva reembolsável, mostrando somente ID, total, descrição snapshot, quantidades/valores restantes e dados mínimos da conta.
- `record_sale_return` registra quantidade escolhida; RET-006 calcula o valor e reduz dívida antes de reservar excedente. A devolução não cria saída.
- `record_sale_refund` recebe valor parcial, conta e contexto explícitos; RET-007/010 são autoridade para limite, saída, link e auditoria.
- Cancelamento usa `preview_sale_cancellation` e `cancel_paid_sale` existentes. A pessoa confirma todas as devoluções, seleciona uma conta para todas as saídas e fornece contexto por rota. O backend revalida preview e elegibilidade dentro da unidade atômica.
- Expor comandos e permissões individuais mínimos em `main-local-deny`; parsers JSON exatos, erros estáticos e `AppDatabaseWriteLock` compartilhado.
- Após erro IPC ou resposta incerta, recarregar a projeção, sem repetir mutação. Não incluir PII, saldo, SQL ou detalhes internos.
- Não adicionar migration, dependência, CRUD de venda, cancelamento parcial, reembolso automático ou nova regra financeira.
- E4 autoriza continuar sem CI/readback remoto até depois de 29/11/2026 e dispensa inspeção visual/WCAG.

## Alternativas rejeitadas

- Recalcular valor/disponibilidade no React duplicaria RET e abriria janela para valores obsoletos.
- Reembolsar automaticamente ao registrar devolução violaria a decisão humana e poderia criar saída não confirmada.
- Cancelamento parcial alteraria RET-012, que já especifica operação integral e única.
- Reimplementar cancelamento/rollback na UI ignoraria RET-012/013 e enfraqueceria a atomicidade.

## Consequências e revisão

O usuário escolhe cada efeito financeiro e o backend continua fonte de verdade. Wry oculto será prova sintética/focal; sem visual/WCAG, segurança geral, SMK-008, produção ou CI/readback remoto até o gate E4 ser retomado. Rever se surgirem edição de histórico, cancelamento parcial ou nova regra de reembolso.
