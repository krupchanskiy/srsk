-- 1012: страница «Тарифы» в Управлении (ВГ, 29.12.2026): номера, доп. кровать, прасад, купон.
-- Меняют только суперпользователи; прежнее окно в «Гостях без события» убрано.
alter table fin_stay_tariffs add column if not exists coupon_price numeric(12,2) check (coupon_price >= 0);
comment on column fin_stay_tariffs.coupon_price is 'Купон на обед, ₹. Справочная цена: продажи вносятся суммой';

create or replace function public.fin_set_stay_tariffs(payload jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
    v_actor uuid; v_detail text; v_row fin_stay_tariffs%rowtype; v_last fin_stay_tariffs%rowtype;
    v_extra numeric; v_coupon numeric; v_date date;
    r jsonb; v_sid uuid; v_price numeric; v_cur numeric; v_has boolean;
begin
    v_actor := fin_actor();
    if not public.is_superuser(v_actor) then
        raise exception 'forbidden' using detail = 'Тарифы меняет только суперпользователь';
    end if;
    perform fin_private_assert_keys(payload,
        array['effective_date', 'room2_price', 'room4_price', 'breakfast_price', 'lunch_price', 'extra_bed_price', 'coupon_price', 'room_prices']);
    v_date := fin_private_get_date(payload, 'effective_date', true);
    -- не присланное остаётся как было
    select * into v_last from fin_stay_tariffs where effective_date <= v_date order by effective_date desc limit 1;
    v_extra := coalesce(fin_private_get_money(payload, 'extra_bed_price', false), v_last.extra_bed_price);
    v_coupon := coalesce(fin_private_get_money(payload, 'coupon_price', false), v_last.coupon_price);
    insert into fin_stay_tariffs (effective_date, breakfast_price, lunch_price, extra_bed_price, coupon_price, created_by)
    values (v_date,
            fin_private_get_money(payload, 'breakfast_price', true),
            fin_private_get_money(payload, 'lunch_price', true),
            v_extra, v_coupon, v_actor)
    on conflict (effective_date) do update
       set breakfast_price = excluded.breakfast_price, lunch_price = excluded.lunch_price,
           extra_bed_price = excluded.extra_bed_price, coupon_price = excluded.coupon_price,
           created_by = excluded.created_by, created_at = now()
    returning * into v_row;

    if jsonb_typeof(payload->'room_prices') = 'array' then
        for r in select x from jsonb_array_elements(payload->'room_prices') x loop
            perform fin_private_assert_keys(r, array['service_id', 'price']);
            v_sid := fin_private_get_uuid(r, 'service_id', true);
            if not exists (select 1 from crm_services where id = v_sid and category = 'accommodation') then
                raise exception 'invalid_payload' using detail = 'Номер (услуга) не найден';
            end if;
            v_price := nullif(r->>'price', '')::numeric;
            if v_price is not null and v_price < 0 then
                raise exception 'invalid_payload' using detail = 'Цена номера не может быть отрицательной';
            end if;
            select true, x.price into v_has, v_cur from fin_stay_room_prices x
             where x.service_id = v_sid and x.effective_date <= v_date
             order by x.effective_date desc limit 1;
            continue when coalesce(v_has, false) and v_cur is not distinct from v_price;
            continue when not coalesce(v_has, false) and v_price is null;
            insert into fin_stay_room_prices (effective_date, service_id, price, created_by)
            values (v_date, v_sid, round(v_price, 2), v_actor)
            on conflict (effective_date, service_id) do update
               set price = excluded.price, created_by = excluded.created_by, created_at = now();
        end loop;
    end if;
    return jsonb_build_object('ok', true, 'result', to_jsonb(v_row), 'warnings', '[]'::jsonb);
exception when others then
    get stacked diagnostics v_detail = pg_exception_detail;
    if sqlerrm ~ '^[a-z_]{3,60}$' then
        return jsonb_build_object('ok', false, 'error', jsonb_build_object('code', sqlerrm, 'message', coalesce(nullif(v_detail, ''), sqlerrm)));
    end if;
    return jsonb_build_object('ok', false, 'error', jsonb_build_object('code', 'internal_error', 'message', sqlerrm));
end;
$function$;

create or replace function public.fin_get_stay_tariffs(p_on date default current_date)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
begin
    if not fin_can_read_all() then
        raise exception 'forbidden' using detail = 'Недостаточно прав';
    end if;
    return jsonb_build_object(
        'current', (select to_jsonb(t) from fin_stay_tariffs t
                     where t.effective_date <= p_on order by t.effective_date desc limit 1),
        'history', coalesce((select jsonb_agg(to_jsonb(t) || jsonb_build_object('author',
                                (select coalesce(v.spiritual_name, v.first_name) from vaishnavas v where v.user_id = t.created_by limit 1))
                                order by t.effective_date desc)
                               from fin_stay_tariffs t), '[]'::jsonb),
        'room_history', coalesce((select jsonb_agg(jsonb_build_object('service_id', x.service_id, 'price', x.price,
                                'effective_date', x.effective_date, 'created_at', x.created_at, 'author',
                                (select coalesce(v.spiritual_name, v.first_name) from vaishnavas v where v.user_id = x.created_by limit 1))
                                order by x.effective_date desc)
                               from fin_stay_room_prices x), '[]'::jsonb),
        'rooms', coalesce((
            select jsonb_agg(jsonb_build_object(
                'service_id', s.id, 'code', s.code, 'name', s.name_ru,
                'building_id', s.building_id, 'building', b.name_ru,
                'capacity', s.room_capacity, 'pattern', s.room_number_pattern,
                'price', p.price, 'from', p.effective_date)
                order by b.sort_order, b.name_ru, s.room_capacity, s.sort_order)
              from crm_services s
              join buildings b on b.id = s.building_id and not coalesce(b.is_temporary, false)
              left join lateral (select x.price, x.effective_date from fin_stay_room_prices x
                                  where x.service_id = s.id and x.effective_date <= p_on
                                  order by x.effective_date desc limit 1) p on true
             where s.category = 'accommodation' and s.is_active and s.room_capacity is not null), '[]'::jsonb));
end;
$function$;

insert into translations (key, ru, en, hi) values
    ('nav_stay_tariffs', 'Тарифы', 'Rates', 'दरें')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi;
