-- 985: «Уборка», вкладка «План» — карточки дней вместо сетки (ВГ 25.12): тексты и справка
INSERT INTO translations (key, ru, en, hi, page) VALUES
  ('cln_arrive', 'заезд', 'arrival', 'आगमन', 'cleaning'),
  ('cln_plan_tap', 'Нажмите на номер, чтобы увидеть, кто там живёт', 'Tap a room to see who is staying there', 'कमरे पर दबाएँ और देखें कि वहाँ कौन रहता है', 'cleaning'),
  ('cln_hot', 'Убрать в первую очередь: заезд в ближайшие 2 дня', 'Clean first: arrival within 2 days', 'पहले साफ़ करें: 2 दिनों में आगमन', 'cleaning'),
  ('cln_will_live', 'Будут жить: {n}', 'Will be staying: {n}', 'रहेंगे: {n}', 'cleaning'),
  ('cln_will_empty', 'Номер в этот день свободен', 'The room is free on this day', 'इस दिन कमरा खाली है', 'cleaning'),
  ('cln_help_lives', 'Сиреневый в «Плане»: номера, куда заедут', 'Lilac in Plan: rooms with an arrival', 'योजना में बैंगनी: जिन कमरों में आगमन है', 'cleaning'),
  ('cln_help_plan', 'Каждый день это карточка: какие номера убрать, где сменить бельё, куда заедут. В сегодняшней карточке ещё и всё, что осталось с прошлых дней.
Нажмите на номер, и увидите, кто там живёт в этот день, кто выезжает и что нужно сделать.
Красным выделены номера, которые нужно убрать первыми: заезд в ближайшие 2 дня.
«Добавить» под днём назначает уборку или смену белья на этот день.
«Дальше» показывает следующие две недели, всего до восьми недель. «Раньше» показывает прошедшие: зелёным сделанное, а когда его отметили, видно по нажатию на номер.', 'Each day is a card: which rooms to clean, where to change linen, where guests arrive. Today''s card also holds everything left from earlier days.
Tap a room to see who is staying there that day, who is leaving and what needs doing.
Rooms to clean first are red: an arrival is due within 2 days.
Add under a day sets cleaning or a linen change for that day.
Later shows the next two weeks, up to eight weeks in total. Earlier shows past days: done tasks are green, and tapping the room shows when they were marked.', 'हर दिन एक कार्ड है: कौन से कमरे साफ़ करने हैं, कहाँ चादर बदलनी है, कहाँ आगमन है। आज के कार्ड में पिछले दिनों का बचा काम भी है।
कमरे पर दबाएँ तो दिखेगा कि उस दिन वहाँ कौन रहता है, कौन जा रहा है और क्या करना है।
लाल कमरे पहले साफ़ करने हैं: 2 दिनों में आगमन है।
दिन के नीचे «जोड़ें» से उस दिन की सफ़ाई या चादर बदलना तय होता है।
«आगे» अगले दो हफ़्ते दिखाता है, कुल आठ हफ़्ते तक। «पहले» बीते दिन दिखाता है: हरा यानी हो गया, और कब चिह्नित हुआ, यह कमरे पर दबाने से दिखेगा।', 'cleaning')
ON CONFLICT (key) DO UPDATE SET ru = EXCLUDED.ru, en = EXCLUDED.en, hi = EXCLUDED.hi, page = EXCLUDED.page;
