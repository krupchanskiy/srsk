-- 1000: примерный срок ремонта номера (ВГ 27.12.2026).
-- «Ремонт» закрывает номер для брони до rooms.repair_until; с этой даты номер снова предлагается.
-- Консервация бронь не закрывает. Без срока ремонт закрывает номер, пока статус не сменят.
alter table rooms add column if not exists repair_until date;
comment on column rooms.repair_until is 'Ремонт: дата, с которой номер снова можно бронировать (примерный срок). У других статусов пусто';

create or replace function rooms_status_stamp() returns trigger
language plpgsql set search_path = public as $$
begin
    if new.status is distinct from old.status then
        new.status_changed_at := now();
        new.status_changed_by := auth.uid();
    end if;
    -- Ремонт закончен — срок больше не нужен
    if new.status is distinct from 'maintenance' then new.repair_until := null; end if;
    return new;
end $$;

insert into translations (key, ru, en, hi, page) values
    ('room_repair_title', 'Ремонт: номер %s', 'Repair: room %s', 'मरम्मत: कमरा %s', 'rooms'),
    ('room_repair_until', 'С какого дня номер снова можно занимать (примерно)', 'From which day the room can be used again (approx.)', 'कमरा किस दिन से फिर उपलब्ध होगा (लगभग)', 'rooms'),
    ('room_repair_hint', 'До этого дня номер не предлагается в брони, с этого дня — снова предлагается.', 'Until that day the room is not offered for booking; from that day it is offered again.', 'उस दिन तक कमरा बुकिंग में नहीं दिखेगा, उस दिन से फिर दिखेगा।', 'rooms'),
    ('room_repair_need_date', 'Укажите дату позже сегодняшней', 'Choose a date after today', 'आज के बाद की तारीख चुनें', 'rooms'),
    ('room_repair_people', 'До этого дня в номере уже стоят люди, их нужно переселить:', 'People are already placed in this room before that day, they need to be moved:', 'उस दिन से पहले इस कमरे में लोग हैं, उन्हें दूसरे कमरे में भेजें:', 'rooms'),
    ('room_repair_save', 'Поставить ремонт', 'Set repair', 'मरम्मत लगाएँ', 'rooms'),
    ('room_repair_till', 'на ремонте до %d', 'under repair until %d', '%d तक मरम्मत', 'rooms'),
    ('room_repair_over', 'срок ремонта прошёл', 'repair date has passed', 'मरम्मत की तारीख निकल गई', 'rooms'),
    ('room_repair_none', 'на ремонте, срок не указан', 'under repair, no date', 'मरम्मत में, तारीख नहीं', 'rooms'),
    ('room_repair_hidden', 'Не предлагаются', 'Not offered', 'उपलब्ध नहीं', 'rooms')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi, page = excluded.page;

notify pgrst, 'reload schema';
