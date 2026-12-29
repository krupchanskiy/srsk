-- 1007: питание группы — один выбор из трёх (ВГ, 28.12.2026)
--   people  — по людям в шахматке
--   request — по заявке на питание (meal_groups): в номерах только проживание
--   self    — питаются сами (прежняя галочка meals_self, 826 — остаётся в согласии с выбором)
-- Пусто — ещё не выбирали: окна определяют по шахматке и заявке, как раньше.

alter table public.retreats add column if not exists meals_mode text
    check (meals_mode in ('people', 'request', 'self'));

comment on column public.retreats.meals_mode is 'Питание группы: people | request | self; пусто — не выбрано (1007)';

-- Галочка и выбор не расходятся, кто бы что ни поменял
create or replace function public.retreat_meals_mode_sync() returns trigger
language plpgsql set search_path to 'public' as $$
begin
    if tg_op = 'INSERT' then
        if new.meals_mode is not null then new.meals_self := new.meals_mode = 'self';
        elsif coalesce(new.meals_self, false) then new.meals_mode := 'self'; end if;
        return new;
    end if;
    if new.meals_mode is distinct from old.meals_mode then
        new.meals_self := coalesce(new.meals_mode = 'self', false);
    elsif new.meals_self is distinct from old.meals_self then
        new.meals_mode := case when new.meals_self then 'self' end;
    end if;
    return new;
end $$;

drop trigger if exists trg_retreat_meals_mode_sync on public.retreats;
create trigger trg_retreat_meals_mode_sync before insert or update on public.retreats
    for each row execute function public.retreat_meals_mode_sync();

-- Сняли «питаются сами» в пользу заявки — питание у мест НЕ включаем: иначе кухня
-- посчитает людей дважды, поимённо и в числах заявки
create or replace function public.retreat_meals_self_apply() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.meals_self is not distinct from old.meals_self then return new; end if;
  if new.meals_self then
    update retreat_registrations set meal_type = 'self'
     where retreat_id = new.id and coalesce(is_deleted, false) = false
       and (meal_type in ('prasad', 'child') or meal_type is null);
    update residents set has_meals = false
     where retreat_id = new.id and has_meals is distinct from false;
  elsif new.meals_mode is distinct from 'request' then
    update retreat_registrations set meal_type = 'prasad'
     where retreat_id = new.id and coalesce(is_deleted, false) = false and meal_type = 'self';
    update residents set has_meals = true
     where retreat_id = new.id and has_meals = false;
  end if;
  return new;
end $$;

-- «UPDATE OF meals_self» не срабатывает, когда столбец поменял BEFORE-триггер
drop trigger if exists trg_retreat_meals_self on public.retreats;
create trigger trg_retreat_meals_self after update on public.retreats
    for each row when (old.meals_self is distinct from new.meals_self)
    execute function public.retreat_meals_self_apply();

-- Уже идущие: «питаются сами» и те, у кого есть заявка по дням, а у мест питание выключено
update public.retreats set meals_mode = 'self' where meals_self and meals_mode is null;
update public.retreats r set meals_mode = 'request'
 where r.is_external and r.meals_mode is null and not coalesce(r.meals_self, false)
   and exists (select 1 from meal_groups g where g.retreat_id = r.id and g.by_day)
   and not exists (select 1 from residents x where x.retreat_id = r.id and x.status in ('confirmed', 'checked_out')
        and x.has_meals is distinct from false and not (x.breakfast is false and x.lunch is false));

-- Группа без ретрита («платят вместе», 1005): заявка на питание идёт в счёт её главного плательщика.
-- Отдельного поля режима нет: есть заявка на эти даты — «по заявке», питание у всех выключено — «сами»
alter table public.meal_groups add column if not exists pay_group_id uuid
    references public.fin_pay_groups(id) on delete set null;
create index if not exists idx_meal_groups_pay_group on public.meal_groups(pay_group_id) where pay_group_id is not null;
comment on column public.meal_groups.pay_group_id is 'Группа «платят вместе» без ретрита, в чей счёт идёт заявка (1007)';
