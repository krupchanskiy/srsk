-- 875: «Удалить» в карточке товара (ВГ 06.12) — для карточки, заведённой по ошибке.
-- Удаляется только товар без истории: ни прихода, ни партий, ни продаж, ни возвратов
-- владельцу, ни списаний, ни подсчётов. Пустая строка в открытой ведомости
-- (её создаёт сама ведомость) удаляется вместе с товаром. Есть история — отказ:
-- такой товар снимают с продажи, иначе пропадут продажи и остатки.

create or replace function public.shop_delete_item(p_item uuid)
 returns void
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
    v_имя text;
    v_где text;
begin
    if not abk_current_user_has_permission('shop_receive') then
        raise exception 'Удалять товары может тот, кто ведёт каталог' using errcode = '42501';
    end if;
    select name_ru into v_имя from shop_items where id = p_item for update;
    if v_имя is null then raise exception 'Товар не найден — обновите страницу'; end if;

    v_где := concat_ws(', ',
        case when exists (select 1 from shop_receipt_items where item_id = p_item) then 'приход' end,
        case when exists (select 1 from shop_batches where item_id = p_item) then 'остатки на полке' end,
        case when exists (select 1 from shop_sale_items where item_id = p_item) then 'продажи' end,
        case when exists (select 1 from shop_owner_returns where item_id = p_item) then 'возврат владельцу' end,
        case when exists (select 1 from shop_writeoffs where item_id = p_item) then 'списания' end,
        case when exists (select 1 from shop_inventory_log where item_id = p_item)
               or exists (select 1 from shop_inventory_items
                           where item_id = p_item and (actual_qty is not null or applied_at is not null))
             then 'инвентаризация' end);
    if v_где <> '' then
        raise exception 'У товара «%» есть история (%) — удалить нельзя, снимите его с продажи', v_имя, v_где;
    end if;

    delete from shop_inventory_items where item_id = p_item;
    delete from shop_items where id = p_item;
end $function$;

revoke all on function public.shop_delete_item(uuid) from public, anon;
grant execute on function public.shop_delete_item(uuid) to authenticated;

insert into translations (key, ru, en, hi) values
    ('shop_delete_item', 'Удалить', 'Delete', 'हटाएँ'),
    ('shop_delete_item_confirm', 'Удалить товар «%s» насовсем? Это для карточки, заведённой по ошибке.',
     'Delete item “%s” permanently? This is for a card created by mistake.',
     'सामान «%s» हमेशा के लिए हटाएँ? यह गलती से बने कार्ड के लिए है।'),
    ('shop_item_deleted', 'Товар удалён', 'Item deleted', 'सामान हटाया गया')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi;
