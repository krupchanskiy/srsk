-- 877: новые товары не попадали в инвентаризацию (ВГ 09.12, «Стикер L "Радха"»).
-- Ведомость (draft) теперь постоянная (868) и заполнялась один раз при создании —
-- всё, что завели позже, в ней не было: 46 активных товаров.
-- Триггер: новый товар или снова «В продаже» → строка в открытой ведомости.
-- Плюс разовое добавление недостающих по тому же правилу, что в shop_create_inventory.

create or replace function shop_items_to_open_inventory()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
begin
    if new.is_active and (tg_op = 'INSERT' or not old.is_active) then
        insert into shop_inventory_items (inventory_id, item_id, expected_qty)
        select v.id, new.id, coalesce((select qty from shop_v_stock where item_id = new.id), 0)
          from shop_inventories v
         where v.status = 'draft'
           and not exists (select 1 from shop_inventory_items x
                            where x.inventory_id = v.id and x.item_id = new.id);
    end if;
    return new;
end $$;

drop trigger if exists shop_items_to_open_inventory on shop_items;
create trigger shop_items_to_open_inventory
    after insert or update of is_active on shop_items
    for each row execute function shop_items_to_open_inventory();

insert into shop_inventory_items (inventory_id, item_id, expected_qty)
select v.id, i.id, coalesce(s.qty, 0)
  from shop_inventories v
  cross join shop_items i
  left join shop_v_stock s on s.item_id = i.id
 where v.status = 'draft'
   and (i.is_active or coalesce(s.qty, 0) <> 0)
   and not exists (select 1 from shop_inventory_items x
                    where x.inventory_id = v.id and x.item_id = i.id);
