-- 1028: «На хранении» и «Должники» — свои пункты в меню Финансов, группа «Счета» (ВГ 02.01.2027)
insert into public.translations (key, ru, en, hi, context) values
 ('nav_fin_safekeeping', 'На хранении', 'Safekeeping', 'सुरक्षित रखी राशि', 'Навигация Финансы'),
 ('nav_fin_debtors', 'Должники', 'Debtors', 'बकायादार', 'Навигация Финансы'),
 ('fin_page_title_safekeeping', 'На хранении — Финансы — ШРСК', 'Safekeeping — Finance — SRSK', 'सुरक्षित रखी राशि — वित्त — SRSK', 'Заголовок страницы'),
 ('fin_page_title_debtors', 'Должники — Финансы — ШРСК', 'Debtors — Finance — SRSK', 'बकायादार — वित्त — SRSK', 'Заголовок страницы')
on conflict (key) do nothing;
