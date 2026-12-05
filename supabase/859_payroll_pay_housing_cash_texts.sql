-- 859. «Выдано за жильё» прямо в окне выплаты оклада (первый вариант; подписи поля сняты в 860)
INSERT INTO translations (key, ru, en, hi) VALUES
  ('fin_payroll_pay_housing_cash', 'Выдано за жильё', 'Housing paid in cash', 'आवास हेतु नकद दिया'),
  ('fin_payroll_pay_housing_cash_hint', 'Сотруднику на руки, за выбранный месяц. Отдельный расход «Жильё за пределами ШРСК»; 0 — не выдавать.', 'To the employee in hand, for the chosen month. A separate "Housing outside SRSK" expense; 0 — do not pay.', 'कर्मचारी को हाथ में, चुने गए महीने के लिए। अलग व्यय "SRSK के बाहर आवास"; 0 — न दें।'),
  ('fin_payroll_bd_housing_note', 'Не из оклада: выдаётся полем «Выдано за жильё» ниже или кнопкой «Оплатить жильё»', 'Not from the salary: pay it in the "Housing paid in cash" field below or with the "Pay housing" button', 'वेतन से नहीं: नीचे "आवास हेतु नकद दिया" फ़ील्ड में या "आवास भुगतान" बटन से दें'),
  ('fin_payroll_housing_not_saved', 'Оклад проведён, а жильё — нет. Проведите его кнопкой «Оплатить жильё».', 'Salary saved, housing was not. Record it with the "Pay housing" button.', 'वेतन दर्ज हुआ, आवास नहीं। इसे "आवास भुगतान" बटन से दर्ज करें।')
ON CONFLICT (key) DO UPDATE SET ru = EXCLUDED.ru, en = EXCLUDED.en, hi = EXCLUDED.hi;
