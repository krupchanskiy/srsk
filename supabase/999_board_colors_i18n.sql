-- 999: кнопка «Цвета» над «Шахматкой» и «Расписанием» (ВГ 27.12.2026)
insert into translations (key, ru, en, hi) values ('board_colors', 'Цвета', 'Colours', 'रंग')
on conflict (key) do nothing;
