-- 870: отдельная категория «Благовония» в магазине (ВГ 06.12): все 15 благовоний
-- переносятся из «Для алтаря». Встаёт сразу после «Для алтаря» (sort_order 25).
do $$
declare
    v_кат uuid;
    v_n   integer;
begin
    insert into shop_categories (name_ru, name_en, name_hi, sort_order)
    values ('Благовония', 'Incense', 'अगरबत्ती', 25)
    returning id into v_кат;

    update shop_items set category_id = v_кат, updated_at = now()
     where name_ru ~* '^благовони'
       and category_id = (select id from shop_categories where name_ru = 'Для алтаря');
    get diagnostics v_n = row_count;
    if v_n <> 15 then
        raise exception 'Ожидалось 15 благовоний, нашлось % — проверьте список', v_n;
    end if;
end $$;
