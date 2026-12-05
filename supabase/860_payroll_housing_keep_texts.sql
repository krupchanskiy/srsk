-- 860. Жильё в окне выплаты: галочка «Выдать на руки» и «Всего на руки»
INSERT INTO translations (key, ru, en, hi) VALUES
  ('fin_payroll_housing_hand', 'Выдать на руки', 'Give in hand', 'हाथ में दें'),
  ('fin_payroll_housing_not_hand_hint', 'Хозяину отдаём сами — кнопкой «Оплатить жильё».', 'We pay the landlord ourselves — with the "Pay housing" button.', 'मकान मालिक को हम स्वयं देते हैं — "आवास भुगतान" बटन से।'),
  ('fin_payroll_hand_total', 'Всего на руки', 'Total in hand', 'कुल हाथ में')
ON CONFLICT (key) DO UPDATE SET ru = EXCLUDED.ru, en = EXCLUDED.en, hi = EXCLUDED.hi;
-- Подписи прежних вариантов (859 и «платим сами») больше не используются
DELETE FROM translations WHERE key IN ('fin_payroll_pay_housing_cash', 'fin_payroll_pay_housing_cash_hint',
                                       'fin_payroll_housing_keep', 'fin_payroll_housing_keep_hint');
