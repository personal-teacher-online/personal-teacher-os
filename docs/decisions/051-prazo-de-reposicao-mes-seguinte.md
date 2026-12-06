# ADR-051 — Reposição de aula particular vale até o fim do mês seguinte, e a aluna pode marcar depois

**Data:** 06/12/2026 · **Status:** aceita com o merge desta PR (decisão do dono em 06/12/2026, sobre as respostas da
dona de 05/12/2026; registro em `docs/goals/respostas-dona-2026-12-05.md`, seção 6, repositório privado, que também
guarda as respostas dele em chat citadas abaixo, no commit `abbc050`). **Ainda não implementada**: até a migration que a aplica entrar, o
banco segue o ADR-018 e a validade em dias.

## Contexto

O diferencial vendido nas aulas particulares é a flexibilidade para quem viaja muito. O que o banco faz hoje:

- **A aluna que avisa remarca na hora** (ADR-018): escolhe o novo horário no mesmo ato, até 14 dias à frente.
  Desmarcar nunca deixa uma reposição pendente para marcar depois.
- **A alçada mensal é de cada contrato** (`contracts.monthly_reschedule_allowance`; 4 no contrato novo). Com a
  alçada do mês esgotada, a remarcação gasta um crédito de reposição, se houver (`spend_makeup`).
- **Crédito de reposição só nasce de falha da escola** ou de ajuste manual da dona, com validade em dias contados da
  aula perdida: 90 (`makeup_credit_expiry_days`) e 180 quando a falha é da escola
  (`school_fault_credit_expiry_days`). Os dois números são colunas de cada contrato, gravadas com a constante da
  escola (`src/lib/policy.ts`), sem campo de tela.
- **O prazo é conferido no dia em que a aluna marca** (`spend_makeup`), não no dia em que a reposição acontece.
- **Os créditos vivos passam para outro contrato** na renovação (`admin_renew_contract`) e no encerramento com
  contrato de destino (`admin_end_contract`), inclusive o crédito congelado por pausa.
- **A reposição cancelada por falha da escola** volta com a validade contada a partir dela
  (`_refund_for_credit_born_class`). A mesma função tem um ramo para a reposição desmarcada pela aluna, com piso de
  "hoje + 7 dias", que hoje não tem tela: só roda por chamada direta no banco (ADR-018, item 2).
- **Os avisos de crédito vencendo saem 30 e 15 dias antes** (`enqueue_credit_expiry_notices`).
- **O contrato não tem data de fim prevista**: só a de início e a de encerramento, preenchida quando ele acaba.

A dona pediu validade de 30 dias (90 quando a falha é da escola). O dono pesou as três saídas:

- **30 dias corridos**: quem passa uma ou duas semanas fora não consegue repor quatro aulas nesse prazo.
- **90 dias (o de hoje)**: as reposições se acumulam, e no último mês do contrato não há horário para repor nem para
  terminar o conteúdo.
- **Fim do mês seguinte** (escolhida): é a conta que a escola já faz à mão, fechando as reposições pendentes a cada
  virada de mês.

## Decisão

A origem de cada trecho vai entre parênteses quando não é o texto da seção 6: "dono, 06/12/2026" para as respostas
dele em chat (registradas no mesmo arquivo, commit `abbc050` do repositório privado), e "leitura desta PR" para o
que a sessão deduziu e o dono não decidiu em separado.

1. **A aula desmarcada dentro da regra abre uma reposição** (dono, 06/12/2026). A aluna que desmarca com o aviso
   mínimo do contrato e dentro da alçada do mês fica com uma reposição em aberto. Ela pode marcar o novo horário na
   hora ou depois. O horizonte de 14 dias para escolher o horário não muda (leitura desta PR). Isto revê o item 1 do ADR-018. Sem o
   aviso mínimo, vale o ADR-018: a aula não é reposta. Com a alçada do mês esgotada, este ADR não muda o que o banco
   faz hoje (gasta um crédito de reposição, se houver); se esse desvio continua é pergunta do plano da implementação.
2. **Prazo: a reposição acontece até o último dia do mês seguinte ao da aula original.** O mês conta pelo fuso do
   horário fixo da aluna, e não por onde ela está no dia nem pelo cadastro dela (dono, 06/12/2026; Lei 1). Para a
   aula que nasceu de um horário fixo, é a zona IANA que `class_instance_tz` devolve; a aula avulsa e o contrato com
   horários em zonas diferentes ficam para o plano. O que se confere é a data local da aula de reposição, nessa
   mesma zona, e não o dia em que a aluna marcou.
3. **Nada passa do último dia do contrato.** A reposição em aberto não vai para outro contrato, nem na renovação
   nem no encerramento com contrato de destino (na renovação a aluna muda de nível e faz a prova com as reposições
   feitas). Para isso o contrato de aula particular ganha a data de **fim previsto**, obrigatória, que a dona
   informa ao criar o contrato e ao renovar (dono, 06/12/2026).
4. **Escola cancela ou professora falta: o mesmo prazo.** O app avisa a dona de cada reposição causada pela escola
   que está perto de vencer, e ela resolve caso a caso.
5. **Alçada e teto.** A alçada continua a de cada contrato, com 4 por mês no contrato novo (dono, 06/12/2026). Ela
   é contada pelo mês da aula desmarcada; fazer a reposição que sobrou do mês anterior não entra na conta. No
   máximo 8 reposições em aberto ao mesmo tempo. Que o teto é por contrato, que barra pedido novo da aluna e nunca a
   reposição causada pela escola, e que os dois limites valem juntos é leitura desta PR.
6. **Desmarcar a reposição não dá prazo novo.** O prazo conta sempre da aula original, e desmarcar a reposição gasta
   uma remarcação da alçada do mês em que ela estava marcada (é como o banco já conta). Exceção (dono, 06/12/2026):
   quando quem cancela a reposição é a escola, o prazo novo conta do mês da reposição cancelada.
7. **Contrato pausado: o prazo não corre** (dono, 06/12/2026, mantendo nesse ponto a decisão dele de 30/07/2026).
   Na retomada o prazo ganha os dias parados, sempre limitado ao fim previsto do contrato.
8. **Venceu.** Para a aluna, a aula conta como dada. Para a professora, não entra hora paga.
9. **Exceção é cortesia da dona**, com motivo e registrada em `audit_log`: viagem longa e caso fora da regra. O app
   não ganha regra especial para eles.
10. **Avisos à aluna**, no lugar dos de 30 e 15 dias: no dia 1º, um aviso só com as reposições cujo prazo cai
    naquele mês ("você tem X reposições para fazer até o fim deste mês"); e 7 dias antes do fim de cada prazo
    ("faltam 7 dias e ainda há X reposições"). No último mês do contrato, os dois usam o fim previsto. Leitura
    desta PR: o dia 1º e o mês são os da zona do item 2, e o aviso diz a data sempre que algum prazo não é o último
    dia do mês (pausa, reposição cancelada pela escola).
11. **Prazo e avisos são fixos.** Não viram campo da tela Ajustes nem do contrato: o contrato assinado promete a
    regra, e um campo editável não pode desmenti-lo.

Fica fora: a mentoria (ADR-044) e a prova de nível, que o app não controla.

## Exemplos (viram os testes)

Datas locais, na zona do horário fixo. "Fim previsto" só aparece onde muda a conta.

| # | Caso | Prazo |
|---|------|-------|
| 1 | Aula de 3/mar ou de 28/mar | 30/abr |
| 2 | Aula de 1/fev | 31/mar |
| 3 | Aula de 31/jan/2027 | 28/fev/2027 |
| 4 | Horário fixo em `America/New_York`, aula às 21h de 31/mar (em UTC já é 1/abr) | 30/abr: o mês é março |
| 5 | Horário fixo em `Europe/Lisbon`, prazo 30/abr: a reposição às 23h30 de 30/abr entra; a de 0h30 de 1/mai não entra, embora em `America/Cuiaba` ainda seja 30/abr | 30/abr |
| 6 | Horário fixo em `America/Cuiaba`, aluna viajando em Lisboa, prazo 30/abr: a reposição às 19h30 de 30/abr em Cuiabá entra, embora em Lisboa já seja 1/mai | 30/abr |
| 7 | Aula de 15/dez, fim previsto em 20/dez | 20/dez |
| 8 | Aula de 10/mar, reposição marcada para 20/abr e desmarcada pela aluna | 30/abr, e gasta 1 da alçada de abril |
| 9 | Aula de 10/mar, reposição marcada para 28/abr e desmarcada pela aluna | 30/abr: sobram dois dias, sem piso |
| 10 | Aula de 10/mar, reposição de 29/abr cancelada pela escola | 31/mai |
| 11 | Aula de 10/mar, contrato pausado em 5/abr e retomado em 25/abr (20 dias) | 20/mai |
| 12 | Contrato renovado, ou encerrado com contrato de destino, com reposição em aberto | a reposição acaba com o contrato antigo |
| 13 | Escola cancela a aula de 18/dez, fim previsto em 20/dez | 20/dez, com alerta à dona |

## Onde cada regra vai ser travada

Previsão para a implementação (Lei 3: a regra vive no Postgres). O plano dela pode trocar o mecanismo, não a regra.

| Regra | Trava no banco | Teste que prova |
|-------|----------------|-----------------|
| Prazo no fim do mês seguinte, na zona do horário fixo | uma função única de prazo, usada por quem abre a reposição e por quem marca a aula | exemplos 1 a 4 |
| A reposição acontece até o prazo | a marcação recusa a aula cuja data local passa do prazo | exemplos 5 e 6 |
| Fim do contrato | fim previsto obrigatório no contrato particular; o prazo é a menor das duas datas; renovação e encerramento não transferem | exemplos 7, 12 e 13 |
| Escola: mesmo prazo, com alerta à dona | a mesma função de prazo; alerta na fila de avisos do banco | escola cancela e o prazo sai igual; alerta enfileirado uma vez |
| Alçada e teto de 8 | contador mensal que já existe, com a alçada do contrato; teto conferido sob a trava nomeada do contrato (Lei 2) | a que passa da alçada do contrato não abre reposição; nona em aberto recusada; a da escola entra com 8 em aberto |
| Sem prazo novo | quando a aluna desmarca a reposição, o prazo original fica, sem piso; quando a escola cancela, o prazo conta do mês da reposição cancelada | exemplos 8, 9 e 10 |
| Pausa | a retomada estende pelos dias parados, limitada ao fim previsto | exemplo 11 |
| Venceu | o saldo derivado já ignora o que venceu (Lei 2); o extrato da professora não paga a hora | reposição vencida fora do saldo e fora do extrato |
| Avisos | enfileirados no banco: o do dia 1º, uma vez por contrato e mês; o de 7 dias antes, uma vez por contrato e data de prazo | duas reposições com prazos diferentes no mês geram um aviso só no dia 1º, com as datas; o de 7 dias antes sai uma vez por prazo |
| Prazo e avisos fixos | as RPCs de contrato deixam de receber validade em dias | criar e editar contrato sem os parâmetros de validade |

## O que foi afrouxado de propósito, e o que segura no lugar

- **A aluna que desmarca com aviso volta a ficar com uma reposição pendente**, o que o ADR-018 tinha fechado para
  conter a remarcação em série. Decisão do dono em chat, em 06/12/2026. No lugar: a alçada mensal do contrato, o
  teto de 8 em aberto, o prazo que não se renova quando ela desmarca de novo e o corte no fim do contrato.

## Consequência

- **Substitui**: o item 1 do ADR-018 para a aula desmarcada dentro da regra, e o piso de "hoje + 7" do item 2; a
  validade em dias (90 e 180), as colunas que a guardam e a constante de `src/lib/policy.ts`; a passagem de crédito
  para outro contrato, na renovação e no encerramento com destino, inclusive a do crédito congelado por pausa
  (§100.d da migration `20260730000300_a6_credito_congela_na_pausa.sql`); os avisos de 30 e 15 dias; a conferência
  do prazo no dia da marcação.
- **Não muda**: a Lei 2 (ledger só com acréscimo, saldo derivado, trava nomeada do ADR-009), o aviso mínimo do
  contrato, a alçada por contrato, a cortesia, o horizonte de 14 dias, a aula cancelada sem aviso (ADR-018) e a
  mentoria.
- **A Lei 3 não muda nesta PR.** O texto dela muda na PR da migration, junto com a trava: até lá ela descreve o que
  o banco faz, que é o ADR-018.
- **A implementação é outra frente de código**, com plano aprovado pelo dono antes do primeiro arquivo: migration
  nova (Lei 7), os testes da tabela de exemplos, a skill `revisao-de-risco` e o `/code-review xhigh` antes do deploy
  (ADR-040). Ela toca as funções citadas no Contexto, o cadastro, a renovação e o encerramento de contrato (entra o
  fim previsto, saem os parâmetros de validade), `src/lib/policy.ts`, a validade sugerida de
  `src/data/admin/contrato-detalhe.ts`, a tela Ajustes, os dois avisos (o de WhatsApp pede modelo novo aprovado
  pela Meta), o texto de créditos do portal e a cláusula de prazo nos modelos de contrato.
- **A cláusula do contrato é decisão do dono** e não espera validação de fora (ADR-052). O texto que ele aprovou em
  06/12/2026 (mesma seção 6) conta o prazo do mês "em que estava marcada": precisa de um ajuste dele para dizer
  "aula original", como manda o item 6.
- **Produção não tem aluno real** (issue #224): a regra vale para todos desde o começo, sem conversão de dado. O que
  já está no ledger não é alterado (Lei 2).
- **Fica para o plano da implementação**, com resposta do dono:
  - se a remarcação com a alçada esgotada continua gastando crédito de reposição;
  - o que acontece com o prazo já aberto quando a dona muda o fim previsto de um contrato, e se a pausa empurra o
    fim previsto;
  - o fim previsto do contrato leve da aula experimental;
  - se a cortesia pode passar do fim do contrato (o texto da regra diz que nada passa);
  - se a reposição que nasce a menos de 7 dias do prazo gera aviso à aluna na hora;
  - como a reposição marcada depois guarda a zona do horário fixo (sem a cadeia de remarcação,
    `class_instance_tz` hoje cai na zona do cadastro da aluna);
  - qual zona vale quando a aula original é avulsa, sem horário fixo, e quando o contrato tem horários em zonas
    diferentes;
  - o contrato de grupo, a reposição já marcada dentro de uma pausa e a remarcação pedida pela escola que levaria
    a reposição para depois do prazo;
  - os avisos de contrato pausado no dia 1º, de prazo que muda depois do aviso e de aluna com dois contratos, e o
    modelo de WhatsApp com várias datas;
  - a confirmação dos trechos marcados "leitura desta PR".
