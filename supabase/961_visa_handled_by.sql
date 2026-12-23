-- ВГ 23.12.2026: кто оформляет визу и регистрацию. us — через нас; self — сам, следим только за сроками;
-- tourist — приедет по туристической; none — не нужно (вид на жительство); пусто — уточнить
alter table public.visa_people add column handled_by text check (handled_by in ('us', 'self', 'tourist', 'none'));
comment on column public.visa_people.handled_by is 'us — через нас, self — сам, tourist — турвиза, none — не нужно, пусто — уточнить';

-- О продлении напоминаем только по тем, кого оформляем мы
do $m$
declare f text := pg_get_functiondef('public.visa_extensions()'::regprocedure); o text := 'where x.archived_at is null';
begin
    if (length(f) - length(replace(f, o, ''))) / length(o) <> 1 then raise exception 'не один раз'; end if;
    execute replace(f, o, o || ' and coalesce(x.handled_by, ''us'') = ''us''');
end $m$;
