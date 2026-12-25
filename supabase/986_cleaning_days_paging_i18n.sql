-- 986: «Уборка» — дни листаются неделями, «Сейчас» всегда первый и возвращает к сегодня (ВГ 25.12): справка
UPDATE translations SET
  ru = replace(ru, 'Прокрутите дни влево, чтобы посмотреть прошедшие, до двух месяцев назад:', '«Раньше» и «Дальше» листают по неделе, до восьми недель в каждую сторону, «Сейчас» возвращает к сегодняшнему дню. В прошедших днях'),
  en = replace(en, 'Scroll the days left to see past days, up to two months back:', 'Earlier and Later move by a week, up to eight weeks each way; Now returns to today. On past days'),
  hi = replace(hi, 'बीते दिन देखने के लिए दिनों को बाईं ओर खिसकाएँ, दो महीने पीछे तक:', '«पहले» और «आगे» एक-एक हफ़्ता बदलते हैं, दोनों ओर आठ हफ़्ते तक; «अभी» आज पर लौटाता है। बीते दिनों में')
WHERE key = 'cln_help_rooms';
UPDATE translations SET
  ru = replace(ru, 'всего до восьми недель. «Раньше»', 'всего до восьми недель, «Сегодня» возвращает обратно. «Раньше»'),
  en = replace(en, 'up to eight weeks in total. Earlier', 'up to eight weeks in total; Today brings you back. Earlier'),
  hi = replace(hi, 'कुल आठ हफ़्ते तक। «पहले»', 'कुल आठ हफ़्ते तक; «आज» वापस लाता है। «पहले»')
WHERE key = 'cln_help_plan';
