-- ============================================
-- 902: Статус номера в шахматке (ВГ 18.12)
-- Один переключатель: Готов (active) · Не убран (dirty) · Ремонт (maintenance) · Консервация (mothballed).
-- Статус «на сейчас», без дат. Кто и когда поменял — ставится само.
-- Место после выезда гостя само становится «не убрано» (residents.needs_cleaning),
-- снимается вручную: «Место убрано» или «Готов» на весь номер.
-- ============================================

ALTER TABLE rooms DROP CONSTRAINT IF EXISTS rooms_status_check;
ALTER TABLE rooms ADD CONSTRAINT rooms_status_check
    CHECK (status IN ('active', 'dirty', 'maintenance', 'mothballed'));

ALTER TABLE rooms ADD COLUMN IF NOT EXISTS status_changed_at TIMESTAMPTZ;
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS status_changed_by UUID;  -- auth.users.id (без FK, как и в других местах)

COMMENT ON COLUMN rooms.status IS 'Статус номера: active (готов), dirty (не убран), maintenance (ремонт), mothballed (консервация)';
COMMENT ON COLUMN rooms.status_changed_at IS 'Когда сменили статус (ставит триггер)';
COMMENT ON COLUMN rooms.status_changed_by IS 'Кто сменил статус — auth.uid() (ставит триггер)';

CREATE OR REPLACE FUNCTION rooms_status_stamp() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
    IF NEW.status IS DISTINCT FROM OLD.status THEN
        NEW.status_changed_at := now();
        NEW.status_changed_by := auth.uid();
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS rooms_status_stamp ON rooms;
CREATE TRIGGER rooms_status_stamp BEFORE UPDATE OF status ON rooms
    FOR EACH ROW EXECUTE FUNCTION rooms_status_stamp();

-- Место не убрано после выезда
ALTER TABLE residents ADD COLUMN IF NOT EXISTS needs_cleaning BOOLEAN NOT NULL DEFAULT false;
COMMENT ON COLUMN residents.needs_cleaning IS 'Место после выезда не убрано (ставится само при выселении, снимается вручную в шахматке)';
CREATE INDEX IF NOT EXISTS residents_needs_cleaning_idx ON residents(room_id) WHERE needs_cleaning;

-- Выселили живущего (confirmed → checked_out) — место «не убрано».
-- Не ставим: «Жил — выселить» (booked → checked_out, давно уехал) и первая часть
-- «Остаётся как гость» (продолжение в том же номере — человек не уезжал).
-- Вернули выезд (checked_out → другое) — отметку снимаем.
CREATE OR REPLACE FUNCTION residents_mark_needs_cleaning() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
    IF NEW.status = 'checked_out' AND OLD.status = 'confirmed' AND NEW.room_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM residents c
                       WHERE c.continues_from = NEW.id AND c.room_id = NEW.room_id
                         AND c.status <> 'cancelled') THEN
        NEW.needs_cleaning := true;
    ELSIF NEW.status <> 'checked_out' AND OLD.status = 'checked_out' THEN
        NEW.needs_cleaning := false;
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS residents_mark_needs_cleaning ON residents;
CREATE TRIGGER residents_mark_needs_cleaning BEFORE UPDATE OF status ON residents
    FOR EACH ROW EXECUTE FUNCTION residents_mark_needs_cleaning();

-- Продолжение создали после выселения первой части — человек не уезжал, место убирать не нужно
CREATE OR REPLACE FUNCTION residents_continuation_clears_cleaning() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
    IF NEW.continues_from IS NOT NULL AND NEW.status <> 'cancelled' THEN
        UPDATE residents SET needs_cleaning = false
        WHERE id = NEW.continues_from AND room_id = NEW.room_id AND needs_cleaning;
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS residents_continuation_clears_cleaning ON residents;
CREATE TRIGGER residents_continuation_clears_cleaning AFTER INSERT ON residents
    FOR EACH ROW EXECUTE FUNCTION residents_continuation_clears_cleaning();

INSERT INTO translations (key, ru, en, hi, page) VALUES
    ('room_status_active', 'Готов', 'Ready', 'तैयार', 'rooms'),
    ('room_status_dirty', 'Не убран', 'Not cleaned', 'साफ़ नहीं', 'rooms'),
    ('room_status_maintenance', 'Ремонт', 'Repair', 'मरम्मत', 'rooms'),
    ('room_status_mothballed', 'Консервация', 'Mothballed', 'बंद (संरक्षित)', 'rooms'),
    ('floor_plan_dirty', 'Не убран', 'Not cleaned', 'साफ़ नहीं', 'floor_plan'),
    ('timeline_room_status_change', 'Изменить статус', 'Change status', 'स्थिति बदलें', 'timeline'),
    ('timeline_room_status_confirm', 'Номер %s: поставить «%t»?', 'Room %s: set “%t”?', 'कमरा %s: “%t” करें?', 'timeline'),
    ('timeline_place_dirty', 'Место не убрано после выезда', 'Place not cleaned after check-out', 'चेक-आउट के बाद जगह साफ़ नहीं', 'timeline'),
    ('timeline_place_cleaned_confirm', 'Номер %s, место %b: убрано?', 'Room %s, place %b: cleaned?', 'कमरा %s, जगह %b: साफ़ हो गई?', 'timeline'),
    ('timeline_room_status_by', 'с %d, %u', 'since %d, %u', '%d से, %u', 'timeline'),
    ('timeline_room_dirty_places', 'не убрано мест: %n', 'places not cleaned: %n', 'साफ़ नहीं जगहें: %n', 'timeline'),
    ('timeline_checkin_room_blocked', 'Номер %s сейчас: %t. Всё равно заселить?', 'Room %s is now: %t. Check in anyway?', 'कमरा %s अभी: %t. फिर भी ठहराएँ?', 'timeline'),
    ('timeline_checkin_room_dirty', 'Номер %s ещё не убран', 'Room %s is not cleaned yet', 'कमरा %s अभी साफ़ नहीं', 'timeline')
ON CONFLICT (key) DO UPDATE SET ru = EXCLUDED.ru, en = EXCLUDED.en, hi = EXCLUDED.hi, page = EXCLUDED.page;
