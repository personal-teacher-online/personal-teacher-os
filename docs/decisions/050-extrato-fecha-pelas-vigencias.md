# ADR-050 — O extrato da professora fecha pelas vigências, e toda professora paga por hora tem vigência

**Data:** 05/12/2026 · **Status:** aceita (plano aprovado pelo dono em 05/12/2026). Migration
`20261205000100_extrato_fecha_pelas_vigencias.sql`.

## Contexto

A F9 (migration `20260718001100`) passou a valorar cada aula pela vigência da data dela e deixou o valor/hora do
cadastro da professora só informativo. O gerador do extrato mudou; o fechamento, não. Ele continuava pagando horas ×
valor do cadastro e deixava gravada a base do rascunho. A correção retroativa do período seguinte comparava a verdade
com essa base do rascunho, e não com o que o fechamento pagou. Quando o rascunho nasce no meio do mês e é fechado
depois sem ser gerado de novo (o uso normal da ficha), a mesma aula podia entrar no fechamento e de novo como ajuste.

Professora cadastrada depois da F9 não tinha vigência: o valor do cadastro valia para todas as datas, e editá-lo
mudava a verdade dos períodos já fechados.

## Decisão

1. **O fechamento recalcula a base pela soma por aula** (vigência da data de cada aula) e o total é base + ajuste
   retroativo + ajuste manual. O valor/hora gravado no extrato segue informativo (vigência do início do período).
2. **A correção retroativa parte do que foi pago**: total do extrato fechado menos as duas parcelas de ajuste. Vale
   para os extratos fechados antes desta decisão, sem mexer em linha gravada; para os anteriores à F9 dá o mesmo
   número de antes.
3. **Toda professora com valor/hora maior que zero tem vigência inicial** (1900-01-01, como a semente da F9), criada
   pelo banco no cadastro ou na primeira vez que o valor passa a ser maior que zero, e por backfill para quem não
   tinha. É a segunda exceção à regra da F9 de que vigência só nasce pela tela de vigências (só-futuro); a primeira
   foi a semente. Ela congela o valor que o banco já usava, e nenhum número muda no dia do deploy.
4. **A vigência sai junto com a professora apagada.** Só se apaga professora sem contrato, aula nem extrato, então essa
   vigência nunca pagou nada. Sem isso, toda professora nova ficaria impossível de apagar.

## Consequências

- Mudar o valor/hora na ficha não muda mais nenhum valor pago nem a correção de período fechado. Aumento ou redução
  é pela vigência, só daqui para a frente, como a F9 já previa.
- No primeiro rascunho depois do deploy, extratos fechados com base de rascunho velha ou pagos pelo cadastro diferente
  da vigência geram ajuste pela diferença real (verdade − pago). A consulta para ver esse ajuste antes do deploy está
  na PR.
- Professora com valor zero (a dona) continua sem vigência e recebe zero, como antes.
