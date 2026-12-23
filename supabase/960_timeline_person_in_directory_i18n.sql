-- Шахматка: имя вписали, а не выбрали из списка — подсказка по справочнику (ВГ 23.12.2026)
insert into translations (key, ru, en, hi) values
  ('timeline_person_in_directory', 'Есть в справочнике: {names} — выберите из списка', 'In the directory: {names} — pick from the list', 'सूची में है: {names} — सूची से चुनें'),
  ('timeline_person_same_name', 'Уже есть в справочнике: {names}. Выберите человека из списка. Если это другой человек — допишите к имени отличие', 'Already in the directory: {names}. Pick the person from the list. If this is someone else, add a distinguishing detail to the name', 'सूची में पहले से है: {names}। सूची से व्यक्ति चुनें। यदि यह कोई और है, तो नाम में अंतर जोड़ें')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi;
