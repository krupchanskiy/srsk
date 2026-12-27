-- 1002: «Номер целиком» прямо в формах брони и заселения шахматки (ВГ 27.12.2026)
insert into translations (key, ru, en, hi, page) values
    ('timeline_whole_room_needs_checkout', 'Номер целиком на несколько человек: укажите дату выезда', 'Whole room for several people: enter the check-out date', 'कई लोगों के लिए पूरा कमरा: प्रस्थान की तारीख भरें', 'Шахматка')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi, page = excluded.page;
