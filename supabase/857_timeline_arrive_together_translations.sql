-- 857: переводы — «Заселить вместе» в шахматке (ВГ 04.12.2026)
insert into translations (key, ru, en, hi, context) values
('timeline_arrival_title', 'Заселение', 'Check-in', 'चेक-इन', 'Шахматка'),
('timeline_arrival_who', 'Заезд отмечается', 'Arrival for', 'आगमन', 'Шахматка'),
('timeline_arrival_mates_title', 'Заселить вместе — приехали с ним:', 'Check in together — arrived with them:', 'साथ में चेक-इन — इनके साथ आए:', 'Шахматка'),
('timeline_arrival_pick_room', 'только номер', 'room only', 'केवल कमरा', 'Шахматка'),
('timeline_arrival_pick_all', 'все', 'all', 'सभी', 'Шахматка'),
('timeline_arrival_pick_none', 'никого', 'none', 'कोई नहीं', 'Шахматка'),
('timeline_arrival_done', 'Заселено', 'Checked in', 'चेक-इन हुआ', 'Шахматка'),
('timeline_arrival_submit', 'Заселить', 'Check in', 'चेक-इन करें', 'Шахматка')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi, context = excluded.context;
