-- 1016: тексты «Графика смены белья» с группами и волнами (ВГ 30.12)
INSERT INTO translations (key, ru, en, hi, page) VALUES
  ('cln_g_title', 'Группы', 'Groups', 'समूह', 'cleaning'),
  ('cln_g_set', 'Смена назначена', 'Linen change is set', 'चादर बदलना तय है', 'cleaning'),
  ('cln_g_never', 'Не меняем', 'No change', 'नहीं बदलते', 'cleaning'),
  ('cln_g_unset', 'Смена не назначена', 'Linen change is not set', 'चादर बदलना तय नहीं', 'cleaning'),
  ('cln_g_noneed', 'Смена не нужна', 'No change needed', 'बदलने की ज़रूरत नहीं', 'cleaning'),
  ('cln_g_empty', 'В ближайшие три месяца групп от 3 номеров нет', 'No groups of 3 rooms or more in the next three months', 'अगले तीन महीनों में 3 या अधिक कमरों का कोई समूह नहीं', 'cleaning'),
  ('cln_g_loose', 'Заезжают в разные дни: {n}. Общего дня нет, поэтому каждому номеру смена назначается от его заезда', 'Arriving on different days: {n}. There is no common day, so each room is counted from its own arrival', 'अलग-अलग दिन आते हैं: {n}। साझा दिन नहीं है, इसलिए हर कमरे की गिनती उसके आने के दिन से होती है', 'cleaning'),
  ('cln_g_saved', 'Сохранено, дела стоят в «Плане»', 'Saved, tasks are in the Plan', 'सहेजा गया, काम «योजना» में हैं', 'cleaning'),
  ('cln_g_step', 'через сколько дней менять', 'how often to change', 'कितने दिन में बदलें', 'cleaning'),
  ('cln_g_off', 'Живут {n}. Этой группе бельё не меняем', 'Staying {n}. Linen is not changed for this group', '{n} रहेंगे। इस समूह की चादर नहीं बदलते', 'cleaning'),
  ('cln_g_short', 'Живут {n}, смена не нужна', 'Staying {n}, no change needed', '{n} रहेंगे, बदलने की ज़रूरत नहीं', 'cleaning'),
  ('cln_g_on', 'Всё же назначить', 'Set a change anyway', 'फिर भी तय करें', 'cleaning'),
  ('cln_g_change', 'смена {d}', 'change {d}', '{d} को बदलें', 'cleaning'),
  ('cln_g_tile_no', 'без смены', 'no change', 'नहीं', 'cleaning'),
  ('cln_g_advice', 'Живут {n}. Советуем менять через {k}', 'Staying {n}. We suggest changing after {k}', '{n} रहेंगे। सुझाव: {k} बाद बदलें', 'cleaning'),
  ('cln_g_less', 'Меньше', 'Less', 'कम', 'cleaning'),
  ('cln_g_more', 'Больше', 'More', 'ज़्यादा', 'cleaning'),
  ('cln_g_back', 'Вернуть совет: {k}', 'Back to the suggestion: {k}', 'सुझाव पर लौटें: {k}', 'cleaning'),
  ('cln_g_dont', 'Не менять этой группе', 'Do not change for this group', 'इस समूह की न बदलें', 'cleaning'),
  ('cln_g_waves', 'Волны', 'Waves', 'लहरें', 'cleaning'),
  ('cln_g_waves_hint', 'В одной волне бельё меняют в один день. Чтобы перенести номер, выберите волну и нажмите на номер', 'Linen in one wave is changed on the same day. To move a room, choose a wave and tap the room', 'एक लहर में एक ही दिन चादर बदलती है। कमरा बदलने के लिए लहर चुनें और कमरे पर दबाएँ', 'cleaning'),
  ('cln_g_many', 'В один день: {n}. Можно разделить по дням', 'In one day: {n}. You can split them over several days', 'एक दिन में: {n}। दिनों में बाँट सकते हैं', 'cleaning'),
  ('cln_g_split', 'Разделить по этажам', 'Split by floor', 'मंज़िल से बाँटें', 'cleaning'),
  ('cln_g_first', 'первая смена', 'first change', 'पहली बार', 'cleaning'),
  ('cln_g_after', 'после {n}', 'after {n}', '{n} के बाद', 'cleaning'),
  ('cln_g_tile_hint', 'На номере день первой смены. «+1» значит, что потом будет ещё одна', 'The room shows the day of the first change. "+1" means one more change later', 'कमरे पर पहली बार बदलने का दिन है। «+1» यानी बाद में एक बार और', 'cleaning'),
  ('cln_g_early', 'Пунктир: приехали раньше группы.', 'Dashed: arrived before the group.', 'टूटी रेखा: समूह से पहले आए।', 'cleaning'),
  ('cln_g_early2', 'Меняем вместе со всеми', 'Changed together with everyone', 'सबके साथ बदलते हैं', 'cleaning'),
  ('cln_g_late', 'Уезжают позже группы', 'Leaving after the group', 'समूह के बाद जाएँगे', 'cleaning'),
  ('cln_g_bydays', 'Что получится по дням', 'What happens on each day', 'किस दिन क्या होगा', 'cleaning'),
  ('cln_g_nobody', 'В эти дни менять некому: проверьте срок', 'Nobody to change for on these days: check the number of days', 'इन दिनों किसी की चादर नहीं बदलनी: दिनों की संख्या जाँचें', 'cleaning'),
  ('cln_g_save', 'Сохранить изменения', 'Save changes', 'बदलाव सहेजें', 'cleaning'),
  ('cln_g_go', 'Запустить график', 'Start the schedule', 'सूची चालू करें', 'cleaning'),
  ('cln_g_bad', 'Первая смена должна быть между заездом и выездом группы', 'The first change must be between the arrival and departure of the group', 'पहली बार बदलना समूह के आने और जाने के बीच होना चाहिए', 'cleaning'),
  ('cln_g_warn', 'Назначьте группам смену белья:', 'Set linen changes for groups:', 'समूहों के लिए चादर बदलना तय करें:', 'cleaning'),
  ('cln_wave', 'Волна', 'Wave', 'लहर', 'cleaning'),
  ('cln_wave_add', 'Добавить волну', 'Add a wave', 'लहर जोड़ें', 'cleaning'),
  ('cln_wave_del', 'Удалить волну', 'Delete wave', 'लहर हटाएँ', 'cleaning'),
  ('cln_waves_hint', 'Выберите группу: её номера уже подставлены, срок программа советует сама. Гостям без группы смена назначается сама, от их заезда', 'Choose a group: its rooms are already filled in and the number of days is suggested. For guests without a group the change is set automatically, from their arrival', 'समूह चुनें: उसके कमरे पहले से भरे हैं और दिनों का सुझाव मिलता है। बिना समूह के मेहमानों के लिए आने के दिन से अपने आप तय होता है', 'cleaning'),
  ('cln_stay', 'Живут постоянно: команда и волонтёры', 'Permanent residents: team and volunteers', 'स्थायी निवासी: टीम और स्वयंसेवक', 'cleaning'),
  ('cln_stay_hint', 'Общий график: выберите волну и нажмите на номера. Укажите первый день и через сколько дней менять. Настраивается один раз', 'General schedule: choose a wave and tap the rooms. Set the first day and how often to change. Done once', 'सामान्य सूची: लहर चुनें और कमरों पर दबाएँ। पहला दिन और कितने दिन में बदलना है, यह लिखें। एक बार करना है', 'cleaning'),
  ('cln_waves_note', 'Один цвет: бельё меняют в один день. Пустой номер: дел нет, пока туда не заедут. Когда в номере живёт группа со своим графиком, действуют её дни. Если смену белья уже назначали вручную, вместо неё будет график', 'One colour: linen is changed on the same day. Empty room: no tasks until someone moves in. While a group with its own schedule stays in a room, its days apply. If a change was already set by hand, the schedule replaces it', 'एक रंग: एक ही दिन चादर बदलती है। खाली कमरा: लोगों के आने तक काम नहीं। अपनी सूची वाला समूह रहे तो उसके दिन चलते हैं। हाथ से तय किया हो तो उसकी जगह सूची चलेगी', 'cleaning'),
  ('cln_waves_save', 'Сохранить общий график', 'Save the general schedule', 'सामान्य सूची सहेजें', 'cleaning'),
  ('cln_waves_bad', 'Проверьте волны: первый день не раньше сегодняшнего, менять через 1–60 дней', 'Check the waves: first day not before today, change every 1–60 days', 'लहरें जाँचें: पहला दिन आज से पहले नहीं, 1–60 दिन में बदलें', 'cleaning'),
  ('cln_far', 'Смена белья по графику рассчитана на четыре месяца вперёд, дальше её ещё не видно.', 'Scheduled linen changes are worked out four months ahead, later ones are not visible yet.', 'चादर बदलने की सूची चार महीने आगे तक है, उसके बाद अभी नहीं दिखती।', 'cleaning'),
  ('cln_help_waves_t', 'График смены белья: кому и когда', 'Linen schedule: who and when', 'चादर बदलने की सूची: किसकी और कब', 'cleaning'),
  ('cln_help_wave_colors', 'В окне «График смены белья» цвета другие: один цвет это одна волна, бельё меняют в один день.', 'The Linen schedule window uses other colours: one colour is one wave, linen is changed on the same day.', '«चादर बदलने की सूची» में रंग अलग हैं: एक रंग एक लहर है, चादर एक ही दिन बदलती है।', 'cleaning'),
  ('cln_help_waves', 'Гость без группы: ничего настраивать не нужно. Смена назначается сама, от его заезда. До 7 ночей не меняем, 8–10 ночей: через 5 дней, 11–12: через 6, дольше: каждые 7 дней.
Группа (от 3 номеров): сама появляется в «Графике смены белья» за три месяца до заезда.
1. Нажмите «График смены белья» и выберите группу.
2. Проверьте срок. Программа советует его по длине проживания, изменить можно кнопками − и +.
3. Если номеров много, разделите их на волны: у каждой волны свой день. Выберите волну и нажмите на номера.
4. Нажмите «Запустить график».
Не запустили: каждому номеру группы смена назначится от заезда, как обычному гостю.
Приехали на 1–3 дня раньше группы: меняем вместе со всеми. Приехали намного раньше: сначала будет своя смена, потом вместе с группой.
Команда и волонтёры живут по общему графику: откройте «Живут постоянно», распределите номера по волнам и сохраните. Делается один раз.
Бельё не меняем, если прожили меньше 3 ночей или до выезда осталось 2 ночи и меньше.
Попросили раньше: откройте номер, добавьте «Сменить бельё» и отметьте, когда сменили. У гостя без группы следующая смена будет считаться от этого дня.
Гость продлил или уехал раньше: дела изменятся сами в течение часа.', 'Guest without a group: nothing to set up. The change is set automatically, from their arrival. Up to 7 nights: no change, 8–10 nights: after 5 days, 11–12: after 6, longer: every 7 days.
Group (3 rooms or more): appears in the Linen schedule by itself three months before arrival.
1. Press Linen schedule and choose the group.
2. Check the number of days. It is suggested from the length of stay, change it with − and +.
3. If there are many rooms, split them into waves: each wave has its own day. Choose a wave and tap the rooms.
4. Press Start the schedule.
Not started: each room of the group is counted from its arrival, like an ordinary guest.
Arrived 1–3 days before the group: changed together with everyone. Arrived much earlier: first their own change, then with the group.
Team and volunteers follow the general schedule: open Permanent residents, put the rooms into waves and save. Done once.
Linen is not changed if they have stayed less than 3 nights or have 2 nights or less left.
Asked earlier: open the room, add Change linen and mark it when done. For a guest without a group the next change is counted from that day.
A guest stays longer or leaves early: the tasks change by themselves within an hour.', 'बिना समूह का मेहमान: कुछ तय नहीं करना है। आने के दिन से अपने आप तय होता है। 7 रात तक नहीं बदलते, 8–10 रात: 5 दिन बाद, 11–12: 6 दिन बाद, ज़्यादा: हर 7 दिन।
समूह (3 या अधिक कमरे): आने से तीन महीने पहले «चादर बदलने की सूची» में अपने आप दिखता है।
1. «चादर बदलने की सूची» दबाएँ और समूह चुनें।
2. दिनों की संख्या जाँचें। रहने की अवधि से सुझाव मिलता है, − और + से बदलें।
3. कमरे ज़्यादा हों तो लहरों में बाँटें: हर लहर का अपना दिन है। लहर चुनें और कमरों पर दबाएँ।
4. «सूची चालू करें» दबाएँ।
चालू नहीं किया: समूह के हर कमरे की गिनती आने के दिन से होगी, जैसे आम मेहमान की।
समूह से 1–3 दिन पहले आए: सबके साथ बदलते हैं। बहुत पहले आए: पहले अपनी बारी, फिर समूह के साथ।
टीम और स्वयंसेवक सामान्य सूची से चलते हैं: «स्थायी निवासी» खोलें, कमरों को लहरों में रखें और सहेजें। एक बार करना है।
3 रात से कम रहे हों या 2 रात या कम बची हों तो चादर नहीं बदलते।
पहले माँगा: कमरा खोलें, «चादर बदलें» जोड़ें और बदलने पर निशान लगाएँ। बिना समूह के मेहमान की अगली गिनती उसी दिन से होगी।
मेहमान ज़्यादा रुके या पहले जाए: काम एक घंटे में अपने आप बदल जाएँगे।', 'cleaning'),
  ('cln_help_count', '«Убрать номер» появляется само в день выезда по шахматке. Можно назначить и вручную.
«Сменить бельё» назначается само или вручную.
Если в номер заехал новый гость, прежняя уборка закрывается сама: значит, номер уже убрали.
Числа сверху считают номера, а не людей. На число можно нажать.
Внешних гостиниц здесь нет: там убирают сами.', 'Clean the room appears by itself on the checkout day from the timeline. You can also set it by hand.
Change linen is set automatically or by hand.
When a new guest moves in, the earlier cleaning closes by itself: the room has already been cleaned.
The numbers at the top count rooms, not people. You can tap a number.
Outside hotels are not here: they clean their own rooms.', '«कमरा साफ़ करें» टाइमलाइन के अनुसार जाने के दिन अपने आप आता है। हाथ से भी तय कर सकते हैं।
«चादर बदलें» अपने आप या हाथ से तय होता है।
कमरे में नया मेहमान आ गया तो पिछली सफ़ाई अपने आप बंद हो जाती है: यानी कमरा साफ़ हो चुका है।
ऊपर की संख्याएँ कमरों की हैं, लोगों की नहीं। संख्या पर दबा सकते हैं।
बाहर के होटल यहाँ नहीं हैं: वे खुद सफ़ाई करते हैं।', 'cleaning')
ON CONFLICT (key) DO UPDATE SET ru = excluded.ru, en = excluded.en, hi = excluded.hi;
