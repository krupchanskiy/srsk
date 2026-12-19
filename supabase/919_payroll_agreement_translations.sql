-- 919: переводы договорённости сотрудника и расчёта в окне «Выплатить» (918)
INSERT INTO translations (key, ru, en, hi, context) VALUES
  ('fin_payroll_agreement', 'Договорённость', 'Agreement', 'समझौता', 'Финансы'),
  ('fin_payroll_agreement_amount_ph', 'сумма', 'amount', 'राशि', 'Финансы'),
  ('fin_payroll_agreement_amount_hint', 'Сколько за месяц пребывания. Само не начисляется — подсказка при выплате', 'Amount per month of stay. Not accrued automatically — a hint when paying', 'प्रवास के प्रति माह राशि। स्वतः नहीं जुड़ती — भुगतान के समय संकेत', 'Финансы'),
  ('fin_payroll_agreement_note_ph', 'Договорённость словами: напр. «$200 в месяц в рупиях, только когда здесь»', 'Agreement in words: e.g. “$200 a month in rupees, only when here”', 'शब्दों में समझौता: जैसे “$200 प्रति माह रुपये में, केवल जब यहाँ हों”', 'Финансы'),
  ('fin_payroll_ag_was_here', 'Был здесь', 'Was here', 'यहाँ थे', 'Финансы'),
  ('fin_payroll_ag_mode_month', 'Целиком за месяц', 'Whole month', 'पूरा महीना', 'Финансы'),
  ('fin_payroll_ag_mode_days', 'По дням', 'By days', 'दिनों के अनुसार', 'Финансы'),
  ('fin_payroll_ag_rate_label', 'Курс', 'Rate', 'दर', 'Финансы'),
  ('fin_payroll_ag_apply', 'Подставить во «Всего за месяц»', 'Put into “Total for month”', '“महीने का कुल” में डालें', 'Финансы'),
  ('fin_payroll_ag_bad_dates', 'Проверьте даты: «по» раньше «с»', 'Check the dates: “to” is before “from”', 'तिथियाँ जाँचें: “तक” “से” से पहले है', 'Финансы'),
  ('fin_payroll_ag_out_of_month', 'Даты должны быть внутри выбранного месяца', 'Dates must be within the selected month', 'तिथियाँ चुने गए महीने के भीतर होनी चाहिए', 'Финансы'),
  ('fin_payroll_ag_of', 'из', 'of', 'में से', 'Финансы'),
  ('fin_payroll_ag_from_timeline', 'по шахматке', 'from the timeline', 'टाइमलाइन से', 'Финансы'),
  ('fin_payroll_ag_rate_general', 'общий курс от', 'general rate of', 'सामान्य दर', 'Финансы'),
  ('fin_payroll_ag_rate_missing', 'общего курса нет — впишите', 'no general rate — enter it', 'सामान्य दर नहीं — दर्ज करें', 'Финансы'),
  ('fin_payroll_ag_whole', 'целиком за месяц', 'for the whole month', 'पूरे महीने के लिए', 'Финансы'),
  ('fin_payroll_ag_days', 'дн.', 'days', 'दिन', 'Финансы'),
  ('fin_payroll_ag_rate', 'курс', 'rate', 'दर', 'Финансы')
ON CONFLICT (key) DO UPDATE SET
  ru = EXCLUDED.ru, en = EXCLUDED.en, hi = EXCLUDED.hi, context = EXCLUDED.context;
