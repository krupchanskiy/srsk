-- 992: «Уборка» — все тексты простыми словами, «волна» → «группа», в справке сначала порядок на каждый день (ВГ 25.12)
INSERT INTO translations (key, ru, en, hi) VALUES
  ('cln_no_linen', 'В этих номерах живут, но следующая смена белья не назначена:', 'These rooms are occupied, but the next linen change is not set:', 'इन कमरों में लोग रहते हैं, पर अगली बार चादर बदलना तय नहीं है:'),
  ('cln_after_leave_hint', 'Сверху номера, куда гости заедут раньше всего. Нажмите на номер, чтобы открыть его карточку', 'Rooms with the earliest arrivals come first. Tap a room to open its card', 'जहाँ सबसे पहले मेहमान आएँगे, वे कमरे ऊपर हैं। कार्ड खोलने के लिए कमरे पर दबाएँ'),
  ('cln_past_hint', 'Зелёный: сделано. Красный и голубой: не отметили', 'Green: done. Red and light blue: not marked', 'हरा: हो गया। लाल और हल्का नीला: निशान नहीं लगाया'),
  ('cln_old', 'Выехали давно, а уборка не отмечена: {n}', 'Left long ago, cleaning not marked: {n}', 'मेहमान बहुत पहले गए, पर सफ़ाई का निशान नहीं: {n}'),
  ('cln_old_all', 'Отметить все убранными', 'Mark all as cleaned', 'सभी को साफ़ चिह्नित करें'),
  ('cln_not_marked_out', 'Должны были выехать {d}, но выезд в шахматке не отмечен: {n}', 'Due to leave {d}, but checkout is not marked in the timeline: {n}', '{d} को जाना था, पर टाइमलाइन में जाना चिह्नित नहीं: {n}'),
  ('cln_linen_was', 'Нужно было сменить {d}', 'Was due to be changed {d}', '{d} को बदलनी थी'),
  ('cln_ahead', 'Следующие дела', 'Next tasks', 'अगले काम'),
  ('cln_repeat', 'Менять каждые', 'Change every', 'हर'),
  ('cln_while', 'дней, пока в номере живут', 'days while the room is occupied', 'दिन में बदलें, जब तक कमरे में लोग रहें'),
  ('cln_state_about', '«Не убран»: появится дело «Убрать номер». Если номер на ремонте или консервации, шахматка предупредит об этом при заселении', 'Not cleaned: a task to clean the room appears. If a room is under repair or mothballed, the timeline warns you at check-in', '«साफ़ नहीं»: «कमरा साफ़ करें» काम जुड़ जाएगा। कमरा मरम्मत में या बंद हो, तो ठहराते समय टाइमलाइन चेतावनी देगी'),
  ('cln_wave', 'Группа', 'Group', 'समूह'),
  ('cln_wave_add', 'Добавить группу', 'Add a group', 'समूह जोड़ें'),
  ('cln_wave_del', 'Удалить группу', 'Delete group', 'समूह हटाएँ'),
  ('cln_waves_hint', 'Соберите в группу номера, где бельё меняют в один день: выберите группу и нажмите на номера. Укажите первый день и через сколько дней менять. Дальше всё назначится само', 'Put rooms where linen is changed on the same day into one group: choose the group and tap the rooms. Set the first day and how often to change. The rest is set automatically', 'जिन कमरों में एक ही दिन चादर बदलती है, उन्हें एक समूह में रखें: समूह चुनें और कमरों पर दबाएँ। पहला दिन और कितने दिन में बदलना है, यह लिखें। आगे सब अपने आप तय होगा'),
  ('cln_free', 'В этих номерах живут, но их нет в графике: {n}', 'These rooms are occupied but not in the schedule: {n}', 'इन कमरों में लोग रहते हैं, पर वे सूची में नहीं हैं: {n}'),
  ('cln_waves_colors', 'Один цвет: бельё меняют в один день', 'Same colour: linen is changed on the same day', 'एक रंग: एक ही दिन चादर बदलती है'),
  ('cln_waves_note', 'Пустой номер тоже можно добавить: дела появятся, когда туда заедут. В день заезда и в день выезда смена белья не назначается. Если смену белья уже назначали вручную, вместо неё будет график', 'You can add an empty room too: tasks appear once someone moves in. No linen change is set on arrival or departure day. If a linen change was already set by hand, the schedule replaces it', 'खाली कमरा भी जोड़ सकते हैं: लोगों के आने पर काम दिखेंगे। आने और जाने के दिन चादर बदलना तय नहीं होता। अगर चादर बदलना पहले हाथ से तय किया था, तो उसकी जगह सूची होगी'),
  ('cln_waves_bad', 'Проверьте группы: первый день не раньше сегодняшнего, менять через 1–60 дней', 'Check the groups: first day not before today, change every 1–60 days', 'समूह जाँचें: पहला दिन आज से पहले नहीं, 1–60 दिन में बदलें'),
  ('cln_help_start_t', 'Коротко: что делать каждый день', 'In short: what to do every day', 'संक्षेप में: हर दिन क्या करना है'),
  ('cln_help_start', '1. Гость выехал: номер сам появится в «Делах».
2. Убрали номер: нажмите «Убрано».
3. Сменили бельё: нажмите «Бельё сменили».
4. Не успели: нажмите «Перенести» и выберите другой день.
Нажали по ошибке: внизу экрана 10 секунд видна кнопка «Отменить». Потом она есть на вкладке «Дела», пока страница открыта.', '1. A guest has left: the room appears in Tasks by itself.
2. Room cleaned: press Cleaned.
3. Linen changed: press Linen changed.
4. No time today: press Move to and choose another day.
Pressed by mistake: Undo is shown at the bottom of the screen for 10 seconds. After that it is on the Tasks tab while the page is open.', '1. मेहमान चला गया: कमरा अपने आप «काम» में आ जाएगा।
2. कमरा साफ़ किया: «साफ़ हो गया» दबाएँ।
3. चादर बदली: «चादर बदल दी» दबाएँ।
4. समय नहीं मिला: «दूसरे दिन» से दूसरा दिन चुनें।
गलती से दबाया: स्क्रीन के नीचे 10 सेकंड तक «वापस लें» दिखता है। उसके बाद, पेज खुला रहने तक, वह «काम» में मिलेगा।'),
  ('cln_help_rooms', 'Все номера по домам и этажам. Нажмите на номер, и увидите, кто там живёт, когда следующий заезд и что нужно сделать.
Сверху дни. Сегодня показаны и незаконченные дела за прошлые дни. Нажмите на другой день, чтобы увидеть его дела.
«Раньше» и «Дальше» листают по неделе. «Выбрать месяц» показывает весь месяц.
В прошедших днях зелёный: сделано, красный и голубой: не отметили.', 'All rooms by building and floor. Tap a room to see who is staying, the next arrival and what needs doing.
Days are at the top. Today also shows unfinished tasks from earlier days. Tap another day to see its tasks.
Earlier and Later move by a week. Choose month shows the whole month.
On past days green means done, red and light blue mean not marked.', 'सभी कमरे भवन और मंज़िल से। कमरे पर दबाएँ तो दिखेगा कि कौन रहता है, अगला आगमन कब है और क्या करना है।
ऊपर दिन हैं। आज में पिछले दिनों के अधूरे काम भी दिखते हैं। दूसरे दिन के काम देखने के लिए उस दिन पर दबाएँ।
«पहले» और «आगे» एक-एक हफ़्ता बदलते हैं। «महीना चुनें» पूरा महीना दिखाता है।
बीते दिनों में हरा: हो गया, लाल और हल्का नीला: निशान नहीं लगाया।'),
  ('cln_help_do', 'Список дел на сегодня и незаконченных дел за прошлые дни. Сверху номера, куда гости заедут раньше всего.
«Выехали давно, а уборка не отмечена»: гости выехали больше недели назад, а «Убрано» никто не нажал. Если номера уже убраны, отметьте все одной кнопкой.
«Сделано за месяц»: что сделали и в какой день.', 'Tasks for today and unfinished tasks from earlier days. Rooms with the earliest arrivals come first.
Left long ago, cleaning not marked: guests left over a week ago and nobody pressed Cleaned. If the rooms are already clean, mark them all with one button.
Done in the last month: what was done and on which day.', 'आज के काम और पिछले दिनों के अधूरे काम। जहाँ सबसे पहले मेहमान आएँगे, वे कमरे ऊपर हैं।
«मेहमान बहुत पहले गए, पर सफ़ाई का निशान नहीं»: एक हफ़्ते से ज़्यादा पहले गए, पर किसी ने «साफ़ हो गया» नहीं दबाया। कमरे साफ़ हों तो एक बटन से सभी को चिह्नित करें।
«पिछले महीने में हुआ»: क्या हुआ और किस दिन।'),
  ('cln_help_plan', 'Каждая карточка это один день: какие номера убрать, где сменить бельё, куда заедут гости.
Красный номер уберите первым: туда заедут в ближайшие 2 дня.
Нажмите на номер, и увидите, кто там живёт и что нужно сделать.
«Добавить» под днём: назначить на этот день уборку или смену белья.
«Раньше» и «Дальше» листают по две недели. «Выбрать месяц» показывает весь месяц.', 'Each card is one day: which rooms to clean, where to change linen, where guests arrive.
Clean a red room first: guests arrive there within 2 days.
Tap a room to see who is staying and what needs doing.
Add under a day: set cleaning or a linen change for that day.
Earlier and Later move by two weeks. Choose month shows the whole month.', 'हर कार्ड एक दिन है: कौन से कमरे साफ़ करने हैं, कहाँ चादर बदलनी है, कहाँ मेहमान आएँगे।
लाल कमरा पहले साफ़ करें: वहाँ 2 दिनों में मेहमान आएँगे।
कमरे पर दबाएँ तो दिखेगा कि कौन रहता है और क्या करना है।
दिन के नीचे «जोड़ें»: उस दिन की सफ़ाई या चादर बदलना तय करें।
«पहले» और «आगे» दो-दो हफ़्ते बदलते हैं। «महीना चुनें» पूरा महीना दिखाता है।'),
  ('cln_help_waves_t', 'График смены белья: настроить один раз', 'Linen schedule: set it up once', 'चादर बदलने की सूची: एक बार तय करें'),
  ('cln_help_waves', 'Группа это номера, где бельё меняют в один день.
1. Нажмите «График смены белья».
2. У группы укажите первый день и через сколько дней менять, обычно 7.
3. Нажмите на номера этой группы, в любом доме.
4. Для номеров, где бельё меняют в другой день, нажмите «Добавить группу».
5. Нажмите «Сохранить график».
Дальше смена белья назначается сама, пока в номере живут. Если гость уехал раньше или остался дольше, график изменится сам в течение часа.', 'A group is the rooms where linen is changed on the same day.
1. Press Linen schedule.
2. For the group, set the first day and how often to change, usually every 7 days.
3. Tap the rooms of this group, in any building.
4. For rooms changed on another day, press Add a group.
5. Press Save schedule.
After that, linen changes are set automatically while the room is occupied. If a guest leaves early or stays longer, the schedule changes by itself within an hour.', 'समूह यानी वे कमरे जहाँ एक ही दिन चादर बदलती है।
1. «चादर बदलने की सूची» दबाएँ।
2. समूह का पहला दिन और कितने दिन में बदलना है, यह लिखें, आम तौर पर 7।
3. किसी भी भवन में इस समूह के कमरों पर दबाएँ।
4. जिन कमरों में दूसरे दिन चादर बदलती है, उनके लिए «समूह जोड़ें» दबाएँ।
5. «सूची सहेजें» दबाएँ।
फिर जब तक लोग रहें, चादर बदलना अपने आप तय होगा। मेहमान पहले जाए या ज़्यादा रुके, तो सूची एक घंटे में अपने आप बदल जाएगी।'),
  ('cln_help_wave_colors', 'В окне «График смены белья» цвета другие: один цвет это одна группа, бельё меняют в один день.', 'The Linen schedule window uses other colours: one colour is one group, linen is changed on the same day.', '«चादर बदलने की सूची» में रंग अलग हैं: एक रंग एक समूह है, चादर एक ही दिन बदलती है।'),
  ('cln_help_count_t', 'Откуда берутся дела и что значат числа сверху', 'Where tasks come from and what the numbers at the top mean', 'काम कहाँ से आते हैं और ऊपर की संख्याओं का अर्थ'),
  ('cln_help_count', '«Убрать номер» появляется само в день выезда по шахматке. Можно назначить и вручную.
«Сменить бельё» назначает график или человек вручную.
Если в номер заехал новый гость, прежняя уборка закрывается сама: значит, номер уже убрали.
Числа сверху считают номера, а не людей. На число можно нажать.
Внешних гостиниц здесь нет: там убирают сами.', 'Clean the room appears by itself on the checkout day from the timeline. You can also set it by hand.
Change linen is set by the schedule or by hand.
When a new guest moves in, the earlier cleaning closes by itself: the room has already been cleaned.
The numbers at the top count rooms, not people. You can tap a number.
Outside hotels are not here: they clean their own rooms.', '«कमरा साफ़ करें» टाइमलाइन के अनुसार जाने के दिन अपने आप आता है। हाथ से भी तय कर सकते हैं।
«चादर बदलें» सूची से या हाथ से तय होता है।
कमरे में नया मेहमान आ गया तो पिछली सफ़ाई अपने आप बंद हो जाती है: यानी कमरा साफ़ हो चुका है।
ऊपर की संख्याएँ कमरों की हैं, लोगों की नहीं। संख्या पर दबा सकते हैं।
बाहर के होटल यहाँ नहीं हैं: वे खुद सफ़ाई करते हैं।'),
  ('cln_help_add_t', 'Как назначить, перенести или снять дело', 'How to set, move or remove a task', 'काम तय करना, दिन बदलना या हटाना'),
  ('cln_help_add', 'Один номер: нажмите на него, затем в «Добавить дело» выберите вид и день.
Несколько номеров: «Назначить уборку или бельё», нажмите на номера, выберите день и вид дела.
«Перенести»: выберите другой день, и дело перейдёт на него.
«Не нужно»: в этот раз не делаем, дело исчезнет из списка.', 'One room: tap it, then in Add a task choose the type and day.
Several rooms: press Set cleaning or linen, tap the rooms, choose the day and type.
Move to: choose another day and the task goes there.
Not needed: skip it this time, the task leaves the list.', 'एक कमरा: उस पर दबाएँ, फिर «काम जोड़ें» में प्रकार और दिन चुनें।
कई कमरे: «सफ़ाई या चादर तय करें» दबाएँ, कमरे चुनें, दिन और प्रकार चुनें।
«दूसरे दिन»: दूसरा दिन चुनें, काम उस दिन पर चला जाएगा।
«ज़रूरत नहीं»: इस बार नहीं करना है, काम सूची से हट जाएगा।')
ON CONFLICT (key) DO UPDATE SET ru = excluded.ru, en = excluded.en, hi = excluded.hi;
