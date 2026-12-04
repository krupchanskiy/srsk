-- 855: цены мероприятия за сутки (ВГ, 04.12.2026).
-- В карточке мероприятия: 2-местный номер, 4-местный номер (за номер в сутки, ВГ «за номер»),
-- доп. кровать, завтрак, обед — в рупиях. Пусто — общий тариф (fin_stay_tariffs).
-- «Начислить группе» подставляет их сразу, вместо общего тарифа.

alter table public.retreats
    add column if not exists price_room2 numeric check (price_room2 >= 0),
    add column if not exists price_room4 numeric check (price_room4 >= 0),
    add column if not exists price_extra_bed numeric check (price_extra_bed >= 0),
    add column if not exists price_breakfast numeric check (price_breakfast >= 0),
    add column if not exists price_lunch numeric check (price_lunch >= 0);

comment on column public.retreats.price_room2 is '₹ за 2-местный номер в сутки; пусто — общий тариф (ВГ 04.12.2026)';
comment on column public.retreats.price_room4 is '₹ за 4-местный номер в сутки; пусто — общий тариф';
comment on column public.retreats.price_extra_bed is '₹ за доп. кровать в сутки; пусто — общий тариф';
comment on column public.retreats.price_breakfast is '₹ за завтрак; пусто — общий тариф';
comment on column public.retreats.price_lunch is '₹ за обед; пусто — общий тариф';

insert into translations (key, ru, en, hi, context) values
('retreats_day_prices', 'Цены за сутки, ₹', 'Daily prices, ₹', 'दैनिक दरें, ₹', 'Ретриты'),
('retreats_day_prices_hint', 'Для «Начислить группе». Номер — за номер в сутки. Пусто — общий тариф', 'For group charges. Room — per room per night. Empty — general rate', 'समूह शुल्क के लिए। कमरा — प्रति कमरा प्रति रात। खाली — सामान्य दर', 'Ретриты'),
('retreats_price_room2', '2-местный номер', 'Double room', 'दो बिस्तर कमरा', 'Ретриты'),
('retreats_price_room4', '4-местный номер', '4-bed room', 'चार बिस्तर कमरा', 'Ретриты'),
('retreats_price_extra_bed', 'Доп. кровать', 'Extra bed', 'अतिरिक्त बिस्तर', 'Ретриты'),
('retreats_price_breakfast', 'Завтрак', 'Breakfast', 'नाश्ता', 'Ретриты'),
('retreats_price_lunch', 'Обед', 'Lunch', 'दोपहर का भोजन', 'Ретриты'),
('retreats_price_general', 'общий', 'general', 'सामान्य', 'Ретриты')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi, context = excluded.context;
