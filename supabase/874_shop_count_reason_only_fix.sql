-- 874: причина в инвентаризации обязательна только при «Исправить»/«Изменить» (ВГ 06.12).
-- При подсчёте и пересчёте расхождение сохраняется и без причины.

do $$
declare
    v_old text := pg_get_functiondef('public.shop_count_item'::regproc);
    v_new text;
begin
    v_new := replace(v_old,
        '        if v_разница <> 0 and v_причина is null then
            raise exception ''Есть расхождение (% → %) — напишите причину: %'', v_учёт, v_факт, v_имя;
        end if;
', '');
    if v_new = v_old then
        raise exception 'shop_count_item: не нашёл проверку причины — правка не применена';
    end if;
    execute v_new;
end $$;
