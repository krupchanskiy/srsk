-- 921: подсказка в «Выплатить», если договорённость записана только текстом (ВГ 19.12)
INSERT INTO translations (key, ru, en, hi, context) VALUES
  ('fin_payroll_ag_no_amount', 'Чтобы считать по дням и в рупиях, впишите сумму и валюту договорённости: Справочники → Департаменты → {dept} → карандаш у сотрудника.', 'To calculate by days and in rupees, enter the agreement amount and currency: Dictionaries → Departments → {dept} → pencil next to the employee.', 'दिनों और रुपये में गणना के लिए समझौते की राशि और मुद्रा दर्ज करें: निर्देशिकाएँ → विभाग → {dept} → कर्मचारी के पास पेंसिल।', 'Финансы')
ON CONFLICT (key) DO UPDATE SET ru = EXCLUDED.ru, en = EXCLUDED.en, hi = EXCLUDED.hi, context = EXCLUDED.context;
