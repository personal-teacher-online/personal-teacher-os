-- Extrato da professora: o fechamento paga pelas vigências e a correção
-- retroativa parte do valor que foi pago de verdade.
--
-- 1) teacher_statements.paid_base_cents (coluna gerada): o que o extrato paga
--    pelas aulas do próprio período, total menos as duas parcelas de ajuste.
--    Uma definição só, para a correção retroativa e para as telas.
-- 2) generate_teacher_statement (corpo vigente: 20260718001100) comparava a
--    verdade recalculada de um período fechado com base_cents, que podia ser a
--    do rascunho. Agora compara com paid_base_cents. Vale também para os
--    extratos fechados antes desta migration, sem mexer em linha gravada. Só o
--    laço retroativo mudou (marcado NOVO).
-- 3) close_teacher_statement (corpo vigente: 20260713000600) pagava horas ×
--    teachers.hourly_rate_cents, só informativo desde a F9, e deixava a base
--    do rascunho. Agora recalcula o rascunho inteiro pelo gerador (base pelas
--    vigências e correção retroativa) e só então fecha.
-- 4) Vigência inicial (1900-01-01, como a semente da F9) para toda professora
--    com valor/hora: no cadastro, quando o valor passa de 0 a > 0 sem aula dada,
--    e por backfill montado pela história paga. Com aula dada sem valor, a
--    mudança no cadastro é recusada: o valor pago muda pela vigência.
-- 5) delete_teacher apaga, com auditoria, as vigências de quem não tem
--    história; a FK continua sem cascade.
--
-- Lei 9 (centavos), Lei 3 (conta no banco), Lei 8 (auditoria). ADR-050.

-- ---------------------------------------------------------------------------
-- 1) Valor das aulas do período, numa definição só
-- ---------------------------------------------------------------------------
alter table teacher_statements
  add column paid_base_cents int
  generated always as (total_cents - coalesce(adjustments_cents, 0) - manual_adjustments_cents) stored;
comment on column teacher_statements.paid_base_cents is
  'ADR-050: o que o extrato paga pelas aulas do próprio período (total menos '
  'ajuste retroativo e ajuste manual). É a base paga que a correção retroativa '
  'usa para os períodos fechados, e o que as telas mostram ao lado das horas.';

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
           s.base_cents, s.paid_base_cents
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
      -- período (paid_base_cents: total menos as duas parcelas de ajuste), e
      -- não base_cents, que antes desta migration podia ser a do rascunho.
      -- Para statements pré-F9 dá o mesmo número de antes.
      v_paid_base_cents := v_retro.paid_base_cents;
      if v_paid_base_cents is null then
        raise exception 'extrato fechado % (%–%) sem total gravado: a correção retroativa não tem de onde partir',
          v_retro.id, v_retro.period_start, v_retro.period_end;
      end if;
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
-- 3) Fechamento: recalcula o rascunho pelo gerador e fecha
-- ---------------------------------------------------------------------------
-- O rascunho pode estar velho (aula dada depois dele, aula que deixou de ser
-- pagável, período fechado corrigido depois). Fechar é gerar de novo e só então
-- congelar: base pelas vigências, correção retroativa líquida e ajuste manual
-- preservado, tudo pela mesma conta do gerador, que registra o seu audit_log.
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
  v_draft_base_cents int;
  v_draft_adjustments_cents int;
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
  v_draft_base_cents := v_st.base_cents;
  v_draft_adjustments_cents := v_st.adjustments_cents;

  perform public.generate_teacher_statement(
    v_st.teacher_id, v_st.period_start, v_st.period_end, v_actor);

  select * into v_st from teacher_statements where id = p_statement;
  update teacher_statements set status = 'closed' where id = p_statement;

  perform public.log_audit(v_actor, 'close_teacher_statement', 'teacher_statements',
    p_statement::text,
    jsonb_build_object('audited_hours', v_st.audited_hours, 'rate_cents', v_st.rate_cents,
                       'base_cents', v_st.base_cents,
                       'adjustments_cents', v_st.adjustments_cents,
                       'manual_adjustments_cents', v_st.manual_adjustments_cents,
                       'total_cents', v_st.total_cents,
                       'base_cents_do_rascunho', v_draft_base_cents,
                       'adjustments_cents_do_rascunho', v_draft_adjustments_cents));
end;
$$;

-- ---------------------------------------------------------------------------
-- 4) Vigência inicial de toda professora com valor/hora
-- ---------------------------------------------------------------------------
-- Sem vigência, _teacher_rate_on cai no cadastro para TODAS as datas, e editar
-- o valor na ficha reescreveria a verdade dos períodos fechados. A vigência
-- inicial (1900-01-01) só nasce com o valor do cadastro enquanto a professora
-- não tem aula no passado, então não paga nada que já passou. Com aula dada
-- sem valor, mudar o valor no cadastro é recusado: daí em diante o valor pago
-- muda pela vigência só-futuro (admin_add_rate_period).

create or replace function public._teacher_add_initial_rate_period(
  p_teacher uuid,
  p_rate_cents int,
  p_origem text
) returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
begin
  insert into teacher_rate_periods (teacher_id, valid_from, rate_cents, created_by)
  values (p_teacher, date '1900-01-01', p_rate_cents, auth.uid())
  on conflict (teacher_id, valid_from) do nothing
  returning id into v_id;
  if v_id is not null then
    perform public.log_audit(auth.uid(), 'add_rate_period', 'teacher_rate_periods', v_id::text,
      jsonb_build_object('teacher_id', p_teacher, 'valid_from', date '1900-01-01',
                         'rate_cents', p_rate_cents, 'origem', p_origem));
  end if;
end;
$$;
revoke execute on function public._teacher_add_initial_rate_period(uuid, int, text)
  from public, anon, authenticated, service_role;

create or replace function public.teacher_initial_rate_period()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public._teacher_add_initial_rate_period(
    new.id, new.hourly_rate_cents, 'valor do cadastro (vigência inicial)');
  return null;
end;
$$;
revoke execute on function public.teacher_initial_rate_period() from public, anon, authenticated;

drop trigger if exists teachers_initial_rate_period on teachers;
create trigger teachers_initial_rate_period
  after insert on teachers
  for each row
  when (new.hourly_rate_cents > 0)
  execute function public.teacher_initial_rate_period();

-- Valor que passa a existir depois do cadastro (cadastrada com 0).
create or replace function public.teacher_rate_set_later()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if exists (select 1 from teacher_rate_periods
              where teacher_id = new.id and valid_from = date '1900-01-01') then
    return new; -- já tem vigência inicial: o cadastro é só informativo
  end if;
  if exists (select 1 from class_instances
              where teacher_id = new.id and starts_at_utc < now())
     or exists (select 1 from teacher_statements where teacher_id = new.id) then
    raise exception 'Esta professora já deu aula sem valor/hora no cadastro. O valor pago muda pela vigência, só daqui para a frente: crie uma vigência na ficha.';
  end if;
  perform public._teacher_add_initial_rate_period(
    new.id, new.hourly_rate_cents, 'valor do cadastro (vigência inicial, sem aula dada)');
  return new;
end;
$$;
revoke execute on function public.teacher_rate_set_later() from public, anon, authenticated;

drop trigger if exists teachers_rate_set_later on teachers;
create trigger teachers_rate_set_later
  before update of hourly_rate_cents on teachers
  for each row
  when (new.hourly_rate_cents > 0
        and new.hourly_rate_cents is distinct from old.hourly_rate_cents)
  execute function public.teacher_rate_set_later();

-- Backfill pela história paga. Para cada professora sem vigência inicial que
-- tem valor no cadastro ou extrato fechado pago, a vigência reproduz o que o
-- banco usou até hoje antes da primeira vigência que ela já tenha:
--   • sem extrato fechado: 1900 com o valor do cadastro (o fallback de hoje);
--   • com extratos fechados: 1900 com o valor/hora do primeiro, uma vigência
--     no início de cada extrato em que o valor mudou (o fechamento antigo pagou
--     o período inteiro por esse valor) e o cadastro atual a partir do dia
--     seguinte ao último fechado, se diferente.
-- Assim a verdade de cada período fechado é o que ele pagou (a menos de
-- centavos de arredondamento por aula) e o retroativo não inventa diferença.
-- Para, com a professora no erro, quando a história não cabe em vigência
-- (extrato fechado a 0, ou cadastro zerado depois de pagar): a dona decide.
create or replace function public._backfill_initial_rate_periods(p_teacher uuid default null)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_t record;
  v_s record;
  v_limit date;
  v_prev int;
  v_last_end date;
  v_n int := 0;
  v_id uuid;
begin
  for v_t in
    select t.id, t.hourly_rate_cents
    from teachers t
    where (p_teacher is null or t.id = p_teacher)
      and not exists (select 1 from teacher_rate_periods trp
                       where trp.teacher_id = t.id and trp.valid_from = date '1900-01-01')
      and (t.hourly_rate_cents > 0
           or exists (select 1 from teacher_statements s
                       where s.teacher_id = t.id and s.status = 'closed' and s.rate_cents > 0))
    order by t.id
  loop
    select coalesce(min(valid_from), date 'infinity') into v_limit
    from teacher_rate_periods where teacher_id = v_t.id;

    if exists (select 1 from teacher_statements s
                where s.teacher_id = v_t.id and s.status = 'closed'
                  and s.period_start < v_limit and coalesce(s.rate_cents, 0) <= 0) then
      raise exception 'Backfill da vigência inicial: a professora % tem extrato fechado sem valor/hora; a história não cabe em vigência, decida antes de aplicar', v_t.id;
    end if;

    v_prev := null;
    v_last_end := null;
    for v_s in
      select s.period_start, s.period_end, s.rate_cents
      from teacher_statements s
      where s.teacher_id = v_t.id and s.status = 'closed' and s.period_start < v_limit
      order by s.period_start
    loop
      if v_prev is null or v_s.rate_cents <> v_prev then
        insert into teacher_rate_periods (teacher_id, valid_from, rate_cents)
        values (v_t.id,
                case when v_prev is null then date '1900-01-01' else v_s.period_start end,
                v_s.rate_cents)
        on conflict (teacher_id, valid_from) do nothing
        returning id into v_id;
        if v_id is not null then
          v_n := v_n + 1;
          perform public.log_audit(null, 'add_rate_period', 'teacher_rate_periods', v_id::text,
            jsonb_build_object('teacher_id', v_t.id,
                               'valid_from', case when v_prev is null then date '1900-01-01'
                                                  else v_s.period_start end,
                               'rate_cents', v_s.rate_cents,
                               'origem', 'backfill: valor/hora do extrato fechado'));
        end if;
        v_prev := v_s.rate_cents;
      end if;
      v_last_end := v_s.period_end;
    end loop;

    if v_prev is null then
      -- sem extrato fechado: o fallback de hoje (valor do cadastro, > 0 aqui)
      insert into teacher_rate_periods (teacher_id, valid_from, rate_cents)
      values (v_t.id, date '1900-01-01', v_t.hourly_rate_cents)
      on conflict (teacher_id, valid_from) do nothing
      returning id into v_id;
      if v_id is not null then
        v_n := v_n + 1;
        perform public.log_audit(null, 'add_rate_period', 'teacher_rate_periods', v_id::text,
          jsonb_build_object('teacher_id', v_t.id, 'valid_from', date '1900-01-01',
                             'rate_cents', v_t.hourly_rate_cents,
                             'origem', 'backfill: valor do cadastro'));
      end if;
    elsif coalesce(v_t.hourly_rate_cents, 0) <= 0 then
      raise exception 'Backfill da vigência inicial: a professora % tem extrato fechado pago e o cadastro está sem valor/hora; decida o valor antes de aplicar', v_t.id;
    elsif v_t.hourly_rate_cents <> v_prev and v_last_end + 1 < v_limit then
      insert into teacher_rate_periods (teacher_id, valid_from, rate_cents)
      values (v_t.id, v_last_end + 1, v_t.hourly_rate_cents)
      on conflict (teacher_id, valid_from) do nothing
      returning id into v_id;
      if v_id is not null then
        v_n := v_n + 1;
        perform public.log_audit(null, 'add_rate_period', 'teacher_rate_periods', v_id::text,
          jsonb_build_object('teacher_id', v_t.id, 'valid_from', v_last_end + 1,
                             'rate_cents', v_t.hourly_rate_cents,
                             'origem', 'backfill: valor do cadastro depois do último fechado'));
      end if;
    end if;
  end loop;
  return v_n;
end;
$$;
revoke execute on function public._backfill_initial_rate_periods(uuid)
  from public, anon, authenticated, service_role;

select public._backfill_initial_rate_periods();

-- ---------------------------------------------------------------------------
-- 5) delete_teacher apaga também as vigências (corpo vigente: 20260715001200)
-- ---------------------------------------------------------------------------
-- Só apaga professora sem contrato, aula, janela nem extrato: as vigências dela
-- nunca pagaram nada. A FK continua sem cascade (nenhum outro caminho apaga
-- vigência em vigor), e cada vigência apagada fica no audit_log. Sem isto,
-- toda professora nova, que agora nasce com vigência, ficaria impossível de
-- apagar. Só o bloco marcado NOVO mudou.
create or replace function public.delete_teacher(p_teacher uuid)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile uuid;
  v_name text;
  v_owner boolean;
  v_deps int;
  v_vig record;
begin
  if public.app_role() <> 'admin' then
    raise exception 'D10: só a administração remove professora';
  end if;

  select profile_id, display_name, is_owner into v_profile, v_name, v_owner
  from teachers where id = p_teacher;
  if not found then
    raise exception 'professora não encontrada';
  end if;
  if v_owner then
    raise exception 'a dona da escola não pode ser removida';
  end if;

  -- Qualquer história = dinheiro/agenda: NUNCA apagar em cascata (Lei 8).
  select count(*) into v_deps from (
    select 1 from contracts where teacher_id = p_teacher
    union all select 1 from class_instances where teacher_id = p_teacher
    union all select 1 from reschedule_windows where teacher_id = p_teacher
    union all select 1 from teacher_statements where teacher_id = p_teacher
  ) d;
  if v_deps > 0 then
    -- código estável para a action traduzir em "arquive em vez de apagar"
    raise exception 'PROFESSORA_COM_HISTORICO';
  end if;

  -- NOVO: vigências de quem não tem história, uma a uma e auditadas.
  for v_vig in
    delete from teacher_rate_periods where teacher_id = p_teacher
    returning id, valid_from, rate_cents
  loop
    perform public.log_audit(auth.uid(), 'remove_rate_period', 'teacher_rate_periods',
      v_vig.id::text,
      jsonb_build_object('teacher_id', p_teacher, 'valid_from', v_vig.valid_from,
                         'rate_cents', v_vig.rate_cents, 'origem', 'delete_teacher'));
  end loop;

  delete from teacher_google_accounts where teacher_id = p_teacher; -- (FK já é cascade; explícito por clareza)
  delete from teachers where id = p_teacher;

  insert into audit_log (actor, action, entity, entity_id, diff)
  values (auth.uid(), 'delete_teacher', 'teachers', p_teacher,
          jsonb_build_object('display_name', v_name, 'profile_id', v_profile));

  return v_profile;
end;
$$;
