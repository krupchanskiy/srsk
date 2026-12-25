-- ============================================
-- 980: График смены белья (ВГ 25.12)
-- Номеру задают первый день и «каждые N дней» — задачи на смену белья ставятся сами,
-- пока в номере живут. Уехали раньше — лишние дела уходят, продлились — добавляются.
-- «Волны» — это просто номера с одинаковым первым днём и шагом.
-- ============================================

CREATE TABLE IF NOT EXISTS room_linen_schedule (
    room_id     UUID PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE,
    start_date  DATE NOT NULL,
    every_days  INTEGER NOT NULL DEFAULT 7 CHECK (every_days BETWEEN 1 AND 60),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by  UUID
);
COMMENT ON TABLE room_linen_schedule IS 'График смены белья по номерам: первый день и шаг в днях. Пишется только через set_linen_schedule()';
ALTER TABLE room_linen_schedule ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Staff read room_linen_schedule" ON room_linen_schedule;
CREATE POLICY "Staff read room_linen_schedule" ON room_linen_schedule FOR SELECT
    USING (is_staff((SELECT auth.uid())));

ALTER TABLE room_cleanings ADD COLUMN IF NOT EXISTS auto_date DATE;
ALTER TABLE room_cleanings ADD COLUMN IF NOT EXISTS skipped BOOLEAN NOT NULL DEFAULT false;
COMMENT ON COLUMN room_cleanings.auto_date IS 'День по графику белья (дело поставлено само); пусто — завели вручную';
COMMENT ON COLUMN room_cleanings.skipped IS 'Не нужно: дело графика отменили вручную (вместе с completed), чтобы график не поставил его снова';
CREATE UNIQUE INDEX IF NOT EXISTS room_cleanings_auto_uq ON room_cleanings(room_id, auto_date) WHERE auto_date IS NOT NULL;

-- Привести будущие дела графика в соответствие с тем, кто где живёт (на 45 дней вперёд)
CREATE OR REPLACE FUNCTION linen_schedule_sync(p_rooms UUID[] DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
    CREATE TEMP TABLE _linen_due ON COMMIT DROP AS
    SELECT s.room_id, g::date AS d
    FROM room_linen_schedule s
    CROSS JOIN LATERAL generate_series(s.start_date::timestamp, (today + 45)::timestamp, make_interval(days => s.every_days)) g
    WHERE (p_rooms IS NULL OR s.room_id = ANY (p_rooms))
      AND g::date >= today
      -- в день заезда бельё свежее, в день выезда номер убирают целиком
      AND EXISTS (SELECT 1 FROM residents r
                  WHERE r.room_id = s.room_id AND r.status IN ('booked', 'confirmed')
                    AND r.check_in < g::date AND (r.check_out IS NULL OR r.check_out > g::date));

    DELETE FROM room_cleanings c
    WHERE c.auto_date >= today AND NOT c.completed
      AND (p_rooms IS NULL OR c.room_id = ANY (p_rooms))
      AND NOT EXISTS (SELECT 1 FROM _linen_due x WHERE x.room_id = c.room_id AND x.d = c.auto_date);

    INSERT INTO room_cleanings (room_id, start_date, end_date, type, auto_date)
    SELECT room_id, d, d, 'linen', d FROM _linen_due
    ON CONFLICT (room_id, auto_date) WHERE auto_date IS NOT NULL DO NOTHING;

    DROP TABLE _linen_due;
END $$;
REVOKE ALL ON FUNCTION linen_schedule_sync(UUID[]) FROM PUBLIC, anon, authenticated;

-- Задать график номерам (p_every IS NULL — убрать из графика).
-- Ещё не сделанные смены, заведённые вручную, график заменяет: позже сегодняшнего дня
-- и ближе одного шага до первого дня графика (иначе бельё меняли бы два дня подряд).
CREATE OR REPLACE FUNCTION set_linen_schedule(p_rooms UUID[], p_start DATE, p_every INTEGER) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
    IF auth.uid() IS NULL OR NOT has_permission(auth.uid(), 'manage_cleaning') THEN
        RAISE EXCEPTION 'Нет права на управление уборкой' USING ERRCODE = '42501';
    END IF;
    IF p_every IS NULL THEN
        DELETE FROM room_linen_schedule WHERE room_id = ANY (p_rooms);
    ELSE
        IF p_start IS NULL OR p_start < today THEN
            RAISE EXCEPTION 'Первый день графика — сегодня или позже';
        END IF;
        INSERT INTO room_linen_schedule (room_id, start_date, every_days, updated_by)
        SELECT DISTINCT x, p_start, p_every, auth.uid() FROM unnest(p_rooms) x
        ON CONFLICT (room_id) DO UPDATE
            SET start_date = EXCLUDED.start_date, every_days = EXCLUDED.every_days,
                updated_at = now(), updated_by = EXCLUDED.updated_by;
        DELETE FROM room_cleanings
        WHERE room_id = ANY (p_rooms) AND type = 'linen' AND auto_date IS NULL
          AND NOT completed AND start_date > today AND start_date > p_start - p_every;
    END IF;
    PERFORM linen_schedule_sync(p_rooms);
    RETURN (SELECT count(*) FROM room_cleanings
            WHERE room_id = ANY (p_rooms) AND auto_date >= today AND NOT completed);
END $$;
REVOKE ALL ON FUNCTION set_linen_schedule(UUID[], DATE, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION set_linen_schedule(UUID[], DATE, INTEGER) TO authenticated;

SELECT cron.schedule('linen-schedule-sync', '25 * * * *', 'SELECT public.linen_schedule_sync()');
