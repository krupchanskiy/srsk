-- 1018: «Уборка» — вместо кнопки наверху ссылка «Выбрать несколько номеров» у номеров (ВГ 30.12)
INSERT INTO translations (key, ru, en, hi, page) VALUES
  ('cln_pick_many', 'Выбрать несколько номеров', 'Select several rooms', 'कई कमरे चुनें', 'cleaning')
ON CONFLICT (key) DO UPDATE SET ru = excluded.ru, en = excluded.en, hi = excluded.hi;

UPDATE translations SET
  ru = replace(ru, 'Несколько номеров: «Назначить уборку или бельё», нажмите на номера, выберите день и вид дела.', 'Несколько номеров: во вкладке «Номера» нажмите «Выбрать несколько номеров», отметьте номера, выберите день и вид дела.'),
  en = replace(en, 'Several rooms: press Set cleaning or linen, tap the rooms, choose the day and type.', 'Several rooms: in the Rooms tab press Select several rooms, tap the rooms, choose the day and type.'),
  hi = replace(hi, 'कई कमरे: «सफ़ाई या चादर तय करें» दबाएँ, कमरे चुनें, दिन और प्रकार चुनें।', 'कई कमरे: «कमरे» में «कई कमरे चुनें» दबाएँ, कमरे चुनें, दिन और प्रकार चुनें।')
WHERE key = 'cln_help_add';

DELETE FROM translations WHERE key = 'cln_add_many';
