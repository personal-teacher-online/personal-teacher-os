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
3. **Professora cadastrada com valor/hora maior que zero nasce com vigência inicial** (1900-01-01, como a semente da
   F9), criada pelo banco no cadastro, quando ela ainda não tem aula; e o backfill dá a mesma vigência a quem tem
   valor maior que zero e não tinha. É a segunda exceção à regra da F9 de que vigência só nasce pela tela de
   vigências (só-futuro); a primeira foi a semente. O backfill congela o valor que o banco já usava, e nenhum número
   muda no dia do deploy; se o cadastro atual diverge do valor/hora de algum extrato fechado da professora, a
   migration para e a dona decide qual valor vale. Quem é cadastrada com zero e recebe valor depois continua como
   antes (vale o cadastro) até a admin criar uma vigência: criar a vigência de 1900 nesse momento pagaria o passado
   sem volta.
4. **Apagar professora apaga as vigências dela, uma a uma e no `audit_log`.** Só se apaga professora sem contrato,
   aula, janela nem extrato, então essas vigências nunca pagaram nada. A chave estrangeira continua sem cascade:
   nenhum outro caminho apaga vigência em vigor.
5. **A ficha e o painel da professora mostram o valor das aulas do período** (total menos ajustes), não horas ×
   valor/hora, que deixou de reconstruir o total quando a vigência muda no meio do período.

## Consequências

- Mudar o valor/hora na ficha não muda mais nenhum valor pago nem a correção de período fechado. Aumento ou redução
  é pela vigência, só daqui para a frente, como a F9 já previa.
- No primeiro rascunho depois do deploy, cada extrato fechado entra na correção pela diferença real
  (verdade − pago − já compensado). Isso acerta três casos de uma vez: base de rascunho velha, pagamento pelo
  cadastro diferente da vigência e pagamento ou desconto em dobro que a regra antiga já tenha lançado (este volta
  como ajuste de sinal contrário). Extrato fechado entre a F9 e o deploy com horas fracionadas pode trazer ajuste de
  poucos centavos: o fechamento antigo pagou horas arredondadas × valor, e a verdade é a soma aula a aula.
- Rascunho aberto no deploy tem a correção retroativa calculada pela regra antiga, e o fechamento não refaz essa
  parcela: gerar de novo todo rascunho aberto logo depois do deploy.
- Professora com valor zero (a dona) continua sem vigência e recebe zero, como antes.

## Antes do deploy (somente leitura, em produção)

Por extrato fechado, o ajuste que o próximo rascunho vai trazer (`ajuste_no_proximo_rascunho_cents`) e o que a regra
antiga traria. Diferente de zero na coluna nova é dinheiro a acertar com a professora; diferença entre as duas
colunas é o que a regra antiga pagaria ou descontaria em dobro. Depois do deploy, a mesma conta vale porque o
backfill congela o valor que o banco já usa hoje.

```sql
begin transaction read only;
select t.display_name as professora,
       s.period_start, s.period_end,
       s.total_cents,
       s.total_cents - s.adjustments_cents - s.manual_adjustments_cents as base_paga_cents,
       v.verdade_cents,
       coalesce(c.ja_compensado_cents, 0) as ja_compensado_cents,
       v.verdade_cents - (s.total_cents - s.adjustments_cents - s.manual_adjustments_cents)
         - coalesce(c.ja_compensado_cents, 0) as ajuste_no_proximo_rascunho_cents,
       v.verdade_cents - coalesce(s.base_cents, round(s.audited_hours * s.rate_cents)::int)
         - coalesce(c.ja_compensado_cents, 0) as ajuste_pela_regra_antiga_cents
from teacher_statements s
join teachers t on t.id = s.teacher_id
cross join lateral (
  select public._teacher_payable_cents(s.teacher_id, s.period_start, s.period_end) as verdade_cents
) v
left join lateral (
  select sum(sra.delta_cents)::int as ja_compensado_cents
  from statement_retro_adjustments sra
  join teacher_statements ap on ap.id = sra.applied_in_statement_id
  where sra.divergent_statement_id = s.id and ap.status = 'closed'
) c on true
where s.status = 'closed'
order by t.display_name, s.period_start;
rollback;
```

Rascunhos abertos, para gerar de novo depois do deploy:

```sql
select t.display_name, s.period_start, s.period_end, s.adjustments_cents
from teacher_statements s join teachers t on t.id = s.teacher_id
where s.status = 'draft' order by t.display_name, s.period_start;
```
