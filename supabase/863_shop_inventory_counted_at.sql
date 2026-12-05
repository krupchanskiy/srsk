-- 863: инвентаризация магазина — дата пересчёта по каждому товару и фото в ведомости.
-- Товары пересчитывают не все разом, а с какой-то периодичностью, поэтому дата нужна
-- у строки, а не только у ведомости. Строка, подтверждённая кнопкой ✓ (confirm), получает
-- дату всегда — даже если цифра та же; общее «Сохранить» ставит дату только там, где
-- цифра изменилась, иначе пересохранение всей ведомости перебило бы реальные даты.

alter table shop_inventory_items
    add column if not exists counted_at timestamptz,
    add column if not exists counted_by uuid;

comment on column shop_inventory_items.counted_at is 'Когда товар пересчитали (подтвердили цифру)';
comment on column shop_inventory_items.counted_by is 'Кто пересчитал (auth.uid)';

create or replace function public.shop_save_inventory(payload jsonb)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
    v_inv uuid := (payload->>'inventory_id')::uuid;
    v_стр jsonb;
    v_факт numeric;
    v_подтв boolean;
    v_обновлено integer := 0;
    v_затронуто integer;
begin
    if not abk_current_user_has_permission('shop_manage') then
        raise exception 'Инвентаризацию проводит заведующий' using errcode = '42501';
    end if;
    if not exists (select 1 from shop_inventories where id = v_inv and status = 'draft') then
        raise exception 'Ведомость не найдена или уже проведена';
    end if;

    for v_стр in select * from jsonb_array_elements(coalesce(payload->'items', '[]'::jsonb))
    loop
        v_факт := nullif(v_стр->>'actual_qty', '')::numeric;
        v_подтв := coalesce((v_стр->>'confirm')::boolean, false);
        if v_факт is not null then
            if v_факт < 0 then
                raise exception 'Факт не может быть отрицательным: % по товару %',
                    v_факт, (select name_ru from shop_items where id = (v_стр->>'item_id')::uuid);
            end if;
            if v_факт > 1000000 then
                raise exception 'Слишком большое количество: % — проверьте, не опечатка ли', v_факт;
            end if;
        end if;

        update shop_inventory_items
           set counted_at = case when v_факт is null then null
                                 when v_подтв or actual_qty is distinct from v_факт then now()
                                 else counted_at end,
               counted_by = case when v_факт is null then null
                                 when v_подтв or actual_qty is distinct from v_факт then auth.uid()
                                 else counted_by end,
               actual_qty = v_факт,
               reason = nullif(trim(coalesce(v_стр->>'reason', '')), ''),
               at_whose_cost = nullif(v_стр->>'at_whose_cost', '')
         where inventory_id = v_inv and item_id = (v_стр->>'item_id')::uuid;
        get diagnostics v_затронуто = row_count;
        v_обновлено := v_обновлено + v_затронуто;
    end loop;

    update shop_inventories set note = coalesce(payload->>'note', note) where id = v_inv;
    return v_обновлено;
end $function$;

-- Новые столбцы — в конце, чтобы create or replace не ломал представление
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
    -- прошлый пересчёт этого товара в проведённых ведомостях — видно, давно ли проверяли
    ( SELECT max(COALESCE(px.counted_at, pv.applied_at))
           FROM shop_inventory_items px
             JOIN shop_inventories pv ON pv.id = px.inventory_id
          WHERE px.item_id = ii.item_id AND pv.status = 'applied' AND px.actual_qty IS NOT NULL) AS last_counted_at
   FROM shop_inventory_items ii
     JOIN shop_items i ON i.id = ii.item_id
     LEFT JOIN shop_categories c ON c.id = i.category_id
     LEFT JOIN shop_v_stock st ON st.item_id = ii.item_id
  WHERE shop_can_view();

insert into translations (key, ru, en, hi) values
    ('shop_unsaved_rows',
     'Не сохранено строк: %s — нажмите ✓ у строки или «Сохранить». Пока не сохранено, цифры хранятся только на этом устройстве.',
     'Unsaved rows: %s — press ✓ on the row or “Save”. Until saved, the numbers are kept only on this device.',
     'सहेजी नहीं गई पंक्तियाँ: %s — पंक्ति पर ✓ या «सहेजें» दबाएँ। सहेजने तक संख्याएँ केवल इसी डिवाइस पर रहती हैं।'),
    ('shop_save_row', 'Сохранить строку', 'Save row', 'पंक्ति सहेजें'),
    ('shop_counted_on', 'Пересчитано', 'Counted', 'गिना गया'),
    ('shop_last_counted', 'Прошлый пересчёт', 'Last count', 'पिछली गिनती'),
    ('shop_never_counted', 'ещё не пересчитывали', 'never counted', 'अभी तक नहीं गिना')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi;
