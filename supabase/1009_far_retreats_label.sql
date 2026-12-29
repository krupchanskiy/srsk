-- 1009: подпись группы дальних ретритов в списках финансов (ВГ 29.12.2026)
insert into translations (key, ru, en, hi) values
  ('fin_object_group_far', 'Будущие, не скоро', 'Later retreats', 'बाद के रिट्रीट')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi;
