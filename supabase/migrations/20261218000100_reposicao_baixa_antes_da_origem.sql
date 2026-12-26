-- Uma transação pode começar antes da concessão e gastar o crédito já confirmado.
-- created_at = now() é o início da transação. Ordenar só por essa data faz a
-- baixa sumir ou consumir outro crédito antes de ler a sua origem.
--
-- Mantém a ordem histórica da F1, exceto pela baixa que precede a própria
-- origem: no cálculo ela entra logo após essa origem, sem editar o ledger.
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
    select ml.id, ml.delta, ml.expires_on, ml.duration_min, ml.consumes_ledger_id, ml.created_at
    from public.makeup_ledger ml
    left join public.makeup_ledger origem
      on origem.id = ml.consumes_ledger_id
     and origem.contract_id = ml.contract_id
     and (ml.created_at, ml.id) < (origem.created_at, origem.id)
    where ml.contract_id = p_contract
    -- Só a baixa invertida recebe a chave da origem. No empate, a origem
    -- vem primeiro, seguida das baixas dessa entrada em ordem de id.
    order by coalesce(origem.created_at, ml.created_at), coalesce(origem.id, ml.id),
             origem.id is not null, ml.id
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
        if r.consumes_ledger_id is not null then
          -- Uma baixa dirigida nunca pode cair sobre outra origem.
          v_pick := array_position(v_ids, r.consumes_ledger_id);
        else
          -- Gasto pré-F1 sem vínculo: menor validade ainda válida no dia
          -- do gasto, com desempate pela ordem de entrada.
          select idx into v_pick
          from unnest(v_exps) with ordinality as t (exp, idx)
          where t.exp >= v_spend_date
          order by t.exp, t.idx
          limit 1;
        end if;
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
