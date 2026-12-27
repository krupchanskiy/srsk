-- 998: Расписание, раскрытая строка «ГД» — шкала «Занято»; строка полос снова «До и после ретрита» (ВГ 27.12.2026)
insert into translations (key, ru, en, hi, context) values
('rc_gd_busy', 'Занято', 'Occupied', 'भरे हुए', 'Календарь ретритов'),
('rc_row_around', 'До и после ретрита', 'Before and after retreat', 'रिट्रीट से पहले और बाद', 'Календарь ретритов')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi, context = excluded.context;
