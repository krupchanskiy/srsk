-- 950: раздел «Визы» в Финансах — регистрация в e-FRRO (ВГ 22.12)
-- Решения ВГ:
--   • видят только суперпользователи (ВГ, Ачинтья Кришна, Нитья-виласини), остальным закрыто в базе;
--   • одна карточка на человека, данные общие для регистрации FRRO и (вторым этапом) подачи на визу;
--   • порядок полей — как на портале, описан в js/pages/visas.js;
--   • пароль от e-FRRO — в Vault (зашифрован), в таблице только ссылка на секрет.
-- Стандартные данные ШРСК (visa_defaults) в файл не пишем: репозиторий публикуется на сайте.

-- 1. Человек: данные анкеты по ключам портала
create table if not exists public.visa_people (
    id                 uuid primary key default gen_random_uuid(),
    vaishnava_id       uuid unique references public.vaishnavas(id) on delete set null,
    data               jsonb not null default '{}'::jsonb,
    portal_login       text,
    portal_password_id uuid,          -- vault.secrets.id, читается только через visa_get_password
    portal_email       text,          -- куда приходят письма и коды портала
    portal_phone       text,
    notes              text,
    created_at         timestamptz not null default now(),
    updated_at         timestamptz not null default now()
);

-- 2. Заявка: регистрация FRRO сейчас, подача на визу — вторым этапом
create table if not exists public.visa_applications (
    id                uuid primary key default gen_random_uuid(),
    person_id         uuid not null references public.visa_people(id) on delete cascade,
    kind              text not null default 'registration' check (kind in ('registration', 'visa')),
    service           text not null default 'Registration',
    status            text not null default 'draft'
                      check (status in ('draft', 'submitted', 'action', 'granted', 'rejected')),
    portal_id         text,           -- номер заявки на портале
    submitted_on      date,
    valid_until       date,           -- до какого числа действует выданное
    remarks           text,           -- что просит портал
    last_checked_at   timestamptz,    -- когда последний раз смотрели портал
    status_changed_at timestamptz not null default now(),
    created_at        timestamptz not null default now(),
    updated_at        timestamptz not null default now()
);
create index if not exists visa_applications_person_idx on public.visa_applications(person_id);

-- 3. Файлы: person_id пусто = общий документ ШРСК
create table if not exists public.visa_files (
    id           uuid primary key default gen_random_uuid(),
    person_id    uuid references public.visa_people(id) on delete cascade,
    doc_type     text not null,
    file_name    text not null,
    storage_path text not null unique,
    size_bytes   integer not null,
    created_at   timestamptz not null default now()
);
create index if not exists visa_files_person_idx on public.visa_files(person_id);

-- 4. Стандартные ответы ШРСК: ключ поля → значение
create table if not exists public.visa_defaults (
    key        text primary key,
    value      text not null default '',
    updated_at timestamptz not null default now()
);

-- Доступ: только суперпользователи
do $$
declare t text;
begin
    foreach t in array array['visa_people', 'visa_applications', 'visa_files', 'visa_defaults'] loop
        execute format('alter table public.%I enable row level security', t);
        execute format('revoke all on public.%I from anon', t);
        execute format($p$create policy %I on public.%I for all to authenticated
            using (public.is_superuser(auth.uid())) with check (public.is_superuser(auth.uid()))$p$,
            t || '_superuser_all', t);
    end loop;
end $$;

-- Дата изменения; у заявки — отдельно дата смены статуса
create or replace function public.visa_touch() returns trigger
language plpgsql set search_path to '' as $$
begin
    new.updated_at := now();
    if tg_table_name = 'visa_applications' then
        if new.status is distinct from old.status then
            new.status_changed_at := now();
        end if;
    end if;
    return new;
end $$;
create trigger visa_people_touch before update on public.visa_people
    for each row execute function public.visa_touch();
create trigger visa_applications_touch before update on public.visa_applications
    for each row execute function public.visa_touch();
create trigger visa_defaults_touch before update on public.visa_defaults
    for each row execute function public.visa_touch();

-- 5. Пароль e-FRRO — в Vault
create or replace function public.visa_set_password(p_person uuid, p_password text) returns void
language plpgsql security definer set search_path to '' as $$
declare v_id uuid;
begin
    if not public.is_superuser(auth.uid()) then raise exception 'forbidden'; end if;
    select portal_password_id into v_id from public.visa_people where id = p_person for update;
    if not found then raise exception 'person_not_found'; end if;
    if coalesce(p_password, '') = '' then
        update public.visa_people set portal_password_id = null where id = p_person;
        delete from vault.secrets where id = v_id;
    elsif v_id is null then
        v_id := vault.create_secret(p_password, 'visa_person_' || p_person::text);
        update public.visa_people set portal_password_id = v_id where id = p_person;
    else
        perform vault.update_secret(v_id, p_password);
        update public.visa_people set updated_at = now() where id = p_person;
    end if;
end $$;

create or replace function public.visa_get_password(p_person uuid) returns text
language plpgsql stable security definer set search_path to '' as $$
begin
    if not public.is_superuser(auth.uid()) then raise exception 'forbidden'; end if;
    return (select s.decrypted_secret from public.visa_people p
            join vault.decrypted_secrets s on s.id = p.portal_password_id where p.id = p_person);
end $$;

-- Удалили человека — секрет не оставляем
create or replace function public.visa_drop_password() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
    delete from vault.secrets where id = old.portal_password_id;
    return old;
end $$;
create trigger visa_people_drop_password after delete on public.visa_people
    for each row execute function public.visa_drop_password();

revoke all on function public.visa_set_password(uuid, text) from public, anon;
revoke all on function public.visa_get_password(uuid) from public, anon;
revoke all on function public.visa_drop_password() from public, anon, authenticated;
grant execute on function public.visa_set_password(uuid, text) to authenticated;
grant execute on function public.visa_get_password(uuid) to authenticated;

-- 6. Закрытое хранилище файлов
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('visa-files', 'visa-files', false, 10485760, array['image/jpeg', 'application/pdf'])
on conflict (id) do nothing;

create policy visa_files_superuser_all on storage.objects
    for all to authenticated
    using (bucket_id = 'visa-files' and public.is_superuser(auth.uid()))
    with check (bucket_id = 'visa-files' and public.is_superuser(auth.uid()));

-- 7. Пункт меню
insert into public.translations (key, ru, en, hi, context) values
    ('nav_fin_visas', 'Визы', 'Visas', 'वीज़ा', 'Навигация Финансы')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi, updated_at = now();
