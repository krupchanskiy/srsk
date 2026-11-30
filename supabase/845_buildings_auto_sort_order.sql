-- 845: новое здание само встаёт в порядок по имени.
-- «Коттедж 4» — после «Коттедж 3», «Вайрагья-ашрам 2» — после «Вайрагья-ашрам».
-- Основа имени = имя без номера в конце; среди тёзок — по номеру.
-- Похожих нет — в конец своей группы (постоянные / временные).
-- Срабатывает только при создании без явного порядка (sort_order пустой или 0).

create or replace function buildings_auto_sort_order()
returns trigger
language plpgsql
as $$
declare
    v_base text := lower(trim(regexp_replace(new.name_ru, '[\s\-№#]*\d+\s*$', '')));
    v_num  int  := nullif(substring(new.name_ru from '(\d+)\s*$'), '')::int;
    v_pos  int;
begin
    if coalesce(new.sort_order, 0) <> 0 then
        return new;
    end if;

    -- Последний тёзка с меньшим номером (или без номера)
    select max(b.sort_order) + 1 into v_pos
    from buildings b
    where b.is_temporary is not distinct from new.is_temporary
      and lower(trim(regexp_replace(b.name_ru, '[\s\-№#]*\d+\s*$', ''))) = v_base
      and (v_num is null
           or coalesce(nullif(substring(b.name_ru from '(\d+)\s*$'), '')::int, 0) < v_num);

    -- Тёзки есть, но все с бо́льшим номером — встаём перед ними
    if v_pos is null then
        select min(b.sort_order) into v_pos
        from buildings b
        where b.is_temporary is not distinct from new.is_temporary
          and lower(trim(regexp_replace(b.name_ru, '[\s\-№#]*\d+\s*$', ''))) = v_base;
    end if;

    if v_pos is null then
        -- Похожих нет — в конец
        select coalesce(max(b.sort_order), 0) + 1 into v_pos
        from buildings b
        where b.is_temporary is not distinct from new.is_temporary;
    else
        -- Раздвигаем тех, кто стоит на этом месте и дальше
        update buildings b set sort_order = b.sort_order + 1
        where b.is_temporary is not distinct from new.is_temporary
          and b.sort_order >= v_pos;
    end if;

    new.sort_order := v_pos;
    return new;
end;
$$;

drop trigger if exists trg_buildings_auto_sort_order on buildings;
create trigger trg_buildings_auto_sort_order
    before insert on buildings
    for each row execute function buildings_auto_sort_order();
