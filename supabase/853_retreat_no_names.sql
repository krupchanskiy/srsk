-- 853: мероприятие «без списка имён» (ВГ, 04.12.2026).
-- Свадьба и подобное: местные индийцы, Form III не нужен, состав меняется каждый день.
-- Места брони заселяются без имени — заселение просто отмечает приезд.
-- Платит за всех ответственный — контактное лицо мероприятия (contact_vaishnava_id).

alter table public.retreats add column if not exists no_names boolean not null default false;

comment on column public.retreats.no_names is
    'Без списка имён: места заселяются без имени, платит контактное лицо (ВГ 04.12.2026)';

insert into translations (key, ru, en, hi, context) values
('retreats_no_names', 'Без списка имён', 'No name list', 'नामों की सूची नहीं', 'Ретриты'),
('retreats_no_names_hint', 'Местные гости, Form III не нужен: места в шахматке заселяются без имён, за всех платит контактное лицо', 'Local guests, no Form III: places are checked in without names, the contact person pays for everyone', 'स्थानीय अतिथि, Form III नहीं: स्थान बिना नाम के आवंटित होते हैं, सबका भुगतान संपर्क व्यक्ति करता है', 'Ретриты')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi, context = excluded.context;
