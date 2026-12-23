-- Сроки туристических виз — только по штампу в паспорте (ВГ 23.12): «шахматка — информация, паспорт — документ».
-- • у каждого въезда источник: stamp (сверено с фото штампа), told (со слов), guess (по заселению, чтобы записать билет);
-- • участники внутренних ретритов (is_internal), уже заселённые, — наравне с командой, группа internal;
-- • «Срочно» — за 30 дней; отметка «будет визаран / продление» сдвигает на 14, но у туриста только при штампе;
-- • билет до крайнего дня снимает тревогу только при известном штампе; после даты билета — «Улетел?»;
-- • улетел, нового штампа нет — срок не считаем, ждём штамп.

alter table public.visa_trips add column entry_src text not null default 'told' check (entry_src in ('stamp', 'told', 'guess'));
comment on column public.visa_trips.entry_src is 'Откуда дата въезда: stamp — сверено с фото штампа, told — со слов, guess — по заселению';
alter table public.form3_entries add column india_entry_stamp boolean not null default false;
comment on column public.form3_entries.india_entry_stamp is 'Дата въезда в Индию сверена с фото штампа в паспорте';

create table public.visa_plans (
    id           uuid primary key default gen_random_uuid(),   -- без единственности по человеку: слияние контактов переносит строки
    vaishnava_id uuid not null references public.vaishnavas(id) on delete cascade,
    kind         text not null check (kind in ('run', 'extend')),
    limit_on     date not null,   -- на какой крайний день обещано; новый въезд сдвинет срок, и отметка погаснет
    created_by   uuid default auth.uid(),
    created_at   timestamptz not null default now()
);
create index visa_plans_vaishnava_idx on public.visa_plans(vaishnava_id);
alter table public.visa_plans enable row level security;
create policy visa_plans_super on public.visa_plans for all to authenticated
    using (public.is_superuser(auth.uid())) with check (public.is_superuser(auth.uid()));
revoke all on public.visa_plans from anon;
grant select, insert, delete on public.visa_plans to authenticated;

-- Дату въезда вписали в Form III — уточняем открытый въезд: штамп сильнее слов, слова сильнее заселения;
-- по билету улетел раньше нового штампа — прежний въезд закрываем
create or replace function public.form3_stamp_to_trip() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
    if new.india_entry_on is null then return new; end if;
    update public.visa_trips t set left_on = t.ticket_on
     where t.vaishnava_id = new.vaishnava_id and t.left_on is null and t.ticket_on < new.india_entry_on and new.india_entry_stamp;
    update public.visa_trips t set entered_on = new.india_entry_on, entry_src = case when new.india_entry_stamp then 'stamp' else 'told' end
     where t.vaishnava_id = new.vaishnava_id and t.left_on is null and (t.entry_src = 'guess' or (new.india_entry_stamp and t.entry_src = 'told'))
       and coalesce(t.ticket_on, 'infinity'::date) >= new.india_entry_on
       and not exists (select 1 from public.visa_trips o where o.vaishnava_id = t.vaishnava_id and o.id <> t.id and o.entered_on = new.india_entry_on);
    return new;
end $$;
revoke all on function public.form3_stamp_to_trip() from public, anon, authenticated;
create trigger form3_stamp_to_trip after insert or update of india_entry_on, india_entry_stamp on public.form3_entries
    for each row execute function public.form3_stamp_to_trip();

drop function public.visa_deadlines();
create function public.visa_deadlines()
returns table(vaishnava_id uuid, person_id uuid, who text, category text, visa_expiry date, passport_expiry date, registration_until date, check_out date,
              flight_on date, has_ticket boolean, issues text[], tourist boolean, entry_on date, entry_exact boolean, year_days integer, limit_on date, limit_why text,
              entry_src text, grp text, away_since date)
language plpgsql stable security definer set search_path to '' as $function$
#variable_conflict use_column
declare d date := (now() at time zone 'Asia/Kolkata')::date;
        y date := date_trunc('year', d)::date;
begin
    if not public.is_superuser(auth.uid()) then raise exception 'forbidden'; end if;
    return query
    with rs as (
        select x.id, x.vaishnava_id, x.check_in, x.check_out, x.status, x.category_id, x.departure_flight, x.retreat_id from public.residents x
        union all
        select k.id, k.vaishnava_id, x.check_in, x.check_out, x.status, x.category_id, x.departure_flight, x.retreat_id
        from public.resident_children k join public.residents x on x.id = k.resident_id where k.vaishnava_id is not null
    ),
    -- въезды: записанные здесь + дата въезда из Form III (957); следующий въезд закрывает прежний
    tr as (
        select t.vaishnava_id, t.entered_on, t.left_on, t.ticket_on, t.visa_kind, t.entry_src from public.visa_trips t
        union
        select e.vaishnava_id, e.india_entry_on, e.nxt, null::date, null::text, case when e.stamp then 'stamp' else 'told' end
        from (select x.vaishnava_id, x.india_entry_on, bool_or(x.india_entry_stamp) as stamp,
                     lead(x.india_entry_on) over (partition by x.vaishnava_id order by x.india_entry_on) as nxt
              from public.form3_entries x where x.india_entry_on is not null group by x.vaishnava_id, x.india_entry_on) e
        where not exists (select 1 from public.visa_trips t where t.vaishnava_id = e.vaishnava_id and abs(t.entered_on - e.india_entry_on) <= 3)
    ),
    stay as (
        select r.vaishnava_id as vid, min(r.check_in) as c_in, nullif(max(coalesce(r.check_out, 'infinity'::date)), 'infinity'::date) as c_out,
               bool_or(coalesce(r.departure_flight, '') <> '') as flight_no,
               max(c.name_ru) filter (where c.name_ru ~* '(команда|волонт)') as cat,
               coalesce(bool_or(q.is_internal and r.check_in <= d), false) as internal
        from rs r left join public.resident_categories c on c.id = r.category_id left join public.retreats q on q.id = r.retreat_id
        where r.status = 'confirmed' and r.vaishnava_id is not null and r.check_in <= d + 30 and (r.check_out is null or r.check_out >= d)
        group by r.vaishnava_id
        union all
        -- живёт не у нас: есть карточка и открытый въезд
        select t.vaishnava_id, max(t.entered_on), null::date, false, null::text, false
        from public.visa_trips t join public.visa_people x on x.vaishnava_id = t.vaishnava_id and x.archived_at is null
        where t.entered_on <= d and coalesce(t.left_on, t.ticket_on, 'infinity'::date) >= d
          and not exists (select 1 from rs r where r.vaishnava_id = t.vaishnava_id and r.status = 'confirmed'
                          and r.check_in <= d + 30 and (r.check_out is null or r.check_out >= d))
        group by t.vaishnava_id
    ),
    -- проживания, идущие друг за другом без перерыва, — одно пребывание (переезд между номерами)
    st1 as (
        select r.vaishnava_id as vid, r.check_in as ci, coalesce(r.check_out, 'infinity'::date) as co,
               max(coalesce(r.check_out, 'infinity'::date)) over (partition by r.vaishnava_id order by r.check_in, r.id
                   rows between unbounded preceding and 1 preceding) as prev
        from rs r join stay s on s.vid = r.vaishnava_id
        where r.status in ('confirmed', 'checked_out') and r.check_in <= d + 30
    ),
    st2 as (select vid, ci, co, count(*) filter (where prev is null or ci > prev + 1) over (partition by vid order by ci, co) as g from st1),
    est as (select vid, max(a) as since from (select vid, min(ci) as a, max(co) as b from st2 group by vid, g) z where b >= d group by vid),
    trip as (
        select distinct on (t.vaishnava_id) t.vaishnava_id as vid, t.entered_on, t.ticket_on, t.visa_kind, t.entry_src
        from tr t where t.left_on is null or t.left_on >= d order by t.vaishnava_id, t.entered_on desc
    ),
    gone as (select t.vaishnava_id as vid, max(t.left_on) as l_on from public.visa_trips t where t.left_on < d group by 1),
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
               (select max(a.valid_until) from public.visa_applications a where a.person_id = x.id and a.kind = 'registration' and a.status = 'granted') as reg,
               (select max(a.valid_until) from public.visa_applications a where a.person_id = x.id and a.ext_no is not null and a.status = 'granted') as ext,
               exists (select 1 from public.visa_applications a where a.person_id = x.id and a.ext_no is not null and a.status in ('submitted', 'action')) as ext_wait
        from public.visa_people x
    ),
    b0 as (
        select v.id as vid, p.id as pid,
               coalesce(nullif(v.spiritual_name, ''), nullif(trim(concat_ws(' ', v.first_name, v.last_name)), ''), p.nm) as nm,
               case when s.cat is null and not coalesce(v.is_team_member, false) and s.internal then 'internal' else 'team' end as g, s.cat,
               greatest(coalesce(v.visa_expiry, p.visa), p.ext) as visa, coalesce(p.ext_wait, false) as ext_wait, coalesce(dd.passport_expiry, p.pass) as pass, p.reg, s.c_in, s.c_out,
               coalesce(trip.ticket_on, fl.f_on) as f_on, trip.ticket_on as t_on,
               coalesce(trip.ticket_on, fl.f_on, case when s.flight_no then s.c_out end) as ticket,
               (s.flight_no or trip.ticket_on is not null or fl.f_on is not null) as has_t,
               coalesce(nullif(trim(concat_ws(' ', dd.portal_visa_type, dd.portal_visa_subtype)), ''), p.vtype, v.visa_type) as vtype,
               -- дата прилёта из карточки годится, только если после неё не записан выезд; это слова, не штамп
               coalesce(trip.entered_on, case when not exists (select 1 from tr o where o.vaishnava_id = v.id and o.left_on >= p.arr) then p.arr end) as known,
               trip.entry_src as src, est.since, trip.visa_kind, gone.l_on,
               (p.visa is distinct from v.visa_expiry and p.visa is not null and v.visa_expiry is not null)
               or (p.pass is distinct from dd.passport_expiry and p.pass is not null and dd.passport_expiry is not null) as differ
        from stay s join public.vaishnavas v on v.id = s.vid left join est on est.vid = v.id
        left join p on p.vid = v.id left join public.vaishnava_documents dd on dd.vaishnava_id = v.id left join fl on fl.vid = v.id
        left join trip on trip.vid = v.id left join gone on gone.vid = v.id
        where (s.cat is not null or v.is_team_member or p.id is not null or s.internal) and coalesce(v.citizenship, '') <> 'IND' and not coalesce(v.is_deleted, false)
    ),
    -- место за человеком оставлено, он улетел, нового въезда нет — его дней в Индии не считаем
    b as (
        select b0.*, case when b0.known is null and b0.l_on >= b0.since then b0.l_on end as away,
               case when b0.known is null and b0.l_on >= b0.since then null else coalesce(b0.known, b0.since) end as entry,
               (coalesce(b0.vtype ~* '(tourist|e-?tv)', b0.g = 'internal') or b0.visa_kind is not distinct from 'tourist'
                or exists (select 1 from public.visa_people h where h.vaishnava_id = b0.vid and h.handled_by = 'tourist')) as tour
        from b0
    ),
    c as (
        select b.*,
               -- дни в Индии в этом году: записанные въезды, до первого из них — проживания у нас (не меньше этого)
               (select count(distinct g.x)::integer from (
                    select generate_series(greatest(t.entered_on, y), least(coalesce(t.left_on, d), d), interval '1 day')::date as x
                    from tr t where t.vaishnava_id = b.vid
                    union all select generate_series(greatest(b.entry, y), d, interval '1 day')::date where b.entry is not null
                    union all
                    select generate_series(greatest(r.check_in, y), least(coalesce(r.check_out, d), d,
                               (select min(t.entered_on) - 1 from tr t where t.vaishnava_id = b.vid)), interval '1 day')::date
                    from rs r where r.vaishnava_id = b.vid and r.status in ('confirmed', 'checked_out')
               ) g) as used
        from b
    ),
    l as (
        select c.*, c.tour and c.src is distinct from 'stamp' and c.away is null as nostamp,
               case when c.tour then c.entry + 89 end as l90,
               case when c.tour and c.entry is not null and date_trunc('year', greatest(d, c.entry - 1) + (180 - c.used)) = y
                    then greatest(d, c.entry - 1) + (180 - c.used) end as l180
        from c
    ),
    f as (select l.*, least(l.visa, l.l90, l.l180) as lim from l)
    select f.vid, f.pid, f.nm, coalesce(f.cat, case when f.g = 'internal' then 'Внутренний ретрит' end), f.visa, f.pass, f.reg, f.c_out, f.f_on, f.has_t,
        array_remove(array[
            case when f.lim < d and f.c_in <= d then 'visa_over' end,
            case when f.t_on < d then 'left_check' end,
            case when not f.ext_wait and f.lim between d and d + case when not f.nostamp and exists
                    (select 1 from public.visa_plans w where w.vaishnava_id = f.vid and abs(f.lim - w.limit_on) < 45) then 14 else 30 end
                 and (f.ticket is null or f.ticket > f.lim or f.nostamp) then 'visa_soon' end,
            case when not f.ext_wait and f.lim >= d and f.ticket is null and f.c_out > f.lim then 'stay_over' end,
            case when not f.ext_wait and f.lim >= d and f.ticket > f.lim then 'flight_over' end,
            case when f.nostamp and f.c_in <= d then 'no_entry' end,
            case when f.away is not null then 'away' end,
            case when f.ticket between d and d + 3 then 'fly_soon' end,
            case when f.ticket is null and f.away is null and (f.tour or f.lim <= d + 30) then 'no_ticket' end,
            case when f.pass < d then 'passport_over' end,
            case when f.pass >= d and f.pass < d + interval '1 year' then 'passport_year' end,
            case when not f.ext_wait and f.reg <= d + 30 then 'reg_soon' end,
            case when f.differ then 'dates_differ' end,
            case when f.vtype is null and (not f.tour or f.g = 'internal') then 'no_type' end,
            case when f.visa is null then 'no_visa' end,
            case when f.pass is null then 'no_passport' end], null),
        f.tour, f.entry, case when f.tour then f.src is not distinct from 'stamp' else f.known is not null end, f.used, f.lim,
        case f.lim when f.visa then 'visa' when f.l90 then '90' when f.l180 then '180' end,
        case when f.entry is null then null when f.src is not null then f.src when f.known is not null then 'told' else 'guess' end, f.g, f.away
    from f order by f.lim nulls last, f.nm;
end $function$;
revoke all on function public.visa_deadlines() from public, anon;
grant execute on function public.visa_deadlines() to authenticated, service_role;
