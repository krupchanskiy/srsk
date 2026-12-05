-- 862. «Оплатить жильё» → «Оплатить жильё отдельно» (чтобы не путать с жильём в окне «Выплатить»)
INSERT INTO translations (key, ru, en, hi) VALUES
  ('fin_payroll_pay_housing', 'Оплатить жильё отдельно', 'Pay housing separately', 'आवास का अलग से भुगतान'),
  ('fin_payroll_housing_not_hand_hint', 'Хозяину отдаём сами — кнопкой «Оплатить жильё отдельно».', 'We pay the landlord ourselves — with the "Pay housing separately" button.', 'मकान मालिक को हम स्वयं देते हैं — "आवास का अलग से भुगतान" बटन से।'),
  ('fin_payroll_housing_not_saved', 'Оклад проведён, а жильё — нет. Проведите его кнопкой «Оплатить жильё отдельно».', 'Salary saved, housing was not. Record it with the "Pay housing separately" button.', 'वेतन दर्ज हुआ, आवास नहीं। इसे "आवास का अलग से भुगतान" बटन से दर्ज करें।')
ON CONFLICT (key) DO UPDATE SET ru = EXCLUDED.ru, en = EXCLUDED.en, hi = EXCLUDED.hi;
