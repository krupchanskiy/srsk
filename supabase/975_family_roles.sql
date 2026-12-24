-- 975: семья в одной брони — у каждого своя роль (ВГ 24.12.2026).
-- Департамент у места гостя = «за чей счёт прасад», а не служение: в историю служения и в карточку
-- он не идёт, и смена департамента в карточке его не трогает. Был волонтёр/команда, стал гость —
-- его дни уходят из истории служения.
create or replace function public.trg_resident_department_history()
 returns trigger language plpgsql security definer set search_path to 'public'
as $function$
declare
    v_staff_new boolean;
    v_staff_old boolean := false;
    r vaishnava_departments;
    f date;
    t date;
begin
    if current_setting('srsk.dept_from_card', true) = 'on' then return null; end if;
    if new.vaishnava_id is null or new.status = 'cancelled' then return null; end if;
    if tg_op = 'UPDATE'
       and new.department_id is not distinct from old.department_id
       and new.category_id is not distinct from old.category_id
       and new.vaishnava_id is not distinct from old.vaishnava_id
       and new.check_in is not distinct from old.check_in
       and new.check_out is not distinct from old.check_out
       and new.status is not distinct from old.status then
        return null;
    end if;
    v_staff_new := new.department_id is not null and exists (
        select 1 from resident_categories c where c.id = new.category_id
           and c.slug in ('team', 'volunteer', 'visiting_volunteer'));
    if v_staff_new then
        perform vaishnava_department_set_range(new.vaishnava_id, new.department_id, new.check_in, new.check_out);
        return null;
    end if;
    if tg_op = 'UPDATE' then
        v_staff_old := old.department_id is not null and old.vaishnava_id = new.vaishnava_id and exists (
            select 1 from resident_categories c where c.id = old.category_id
               and c.slug in ('team', 'volunteer', 'visiting_volunteer'));
    end if;
    if not v_staff_old then return null; end if;

    f := coalesce(old.check_in, '-infinity'::date);
    t := coalesce(old.check_out, 'infinity'::date);
    for r in select * from vaishnava_departments
              where vaishnava_id = old.vaishnava_id and department_id = old.department_id
                and coalesce(date_from, '-infinity'::date) <= t
                and coalesce(date_to, 'infinity'::date) >= f for update loop
        delete from vaishnava_departments where id = r.id;
        if coalesce(r.date_from, '-infinity'::date) < f then
            insert into vaishnava_departments (vaishnava_id, department_id, date_from, date_to)
            values (r.vaishnava_id, r.department_id, r.date_from, f - 1);
        end if;
        if coalesce(r.date_to, 'infinity'::date) > t then
            insert into vaishnava_departments (vaishnava_id, department_id, date_from, date_to)
            values (r.vaishnava_id, r.department_id, t + 1, r.date_to);
        end if;
    end loop;
    update vaishnavas set department_id = vaishnava_department_on(old.vaishnava_id, current_date)
     where id = old.vaishnava_id
       and department_id is distinct from vaishnava_department_on(old.vaishnava_id, current_date);
    return null;
end $function$;

drop trigger if exists trg_resident_department_history on public.residents;
create trigger trg_resident_department_history
    after insert or update of department_id, category_id, vaishnava_id, check_in, check_out, status
    on public.residents for each row execute function trg_resident_department_history();

create or replace function public.resident_department_from_card(p_vaishnava uuid, p_from date)
 returns void language plpgsql security definer set search_path to 'public'
as $function$
begin
    perform set_config('srsk.dept_from_card', 'on', true);
    update residents r
       set department_id = vaishnava_department_on(r.vaishnava_id, greatest(r.check_in, coalesce(p_from, r.check_in)))
     where r.vaishnava_id = p_vaishnava
       and r.status <> 'cancelled'
       and (p_from is null or coalesce(r.check_out, 'infinity'::date) >= p_from)
       and r.category_id in (select id from resident_categories where slug in ('team', 'volunteer', 'visiting_volunteer'))
       and r.department_id is distinct from
           vaishnava_department_on(r.vaishnava_id, greatest(r.check_in, coalesce(p_from, r.check_in)));
    perform set_config('srsk.dept_from_card', 'off', true);
end $function$;

insert into translations (key, ru, en, hi) values
  ('timeline_prasad_payer', 'За чей счёт прасад', 'Prasad paid by', 'प्रसाद का खर्च किसका'),
  ('timeline_edit_group_hint', 'В брони {n} мест: ретрит и прасад изменятся у всех мест; категория, департамент, служение, даты и человек — только у этого места.', 'The booking has {n} places: retreat and prasad change for all places; category, department, service, dates and person — only for this place.', 'बुकिंग में {n} स्थान: रिट्रीट और प्रसाद सभी स्थानों के लिए बदलेंगे; श्रेणी, विभाग, सेवा, तिथियाँ और व्यक्ति — केवल इस स्थान के लिए।'),
  ('timeline_edit_group_hint_unnamed', 'В брони {n} мест: ретрит и прасад изменятся у всех мест, категория и департамент — у всех мест без имени, даты — только у этого места.', 'The booking has {n} places: retreat and prasad change for all places, category and department — for all unnamed places, dates — only for this place.', 'बुकिंग में {n} स्थान: रिट्रीट और प्रसाद सभी स्थानों के लिए, श्रेणी और विभाग — बिना नाम वाले सभी स्थानों के लिए, तिथियाँ — केवल इस स्थान के लिए बदलेंगी।'),
  ('timeline_name_or_new', 'Имя: выберите из списка или впишите новое', 'Name: pick from the list or type a new one', 'नाम: सूची से चुनें या नया लिखें'),
  ('timeline_new_guest_phone', 'Телефон нового гостя', 'New guest phone', 'नए अतिथि का फ़ोन'),
  ('timeline_kitchen_note_short', 'Примечание поварам: приедут позже, отложить две порции', 'Note for cooks: arriving late, keep two portions', 'रसोइयों के लिए: देर से आएँगे, दो थाली रखें'),
  ('timeline_contact_and_notes', 'Контакт, название, примечания', 'Contact, name, notes', 'संपर्क, नाम, टिप्पणियाँ'),
  ('timeline_contact_and_notes_short', 'Контакт и примечания', 'Contact and notes', 'संपर्क और टिप्पणियाँ'),
  ('timeline_not_filled', 'не заполнено', 'not filled in', 'भरा नहीं गया'),
  ('timeline_remove_person', 'Убрать', 'Remove', 'हटाएँ'),
  ('timeline_own_dates', 'Свои даты и время', 'Own dates and time', 'अपनी तिथियाँ और समय'),
  ('timeline_no_name_yet', 'Имя не указано', 'No name yet', 'नाम नहीं दिया गया'),
  ('timeline_dept_missing', 'департамент не указан', 'no department', 'विभाग नहीं चुना गया'),
  ('timeline_meals_none', 'Кухня этого человека не считает', 'The kitchen does not count this person', 'रसोई इस व्यक्ति को नहीं गिनती'),
  ('timeline_meal_off', 'нет', 'none', 'नहीं'),
  ('timeline_meal_from', 'с', 'from', 'से'),
  ('timeline_nights', 'ночей', 'nights', 'रातें'),
  ('timeline_arrival_time_missing', 'Время заезда не указано', 'Arrival time not set', 'आगमन समय नहीं दिया गया')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi;
