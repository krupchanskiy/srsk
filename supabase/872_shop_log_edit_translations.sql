-- 872: «Изменить» в журнале инвентаризации (ВГ 06.12) — надписи окна правки подсчёта.
insert into translations (key, ru, en, hi) values
    ('shop_log_edit', 'Изменить', 'Edit', 'बदलें'),
    ('shop_log_edit_title', 'Изменить подсчёт', 'Edit count', 'गिनती बदलें'),
    ('shop_log_edit_hint', 'Было посчитано %s. Впишите, сколько на самом деле, — в учёт уйдёт только разница между подсчётами.',
     'Counted %s. Enter the real quantity — only the difference between counts goes to stock.',
     '%s गिना गया था। असली संख्या लिखें — स्टॉक में केवल गिनतियों का अंतर जाएगा।')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi;
