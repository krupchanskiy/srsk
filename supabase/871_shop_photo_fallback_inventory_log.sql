-- 871: фото образца, когда основного нет (ВГ 06.12: у благовоний фото загрузили
-- в «Фото образца, как купили», а карточка в инвентаризации была пустой);
-- надписи вкладки «Журнал» инвентаризации.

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
    ('shop_tab_items', 'Товары', 'Items', 'सामान'),
    ('shop_tab_log', 'Журнал', 'Log', 'लॉग'),
    ('shop_log_hint', 'Каждое «Сохранить», «Пересчитать» и «Исправить» по товару: что было в учёте, сколько посчитали и что ушло в учёт.',
     'Every “Save”, “Recount” and “Correct”: what was in stock, what was counted and what went to stock.',
     'हर «सहेजें», «फिर से गिनें» और «सुधारें»: स्टॉक में क्या था, कितना गिना और स्टॉक में क्या गया।'),
    ('shop_log_when', 'Когда', 'When', 'कब'),
    ('shop_log_was', 'Было', 'Was', 'था'),
    ('shop_log_counted', 'Посчитано', 'Counted', 'गिना'),
    ('shop_log_who', 'Кто', 'Who', 'किसने'),
    ('shop_log_correction', 'исправление', 'correction', 'सुधार'),
    ('shop_log_empty', 'Пока ни одного подсчёта', 'No counts yet', 'अभी तक कोई गिनती नहीं'),
    ('shop_log_search', 'Найти товар', 'Find item', 'सामान खोजें'),
    ('shop_log_written_off', 'списано', 'written off', 'बट्टे खाते में'),
    ('shop_log_to_shelf', 'на полку', 'to shelf', 'शेल्फ पर'),
    ('shop_log_matched', 'сошлось', 'matched', 'मेल खाया')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi;
