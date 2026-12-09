-- 880: снятая с продажи карточка и инвентаризация (ВГ 09.12).
-- Правило: из инвентаризации товар уходит только при нуле. Минус = недостача, плюс = излишек —
-- их надо разобрать подсчётом, а не прятать.
-- 1) В инвентаризации не показывается снятая карточка с нулём (раньше строка оставалась в
--    постоянной ведомости навсегда). Как только остаток снова не ноль — строка снова видна.
-- 2) Снять с продажи можно только при нуле: база не даёт, сообщение с остатком.
--    Удаление (875) и так только у товара без истории.

create or replace view shop_v_inventory_items as
 SELECT ii.inventory_id,
    ii.item_id,
    i.name_ru,
    i.name_en,
    i.name_hi,
    c.name_ru AS cat_ru,
    c.name_en AS cat_en,
    c.name_hi AS cat_hi,
    ii.expected_qty,
    ii.actual_qty,
    ii.reason,
    ii.at_whose_cost,
    COALESCE(st.qty, 0::numeric) AS current_qty,
    (EXISTS ( SELECT 1
           FROM shop_batches b
          WHERE b.item_id = ii.item_id AND b.owner_id IS NOT NULL AND b.qty_left > 0::numeric)) AS has_owner,
    ii.counted_at,
    COALESCE(i.photo_url, i.sample_photo_url) AS photo_url,
    ( SELECT max(COALESCE(px.counted_at, pv.applied_at)) AS max
           FROM shop_inventory_items px
             JOIN shop_inventories pv ON pv.id = px.inventory_id
          WHERE px.item_id = ii.item_id AND pv.status = 'applied'::text AND px.actual_qty IS NOT NULL) AS last_counted_at,
    ii.applied_at
   FROM shop_inventory_items ii
     JOIN shop_items i ON i.id = ii.item_id
     LEFT JOIN shop_categories c ON c.id = i.category_id
     LEFT JOIN shop_v_stock st ON st.item_id = ii.item_id
  WHERE shop_can_view()
    AND (i.is_active OR COALESCE(st.qty, 0::numeric) <> 0::numeric);

create or replace function shop_items_withdraw_only_at_zero()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
    v_qty numeric;
begin
    if old.is_active and not new.is_active then
        select coalesce(qty, 0) into v_qty from shop_v_stock where item_id = new.id;
        if coalesce(v_qty, 0) <> 0 then
            raise exception 'Снять с продажи можно только при нулевом остатке: в учёте %. Сначала пересчитайте товар в инвентаризации.',
                trim_scale(v_qty);
        end if;
    end if;
    return new;
end $$;

drop trigger if exists shop_items_withdraw_only_at_zero on shop_items;
create trigger shop_items_withdraw_only_at_zero
    before update of is_active on shop_items
    for each row execute function shop_items_withdraw_only_at_zero();
