# ADR-036 — dashboard financeiro local

Status: proposta aceita para UI-014 sob a autorização humana UI-008–UI-016; documenta decisão de implementação, não prova execução ou release.

## Contexto

DSH-001..009 já oferecem projeções financeiras no backend; DSH-010 provou ausência de escrita em um cenário SQLite focal com query_only. O shell React/Tauri ainda não expõe o dashboard.

## Decisões

- A tela mostra as nove projeções existentes e saldos por conta, sem introduzir métricas, regras temporais, persistência agregada ou detalhes de movimentos.
- Uma invocação `read_dashboard_snapshot` combina os resultados dos use cases/adapters existentes e retorna somente valores em centavos e nome/saldo de conta.
- As conexões leitoras usam `PRAGMA query_only=ON`. Erros e respostas inválidas resultam em código estático; a UI pode atualizar manualmente e não reenvia operação financeira.
- `main-local-deny`/webview `main` recebe uma permissão individual. Sem plugins, filesystem, shell, rede, SQL exposto à UI ou origem remota.
- React formata centavos; DSH-003/004/005 conservam suas janelas UTC−3 fixas de Brasília, e DSH-009 segue acumulado histórico.
- Não adicionar dependência, migration, cache, gráfico, histórico detalhado, navegação global ou escrita.
- E4 dispensa visual/WCAG e adia CI/readback remoto até depois de 29/11/2026.

## Alternativas rejeitadas

- Recalcular agregações no React duplicaria as regras DSH e divergiria de DSH-010.
- Expor nove comandos separados ampliaria API/capabilities e repetiria carga de interface.
- Persistir ou cachear agregado criaria outra fonte de verdade.

## Consequências e revisão

Uma chamada simples carrega o resumo e separa o código de apresentação dos cálculos existentes. A resposta não promete snapshot atômico contra escritores externos ao processo; reavaliar se a aplicação ganhar múltiplos processos concorrentes. DSH-010 não substitui testes da nova UI/IPC.
