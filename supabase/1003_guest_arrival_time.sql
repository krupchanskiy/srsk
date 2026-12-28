-- Время заезда из окна «Начислить гостю без события» (ВГ 28.12): рядом с временем выезда (731).
-- keep_arrival_meal — «оставить приём»: приехал позже завтрака/обеда, но приём ему считаем.
-- Ночное время (до 6:00) меняет дату заезда (730) — его ставят только в шахматке.
create or replace function public.fin_set_arrival_time(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
    v_actor uuid; v_detail text; v_rid uuid; v_new time; v_old time;
begin
    v_actor := fin_actor();
    if not fin_is_admin(v_actor) then
        raise exception 'forbidden' using detail = 'Меняет администратор финансов';
    end if;
    perform fin_private_assert_keys(payload, array['resident_id', 'arrival_time', 'keep_arrival_meal']);
    v_rid := fin_private_get_uuid(payload, 'resident_id', true);
    v_new := nullif(payload->>'arrival_time', '')::time;
    select arrival_time into v_old from residents where id = v_rid for update;
    if not found then raise exception 'invalid_payload' using detail = 'Место в шахматке не найдено'; end if;
    if v_new is distinct from v_old and (coalesce(v_new < time '06:00', false) or coalesce(v_old < time '06:00', false)) then
        raise exception 'invalid_payload' using detail = 'Ночной приезд меняет дату заезда — поставьте время в шахматке';
    end if;
    update residents set arrival_time = v_new,
           keep_arrival_meal = coalesce((payload->>'keep_arrival_meal')::boolean, false)
     where id = v_rid;
    return jsonb_build_object('ok', true, 'result', jsonb_build_object('arrival_time', payload->>'arrival_time'), 'warnings', '[]'::jsonb);
exception when others then
    get stacked diagnostics v_detail = pg_exception_detail;
    if sqlerrm ~ '^[a-z_]{3,60}$' then
        return jsonb_build_object('ok', false, 'error', jsonb_build_object('code', sqlerrm, 'message', coalesce(nullif(v_detail, ''), sqlerrm)));
    end if;
    return jsonb_build_object('ok', false, 'error', jsonb_build_object('code', 'internal_error', 'message', sqlerrm));
end;
$function$;
revoke all on function public.fin_set_arrival_time(jsonb) from public, anon;
grant execute on function public.fin_set_arrival_time(jsonb) to authenticated;
