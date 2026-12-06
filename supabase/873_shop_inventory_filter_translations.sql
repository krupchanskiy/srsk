-- 873: поиск и категория во вкладке «Товары» инвентаризации (ВГ 06.12).
insert into translations (key, ru, en, hi) values
    ('shop_no_category', 'Без категории', 'No category', 'बिना श्रेणी'),
    ('shop_nothing_found', 'Ничего не нашлось — проверьте категорию и поиск', 'Nothing found — check the category and search', 'कुछ नहीं मिला — श्रेणी और खोज जाँचें')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi;
