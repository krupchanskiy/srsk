-- Ребёнок «+1» у родителя (resident_children) живёт у нас: «Визы» берут его даты из проживания родителя.
do $m$
declare f text := pg_get_functiondef('public.visa_deadlines()'::regprocedure);
        a text := 'with tr as (';
begin
    if strpos(f, a) = 0 or strpos(f, 'public.residents r') = 0 then raise exception 'visa_deadlines: текст функции изменился'; end if;
    f := replace(f, 'public.residents r', 'rs r');
    f := replace(f, a, $a$with rs as (
        select x.id, x.vaishnava_id, x.check_in, x.check_out, x.status, x.category_id, x.departure_flight from public.residents x
        union all
        select k.id, k.vaishnava_id, x.check_in, x.check_out, x.status, x.category_id, x.departure_flight
        from public.resident_children k join public.residents x on x.id = k.resident_id where k.vaishnava_id is not null
    ),
    tr as ($a$);
    execute f;
end $m$;
