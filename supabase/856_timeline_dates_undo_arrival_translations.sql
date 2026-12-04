-- 856: переводы — «Отменить заезд» и окно «Изменить даты» без галочек «менять» (ВГ 04.12.2026)
insert into translations (key, ru, en, hi, context) values
('timeline_undo_arrival', 'Отменить заезд — ещё не приехал', 'Undo arrival — not here yet', 'आगमन रद्द करें — अभी नहीं आए', 'Шахматка'),
('timeline_undo_arrival_confirm', 'Отменить заезд «{name}»? Место снова станет бронью, даты останутся.', 'Undo arrival of “{name}”? The place becomes a booking again, dates stay.', '“{name}” का आगमन रद्द करें? स्थान फिर से बुकिंग बनेगा, तिथियाँ वही रहेंगी।', 'Шахматка'),
('timeline_dates_nothing_v2', 'Ничего не меняется: исправьте дату или время и отметьте людей', 'Nothing changes: edit a date or time and tick the people', 'कुछ नहीं बदला: तिथि या समय बदलें और लोगों को चुनें', 'Шахматка'),
('timeline_dates_note_arrived_v2', 'заехал', 'arrived', 'आ गए', 'Шахматка')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi, context = excluded.context;
