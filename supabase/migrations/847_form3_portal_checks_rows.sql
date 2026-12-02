-- Form III: сверка хранит сам список невыписанных с портала (ВГ 02.12.2026) — «Выписка» в ШРСК
-- показывает последнюю сверку и без открытого портала: разобрать неопознанных можно в любое время.
alter table public.form3_portal_checks add column if not exists rows jsonb;
comment on column public.form3_portal_checks.rows is 'PENDING FOR CHECKOUT на момент сверки: [{id, name, nationality, passport, arrival, submitted}]';
