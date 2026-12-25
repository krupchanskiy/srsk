-- 978: подача Form III подтверждает ребёнка (возраст сверен по паспорту) — ВГ 25.12.2026.
-- Ручное решение сильнее автоматики: снятая вручную отметка запоминается
-- (child_confirmed_at пусто, child_confirmed_by заполнен) и сама обратно не ставится.
create or replace function public.vaishnava_set_child_confirmed(p_vaishnava uuid, p_confirmed boolean)
returns void language plpgsql security definer set search_path to 'public' as $f$
begin
    if not is_staff(auth.uid()) then raise exception 'forbidden'; end if;
    update vaishnavas
       set child_confirmed_at = case when p_confirmed then now() end,
           child_confirmed_by = auth.uid()
     where id = p_vaishnava;
end $f$;

create or replace function public.form3_confirms_child()
returns trigger language plpgsql security definer set search_path to 'public' as $f$
begin
    -- только сам момент подачи, а не любая правка поданной анкеты
    if tg_op = 'UPDATE' and old.submitted_at is not null
       and old.vaishnava_id is not distinct from new.vaishnava_id then return new; end if;
    update vaishnavas set child_confirmed_at = now(), child_confirmed_by = auth.uid()
     where id = new.vaishnava_id
       and child_confirmed_at is null and child_confirmed_by is null
       and birth_date > coalesce(new.arrival_date, current_date) - interval '14 years';
    return new;
end $f$;
revoke execute on function public.form3_confirms_child() from public, anon, authenticated;

create trigger form3_confirms_child
    after insert or update of submitted_at, vaishnava_id on public.form3_entries
    for each row when (new.submitted_at is not null and new.vaishnava_id is not null)
    execute function public.form3_confirms_child();
