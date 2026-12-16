-- 887: залог мероприятия (ВГ 16.12). Залог — не наши деньги, мы их держим:
-- приход «Залог» и выдача «Возврат залога» в «Итогах» не доход и не расход.
-- Исходы залога (можно частями):
--   • зачесть в оплату — сторно прихода «Залог» + платёж организатора в «Общий»
--     (тот же счёт и дата, как перенос аванса группы, 630) + остаток снова «Залогом»;
--   • удержать — та же схема, удержанная часть приходом «Удержание из залога» (доход);
--   • вернуть — расход «Возврат залога» с объекта события; остаток = залог − возвраты.
-- Всё через fin_create_* — проверки, идемпотентность и журнал сохраняются.

insert into fin_categories (code, name, direction, visible_to_departments, is_active)
select 'bail_retained', 'Удержание из залога', 'in', false, true
 where not exists (select 1 from fin_categories where code = 'bail_retained');

-- Залог события: приходы, возвраты, зачёты, удержания и остаток по валютам
create or replace function fin_bail_get(p_retreat uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
    v_obj uuid;
begin
    if not fin_is_admin(fin_actor()) then
        raise exception 'forbidden' using detail = 'Залог ведёт администратор финансов';
    end if;
    select id into v_obj from fin_accounting_objects where retreat_id = p_retreat;
    if v_obj is null then return jsonb_build_object('items', '[]'::jsonb, 'held', '{}'::jsonb); end if;
    return (
    with x as (
        select o.id operation_id, o.occurred_on, o.comment, o.reason, p.amount, p.currency_code, p.account_id,
               a.name account_name, c.code cat, o.type, p.participant_id,
               case when c.code = 'released_on_bail' then 'bail'
                    when c.code = 'vozvrat_zaloga' then 'return'
                    when c.code = 'bail_retained' then 'retained'
                    when o.type = 'payment' and o.reason = 'Залог зачтён в оплату' then 'applied' end kind
          from fin_postings p
          join fin_operations o on o.id = p.operation_id
          join fin_accounts a on a.id = p.account_id
          left join fin_categories c on c.id = p.category_id
         where p.object_id = v_obj and not o.is_reversed and o.original_operation_id is null
    )
    select jsonb_build_object(
        'items', coalesce(jsonb_agg(jsonb_build_object(
            'operation_id', operation_id, 'kind', kind, 'occurred_on', occurred_on, 'comment', comment,
            'reason', reason, 'amount', amount, 'currency', currency_code, 'account_id', account_id,
            'account_name', account_name,
            'participant', case when participant_id is not null then fin_private_person_name(participant_id) end)
            order by occurred_on, operation_id), '[]'::jsonb),
        'held', coalesce((select jsonb_object_agg(cur, s) from (
            select currency_code cur, sum(case kind when 'bail' then amount else -amount end) s
              from x where kind in ('bail', 'return') group by currency_code) h), '{}'::jsonb))
      from x where kind is not null);
end $$;

-- Зачесть и/или удержать часть залога: сторно прихода, остаток снова «Залогом»
create or replace function fin_bail_settle(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
    v_req uuid; v_op uuid; v_apply numeric; v_retain numeric; v_payer uuid; v_why text;
    b record; v_held numeric; v_rest numeric; v_r jsonb; v_det text;
    c_bail constant uuid := (select id from fin_categories where code = 'released_on_bail');
    c_ret constant uuid := (select id from fin_categories where code = 'bail_retained');
begin
    if not fin_is_admin(fin_actor()) then
        raise exception 'forbidden' using detail = 'Залог ведёт администратор финансов';
    end if;
    perform fin_private_assert_keys(payload, array['request_id', 'operation_id', 'apply_amount', 'payer_id', 'retain_amount', 'retain_reason']);
    v_req := fin_private_get_uuid(payload, 'request_id', true);
    v_op := fin_private_get_uuid(payload, 'operation_id', true);
    v_apply := round(coalesce((payload->>'apply_amount')::numeric, 0), 2);
    v_retain := round(coalesce((payload->>'retain_amount')::numeric, 0), 2);
    v_payer := fin_private_get_uuid(payload, 'payer_id', false);
    v_why := nullif(trim(coalesce(payload->>'retain_reason', '')), '');

    select o.id, o.occurred_on, o.comment, p.account_id, p.amount, p.currency_code, p.object_id, p.payment_channel
      into b
      from fin_operations o join fin_postings p on p.operation_id = o.id
     where o.id = v_op and o.type = 'income' and not o.is_reversed and p.category_id = c_bail
       and (select count(*) from fin_postings x where x.operation_id = o.id) = 1
       for update of o;
    if not found then
        -- повтор того же запроса: операция уже сторнирована этим зачётом
        if exists (select 1 from fin_operations where id = v_op and is_reversed) then
            return jsonb_build_object('ok', true, 'result', jsonb_build_object('repeat', true));
        end if;
        raise exception 'invalid_payload' using detail = 'Это не действующий приход «Залог»';
    end if;
    if v_apply < 0 or v_retain < 0 or v_apply + v_retain <= 0 then
        raise exception 'invalid_payload' using detail = 'Укажите сумму зачёта или удержания';
    end if;
    if v_apply > 0 and (v_payer is null or not exists (select 1 from vaishnavas where id = v_payer)) then
        raise exception 'invalid_payload' using detail = 'Кому зачесть: нужен организатор';
    end if;
    if v_retain > 0 and v_why is null then
        raise exception 'invalid_payload' using detail = 'Удержание: напишите, за что';
    end if;
    select coalesce(sum(case when c.code = 'released_on_bail' then p.amount else -p.amount end), 0) into v_held
      from fin_postings p join fin_operations o on o.id = p.operation_id join fin_categories c on c.id = p.category_id
     where p.object_id = b.object_id and p.currency_code = b.currency_code and not o.is_reversed
       and o.original_operation_id is null and c.code in ('released_on_bail', 'vozvrat_zaloga');
    if v_apply + v_retain > least(b.amount, v_held) then
        raise exception 'invalid_payload' using detail = format('Больше, чем держим: остаток залога %s %s', least(b.amount, v_held), b.currency_code);
    end if;
    v_rest := b.amount - v_apply - v_retain;

    v_r := fin_create_reversal(jsonb_build_object(
        'request_id', md5(v_req::text || ':rev')::uuid, 'original_operation_id', b.id,
        'occurred_on_policy', 'same_as_original',
        'reason', 'Залог: ' || concat_ws(', ', case when v_apply > 0 then 'зачёт в оплату ' || v_apply end,
                                              case when v_retain > 0 then 'удержание ' || v_retain end)));
    if not coalesce((v_r->>'ok')::boolean, false) then
        raise exception '%', coalesce(v_r->'error'->>'code', 'internal_error') using detail = 'Залог: ' || coalesce(v_r->'error'->>'message', 'сторно не прошло');
    end if;
    if v_rest > 0 then
        v_r := fin_create_income(jsonb_build_object(
            'request_id', md5(v_req::text || ':rest')::uuid, 'occurred_on', b.occurred_on,
            'comment', b.comment, 'reason', 'Залог: остаток после зачёта/удержания',
            'rows', jsonb_build_array(jsonb_build_object('id', md5(v_req::text || ':rest-row')::uuid,
                'account_id', b.account_id, 'amount', v_rest, 'category_id', c_bail,
                'object_id', b.object_id, 'payment_channel', b.payment_channel))));
        if not coalesce((v_r->>'ok')::boolean, false) then
            raise exception '%', coalesce(v_r->'error'->>'code', 'internal_error') using detail = 'Залог: ' || coalesce(v_r->'error'->>'message', 'остаток не проведён');
        end if;
    end if;
    if v_apply > 0 then
        v_r := fin_create_payment(jsonb_build_object(
            'request_id', md5(v_req::text || ':pay')::uuid, 'occurred_on', b.occurred_on,
            'payer_contact_id', v_payer, 'comment', b.comment, 'reason', 'Залог зачтён в оплату',
            'rows', jsonb_build_array(jsonb_build_object('id', md5(v_req::text || ':pay-row')::uuid,
                'account_id', b.account_id, 'amount', v_apply, 'participant_id', v_payer,
                'object_id', b.object_id, 'participant_balance_kind', 'general',
                'payment_channel', b.payment_channel))));
        if not coalesce((v_r->>'ok')::boolean, false) then
            raise exception '%', coalesce(v_r->'error'->>'code', 'internal_error') using detail = 'Залог: ' || coalesce(v_r->'error'->>'message', 'зачёт не проведён');
        end if;
    end if;
    if v_retain > 0 then
        v_r := fin_create_income(jsonb_build_object(
            'request_id', md5(v_req::text || ':ret')::uuid, 'occurred_on', b.occurred_on,
            'comment', v_why, 'reason', 'Удержано из залога',
            'rows', jsonb_build_array(jsonb_build_object('id', md5(v_req::text || ':ret-row')::uuid,
                'account_id', b.account_id, 'amount', v_retain, 'category_id', c_ret,
                'object_id', b.object_id, 'payment_channel', b.payment_channel))));
        if not coalesce((v_r->>'ok')::boolean, false) then
            raise exception '%', coalesce(v_r->'error'->>'code', 'internal_error') using detail = 'Залог: ' || coalesce(v_r->'error'->>'message', 'удержание не проведено');
        end if;
    end if;
    return jsonb_build_object('ok', true, 'result', jsonb_build_object('applied', v_apply, 'retained', v_retain, 'rest', v_rest));
exception when others then
    get stacked diagnostics v_det = pg_exception_detail;
    return jsonb_build_object('ok', false, 'error', jsonb_build_object('code', sqlerrm, 'message', coalesce(nullif(v_det, ''), sqlerrm)));
end $$;

-- Вернуть залог: расход «Возврат залога» с объекта события, не больше остатка
create or replace function fin_bail_return(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
    v_ret uuid; v_obj uuid; v_acc uuid; v_amount numeric; v_cur text; v_held numeric; v_r jsonb; v_det text;
    c_back constant uuid := (select id from fin_categories where code = 'vozvrat_zaloga');
begin
    if not fin_is_admin(fin_actor()) then
        raise exception 'forbidden' using detail = 'Залог ведёт администратор финансов';
    end if;
    perform fin_private_assert_keys(payload, array['request_id', 'retreat_id', 'account_id', 'amount', 'occurred_on', 'comment']);
    v_ret := fin_private_get_uuid(payload, 'retreat_id', true);
    v_acc := fin_private_get_uuid(payload, 'account_id', true);
    v_amount := round(coalesce((payload->>'amount')::numeric, 0), 2);
    select id into v_obj from fin_accounting_objects where retreat_id = v_ret;
    select currency_code into v_cur from fin_accounts where id = v_acc;
    if v_obj is null or v_cur is null or v_amount <= 0 then
        raise exception 'invalid_payload' using detail = 'Нужны событие, счёт и сумма';
    end if;
    perform 1 from fin_accounting_objects where id = v_obj for update;
    select coalesce(sum(case when c.code = 'released_on_bail' then p.amount else -p.amount end), 0) into v_held
      from fin_postings p join fin_operations o on o.id = p.operation_id join fin_categories c on c.id = p.category_id
     where p.object_id = v_obj and p.currency_code = v_cur and not o.is_reversed
       and o.original_operation_id is null and c.code in ('released_on_bail', 'vozvrat_zaloga');
    if v_amount > v_held then
        raise exception 'invalid_payload' using detail = format('Больше, чем держим: остаток залога %s %s', v_held, v_cur);
    end if;
    v_r := fin_create_expense(jsonb_build_object(
        'request_id', fin_private_get_uuid(payload, 'request_id', true),
        'occurred_on', coalesce(payload->>'occurred_on', current_date::text),
        'comment', coalesce(nullif(trim(payload->>'comment'), ''), 'Возврат залога'), 'reason', 'Возврат залога',
        'rows', jsonb_build_array(jsonb_build_object('id', md5(payload->>'request_id' || ':row')::uuid,
            'account_id', v_acc, 'amount', v_amount, 'category_id', c_back, 'object_id', v_obj))));
    return v_r;
exception when others then
    get stacked diagnostics v_det = pg_exception_detail;
    return jsonb_build_object('ok', false, 'error', jsonb_build_object('code', sqlerrm, 'message', coalesce(nullif(v_det, ''), sqlerrm)));
end $$;

grant execute on function fin_bail_get(uuid), fin_bail_settle(jsonb), fin_bail_return(jsonb) to authenticated;

-- «Итоги»: залог и его возврат — не доход и не расход (удержание — доход, оно своей статьёй)
do $mig$
declare f text; d text;
begin
    foreach f in array array['fin_itogi_month_rows', 'fin_itogi_month_ops'] loop
        select pg_get_functiondef(p.oid) into d from pg_proc p where p.proname = f;
        if position($s$'Принято под сдачу','Предоплата/Аванс')$s$ in d) = 0
           or position($s$NOT IN ('Возврат участнику','Сдача участнику')$s$ in d) = 0 then
            raise exception '887: не нашёл списки исключений в %', f;
        end if;
        d := replace(d, $s$'Принято под сдачу','Предоплата/Аванс')$s$, $s$'Принято под сдачу','Предоплата/Аванс','Залог')$s$);
        d := replace(d, $s$NOT IN ('Возврат участнику','Сдача участнику')$s$, $s$NOT IN ('Возврат участнику','Сдача участнику','Возврат залога')$s$);
        execute d;
    end loop;
end $mig$;
