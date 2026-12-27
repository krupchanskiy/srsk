-- 997: бронь — «Кто договаривался от нас» и где общались (ВГ 27.12.2026).
-- contact_* = контакт гостя (он сам или кто за него договаривается), handled_by = наш человек.
-- Внешнего ключа на vaishnavas нет намеренно (797): вторая связь ломает встраивание vaishnavas(...).
-- Вместо него: удаление карточки чистит поле, слияние дублей — переносит.
alter table bookings add column if not exists handled_by uuid;
alter table bookings add column if not exists contact_via text
    check (contact_via in ('whatsapp', 'telegram', 'phone', 'email', 'in_person'));
comment on column bookings.handled_by is 'Кто договаривался от нас — vaishnavas.id (без FK, см. 797)';
comment on column bookings.contact_via is 'Где общались: whatsapp | telegram | phone | email | in_person';

create or replace function public.vaishnavas_clear_payer() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
begin
  update residents set payer_id = null where payer_id = old.id;
  update bookings  set payer_id = null where payer_id = old.id;
  update bookings  set handled_by = null where handled_by = old.id;
  return old;
end $function$;

-- Слияние дублей: одна строка к действующей функции, остальное без изменений
do $do$
declare d text; n text;
begin
  d := pg_get_functiondef('public.merge_vaishnavas(uuid,uuid)'::regprocedure);
  if d not like '%handled_by%' then
    n := replace(d, '  UPDATE vaishnavas SET is_deleted = true, user_id = NULL WHERE id = p_dup;',
      E'  UPDATE bookings SET handled_by = p_main WHERE handled_by = p_dup;   -- без FK (997)\n'
      || '  UPDATE vaishnavas SET is_deleted = true, user_id = NULL WHERE id = p_dup;');
    if n = d then raise exception 'merge_vaishnavas изменилась — строка не найдена'; end if;
    execute n;
  end if;
end $do$;

-- История брони: кто договаривался и где общались
create or replace function public.log_booking_change() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare ch jsonb := '[]'::jsonb;
begin
    if new.name is distinct from old.name then
        ch := ch || jsonb_build_object('f', 'booking_name', 'o', old.name, 'n', new.name); end if;
    if new.contact_name is distinct from old.contact_name then
        ch := ch || jsonb_build_object('f', 'contact_name', 'o', old.contact_name, 'n', new.contact_name); end if;
    if new.contact_phone is distinct from old.contact_phone then
        ch := ch || jsonb_build_object('f', 'contact_phone', 'o', old.contact_phone, 'n', new.contact_phone); end if;
    if new.handled_by is distinct from old.handled_by then
        ch := ch || jsonb_build_object('f', 'handled_by',
            'o', (select coalesce(nullif(spiritual_name, ''), concat_ws(' ', first_name, last_name)) from vaishnavas where id = old.handled_by),
            'n', (select coalesce(nullif(spiritual_name, ''), concat_ws(' ', first_name, last_name)) from vaishnavas where id = new.handled_by)); end if;
    if new.contact_via is distinct from old.contact_via then
        ch := ch || jsonb_build_object('f', 'contact_via', 'o', old.contact_via, 'n', new.contact_via); end if;
    if new.notes is distinct from old.notes then
        ch := ch || jsonb_build_object('f', 'booking_notes', 'o', old.notes, 'n', new.notes); end if;
    if jsonb_array_length(ch) > 0 then
        insert into resident_change_log (booking_id, action, changes) values (new.id, 'updated', ch);
    end if;
    return new;
end $function$;

insert into translations (key, ru, en, hi, context) values
('booking_guest_contact', 'Контакт гостя', 'Guest contact', 'अतिथि का संपर्क', 'Бронь: контакт'),
('booking_guest_contact_ph', 'Гость или кто за него договаривается', 'Guest or whoever arranges for them', 'अतिथि या उनकी ओर से बात करने वाला', 'Бронь: контакт'),
('booking_handled_title', 'Кто договаривался от нас', 'Who arranged it on our side', 'हमारी ओर से किसने बात की', 'Бронь: контакт'),
('booking_handled_who', 'Кто', 'Who', 'कौन', 'Бронь: контакт'),
('booking_handled_by', 'Договаривался', 'Arranged by', 'बात की', 'Бронь: контакт'),
('booking_via', 'Где общались', 'Where you talked', 'कहाँ बात हुई', 'Бронь: контакт'),
('booking_via_whatsapp', 'WhatsApp', 'WhatsApp', 'WhatsApp', 'Бронь: контакт'),
('booking_via_telegram', 'Телеграм', 'Telegram', 'टेलीग्राम', 'Бронь: контакт'),
('booking_via_phone', 'Звонок', 'Phone call', 'फ़ोन कॉल', 'Бронь: контакт'),
('booking_via_email', 'Почта', 'Email', 'ईमेल', 'Бронь: контакт'),
('booking_via_in_person', 'Лично', 'In person', 'व्यक्तिगत रूप से', 'Бронь: контакт'),
('booking_no_guest_contact', 'Нет контакта гостя', 'No guest contact', 'अतिथि का संपर्क नहीं है', 'Бронь: контакт'),
('timeline_hist_f_handled_by', 'кто договаривался', 'arranged by', 'किसने बात की', 'Шахматка: история'),
('timeline_hist_f_contact_via', 'где общались', 'where talked', 'कहाँ बात हुई', 'Шахматка: история')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi, context = excluded.context;

notify pgrst, 'reload schema';
