# ADR-050 — Reposição de aula particular vale até o fim do mês seguinte, e a aluna pode marcar depois

**Data:** 06/12/2026 · **Status:** aceita com o merge desta PR (decisão do dono em chat, em 06/12/2026, sobre as
respostas da dona de 05/12/2026; registro em `docs/goals/respostas-dona-2026-12-05.md`, seção 6, repositório privado).
**Ainda não implementada**: até a migration que a aplica entrar, o banco segue o ADR-018 e a validade em dias.

## Contexto

O diferencial vendido nas aulas particulares é a flexibilidade para quem viaja muito. O que o banco faz hoje:

- **A aluna que avisa remarca na hora** (ADR-018): escolhe o novo horário no mesmo ato, até 14 dias à frente.
  Desmarcar nunca deixa uma reposição pendente para marcar depois.
- **Crédito de reposição só nasce de falha da escola** ou de ajuste manual da dona, com validade em dias contados da
  aula perdida: 90 (`makeup_credit_expiry_days`) e 180 quando a falha é da escola
  (`school_fault_credit_expiry_days`). Os dois números são campos editáveis de cada contrato.
- **O prazo é conferido no dia em que a aluna marca** (`spend_makeup`), não no dia em que a reposição acontece.
- **Na renovação, os créditos vivos passam para o contrato novo** (`admin_renew_contract`).
- **A reposição desmarcada com aviso volta com piso de "hoje + 7 dias"** (`_refund_for_credit_born_class`).
- **Os avisos de crédito vencendo saem 30 e 15 dias antes** (`enqueue_credit_expiry_notices`).
- **O contrato não tem data de fim prevista**: só a de início e a de encerramento, preenchida quando ele acaba.

A dona pediu validade de 30 dias (90 quando a falha é da escola). O dono pesou as três saídas:

- **30 dias corridos**: quem passa uma ou duas semanas fora não consegue repor quatro aulas nesse prazo.
- **90 dias (o de hoje)**: as reposições se acumulam, e no último mês do contrato não há horário para repor nem para
  terminar o conteúdo.
- **Fim do mês seguinte** (escolhida): é a conta que a escola já faz à mão, fechando as reposições pendentes a cada
  virada de mês.

## Decisão

1. **A aula desmarcada dentro da regra abre uma reposição.** A aluna que desmarca com o aviso mínimo do contrato e
   dentro da alçada do mês fica com uma reposição em aberto. Ela pode marcar o novo horário na hora ou depois. O
   horizonte de 14 dias para escolher o horário não muda. Isto revê o item 1 do ADR-018. Sem o aviso mínimo, ou
   com a alçada do mês esgotada, vale o ADR-018: a aula não é reposta.
2. **Prazo: a reposição acontece até o último dia do mês seguinte ao da aula original.** O mês é o da data local da
   aula original, na zona IANA da aula (a que `class_instance_tz` devolve; Lei 1). O que se confere é a data local
   da aula de reposição, na mesma zona, e não o dia em que a aluna marcou.
3. **Nada passa do último dia do contrato**, mesmo com renovação: a reposição em aberto não vai para o contrato novo
   (na renovação a aluna muda de nível e faz a prova com as reposições feitas). Para isso o contrato de aula
   particular ganha a data de **fim previsto**, obrigatória, que a dona informa ao criar o contrato e ao renovar.
4. **Escola cancela ou professora falta: o mesmo prazo.** O app avisa a dona de cada reposição causada pela escola
   que está perto de vencer, e ela resolve caso a caso.
5. **Alçada e teto.** São 4 remarcações por mês, contadas pelo mês da aula desmarcada; fazer a reposição que sobrou
   do mês anterior não entra na conta. No máximo 8 reposições em aberto por contrato ao mesmo tempo: o teto barra
   pedido novo da aluna, nunca a reposição causada pela escola.
6. **Desmarcar a reposição não dá prazo novo.** O prazo conta sempre da aula original, e desmarcar a reposição gasta
   uma remarcação da alçada do mês em que ela estava marcada (é como o banco já conta). Exceção, decidida pelo dono
   em 06/12/2026: quando quem cancela a reposição é a escola, o prazo novo conta do mês da reposição cancelada.
7. **Contrato pausado: o prazo não corre** (decisão do dono de 30/07/2026, mantida). Na retomada o prazo ganha os
   dias parados, sempre limitado ao fim previsto do contrato.
8. **Venceu.** Para a aluna, a aula conta como dada. Para a professora, não entra hora paga.
9. **Exceção é cortesia da dona**, com motivo e registrada em `audit_log`: viagem longa e caso fora da regra. O app
   não ganha regra especial para eles.
10. **Avisos à aluna**, no lugar dos de 30 e 15 dias: no dia 1º ("você tem X reposições para fazer até o fim deste
    mês") e 7 dias antes do fim do prazo ("faltam 7 dias e ainda há X reposições"). No último mês do contrato, os
    dois usam o fim previsto.
11. **Prazo e avisos são fixos.** Saem da tela de contrato e não entram na tela Ajustes: o contrato assinado promete
    a regra, e um campo editável não pode desmenti-lo.

Fica fora: a mentoria (ADR-044) e a prova de nível, que o app não controla.

## Exemplos (viram os testes)

Datas locais, na zona da aula. "Fim previsto" só aparece onde muda a conta.

| # | Caso | Prazo |
|---|------|-------|
| 1 | Aula de 3/mar ou de 28/mar | 30/abr |
| 2 | Aula de 1/fev | 31/mar |
| 3 | Aula de 31/jan/2027 | 28/fev/2027 |
| 4 | Aula às 21h de 31/mar na Flórida (em UTC já é 1/abr) | 30/abr: o mês é março |
| 5 | Prazo 30/abr, aluna em Lisboa: reposição às 23h30 de 30/abr entra; a de 0h30 de 1/mai não entra, embora em Cuiabá ainda seja 30/abr | 30/abr |
| 6 | Aula de 15/dez, fim previsto em 20/dez | 20/dez |
| 7 | Aula de 10/mar, reposição marcada para 20/abr e desmarcada pela aluna | 30/abr, e gasta 1 das 4 de abril |
| 8 | Aula de 10/mar, reposição de 29/abr cancelada pela escola | 31/mai |
| 9 | Aula de 10/mar, contrato pausado de 5/abr a 25/abr (20 dias) | 20/mai |
| 10 | Contrato renovado com reposição em aberto | a reposição acaba com o contrato antigo |

## Onde cada regra vai ser travada

Previsão para a implementação (Lei 3: a regra vive no Postgres). O plano dela pode trocar o mecanismo, não a regra.

| Regra | Trava no banco | Teste que prova |
|-------|----------------|-----------------|
| Prazo no fim do mês seguinte, na zona da aula | uma função única de prazo, usada por quem abre a reposição e por quem marca a aula | exemplos 1 a 4 |
| A reposição acontece até o prazo | a marcação recusa a aula cuja data local passa do prazo | exemplo 5 |
| Fim do contrato | fim previsto obrigatório no contrato particular; o prazo é a menor das duas datas; a renovação não transfere | exemplos 6 e 10 |
| Escola: mesmo prazo, com alerta à dona | a mesma função de prazo; alerta na fila de avisos do banco | escola cancela e o prazo sai igual; alerta enfileirado uma vez |
| Alçada de 4 e teto de 8 | contador mensal que já existe; teto conferido sob a trava nomeada do contrato (Lei 2) | quinta do mês recusada; nona em aberto recusada; a da escola entra com 8 em aberto |
| Sem prazo novo | o estorno mantém o prazo original (sai o piso de "hoje + 7") | exemplos 7 e 8 |
| Pausa | a retomada estende pelos dias parados, limitada ao fim previsto | exemplo 9 |
| Venceu | o saldo derivado já ignora o que venceu (Lei 2); o extrato da professora não paga a hora | reposição vencida fora do saldo e fora do extrato |
| Avisos | enfileirados no banco, uma vez por contrato e por mês | dia 1º e 7 dias antes, um de cada; o último mês usa o fim previsto |
| Prazo e avisos fixos | as RPCs de contrato deixam de receber validade em dias | criar e editar contrato sem os campos de validade |

## O que foi afrouxado de propósito, e o que segura no lugar

- **A aluna que desmarca com aviso volta a ficar com uma reposição pendente**, o que o ADR-018 tinha fechado para
  conter a remarcação em série. Decisão do dono em chat, em 06/12/2026. No lugar: a alçada de 4 por mês, o teto de 8
  em aberto, o prazo que não se renova quando ela desmarca de novo e o corte no fim do contrato.

## Consequência

- **Substitui**: o item 1 do ADR-018 para a aula desmarcada dentro da regra, e o piso de "hoje + 7" do item 2; a
  validade em dias (90 e 180) e os campos que a guardam; a passagem de crédito na renovação; os avisos de 30 e 15
  dias; a conferência do prazo no dia da marcação.
- **Não muda**: a Lei 2 (ledger só com acréscimo, saldo derivado, trava nomeada do ADR-009), o aviso mínimo do
  contrato, a cortesia, o horizonte de 14 dias, a aula cancelada sem aviso ou fora da alçada (ADR-018) e a mentoria.
- **A Lei 3 muda de texto nesta PR**, com a marca de que o banco ainda segue o ADR-018 até a migration.
- **A implementação é outra frente de código**, com plano aprovado pelo dono antes do primeiro arquivo: migration
  nova (Lei 7), os testes da tabela de exemplos, a skill `revisao-de-risco` e o `/code-review xhigh` antes do deploy
  (ADR-040). Ela toca as funções citadas no Contexto, o cadastro e a renovação de contrato (entra o fim previsto,
  saem os campos de validade), a tela Ajustes, os dois avisos (o de WhatsApp pede modelo novo aprovado pela Meta), o
  texto de créditos do portal e a cláusula de prazo nos modelos de contrato.
- **Produção não tem aluno real** (issue #224): a regra vale para todos desde o começo, sem conversão de dado. O que
  já está no ledger não é alterado (Lei 2).
- **Fica para o plano da implementação**, com resposta do dono: o que acontece com o prazo já aberto quando a dona
  muda o fim previsto de um contrato; o fim previsto do contrato leve da aula experimental; e se a cortesia pode
  passar do fim do contrato (o texto da regra diz que nada passa).
