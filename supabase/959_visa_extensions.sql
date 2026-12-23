-- ВГ 23.12.2026: продление визы — отдельная заявка FRRO в той же карточке. Регистрация + до 4 продлений по году, всего 5 лет
-- с даты выдачи визы; подать не позже чем за месяц до конца
alter table public.visa_applications add column ext_no smallint check (ext_no is null or (ext_no between 1 and 4 and kind = 'registration'));
comment on column public.visa_applications.ext_no is 'Номер продления 1–4; пусто — первая регистрация';
alter table public.visa_files add column application_id uuid references public.visa_applications(id) on delete set null;
comment on column public.visa_files.application_id is 'Бумага к конкретному продлению; пусто — общий документ человека';

create or replace function public.visa_extensions()
 returns table(person_id uuid, next_no integer, visa_end date, apply_by date, final_on date, state text)
 language plpgsql stable security invoker set search_path to '' as $$
#variable_conflict use_column
declare d date := (now() at time zone 'Asia/Kolkata')::date;
begin
    if not public.is_superuser(auth.uid()) then raise exception 'forbidden'; end if;
    return query
    with p as (
        select x.id, case when x.data ->> 'visa_issued' ~ '^\d{4}-\d{2}-\d{2}$' then (x.data ->> 'visa_issued')::date end as issued,
               coalesce(v.visa_expiry, case when x.data ->> 'visa_expiry' ~ '^\d{4}-\d{2}-\d{2}$' then (x.data ->> 'visa_expiry')::date end) as visa
        from public.visa_people x left join public.vaishnavas v on v.id = x.vaishnava_id
        left join public.vaishnava_documents dd on dd.vaishnava_id = x.vaishnava_id
        where x.archived_at is null
          and coalesce(coalesce(nullif(trim(concat_ws(' ', dd.portal_visa_type, dd.portal_visa_subtype)), ''),
                       concat_ws(' ', x.data ->> 'visa_type', x.data ->> 'visa_subtype')) !~* '(tourist|e-?tv)', true)
    ), a as (
        -- продления прежней визы (кончились до выдачи нынешней) не считаем
        select p.id, coalesce(max(a.ext_no) filter (where a.status = 'granted'), 0) as done, max(a.valid_until) filter (where a.status = 'granted') as till,
               coalesce(bool_or(a.status in ('draft', 'submitted', 'action')), false) as opened,
               coalesce(bool_or(a.status = 'granted' and a.valid_until is null), false) as no_date
        from p left join public.visa_applications a on a.person_id = p.id and a.ext_no is not null and coalesce(a.valid_until > p.issued, true)
        group by p.id
    ), f as (
        select p.id, a.done, a.opened, a.no_date, greatest(p.visa, a.till) as fin, (p.issued + interval '5 years')::date - 1 as last_day
        from p join a on a.id = p.id
    )
    select f.id, f.done + 1, f.fin, (f.fin - interval '1 month')::date, f.last_day,
        case when f.opened then 'open' when f.no_date then 'no_date' when f.fin is null then null
             when f.fin < d then 'over'
             when d < (f.fin - interval '3 months')::date then 'later'
             when f.done >= 4 or f.fin >= f.last_day then 'new_visa'
             when d > (f.fin - interval '1 month')::date then 'late'
             when d >= (f.fin - interval '2 months')::date then 'soon' else 'plan' end
    from f;
end $$;
revoke all on function public.visa_extensions() from public, anon;
grant execute on function public.visa_extensions() to authenticated;

-- Отказ в продлении → новая заявка с тем же номером продления
create or replace function public.visa_reject(p_app uuid, p_reason text, p_needs text, p_wait date) returns uuid
language plpgsql security invoker set search_path to '' as $$
declare a public.visa_applications; n uuid;
begin
    if not public.is_superuser(auth.uid()) then raise exception 'forbidden'; end if;
    if coalesce(trim(p_reason), '') = '' then raise exception 'Укажите причину отказа'; end if;
    update public.visa_applications set status = 'rejected', remarks = trim(p_reason), last_checked_at = now()
    where id = p_app and status <> 'rejected' returning * into a;
    if a.id is null then raise exception 'Заявка не найдена или уже отклонена'; end if;
    insert into public.visa_applications (person_id, kind, service, ext_no, needs, wait_until)
    values (a.person_id, a.kind, a.service, a.ext_no, nullif(trim(p_needs), ''), p_wait) returning id into n;
    return n;
end $$;

-- Сроки: виза действует до даты продления; продление подано — о конце визы не тревожим, пока она не кончилась
do $m$
declare f text := pg_get_functiondef('public.visa_deadlines()'::regprocedure); r text[];
begin
    foreach r slice 1 in array array[
        ['a.status = ''granted'') as reg', 'a.status = ''granted'') as reg,
               (select max(a.valid_until) from public.visa_applications a where a.person_id = x.id and a.ext_no is not null and a.status = ''granted'') as ext,
               exists (select 1 from public.visa_applications a where a.person_id = x.id and a.ext_no is not null and a.status in (''submitted'', ''action'')) as ext_wait'],
        ['coalesce(v.visa_expiry, p.visa) as visa,', 'greatest(coalesce(v.visa_expiry, p.visa), p.ext) as visa, coalesce(p.ext_wait, false) as ext_wait,'],
        ['case when f.lim between d and d + 30', 'case when not f.ext_wait and f.lim between d and d + 30'],
        ['case when f.lim >= d and f.ticket is null', 'case when not f.ext_wait and f.lim >= d and f.ticket is null'],
        ['case when f.lim >= d and f.ticket > f.lim', 'case when not f.ext_wait and f.lim >= d and f.ticket > f.lim'],
        ['case when f.reg <= d + 30', 'case when not f.ext_wait and f.reg <= d + 30']] loop
        if (length(f) - length(replace(f, r[1], ''))) / length(r[1]) <> 1 then raise exception 'не один раз: %', r[1]; end if;
        f := replace(f, r[1], r[2]);
    end loop;
    execute f;
end $m$;
