-- 868: инвентаризация магазина по товару (ВГ 06.12).
-- «Сохранить» в карточке товара сразу ведёт его в учёт: посчитали — остаток исправлен,
-- недостача списана, излишек встал на полку. Общих «Сохранить / Провести / Удалить» нет.
-- «Исправить» после сохранения: в учёт уходит только разница между старым и новым
-- подсчётом — продажи после подсчёта не искажают исправление.
-- Каждое сохранение и исправление — строка журнала shop_inventory_log.

alter table shop_inventory_items
    add column if not exists applied_at timestamptz;

comment on column shop_inventory_items.applied_at is 'Когда подсчёт этого товара ушёл в учёт (первое сохранение)';

create table if not exists shop_inventory_log (
    id            uuid primary key default gen_random_uuid(),
    inventory_id  uuid not null references shop_inventories(id) on delete cascade,
    item_id       uuid not null references shop_items(id),
    was_qty       numeric,          -- в учёте (первый подсчёт) или прежний подсчёт (исправление)
    counted_qty   numeric not null, -- посчитано
    diff          numeric not null, -- что ушло в учёт: минус — списано, плюс — на полку
    is_correction boolean not null default false,
    reason        text,
    created_by    uuid default auth.uid(),
    created_at    timestamptz not null default now()
);
create index if not exists shop_inventory_log_item_idx on shop_inventory_log (item_id, created_at desc);
alter table shop_inventory_log enable row level security;
drop policy if exists shop_inventory_log_read on shop_inventory_log;
create policy shop_inventory_log_read on shop_inventory_log for select to authenticated using (shop_can_view());

create or replace function public.shop_count_item(payload jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
    v_item     uuid := nullif(payload->>'item_id', '')::uuid;
    v_факт     numeric := nullif(payload->>'actual_qty', '')::numeric;
    v_причина  text := nullif(trim(coalesce(payload->>'reason', '')), '');
    v_за_чей   text := nullif(payload->>'at_whose_cost', '');
    v_inv      uuid;
    v_стр      shop_inventory_items%rowtype;
    v_учёт     numeric;
    v_было     numeric;
    v_разница  numeric;
    v_исправ   boolean;
    v_имя      text;
begin
    if not abk_current_user_has_permission('shop_manage') then
        raise exception 'Инвентаризацию проводит заведующий' using errcode = '42501';
    end if;
    select name_ru into v_имя from shop_items where id = v_item;
    if v_имя is null then raise exception 'Товар не найден — обновите страницу'; end if;
    if v_факт is null then raise exception 'Введите, сколько посчитали: %', v_имя; end if;
    if v_факт < 0 then raise exception 'Посчитано не может быть меньше нуля: %', v_имя; end if;
    if v_факт > 1000000 then raise exception 'Слишком большое количество: % — проверьте, не опечатка ли', v_факт; end if;
    if v_за_чей is not null and v_за_чей not in ('us', 'owner') then
        raise exception 'За чей счёт: us или owner';
    end if;

    -- текущая ведомость; нет — заводим (в неё попадает весь товар)
    select id into v_inv from shop_inventories where status = 'draft' order by created_at desc limit 1 for update;
    if v_inv is null then
        v_inv := shop_create_inventory(null);
    end if;

    -- товар, заведённый после начала ведомости, — добавляем строкой
    select coalesce(qty, 0) into v_учёт from shop_v_stock where item_id = v_item;
    v_учёт := coalesce(v_учёт, 0);
    insert into shop_inventory_items (inventory_id, item_id, expected_qty)
    select v_inv, v_item, v_учёт
     where not exists (select 1 from shop_inventory_items where inventory_id = v_inv and item_id = v_item);

    select * into v_стр from shop_inventory_items
     where inventory_id = v_inv and item_id = v_item for update;

    v_исправ := v_стр.applied_at is not null;
    if v_исправ then
        -- исправление: разница между подсчётами, а не с учётом —
        -- продажи после подсчёта уже учтены своими чеками
        v_было := v_стр.actual_qty;
        v_разница := v_факт - v_стр.actual_qty;
        if v_причина is null then
            raise exception 'Напишите, почему исправляете подсчёт: %', v_имя;
        end if;
    else
        v_было := v_учёт;
        v_разница := v_факт - v_учёт;
        if v_разница <> 0 and v_причина is null then
            raise exception 'Есть расхождение (% → %) — напишите причину: %', v_учёт, v_факт, v_имя;
        end if;
    end if;

    if v_разница < 0 then
        perform shop_writeoff(jsonb_build_object(
            'item_id', v_item, 'qty', abs(v_разница), 'reason', 'shortage',
            'at_whose_cost', v_за_чей, 'inventory_id', v_inv,
            'note', case when v_исправ then 'Исправление инвентаризации: ' else '' end
                    || coalesce(v_причина, 'Недостача по инвентаризации')));
    elsif v_разница > 0 then
        insert into shop_batches (item_id, qty_received, qty_left, origin, received_on)
        values (v_item, v_разница, v_разница, 'inventory_surplus', current_date);
    end if;

    update shop_inventory_items
       set expected_qty  = case when v_исправ then expected_qty else v_учёт end,
           actual_qty    = v_факт,
           reason        = v_причина,
           at_whose_cost = v_за_чей,
           counted_at    = now(),
           counted_by    = auth.uid(),
           applied_at    = coalesce(applied_at, now())
     where id = v_стр.id;

    insert into shop_inventory_log (inventory_id, item_id, was_qty, counted_qty, diff, is_correction, reason)
    values (v_inv, v_item, v_было, v_факт, v_разница, v_исправ, v_причина);

    return jsonb_build_object(
        'разница', v_разница,
        'исправление', v_исправ,
        'остаток', (select coalesce(qty, 0) from shop_v_stock where item_id = v_item));
end $function$;

revoke all on function public.shop_count_item(jsonb) from public, anon;
grant execute on function public.shop_count_item(jsonb) to authenticated;

-- applied_at — в конец представления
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
    i.photo_url,
    ( SELECT max(COALESCE(px.counted_at, pv.applied_at))
           FROM shop_inventory_items px
             JOIN shop_inventories pv ON pv.id = px.inventory_id
          WHERE px.item_id = ii.item_id AND pv.status = 'applied' AND px.actual_qty IS NOT NULL) AS last_counted_at,
    ii.applied_at
   FROM shop_inventory_items ii
     JOIN shop_items i ON i.id = ii.item_id
     LEFT JOIN shop_categories c ON c.id = i.category_id
     LEFT JOIN shop_v_stock st ON st.item_id = ii.item_id
  WHERE shop_can_view();

insert into translations (key, ru, en, hi) values
    ('shop_fix', 'Исправить', 'Correct', 'सुधारें'),
    ('shop_clear_input', 'Очистить', 'Clear', 'साफ़ करें'),
    ('shop_saved_on', 'Сохранено', 'Saved', 'सहेजा गया'),
    ('shop_fix_reason', 'почему исправляете', 'why correcting', 'सुधार का कारण'),
    ('shop_count_hint', 'Посчитали товар — нажмите «Сохранить» в его карточке: остаток в учёте сразу станет как посчитано, недостача спишется, излишек встанет на полку. Ошиблись — «Исправить».',
     'Counted an item — press “Save” on its card: stock is corrected at once, shortage written off, surplus added. Made a mistake — “Correct”.',
     'सामान गिना — उसके कार्ड पर «सहेजें» दबाएँ: स्टॉक तुरंत ठीक होगा, कमी बट्टे खाते में, अधिक शेल्फ पर। गलती हुई — «सुधारें»।'),
    ('shop_reason_needed', 'Есть расхождение — напишите причину', 'There is a difference — enter a reason', 'अंतर है — कारण लिखें'),
    ('shop_count_saved', 'Сохранено в учёт', 'Saved to stock', 'स्टॉक में सहेजा गया')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi;
