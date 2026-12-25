-- «Прасад»: переключатель «На день / Весь ретрит» (ВГ 25.12.2026)
insert into translations(key, ru, en, hi) values
  ('prasad_mode_day', 'На день', 'For a day', 'एक दिन'),
  ('prasad_mode_whole', 'Весь ретрит', 'Whole retreat', 'पूरा रिट्रीट')
on conflict (key) do nothing;
