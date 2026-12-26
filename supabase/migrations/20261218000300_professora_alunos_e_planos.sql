-- O papel teacher não lê contracts (ADR-010). A agenda não cobre contratos
-- sem aulas na quinzena, então a lista e a ficha têm sua própria consulta.
-- A professora é sempre a do login, inclusive no painel da dona vinculada.
create function public.teacher_roster(p_contract uuid default null)
returns table (
  contract_id uuid,
  status text,
  student_id uuid,
  display_name text,
  level text,
  members text[]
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
         )
    from public.contracts c
    left join public.students s on s.id = c.student_id
    left join public.student_groups g on g.id = c.student_group_id
   where (select public.app_role()) in ('teacher', 'admin')
     and c.teacher_id = (select public.my_teacher_id())
     and c.contract_type = 'private_1on1'
     and c.status in ('active', 'paused')
     and (p_contract is null or c.id = p_contract)
   order by coalesce(s.display_name, g.label), c.id;
$$;

revoke execute on function public.teacher_roster(uuid) from public, anon, authenticated, service_role;
grant execute on function public.teacher_roster(uuid) to authenticated;

-- O subselect anterior passava pela RLS de contracts e ocultava inclusive
-- os planos da própria professora. Os itens já herdam a leitura de study_plans.
alter policy study_plans_teacher on public.study_plans
  using (
    (select public.app_role()) = 'teacher'
    and contract_id in (select r.contract_id from public.teacher_roster() r)
  );
