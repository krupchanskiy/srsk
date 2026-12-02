-- 850: «Переселить» отдельно от «Переноса» (ВГ 02.12.2026). «Перенос» — всё проживание целиком
-- (ошиблись при заселении). «Переселить» — с даты и до даты: прежний номер кончается датой
-- переезда (если прежний выезд уже прошёл — продлевается до неё: человек жил), новый — с неё
-- до указанной даты. Form III — один заезд (849).

drop function if exists public.resident_move_room(uuid, uuid, date, boolean);

create or replace function public.resident_move_room(p_resident uuid, p_room uuid, p_from date,
                                                     p_until date default null, p_keep_price boolean default true)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare
    v_old residents%rowtype;
    v_new uuid := gen_random_uuid();
    v_today date := (now() at time zone 'Asia/Kolkata')::date;
    v_until date;
begin
    if not is_staff(auth.uid()) then raise exception 'Нет прав на шахматку'; end if;
    select * into v_old from residents where id = p_resident for update;
    if not found then raise exception 'Проживание не найдено'; end if;
    if v_old.status = 'cancelled' then raise exception 'Проживание отменено'; end if;
    if p_room is null or p_room = v_old.room_id then raise exception 'Выберите другой номер'; end if;
    if p_from is null or p_from <= v_old.check_in then
        raise exception 'Дата переезда — после заезда';
    end if;
    v_until := coalesce(p_until, v_old.check_out);
    if v_until is not null and v_until <= p_from then
        raise exception 'Дата «до» — позже даты переезда';
    end if;

    -- Прежний номер — до даты переезда (укорачиваем или продлеваем), потом новая запись (655).
    -- День переезда: завтрак у прежней записи, обед — у новой
    update residents
       set check_out = p_from, late_checkout = false, departure_time = null,
           status = case when p_from <= v_today then 'checked_out' else status end
     where id = v_old.id;

    insert into residents
    select * from jsonb_populate_record(null::residents, to_jsonb(v_old) || jsonb_build_object(
        'id', v_new, 'room_id', p_room, 'has_housing', true, 'check_in', p_from, 'check_out', v_until,
        'status', case when v_old.status = 'checked_out' then 'confirmed' else v_old.status end,
        'early_checkin', false, 'arrival_time', null, 'arrival_flight', null, 'keep_arrival_meal', false,
        'kitchen_note', null, 'cleaning_done', false, 'cleaning_skipped', false,
        'continues_from', null, 'moved_from', v_old.id, 'move_keep_price', coalesce(p_keep_price, true),
        'created_at', now(), 'updated_at', now()));

    update resident_meal_skips set resident_id = v_new where resident_id = v_old.id and d > p_from;
    insert into resident_meal_skips (resident_id, d, breakfast, lunch, created_by)
    select v_new, d, false, true, created_by from resident_meal_skips
     where resident_id = v_old.id and d = p_from and lunch;
    update resident_meal_skips set lunch = false where resident_id = v_old.id and d = p_from and lunch;
    delete from resident_meal_skips where resident_id = v_old.id and d = p_from and not breakfast and not lunch;

    perform resident_move_copy_fin(v_new);
    return v_new;
end;
$$;
revoke all on function public.resident_move_room(uuid, uuid, date, date, boolean) from public, anon;
grant execute on function public.resident_move_room(uuid, uuid, date, date, boolean) to authenticated;

insert into translations (key, ru, en, hi) values
  ('timeline_resettle', 'Переселить', 'Relocate', 'स्थानांतरित करें'),
  ('timeline_resettle_title', 'Переселить в другой номер', 'Relocate to another room', 'दूसरे कमरे में स्थानांतरण'),
  ('timeline_move_until', 'до', 'until', 'तक'),
  ('timeline_move_whole_hint', 'Всё проживание целиком — если при заселении поставили не в тот номер. Переехал с какой-то даты — кнопка «Переселить».', 'The whole stay — if placed in the wrong room at check-in. Moved from a date — use “Relocate”.', 'पूरा प्रवास — यदि चेक-इन पर गलत कमरा। किसी तिथि से — «स्थानांतरित करें»।'),
  ('timeline_move_from_hint', 'До даты переезда — прежний номер (уборка в этот день), с неё — новый до указанной даты. В выписку Form III не попадает.', 'Until the move date — old room (cleaning that day), from it — new room until the given date. Not sent to Form III checkout.', 'स्थानांतरण तिथि तक — पुराना कमरा, उससे — नया कमरा। Form III चेक-आउट में नहीं।'),
  ('timeline_move_confirm', 'Переезд с {date} в №{room} до {until}: до этой даты — прежний номер, с неё — новый. Выписки в Form III не будет. Переселить?', 'Move from {date} to room {room} until {until}. No Form III checkout. Relocate?', '{date} से {until} तक कमरा {room}। Form III चेक-आउट नहीं। स्थानांतरित करें?')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi;
