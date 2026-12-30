-- 1015: Смена белья — группы с волнами и самостоятельные гости (ВГ 30.12, макет утверждён)
-- Чьи дни действуют в номере в этот день, по порядку:
--   1) в номере живёт группа (мероприятие или бронь), которой назначили график, — волны этой группы;
--   2) номер стоит в общем графике для постоянных жильцов (room_linen_schedule);
--   3) живёт гость сам по себе — считаем от заезда или от последней смены белья.
-- Не меняем: прожили меньше 3 ночей, до выезда 2 ночи или меньше, меняли меньше 3 дней назад.
-- Команде и волонтёрам вне общего графика само ничего не назначается: об этом предупреждает «Уборка».

CREATE TABLE IF NOT EXISTS linen_groups (
    group_id    UUID PRIMARY KEY,
    every_days  INTEGER CHECK (every_days BETWEEN 3 AND 30),
    waves       JSONB NOT NULL DEFAULT '[]',
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by  UUID
);
COMMENT ON TABLE linen_groups IS 'Смена белья у группы: group_id — retreats.id, а без мероприятия bookings.id. every_days пусто — этой группе не меняем. waves: [{date, rooms:[id]}], номер вне волн идёт с первой. Пишется только через set_linen_group()';
ALTER TABLE linen_groups ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Staff read linen_groups" ON linen_groups;
CREATE POLICY "Staff read linen_groups" ON linen_groups FOR SELECT USING (is_staff((SELECT auth.uid())));

-- Через сколько ночей менять, если жить n ночей (шкала ВГ 30.12): до 7 — не меняем, 8–10 — через 5,
-- 11–12 — через 6, дольше — через 7.
-- NULL — менять не нужно. То же правило в js/pages/cleaning-linen.js (offerStep)
CREATE OR REPLACE FUNCTION linen_step(n INTEGER) RETURNS integer LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE WHEN n <= 7 THEN NULL WHEN n <= 10 THEN 5 WHEN n <= 12 THEN 6 ELSE 7 END
$$;

-- Дни смены белья от сегодня на 120 дней вперёд (ретриты планируют заранее)
CREATE OR REPLACE FUNCTION linen_due(p_rooms UUID[] DEFAULT NULL) RETURNS TABLE (room_id UUID, d DATE)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
WITH RECURSIVE t AS (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS today),
-- продлили в том же номере — это то же проживание, начало берём у первой части
chain AS (
    SELECT r.id, r.id AS part, r.check_in FROM residents r
    WHERE r.status IN ('booked', 'confirmed') AND r.room_id IS NOT NULL
      AND (p_rooms IS NULL OR r.room_id = ANY (p_rooms))
      AND (r.check_out IS NULL OR r.check_out > (SELECT today FROM t))
      -- внешние гостиницы убирают сами (ВГ 24.12)
      AND r.room_id IN (SELECT m.id FROM rooms m JOIN buildings b ON b.id = m.building_id WHERE NOT coalesce(b.is_temporary, false))
    UNION
    SELECT c.id, p.id, p.check_in FROM chain c
    JOIN residents x ON x.id = c.part
    JOIN residents p ON p.id = x.continues_from AND p.room_id = x.room_id AND p.check_out = x.check_in AND p.status <> 'cancelled'
),
people AS (
    SELECT r.id, r.room_id, (SELECT min(c.check_in) FROM chain c WHERE c.id = r.id) AS since, r.check_in,
           coalesce(r.check_out, DATE '2999-01-01') AS till,
           g.group_id, g.every_days, g.waves,
           coalesce(k.slug IN ('team', 'volunteer', 'shrsk_volunteer'), false) AS staff
    FROM residents r
    LEFT JOIN linen_groups g ON g.group_id = coalesce(r.retreat_id, r.booking_id)
    LEFT JOIN resident_categories k ON k.id = r.category_id
    WHERE r.id IN (SELECT chain.id FROM chain)
),
-- 1. Группы
grp AS (
    SELECT p.room_id, min(p.since) AS since, max(p.till) AS till, p.every_days AS step,
           coalesce((SELECT (w->>'date')::date FROM jsonb_array_elements(p.waves) w WHERE w->'rooms' ? p.room_id::text LIMIT 1),
                    (p.waves->0->>'date')::date) AS first
    FROM people p WHERE p.group_id IS NOT NULL AND p.every_days IS NOT NULL
    GROUP BY p.room_id, p.group_id, p.every_days, p.waves
),
grp_days AS (
    SELECT g.room_id, x::date AS d FROM grp g
    CROSS JOIN LATERAL generate_series(g.first::timestamp, least(g.till, (SELECT today + 120 FROM t))::timestamp, make_interval(days => g.step)) x
    UNION
    -- заехали намного раньше группы: до её первой смены больше 10 ночей — своя смена посередине
    SELECT g.room_id, x::date FROM grp g
    CROSS JOIN LATERAL generate_series((g.since + coalesce(linen_step(g.first - g.since), 7))::timestamp, (g.first - 3)::timestamp,
                                       make_interval(days => coalesce(linen_step(g.first - g.since), 7))) x
    WHERE g.first - g.since > 10
),
-- 2. Общий график
plan_days AS (
    SELECT s.room_id, x::date AS d FROM room_linen_schedule s
    CROSS JOIN LATERAL generate_series(s.start_date::timestamp, (SELECT today + 120 FROM t)::timestamp, make_interval(days => s.every_days)) x
    WHERE p_rooms IS NULL OR s.room_id = ANY (p_rooms)
),
-- 3. Гости сами по себе: пока люди сменяют друг друга внахлёст, это одно проживание номера
marked AS (
    SELECT p.*, coalesce(max(p.till) OVER (PARTITION BY p.room_id ORDER BY p.since, p.till, p.id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), DATE '1900-01-01') <= p.since AS fresh
    FROM people p WHERE p.group_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM room_linen_schedule s WHERE s.room_id = p.room_id)
),
stay AS (
    SELECT m.room_id, min(m.since) AS since, max(m.till) AS till
    FROM (SELECT m0.*, count(*) FILTER (WHERE m0.fresh) OVER (PARTITION BY m0.room_id ORDER BY m0.since, m0.till, m0.id) AS n FROM marked m0) m
    GROUP BY m.room_id, m.n
),
changed AS (
    SELECT c.room_id, (c.completed_at AT TIME ZONE 'Asia/Kolkata')::date AS d FROM room_cleanings c
    WHERE c.type = 'linen' AND c.completed AND NOT c.skipped AND c.completed_at IS NOT NULL
),
stay2 AS (
    SELECT s.room_id, s.till, greatest(s.since, (SELECT max(c.d) FROM changed c WHERE c.room_id = s.room_id AND c.d >= s.since AND c.d < s.till)) AS since
    FROM stay s
),
own_days AS (
    SELECT s.room_id, x::date AS d FROM stay2 s
    CROSS JOIN LATERAL generate_series((s.since + linen_step(s.till - s.since))::timestamp, least(s.till, (SELECT today + 120 FROM t))::timestamp,
                                       make_interval(days => linen_step(s.till - s.since))) x
    WHERE linen_step(s.till - s.since) IS NOT NULL
),
days AS (
    SELECT g.room_id, g.d, 1 AS src FROM grp_days g
    UNION SELECT p.room_id, p.d, 2 FROM plan_days p
    UNION SELECT o.room_id, o.d, 3 FROM own_days o
)
SELECT DISTINCT x.room_id, x.d
FROM days x CROSS JOIN t
WHERE x.d BETWEEN t.today AND t.today + 120
  -- живёт группа со своим графиком — только её дни
  AND (x.src = 1) = EXISTS (SELECT 1 FROM people p WHERE p.room_id = x.room_id AND p.group_id IS NOT NULL AND p.check_in < x.d AND p.till > x.d)
  -- само назначается гостям, а не команде и волонтёрам
  AND (x.src <> 3 OR EXISTS (SELECT 1 FROM people p WHERE p.room_id = x.room_id AND NOT p.staff AND p.check_in < x.d AND p.till > x.d))
  AND EXISTS (SELECT 1 FROM people p WHERE p.room_id = x.room_id AND p.check_in <= x.d
                AND x.d - p.since >= 3 AND p.till - x.d > 2 AND (x.src <> 1 OR p.group_id IS NOT NULL))
  AND NOT EXISTS (SELECT 1 FROM changed c WHERE c.room_id = x.room_id AND c.d <= x.d AND x.d - c.d < 3)
  -- рядом уже стоит смена, назначенная вручную
  AND NOT EXISTS (SELECT 1 FROM room_cleanings c WHERE c.room_id = x.room_id AND c.type = 'linen' AND NOT c.completed
                    AND c.auto_date IS NULL AND c.start_date >= t.today AND abs(c.start_date - x.d) < 3)
$$;

-- Привести будущие дела в соответствие с расчётом (раз в час и после каждой правки)
CREATE OR REPLACE FUNCTION linen_schedule_sync(p_rooms UUID[] DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE today date := (now() AT TIME ZONE 'Asia/Kolkata')::date; due jsonb;
BEGIN
    SELECT coalesce(jsonb_agg(jsonb_build_object('r', l.room_id, 'd', l.d)), '[]') INTO due FROM linen_due(p_rooms) l;

    DELETE FROM room_cleanings c
    WHERE c.auto_date >= today AND NOT c.completed
      AND (p_rooms IS NULL OR c.room_id = ANY (p_rooms))
      AND NOT EXISTS (SELECT 1 FROM jsonb_to_recordset(due) AS x(r uuid, d date) WHERE x.r = c.room_id AND x.d = c.auto_date);

    INSERT INTO room_cleanings (room_id, start_date, end_date, type, auto_date)
    SELECT x.r, x.d, x.d, 'linen', x.d FROM jsonb_to_recordset(due) AS x(r uuid, d date)
    ON CONFLICT (room_id, auto_date) WHERE auto_date IS NOT NULL DO NOTHING;
END $$;

-- Назначить смену белья группе. p_every пусто — этой группе не меняем
CREATE OR REPLACE FUNCTION set_linen_group(p_group UUID, p_every INTEGER, p_waves JSONB) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF auth.uid() IS NULL OR NOT has_permission(auth.uid(), 'manage_cleaning') THEN
        RAISE EXCEPTION 'Нет права на управление уборкой' USING ERRCODE = '42501';
    END IF;
    IF p_every IS NOT NULL AND (jsonb_typeof(p_waves) IS DISTINCT FROM 'array' OR jsonb_array_length(p_waves) = 0
        OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_waves) w WHERE w->>'date' IS NULL OR jsonb_typeof(w->'rooms') IS DISTINCT FROM 'array')) THEN
        RAISE EXCEPTION 'У каждой волны нужен день первой смены';
    END IF;
    INSERT INTO linen_groups (group_id, every_days, waves, updated_by)
    VALUES (p_group, p_every, CASE WHEN p_every IS NULL THEN '[]'::jsonb ELSE p_waves END, auth.uid())
    ON CONFLICT (group_id) DO UPDATE SET every_days = EXCLUDED.every_days, waves = EXCLUDED.waves,
        updated_at = now(), updated_by = EXCLUDED.updated_by;
    PERFORM linen_schedule_sync((SELECT array_agg(DISTINCT r.room_id) FROM residents r
        WHERE coalesce(r.retreat_id, r.booking_id) = p_group AND r.room_id IS NOT NULL));
END $$;

-- Отметили смену (или отменили отметку) — следующие дни пересчитываются сразу
CREATE OR REPLACE FUNCTION room_cleanings_linen_resync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    PERFORM linen_schedule_sync(ARRAY[NEW.room_id]);
    RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_room_cleanings_linen_resync ON room_cleanings;
CREATE TRIGGER trg_room_cleanings_linen_resync AFTER UPDATE OF completed ON room_cleanings
    FOR EACH ROW WHEN (NEW.type = 'linen' AND NEW.completed IS DISTINCT FROM OLD.completed)
    EXECUTE FUNCTION room_cleanings_linen_resync();

REVOKE ALL ON FUNCTION linen_due(UUID[]), linen_schedule_sync(UUID[]), room_cleanings_linen_resync() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION set_linen_group(UUID, INTEGER, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION set_linen_group(UUID, INTEGER, JSONB) TO authenticated;

SELECT linen_schedule_sync();
