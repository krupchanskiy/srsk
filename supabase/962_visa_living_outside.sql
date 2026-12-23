-- ВГ 23.12.2026: волонтёр живёт не у нас — срок считаем по записанному въезду в Индию, пока не записан выезд
do $m$
declare f text := pg_get_functiondef('public.visa_deadlines()'::regprocedure); r text[];
begin
    foreach r slice 1 in array array[
        ['        group by r.vaishnava_id
    ),
    -- проживания', '        group by r.vaishnava_id
        union all
        -- живёт не у нас: есть карточка и открытый въезд
        select t.vaishnava_id, max(t.entered_on), null::date, false, null::text
        from public.visa_trips t join public.visa_people x on x.vaishnava_id = t.vaishnava_id and x.archived_at is null
        where t.entered_on <= d and coalesce(t.left_on, t.ticket_on, ''infinity''::date) >= d
          and not exists (select 1 from public.residents r where r.vaishnava_id = t.vaishnava_id and r.status = ''confirmed''
                          and r.check_in <= d + 30 and (r.check_out is null or r.check_out >= d))
        group by t.vaishnava_id
    ),
    -- проживания'],
        ['join est on est.vid = v.id', 'left join est on est.vid = v.id']] loop
        if (length(f) - length(replace(f, r[1], ''))) / length(r[1]) <> 1 then raise exception 'не один раз: %', r[1]; end if;
        f := replace(f, r[1], r[2]);
    end loop;
    execute f;
end $m$;
