-- 861. Окно «Выплатить»: оклад строками «месяц — сумма», итог сверху
INSERT INTO translations (key, ru, en, hi) VALUES
  ('fin_payroll_salary_by_months', 'Оклад по месяцам', 'Salary by month', 'महीनेवार वेतन'),
  ('fin_payroll_hand_total', 'Итого на руки', 'Total in hand', 'कुल हाथ में')
ON CONFLICT (key) DO UPDATE SET ru = EXCLUDED.ru, en = EXCLUDED.en, hi = EXCLUDED.hi;
