-- ВГ 23.12.2026: отказ → старая заявка остаётся в истории с причиной, новая сама встаёт в «Ещё не подано».
-- Въезд по туристической визе при живой E2/X2 в паспорте: считаем 90 дней, в FRRO подавать рано
alter table public.visa_applications add column needs text, add column wait_until date;
comment on column public.visa_applications.needs is 'После отказа: что нужно, чтобы подать заново';
comment on column public.visa_applications.wait_until is 'Не подавать раньше этой даты (выезд на виза-ран)';
alter table public.visa_trips add column visa_kind text check (visa_kind = 'tourist');
comment on column public.visa_trips.visa_kind is 'По какой визе поставлен штамп: tourist — по туристической, пусто — по визе из Form III';

create or replace function public.visa_reject(p_app uuid, p_reason text, p_needs text, p_wait date) returns uuid
language plpgsql security invoker set search_path to '' as $$
declare a public.visa_applications; n uuid;
begin
    if not public.is_superuser(auth.uid()) then raise exception 'forbidden'; end if;
    if coalesce(trim(p_reason), '') = '' then raise exception 'Укажите причину отказа'; end if;
    update public.visa_applications set status = 'rejected', remarks = trim(p_reason), last_checked_at = now()
    where id = p_app and status <> 'rejected' returning * into a;
    if a.id is null then raise exception 'Заявка не найдена или уже отклонена'; end if;
    insert into public.visa_applications (person_id, kind, service, needs, wait_until)
    values (a.person_id, a.kind, a.service, nullif(trim(p_needs), ''), p_wait) returning id into n;
    return n;
end $$;
revoke all on function public.visa_reject(uuid, text, text, date) from public, anon;
grant execute on function public.visa_reject(uuid, text, text, date) to authenticated;

do $m$
declare f text := pg_get_functiondef('public.visa_deadlines()'::regprocedure); r text[];
begin
    foreach r slice 1 in array array[
        ['select t.vaishnava_id, t.entered_on, t.left_on, t.ticket_on from public.visa_trips t', 'select t.vaishnava_id, t.entered_on, t.left_on, t.ticket_on, t.visa_kind from public.visa_trips t'],
        ['greatest(e.nxt, e.india_entry_on) end, null::date', 'greatest(e.nxt, e.india_entry_on) end, null::date, null::text'],
        ['t.vaishnava_id as vid, t.entered_on, t.ticket_on', 't.vaishnava_id as vid, t.entered_on, t.ticket_on, t.visa_kind'],
        ['               est.since,', '               est.since, trip.visa_kind,'],
        ['coalesce(b.vtype ~* ''(tourist|e-?tv)'', false) as tour', '(coalesce(b.vtype ~* ''(tourist|e-?tv)'', false) or b.visa_kind is not distinct from ''tourist'') as tour']] loop
        if (length(f) - length(replace(f, r[1], ''))) / length(r[1]) <> 1 then raise exception 'не один раз: %', r[1]; end if;
        f := replace(f, r[1], r[2]);
    end loop;
    execute f;
end $m$;
