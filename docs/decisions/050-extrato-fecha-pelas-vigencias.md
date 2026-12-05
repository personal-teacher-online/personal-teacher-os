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

1. **Fechar é gerar de novo e congelar.** O fechamento recalcula o rascunho inteiro pela mesma conta do gerador:
   base pela soma por aula (vigência da data de cada aula), correção retroativa dos períodos fechados e ajuste manual
   preservado. O valor/hora gravado no extrato segue informativo (vigência do início do período).
2. **A correção retroativa parte do que foi pago**: total do extrato fechado menos as duas parcelas de ajuste, numa
   coluna gerada do banco (`paid_base_cents`), que as telas também mostram ao lado das horas. Vale para os extratos
   fechados antes desta decisão, sem mexer em linha gravada; para os anteriores à F9 dá o mesmo número de antes.
3. **Toda professora com valor/hora tem vigência inicial** (1900-01-01, como a semente da F9). É a segunda exceção à
   regra da F9 de que vigência só nasce pela tela de vigências (só-futuro); a primeira foi a semente.
   - No cadastro com valor maior que zero, ou quando o valor passa de zero a maior que zero antes de ela dar aula:
     o banco cria a vigência com o valor do cadastro. Não há passado a pagar.
   - Com aula dada sem valor, mudar o valor no cadastro é recusado: o valor pago muda pela vigência, só para a frente.
   - Backfill de quem não tinha, montado pela história paga: 1900 com o valor/hora do primeiro extrato fechado, uma
     vigência no início de cada extrato fechado em que o valor mudou, e o cadastro atual a partir do dia seguinte ao
     último fechado. Sem extrato fechado, o valor do cadastro. A verdade de cada período fechado fica igual ao que ele
     pagou, a menos de centavos. Se a história não cabe em vigência (extrato fechado a zero, ou cadastro zerado
     depois de pagar), a migration para com o nome da professora e a dona decide.
4. **Apagar professora apaga as vigências dela, uma a uma e no `audit_log`.** Só se apaga professora sem contrato,
   aula, janela nem extrato, então essas vigências nunca pagaram nada. A chave estrangeira continua sem cascade:
   nenhum outro caminho apaga vigência em vigor.
5. **A ficha e o painel da professora mostram o valor das aulas do período** (`paid_base_cents`), não horas ×
   valor/hora, que deixou de reconstruir o total quando a vigência muda no meio do período.

## Consequências

- Para professora com vigência inicial, mudar o valor/hora na ficha não muda nenhum valor pago nem a correção de
  período fechado. Aumento ou redução é pela vigência, só daqui para a frente, como a F9 já previa. A ficha ainda
  mostra o valor do cadastro como se fosse o pago: issue #237.
- No primeiro rascunho ou fechamento depois do deploy, cada extrato fechado entra na correção pela diferença real
  (verdade − pago − já compensado). Isso acerta base de rascunho velha, pagamento pelo cadastro diferente da
  vigência e pagamento ou desconto em dobro que a regra antiga já tenha lançado (este volta como ajuste de sinal
  contrário). Extrato fechado entre a F9 e o deploy com horas fracionadas pode trazer ajuste de poucos centavos: o
  fechamento antigo pagou horas arredondadas × valor, e a verdade é a soma aula a aula.
- Rascunho aberto no deploy não pede passo manual: o fechamento refaz a conta inteira.
- Professora com valor zero e sem extrato pago (a dona) continua sem vigência e recebe zero, como antes.

## Antes do deploy (somente leitura, em produção)

Por extrato fechado, o ajuste que o próximo rascunho vai trazer (`ajuste_no_proximo_rascunho_cents`) e o que a regra
antiga traria. Diferente de zero na coluna nova é dinheiro a acertar com a professora; diferença entre as duas
colunas é o que a regra antiga pagaria ou descontaria em dobro. Depois do deploy, a mesma conta vale porque o
backfill reproduz, período a período, o valor que o fechamento antigo pagou; para professora sem vigência, a coluna
`ajuste_no_proximo_rascunho_cents` desta consulta mostra a conta de antes do backfill, que depois dele fica perto de
zero.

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

Professoras sem vigência inicial, que o backfill vai cobrir (a migration para se `fechados_sem_valor` for maior que
zero, ou se houver extrato fechado pago e o cadastro estiver em zero):

```sql
select t.display_name, t.hourly_rate_cents,
       count(s.*) filter (where s.status = 'closed') as fechados,
       count(s.*) filter (where s.status = 'closed' and coalesce(s.rate_cents, 0) <= 0) as fechados_sem_valor,
       array_agg(distinct s.rate_cents) filter (where s.status = 'closed') as valores_pagos
from teachers t
left join teacher_statements s on s.teacher_id = t.id
where not exists (select 1 from teacher_rate_periods trp
                   where trp.teacher_id = t.id and trp.valid_from = date '1900-01-01')
group by t.id, t.display_name, t.hourly_rate_cents
order by t.display_name;
```
