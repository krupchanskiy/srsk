-- 879: отдельная категория «Стикеры» в магазине (ВГ 09.12): все 15 стикеров
-- (12 в продаже и 3 старых снятых) переносятся из «Сувениров». Встаёт сразу после них (sort_order 75).
do $$
declare
    v_кат uuid;
    v_n   integer;
begin
    insert into shop_categories (name_ru, name_en, name_hi, sort_order)
    values ('Стикеры', 'Stickers', 'स्टिकर', 75)
    returning id into v_кат;

    update shop_items set category_id = v_кат, updated_at = now()
     where name_ru ~* '^стикер'
       and category_id = (select id from shop_categories where name_ru = 'Сувениры');
    get diagnostics v_n = row_count;
    if v_n <> 15 then
        raise exception 'Ожидалось 15 стикеров, нашлось % — проверьте список', v_n;
    end if;
end $$;
