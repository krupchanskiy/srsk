-- Form III: журнал сверок с порталом FRRO (ВГ 02.12.2026: «чтобы не было людей, которых мы считаем
-- выписанными, а они на портале висят»). Каждое нажатие закладки «Выписка» пишет строку: сколько
-- невыписанных на портале и сколько не сошлось. ШРСК по последней строке показывает, давно ли сверялись.
create table if not exists public.form3_portal_checks (
    id          uuid primary key default gen_random_uuid(),
    checked_at  timestamptz not null default now(),
    pending     integer not null,          -- невыписанных на портале (PENDING FOR CHECKOUT)
    mismatch    integer not null,          -- не сошлось: ждут подтверждения, висят, не опознаны
    reverted    integer not null default 0, -- отметок «выписан» снято: на портале человек всё ещё висит
    checked_by  uuid                        -- vaishnavas.id; без FK: вторая FK на vaishnavas ломает встраивания (797)
);
create index if not exists form3_portal_checks_at_idx on public.form3_portal_checks(checked_at desc);

alter table public.form3_portal_checks enable row level security;
create policy form3_portal_checks_superuser_all on public.form3_portal_checks
    for all to authenticated
    using (public.is_superuser(auth.uid()))
    with check (public.is_superuser(auth.uid()));
