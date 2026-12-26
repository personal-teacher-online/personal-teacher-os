-- Área da professora: a lista "Seus alunos", a ficha de cada um e o plano de estudos.
--
--   1. teacher_roster: os vínculos da professora do login, sem preço nem nome do plano
--      contratado. O papel teacher não lê `contracts` (ADR-010), e a agenda não cobre
--      quem está sem aula na quinzena.
--   2. study_plans_teacher: a leitura do plano usa teacher_contract_ids(), o padrão da
--      casa para tabela por contrato, o mesmo de briefing_updates_teacher.
--
-- ORDEM DE DEPLOY: esta migration primeiro, o app logo em seguida.
--   · Migration sem o app novo: nada para. A versão anterior não chama teacher_roster;
--     a aba Aulas passa a oferecer o "Módulo do plano" ao apontar o conteúdo.
--   · App novo sem a migration: "Seus alunos" e a ficha mostram o aviso de leitura com
--     "Tentar de novo". Agenda, aulas, remarcação e extratos seguem iguais.
-- PLANO DE VOLTA: a versão anterior do app funciona com esta migration aplicada, então
-- voltar o app basta. Para voltar também o banco, com o app anterior já no ar:
--   alter policy study_plans_teacher on public.study_plans
--     using ((select public.app_role()) = 'teacher' and contract_id in (
--       select c.id from contracts c join teachers t on t.id = c.teacher_id
--        where t.profile_id = (select auth.uid())));
--   drop function public.teacher_roster(uuid);
--
-- DEPOIS DO DEPLOY: o privilégio padrão de produção dá grants que o banco local não
-- mostra. `has_function_privilege(r, 'public.teacher_roster(uuid)', 'execute')` tem de
-- dar false para anon e service_role e true para authenticated.

-- 1. A lista. A professora é sempre a do login, inclusive no painel da dona vinculada.
--   · Aula experimental fica fora, como na lista da administração (`is_trial`): a aula
--     aparece na agenda, e a pessoa entra aqui quando tiver contrato.
--   · Na renovação, o contrato antigo é encerrado na hora e as aulas até a virada
--     continuam nele. Ele segue na lista até a véspera do início do novo.
--   · starts_on, ends_on e weekly separam dois vínculos do mesmo aluno. O horário vai
--     como foi combinado: dia da semana, hora local e zona (Lei 1).
create function public.teacher_roster(p_contract uuid default null)
returns table (
  contract_id uuid,
  status text,
  student_id uuid,
  display_name text,
  level text,
  members text[],
  starts_on date,
  ends_on date,
  weekly jsonb
)
language sql stable security definer
set search_path = public, pg_temp
as $$
  select c.id, c.status, s.id, coalesce(s.display_name, g.label), s.level,
         array(
           select m.display_name
             from public.student_group_members gm
             join public.students m on m.id = gm.student_id
            where gm.group_id = c.student_group_id
            order by m.display_name, m.id
         ),
         c.started_on, c.ended_on,
         coalesce((
           select jsonb_agg(
                    jsonb_build_object(
                      'weekday', rs.weekday,
                      'local_time', to_char(rs.local_time, 'HH24:MI'),
                      'iana_tz', rs.iana_tz)
                    order by rs.weekday, rs.local_time)
             from public.recurring_slots rs
            where rs.contract_id = c.id
              and (rs.active_to is null or rs.active_to >= public.business_today())
         ), '[]'::jsonb)
    from public.contracts c
    left join public.students s on s.id = c.student_id
    left join public.student_groups g on g.id = c.student_group_id
   where (select public.app_role()) in ('teacher', 'admin')
     and c.teacher_id = (select public.my_teacher_id())
     and c.contract_type = 'private_1on1'
     and not c.is_trial
     and (
       c.status in ('active', 'paused')
       or (c.status = 'ended' and exists (
         select 1 from public.contracts novo
          where novo.renewed_from = c.id
            and novo.started_on > public.business_today()
       ))
     )
     and (p_contract is null or c.id = p_contract)
   order by coalesce(s.display_name, g.label), c.started_on, c.id;
$$;

revoke execute on function public.teacher_roster(uuid) from public, anon, authenticated, service_role;
grant execute on function public.teacher_roster(uuid) to authenticated;

-- 2. O plano. O subselect anterior passava pela RLS de `contracts`, que a professora não
-- lê, e devolvia vazio. Os itens já herdam a leitura de `study_plans`.
alter policy study_plans_teacher on public.study_plans
  using (
    (select public.app_role()) = 'teacher'
    and contract_id in (select public.teacher_contract_ids())
  );
