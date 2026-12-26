-- 993: визаран — вылет и обратный прилёт (ВГ 26.12). Проживание в шахматке не режется, место остаётся;
-- на дни поездки прасад снимается сам (resident_meal_skips: день вылета — без обеда, день прилёта — без завтрака).
-- После вылета срок в Индии не считается; в день прилёта — «нужен новый штамп», Form III подаётся заново.
alter table public.visa_trips add column return_on date;
alter table public.visa_trips add constraint visa_trips_return_check check (return_on is null or (ticket_on is not null and return_on >= ticket_on));
comment on column public.visa_trips.return_on is 'Визаран: обратный прилёт в Индию; ticket_on — вылет. Пусто — билет в одну сторону';

do $m$
declare f text := pg_get_functiondef('public.visa_deadlines()'::regprocedure);
        p text[][] := array[
            [$a$grp text, away_since date)$a$, $b$grp text, away_since date, return_on date)$b$],
            -- вылет на визаран прошёл — человек улетел, вопрос «Улетел?» не нужен
            [$a$select t.vaishnava_id, t.entered_on, t.left_on, t.ticket_on, t.visa_kind, t.entry_src from public.visa_trips t
        union$a$, $b$select t.vaishnava_id, t.entered_on, coalesce(t.left_on, case when t.return_on is not null and t.ticket_on < d then t.ticket_on end) as left_on,
               t.ticket_on, t.visa_kind, t.entry_src from public.visa_trips t
        union$b$],
            [$a$coalesce(t.left_on, t.ticket_on, 'infinity'::date) >= d$a$, $b$coalesce(case when t.left_on is null then t.return_on + 30 end, t.left_on, t.ticket_on, 'infinity'::date) >= d$b$],
            [$a$gone as (select t.vaishnava_id as vid, max(t.left_on) as l_on from public.visa_trips t where t.left_on < d group by 1),$a$,
             $b$gone as (select t.vaishnava_id as vid, max(coalesce(t.left_on, t.ticket_on)) as l_on from public.visa_trips t
             where t.left_on < d or (t.left_on is null and t.return_on is not null and t.ticket_on < d) group by 1),
    run as (select distinct on (t.vaishnava_id) t.vaishnava_id as vid, coalesce(t.left_on, t.ticket_on) as r_out, t.return_on as r_back
            from public.visa_trips t where t.return_on is not null order by t.vaishnava_id, t.entered_on desc),$b$],
            [$a$trip.visa_kind, gone.l_on,$a$, $b$trip.visa_kind, gone.l_on, run.r_out, run.r_back,$b$],
            [$a$left join gone on gone.vid = v.id$a$, $b$left join gone on gone.vid = v.id left join run on run.vid = v.id$b$],
            [$a$case when f.away is not null then 'away' end,$a$,
             $b$case when f.away is not null then case when f.away = f.r_out and f.r_back <= d then 'run_back' else 'away' end end,$b$],
            [$a$else 'guess' end, f.g, f.away
$a$, $b$else 'guess' end, f.g, f.away,
        case when f.r_out = coalesce(f.away, f.t_on) then f.r_back end
$b$]];
        i int;
begin
    for i in 1 .. array_length(p, 1) loop
        if length(f) - length(replace(f, p[i][1], '')) <> length(p[i][1]) then raise exception 'visa_deadlines: место правки % не найдено', i; end if;
        f := replace(f, p[i][1], p[i][2]);
    end loop;
    drop function public.visa_deadlines();
    execute f;
end $m$;
revoke all on function public.visa_deadlines() from public, anon;
grant execute on function public.visa_deadlines() to authenticated, service_role;

-- Записать, перенести или отменить (p_out = null) визаран вместе с питанием на эти дни
create or replace function public.visa_run_set(p_vaishnava_id uuid, p_out date, p_back date, p_breakfast boolean default true, p_lunch boolean default true)
returns integer language plpgsql security definer set search_path to '' as $f$
declare t public.visa_trips%rowtype; e_on date; e_src text; n integer := 0;
        v_d date := (now() at time zone 'Asia/Kolkata')::date;
begin
    if not public.is_superuser(auth.uid()) then raise exception 'forbidden'; end if;
    perform 1 from public.vaishnavas where id = p_vaishnava_id for update;
    -- текущий въезд: не закрыт и после него нет нового (в том числе из Form III)
    select * into t from public.visa_trips x where x.vaishnava_id = p_vaishnava_id and (x.left_on is null or x.left_on >= v_d)
       and not exists (select 1 from public.form3_entries e where e.vaishnava_id = x.vaishnava_id and x.return_on is not null and e.india_entry_on > x.ticket_on)
     order by x.entered_on desc limit 1;

    if p_out is null then
        if t.return_on is null then raise exception 'Визаран не записан'; end if;
    else
        if p_back is null or p_back < p_out then raise exception 'Прилёт не может быть раньше вылета'; end if;
        if p_back - p_out > 60 then raise exception 'Между вылетом и прилётом больше 60 дней, проверьте даты'; end if;
        if t.id is null then
            select x.entry_on, x.entry_src into e_on, e_src from public.visa_deadlines() x where x.vaishnava_id = p_vaishnava_id;
            if e_on is null or e_on > v_d then raise exception 'Сначала впишите въезд в Индию'; end if;
            insert into public.visa_trips (vaishnava_id, entered_on, entry_src) values (p_vaishnava_id, e_on, e_src) returning * into t;
        end if;
        if p_out < t.entered_on then raise exception 'Вылет раньше въезда в Индию'; end if;
    end if;

    -- прежние даты поездки: питание возвращаем
    if t.return_on is not null then
        delete from public.resident_meal_skips s using public.residents r
         where r.id = s.resident_id and r.vaishnava_id = p_vaishnava_id and s.d between t.ticket_on and t.return_on;
    end if;
    update public.visa_trips set ticket_on = p_out, return_on = case when p_out is not null then p_back end, left_on = null where id = t.id;
    if p_out is null then return 0; end if;

    insert into public.resident_meal_skips as m (resident_id, d, breakfast, lunch, created_by)
    select r.id, g.x::date, not (g.x::date = p_out and p_breakfast), not (g.x::date = p_back and p_lunch), auth.uid()
      from public.residents r cross join generate_series(p_out, p_back, interval '1 day') g(x)
     where r.vaishnava_id = p_vaishnava_id and r.status = 'confirmed'
       and g.x::date >= coalesce(r.meal_start_date, r.check_in)
       and (coalesce(r.meal_end_date, r.check_out) is null or g.x::date <= coalesce(r.meal_end_date, r.check_out))
       and (not (g.x::date = p_out and p_breakfast) or not (g.x::date = p_back and p_lunch))
    on conflict (resident_id, d) do update set breakfast = m.breakfast or excluded.breakfast, lunch = m.lunch or excluded.lunch;
    get diagnostics n = row_count;
    delete from public.visa_plans where vaishnava_id = p_vaishnava_id and kind = 'run';
    return n;
end $f$;
revoke all on function public.visa_run_set(uuid, date, date, boolean, boolean) from public, anon;
grant execute on function public.visa_run_set(uuid, date, date, boolean, boolean) to authenticated;
