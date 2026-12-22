-- 951: анкеты по ссылке для раздела «Визы» (ВГ 22.12): человек заполняет, «Отправить» → запись в visa_people.
-- Без входа, но только с кодом из ссылки (visa_defaults.form_code). Кода нет — приём закрыт.
-- Прочитать через ссылку нельзя ничего: аноним умеет только отправить новую анкету и файлы к ней.
alter table public.visa_people
    add column if not exists form_kind text check (form_kind in ('registration', 'visa')),
    add column if not exists form_at   timestamptz,
    add column if not exists form_seen boolean not null default true;

create or replace function public.visa_form_open(p_code text) returns boolean
language sql stable security definer set search_path to '' as $$
    select length(coalesce(p_code, '')) >= 20
       and exists (select 1 from public.visa_defaults where key = 'form_code' and value = p_code);
$$;

-- Файл анкеты: form/<код>/<id анкеты>/<имя>; только пока анкета не отправлена и не больше 15 штук
create or replace function public.visa_form_upload_ok(p_name text) returns boolean
language plpgsql stable security definer set search_path to '' as $$
declare v text[] := string_to_array(p_name, '/');
begin
    if array_length(v, 1) is distinct from 4 or v[1] <> 'form' then return false; end if;
    if v[3] !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then return false; end if;
    if not public.visa_form_open(v[2]) then return false; end if;
    if exists (select 1 from public.visa_people where id = v[3]::uuid) then return false; end if;
    return (select count(*) from storage.objects
            where bucket_id = 'visa-files' and name like 'form/' || v[2] || '/' || v[3] || '/%') < 15;
end $$;

create policy visa_files_form_insert on storage.objects
    for insert to anon, authenticated
    with check (bucket_id = 'visa-files' and public.visa_form_upload_ok(name));

create or replace function public.visa_form_submit(p_code text, p_kind text, p_id uuid, p_data jsonb,
    p_login text default null, p_password text default null, p_files jsonb default '[]'::jsonb) returns void
language plpgsql security definer set search_path to '' as $$
declare v_secret uuid; f jsonb; v_size integer;
begin
    if not public.visa_form_open(p_code) then raise exception 'form_closed'; end if;
    if p_kind not in ('registration', 'visa') or p_id is null or jsonb_typeof(p_data) is distinct from 'object'
       or jsonb_typeof(p_files) is distinct from 'array' then raise exception 'bad_form'; end if;
    -- повторное нажатие «Отправить» после обрыва связи — не ошибка
    if exists (select 1 from public.visa_people where id = p_id) then return; end if;
    if (select count(*) from jsonb_object_keys(p_data)) > 150 or jsonb_array_length(p_files) > 15
       or length(coalesce(p_login, '')) > 200 or length(coalesce(p_password, '')) > 200
       or exists (select 1 from jsonb_each(p_data) x where x.key !~ '^[a-z][a-z0-9_]{0,39}$'
                  or jsonb_typeof(x.value) <> 'string' or length(x.value #>> '{}') > 2000)
       or coalesce(trim(p_data ->> 'surname'), '') = '' then raise exception 'bad_form'; end if;
    if (select count(*) from public.visa_people where form_at > now() - interval '1 day') >= 100 then
        raise exception 'too_many'; end if;

    insert into public.visa_people (id, data, portal_login, portal_email, form_kind, form_at, form_seen)
    values (p_id, p_data, nullif(trim(p_login), ''), nullif(p_data ->> 'email', ''), p_kind, now(), false);
    if coalesce(p_password, '') <> '' then
        v_secret := vault.create_secret(p_password, 'visa_person_' || p_id::text);
        update public.visa_people set portal_password_id = v_secret where id = p_id;
    end if;
    insert into public.visa_applications (person_id, kind, service)
    values (p_id, p_kind, case p_kind when 'visa' then 'Visa' else 'Registration' end);

    for f in select * from jsonb_array_elements(p_files) loop
        if f ->> 'type' not in ('photo', 'passport_visa', 'contract', 'invitation', 'education')
           or f ->> 'path' not like 'form/' || p_code || '/' || p_id::text || '/%' then raise exception 'bad_file'; end if;
        select (o.metadata ->> 'size')::integer into v_size from storage.objects o
         where o.bucket_id = 'visa-files' and o.name = f ->> 'path';
        if not found then raise exception 'bad_file'; end if;
        insert into public.visa_files (person_id, doc_type, file_name, storage_path, size_bytes)
        values (p_id, f ->> 'type', left(f ->> 'name', 120), f ->> 'path', coalesce(v_size, 0));
    end loop;
end $$;

-- Человек прислал вторую анкету: новые ответы и файлы переходят в прежнюю карточку
create or replace function public.visa_merge_people(p_from uuid, p_into uuid) returns void
language plpgsql security definer set search_path to '' as $$
declare a public.visa_people; b public.visa_people; v_drop uuid;
begin
    if not public.is_superuser(auth.uid()) then raise exception 'forbidden'; end if;
    select * into a from public.visa_people where id = p_from for update;
    select * into b from public.visa_people where id = p_into for update;
    if a.id is null or b.id is null or a.id = b.id then raise exception 'person_not_found'; end if;
    v_drop := case when a.portal_password_id is not null then b.portal_password_id end;
    -- сначала снимаем уникальное и секрет с уходящей карточки
    update public.visa_people set vaishnava_id = null, portal_password_id = null where id = a.id;
    update public.visa_people set
        data = b.data || (select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) from jsonb_each(a.data) where value <> '""'::jsonb),
        vaishnava_id = coalesce(b.vaishnava_id, a.vaishnava_id),
        portal_login = coalesce(a.portal_login, b.portal_login),
        portal_password_id = coalesce(a.portal_password_id, b.portal_password_id),
        portal_email = coalesce(a.portal_email, b.portal_email),
        portal_phone = coalesce(a.portal_phone, b.portal_phone),
        notes = nullif(concat_ws(E'\n', b.notes, a.notes), ''),
        form_kind = coalesce(a.form_kind, b.form_kind), form_at = coalesce(a.form_at, b.form_at)
    where id = b.id;
    delete from vault.secrets where id = v_drop;
    update public.visa_files set person_id = b.id where person_id = a.id;
    -- пустой черновик не нужен, если такая заявка уже есть
    delete from public.visa_applications x where x.person_id = a.id and x.status = 'draft' and x.portal_id is null
       and exists (select 1 from public.visa_applications y where y.person_id = b.id and y.kind = x.kind);
    update public.visa_applications set person_id = b.id where person_id = a.id;
    delete from public.visa_people where id = a.id;
end $$;

revoke all on function public.visa_form_open(text) from public;
revoke all on function public.visa_form_upload_ok(text) from public;
revoke all on function public.visa_form_submit(text, text, uuid, jsonb, text, text, jsonb) from public;
revoke all on function public.visa_merge_people(uuid, uuid) from public, anon;
grant execute on function public.visa_form_open(text) to anon, authenticated;
grant execute on function public.visa_form_upload_ok(text) to anon, authenticated;
grant execute on function public.visa_form_submit(text, text, uuid, jsonb, text, text, jsonb) to anon, authenticated;
grant execute on function public.visa_merge_people(uuid, uuid) to authenticated;
