-- 926: слова-подсказки по живым заявкам Завода (19.12.2026)
-- Заявка «пластиковые горшочки» открылась с «Арендой жилья» (первая по алфавиту),
-- слово не узналось; «кондиционер для кунд 10 литров» угадывался как капитальное.
update fin_categories set keywords = keywords || array['горшоч','красок'] where code = 'dept_supplies';
update fin_categories set keywords = array_replace(keywords, 'ваниль', 'ванил') where code = 'dept_food';
update fin_categories set keywords = keywords || array['ножниц'] where code = 'inventory';
update fin_categories set keywords = array_replace(keywords, 'кондиционер', 'сплит-систем') where code = 'capital_equipment';
