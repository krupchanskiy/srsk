-- 953: турвиза — 90 дней за въезд (день въезда первый, выезжать лучше на 89-й) и 180 дней за календарный год (ВГ 22.12)
-- «Крайний день» = раньшее из: конец визы, 90-й день, 180-й день года. Билет в пределах срока — предупреждать не о чем.
create table public.visa_trips (
    id           uuid primary key default gen_random_uuid(),
    vaishnava_id uuid not null references public.vaishnavas(id) on delete cascade,
    entered_on   date not null,
    left_on      date,
    ticket_on    date,
    created_at   timestamptz not null default now(),
    unique (vaishnava_id, entered_on),
    check (left_on >= entered_on), check (ticket_on >= entered_on)
);
alter table public.visa_trips enable row level security;
create policy visa_trips_super on public.visa_trips for all to authenticated
    using (public.is_superuser(auth.uid())) with check (public.is_superuser(auth.uid()));
revoke all on public.visa_trips from anon;
grant select, insert, update, delete on public.visa_trips to authenticated;

drop function public.visa_deadlines();
create function public.visa_deadlines()
returns table (vaishnava_id uuid, person_id uuid, who text, category text, visa_expiry date, passport_expiry date,
               registration_until date, check_out date, flight_on date, has_ticket boolean, issues text[],
               tourist boolean, entry_on date, entry_exact boolean, year_days integer, limit_on date, limit_why text)
language plpgsql stable security definer set search_path to '' as $$
#variable_conflict use_column
declare d date := (now() at time zone 'Asia/Kolkata')::date;
        y date := date_trunc('year', d)::date;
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
    -- проживания, идущие друг за другом без перерыва, — одно пребывание (переезд между номерами)
    st1 as (
        select r.vaishnava_id as vid, r.check_in as ci, coalesce(r.check_out, 'infinity'::date) as co,
               max(coalesce(r.check_out, 'infinity'::date)) over (partition by r.vaishnava_id order by r.check_in, r.id
                   rows between unbounded preceding and 1 preceding) as prev
        from public.residents r join stay s on s.vid = r.vaishnava_id
        where r.status in ('confirmed', 'checked_out') and r.check_in <= d + 30
    ),
    st2 as (select vid, ci, co, count(*) filter (where prev is null or ci > prev + 1) over (partition by vid order by ci, co) as g from st1),
    est as (select vid, max(a) as since from (select vid, min(ci) as a, max(co) as b from st2 group by vid, g) z where b >= d group by vid),
    trip as (
        select distinct on (t.vaishnava_id) t.vaishnava_id as vid, t.entered_on, t.ticket_on
        from public.visa_trips t where t.left_on is null or t.left_on >= d order by t.vaishnava_id, t.entered_on desc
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
               case when x.data ->> 'arrival_date' ~ '^\d{4}-\d{2}-\d{2}$' then (x.data ->> 'arrival_date')::date end as arr,
               nullif(trim(concat_ws(' ', x.data ->> 'visa_type', x.data ->> 'visa_subtype')), '') as vtype,
               (select max(a.valid_until) from public.visa_applications a where a.person_id = x.id and a.kind = 'registration' and a.status = 'granted') as reg
        from public.visa_people x
    ),
    b as (
        select v.id as vid, p.id as pid,
               coalesce(nullif(v.spiritual_name, ''), nullif(trim(concat_ws(' ', v.first_name, v.last_name)), ''), p.nm) as nm, s.cat,
               coalesce(p.visa, v.visa_expiry) as visa, coalesce(p.pass, dd.passport_expiry) as pass, p.reg, s.c_in, s.c_out,
               coalesce(trip.ticket_on, fl.f_on) as f_on,
               coalesce(trip.ticket_on, fl.f_on, case when s.flight_no then s.c_out end) as ticket,
               (s.flight_no or trip.ticket_on is not null or fl.f_on is not null) as has_t,
               coalesce(p.vtype, nullif(trim(concat_ws(' ', dd.portal_visa_type, dd.portal_visa_subtype)), ''), v.visa_type) as vtype,
               -- дата прилёта из карточки годится, только если после неё не записан выезд
               coalesce(trip.entered_on, case when not exists (select 1 from public.visa_trips o where o.vaishnava_id = v.id and o.left_on >= p.arr) then p.arr end) as known,
               est.since,
               (p.visa is distinct from v.visa_expiry and p.visa is not null and v.visa_expiry is not null)
               or (p.pass is distinct from dd.passport_expiry and p.pass is not null and dd.passport_expiry is not null) as differ
        from stay s join public.vaishnavas v on v.id = s.vid join est on est.vid = v.id
        left join p on p.vid = v.id left join public.vaishnava_documents dd on dd.vaishnava_id = v.id left join fl on fl.vid = v.id
        left join trip on trip.vid = v.id
        where (s.cat is not null or v.is_team_member or p.id is not null) and coalesce(v.citizenship, '') <> 'IND' and not coalesce(v.is_deleted, false)
    ),
    c as (
        select b.*, coalesce(b.vtype ~* '(tourist|e-?tv)', false) as tour, coalesce(b.known, b.since) as entry,
               -- дни в Индии в этом году: записанные въезды, до первого из них — проживания у нас (не меньше этого)
               (select count(distinct g.x)::integer from (
                    select generate_series(greatest(t.entered_on, y), least(coalesce(t.left_on, d), d), interval '1 day')::date as x
                    from public.visa_trips t where t.vaishnava_id = b.vid
                    union all select generate_series(greatest(b.known, y), d, interval '1 day')::date where b.known is not null
                    union all
                    select generate_series(greatest(r.check_in, y), least(coalesce(r.check_out, d), d,
                               (select min(t.entered_on) - 1 from public.visa_trips t where t.vaishnava_id = b.vid)), interval '1 day')::date
                    from public.residents r where r.vaishnava_id = b.vid and r.status in ('confirmed', 'checked_out')
               ) g) as used
        from b
    ),
    l as (
        select c.*, case when c.tour then c.entry + 89 end as l90,
               case when c.tour and date_trunc('year', greatest(d, c.entry - 1) + (180 - c.used)) = y
                    then greatest(d, c.entry - 1) + (180 - c.used) end as l180
        from c
    ),
    f as (select l.*, least(l.visa, l.l90, l.l180) as lim from l)
    select f.vid, f.pid, f.nm, f.cat, f.visa, f.pass, f.reg, f.c_out, f.f_on, f.has_t,
        array_remove(array[
            case when f.lim < d and f.c_in <= d then 'visa_over' end,
            case when f.lim between d and d + 30 and (f.ticket is null or f.ticket > f.lim) then 'visa_soon' end,
            case when f.lim >= d and f.ticket is null and f.c_out > f.lim then 'stay_over' end,
            case when f.lim >= d and f.ticket > f.lim then 'flight_over' end,
            case when f.ticket is null and (f.tour or f.lim <= d + 30) then 'no_ticket' end,
            case when f.pass < d then 'passport_over' end,
            case when f.pass >= d and f.pass < d + interval '1 year' then 'passport_year' end,
            case when f.reg <= d + 30 then 'reg_soon' end,
            case when f.differ then 'dates_differ' end,
            case when f.tour and f.known is null and f.c_in <= d then 'no_entry' end,
            case when f.vtype is null then 'no_type' end,
            case when f.visa is null then 'no_visa' end,
            case when f.pass is null then 'no_passport' end], null),
        f.tour, f.entry, f.known is not null, f.used, f.lim,
        case f.lim when f.visa then 'visa' when f.l90 then '90' when f.l180 then '180' end
    from f order by f.lim nulls last, f.nm;
end $$;
revoke all on function public.visa_deadlines() from public, anon;
grant execute on function public.visa_deadlines() to authenticated;
