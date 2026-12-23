-- Бронь группы и «Человек или семья»: похожего из справочника спрашиваем, а не заводим вторую карточку (ВГ 23.12.2026)
insert into translations (key, ru, en, hi) values
  ('timeline_list_other', 'другой человек — новая карточка', 'another person — new card', 'दूसरा व्यक्ति — नया कार्ड'),
  ('timeline_list_choose', '— тот же или другой? —', '— same person or another? —', '— वही या दूसरा? —'),
  ('timeline_list_undecided', 'Есть похожие в справочнике — выберите «тот же» или «другой»: {names}', 'Similar people are in the directory — choose “same” or “another”: {names}', 'सूची में मिलते-जुलते लोग हैं — «वही» या «दूसरा» चुनें: {names}'),
  ('timeline_similar_confirm', E'В справочнике есть похожие на «{name}»:\n{names}\n\nЭто другой человек — завести новую карточку? Если тот же — нажмите «Отмена» и выберите его из списка.', E'The directory has people similar to “{name}”:\n{names}\n\nIs this someone else — create a new card? If it is the same person, press Cancel and pick them from the list.', E'सूची में «{name}» से मिलते-जुलते लोग हैं:\n{names}\n\nक्या यह कोई और है — नया कार्ड बनाएँ? यदि वही व्यक्ति है, तो रद्द करें और सूची से चुनें।')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi;
