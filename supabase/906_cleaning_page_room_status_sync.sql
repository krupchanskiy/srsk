-- ============================================
-- 906: Страница «Уборка» ↔ статус номера в шахматке (ВГ 18.12)
-- • «Убрано» на странице Уборка (cleaning_done) или «Удалить» (cleaning_skipped) — место больше не «не убрано».
-- • «Место убрано» / «Готов» в шахматке — уборка после выезда отмечена выполненной и на странице Уборка.
-- • Номер в шахматке «Не убран» — на странице Уборка появляется уборка номера на сегодня;
--   отметили её «Убрано» — номер «Готов»; поставили «Готов» в шахматке — уборка выполнена.
-- ============================================

-- Места: две отметки одного факта держим вместе
CREATE OR REPLACE FUNCTION residents_cleaning_sync() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
    IF (NEW.cleaning_done AND NOT COALESCE(OLD.cleaning_done, false))
       OR (NEW.cleaning_skipped AND NOT COALESCE(OLD.cleaning_skipped, false)) THEN
        NEW.needs_cleaning := false;
    ELSIF OLD.needs_cleaning AND NOT NEW.needs_cleaning AND NEW.status = 'checked_out' THEN
        NEW.cleaning_done := true;
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS residents_cleaning_sync ON residents;
CREATE TRIGGER residents_cleaning_sync BEFORE UPDATE OF cleaning_done, cleaning_skipped, needs_cleaning ON residents
    FOR EACH ROW EXECUTE FUNCTION residents_cleaning_sync();

-- Выезд: уже убрано или уборку убрали — место не «не убрано»
CREATE OR REPLACE FUNCTION residents_mark_needs_cleaning() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
    IF NEW.status = 'checked_out' AND OLD.status = 'confirmed' AND NEW.room_id IS NOT NULL
       AND NOT COALESCE(NEW.cleaning_done, false) AND NOT COALESCE(NEW.cleaning_skipped, false)
       AND NOT EXISTS (SELECT 1 FROM residents c
                       WHERE c.continues_from = NEW.id AND c.room_id = NEW.room_id
                         AND c.status <> 'cancelled') THEN
        NEW.needs_cleaning := true;
    ELSIF NEW.status <> 'checked_out' AND OLD.status = 'checked_out' THEN
        NEW.needs_cleaning := false;
    END IF;
    RETURN NEW;
END $$;

-- Номер: «Не убран» → уборка на сегодня; «Готов» после «Не убран» → открытые уборки выполнены
CREATE OR REPLACE FUNCTION rooms_status_cleaning_sync() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
    IF NEW.status = 'dirty' AND OLD.status IS DISTINCT FROM 'dirty'
       AND NOT EXISTS (SELECT 1 FROM room_cleanings
                       WHERE room_id = NEW.id AND NOT completed AND type = 'cleaning'
                         AND start_date <= today AND end_date >= today) THEN
        INSERT INTO room_cleanings (room_id, start_date, end_date, type, notes, created_by)
        VALUES (NEW.id, today, today, 'cleaning', 'Номер «Не убран» в шахматке', auth.uid());
    ELSIF NEW.status = 'active' AND OLD.status = 'dirty' THEN
        UPDATE room_cleanings SET completed = true, completed_at = now()
        WHERE room_id = NEW.id AND NOT completed AND type = 'cleaning' AND start_date <= today;
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS rooms_status_cleaning_sync ON rooms;
CREATE TRIGGER rooms_status_cleaning_sync AFTER UPDATE OF status ON rooms
    FOR EACH ROW EXECUTE FUNCTION rooms_status_cleaning_sync();

-- Уборка номера выполнена на странице Уборка — номер и все его места убраны
CREATE OR REPLACE FUNCTION room_cleanings_done_sync() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
    IF NEW.completed AND NOT COALESCE(OLD.completed, false) AND NEW.type = 'cleaning' THEN
        UPDATE residents SET needs_cleaning = false WHERE room_id = NEW.room_id AND needs_cleaning;
        UPDATE rooms SET status = 'active' WHERE id = NEW.room_id AND status = 'dirty';
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS room_cleanings_done_sync ON room_cleanings;
CREATE TRIGGER room_cleanings_done_sync AFTER UPDATE OF completed ON room_cleanings
    FOR EACH ROW EXECUTE FUNCTION room_cleanings_done_sync();

-- Номера, уже стоящие «Не убран» до этой миграции, — тоже на страницу Уборка
INSERT INTO room_cleanings (room_id, start_date, end_date, type, notes, created_by)
SELECT r.id, (now() AT TIME ZONE 'Asia/Kolkata')::date, (now() AT TIME ZONE 'Asia/Kolkata')::date,
       'cleaning', 'Номер «Не убран» в шахматке', r.status_changed_by
FROM rooms r
WHERE r.status = 'dirty'
  AND NOT EXISTS (SELECT 1 FROM room_cleanings c WHERE c.room_id = r.id AND NOT c.completed AND c.type = 'cleaning');
