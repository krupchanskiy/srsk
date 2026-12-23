-- 966: сделать человека суперпользователем может только суперпользователь (ВГ 23.12: к данным виз не должен попасть никто другой).
-- Дыра в 264: с правом create_vaishnava можно было завести карточку со своим входом и отметкой is_superuser.
create or replace function public.vaishnavas_guard_superuser() returns trigger
language plpgsql set search_path to 'public' as $$
begin
    if current_user not in ('authenticated', 'anon') or coalesce(is_superuser(auth.uid()), false) then return new; end if;
    if tg_op = 'INSERT' then
        if coalesce(new.is_superuser, false) then
            raise exception 'Назначить суперпользователя может только суперпользователь' using errcode = '42501';
        end if;
    elsif new.is_superuser is distinct from old.is_superuser
       or (old.is_superuser and (new.user_id is distinct from old.user_id or new.is_deleted is distinct from old.is_deleted)) then
        raise exception 'Менять карточку суперпользователя может только суперпользователь' using errcode = '42501';
    end if;
    return new;
end $$;
revoke all on function public.vaishnavas_guard_superuser() from public, anon, authenticated;
drop trigger if exists a_vaishnavas_guard_superuser on public.vaishnavas;
create trigger a_vaishnavas_guard_superuser before insert or update on public.vaishnavas
    for each row execute function public.vaishnavas_guard_superuser();
