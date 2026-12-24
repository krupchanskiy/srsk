-- 976: тип визы неизвестен — не тревога «подать на регистрацию FRRO», а «узнать тип визы» (ВГ 24.12).
-- reg_due остаётся тем, у кого тип известен (не туристическая), отмечено «оформляем мы» или заявка на регистрацию уже заведена.
do $m$
declare f text := pg_get_functiondef('public.visa_deadlines()'::regprocedure);
        a text := $a$coalesce(a.valid_until, d) >= d)) then 'reg_due' end,$a$;
        b text := $b$coalesce(a.valid_until, d) >= d))
                 then case when f.vtype is null and not exists (select 1 from public.visa_people h where h.vaishnava_id = f.vid
                                and (h.handled_by = 'us' or exists (select 1 from public.visa_applications a where a.person_id = h.id and a.kind = 'registration')))
                           then 'type_due' else 'reg_due' end end,$b$;
begin
    if (length(f) - length(replace(f, a, ''))) <> length(a) then raise exception 'visa_deadlines: место правки не найдено'; end if;
    execute replace(f, a, b);
end $m$;
