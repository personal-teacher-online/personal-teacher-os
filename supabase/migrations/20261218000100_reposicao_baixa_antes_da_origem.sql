-- O saldo de reposição é contado na ordem em que as linhas foram gravadas.
--
-- `created_at = now()` é o INÍCIO da transação, não a gravação: quem começa antes
-- e espera a trava do contrato grava depois, com data anterior à de linhas que já
-- estavam lá. O `id` nasce na gravação, e toda porta que lança crédito segura antes a
-- linha do contrato (ordem global de locks, 20260727000700): dentro de um contrato, a
-- ordem dos ids é a real.
--
--   · Baixa COM vínculo (`consumes_ledger_id`, desde a F1): entra na conta depois
--     de tudo o que já estava gravado quando ela nasceu, a própria origem inclusive.
--   · Crédito, e baixa SEM vínculo (anterior à F1 ou carga de saldo antigo, que
--     pode chegar com os ids fora de ordem): seguem pela data, como na F1.
--
-- Cada baixa consome uma unidade: a da própria origem ou, quando a origem já saiu
-- por outra baixa, a que vence primeiro entre os créditos gravados antes dela.
-- Nada é editado no ledger (Lei 2); só a leitura muda.
--
-- CONFERÊNCIA DO DEPLOY: guardar o resultado desta consulta antes e depois.
--   select id, public.makeup_balance(id) from public.contracts
--    where contract_type = 'private_1on1' order by id;
-- O número só pode mudar em contrato que tenha baixa datada antes de uma linha
-- gravada antes dela.
create or replace function public._makeup_remaining_credits(p_contract uuid)
returns table (ord int, ledger_id bigint, expires_on date, duration_min int)
language plpgsql
stable
security invoker
as $$
declare
  r record;
  v_ids bigint[] := array[]::bigint[];
  v_exps date[] := array[]::date[];
  v_durs int[] := array[]::int[];
  v_spend_date date;
  v_pick int;
  i int;
begin
  for r in
    -- Colunas por extenso: quem lê pela API não tem acesso à tabela inteira.
    select l.id, l.delta, l.expires_on, l.duration_min, l.consumes_ledger_id, l.created_at
    from (
      select ml.id, ml.delta, ml.expires_on, ml.duration_min, ml.consumes_ledger_id, ml.created_at,
             max(ml.created_at) over (order by ml.id) as ultima_data_gravada
      from public.makeup_ledger ml
      where ml.contract_id = p_contract
    ) l
    order by case when l.consumes_ledger_id is null then l.created_at else l.ultima_data_gravada end,
             l.id
  loop
    if r.delta > 0 then
      for i in 1 .. r.delta loop
        v_ids := v_ids || r.id;
        v_exps := v_exps || coalesce(r.expires_on, 'infinity'::date);
        v_durs := v_durs || r.duration_min;
      end loop;
    else
      v_spend_date := (r.created_at at time zone public.business_tz())::date;
      for i in 1 .. -r.delta loop
        v_pick := null;
        if r.consumes_ledger_id is not null then
          v_pick := array_position(v_ids, r.consumes_ledger_id);
        end if;
        if v_pick is null then
          -- Sem vínculo, ou a origem já saiu: menor validade ainda válida no dia
          -- da baixa, com desempate pela ordem de entrada.
          select t.idx into v_pick
          from unnest(v_ids, v_exps) with ordinality as t (lid, exp, idx)
          where t.exp >= v_spend_date
            and (r.consumes_ledger_id is null or t.lid < r.id)
          order by t.exp, t.idx
          limit 1;
        end if;
        -- Sem crédito válido na época (ajuste além do saldo), a baixa cai no vazio.
        if v_pick is not null then
          v_ids := v_ids[1:v_pick - 1] || v_ids[v_pick + 1:];
          v_exps := v_exps[1:v_pick - 1] || v_exps[v_pick + 1:];
          v_durs := v_durs[1:v_pick - 1] || v_durs[v_pick + 1:];
        end if;
      end loop;
    end if;
  end loop;
  for i in 1 .. coalesce(array_length(v_ids, 1), 0) loop
    ord := i; ledger_id := v_ids[i]; expires_on := v_exps[i]; duration_min := v_durs[i];
    return next;
  end loop;
end;
$$;

-- CREATE OR REPLACE preserva os grants nomeados, inclusive o de leitura do MCP.
revoke execute on function public._makeup_remaining_credits(uuid) from public, anon;
