-- ВГ 23.12.2026: дата въезда в Индию берётся из Form III (виза-ран: новый въезд → новые 90 дней);
-- статус визовой заявки «Не оформлена» — подавали, но визу не сделали
alter table public.form3_entries add column india_entry_on date;
comment on column public.form3_entries.india_entry_on is 'Въезд в Индию по штампу в паспорте (на портал не идёт, нужен для 90/180 дней турвизы)';

alter table public.visa_applications drop constraint visa_applications_status_check;
alter table public.visa_applications add constraint visa_applications_status_check
    check (status in ('draft', 'submitted', 'action', 'granted', 'rejected', 'closed'));

do $m$
declare f text := pg_get_functiondef('public.visa_deadlines()'::regprocedure); n int;
begin
    n := (length(f) - length(replace(f, 'public.visa_trips', ''))) / length('public.visa_trips');
    if n <> 4 then raise exception 'visa_trips: ожидалось 4, найдено %', n; end if;
    f := replace(f, 'public.visa_trips', 'tr');
    if position('    with stay as (' in f) = 0 then raise exception 'with stay не найден'; end if;
    f := replace(f, '    with stay as (', $q$    -- въезды: записанные здесь + штамп из Form III (957); следующая Form III закрывает прежний въезд
    with tr as (
        select t.vaishnava_id, t.entered_on, t.left_on, t.ticket_on from public.visa_trips t
        union
        select e.vaishnava_id, e.india_entry_on, case when e.nxt is not null then greatest(e.nxt, e.india_entry_on) end, null::date
        from (select x.vaishnava_id, x.india_entry_on, lead(x.arrival_date) over (partition by x.vaishnava_id order by x.arrival_date, x.created_at) as nxt
              from public.form3_entries x) e
        where e.india_entry_on is not null
          and not exists (select 1 from public.visa_trips t where t.vaishnava_id = e.vaishnava_id and abs(t.entered_on - e.india_entry_on) <= 3)
    ),
    stay as ($q$);
    -- въезд не внесён — нынешнее пребывание считаем от заезда к нам, даже если прежние въезды записаны
    if position('where b.known is not null' in f) = 0 then raise exception 'b.known не найден'; end if;
    f := replace(f, 'select generate_series(greatest(b.known, y), d, interval ''1 day'')::date where b.known is not null',
                    'select generate_series(greatest(coalesce(b.known, b.since), y), d, interval ''1 day'')::date');
    if position('coalesce(b.known, b.since), y' in f) = 0 then raise exception 'замена дней не прошла'; end if;
    execute f;
end $m$;
