-- 849: «Переехал в другой номер с даты» (ВГ 02.12.2026, пример — Сундар Говинда).
-- Раньше переезд = выселить из старого номера и заселить в новый: Form III видела выезд, и человека
-- приходилось выписывать и прописывать на портале FRRO заново. Теперь проживание делится на дату:
-- старая запись кончается датой переезда, новая (moved_from → старая) начинается с неё в новом
-- номере, со всем остальным как было (ретрит, категория, бронь, питание, время выезда, «куда едет»,
-- отметка заезда). Form III склеивает стык без перерыва в один заезд (16.11) — в выписку человек
-- попадает, только когда уезжает совсем. Уборка старого номера — автоматически по дате переезда.
-- Цена (гости без события): «как в прежнем номере» (move_keep_price — окно начисления считает
-- по прежнему номеру, договорённости переносятся) или по тарифу нового номера.
-- Внешний ключ не ставим: вторая ссылка residents→residents ломает встраивания PostgREST (797, 844).

alter table public.residents add column if not exists moved_from uuid;
alter table public.residents add column if not exists move_keep_price boolean not null default false;
comment on column public.residents.moved_from is
  'Переезд в другой номер: id прежней записи (до даты переезда). Form III — один заезд (849)';
comment on column public.residents.move_keep_price is
  'Переезд: цена проживания как в прежнем номере (окно начисления гостю считает по нему, 849)';
-- Исключения Form III (ВГ 02.12): галочки у проживания — человек не висит в списке подачи
-- прибытия и/или в очереди выписки. Ставятся вручную в исключительных случаях.
alter table public.residents add column if not exists form3_skip_arrival boolean not null default false;
alter table public.residents add column if not exists form3_skip_checkout boolean not null default false;
comment on column public.residents.form3_skip_arrival is 'Не подавать прибытие в Form III (исключение, вручную, 849)';
comment on column public.residents.form3_skip_checkout is 'Не выписывать в Form III (исключение, вручную, 849)';
create index if not exists residents_moved_from_idx on public.residents (moved_from) where moved_from is not null;

-- Бронь: переехавший — то же место брони, а не второе (иначе beds_count +1)
create or replace function public.trg_booking_follows_residents()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare
    v_ids uuid[];
    v_bk uuid;
    v_n int; v_in date; v_out date;
begin
    -- какие брони задеты: прежняя (снятие/перенос) и новая (добавление/перенос)
    if tg_op in ('UPDATE', 'DELETE') then v_ids := array_append(v_ids, old.booking_id); end if;
    if tg_op in ('INSERT', 'UPDATE') then v_ids := array_append(v_ids, new.booking_id); end if;
    foreach v_bk in array coalesce(v_ids, '{}') loop
        continue when v_bk is null;
        select count(*) filter (where r.moved_from is null or not exists (
                   select 1 from residents p where p.id = r.moved_from and p.booking_id = v_bk and p.status <> 'cancelled')),
               min(r.check_in), max(coalesce(r.check_out, r.check_in))
          into v_n, v_in, v_out
          from residents r where r.booking_id = v_bk and r.status <> 'cancelled';
        if v_n = 0 then
            -- снимаем только когда место действительно убрали — не при создании брони
            if tg_op <> 'INSERT' then
                update bookings
                   set status = 'cancelled',
                       notes = concat_ws(E'\n', nullif(notes, ''),
                           'Снята ' || to_char(now() at time zone 'Asia/Kolkata', 'DD.MM.YYYY') || ': места убраны из шахматки')
                 where id = v_bk and status in ('active', 'confirmed');
            end if;
        else
            update bookings
               set check_in = v_in, check_out = v_out, beds_count = v_n
             where id = v_bk and status in ('active', 'confirmed')
               and (check_in, check_out, beds_count) is distinct from (v_in, v_out, v_n);
        end if;
    end loop;
    return null;
end;
$$;

-- Финансовые отметки визита переходят на новую запись: «Без оплаты» и цены питания — всегда,
-- цена номера и делитель — если цена «как в прежнем номере». Только по настоящей связи переезда.
create or replace function public.resident_move_copy_fin(p_new uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
declare v_new residents%rowtype;
begin
    select * into v_new from residents where id = p_new;
    if not found or v_new.moved_from is null then return; end if;
    insert into fin_no_charge_visits (resident_id, reason, created_by)
    select p_new, reason, created_by from fin_no_charge_visits where resident_id = v_new.moved_from
    on conflict (resident_id) do nothing;
    insert into fin_stay_agreements (resident_id, field, calc_value, value, comment, created_by)
    select p_new, field, calc_value, value, comment, created_by from fin_stay_agreements
     where resident_id = v_new.moved_from
       and (field in ('breakfast_price', 'lunch_price', 'meals_month')
            or (v_new.move_keep_price and field in ('room_price', 'people')))
    on conflict (resident_id, field) do nothing;
end;
$$;
revoke all on function public.resident_move_copy_fin(uuid) from public, anon, authenticated;

-- Переезд одним действием (права — как у правки шахматки: сотрудник, is_staff)
create or replace function public.resident_move_room(p_resident uuid, p_room uuid, p_from date, p_keep_price boolean default true)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare
    v_old residents%rowtype;
    v_new uuid := gen_random_uuid();
    v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
    if not is_staff(auth.uid()) then raise exception 'Нет прав на шахматку'; end if;
    select * into v_old from residents where id = p_resident for update;
    if not found then raise exception 'Проживание не найдено'; end if;
    if v_old.status = 'cancelled' then raise exception 'Проживание отменено'; end if;
    if p_room is null or p_room = v_old.room_id then raise exception 'Выберите другой номер'; end if;
    if p_from is null or p_from <= v_old.check_in or (v_old.check_out is not null and p_from >= v_old.check_out) then
        raise exception 'Дата переезда — после заезда и раньше выезда';
    end if;

    -- Сначала укорачиваем, потом вставляем — иначе на миг два места сразу (655).
    -- День переезда: завтрак у старой записи (выезд без позднего), обед — у новой (заезд без раннего)
    update residents
       set check_out = p_from, late_checkout = false, departure_time = null,
           status = case when p_from <= v_today then 'checked_out' else status end
     where id = v_old.id;

    insert into residents
    select * from jsonb_populate_record(null::residents, to_jsonb(v_old) || jsonb_build_object(
        'id', v_new, 'room_id', p_room, 'has_housing', true, 'check_in', p_from,
        'early_checkin', false, 'arrival_time', null, 'arrival_flight', null, 'keep_arrival_meal', false,
        'kitchen_note', null, 'cleaning_done', false, 'cleaning_skipped', false,
        'continues_from', null, 'moved_from', v_old.id, 'move_keep_price', coalesce(p_keep_price, true),
        'created_at', now(), 'updated_at', now()));

    -- Снятые приёмы пищи после дня переезда — к новой записи; в сам день обед — у новой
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
revoke all on function public.resident_move_room(uuid, uuid, date, boolean) from public, anon;
grant execute on function public.resident_move_room(uuid, uuid, date, boolean) to authenticated;

insert into translations (key, ru, en, hi) values
  ('timeline_move_from', 'С даты', 'From date', 'तिथि से'),
  ('timeline_move_from_hint', 'С даты заезда — номер меняется на всё проживание (ошиблись при заселении). С более поздней даты — переезд: до неё остаётся в прежнем номере, в выписку Form III не попадает.', 'From check-in date — the room changes for the whole stay (a mistake at check-in). From a later date — a move: until then stays in the old room, not sent to Form III checkout.', 'चेक-इन तिथि से — पूरे प्रवास का कमरा बदलेगा। बाद की तिथि से — स्थानांतरण: तब तक पुराने कमरे में, Form III चेक-आउट में नहीं जाएगा।'),
  ('timeline_move_price', 'Цена проживания', 'Accommodation price', 'आवास मूल्य'),
  ('timeline_move_price_keep', 'как в прежнем номере', 'as in the previous room', 'पिछले कमरे जैसा'),
  ('timeline_move_price_new', 'по тарифу нового номера', 'new room tariff', 'नए कमरे की दर'),
  ('timeline_move_confirm', 'Переезд с {date} в №{room}: до этой даты — прежний номер, с неё — новый. Выписки в Form III не будет. Переселить?', 'Move from {date} to room {room}: until then — old room, from then — new. No Form III checkout. Move?', '{date} से कमरा {room} में स्थानांतरण। Form III चेक-आउट नहीं होगा। स्थानांतरित करें?'),
  ('timeline_moved_from', 'До {date} — {building} №{room} (переезд)', 'Until {date} — {building} room {room} (moved)', '{date} तक — {building} कमरा {room} (स्थानांतरण)'),
  ('timeline_form3_skip_arrival', 'Не подавать прибытие в Form III', 'Do not file Form III arrival', 'Form III आगमन दर्ज न करें'),
  ('timeline_form3_skip_checkout', 'Не выписывать в Form III', 'Do not mark Form III checkout', 'Form III चेक-आउट न करें'),
  ('timeline_moved_to', 'С {date} — {building} №{room} (переехал)', 'From {date} — {building} room {room} (moved)', '{date} से — {building} कमरा {room} (स्थानांतरित)')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi;
