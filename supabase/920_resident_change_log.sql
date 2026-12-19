-- 920: кто и когда внёс/правил бронь в шахматке (ВГ 19.12)
-- Журнал пишет сама база: при любом сохранении места (residents) или брони (bookings),
-- откуда бы оно ни пришло. Автор — auth.uid(); пусто = сделано автоматически.
-- changes: [{f: поле, o: было, n: стало}] — уже человеческим текстом (номер, категория, ретрит, имя).

CREATE TABLE IF NOT EXISTS resident_change_log (
    id          bigserial PRIMARY KEY,
    resident_id uuid,               -- без FK: запись остаётся и после удаления места
    booking_id  uuid,
    action      text NOT NULL CHECK (action IN ('created', 'updated')),
    changes     jsonb NOT NULL DEFAULT '[]'::jsonb,
    user_id     uuid DEFAULT auth.uid(),
    at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS resident_change_log_resident_idx ON resident_change_log (resident_id, at);
CREATE INDEX IF NOT EXISTS resident_change_log_booking_idx ON resident_change_log (booking_id, at) WHERE resident_id IS NULL;

ALTER TABLE resident_change_log ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS resident_change_log_read ON resident_change_log;
CREATE POLICY resident_change_log_read ON resident_change_log FOR SELECT TO authenticated USING (true);
-- Писать может только триггер (SECURITY DEFINER), руками — нет

-- Человеческие названия для «было → стало»
CREATE OR REPLACE FUNCTION _rcl_room(p uuid) RETURNS text LANGUAGE sql STABLE SET search_path = public AS $$
    SELECT coalesce(b.name_ru || ', ', '') || '№ ' || r.number FROM rooms r LEFT JOIN buildings b ON b.id = r.building_id WHERE r.id = p
$$;
CREATE OR REPLACE FUNCTION _rcl_person(p uuid) RETURNS text LANGUAGE sql STABLE SET search_path = public AS $$
    SELECT coalesce(nullif(spiritual_name, ''), trim(coalesce(first_name, '') || ' ' || coalesce(last_name, ''))) FROM vaishnavas WHERE id = p
$$;

CREATE OR REPLACE FUNCTION log_resident_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ch jsonb := '[]'::jsonb;
BEGIN
    IF tg_op = 'INSERT' THEN
        INSERT INTO resident_change_log (resident_id, booking_id, action) VALUES (NEW.id, NEW.booking_id, 'created');
        RETURN NEW;
    END IF;

    IF NEW.room_id IS DISTINCT FROM OLD.room_id THEN
        ch := ch || jsonb_build_object('f', 'room', 'o', _rcl_room(OLD.room_id), 'n', _rcl_room(NEW.room_id)); END IF;
    IF NEW.check_in IS DISTINCT FROM OLD.check_in THEN
        ch := ch || jsonb_build_object('f', 'check_in', 'o', OLD.check_in, 'n', NEW.check_in); END IF;
    IF NEW.check_out IS DISTINCT FROM OLD.check_out THEN
        ch := ch || jsonb_build_object('f', 'check_out', 'o', OLD.check_out, 'n', NEW.check_out); END IF;
    IF NEW.arrival_time IS DISTINCT FROM OLD.arrival_time THEN
        ch := ch || jsonb_build_object('f', 'arrival_time', 'o', left(OLD.arrival_time::text, 5), 'n', left(NEW.arrival_time::text, 5)); END IF;
    IF NEW.departure_time IS DISTINCT FROM OLD.departure_time THEN
        ch := ch || jsonb_build_object('f', 'departure_time', 'o', left(OLD.departure_time::text, 5), 'n', left(NEW.departure_time::text, 5)); END IF;
    IF (NEW.arrived_at IS NULL) IS DISTINCT FROM (OLD.arrived_at IS NULL) THEN
        ch := ch || jsonb_build_object('f', CASE WHEN NEW.arrived_at IS NULL THEN 'checkin_undone' ELSE 'checked_in' END); END IF;
    IF NEW.status IS DISTINCT FROM OLD.status THEN
        ch := ch || jsonb_build_object('f', 'status', 'o', OLD.status, 'n', NEW.status); END IF;
    IF NEW.category_id IS DISTINCT FROM OLD.category_id THEN
        ch := ch || jsonb_build_object('f', 'category',
            'o', (SELECT name_ru FROM resident_categories WHERE id = OLD.category_id),
            'n', (SELECT name_ru FROM resident_categories WHERE id = NEW.category_id)); END IF;
    IF NEW.retreat_id IS DISTINCT FROM OLD.retreat_id THEN
        ch := ch || jsonb_build_object('f', 'retreat',
            'o', (SELECT name_ru FROM retreats WHERE id = OLD.retreat_id),
            'n', (SELECT name_ru FROM retreats WHERE id = NEW.retreat_id)); END IF;
    IF NEW.vaishnava_id IS DISTINCT FROM OLD.vaishnava_id OR NEW.guest_name IS DISTINCT FROM OLD.guest_name THEN
        ch := ch || jsonb_build_object('f', 'person',
            'o', coalesce(_rcl_person(OLD.vaishnava_id), OLD.guest_name),
            'n', coalesce(_rcl_person(NEW.vaishnava_id), NEW.guest_name)); END IF;
    IF NEW.booking_id IS DISTINCT FROM OLD.booking_id THEN
        ch := ch || jsonb_build_object('f', 'booking',
            'o', (SELECT name FROM bookings WHERE id = OLD.booking_id),
            'n', (SELECT name FROM bookings WHERE id = NEW.booking_id)); END IF;
    IF NEW.whole_room IS DISTINCT FROM OLD.whole_room THEN
        ch := ch || jsonb_build_object('f', 'whole_room', 'o', OLD.whole_room, 'n', NEW.whole_room); END IF;
    IF NEW.extra_bed IS DISTINCT FROM OLD.extra_bed THEN
        ch := ch || jsonb_build_object('f', 'extra_bed', 'o', OLD.extra_bed, 'n', NEW.extra_bed); END IF;
    IF NEW.has_meals IS DISTINCT FROM OLD.has_meals THEN
        ch := ch || jsonb_build_object('f', 'has_meals', 'o', OLD.has_meals, 'n', NEW.has_meals); END IF;
    IF NEW.notes IS DISTINCT FROM OLD.notes THEN
        ch := ch || jsonb_build_object('f', 'notes', 'o', OLD.notes, 'n', NEW.notes); END IF;

    IF jsonb_array_length(ch) > 0 THEN
        INSERT INTO resident_change_log (resident_id, booking_id, action, changes) VALUES (NEW.id, NEW.booking_id, 'updated', ch);
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_resident_change_log ON residents;
CREATE TRIGGER trg_resident_change_log AFTER INSERT OR UPDATE ON residents
    FOR EACH ROW EXECUTE FUNCTION log_resident_change();

-- Правки самой брони (название, контакт, примечание) — видны у всех её мест
CREATE OR REPLACE FUNCTION log_booking_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ch jsonb := '[]'::jsonb;
BEGIN
    IF NEW.name IS DISTINCT FROM OLD.name THEN
        ch := ch || jsonb_build_object('f', 'booking_name', 'o', OLD.name, 'n', NEW.name); END IF;
    IF NEW.contact_name IS DISTINCT FROM OLD.contact_name THEN
        ch := ch || jsonb_build_object('f', 'contact_name', 'o', OLD.contact_name, 'n', NEW.contact_name); END IF;
    IF NEW.contact_phone IS DISTINCT FROM OLD.contact_phone THEN
        ch := ch || jsonb_build_object('f', 'contact_phone', 'o', OLD.contact_phone, 'n', NEW.contact_phone); END IF;
    IF NEW.notes IS DISTINCT FROM OLD.notes THEN
        ch := ch || jsonb_build_object('f', 'booking_notes', 'o', OLD.notes, 'n', NEW.notes); END IF;
    IF jsonb_array_length(ch) > 0 THEN
        INSERT INTO resident_change_log (booking_id, action, changes) VALUES (NEW.id, 'updated', ch);
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_booking_change_log ON bookings;
CREATE TRIGGER trg_booking_change_log AFTER UPDATE ON bookings
    FOR EACH ROW EXECUTE FUNCTION log_booking_change();

-- Переводы
INSERT INTO translations (key, ru, en, hi, context) VALUES
  ('timeline_hist_created', 'Создал', 'Created by', 'बनाया', 'Шахматка'),
  ('timeline_hist_created_at', 'Создано', 'Created', 'बनाया गया', 'Шахматка'),
  ('timeline_hist_changed', 'Изменил', 'Changed by', 'बदला', 'Шахматка'),
  ('timeline_hist_title', 'История изменений', 'Change history', 'परिवर्तन इतिहास', 'Шахматка'),
  ('timeline_hist_auto', 'автоматически', 'automatically', 'स्वचालित', 'Шахматка'),
  ('timeline_hist_no_author', 'автор не записывался', 'author not recorded', 'लेखक दर्ज नहीं', 'Шахматка'),
  ('timeline_hist_f_room', 'номер', 'room', 'कमरा', 'Шахматка'),
  ('timeline_hist_f_check_in', 'заезд', 'check-in', 'आगमन', 'Шахматка'),
  ('timeline_hist_f_check_out', 'выезд', 'check-out', 'प्रस्थान', 'Шахматка'),
  ('timeline_hist_f_arrival_time', 'время заезда', 'arrival time', 'आगमन समय', 'Шахматка'),
  ('timeline_hist_f_departure_time', 'время выезда', 'departure time', 'प्रस्थान समय', 'Шахматка'),
  ('timeline_hist_f_checked_in', 'заселён', 'checked in', 'चेक-इन हुआ', 'Шахматка'),
  ('timeline_hist_f_checkin_undone', 'заселение отменено', 'check-in undone', 'चेक-इन रद्द', 'Шахматка'),
  ('timeline_hist_f_status', 'статус', 'status', 'स्थिति', 'Шахматка'),
  ('timeline_hist_f_category', 'категория', 'category', 'श्रेणी', 'Шахматка'),
  ('timeline_hist_f_retreat', 'ретрит', 'retreat', 'रिट्रीट', 'Шахматка'),
  ('timeline_hist_f_person', 'гость', 'guest', 'अतिथि', 'Шахматка'),
  ('timeline_hist_f_booking', 'бронь', 'booking', 'बुकिंग', 'Шахматка'),
  ('timeline_hist_f_whole_room', 'номер целиком', 'whole room', 'पूरा कमरा', 'Шахматка'),
  ('timeline_hist_f_extra_bed', 'доп. кровать', 'extra bed', 'अतिरिक्त बिस्तर', 'Шахматка'),
  ('timeline_hist_f_has_meals', 'питание', 'meals', 'भोजन', 'Шахматка'),
  ('timeline_hist_f_notes', 'примечание', 'note', 'टिप्पणी', 'Шахматка'),
  ('timeline_hist_f_booking_name', 'название брони', 'booking name', 'बुकिंग नाम', 'Шахматка'),
  ('timeline_hist_f_contact_name', 'контакт', 'contact', 'संपर्क', 'Шахматка'),
  ('timeline_hist_f_contact_phone', 'телефон контакта', 'contact phone', 'संपर्क फ़ोन', 'Шахматка'),
  ('timeline_hist_f_booking_notes', 'примечание брони', 'booking note', 'बुकिंग टिप्पणी', 'Шахматка'),
  ('timeline_hist_yes', 'да', 'yes', 'हाँ', 'Шахматка'),
  ('timeline_hist_no', 'нет', 'no', 'नहीं', 'Шахматка'),
  ('timeline_hist_empty', 'пусто', 'empty', 'खाली', 'Шахматка'),
  ('timeline_hist_st_confirmed', 'бронь', 'booked', 'बुक', 'Шахматка'),
  ('timeline_hist_st_checked_out', 'выселен', 'checked out', 'चेक-आउट', 'Шахматка'),
  ('timeline_hist_st_cancelled', 'отменено', 'cancelled', 'रद्द', 'Шахматка')
ON CONFLICT (key) DO UPDATE SET
  ru = EXCLUDED.ru, en = EXCLUDED.en, hi = EXCLUDED.hi, context = EXCLUDED.context;
