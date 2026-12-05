-- Extrato da professora: o fechamento paga pelas vigências e a correção
-- retroativa parte do valor que foi pago de verdade.
--
-- 1) close_teacher_statement (corpo vigente: 20260713000600) ainda pagava
--    horas × teachers.hourly_rate_cents, que é só informativo desde a F9, e
--    deixava base_cents com o valor do rascunho. Agora recalcula base_cents
--    pela soma por aula (_teacher_payable_cents) e o total sai dela.
-- 2) generate_teacher_statement (corpo vigente: 20260718001100) comparava a
--    verdade recalculada de um período fechado com base_cents. Agora compara
--    com o que o fechamento pagou: total − ajustes retroativos − ajustes
--    manuais. Vale também para os extratos fechados antes desta migration,
--    sem mexer em linha gravada. Só o laço retroativo mudou (marcado NOVO).
-- 3) Toda professora com valor/hora > 0 passa a ter vigência inicial
--    (1900-01-01, como a semente da F9): o cadastro deixa de ser o valor de
--    todas as datas quando não há vigência. O backfill congela o valor atual,
--    o mesmo que o fallback já usava, e nenhum número muda hoje.
--
-- Lei 9 (centavos), Lei 3 (conta no banco), Lei 8 (auditoria).

-- ---------------------------------------------------------------------------
-- 1) Fechamento pelas vigências
-- ---------------------------------------------------------------------------
create or replace function public.close_teacher_statement(
  p_statement uuid,
  p_actor uuid default null
) returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid;
  v_st teacher_statements%rowtype;
  v_rate int;
  v_hours numeric;
  v_base_cents int;
  v_total_cents int;
begin
  if public.app_role() <> 'admin' then
    raise exception 'close_teacher_statement é restrita à admin (D10)';
  end if;
  v_actor := coalesce(auth.uid(), p_actor);

  select * into v_st from teacher_statements where id = p_statement for update;
  if not found then
    raise exception 'statement % não existe', p_statement;
  end if;
  if v_st.status <> 'draft' then
    raise exception 'statement % não é draft (estado: %)', p_statement, v_st.status;
  end if;
  if v_st.period_end >= public.business_today() then
    raise exception 'período só fecha depois de ENCERRADO no fuso do negócio (termina %, hoje é %)',
      v_st.period_end, public.business_today();
  end if;

  -- Recongela NO FECHAMENTO (o draft pode estar velho): horas, base por aula
  -- (duração × vigência da data) e o valor/hora informativo do início do
  -- período. As duas parcelas de ajuste (retro + manual) entram como estão.
  v_hours := public._teacher_payable_hours(v_st.teacher_id, v_st.period_start, v_st.period_end);
  v_base_cents := public._teacher_payable_cents(v_st.teacher_id, v_st.period_start, v_st.period_end);
  v_rate := public._teacher_rate_on(v_st.teacher_id, v_st.period_start);
  v_total_cents := v_base_cents + v_st.adjustments_cents + v_st.manual_adjustments_cents;

  update teacher_statements
     set audited_hours = v_hours,
         rate_cents = v_rate,
         base_cents = v_base_cents,
         total_cents = v_total_cents,
         status = 'closed'
   where id = p_statement;

  perform public.log_audit(v_actor, 'close_teacher_statement', 'teacher_statements',
    p_statement::text,
    jsonb_build_object('audited_hours', v_hours, 'rate_cents', v_rate,
                       'base_cents', v_base_cents,
                       'base_cents_do_rascunho', v_st.base_cents,
                       'total_cents', v_total_cents));
end;
$$;

-- ---------------------------------------------------------------------------
-- 2) Gerador: a base paga de um fechado é o que o fechamento pagou
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.generate_teacher_statement(p_teacher uuid, p_period_start date, p_period_end date, p_actor uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_actor uuid;
  v_rate int;
  v_hours numeric;
  v_base_cents int;
  v_last_end date;
  v_existing teacher_statements%rowtype;
  v_retro record;
  v_retro_cents int := 0;
  v_retro_notes jsonb := '[]'::jsonb;
  v_id uuid;
begin
  if public.app_role() <> 'admin' then
    raise exception 'generate_teacher_statement é restrita à admin (D10)';
  end if;
  v_actor := coalesce(auth.uid(), p_actor);

  if p_period_end < p_period_start then
    raise exception 'período invertido (% > %)', p_period_start, p_period_end;
  end if;

  -- F9/M12-7: rate_cents vira INFORMATIVO (vigente no início do período);
  -- o valor pago é POR AULA, pela vigência da data de cada uma.
  if not exists (select 1 from teachers t where t.id = p_teacher) then
    raise exception 'professora % não existe', p_teacher;
  end if;
  v_rate := public._teacher_rate_on(p_teacher, p_period_start);

  -- Mesmo período: draft recalcula in place; closed é intocável.
  select * into v_existing
  from teacher_statements
  where teacher_id = p_teacher
    and period_start = p_period_start and period_end = p_period_end;
  if found and v_existing.status = 'closed' then
    raise exception 'período %–% já está FECHADO — correção retroativa entra no próximo draft (F3-D3)',
      p_period_start, p_period_end;
  end if;

  -- Contiguidade sem lacuna (caso 29): todo dia com aula pertence a exatamente
  -- um statement. Primeiro período do teacher: início livre.
  if not found then
    select max(period_end) into v_last_end
    from teacher_statements where teacher_id = p_teacher;
    if v_last_end is not null and p_period_start <> v_last_end + 1 then
      raise exception 'lacuna/sobreposição: o período deve começar em % (último fechado terminou em %)',
        v_last_end + 1, v_last_end;
    end if;
  end if;

  v_hours := public._teacher_payable_hours(p_teacher, p_period_start, p_period_end);
  -- soma POR AULA: duração real × valor vigente na DATA CIVIL (Cuiabá — P12)
  v_base_cents := public._teacher_payable_cents(p_teacher, p_period_start, p_period_end);

  -- A LINHA do draft nasce/é localizada ANTES do loop retroativo: o id ancora as
  -- linhas de netting. No recálculo in-place, as linhas do PRÓPRIO draft são
  -- descartadas e reinseridas (substituídas, nunca acumuladas); as de statements
  -- CLOSED jamais são tocadas.
  if v_existing.id is not null then
    v_id := v_existing.id;
    delete from statement_retro_adjustments where applied_in_statement_id = v_id;
  else
    insert into teacher_statements
      (teacher_id, period_start, period_end, audited_hours, rate_cents,
       base_cents, adjustments_cents, total_cents, status)
    values
      (p_teacher, p_period_start, p_period_end, v_hours, v_rate,
       v_base_cents, 0, v_base_cents, 'draft')
    returning id into v_id;
  end if;

  -- Correção retroativa: recalcula períodos FECHADOS e propõe o diff,
  -- LÍQUIDO do que statements CLOSED já compensaram
  -- (soma só sobre applied_in fechado: draft abandonado não conta como pago).
  for v_retro in
    select s.id, s.period_start, s.period_end, s.audited_hours, s.rate_cents,
           s.base_cents, s.total_cents, s.adjustments_cents, s.manual_adjustments_cents
    from teacher_statements s
    where s.teacher_id = p_teacher and s.status = 'closed'
  loop
    declare
      v_now_hours numeric;
      v_compensated_cents int;
      v_paid_base_cents int;
      v_delta_cents int;
    begin
      v_now_hours := public._teacher_payable_hours(p_teacher, v_retro.period_start, v_retro.period_end);
      select coalesce(sum(sra.delta_cents), 0) into v_compensated_cents
      from statement_retro_adjustments sra
      join teacher_statements ap on ap.id = sra.applied_in_statement_id
      where sra.divergent_statement_id = v_retro.id
        and ap.status = 'closed';
      -- NOVO: a base PAGA é o que o fechamento pagou pelas aulas do próprio
      -- período (total menos as duas parcelas de ajuste), e não base_cents,
      -- que antes desta migration podia ser a do rascunho. Para statements
      -- pré-F9 dá o mesmo número de antes (horas × rate congelado).
      v_paid_base_cents :=
        v_retro.total_cents - v_retro.adjustments_cents - v_retro.manual_adjustments_cents;
      -- F9: a verdade recomputada usa a VIGÊNCIA da data de cada aula.
      v_delta_cents :=
        public._teacher_payable_cents(p_teacher, v_retro.period_start, v_retro.period_end)
        - v_paid_base_cents
        - v_compensated_cents;
      if v_delta_cents <> 0 then
        insert into statement_retro_adjustments
          (divergent_statement_id, applied_in_statement_id, delta_cents)
        values (v_retro.id, v_id, v_delta_cents);
        v_retro_cents := v_retro_cents + v_delta_cents;
        v_retro_notes := v_retro_notes || jsonb_build_object(
          'statement_id', v_retro.id,
          'periodo', v_retro.period_start || '..' || v_retro.period_end,
          'horas_antes', v_retro.audited_hours,
          'horas_agora', v_now_hours,
          'rate_congelado_cents', v_retro.rate_cents,
          'base_paga_cents', v_paid_base_cents,
          'delta_cents', v_delta_cents,
          -- Lei 8 (painel final): o quanto JÁ estava compensado em statements
          -- fechados entra no motivo — o total pago acumulado fica auditável.
          'ja_compensado_cents', v_compensated_cents,
          'instancias_nao_pagaveis_no_periodo', (
            select coalesce(jsonb_agg(i.id), '[]'::jsonb)
            from class_instances i
            where i.teacher_id = p_teacher
              and i.state in ('cancelled', 'no_show_teacher', 'rescheduled')
              and (i.starts_at_utc at time zone public.business_tz())::date
                  between v_retro.period_start and v_retro.period_end
          )
        );
      end if;
    end;
  end loop;

  -- manual_adjustments_cents NÃO é recomputado: parcela manual auditada persiste.
  update teacher_statements
     set audited_hours = v_hours,
         rate_cents = v_rate,
         base_cents = v_base_cents,
         adjustments_cents = v_retro_cents,
         total_cents = v_base_cents + v_retro_cents + manual_adjustments_cents
   where id = v_id;

  perform public.log_audit(v_actor, 'generate_teacher_statement', 'teacher_statements',
    v_id::text,
    jsonb_build_object('teacher_id', p_teacher, 'period_start', p_period_start,
                       'period_end', p_period_end, 'audited_hours', v_hours,
                       'base_cents', v_base_cents,
                       'rate_cents', v_rate, 'ajustes_retroativos', v_retro_notes));
  return v_id;
end;
$function$;

-- ---------------------------------------------------------------------------
-- 3) Toda professora com valor/hora > 0 tem vigência inicial
-- ---------------------------------------------------------------------------
-- Sem vigência, _teacher_rate_on cai no cadastro para TODAS as datas, e editar
-- o valor na ficha reescreveria a verdade dos períodos fechados. A vigência
-- inicial (1900-01-01) nasce com o valor do cadastro: no insert e, para quem
-- nasceu com 0 ou sem valor, na primeira vez que o valor passa a ser > 0.
-- Depois disso, mudar o valor é pela vigência só-futuro (admin_add_rate_period).

-- A vigência é da professora: sem ela, não significa nada. Só apaga professora
-- sem contrato, aula nem extrato (delete_teacher; as FKs dessas tabelas não
-- têm cascade), então a vigência que some junto nunca pagou nada. Sem o
-- cascade, toda professora nova ficaria impossível de apagar.
alter table teacher_rate_periods
  drop constraint teacher_rate_periods_teacher_id_fkey,
  add constraint teacher_rate_periods_teacher_id_fkey
    foreign key (teacher_id) references teachers (id) on delete cascade;

create or replace function public.teacher_initial_rate_period()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
begin
  if exists (select 1 from teacher_rate_periods
              where teacher_id = new.id and valid_from = date '1900-01-01') then
    return null;
  end if;
  insert into teacher_rate_periods (teacher_id, valid_from, rate_cents, created_by)
  values (new.id, date '1900-01-01', new.hourly_rate_cents, auth.uid())
  returning id into v_id;
  perform public.log_audit(auth.uid(), 'add_rate_period', 'teacher_rate_periods', v_id::text,
    jsonb_build_object('teacher_id', new.id, 'valid_from', date '1900-01-01',
                       'rate_cents', new.hourly_rate_cents,
                       'origem', 'valor do cadastro (vigência inicial)'));
  return null;
end;
$$;
revoke execute on function public.teacher_initial_rate_period() from public, anon, authenticated;

create trigger teachers_initial_rate_period
  after insert or update of hourly_rate_cents on teachers
  for each row
  when (new.hourly_rate_cents > 0)
  execute function public.teacher_initial_rate_period();

-- Backfill: quem tem valor > 0 e ainda não tem vigência inicial ganha uma com
-- o valor atual (o mesmo que o fallback usa hoje: nenhum número muda).
with ins as (
  insert into teacher_rate_periods (teacher_id, valid_from, rate_cents)
  select t.id, date '1900-01-01', t.hourly_rate_cents
  from teachers t
  where t.hourly_rate_cents > 0
    and not exists (select 1 from teacher_rate_periods trp
                     where trp.teacher_id = t.id and trp.valid_from = date '1900-01-01')
  returning id, teacher_id, rate_cents
)
insert into audit_log (actor, action, entity, entity_id, diff)
select null, 'add_rate_period', 'teacher_rate_periods', ins.id::text,
       jsonb_build_object('teacher_id', ins.teacher_id, 'valid_from', date '1900-01-01',
                          'rate_cents', ins.rate_cents,
                          'origem', 'backfill: valor do cadastro (vigência inicial)')
from ins;
