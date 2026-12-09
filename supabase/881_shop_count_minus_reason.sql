-- 881: минус в учёте закрывается подсчётом только с причиной (ВГ 09.12).
-- Минус = продано больше, чем принято (пробные продажи, продажа по старой карточке и т.п.).
-- Продавец пишет, откуда минус; подсчёт и причина остаются в журнале (shop_inventory_log),
-- карточка с нулём уходит из инвентаризации (880) и её можно снять с продажи.

do $$
declare
    v_old text := pg_get_functiondef('public.shop_count_item'::regproc);
    v_new text;
begin
    v_new := replace(v_old,
'        v_было := v_учёт;
        v_разница := v_факт - v_учёт;
    end if;
', '        v_было := v_учёт;
        v_разница := v_факт - v_учёт;
        if v_учёт < 0 and v_разница <> 0 and v_причина is null then
            raise exception ''В учёте минус (%) — напишите, откуда он: %'', trim_scale(v_учёт), v_имя;
        end if;
    end if;
');
    if v_new = v_old then
        raise exception 'shop_count_item: не нашёл место для проверки минуса — правка не применена';
    end if;
    execute v_new;
end $$;
