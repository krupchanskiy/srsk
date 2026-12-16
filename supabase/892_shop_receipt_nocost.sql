-- 892: приход товара «Без цены закупки» (ВГ 16.12).
-- Свой товар ШРСК любой категории (книги, стикеры, маски…), у которого нет
-- исходной закупочной цены: владельца нет, долга при продаже нет, себестоимость
-- неизвестна (cost_price = null) — как у выпуска Мастерской, но не только для мурти.

alter table shop_receipts drop constraint shop_receipts_kind_check;
alter table shop_receipts add constraint shop_receipts_kind_check
    check (kind = any (array['consignment', 'own', 'purchase', 'nocost']));

alter table shop_receipts drop constraint shop_receipts_check;
alter table shop_receipts add constraint shop_receipts_check
    check ((kind = 'consignment' and owner_id is not null)
        or (kind in ('own', 'purchase', 'nocost') and owner_id is null));

create or replace function public.shop_receive_goods(payload jsonb)
 returns uuid
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
    v_receipt uuid;
    v_kind    text := coalesce(payload->>'kind', 'consignment');
    v_owner   uuid := nullif(payload->>'owner_id', '')::uuid;
    v_supplier uuid := nullif(payload->>'supplier_id', '')::uuid;
    v_date    date := coalesce((payload->>'received_on')::date, current_date);
    v_стр     jsonb;
    v_item    uuid;
    v_qty     numeric;
    v_cost    numeric;
    v_прайс   numeric;
    v_скидка  numeric;
    v_цена    numeric;
    v_погашено numeric;
begin
    if not abk_current_user_has_permission('shop_receive') then
        raise exception 'Нет права на приём товара' using errcode = '42501';
    end if;

    if v_kind not in ('consignment', 'own', 'purchase', 'nocost') then
        raise exception 'Неизвестный вид поступления: %', v_kind;
    end if;
    if v_kind <> 'purchase' then v_supplier := null; end if;   -- поставщик — только у закупки
    if v_kind in ('own', 'purchase', 'nocost') then
        v_owner := null;
    elsif v_owner is null then
        raise exception 'Не указан владелец товара';
    end if;

    insert into shop_receipts (kind, owner_id, supplier_id, received_on, note, created_by)
    values (v_kind, v_owner, v_supplier, v_date, payload->>'note', auth.uid())
    returning id into v_receipt;

    for v_стр in select * from jsonb_array_elements(coalesce(payload->'items', '[]'::jsonb))
    loop
        v_item   := (v_стр->>'item_id')::uuid;
        v_qty    := (v_стр->>'qty')::numeric;
        v_cost   := nullif(v_стр->>'cost_price', '')::numeric;
        v_прайс  := null;
        v_скидка := null;
        v_цена   := nullif(v_стр->>'price', '')::numeric;

        if v_qty is null or v_qty <= 0 then
            raise exception 'Некорректное количество в строке приёмки';
        end if;

        if v_kind = 'purchase' then
            v_прайс  := nullif(v_стр->>'list_price', '')::numeric;
            v_скидка := coalesce(nullif(v_стр->>'discount_pct', '')::numeric, 0);
            if v_прайс is null or v_прайс <= 0 then
                raise exception 'Не указана цена закупки';
            end if;
            if v_скидка < 0 or v_скидка >= 100 then
                raise exception 'Скидка поставщика — от 0 до 99%%';
            end if;
            v_cost := round(v_прайс * (1 - v_скидка / 100), 2);
        elsif v_kind = 'consignment' then
            if v_cost is null or v_cost < 0 then
                raise exception 'Не указана цена расчёта с владельцем';
            end if;
        else
            v_cost := null;   -- выпуск Мастерской и «без цены закупки»: себестоимость неизвестна
        end if;

        if v_цена is not null then
            if v_цена <= 0 then raise exception 'Цена продажи должна быть больше нуля'; end if;
            update shop_items set price = v_цена where id = v_item and price is distinct from v_цена;
        end if;

        insert into shop_receipt_items (receipt_id, item_id, qty, cost_price, list_price, discount_pct)
        values (v_receipt, v_item, v_qty, v_cost, v_прайс, nullif(v_скидка, 0));

        v_погашено := case when v_owner is not null
                           then shop_settle_shortfall(v_item, v_owner, v_cost, v_qty)
                           else 0 end;

        if v_qty - v_погашено > 0 then
            insert into shop_batches (item_id, receipt_id, owner_id, qty_received, qty_left,
                                      cost_price, received_on, origin)
            values (v_item, v_receipt, v_owner, v_qty - v_погашено, v_qty - v_погашено,
                    v_cost, v_date, 'receipt');
        end if;
    end loop;

    if not exists (select 1 from shop_receipt_items where receipt_id = v_receipt) then
        raise exception 'Пустая приёмка';
    end if;

    return v_receipt;
end $function$;
