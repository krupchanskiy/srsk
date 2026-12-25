-- 991: «Уборка» — подсказки в местах, где человек нажимает или сомневается (ВГ 25.12)
INSERT INTO translations (key, ru, en, hi) VALUES
  ('cln_now_hint', 'Здесь дела на сегодня и незаконченные дела за прошлые дни. Нажмите на номер, чтобы открыть его карточку', 'Tasks for today and unfinished tasks from earlier days. Tap a room to open its card', 'आज के काम और पिछले दिनों के अधूरे काम। कार्ड खोलने के लिए कमरे पर दबाएँ'),
  ('cln_only_place', 'Уберите только место выехавшего', 'Clean only the place of the guest who left', 'केवल जाने वाले की जगह साफ़ करें'),
  ('cln_skip_hint', '«Перенести»: выберите другой день, и дело перейдёт на него. «Не нужно»: в этот раз не делаем, дело исчезнет из списка', 'Move to: choose another day and the task goes there. Not needed: skip it this time, the task leaves the list', '«दूसरे दिन»: दूसरा दिन चुनें, काम उस दिन पर चला जाएगा। «ज़रूरत नहीं»: इस बार नहीं करना है, काम सूची से हट जाएगा'),
  ('cln_moved', 'перенесено на {d}', 'moved to {d}', '{d} पर ले जाया गया'),
  ('cln_state_about', '«Не убран»: появится дело «Убрать номер». «Ремонт» и «Консервация»: при заселении шахматка предупредит', 'Not cleaned: a cleaning task appears. Repair and Mothballed: the timeline warns you at check-in', '«साफ़ नहीं»: सफ़ाई का काम जुड़ जाएगा। «मरम्मत» और «बंद»: ठहराते समय टाइमलाइन चेतावनी देगी'),
  ('cln_tab_rooms_short', 'где', 'where', 'कहाँ'),
  ('cln_tab_do_short', 'сейчас', 'now', 'अभी'),
  ('cln_tab_plan_short', 'по дням', 'by day', 'दिन से')
ON CONFLICT (key) DO UPDATE SET ru = excluded.ru, en = excluded.en, hi = excluded.hi;

UPDATE translations SET ru = replace(ru, '«Не нужно»: дело уйдёт из списка без отметки, что его сделали', '«Не нужно»: в этот раз не делаем, дело исчезнет из списка') WHERE key = 'cln_help_add';
