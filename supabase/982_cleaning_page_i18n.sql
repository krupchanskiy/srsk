-- 982: График белья на 60 дней вперёд (вкладка «План» показывает восемь недель) и переводы страницы «Уборка»
CREATE OR REPLACE FUNCTION linen_schedule_sync(p_rooms UUID[] DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
    CREATE TEMP TABLE _linen_due ON COMMIT DROP AS
    SELECT s.room_id, g::date AS d
    FROM room_linen_schedule s
    CROSS JOIN LATERAL generate_series(s.start_date::timestamp, (today + 60)::timestamp, make_interval(days => s.every_days)) g
    WHERE (p_rooms IS NULL OR s.room_id = ANY (p_rooms))
      AND g::date >= today
      -- в день заезда бельё свежее, в день выезда номер убирают целиком
      AND EXISTS (SELECT 1 FROM residents r
                  WHERE r.room_id = s.room_id AND r.status IN ('booked', 'confirmed')
                    AND r.check_in < g::date AND (r.check_out IS NULL OR r.check_out > g::date));

    DELETE FROM room_cleanings c
    WHERE c.auto_date >= today AND NOT c.completed
      AND (p_rooms IS NULL OR c.room_id = ANY (p_rooms))
      AND NOT EXISTS (SELECT 1 FROM _linen_due x WHERE x.room_id = c.room_id AND x.d = c.auto_date);

    INSERT INTO room_cleanings (room_id, start_date, end_date, type, auto_date)
    SELECT room_id, d, d, 'linen', d FROM _linen_due
    ON CONFLICT (room_id, auto_date) WHERE auto_date IS NOT NULL DO NOTHING;

    DROP TABLE _linen_due;
END $$;

INSERT INTO translations (key, ru, en, hi, page) VALUES
  ('cln_add', 'Добавить дело', 'Add a task', 'काम जोड़ें', 'cleaning'),
  ('cln_add_clean', 'Добавить уборку', 'Add cleaning', 'सफ़ाई जोड़ें', 'cleaning'),
  ('cln_add_linen', 'Добавить смену белья', 'Add linen change', 'चादर बदलना जोड़ें', 'cleaning'),
  ('cln_add_many', 'Добавить для нескольких номеров', 'Add for several rooms', 'कई कमरों के लिए जोड़ें', 'cleaning'),
  ('cln_added', 'Добавлено', 'Added', 'जोड़ा गया', 'cleaning'),
  ('cln_after_leave', 'Убрать номер', 'Clean the room', 'कमरा साफ़ करें', 'cleaning'),
  ('cln_after_leave_hint', 'Первыми те, куда раньше заедут. Нажмите на номер, чтобы открыть его карточку', 'Rooms with the earliest arrivals come first. Tap a room to open its card', 'जहाँ पहले मेहमान आएँगे, वे कमरे ऊपर हैं। कार्ड खोलने के लिए कमरे पर दबाएँ', 'cleaning'),
  ('cln_ahead', 'Дальше', 'Coming up', 'आगे', 'cleaning'),
  ('cln_all_done', 'Всё сделано, ни один номер не ждёт', 'All done, no rooms are waiting', 'सब हो गया, कोई कमरा बाकी नहीं', 'cleaning'),
  ('cln_bad_date', 'Выберите день: сегодня или позже', 'Choose today or a later day', 'आज या बाद का दिन चुनें', 'cleaning'),
  ('cln_booking', 'Бронь', 'Booking', 'बुकिंग', 'cleaning'),
  ('cln_days', 'дней', 'days', 'दिन', 'cleaning'),
  ('cln_days_every', 'Через сколько дней', 'Interval in days', 'कितने दिनों में', 'cleaning'),
  ('cln_done_c', 'Убрано', 'Cleaned', 'साफ़ हो गया', 'cleaning'),
  ('cln_done_l', 'Бельё сменили', 'Linen changed', 'चादर बदल दी', 'cleaning'),
  ('cln_earlier', 'Раньше', 'Earlier', 'पहले', 'cleaning'),
  ('cln_empty_room', 'Номер свободен', 'Room free', 'कमरा खाली', 'cleaning'),
  ('cln_every', 'каждые', 'every', 'हर', 'cleaning'),
  ('cln_floor', 'Этаж', 'Floor', 'मंज़िल', 'cleaning'),
  ('cln_free', 'Живут, но ни в одной волне: {n}', 'Occupied but not in any wave: {n}', 'लोग रहते हैं, पर किसी समूह में नहीं: {n}', 'cleaning'),
  ('cln_free_none', 'Все номера, где живут, есть в графике', 'All occupied rooms are in the schedule', 'सभी रहने वाले कमरे सूची में हैं', 'cleaning'),
  ('cln_from', 'начиная с', 'starting', 'से शुरू', 'cleaning'),
  ('cln_go_plan', 'Показать в «Плане»', 'Show in Plan', 'योजना में दिखाएँ', 'cleaning'),
  ('cln_go_rooms', 'Показать в «Номерах»', 'Show in Rooms', 'कमरों में दिखाएँ', 'cleaning'),
  ('cln_guest', 'Гость', 'Guest', 'मेहमान', 'cleaning'),
  ('cln_h_clean', 'уборка', 'cleaning', 'सफ़ाई', 'cleaning'),
  ('cln_h_empty', 'Пока ничего не отмечено', 'Nothing marked yet', 'अभी कुछ चिह्नित नहीं', 'cleaning'),
  ('cln_h_leave', 'уборка после выезда', 'cleaning after checkout', 'जाने के बाद सफ़ाई', 'cleaning'),
  ('cln_h_linen', 'бельё', 'linen', 'चादर', 'cleaning'),
  ('cln_help', 'Как это работает', 'How it works', 'यह कैसे काम करता है', 'cleaning'),
  ('cln_help_add', 'Для одного номера: нажмите на номер, затем «Добавить дело», выберите вид и день. Галочка «Повторять» ставит номер в график смены белья.
Для нескольких: «Добавить для нескольких номеров», отметьте номера, выберите день и вид дела.
Перенести: в карточке номера выберите новый день.
«Не нужно»: дело уйдёт из списка без отметки, что его сделали.', 'For one room: tap the room, then in Add a task choose the type and day. The Repeat box puts the room in the linen schedule.
For several: press Add for several rooms, tap the rooms, choose the day and type.
To move: choose a new day in the room card.
Not needed: the task leaves the list without being marked as done.', 'एक कमरे के लिए: कमरे पर दबाएँ, फिर «काम जोड़ें» में प्रकार और दिन चुनें। «दोहराएँ» कमरे को चादर की सूची में रखता है।
कई के लिए: «कई कमरों के लिए जोड़ें», कमरे चुनें, दिन और प्रकार चुनें।
दिन बदलना: कमरे के कार्ड में नया दिन चुनें।
«ज़रूरत नहीं»: काम बिना हुए के निशान के सूची से हट जाएगा।', 'cleaning'),
  ('cln_help_add_t', 'Как добавить, перенести или убрать дело', 'How to add, move or remove a task', 'काम जोड़ना, बदलना या हटाना', 'cleaning'),
  ('cln_help_c', 'Красный: убрать номер', 'Red: clean the room', 'लाल: कमरा साफ़ करें', 'cleaning'),
  ('cln_help_colors_t', 'Что значат цвета', 'What the colours mean', 'रंगों का अर्थ', 'cleaning'),
  ('cln_help_count', '«Убрать номер» появляется само в день выезда по шахматке. Ещё уборку можно назначить вручную или поставить номеру состояние «Не убран».
«Сменить бельё» ставит график или человек вручную.
Заехал новый гость, значит, номер уже убран: уборка после прошлого выезда закрывается сама.
Числа сверху это номера, а не люди: просрочено, на сегодня, на завтра и на 7 дней вперёд. На число можно нажать. Если в номере нужно и убрать, и сменить бельё, номер посчитан один раз.
Внешние гостиницы здесь не показаны: они убирают сами.', 'Clean the room appears by itself on the checkout day from the timeline. You can also add cleaning by hand or set the room status to Not cleaned.
Change linen comes from the schedule or is added by hand.
When a new guest arrives, the room is already clean: cleaning after the previous checkout closes by itself.
The numbers at the top count rooms, not people: overdue, today, tomorrow and the next 7 days. You can tap a number. A room that needs both cleaning and linen is counted once.
Outside hotels are not shown: they clean their own rooms.', '«कमरा साफ़ करें» टाइमलाइन के अनुसार जाने के दिन अपने आप आता है। सफ़ाई हाथ से भी जोड़ सकते हैं या कमरे को «साफ़ नहीं» कर सकते हैं।
«चादर बदलें» सूची से आता है या हाथ से जोड़ा जाता है।
नया मेहमान आ गया, यानी कमरा साफ़ है: पिछली सफ़ाई अपने आप बंद हो जाती है।
ऊपर की संख्याएँ कमरों की हैं, लोगों की नहीं: समय निकल गया, आज, कल और अगले 7 दिन। संख्या पर दबा सकते हैं। सफ़ाई और चादर दोनों हों तो कमरा एक बार गिना जाता है।
बाहर के होटल यहाँ नहीं हैं: वे खुद सफ़ाई करते हैं।', 'cleaning'),
  ('cln_help_count_t', 'Откуда берутся дела и как считается', 'Where tasks come from and how they are counted', 'काम कहाँ से आते हैं और गिनती कैसे होती है', 'cleaning'),
  ('cln_help_do', 'Те же дела списком. Первыми стоят номера, куда раньше заедут. Сделали работу, нажмите «Убрано» или «Бельё сменили». Ошиблись, нажмите «Отменить» под списком, пока страница открыта.
«Ближайшие дни»: дела на завтра и две недели вперёд. «Сделано за месяц»: что и когда отметили.
«Давно ждут отметки»: выезд был больше недели назад, а отметки «Убрано» нет. Если всё давно убрано, их можно отметить одной кнопкой. Если туда заедут в ближайшие 7 дней, номер сам поднимется наверх.', 'The same tasks as a list. Rooms with the earliest arrivals come first. When done, press Cleaned or Linen changed. If it was a mistake, press Undo below the list while the page is open.
Coming days: tasks for tomorrow and two weeks ahead. Done in the last month: what was marked and when.
Waiting a long time: checkout was over a week ago and nobody marked the room as cleaned. If they are all clean, mark them with one button. If someone arrives within 7 days, the room moves to the top.', 'वही काम सूची में। जहाँ पहले मेहमान आएँगे, वे ऊपर हैं। काम हो जाए तो «साफ़ हो गया» या «चादर बदल दी» दबाएँ। गलती हो तो पेज खुला रहते सूची के नीचे «वापस लें» दबाएँ।
आने वाले दिन: कल और दो हफ़्ते आगे के काम। पिछले महीने में हुआ: क्या और कब चिह्नित हुआ।
लंबे समय से बाकी: एक हफ़्ते से पहले गए, पर साफ़ का निशान नहीं। सब साफ़ हों तो एक बटन से चिह्नित करें। 7 दिनों में कोई आने वाला हो तो कमरा ऊपर आ जाएगा।', 'cleaning'),
  ('cln_help_do_t', 'Вкладка «Дела»: что сделать сейчас', 'Tasks tab: what to do now', 'काम: अभी क्या करना है', 'cleaning'),
  ('cln_help_free', 'Белый в «Плане»: номер свободен', 'White in Plan: the room is free', 'योजना में सफ़ेद: कमरा खाली है', 'cleaning'),
  ('cln_help_l', 'Голубой: сменить бельё', 'Light blue: change linen', 'हल्का नीला: चादर बदलें', 'cleaning'),
  ('cln_help_lives', 'Сиреневый в «Плане»: в эти дни в номере живут', 'Lilac in Plan: the room is occupied on these days', 'योजना में बैंगनी: इन दिनों कमरे में लोग हैं', 'cleaning'),
  ('cln_help_ma', 'Коричневый: ремонт', 'Brown: repair', 'भूरा: मरम्मत', 'cleaning'),
  ('cln_help_mo', 'В полоску: консервация', 'Striped: mothballed', 'धारीदार: बंद (संरक्षित)', 'cleaning'),
  ('cln_help_none', 'Серый в «Номерах»: дел нет', 'Grey in Rooms: no tasks', 'कमरों में स्लेटी: काम नहीं', 'cleaning'),
  ('cln_help_plan', 'Строка это номер, столбец это день. Сиреневые клетки: в эти дни в номере живут или будут жить по броням из шахматки. Белые: номер свободен. В клетке написано дело, если оно есть.
Нажмите на клетку, чтобы добавить дело на этот день. «Дальше» показывает следующие две недели, всего до восьми недель.', 'A row is a room, a column is a day. Lilac cells: the room is or will be occupied according to bookings in the timeline. White: the room is free. A task is written in its cell.
Tap a cell to add a task for that day. Later shows the next two weeks, up to eight weeks in total.', 'पंक्ति कमरा है, स्तंभ दिन है। बैंगनी: टाइमलाइन की बुकिंग के अनुसार कमरे में लोग हैं या होंगे। सफ़ेद: कमरा खाली। काम हो तो खाने में लिखा है।
उस दिन का काम जोड़ने के लिए खाने पर दबाएँ। «आगे» अगले दो हफ़्ते दिखाता है, कुल आठ हफ़्ते तक।', 'cleaning'),
  ('cln_help_plan_t', 'Вкладка «План»: две недели вперёд', 'Plan tab: two weeks ahead', 'योजना: दो हफ़्ते आगे', 'cleaning'),
  ('cln_help_rooms', 'Все номера по домам и этажам. Сверху дни: «Сейчас» показывает всё, что ждёт к сегодняшнему дню, вместе с просроченным. Нажмите на другой день, чтобы увидеть дела этого дня.
Нажмите на номер, откроется его карточка: кто живёт, когда следующий заезд, что нужно сделать.', 'All rooms by building and floor. Days are at the top: Now shows everything waiting as of today, including overdue. Tap another day to see its tasks.
Tap a room to open its card: who is staying, the next arrival, what needs doing.', 'सभी कमरे भवन और मंज़िल से। ऊपर दिन हैं: «अभी» में आज तक का सारा बाकी काम है। दूसरे दिन पर दबाएँ तो उस दिन के काम दिखेंगे।
कमरे पर दबाएँ तो कार्ड खुलेगा: कौन रहता है, अगला आगमन कब, क्या करना है।', 'cleaning'),
  ('cln_help_rooms_t', 'Вкладка «Номера»: где и в какой день', 'Rooms tab: where and on which day', 'कमरे: कहाँ और किस दिन', 'cleaning'),
  ('cln_help_state', 'Внизу карточки номера: Готов, Не убран, Ремонт, Консервация. Это то же состояние, что и в шахматке: поменяли здесь, изменилось и там.', 'At the bottom of the room card: Ready, Not cleaned, Repair, Mothballed. It is the same status as in the timeline: change it here and it changes there.', 'कमरे के कार्ड में नीचे: तैयार, साफ़ नहीं, मरम्मत, बंद। यही स्थिति टाइमलाइन में है: यहाँ बदलें तो वहाँ भी बदलेगी।', 'cleaning'),
  ('cln_help_state_t', 'Состояние номера: ремонт и консервация', 'Room status: repair and mothballing', 'कमरे की स्थिति: मरम्मत और बंद', 'cleaning'),
  ('cln_help_wave_colors', 'В окне «График смены белья» цвета другие: каждый цвет это своя волна, то есть номера, где бельё меняют в один день.', 'The Linen schedule window uses other colours: each colour is one wave, the rooms where linen is changed on the same day.', 'चादर की सूची में रंग अलग हैं: हर रंग एक समूह है, यानी वे कमरे जहाँ एक ही दिन चादर बदलती है।', 'cleaning'),
  ('cln_help_waves', 'Волна это номера, в которых бельё меняют в один день. У волны есть первый день и шаг, обычно 7 дней.
1. Нажмите «График смены белья».
2. Выберите волну, поставьте первый день.
3. Нажмите на номера этой волны в любом доме: Гостевой дом, Вайрагья-ашрам, коттеджи.
4. «Ещё волна»: другие номера на следующий день или через день.
5. «Сохранить график».
Дальше дела ставятся сами на два месяца вперёд, пока в номере живут. Гость уехал раньше или остался дольше, график подстроится в течение часа. В день заезда и в день выезда смена белья не ставится.', 'A wave is a set of rooms where linen is changed on the same day. It has a first day and an interval, usually 7 days.
1. Press Linen schedule.
2. Choose a wave and set its first day.
3. Tap the rooms of this wave in any building: Guest House, Vairagya Ashram, cottages.
4. Add a wave: other rooms on the next day or every other day.
5. Save schedule.
After that, tasks are set automatically two months ahead while the room is occupied. If a guest leaves early or stays longer, the schedule adjusts within an hour. No linen change is set on arrival or departure day.', 'समूह यानी वे कमरे जहाँ एक ही दिन चादर बदलती है। उसका पहला दिन और अंतर होता है, आम तौर पर 7 दिन।
1. «चादर बदलने की सूची» दबाएँ।
2. समूह चुनें, पहला दिन रखें।
3. किसी भी भवन में इस समूह के कमरों पर दबाएँ।
4. «एक और समूह»: दूसरे कमरे अगले दिन या एक दिन छोड़कर।
5. «सूची सहेजें»।
फिर जब तक लोग रहें, दो महीने आगे तक काम अपने आप तय होंगे। मेहमान पहले जाए या ज़्यादा रुके तो सूची एक घंटे में बदल जाएगी। आने और जाने के दिन चादर बदलना तय नहीं होता।', 'cleaning'),
  ('cln_help_waves_t', 'График смены белья: волны', 'Linen schedule: waves', 'चादर की सूची: समूह', 'cleaning'),
  ('cln_history', 'Сделано за месяц', 'Done in the last month', 'पिछले महीने में हुआ', 'cleaning'),
  ('cln_just_done', 'Отмечено сейчас', 'Marked just now', 'अभी चिह्नित', 'cleaning'),
  ('cln_later', 'Дальше', 'Later', 'आगे', 'cleaning'),
  ('cln_leaving', 'Выезжают {d}: {n}', 'Leaving {d}: {n}', '{d} को जाएँगे: {n}', 'cleaning'),
  ('cln_left', 'Выехали {d}: {n}', 'Left {d}: {n}', '{d} को गए: {n}', 'cleaning'),
  ('cln_linen', 'Сменить бельё', 'Change linen', 'चादर बदलें', 'cleaning'),
  ('cln_linen_hint', 'В этих номерах живут', 'People are staying in these rooms', 'इन कमरों में लोग रहते हैं', 'cleaning'),
  ('cln_linen_on', 'Назначено на {d}', 'Set for {d}', '{d} के लिए तय', 'cleaning'),
  ('cln_linen_today', 'Назначено на сегодня', 'Set for today', 'आज के लिए तय', 'cleaning'),
  ('cln_linen_was', 'Нужно было {d}', 'Was due {d}', '{d} को करना था', 'cleaning'),
  ('cln_live', 'Живут: {n}', 'Staying: {n}', 'रह रहे हैं: {n}', 'cleaning'),
  ('cln_live_till', 'Живут до {d}: {n}', 'Staying until {d}: {n}', '{d} तक रहेंगे: {n}', 'cleaning'),
  ('cln_lives', 'В номере живут (по броням)', 'Room occupied (by bookings)', 'कमरे में लोग हैं (बुकिंग से)', 'cleaning'),
  ('cln_move', 'Перенести', 'Move to', 'दूसरे दिन', 'cleaning'),
  ('cln_need_c', 'Нужно убрать', 'Needs cleaning', 'साफ़ करना है', 'cleaning'),
  ('cln_need_l', 'Нужно сменить бельё', 'Needs a linen change', 'चादर बदलनी है', 'cleaning'),
  ('cln_next', 'Следующий заезд {d}', 'Next arrival {d}', 'अगला आगमन {d}', 'cleaning'),
  ('cln_no_jobs', 'нет дел', 'no tasks', 'काम नहीं', 'cleaning'),
  ('cln_no_jobs_l', 'Дел нет', 'No tasks', 'काम नहीं', 'cleaning'),
  ('cln_no_linen', 'Живут, а смена белья дальше не назначена:', 'Occupied, but no further linen change is set:', 'लोग रहते हैं, पर आगे चादर बदलना तय नहीं:', 'cleaning'),
  ('cln_nobody', 'Сейчас никто не живёт', 'Nobody is staying now', 'अभी कोई नहीं रहता', 'cleaning'),
  ('cln_not_marked_out', 'Выезд был {d}, но не отмечен: {n}', 'Checkout was {d} but is not marked: {n}', 'जाना {d} को था, पर चिह्नित नहीं: {n}', 'cleaning'),
  ('cln_now', 'Сейчас', 'Now', 'अभी', 'cleaning'),
  ('cln_old', 'Давно ждут отметки: {n}', 'Waiting a long time to be marked: {n}', 'लंबे समय से बाकी: {n}', 'cleaning'),
  ('cln_old_all', 'Все эти номера уже убраны', 'All these rooms are already clean', 'ये सभी कमरे साफ़ हैं', 'cleaning'),
  ('cln_old_confirm', 'Отметить убранными {n}?', 'Mark {n} as cleaned?', '{n} साफ़ चिह्नित करें?', 'cleaning'),
  ('cln_old_hint', 'Выезд был больше недели назад, и с тех пор никто не заезжал. Если заезд будет в ближайшие 7 дней, номер сам поднимется наверх', 'Checkout was over a week ago and nobody has arrived since. If someone arrives within 7 days, the room moves to the top', 'एक हफ़्ते से ज़्यादा पहले गए, तब से कोई नहीं आया। 7 दिनों में कोई आने वाला हो तो कमरा ऊपर आ जाएगा', 'cleaning'),
  ('cln_open_waves', 'Открыть график белья', 'Open linen schedule', 'चादर की सूची खोलें', 'cleaning'),
  ('cln_overdue', 'Просрочено', 'Overdue', 'समय निकल गया', 'cleaning'),
  ('cln_pick_all', 'Выбрать все', 'Select all', 'सभी चुनें', 'cleaning'),
  ('cln_pick_none', 'Снять все', 'Clear all', 'सभी हटाएँ', 'cleaning'),
  ('cln_pick_rooms', 'Нажмите на номера. Выбрано: {n}', 'Tap the rooms. Selected: {n}', 'कमरों पर दबाएँ। चुने गए: {n}', 'cleaning'),
  ('cln_picked', 'выбран', 'selected', 'चुना गया', 'cleaning'),
  ('cln_plan_hint', 'Нажмите на клетку, чтобы добавить дело на этот день', 'Tap a cell to add a task for that day', 'उस दिन का काम जोड़ने के लिए खाने पर दबाएँ', 'cleaning'),
  ('cln_repeat', 'Повторять, пока живут: каждые', 'Repeat while occupied: every', 'जब तक लोग रहें, दोहराएँ: हर', 'cleaning'),
  ('cln_room', 'Номер', 'Room', 'कमरा', 'cleaning'),
  ('cln_sch', 'Каждые {k} дн., ближайшая по графику {d}', 'Every {k} days, next scheduled {d}', 'हर {k} दिन, अगली बार {d}', 'cleaning'),
  ('cln_set_on', 'Уборка назначена на {d}', 'Cleaning set for {d}', 'सफ़ाई {d} के लिए तय', 'cleaning'),
  ('cln_skip', 'Не нужно', 'Not needed', 'ज़रूरत नहीं', 'cleaning'),
  ('cln_skip_confirm', 'Убрать это дело из списка?', 'Remove this task from the list?', 'यह काम सूची से हटाएँ?', 'cleaning'),
  ('cln_soon', 'Ближайшие дни: завтра и две недели вперёд', 'Coming days: tomorrow and two weeks ahead', 'आने वाले दिन: कल और दो हफ़्ते आगे', 'cleaning'),
  ('cln_state', 'Состояние номера', 'Room status', 'कमरे की स्थिति', 'cleaning'),
  ('cln_state_confirm', '{r}: поставить «{s}»?', '{r}: set “{s}”?', '{r}: “{s}” करें?', 'cleaning'),
  ('cln_state_hint', 'То же состояние видно в шахматке', 'The timeline shows the same status', 'यही स्थिति टाइमलाइन में भी दिखती है', 'cleaning'),
  ('cln_state_lives', 'В этом номере сейчас живут', 'People are staying in this room now', 'इस कमरे में अभी लोग रहते हैं', 'cleaning'),
  ('cln_still_live', 'В номере ещё живут: {n}', 'Still staying in the room: {n}', 'कमरे में अभी भी रहते हैं: {n}', 'cleaning'),
  ('cln_summary', 'Сейчас ждут {n}: убрать {c}, сменить бельё {l}', 'Waiting now: {n}. To clean: {c}, linen: {l}', 'अभी बाकी: {n}. सफ़ाई: {c}, चादर: {l}', 'cleaning'),
  ('cln_t_clean', 'убрать', 'clean', 'सफ़ाई', 'cleaning'),
  ('cln_t_closed', 'консерв.', 'closed', 'बंद', 'cleaning'),
  ('cln_t_linen', 'бельё', 'linen', 'चादर', 'cleaning'),
  ('cln_t_lives', 'живут', 'occupied', 'रहते हैं', 'cleaning'),
  ('cln_t_repair', 'ремонт', 'repair', 'मरम्मत', 'cleaning'),
  ('cln_tab_do', 'Дела', 'Tasks', 'काम', 'cleaning'),
  ('cln_tab_do_sub', 'что сделать сейчас', 'what to do now', 'अभी क्या करना है', 'cleaning'),
  ('cln_tab_plan', 'План', 'Plan', 'योजना', 'cleaning'),
  ('cln_tab_plan_sub', 'на две недели', 'for two weeks', 'दो हफ़्तों की', 'cleaning'),
  ('cln_tab_rooms', 'Номера', 'Rooms', 'कमरे', 'cleaning'),
  ('cln_tab_rooms_sub', 'где, по домам и этажам', 'where, by building and floor', 'कहाँ, भवन और मंज़िल से', 'cleaning'),
  ('cln_today', 'сегодня', 'today', 'आज', 'cleaning'),
  ('cln_today_w', 'Сегодня', 'Today', 'आज', 'cleaning'),
  ('cln_tomorrow_w', 'Завтра', 'Tomorrow', 'कल', 'cleaning'),
  ('cln_undo', 'Отменить', 'Undo', 'वापस लें', 'cleaning'),
  ('cln_unschedule', 'Убрать номер из графика', 'Remove room from the schedule', 'कमरा सूची से हटाएँ', 'cleaning'),
  ('cln_wave', 'Волна', 'Wave', 'समूह', 'cleaning'),
  ('cln_wave_add', 'Ещё волна', 'Add a wave', 'एक और समूह', 'cleaning'),
  ('cln_wave_del', 'Убрать волну', 'Remove wave', 'समूह हटाएँ', 'cleaning'),
  ('cln_waves', 'График смены белья', 'Linen schedule', 'चादर बदलने की सूची', 'cleaning'),
  ('cln_waves_bad', 'Проверьте волны: день не раньше сегодняшнего, шаг от 1 до 60 дней', 'Check the waves: day not before today, interval 1 to 60 days', 'समूह जाँचें: दिन आज से पहले नहीं, अंतर 1 से 60 दिन', 'cleaning'),
  ('cln_waves_colors', 'Цвет здесь показывает волну: какие номера меняют в один день. На остальных вкладках смена белья всегда голубая', 'Colour here shows the wave: rooms changed on the same day. On the other tabs, linen change is always light blue', 'यहाँ रंग समूह दिखाता है: जिन कमरों में एक ही दिन चादर बदलती है। बाकी जगह चादर बदलना हमेशा हल्का नीला है', 'cleaning'),
  ('cln_waves_hint', 'Каждая волна это свой день. Выберите волну и нажмите на её номера. Дальше смена белья ставится сама, пока в номере живут', 'Each wave is its own day. Choose a wave and tap its rooms. After that, linen changes are set automatically while the room is occupied', 'हर समूह का अपना दिन है। समूह चुनें और उसके कमरों पर दबाएँ। फिर जब तक लोग रहें, चादर बदलना अपने आप तय होगा', 'cleaning'),
  ('cln_waves_note', 'Пустой номер тоже можно добавить: дела появятся, когда туда заедут. В день заезда и в день выезда смена белья не ставится. Смены, записанные раньше вручную на эти номера, график заменит', 'You can add an empty room too: tasks appear once someone moves in. No linen change is set on arrival or departure day. The schedule replaces linen changes entered by hand for these rooms', 'खाली कमरा भी जोड़ सकते हैं: लोगों के आने पर काम दिखेंगे। आने और जाने के दिन चादर बदलना तय नहीं होता। इन कमरों के हाथ से लिखे काम सूची से बदल जाएँगे', 'cleaning'),
  ('cln_waves_save', 'Сохранить график', 'Save schedule', 'सूची सहेजें', 'cleaning'),
  ('cln_waves_saved', 'График сохранён, дела стоят в «Плане»', 'Schedule saved, tasks are in Plan', 'सूची सहेजी गई, काम योजना में हैं', 'cleaning'),
  ('cln_week', '7 дней вперёд', 'Next 7 days', 'अगले 7 दिन', 'cleaning'),
  ('cln_when', 'Когда', 'When', 'कब', 'cleaning')
ON CONFLICT (key) DO UPDATE SET ru = EXCLUDED.ru, en = EXCLUDED.en, hi = EXCLUDED.hi, page = EXCLUDED.page;
