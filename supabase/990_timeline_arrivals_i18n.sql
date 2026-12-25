-- 990: шахматка — «Кто заезжает»: заезды по дням с временем (ВГ 25.12)
INSERT INTO translations (key, ru, en, hi) VALUES
  ('arr_title', 'Кто заезжает', 'Arrivals', 'कौन आ रहा है'),
  ('arr_no_time', 'Время не указано', 'Time not set', 'समय नहीं दिया गया'),
  ('arr_set_time', 'Указать', 'Set', 'समय दें'),
  ('arr_no_time_count', 'Без времени заезда: {n}', 'Without arrival time: {n}', 'बिना आगमन समय: {n}'),
  ('arr_arrived', 'уже заехали', 'already arrived', 'आ चुके हैं'),
  ('arr_until', 'до {d}', 'until {d}', '{d} तक'),
  ('arr_mates', 'Соседи по номеру: {n}', 'Roommates: {n}', 'कमरे के साथी: {n}'),
  ('arr_not_clean', 'Номер ещё не убран', 'Room not cleaned yet', 'कमरा अभी साफ़ नहीं है'),
  ('arr_tomorrow', 'Завтра', 'Tomorrow', 'कल'),
  ('arr_none', 'заездов нет', 'no arrivals', 'कोई आगमन नहीं'),
  ('arr_more', 'Показать ещё неделю', 'Show one more week', 'एक और हफ़्ता दिखाएँ')
ON CONFLICT (key) DO UPDATE SET ru = excluded.ru, en = excluded.en, hi = excluded.hi;
