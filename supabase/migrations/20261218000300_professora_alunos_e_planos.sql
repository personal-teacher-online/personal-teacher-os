-- Área da professora: a lista "Seus alunos", a ficha de cada um, o plano de estudos e a
-- hora do aluno em cada aula. O papel teacher não lê `contracts` (ADR-010); o que as telas
-- dela precisam de lá sai por função, com a posse por my_teacher_id().
--
--   1. teacher_roster: os vínculos da professora do login, sem preço nem nome do plano
--      contratado. A agenda não cobre quem está sem aula na quinzena.
--   2. teacher_class_details: de cada aula dela, o nome e o fuso dos alunos e o que
--      aconteceria com a troca de horário.
--   3. teacher_plan_contract_ids e a policy study_plans_teacher: a leitura do plano de
--      estudos.
--
-- A leitura 2 vale para toda aula dela, sem prazo: a aula cancelada continua na agenda depois
-- que o contrato termina, e o nome e o fuso de quem foi aluno dela ela já lê em `students`.
-- A leitura 3 cobre o que as telas dela mostram do plano: contrato ativo, pausado, renovado à
-- espera da virada, e encerrado há até 14 dias, porque em "Últimas 2 semanas" ela ainda
-- aponta o conteúdo. O que vale depois desse prazo é a issue #250, e não se decide aqui.
--
-- ORDEM DE DEPLOY: esta migration primeiro, o app logo em seguida.
--   · Migration sem o app novo: nada para. A versão anterior não chama as funções novas;
--     a aba Aulas passa a oferecer o "Módulo do plano" ao apontar o conteúdo.
--   · App novo sem a migration: "Seus alunos", a ficha e a remarcação pedem "Tentar de
--     novo", e Agenda e Aulas avisam que a hora dos alunos não carregou. O resto segue.
-- PLANO DE VOLTA: a versão anterior do app funciona com esta migration aplicada, então
-- voltar o app basta. Para voltar também o banco, com o app anterior já no ar:
--   alter policy study_plans_teacher on public.study_plans
--     using ((select public.app_role()) = 'teacher' and contract_id in (
--       select c.id from contracts c join teachers t on t.id = c.teacher_id
--        where t.profile_id = (select auth.uid())));
--   drop function public.teacher_plan_contract_ids(), public.teacher_class_details(uuid[]),
--     public.teacher_roster(uuid);
--
-- DEPOIS DO DEPLOY: o privilégio padrão de produção dá grants que o banco local não
-- mostra. Esta consulta tem de voltar três linhas, só com authenticated em `quem_executa`:
--   select f, array(select r from unnest(array['anon', 'authenticated', 'service_role']) r
--                    where has_function_privilege(r, f, 'execute')) as quem_executa
--     from unnest(array['public.teacher_roster(uuid)', 'public.teacher_class_details(uuid[])',
--                       'public.teacher_plan_contract_ids()']) f;

-- 1. A lista. A professora é sempre a do login, inclusive no painel da dona vinculada.
--   · Aula experimental fica fora (`is_trial`): a aula aparece na agenda, e a pessoa entra
--     aqui quando tiver contrato. A lista da administração a mostra, com um selo.
--   · Na renovação, o contrato antigo é encerrado na hora e as aulas até a virada
--     continuam nele. Ele segue na lista até a véspera do início do novo.
--   · starts_on, ends_on e weekly separam dois vínculos com o mesmo nome. O horário vai
--     como foi combinado: dia da semana, hora local e zona (Lei 1). Vale o de hoje; em
--     contrato que ainda vai começar, o do primeiro dia.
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
              and rs.active_from <= greatest(public.business_today(), c.started_on)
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

-- 2. Cada aula dela: os alunos e o efeito da troca de horário.
--   · students: nome e fuso do CADASTRO, a mesma fonte do e-mail da remarcação. O fuso da
--     aula (class_instance_tz) é o do horário fixo e não acompanha a mudança de cidade.
--   · efeito: as recusas de reschedule_class_at que valem para qualquer horário escolhido,
--     na mesma ordem. É leitura, para a tela dizer antes: quem decide é a troca (Lei 3).
--     Migration nova que mudar a regra de lá recria esta função junto. O teste que compara
--     as duas é tests/professora-alunos-remarcacao.test.ts.
create function public.teacher_class_details(p_instances uuid[])
returns table (
  instance_id uuid,
  efeito text,
  min_notice_hours int,
  students jsonb
)
language sql stable security definer
set search_path = public, pg_temp
as $$
  select i.id,
         case
           when i.state <> 'scheduled' then 'nao_agendada'
           when c.contract_type <> 'private_1on1' then 'nao_remarcavel'
           when c.status <> 'active' then 'contrato_inativo'
           when now() <= i.starts_at_utc - make_interval(hours => c.min_notice_hours) then 'remarcavel'
           when now() >= i.starts_at_utc then 'ja_comecou'
           else 'fora_do_aviso'
         end,
         c.min_notice_hours,
         coalesce((
           select jsonb_agg(
                    jsonb_build_object('display_name', s.display_name, 'iana_tz', s.iana_tz)
                    order by s.display_name, s.id)
             from public.students s
            where s.id = c.student_id
               or s.id in (select gm.student_id from public.student_group_members gm
                            where gm.group_id = c.student_group_id)
         ), '[]'::jsonb)
    from public.class_instances i
    join public.contracts c on c.id = i.contract_id
   where (select public.app_role()) in ('teacher', 'admin')
     and i.teacher_id = (select public.my_teacher_id())
     and i.id = any (p_instances);
$$;

revoke execute on function public.teacher_class_details(uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.teacher_class_details(uuid[]) to authenticated;

-- 3. O plano. O subselect anterior passava pela RLS de `contracts`, que a professora não
-- lê, e devolvia vazio. Os itens já herdam a leitura de `study_plans`.
create function public.teacher_plan_contract_ids()
returns setof uuid
language sql stable security definer
set search_path = public, pg_temp
as $$
  select c.id
    from public.contracts c
   where (select public.app_role()) = 'teacher'
     and c.teacher_id = (select public.my_teacher_id())
     and (c.status in ('active', 'paused') or c.ended_on >= public.business_today() - 14);
$$;

revoke execute on function public.teacher_plan_contract_ids() from public, anon, authenticated, service_role;
grant execute on function public.teacher_plan_contract_ids() to authenticated;

alter policy study_plans_teacher on public.study_plans
  using (
    (select public.app_role()) = 'teacher'
    and contract_id in (select public.teacher_plan_contract_ids())
  );
