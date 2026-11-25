# ADR-034 — interface local de recorrências

Status: decisão técnica aceita sob a autorização humana explícita para desenvolver UI-008–UI-016. Delimita a UI-012; não comprova implementação ou liberação.

## Contexto

REC-001–REC-015 e a migration 007 implementam configuração, obrigação mensal, transições e pagamento atômico. Nenhuma jornada de recorrência está conectada ao Tauri/React.

## Decisões

- Uma seção local permite escolher competência, cadastrar regra fixa ou variável, gerar obrigação para uma regra existente, informar valor variável, marcar vencida e pagar obrigação.
- Criar uma regra sempre gera sua primeira obrigação no mesmo caso de uso/transação. Períodos seguintes reutilizam os geradores existentes; a constraint única trata concorrência/duplicidade.
- Listar a configuração e as obrigações apenas da competência selecionada. Contas são carregadas por `list_accounts`; somente ID/nome chegam à UI.
- `awaiting_value` permite informar um valor positivo; `payable`/`overdue` permitem pagar. Contexto e valor vêm do estado persistido. A conta é a única escolha do pagamento.
- `mark_obligation_overdue` só é oferecido após `due_at_ms`; REC-011 é a autoridade de relógio e transição. Calendário mantém a decisão UTC−3 fixo/fim do dia BRT registrada para REC-011.
- Comandos e grants explícitos mínimos em `main-local-deny`, parsers JSON exatos e erros estáticos. `AppDatabaseWriteLock` serializa leitores/escritores e os use cases/adapters existentes mantêm autoridade financeira.
- Escritas com resposta IPC incerta recarregam a projeção sem retry automático. Não inferir sucesso idempotente: REC-015 rejeita pagamento repetido.
- Não adicionar schema/dependências, edição/pausa de regras, geração automática, lembretes, dados de saldo, ou lógica monetária/financeira na UI.
- E4 autoriza execução local sem CI/readback até depois de 29/11/2026 e dispensa inspeção visual/WCAG; testes semânticos e de autoridade continuam.

## Alternativas rejeitadas

- Regra sem obrigação inicial não existe no contrato de geração já persistido.
- Gerar periodicamente em background ampliaria lifecycle, idempotência operacional e execução sem tela.
- Reimplementar calendário/pagamento no React duplicaria invariantes financeiros e poderia produzir saída incorreta.

## Consequências e revisão

A pessoa controla a competência e as escritas; as regras existentes continuam fonte financeira. A evidência Wry é focal e sintética; authority local/main descreve a configuração atual, não ataque real. Sem WCAG geral, invariantes globais, CI remoto, receipt/readback ou produção. Revisar se surgirem edição/desativação, execução automática, campos extras ou nova decisão de calendário.
