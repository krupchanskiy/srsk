-- 984: «Уборка» — прошедшие дни в «Номерах» и «Плане» (ВГ 25.12): тексты и справка
INSERT INTO translations (key, ru, en, hi, page) VALUES
  ('cln_t_done_c', 'убрано', 'cleaned', 'साफ़', 'cleaning'),
  ('cln_t_done_l', 'сменили', 'changed', 'बदली', 'cleaning'),
  ('cln_done', 'Сделано', 'Done', 'हो गया', 'cleaning'),
  ('cln_marked', 'Сделано, отметили {d}', 'Done, marked on {d}', 'हो गया, {d} को चिह्नित', 'cleaning'),
  ('cln_not_marked', 'Не отмечено', 'Not marked', 'चिह्नित नहीं', 'cleaning'),
  ('cln_lived', 'Жили: {n}', 'Stayed: {n}', 'रहे: {n}', 'cleaning'),
  ('cln_was_empty', 'В номере никто не жил', 'Nobody stayed in the room', 'कमरे में कोई नहीं था', 'cleaning'),
  ('cln_past_hint', 'Зелёное отмечено сделанным, красное и голубое осталось без отметки', 'Green was marked as done, red and light blue were left unmarked', 'हरा: हो गया चिह्नित है, लाल और हल्का नीला: चिह्नित नहीं हुआ', 'cleaning'),
  ('cln_help_done', 'Зелёный: сделано', 'Green: done', 'हरा: हो गया', 'cleaning')
ON CONFLICT (key) DO UPDATE SET ru = EXCLUDED.ru, en = EXCLUDED.en, hi = EXCLUDED.hi, page = EXCLUDED.page;

UPDATE translations SET
  ru = replace(ru, E'дела этого дня.\n', E'дела этого дня. Прокрутите дни влево, чтобы посмотреть прошедшие, до двух месяцев назад: зелёное сделано, красное и голубое осталось без отметки.\n'),
  en = replace(en, E'see its tasks.\n', E'see its tasks. Scroll the days left to see past days, up to two months back: green is done, red and light blue were left unmarked.\n'),
  hi = replace(hi, E'काम दिखेंगे।\n', E'काम दिखेंगे। बीते दिन देखने के लिए दिनों को बाईं ओर खिसकाएँ, दो महीने पीछे तक: हरा हो गया, लाल और हल्का नीला चिह्नित नहीं हुआ।\n')
WHERE key = 'cln_help_rooms' AND ru NOT LIKE '%прошедшие%';

UPDATE translations SET
  ru = ru || ' «Раньше» показывает прошедшие недели: кто жил и что было сделано. Дело стоит на том дне, на который было назначено, а когда его отметили, видно в карточке по нажатию.',
  en = en || ' Earlier shows past weeks: who stayed and what was done. A task stands on the day it was set for; tap it to see when it was marked.',
  hi = hi || ' «पहले» बीते हफ़्ते दिखाता है: कौन रहा और क्या हुआ। काम उसी दिन पर है जिस दिन के लिए तय था; कब चिह्नित हुआ, यह दबाने पर कार्ड में दिखेगा।'
WHERE key = 'cln_help_plan' AND ru NOT LIKE '%прошедшие%';
