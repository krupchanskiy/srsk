-- 864: касса магазина — мелкие и старые купюры $ и € по пониженному курсу (ВГ 05.12).
-- Курс мелких/старых = основной курс казначея минус 2 ₹. В одном чеке можно принять
-- и обычные, и мелкие/старые купюры сразу. В ящике смены валюта лежит целиком
-- (paid_amount = обычные + мелкие), поэтому пересменка и сдача кассы не меняются;
-- paid_small и small_rate — для отчёта, сколько пришло мелкими и по какому курсу.
-- Сдача по-прежнему рупиями, вниз до 50 ₹ (с доплатой рупиями — до 10 ₹).

alter table shop_sales
    add column if not exists paid_small numeric not null default 0,
    add column if not exists small_rate numeric;

comment on column shop_sales.paid_small is 'Сколько из paid_amount получено мелкими/старыми купюрами (в валюте чека)';
comment on column shop_sales.small_rate is 'Курс, по которому засчитаны мелкие/старые купюры (основной − 2 ₹)';

-- одно место для «минус 2 ₹»: менять здесь
create or replace function public.shop_small_notes_discount()
 returns numeric
 language sql
 immutable
as $$ select 2::numeric $$;

grant execute on function public.shop_small_notes_discount() to authenticated;

CREATE OR REPLACE FUNCTION public.shop_post_sale(payload jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
    v_sale_id    uuid;
    v_shift_id   uuid;
    v_currency   text := coalesce(payload->>'currency', 'INR');
    v_rate       numeric;
    v_discount   numeric := coalesce((payload#>>'{discount,amount}')::numeric, 0);
    v_reason     text := nullif(trim(coalesce(payload#>>'{discount,reason}', '')), '');
    v_donation   numeric := coalesce((payload#>>'{donation,amount}')::numeric, 0);
    v_goal       uuid := nullif(payload#>>'{donation,goal_id}', '')::uuid;
    v_buyer      uuid := nullif(payload->>'buyer_id', '')::uuid;
    v_client_uid text := nullif(payload->>'client_uid', '');
    v_статус     text;
    v_позиция    jsonb;
    v_item       shop_items%rowtype;
    v_надо       numeric;
    v_партия     record;
    v_взять      numeric;
    v_товары     numeric := 0;
    v_итого      numeric;
    v_к_оплате   numeric;
    v_shortfall  uuid;
    v_получено   numeric := nullif(payload->>'tendered', '')::numeric;
    v_мелкие     numeric := coalesce(nullif(payload->>'tendered_small', '')::numeric, 0);
    v_курс_м     numeric;
    v_в_рупиях   numeric;
    v_нужно_р    numeric;
    v_сдача_р    numeric := 0;
    v_в_ящике    numeric;
    v_доплата    numeric := coalesce(nullif(payload->>'extra_inr', '')::numeric, 0);
begin
    if not abk_current_user_has_permission('shop_sell') then
        raise exception 'Нет права на продажу' using errcode = '42501';
    end if;

    if v_client_uid is not null then
        select id, status into v_sale_id, v_статус from shop_sales where client_uid = v_client_uid;
        if v_sale_id is not null then
            if v_статус = 'cancelled' then
                raise exception 'Этот чек был отменён — пробейте заново';
            end if;
            return v_sale_id;
        end if;
    end if;

    if not exists (select 1 from fin_currencies where code = v_currency and is_active) then
        raise exception 'Неизвестная валюта: %', v_currency;
    end if;
    v_rate := shop_current_rate(v_currency);
    if v_rate is null then
        raise exception 'Курс для % не задан — попросите казначея внести курс', v_currency;
    end if;

    if v_discount < 0 then raise exception 'Скидка не может быть отрицательной'; end if;
    if v_discount > 0 and v_reason is null then
        raise exception 'Укажите причину скидки — она попадёт в отчёт';
    end if;
    if v_donation < 0 then raise exception 'Пожертвование не может быть отрицательным'; end if;
    if v_доплата < 0 then raise exception 'Доплата рупиями не может быть отрицательной'; end if;
    if v_доплата > 0 and v_currency = 'INR' then
        raise exception 'Доплата рупиями бывает только к оплате валютой';
    end if;
    if v_мелкие < 0 then raise exception 'Мелкие купюры не могут быть отрицательными'; end if;
    if v_мелкие > 0 and v_currency not in ('USD', 'EUR') then
        raise exception 'Мелкие и старые купюры принимаются только в $ и €';
    end if;
    if v_donation > 0 and v_goal is null then
        raise exception 'Выберите, на что пожертвование';
    end if;
    if v_buyer is not null and not exists (select 1 from vaishnavas where id = v_buyer) then
        raise exception 'Покупатель не найден в справочнике людей';
    end if;

    v_shift_id := nullif(payload->>'shift_id', '')::uuid;
    if v_shift_id is null then
        select id into v_shift_id from shop_shifts where status = 'open' order by opened_at desc limit 1;
        if v_shift_id is null then
            raise exception 'Нет открытой смены — откройте смену, прежде чем продавать';
        end if;
    elsif not exists (select 1 from shop_shifts where id = v_shift_id) then
        raise exception 'Смена не найдена — обновите страницу';
    end if;
    perform 1 from shop_shifts where id = v_shift_id for share;
    if not exists (select 1 from shop_shifts where id = v_shift_id and status = 'open') then
        raise exception 'Смена закрыта — продажу провести нельзя';
    end if;

    if jsonb_typeof(coalesce(payload->'items', '[]'::jsonb)) <> 'array' then
        raise exception 'Список товаров пришёл в неправильном виде — обновите страницу';
    end if;
    if jsonb_array_length(coalesce(payload->'items', '[]'::jsonb)) = 0 and v_donation <= 0 then
        raise exception 'Пустой чек';
    end if;

    begin
    insert into shop_sales (shift_id, seller_id, buyer_id, currency_code, rate_used,
                            items_total, discount_amount, discount_reason,
                            donation_amount, donation_goal_id, paid_amount, client_uid)
    values (v_shift_id, auth.uid(), v_buyer, v_currency, v_rate,
            0, v_discount, v_reason, v_donation, v_goal, 0, v_client_uid)
    returning id into v_sale_id;
    exception when unique_violation then
        -- тот же чек уже провела параллельная попытка — это не отказ
        select id into v_sale_id from shop_sales where client_uid = v_client_uid;
        if v_sale_id is null then raise; end if;
        return v_sale_id;
    end;

    for v_позиция in select * from jsonb_array_elements(coalesce(payload->'items', '[]'::jsonb))
    loop
        select * into v_item from shop_items where id = (v_позиция->>'item_id')::uuid;
        if not found then
            raise exception 'Товара нет в справочнике — обновите список товаров';
        end if;
        if not v_item.is_active then
            raise exception 'Товар «%» снят с продажи', v_item.name_ru;
        end if;

        v_надо := (v_позиция->>'qty')::numeric;
        if v_надо is null or v_надо <= 0 then
            raise exception 'Укажите количество больше нуля';
        end if;
        if v_надо > 100000 then
            raise exception 'Слишком большое количество: % — проверьте, не опечатка ли', v_надо;
        end if;
        v_товары := v_товары + v_item.price * v_надо;

        for v_партия in
            select id, owner_id, cost_price, qty_left
            from shop_batches
            where item_id = v_item.id and qty_left > 0
            order by received_on, created_at
            for update
        loop
            exit when v_надо <= 0;
            v_взять := least(v_надо, v_партия.qty_left);
            insert into shop_sale_items (sale_id, item_id, batch_id, owner_id, qty, price, cost_price)
            values (v_sale_id, v_item.id, v_партия.id, v_партия.owner_id, v_взять,
                    v_item.price, v_партия.cost_price);
            update shop_batches set qty_left = qty_left - v_взять where id = v_партия.id;
            v_надо := v_надо - v_взять;
        end loop;

        if v_надо > 0 then
            select id into v_shortfall from shop_batches
            where item_id = v_item.id and origin = 'shortfall' limit 1;
            if v_shortfall is null then
                insert into shop_batches (item_id, qty_received, qty_left, origin, received_on)
                values (v_item.id, 0, 0, 'shortfall', current_date)
                returning id into v_shortfall;
            end if;
            insert into shop_sale_items (sale_id, item_id, batch_id, owner_id, qty, price, cost_price)
            values (v_sale_id, v_item.id, v_shortfall, null, v_надо, v_item.price, null);
            update shop_batches set qty_left = qty_left - v_надо where id = v_shortfall;
            v_надо := 0;
        end if;
    end loop;

    if v_discount > v_товары then
        raise exception 'Скидка больше суммы чека';
    end if;

    v_итого := v_товары - v_discount;
    v_к_оплате := ceil(v_итого / v_rate / shop_round_step(v_currency)) * shop_round_step(v_currency);

    -- оплата валютой: всё полученное остаётся в ящике в валюте, сдача — рупиями
    -- по общему курсу, округлённая вниз до 50 ₹ (ВГ 15.11).
    -- Мелкие/старые купюры засчитываются по курсу на 2 ₹ ниже (ВГ 05.12).
    if v_currency <> 'INR' and (v_получено is not null or v_мелкие > 0) then
        v_получено := coalesce(v_получено, 0);
        v_курс_м := case when v_мелкие > 0 then v_rate - shop_small_notes_discount() end;
        if v_курс_м is not null and v_курс_м <= 0 then
            raise exception 'Курс для мелких купюр получился не больше нуля — проверьте курс %', v_currency;
        end if;
        v_в_рупиях := v_получено * v_rate + v_мелкие * coalesce(v_курс_м, 0) + v_доплата;
        v_нужно_р := v_итого + v_donation * v_rate;
        if v_в_рупиях < v_нужно_р - 0.005 then
            raise exception 'Не хватает: получено % % (из них мелкими %) и ₹% (всего ₹%), а к оплате ₹%',
                v_получено + v_мелкие, v_currency, v_мелкие, v_доплата, round(v_в_рупиях), round(v_нужно_р);
        end if;
        -- с доплатой рупиями сдача точнее — до 10 ₹, иначе до 50 ₹
        v_сдача_р := greatest(floor(round(v_в_рупиях - v_нужно_р, 2)
                     / case when v_доплата > 0 then 10 else 50 end)
                     * case when v_доплата > 0 then 10 else 50 end, 0);
        -- сдача выдаётся из рупий этой смены: больше, чем лежит в ящике, не выдать
        select coalesce(sum(expected), 0) into v_в_ящике
          from shop_shift_expected(v_shift_id) where currency_code = 'INR';
        if v_сдача_р > v_в_ящике + v_доплата then
            raise exception 'Сдача ₹% рупиями, а в ящике смены только ₹%. Попросите размен у казначея',
                v_сдача_р, round(v_в_ящике);
        end if;
        update shop_sales set items_total = v_итого, paid_amount = v_получено + v_мелкие,
                              paid_small = v_мелкие, small_rate = v_курс_м,
                              change_inr = v_сдача_р, extra_inr = v_доплата
         where id = v_sale_id;
        return v_sale_id;
    end if;

    update shop_sales set items_total = v_итого, paid_amount = v_к_оплате + v_donation
     where id = v_sale_id;

    return v_sale_id;
end $function$;

insert into translations (key, ru, en, hi) values
    ('shop_small_notes', 'Мелкие / старые купюры', 'Small / old notes', 'छोटे / पुराने नोट'),
    ('shop_small_notes_add', '+ Мелкие / старые купюры', '+ Small / old notes', '+ छोटे / पुराने नोट'),
    ('shop_small_rate', 'курс', 'rate', 'दर')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi;

-- Возврат: мелкие купюры засчитаны дешевле — и вернуть их надо по тому же курсу,
-- иначе возврат отдаст больше, чем покупатель реально заплатил
do $$
declare
    v_old text := pg_get_functiondef('public.shop_return_sale'::regproc);
    v_new text;
begin
    v_new := replace(v_old,
        'v_товарная := v_sale.paid_amount - v_sale.donation_amount
                  + (coalesce(v_sale.extra_inr, 0) - coalesce(v_sale.change_inr, 0))
                    / nullif(v_sale.rate_used, 0);',
        'v_товарная := v_sale.paid_amount - v_sale.donation_amount
                  - coalesce(v_sale.paid_small, 0)
                    * (v_sale.rate_used - coalesce(v_sale.small_rate, v_sale.rate_used))
                    / nullif(v_sale.rate_used, 0)
                  + (coalesce(v_sale.extra_inr, 0) - coalesce(v_sale.change_inr, 0))
                    / nullif(v_sale.rate_used, 0);');
    if v_new = v_old then
        raise exception 'shop_return_sale: не нашёл строку расчёта v_товарная — правка не применена';
    end if;
    execute v_new;
end $$;
