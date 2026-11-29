-- 843: даты сразу у нескольких мест — человек / номер целиком / группа (ВГ 29.11.2026).
-- Одна транзакция: либо у всех, либо ни у кого. Проверка накладок (655) отложена до конца
-- транзакции, поэтому общий перенос не ловит ложных накладок между своими же местами.
-- Права — как у прямой правки residents (security invoker, RLS).
-- Даты брони пересчитывает trg_booking_follows_residents.
--
-- p_items: [{ id, check_in?, arrival_time?, keep_arrival_meal?, early_checkin?,
--             check_out?, departure_time?, late_checkout?, clear_retreat? }]
-- Ключ check_in есть — меняется заезд со временем; check_out есть — выезд со временем.

create or replace function public.residents_set_dates(p_items jsonb)
returns int
language plpgsql
security invoker
set search_path = public
as $$
declare
    it jsonb;
    n int := 0;
begin
    for it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
        update residents set
            check_in          = case when it ? 'check_in' then (it->>'check_in')::date else check_in end,
            arrival_time      = case when it ? 'check_in' then nullif(it->>'arrival_time', '')::time else arrival_time end,
            keep_arrival_meal = case when it ? 'check_in' then coalesce((it->>'keep_arrival_meal')::boolean, false) else keep_arrival_meal end,
            early_checkin     = case when it ? 'check_in' then coalesce((it->>'early_checkin')::boolean, false) else early_checkin end,
            check_out         = case when it ? 'check_out' then nullif(it->>'check_out', '')::date else check_out end,
            departure_time    = case when it ? 'check_out' then nullif(it->>'departure_time', '')::time else departure_time end,
            late_checkout     = case when it ? 'check_out' then coalesce((it->>'late_checkout')::boolean, false) else late_checkout end,
            retreat_id        = case when coalesce((it->>'clear_retreat')::boolean, false) then null else retreat_id end
        where id = (it->>'id')::uuid
          and status <> 'cancelled';
        if not found then
            raise exception 'Место % не найдено или нет прав на правку', it->>'id';
        end if;
        n := n + 1;
    end loop;

    -- Выезд раньше заезда — место пропало бы из шахматки и из подсчёта кухни
    if exists (select 1 from residents r
               join jsonb_array_elements(p_items) x on r.id = (x->>'id')::uuid
               where r.check_out is not null and r.check_out < r.check_in) then
        raise exception 'Выезд не может быть раньше заезда';
    end if;
    return n;
end;
$$;

grant execute on function public.residents_set_dates(jsonb) to authenticated;
