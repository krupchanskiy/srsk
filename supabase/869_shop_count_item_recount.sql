-- 869: «Пересчитать» сохранённый товар (ВГ 06.12). Повторный подсчёт через дни/недели —
-- новый подсчёт против учёта (за это время шли продажи), а не исправление прошлого:
-- payload.recount = true → разница с тем, что сейчас в учёте. «Исправить» — как в 868.

do $$
declare
    v_old text := pg_get_functiondef('public.shop_count_item'::regproc);
    v_new text;
begin
    v_new := replace(v_old,
        'v_исправ := v_стр.applied_at is not null;',
        'v_исправ := v_стр.applied_at is not null
                 and not coalesce((payload->>''recount'')::boolean, false);');
    if v_new = v_old then
        raise exception 'shop_count_item: не нашёл строку v_исправ — правка не применена';
    end if;
    execute v_new;
end $$;

insert into translations (key, ru, en, hi) values
    ('shop_recount', 'Пересчитать', 'Recount', 'फिर से गिनें'),
    ('shop_never_counted', 'ещё не пересчитывали — пора', 'never counted — due', 'अभी तक नहीं गिना — समय है'),
    ('shop_count_due', 'пора пересчитать', 'recount due', 'फिर से गिनने का समय'),
    ('shop_days_ago', 'дн. назад', 'days ago', 'दिन पहले')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi;
