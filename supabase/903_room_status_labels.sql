-- 903: Подпись статуса под номером и кнопка «Статус» в шахматке (ВГ 18.12)
DELETE FROM translations WHERE key LIKE 'timeline_room_st_short_%';
INSERT INTO translations (key, ru, en, hi, page) VALUES
    ('timeline_room_action', 'Статус', 'Status', 'स्थिति', 'timeline'),
    ('timeline_room_st_label_dirty', 'на уборке', 'being cleaned', 'सफ़ाई में', 'timeline'),
    ('timeline_room_st_label_maintenance', 'на ремонте', 'under repair', 'मरम्मत में', 'timeline'),
    ('timeline_room_st_label_mothballed', 'на консервации', 'mothballed', 'बंद (संरक्षित)', 'timeline')
ON CONFLICT (key) DO UPDATE SET ru = EXCLUDED.ru, en = EXCLUDED.en, hi = EXCLUDED.hi, page = EXCLUDED.page;
