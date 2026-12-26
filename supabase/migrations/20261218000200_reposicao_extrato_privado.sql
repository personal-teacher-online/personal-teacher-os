-- Extrato de reposição: a observação interna do lançamento (`makeup_ledger.note`) é
-- lida só pela administração (ADR-053), e as aulas marcadas com crédito saem de uma
-- conta só, a mesma na ficha e no portal.
--
--   1. A leitura direta de `makeup_ledger` pela API fica por coluna, sem `note`. A
--      RLS continua delimitando as linhas.
--   2. admin_makeup_statement: o extrato com a observação, para a administração.
--   3. student_credit_statement: MESMA assinatura; `note` vem sempre nula. Saldo,
--      ordem de consumo e congelamento não mudam.
--   4. _reserved_lessons: as aulas marcadas com crédito. É a conta única de
--      admin_reserved_lessons (ficha) e student_reserved_lessons (portal).
--
-- ORDEM DE DEPLOY: esta migration primeiro, o app logo em seguida.
--   · Migration sem o app novo: param a ficha de aluno com contrato e a exportação
--     dos dados dele, porque a versão anterior pede `note` pela tabela. Portal,
--     agenda, contratos e lista de alunos seguem iguais.
--   · App novo sem a migration: param as mesmas duas telas, e a página de créditos
--     do portal mostra o aviso de leitura com "Tentar de novo".
-- PLANO DE VOLTA, se o app novo não subir ou a versão anterior tiver de voltar:
--   grant select (note) on table public.makeup_ledger to authenticated;
-- devolve a ficha e a exportação à versão anterior. As funções novas podem ficar.
-- Com o app novo no ar, refazer a retirada:
--   revoke select (note) on table public.makeup_ledger from authenticated;
-- admin_reserved_credits, que a ficha anterior usa, fica no banco por isso.
--
-- DEPOIS DO DEPLOY: o privilégio padrão de produção dá grants que o banco local não
-- mostra. `has_column_privilege(r, 'public.makeup_ledger', 'note', 'select')` tem de
-- dar false para anon e authenticated, e `has_function_privilege(r, f, 'execute')`
-- tem de dar false para anon nas quatro funções e para authenticated em
-- `public._reserved_lessons(uuid[])`.

-- 1. A leitura por coluna.
revoke select on table public.makeup_ledger from public, anon, authenticated;
revoke select (note) on table public.makeup_ledger from public, anon, authenticated;
grant select (
  id, contract_id, student_id, delta, reason, class_instance_id, expires_on,
  created_at, created_by, duration_min, consumes_ledger_id, refund_of
) on table public.makeup_ledger to authenticated;

comment on column public.makeup_ledger.note is
  'Observação interna do lançamento: o motivo escrito pela equipe (obrigatório no ajuste '
  'manual, M3-5) ou a frase do próprio sistema. Só a administração a lê, por '
  'admin_makeup_statement: o portal não a mostra, e a exportação dos dados do aluno diz '
  'que ela existe, sem o texto (ADR-053).';

-- 2. O extrato da administração. `consumed_reason` é o motivo da baixa que usou o
-- crédito, lido do ledger inteiro: a ficha mostra só os lançamentos mais recentes, e
-- a baixa pode ficar fora do corte.
create or replace function public.admin_makeup_statement(p_contract_ids uuid[])
returns table (
  id bigint, contract_id uuid, delta integer, reason text, class_instance_id uuid,
  expires_on date, duration_min integer, consumed_reason text, note text,
  created_at timestamptz, extended boolean
)
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
begin
  if public.app_role() is distinct from 'admin' then
    raise exception 'Acesso restrito à administração' using errcode = '42501';
  end if;
  return query
  select ml.id, ml.contract_id, ml.delta, ml.reason::text, ml.class_instance_id,
         ml.expires_on, ml.duration_min, baixa.reason::text, ml.note, ml.created_at,
         exists (
           select 1 from public.audit_log a
            where a.entity = 'makeup_ledger' and a.entity_id = ml.id::text
              and a.action = 'admin_extend_credit'
         )
    from public.makeup_ledger ml
    left join (
      -- A primeira baixa ligada ao crédito é a que o usou.
      select distinct on (b.consumes_ledger_id) b.consumes_ledger_id, b.reason
        from public.makeup_ledger b
       where b.contract_id = any (p_contract_ids) and b.consumes_ledger_id is not null
       order by b.consumes_ledger_id, b.id
    ) baixa on baixa.consumes_ledger_id = ml.id
   where ml.contract_id = any (p_contract_ids)
   order by ml.created_at, ml.id;
end;
$$;

revoke execute on function public.admin_makeup_statement(uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.admin_makeup_statement(uuid[]) to authenticated;

-- 3. O extrato do portal. A coluna `note` fica na assinatura por causa da versão
-- anterior do app.
create or replace function public.student_credit_statement(
  p_memoria_dias int default 60
)
returns table (
  contract_id uuid,
  contract_status text,
  ord int,
  ledger_id bigint,
  expires_on date,
  dias_restantes int,
  vencido boolean,
  congelado boolean,
  duration_min int,
  reason text,
  created_at timestamptz,
  note text,
  class_starts_at_utc timestamptz,
  origem_autor text
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_hoje date := public.business_today();
  v_memoria int := least(greatest(coalesce(p_memoria_dias, 0), 0), 365);
begin
  perform public._extrato_de_creditos_permitido();

  return query
  with meus as (
    select c.id as cid,
           c.status as cstatus,
           p.paused_on as pausa_em
      from contracts c
      left join lateral (
        select cp.paused_on
          from contract_pauses cp
         where cp.contract_id = c.id and cp.resumed_on is null
         order by cp.paused_on
         limit 1
      ) p on true
     where c.id in (select public.my_contract_ids())
       and c.contract_type = 'private_1on1'
       and c.status <> 'ended'
  ),
  replay as (
    select m.cid, m.cstatus, m.pausa_em,
           rc.ord as rord, rc.ledger_id as rledger, rc.expires_on as rexp,
           rc.duration_min as rdur,
           ml.created_at as rcriado, ml.reason::text as rreason,
           ci.starts_at_utc as raula,
           case when au.autor in ('student', 'teacher') then au.autor end as rautor
      from meus m
      cross join lateral public._makeup_remaining_credits(m.cid) rc
      join makeup_ledger ml on ml.id = rc.ledger_id
      left join class_instances ci on ci.id = ml.class_instance_id
      left join lateral (
        select a.diff ->> 'cancelled_by' as autor
          from audit_log a
         where ml.class_instance_id is not null
           and a.entity = 'class_instances'
           and a.entity_id = ml.class_instance_id::text
           and a.action in ('cancel_class', 'no_show_student', 'no_show_teacher')
         order by a.at desc, a.id desc
         limit 1
      ) au on true
  ),
  classificado as (
    select r.*,
           (r.cstatus = 'paused'
            and r.pausa_em is not null
            and r.rexp <> 'infinity'::date
            and r.rexp >= r.pausa_em) as rcongelado
      from replay r
  )
  select cl.cid,
         cl.cstatus,
         cl.rord,
         cl.rledger,
         nullif(cl.rexp, 'infinity'::date),
         case when cl.rexp = 'infinity'::date then null else (cl.rexp - v_hoje) end,
         (not cl.rcongelado and cl.rexp <> 'infinity'::date and cl.rexp < v_hoje),
         cl.rcongelado,
         cl.rdur,
         cl.rreason,
         cl.rcriado,
         null::text,
         cl.raula,
         cl.rautor
    from classificado cl
   where cl.rcongelado
      or cl.rexp = 'infinity'::date
      or cl.rexp >= v_hoje - v_memoria
   order by cl.cid, cl.rexp, cl.rord;
end;
$$;

revoke execute on function public.student_credit_statement(integer) from public, anon;
grant execute on function public.student_credit_statement(integer) to authenticated, service_role;

-- 4. As aulas marcadas com crédito, UMA linha por aula. A baixa fica presa à aula em
-- que o crédito foi gasto; quem vale é a última da cadeia de remarcações.
--   · Conta AULA, não crédito: duas remarcações pagas com crédito terminam numa só.
--   · A aula conta até TERMINAR: a que está em andamento segue na lista, como em "Suas
--     aulas" no portal.
--   · Contrato encerrado entra. A renovação com virada futura encerra o contrato na
--     hora e mantém as aulas anteriores à virada; o encerramento cancela as futuras,
--     então basta não ter terminado e estar agendada.
--   · Em contrato pausado entra também a aula cuja data passou dentro da pausa: ela só
--     tem desfecho na retomada, e até lá não some das telas. A data é comparada como
--     em resume_contract.
create or replace function public._reserved_lessons(p_contract_ids uuid[])
returns table (
  contract_id uuid, instance_id uuid, starts_at_utc timestamptz, duration_min integer,
  paused boolean, past boolean
)
language sql stable security invoker
set search_path = public, pg_temp
as $$
  with recursive cadeia (contrato, aula) as (
    select ml.contract_id, ml.class_instance_id
      from public.makeup_ledger ml
     where ml.contract_id = any (p_contract_ids)
       and ml.delta < 0 and ml.class_instance_id is not null
    -- UNION: cada aula entra uma vez, e um ciclo não gira.
    union
    select c.contrato, f.id
      from cadeia c
      join public.class_instances f on f.reschedule_of = c.aula and f.contract_id = c.contrato
  )
  select c.contrato, ci.id, ci.starts_at_utc,
         (extract(epoch from ci.ends_at_utc - ci.starts_at_utc) / 60)::int,
         ct.status = 'paused',
         ci.ends_at_utc < now()
    from cadeia c
    join public.class_instances ci on ci.id = c.aula and ci.contract_id = c.contrato
    join public.contracts ct on ct.id = c.contrato
   where ci.state = 'scheduled'
     and (ci.ends_at_utc >= now()
          or (ct.status = 'paused'
              and (ci.starts_at_utc at time zone public.business_tz())::date >= (
                select min(cp.paused_on)
                  from public.contract_pauses cp
                 where cp.contract_id = ct.id and cp.resumed_on is null)));
$$;

create or replace function public.admin_reserved_lessons(p_contract_ids uuid[])
returns table (
  contract_id uuid, instance_id uuid, starts_at_utc timestamptz, duration_min integer,
  paused boolean, past boolean
)
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
begin
  if public.app_role() is distinct from 'admin' then
    raise exception 'Acesso restrito à administração' using errcode = '42501';
  end if;
  return query
  select r.contract_id, r.instance_id, r.starts_at_utc, r.duration_min, r.paused, r.past
    from public._reserved_lessons(p_contract_ids) r
   order by r.starts_at_utc, r.instance_id;
end;
$$;

-- Só os contratos de quem está logado: a mesma régua da RLS (my_contract_ids).
create or replace function public.student_reserved_lessons()
returns table (
  instance_id uuid, starts_at_utc timestamptz, duration_min integer, paused boolean, past boolean
)
language sql stable security definer
set search_path = public, pg_temp
as $$
  select r.instance_id, r.starts_at_utc, r.duration_min, r.paused, r.past
    from public._reserved_lessons(array(select public.my_contract_ids())) r
   where (select public.app_role()) = 'student'
   order by r.starts_at_utc, r.instance_id;
$$;

revoke execute on function
  public._reserved_lessons(uuid[]),
  public.admin_reserved_lessons(uuid[]),
  public.student_reserved_lessons()
from public, anon, authenticated, service_role;
grant execute on function
  public.admin_reserved_lessons(uuid[]),
  public.student_reserved_lessons()
to authenticated;
