# Decisão E4 — avanço da Meta UI sem gates remotos até domingo

- **ID / data / responsável:** EXC-UI-008-016-REMOTE-GATES-DEFERRED / 2026-11-25 / decisão da usuária, registrada pelo P-INT.
- **Aprovação humana explícita:** após o pedido de ignorar CI remoto até domingo, a usuária instruiu: “pode avançar sem esses gates nova regra”.
- **Regra autorizada:** avançar sequencialmente de uma UI para a próxima depois de concluir localmente a implementação, checks aplicáveis, revisão e documentação da UI anterior, mesmo que CI remoto source/final ou recibo/readback de release dessa UI ou de suas dependências ainda estejam pendentes.
- **CI remoto:** não consultar, iniciar, repetir nem fazer polling de CI remoto até domingo, 2026-11-29. Retomar a reconciliação remota depois dessa data.
- **Limites preservados:** esta decisão altera apenas a ordem de sequenciamento. Não autoriza declarar `released`, `done`, `passes:true` ou CI aprovado sem a evidência correspondente; cada item permanece no estado que seus comprovantes sustentam. Não dispensa implementação, testes locais aplicáveis, segurança, revisão, matrizes, handoff, rastreabilidade ou invariantes do produto. A dispensa de inspeção visual é somente a exceção separada `EXC-UI-008-016-VISUAL`; não declarar conformidade WCAG.
- **Risco aceito:** itens posteriores podem ser construídos sobre um candidato anterior ainda sem release remoto; se os gates remotos posteriores falharem, reconciliar e corrigir os itens dependentes antes da liberação.
- **Escopo / revisão / expiração:** somente a Meta UI-008–UI-016. Trabalhar um item por vez; revisar os gates remotos depois de 2026-11-29 e antes de qualquer declaração de release. Expira após a reconciliação remota da Meta ou quando UI-016 for encerrada, o que ocorrer primeiro.
