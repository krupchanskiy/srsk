-- Form III: анкета брони «на имя» переходит к карточке, когда бронь к ней привязали (30.11.2026).
-- Без этого анкета (form3_entries.vaishnava_id is null, держится за resident_id) не видна карточке:
-- 30.11 так «потерялись» 24 анкеты, найденные закладкой выписки (в т.ч. Земировы, №16).
create or replace function form3_entries_follow_resident() returns trigger
language plpgsql security definer set search_path = public as $$
begin
    if new.vaishnava_id is not null and old.vaishnava_id is null then
        update form3_entries set vaishnava_id = new.vaishnava_id, updated_at = now()
         where resident_id = new.id and vaishnava_id is null;
    end if;
    return new;
end $$;

drop trigger if exists trg_form3_entries_follow_resident on residents;
create trigger trg_form3_entries_follow_resident after update of vaishnava_id on residents
for each row execute function form3_entries_follow_resident();

-- разово: уже привязанные брони
update form3_entries e set vaishnava_id = r.vaishnava_id, updated_at = now()
  from residents r
 where r.id = e.resident_id and e.vaishnava_id is null and r.vaishnava_id is not null;
