-- 1001: короткая подпись галочки в «Расписании» (ВГ 27.12.2026): «Отменённые» вместо «Показывать отменённое»
insert into translations (key, ru, en, hi, page) values
    ('rc_cancelled_toggle', 'Отменённые', 'Cancelled', 'रद्द', 'Календарь ретритов')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi, page = excluded.page;
