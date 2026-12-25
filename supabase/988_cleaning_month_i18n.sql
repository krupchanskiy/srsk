-- 988: «Уборка» — выбор месяца и правка текстов после просмотра глазами новичка (ВГ 25.12)
INSERT INTO translations (key, ru, en, hi) VALUES
  ('cln_month', 'Выбрать месяц', 'Choose month', 'महीना चुनें'),
  ('cln_late', 'просрочено {n}', '{n} overdue', '{n} का समय निकल गया'),
  ('cln_now_hint', 'Здесь и всё, что осталось с прошлых дней. Нажмите на номер, чтобы открыть его карточку', 'Includes everything left from earlier days. Tap a room to open its card', 'इसमें पिछले दिनों का बचा काम भी है। कार्ड खोलने के लिए कमरे पर दबाएँ'),
  ('cln_day_hint', 'Что нужно сделать в этот день. Нажмите на номер, чтобы открыть его карточку', 'What needs doing on this day. Tap a room to open its card', 'इस दिन क्या करना है। कार्ड खोलने के लिए कमरे पर दबाएँ'),
  ('cln_far', 'Смена белья по графику рассчитана на два месяца вперёд, дальше её ещё не видно.', 'Scheduled linen changes are planned two months ahead, later ones are not shown yet.', 'सूची से चादर बदलना दो महीने आगे तक तय है, उसके बाद का अभी नहीं दिखता।')
ON CONFLICT (key) DO UPDATE SET ru = excluded.ru, en = excluded.en, hi = excluded.hi;

UPDATE translations SET ru = 'Назначить уборку или бельё', en = 'Set cleaning or linen', hi = 'सफ़ाई या चादर तय करें' WHERE key = 'cln_add_many';
UPDATE translations SET ru = 'что будет по дням', en = 'what is due, by day', hi = 'दिन के अनुसार काम' WHERE key = 'cln_tab_plan_sub';
UPDATE translations SET ru = 'Вкладка «План»: что будет по дням', en = 'Plan tab: what is due, by day', hi = 'योजना: दिन के अनुसार काम' WHERE key = 'cln_help_plan_t';

UPDATE translations SET
  ru = replace(replace(ru, '«Сейчас» показывает всё, что ждёт к сегодняшнему дню, вместе с просроченным.', 'сегодня показывает всё, что ждёт отметки, вместе с просроченным.'), '«Сейчас» возвращает к сегодняшнему дню.', '«Сегодня» возвращает обратно. «Выбрать месяц» показывает весь месяц календарём: год назад и год вперёд.'),
  en = replace(replace(en, 'Now shows everything waiting as of today, including overdue.', 'today shows everything waiting, including overdue.'), 'Now returns to today.', 'Today brings you back. Choose month shows the whole month as a calendar: a year back and a year ahead.'),
  hi = replace(replace(hi, '«अभी» में आज तक का सारा बाकी काम है।', 'आज वाले दिन में सारा बाकी काम है।'), '«अभी» आज पर लौटाता है।', '«आज» वापस लाता है। «महीना चुनें» पूरा महीना कैलेंडर में दिखाता है: एक साल पीछे और एक साल आगे।')
WHERE key = 'cln_help_rooms';
UPDATE translations SET
  ru = replace(ru, '«Ближайшие дни»: дела на завтра и две недели вперёд.', 'Дела на следующие дни смотрите в «Плане».'),
  en = replace(en, 'Coming days: tasks for tomorrow and two weeks ahead.', 'For the coming days, see the Plan tab.'),
  hi = replace(hi, 'आने वाले दिन: कल और दो हफ़्ते आगे के काम।', 'आगे के दिनों के काम «योजना» में देखें।')
WHERE key = 'cln_help_do';
UPDATE translations SET
  ru = replace(ru, '«Сегодня» возвращает обратно.', '«Сегодня» возвращает обратно. «Выбрать месяц» показывает все дни месяца.'),
  en = replace(en, 'Today brings you back.', 'Today brings you back. Choose month shows every day of the month.'),
  hi = replace(hi, '«आज» वापस लाता है।', '«आज» वापस लाता है। «महीना चुनें» महीने के सभी दिन दिखाता है।')
WHERE key = 'cln_help_plan';
UPDATE translations SET
  ru = replace(ru, 'просрочено, на сегодня, на завтра и на 7 дней вперёд. На число можно нажать. Если в номере нужно и убрать, и сменить бельё, номер посчитан один раз.', 'сколько убрать и где сменить бельё сейчас, вместе с просроченным, сколько номеров завтра и за 7 дней вперёд. На число можно нажать.'),
  en = replace(en, 'overdue, today, tomorrow and the next 7 days. You can tap a number. A room that needs both cleaning and linen is counted once.', 'how many to clean and where to change linen now, including overdue, then rooms for tomorrow and the next 7 days. You can tap a number.'),
  hi = replace(hi, 'समय निकल गया, आज, कल और अगले 7 दिन। संख्या पर दबा सकते हैं। सफ़ाई और चादर दोनों हों तो कमरा एक बार गिना जाता है।', 'अभी कितने साफ़ करने हैं और कहाँ चादर बदलनी है, बाकी काम सहित, फिर कल और अगले 7 दिन के कमरे। संख्या पर दबा सकते हैं।')
WHERE key = 'cln_help_count';
UPDATE translations SET
  ru = replace(ru, '«Добавить для нескольких номеров»', '«Назначить уборку или бельё»'),
  en = replace(en, 'press Add for several rooms', 'press Set cleaning or linen'),
  hi = replace(hi, '«कई कमरों के लिए जोड़ें»', '«सफ़ाई या चादर तय करें»')
WHERE key = 'cln_help_add';
