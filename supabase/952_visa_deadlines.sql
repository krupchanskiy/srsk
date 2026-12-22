-- 952: сроки визы, паспорта и регистрации у команды и волонтёров (ВГ 22.12)
-- Кого смотрим: команда и волонтёры, кто живёт или заезжает в ближайшие 30 дней, плюс все из раздела «Визы»
-- с таким же проживанием. Виза и регистрация — за 30 дней, паспорт — за год. Граждан Индии пропускаем.
create or replace function public.visa_deadlines()
returns table (vaishnava_id uuid, person_id uuid, who text, category text, visa_expiry date, passport_expiry date,
               registration_until date, check_out date, flight_on date, has_ticket boolean, issues text[])
language plpgsql stable security definer set search_path to '' as $$
#variable_conflict use_column
declare d date := (now() at time zone 'Asia/Kolkata')::date;
begin
    if not public.is_superuser(auth.uid()) then raise exception 'forbidden'; end if;
    return query
    with stay as (
        select r.vaishnava_id as vid, min(r.check_in) as c_in, nullif(max(coalesce(r.check_out, 'infinity'::date)), 'infinity'::date) as c_out,
               bool_or(coalesce(r.departure_flight, '') <> '') as flight_no,
               max(c.name_ru) filter (where c.name_ru ~* '(команда|волонт)') as cat
        from public.residents r left join public.resident_categories c on c.id = r.category_id
        where r.status = 'confirmed' and r.vaishnava_id is not null and r.check_in <= d + 30 and (r.check_out is null or r.check_out >= d)
        group by r.vaishnava_id
    ),
    fl as (
        select rr.vaishnava_id as vid, max(left(t.flight_datetime::text, 10)::date) as f_on
        from public.guest_transfers t join public.retreat_registrations rr on rr.id = t.registration_id
        where t.direction = 'departure' and t.flight_datetime >= d and rr.status <> 'cancelled' group by 1
    ),
    p as (
        select x.id, x.vaishnava_id as vid, trim(concat_ws(' ', x.data ->> 'surname', x.data ->> 'given_name')) as nm,
               case when x.data ->> 'visa_expiry' ~ '^\d{4}-\d{2}-\d{2}$' then (x.data ->> 'visa_expiry')::date end as visa,
               case when x.data ->> 'passport_expiry' ~ '^\d{4}-\d{2}-\d{2}$' then (x.data ->> 'passport_expiry')::date end as pass,
               (select max(a.valid_until) from public.visa_applications a where a.person_id = x.id and a.kind = 'registration' and a.status = 'granted') as reg
        from public.visa_people x
    ),
    b as (
        select v.id as vid, p.id as pid,
               coalesce(nullif(v.spiritual_name, ''), nullif(trim(concat_ws(' ', v.first_name, v.last_name)), ''), p.nm) as nm, s.cat,
               coalesce(p.visa, v.visa_expiry) as visa, coalesce(p.pass, dd.passport_expiry) as pass, p.reg, s.c_in, s.c_out,
               fl.f_on, (s.flight_no or fl.f_on is not null) as ticket,
               (p.visa is distinct from v.visa_expiry and p.visa is not null and v.visa_expiry is not null)
               or (p.pass is distinct from dd.passport_expiry and p.pass is not null and dd.passport_expiry is not null) as differ
        from stay s join public.vaishnavas v on v.id = s.vid
        left join p on p.vid = v.id left join public.vaishnava_documents dd on dd.vaishnava_id = v.id left join fl on fl.vid = v.id
        where (s.cat is not null or v.is_team_member or p.id is not null) and coalesce(v.citizenship, '') <> 'IND' and not coalesce(v.is_deleted, false)
    )
    select b.vid, b.pid, b.nm, b.cat, b.visa, b.pass, b.reg, b.c_out, b.f_on, b.ticket,
        array_remove(array[
            case when b.visa < d and b.c_in <= d then 'visa_over' end,
            case when b.visa between d and d + 30 then 'visa_soon' end,
            case when b.visa >= d and b.c_out > b.visa then 'stay_over' end,
            case when b.visa >= d and b.f_on > b.visa then 'flight_over' end,
            case when b.visa <= d + 30 and not b.ticket then 'no_ticket' end,
            case when b.pass < d then 'passport_over' end,
            case when b.pass >= d and b.pass < d + interval '1 year' then 'passport_year' end,
            case when b.reg <= d + 30 then 'reg_soon' end,
            case when b.differ then 'dates_differ' end,
            case when b.visa is null then 'no_visa' end,
            case when b.pass is null then 'no_passport' end], null)
    from b order by b.visa nulls last, b.nm;
end $$;
revoke all on function public.visa_deadlines() from public, anon;
grant execute on function public.visa_deadlines() to authenticated;
