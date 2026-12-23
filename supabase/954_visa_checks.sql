-- 954: «Визы» — журнал проверок портала и отдельные даты двух анкет (ВГ 23.12):
-- фиксировать, когда заходили на e-FRRO и изменился ли статус; видеть, пришла ли анкета FRRO и анкета на визу.

create table if not exists public.visa_checks (
    id             uuid primary key default gen_random_uuid(),
    application_id uuid not null references public.visa_applications(id) on delete cascade,
    kind           text not null check (kind in ('visit', 'same', 'status')),   -- зашли / без изменений / статус изменён
    from_status    text,
    to_status      text,
    created_by     uuid default auth.uid(),
    created_at     timestamptz not null default now()
);
create index if not exists visa_checks_app_idx on public.visa_checks(application_id, created_at desc);
alter table public.visa_checks enable row level security;
revoke all on public.visa_checks from anon;
create policy visa_checks_super on public.visa_checks for all to authenticated
    using (public.is_superuser(auth.uid())) with check (public.is_superuser(auth.uid()));

-- «Без изменений» двигает дату проверки, смена статуса сама попадает в журнал
create or replace function public.visa_check_same() returns trigger
language plpgsql set search_path to '' as $$
begin
    update public.visa_applications set last_checked_at = now() where id = new.application_id;
    return null;
end $$;
create trigger visa_checks_same after insert on public.visa_checks
    for each row when (new.kind = 'same') execute function public.visa_check_same();

create or replace function public.visa_status_log() returns trigger
language plpgsql set search_path to '' as $$
begin
    insert into public.visa_checks (application_id, kind, from_status, to_status)
    values (new.id, 'status', old.status, new.status);
    return null;
end $$;
create trigger visa_applications_log after update of status on public.visa_applications
    for each row when (old.status is distinct from new.status) execute function public.visa_status_log();
revoke all on function public.visa_check_same() from public, anon, authenticated;
revoke all on function public.visa_status_log() from public, anon, authenticated;

-- Две анкеты — две даты; form_kind / form_at остаются про последнюю пришедшую
alter table public.visa_people
    add column if not exists frro_form_at timestamptz,
    add column if not exists visa_form_at timestamptz;
create or replace function public.visa_form_dates() returns trigger
language plpgsql set search_path to '' as $$
begin
    if new.form_at is not null and new.form_kind = 'registration' then new.frro_form_at := new.form_at; end if;
    if new.form_at is not null and new.form_kind = 'visa' then new.visa_form_at := new.form_at; end if;
    return new;
end $$;
revoke all on function public.visa_form_dates() from public, anon, authenticated;
create trigger visa_people_form_dates before insert or update of form_at, form_kind on public.visa_people
    for each row execute function public.visa_form_dates();
update public.visa_people set form_at = form_at where form_at is not null;
