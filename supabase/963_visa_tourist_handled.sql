-- Пометка «туристическая» в «Кто оформляет» запускает счёт 90/180 дней,
-- даже если тип визы в карточке ещё не указан; «нет типа визы» при этом не пишем.
do $m$
declare f text := pg_get_functiondef('public.visa_deadlines()'::regprocedure);
        a1 text := $a$b.visa_kind is not distinct from 'tourist')$a$;
        a2 text := $a$case when f.vtype is null then 'no_type' end$a$;
begin
    if strpos(f, a1) = 0 or strpos(f, a2) = 0 then raise exception 'visa_deadlines: текст функции изменился'; end if;
    f := replace(f, a1, $a$b.visa_kind is not distinct from 'tourist'
                or exists (select 1 from public.visa_people h where h.vaishnava_id = b.vid and h.handled_by = 'tourist'))$a$);
    f := replace(f, a2, $a$case when f.vtype is null and not f.tour then 'no_type' end$a$);
    execute f;
end $m$;
