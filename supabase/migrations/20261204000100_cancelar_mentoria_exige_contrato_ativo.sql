-- A aluna não cancela reserva de mentoria de contrato que não está ativo.
--
-- Encerrado: o estorno voltaria para um contrato que não reserva mais, e a
-- mentoria se perderia. Pausado: vale a mesma régua da reserva. A trava existia só
-- na tela (`podeCancelarNaTela`); a regra é do banco (Lei 3). Corpo vigente
-- (20260718001200) com uma checagem a mais, marcada NOVO.
-- A administração cancela por outra porta, que não muda.

create or replace function public.cancel_my_mentorship_booking(p_booking uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_b mentorship_bookings%rowtype;
  v_sess mentorship_sessions%rowtype;
begin
  select * into v_b from mentorship_bookings where id = p_booking;
  if not found then
    raise exception 'reserva % não existe', p_booking;
  end if;
  if v_b.contract_id not in (select public.my_contract_ids()) then
    raise exception 'você não tem acesso a esta reserva (D10)';
  end if;
  if v_b.cancelled_at is not null then
    raise exception 'reserva já cancelada';
  end if;

  -- ORDEM GLOBAL: sessão FOR UPDATE → advisory do contrato (padrão do motor)
  select * into v_sess from mentorship_sessions where id = v_b.session_id for update;
  perform pg_advisory_xact_lock(hashtextextended('mentorship_book:' || v_b.contract_id::text, 0));
  -- NOVO: mesma régua da reserva (book_mentorship_session exige contrato ativo)
  if not exists (select 1 from contracts c where c.id = v_b.contract_id and c.status = 'active') then
    raise exception 'esta reserva é de um contrato que não está ativo — fale com o atendimento';
  end if;
  if v_sess.status = 'cancelled' then
    raise exception 'o encontro foi cancelado — seu crédito já voltou';
  end if;
  -- M6-4: corte de 24h — depois disso, canal humano
  if v_sess.scheduled_at <= now() + interval '24 hours' then
    raise exception 'faltam menos de 24h para o encontro — fale com o atendimento';
  end if;

  perform public._refund_mentorship_booking_locked(p_booking, auth.uid());

  -- confirmação ao próprio mentorado (e-mail + WhatsApp por número)
  insert into notification_outbox (channel, template, recipient_profile_id, payload, dedupe_key)
  select ch.channel, 'meeting-cancelled', s.profile_id,
         jsonb_build_object(
           'session_id', v_sess.id, 'student_id', s.id,
           'scheduled_at', v_sess.scheduled_at,
           'local_time_snapshot', v_sess.local_time_snapshot,
           'iana_tz', s.iana_tz, 'self', true),
         format('meeting-cancelled:self:%s:%s', v_sess.id, s.id)
           || case when ch.channel = 'whatsapp' then ':wa' else '' end
  from students s
  cross join lateral (
    select 'email'::text as channel
    union all
    select 'whatsapp' where exists (
      select 1 from profiles p where p.id = s.profile_id and p.whatsapp_e164 is not null)
  ) ch
  where s.id = v_b.student_id
  on conflict (dedupe_key) do nothing;

  perform public.log_audit(auth.uid(), 'cancel_my_mentorship_booking', 'mentorship_bookings',
    p_booking::text,
    jsonb_build_object('session_id', v_b.session_id, 'contract_id', v_b.contract_id, 'via', 'self'));
end;
$$;
revoke execute on function public.cancel_my_mentorship_booking(uuid) from public, anon;
grant execute on function public.cancel_my_mentorship_booking(uuid) to authenticated;
