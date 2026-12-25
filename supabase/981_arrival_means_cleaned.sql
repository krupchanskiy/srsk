-- ============================================
-- 981: Заехал новый человек — значит, номер уже убран (ВГ 25.12)
-- Уборки после прошлых выездов из этого номера закрываются сами.
-- ============================================
CREATE OR REPLACE FUNCTION residents_arrival_closes_cleaning() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    -- продолжение того же проживания в том же номере — не новый заезд
    IF NEW.status <> 'confirmed' OR NEW.arrived_at IS NULL OR NEW.room_id IS NULL
       OR EXISTS (SELECT 1 FROM residents p WHERE p.id = NEW.continues_from AND p.room_id = NEW.room_id)
    THEN RETURN NEW; END IF;
    IF TG_OP = 'UPDATE' AND OLD.status = NEW.status AND OLD.arrived_at IS NOT NULL
       AND OLD.room_id IS NOT DISTINCT FROM NEW.room_id THEN RETURN NEW; END IF;

    UPDATE residents SET cleaning_done = true
    WHERE room_id = NEW.room_id AND id <> NEW.id AND status = 'checked_out'
      AND check_out <= NEW.check_in
      AND NOT COALESCE(cleaning_done, false) AND NOT COALESCE(cleaning_skipped, false);

    UPDATE room_cleanings SET completed = true, completed_at = now()
    WHERE room_id = NEW.room_id AND type = 'cleaning' AND NOT completed AND start_date <= NEW.check_in;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS residents_arrival_closes_cleaning ON residents;
CREATE TRIGGER residents_arrival_closes_cleaning AFTER INSERT OR UPDATE OF status, arrived_at, room_id ON residents
    FOR EACH ROW EXECUTE FUNCTION residents_arrival_closes_cleaning();
