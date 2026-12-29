-- 1011: общая цена питания для наших ретритов (ВГ, 29.12.2026)
-- Нет цены питания в прайсе ретрита — берём общий тариф (fin_stay_tariffs: завтрак 300, обед 450),
-- а не пропускаем питание. Цена дня есть, но не разделена на завтрак и обед, — делим её в той же
-- пропорции. В валюту — по курсу ретрита, своего нет — по общему; у уже начисленного питания курс
-- берём на день начисления, чтобы каждый новый общий курс не давал «Расчёт изменился».
-- Ретриты прежней системы расчёта (Сева) не трогаем.
do $mig$
declare
    f text := pg_get_functiondef('public.crm_calc_participation(uuid)'::regprocedure);
    было text;
    стало text;
    i int;
    пары text[] := array[
-- 1. переменные
$a$    по_приёмам boolean := false;
begin$a$,
$b$    по_приёмам boolean := false;
    -- общая цена питания (1011)
    v_tar record; v_obj uuid; v_legacy boolean; v_on date; v_k_rate numeric; v_unit numeric; v_part numeric;
    v_common boolean := false;
begin$b$,
-- 2. цены
$a$     where p.retreat_id = d.retreat_id and s.code = 'meal_lunch' limit 1;
$a$,
$b$     where p.retreat_id = d.retreat_id and s.code = 'meal_lunch' limit 1;

    -- 1011: чего нет в прайсе — по общей цене питания
    select id, coalesce(legacy_inr_settlement, false) into v_obj, v_legacy
      from fin_accounting_objects where retreat_id = d.retreat_id;
    select breakfast_price as b, lunch_price as l into v_tar from fin_stay_tariffs
     where effective_date <= current_date order by effective_date desc limit 1;
    if not coalesce(v_legacy, false) and v_tar.b + v_tar.l > 0 then
        v_part := v_tar.b / (v_tar.b + v_tar.l);
        if v_day.id is null then
            v_common := true;
            select max(c.created_at)::date into v_on from fin_charges c
             where c.participant_id = d.vaishnava_id and c.retreat_id = d.retreat_id and c.kind = 'meals'
               and c.creation_reason = 'crm_auto' and not c.is_cancelled;
            v_day.id := d.id;   -- признак «цена есть»
        end if;
        foreach cur in array curs loop
            if v_common then
                begin
                    v_k_rate := fin_private_retreat_rate(cur, v_obj, coalesce(v_on, current_date));
                    v_unit := round((v_tar.b + v_tar.l) / v_k_rate, 2);
                exception when others then
                    v_unit := null;   -- нет курса — в этой валюте не считаем
                end;
            else
                v_unit := round(case cur when 'INR' then v_day.price when 'RUB' then v_day.price_rub
                                         when 'USD' then v_day.price_usd else v_day.price_eur end / дни_ретрита, 2);
            end if;
            case cur
                when 'INR' then
                    if v_common then v_day.price := v_unit * дни_ретрита; end if;
                    v_bf.price := coalesce(v_bf.price, round(v_unit * v_part, 2));
                    v_ln.price := coalesce(v_ln.price, greatest(v_unit - v_bf.price, 0));
                when 'RUB' then
                    if v_common then v_day.price_rub := v_unit * дни_ретрита; end if;
                    v_bf.price_rub := coalesce(v_bf.price_rub, round(v_unit * v_part, 2));
                    v_ln.price_rub := coalesce(v_ln.price_rub, greatest(v_unit - v_bf.price_rub, 0));
                when 'USD' then
                    if v_common then v_day.price_usd := v_unit * дни_ретрита; end if;
                    v_bf.price_usd := coalesce(v_bf.price_usd, round(v_unit * v_part, 2));
                    v_ln.price_usd := coalesce(v_ln.price_usd, greatest(v_unit - v_bf.price_usd, 0));
                else
                    if v_common then v_day.price_eur := v_unit * дни_ретрита; end if;
                    v_bf.price_eur := coalesce(v_bf.price_eur, round(v_unit * v_part, 2));
                    v_ln.price_eur := coalesce(v_ln.price_eur, greatest(v_unit - v_bf.price_eur, 0));
            end case;
        end loop;
        v_bf.id := coalesce(v_bf.id, d.id);
        v_ln.id := coalesce(v_ln.id, d.id);
    end if;
$b$,
-- 3. пометка в расчёте
$a$    for v_block in select unnest(array['org_fee', 'accommodation', 'meals']) loop
        declare$a$,
$b$    if v_common and (days_in + days_out + eb_in + eb_out + el_in + el_out) > 0 then
        meal_note := concat_ws(' · ', meal_note, 'по общей цене');
    end if;

    for v_block in select unnest(array['org_fee', 'accommodation', 'meals']) loop
        declare$b$,
$a$                'by_meals', case when v_block = 'meals' then по_приёмам end,$a$,
$b$                'by_meals', case when v_block = 'meals' then по_приёмам end,
                'common_price', case when v_block = 'meals' and v_common then true end,$b$
    ];
begin
    for i in 1..array_length(пары, 1) / 2 loop
        было := пары[i * 2 - 1]; стало := пары[i * 2];
        if (length(f) - length(replace(f, было, ''))) / length(было) <> 1 then
            raise exception '1011: место правки % найдено не один раз', i;
        end if;
        f := replace(f, было, стало);
    end loop;
    execute f;
end
$mig$;
