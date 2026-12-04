-- 854: временная доп. кровать по настройке мероприятия (ВГ, 04.12.2026).
-- Свадьба: в номер спонтанно ставят доп. кровать, на день-два, потом убирают.
-- План комнат и вместимость не меняются. У мероприятия галочка «Доп. кровати» —
-- тогда в любой номер можно поставить его человека «на доп. кровать»
-- (residents.extra_bed). Не больше одной доп. кровати на номер в ночь (ВГ: «в 2-х
-- местный — одна доп. кровать»). Цена — тариф доп. кровати (585, 750 ₹).

alter table public.retreats add column if not exists extra_beds boolean not null default false;
alter table public.residents add column if not exists extra_bed boolean not null default false;

comment on column public.retreats.extra_beds is
    'Можно ставить временную доп. кровать в любой номер (ВГ 04.12.2026)';
comment on column public.residents.extra_bed is
    'Место на временной доп. кровати: сверх вместимости номера, одна на номер (ВГ 04.12.2026)';

-- Запрет накладок (655, 724): доп. кровать не считается в вместимость, но в ночь не больше одной
create or replace function public.residents_conflict_guard()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
    r residents%rowtype;
    v_from date;
    v_to date;
    v_cap int;
    v_night date;
    v_cnt int;
    v_room text;
    v_other residents%rowtype;
    v_name text;
begin
    -- отложенный триггер: берём то, что лежит в базе на конец транзакции
    select * into r from residents where id = new.id;
    if r.id is null or r.status not in ('confirmed', 'booked') then return null; end if;

    v_from := greatest(r.check_in, current_date);
    v_to := coalesce(r.check_out, current_date + 365);
    if v_to <= v_from then return null; end if;

    if r.room_id is not null then
        select rm.capacity, b.name_ru || ' №' || rm.number into v_cap, v_room
          from rooms rm left join buildings b on b.id = rm.building_id
         where rm.id = r.room_id;

        -- 0) доп. кровать — только у мероприятия с галочкой «Доп. кровати» (854)
        if r.extra_bed and not exists (select 1 from retreats where id = r.retreat_id and extra_beds) then
            raise exception 'Доп. кровать можно ставить только людям мероприятия с галочкой «Доп. кровати».'
                using errcode = 'P0001', hint = 'extra_bed_off';
        end if;

        -- 1) мест в номере не больше вместимости ни в одну ночь (доп. кровать — сверх, 854)
        select g::date, count(o.id) into v_night, v_cnt
          from generate_series(v_from, v_to - 1, interval '1 day') g
          join residents o on o.room_id = r.room_id
                          and o.status in ('confirmed', 'booked')
                          and not o.extra_bed
                          and o.check_in <= g::date
                          and coalesce(o.check_out, current_date + 365) > g::date
         group by g
        having count(o.id) > coalesce(v_cap, 1)
         order by g
         limit 1;
        if v_night is not null then
            raise exception 'Накладка: % — в ночь на % будет % чел., а мест %. Поправьте даты или выберите другой номер.',
                v_room, to_char(v_night, 'DD.MM'), v_cnt, coalesce(v_cap, 1)
                using errcode = 'P0001', hint = 'room_overbook';
        end if;

        -- 1б) доп. кровать в номере одна (854)
        select g::date into v_night
          from generate_series(v_from, v_to - 1, interval '1 day') g
          join residents o on o.room_id = r.room_id
                          and o.status in ('confirmed', 'booked')
                          and o.extra_bed
                          and o.check_in <= g::date
                          and coalesce(o.check_out, current_date + 365) > g::date
         group by g
        having count(o.id) > 1
         order by g
         limit 1;
        if v_night is not null then
            raise exception 'Накладка: % — в ночь на % доп. кровать уже занята. В номере одна доп. кровать.',
                v_room, to_char(v_night, 'DD.MM')
                using errcode = 'P0001', hint = 'extra_bed_busy';
        end if;

        -- 1а) номер снят целиком — в эти ночи в нём только люди одной брони (724)
        select g::date into v_night
          from generate_series(v_from, v_to - 1, interval '1 day') g
          join residents o on o.room_id = r.room_id
                          and o.status in ('confirmed', 'booked')
                          and o.check_in <= g::date
                          and coalesce(o.check_out, current_date + 365) > g::date
         group by g
        having bool_or(o.whole_room) and count(distinct coalesce(o.booking_id, o.id)) > 1
         order by g
         limit 1;
        if v_night is not null then
            raise exception 'Накладка: % — в ночь на % номер снят целиком (без подселения). Выберите другой номер или поправьте даты.',
                v_room, to_char(v_night, 'DD.MM')
                using errcode = 'P0001', hint = 'room_whole';
        end if;

        -- 2) тот же человек не стоит в эти ночи в другом номере
        if r.vaishnava_id is not null then
            select o.* into v_other
              from residents o
             where o.vaishnava_id = r.vaishnava_id and o.id <> r.id
               and o.room_id is not null
               and o.status in ('confirmed', 'booked')
               and o.check_in < v_to
               and coalesce(o.check_out, current_date + 365) > v_from
             order by o.check_in
             limit 1;
            if v_other.id is not null then
                select coalesce(nullif(v.spiritual_name, ''),
                                nullif(trim(coalesce(v.first_name, '') || ' ' || coalesce(v.last_name, '')), ''), '—')
                  into v_name from vaishnavas v where v.id = r.vaishnava_id;
                select b.name_ru || ' №' || rm.number into v_room
                  from rooms rm left join buildings b on b.id = rm.building_id where rm.id = v_other.room_id;
                raise exception '% уже стоит в % с % по %. Поставьте стык: выезд в день заезда.',
                    v_name, v_room, to_char(v_other.check_in, 'DD.MM'),
                    coalesce(to_char(v_other.check_out, 'DD.MM'), '…')
                    using errcode = 'P0001', hint = 'same_person';
            end if;
        end if;
    end if;
    return null;
end;
$$;

-- Оповещение о накладках (654): доп. кровать не в счёт вместимости, но больше одной — накладка
create or replace function public.room_conflicts(p_days integer default 365)
 returns table(kind text, room_id uuid, building text, room_number text, d_from date, d_to date, peak integer, capacity integer, resident_ids uuid[], who text)
 language sql
 stable
 set search_path to 'public'
as $function$
  with p as (select current_date as f, current_date + p_days as t),
  act as (
    select r.id, r.room_id, r.vaishnava_id, r.check_in, r.extra_bed,
           coalesce(r.check_out, p.t) as co
      from residents r, p
     where r.status in ('confirmed', 'booked')
       and coalesce(r.check_out, p.t) > p.f
       and r.check_in < p.t
  ),
  -- занятые ночи по номерам: ночь d — с d на d+1; доп. кровать считается отдельно (854)
  nights as (
    select a.room_id, g::date as d, array_agg(a.id) as ids,
           count(*) filter (where not a.extra_bed)::int as cnt,
           count(*) filter (where a.extra_bed)::int as ext
      from act a, p,
           generate_series(greatest(a.check_in, p.f), least(a.co, p.t) - 1, interval '1 day') g
     where a.room_id is not null
     group by 1, 2
  ),
  over as (
    select n.room_id, n.d, n.ids, n.cnt + n.ext as cnt,
           rm.capacity + least(n.ext, 1) as capacity,
           n.d - (row_number() over (partition by n.room_id order by n.d))::int as grp
      from nights n join rooms rm on rm.id = n.room_id
     where n.cnt > rm.capacity or n.ext > 1
  ),
  over_r as (
    select 'overbook'::text as kind, o.room_id, min(o.d) as d_from, max(o.d) + 1 as d_to,
           max(o.cnt) as peak, max(o.capacity) as capacity,
           (select array_agg(distinct x) from over o2, unnest(o2.ids) x
             where o2.room_id = o.room_id and o2.grp = o.grp) as ids
      from over o
     group by o.room_id, o.grp
  ),
  same as (
    select 'same_person'::text, a.room_id, greatest(a.check_in, b.check_in, (select f from p)),
           least(a.co, b.co), 2, null::int, array[a.id, b.id]
      from act a
      join act b on a.vaishnava_id = b.vaishnava_id and a.id < b.id
                and a.check_in < b.co and b.check_in < a.co
     where a.vaishnava_id is not null
  )
  select x.kind, x.room_id, bl.name_ru, rm.number, x.d_from, x.d_to, x.peak, x.capacity, x.ids,
         -- одинаковые места одной брони — одной строкой «×N»; у двойного места
         -- одного человека — где стоит каждое
         (select string_agg(l.lbl || case when l.n > 1 then ' ×' || l.n else '' end, '; ' order by l.ci)
            from (select coalesce(nullif(v.spiritual_name, ''),
                                  nullif(trim(coalesce(v.first_name, '') || ' ' || coalesce(v.last_name, '')), ''),
                                  nullif(r.guest_name, ''),
                                  nullif(b.name, ''), '—')
                         || ' ' || to_char(r.check_in, 'DD.MM') || '–' || coalesce(to_char(r.check_out, 'DD.MM'), '…')
                         || case when x.kind = 'same_person'
                                 then coalesce(' (' || rb.name_ru || ' №' || rr.number || ')', ' (без номера)')
                                 else '' end as lbl,
                         count(*) as n, min(r.check_in) as ci
                    from residents r
                    left join vaishnavas v on v.id = r.vaishnava_id
                    left join bookings b on b.id = r.booking_id
                    left join rooms rr on rr.id = r.room_id
                    left join buildings rb on rb.id = rr.building_id
                   where r.id = any(x.ids)
                   group by 1) l)
    from (select * from over_r union all select * from same) x
    left join rooms rm on rm.id = x.room_id
    left join buildings bl on bl.id = rm.building_id
   order by x.d_from, bl.name_ru, rm.number;
$function$;

-- Окно «Начислить группе»: отметка места на доп. кровати — галочка ставится сама (854).
-- Вставляем одно поле в текущую версию функции (732), остальное не трогаем.
do $do$
declare d text := pg_get_functiondef('public.fin_group_get(uuid)'::regprocedure);
begin
    if position('''extra_bed''' in d) = 0 then
        d := replace(d, '''late_checkout'', coalesce(r.late_checkout, false),',
                        '''late_checkout'', coalesce(r.late_checkout, false),
                ''extra_bed'', r.extra_bed,');
        execute d;
    end if;
end
$do$;

insert into translations (key, ru, en, hi, context) values
('retreats_extra_beds', 'Доп. кровати', 'Extra beds', 'अतिरिक्त बिस्तर', 'Ретриты'),
('retreats_extra_beds_hint', 'В любой номер можно поставить людям мероприятия временную доп. кровать (одну на номер) по тарифу доп. кровати', 'A temporary extra bed (one per room) can be added to any room for this event''s people, at the extra-bed rate', 'इस कार्यक्रम के लोगों के लिए किसी भी कमरे में अस्थायी अतिरिक्त बिस्तर (एक प्रति कमरा) अतिरिक्त-बिस्तर दर पर', 'Ретриты'),
('timeline_add_extra_bed', '+ доп. кровать', '+ extra bed', '+ अतिरिक्त बिस्तर', 'Шахматка'),
('timeline_add_extra_bed_short', '+ доп.', '+ extra', '+ अति.', 'Шахматка')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi, context = excluded.context;
