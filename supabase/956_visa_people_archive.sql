alter table public.visa_people add column archived_at timestamptz;
comment on column public.visa_people.archived_at is 'В архиве раздела «Визы»: не связан с ШРСК сейчас. Карточка цела, при новом заселении возвращается в список (ВГ 23.12.2026)';
