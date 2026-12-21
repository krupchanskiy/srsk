-- 945: «Гости без события» в свете и обслуживании — только те, кто платил за себя (ВГ 21.12).
-- Есть оплата (поступление на человека в «Гостях без события») — его номер платят гости;
-- нет оплаты (почётные, приглашённые, блогеры, брони без имён) — номер считается пустым, платит ШРСК.
-- Оплата учитывается по человеку: в базе она не привязана к конкретному проживанию.
CREATE OR REPLACE FUNCTION public.fin_upkeep_rooms(p_from date, p_to date, p_kind text)
 RETURNS TABLE(d date, room_id uuid, retreat_id uuid, share numeric)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  WITH paid AS (
    SELECT p.participant_id FROM fin_postings p
    JOIN fin_accounting_objects o ON o.id = p.object_id
    WHERE o.retreat_id = fin_private_no_event_retreat() AND p.participant_id IS NOT NULL
      AND coalesce(p.participant_balance_kind, 'none') <> 'none'
    GROUP BY p.participant_id HAVING sum(p.amount) > 0
  ), g AS (
    SELECT dd::date AS d, r.room_id,
           CASE WHEN rt.id IS NULL OR rt.is_system THEN fin_private_no_event_retreat() ELSE rt.id END AS rid
    FROM generate_series(p_from, p_to, interval '1 day') dd
    JOIN residents r ON r.check_in <= dd::date AND r.check_out > dd::date
    JOIN rooms ro ON ro.id = r.room_id
    JOIN buildings b ON b.id = ro.building_id AND NOT coalesce(b.is_temporary, false)
    JOIN resident_categories c ON c.id = r.category_id
    LEFT JOIN retreats rt ON rt.id = r.retreat_id
    WHERE coalesce(r.status, '') <> 'cancelled' AND coalesce(r.has_housing, true)
      AND (c.slug IN ('guest', 'vip', 'group', 'retreat')
           OR (c.slug = 'retreat_volunteer' AND rt.id IS NOT NULL AND NOT coalesce(rt.is_system, false)))
      AND (rt.id IS NOT NULL AND NOT coalesce(rt.is_system, false) OR r.vaishnava_id IN (SELECT participant_id FROM paid))
      AND CASE p_kind WHEN 'electricity' THEN coalesce(rt.count_electricity, true)
                      ELSE coalesce(rt.count_service, true) END
  )
  SELECT g.d, g.room_id, g.rid, count(*)::numeric / sum(count(*)) OVER (PARTITION BY g.d, g.room_id)
  FROM g GROUP BY g.d, g.room_id, g.rid
$function$;

CREATE OR REPLACE FUNCTION public.fin_upkeep_room_days(p_month date, p_kind text)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_m date := date_trunc('month', p_month)::date;
  v_end date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_from date := v_m;
BEGIN
  IF NOT public.is_superuser(auth.uid()) THEN
    RAISE EXCEPTION 'forbidden' USING DETAIL = 'Поддержание ШРСК видят только суперпользователи';
  END IF;
  IF p_kind NOT IN ('electricity', 'service') THEN
    RAISE EXCEPTION 'bad kind %', p_kind;
  END IF;
  IF p_kind = 'service' THEN
    v_from := greatest(v_m, fin_private_upkeep_cfg('service_since')::date);
    IF v_from > v_end THEN RETURN '[]'::jsonb; END IF;
  END IF;
  RETURN coalesce((
    WITH ppl AS (
      SELECT dd::date AS d, r.room_id,
             CASE WHEN rt.id IS NULL OR rt.is_system THEN fin_private_no_event_retreat() ELSE rt.id END AS rid,
             coalesce(nullif(v.spiritual_name, ''), trim(coalesce(v.first_name, '') || ' ' || coalesce(v.last_name, ''))) AS name
      FROM generate_series(v_from, v_end, interval '1 day') dd
      JOIN residents r ON r.check_in <= dd::date AND r.check_out > dd::date
      JOIN resident_categories c ON c.id = r.category_id
      LEFT JOIN retreats rt ON rt.id = r.retreat_id
      LEFT JOIN vaishnavas v ON v.id = r.vaishnava_id
      WHERE coalesce(r.status, '') <> 'cancelled' AND coalesce(r.has_housing, true)
        AND (c.slug IN ('guest', 'vip', 'group', 'retreat')
             OR (c.slug = 'retreat_volunteer' AND rt.id IS NOT NULL AND NOT coalesce(rt.is_system, false)))
        AND (rt.id IS NOT NULL AND NOT coalesce(rt.is_system, false) OR r.vaishnava_id IN (
              SELECT p.participant_id FROM fin_postings p
              JOIN fin_accounting_objects o ON o.id = p.object_id
              WHERE o.retreat_id = fin_private_no_event_retreat() AND p.participant_id IS NOT NULL
                AND coalesce(p.participant_balance_kind, 'none') <> 'none'
              GROUP BY p.participant_id HAVING sum(p.amount) > 0))
    )
    SELECT jsonb_agg(jsonb_build_object('d', rm.d, 'retreat_id', rm.retreat_id, 'share', round(rm.share, 4),
             'room', coalesce(b.name_ru || ', ', '') || '№ ' || ro.number,
             'who', (SELECT jsonb_agg(DISTINCT p.name) FROM ppl p
                     WHERE p.d = rm.d AND p.room_id = rm.room_id AND p.rid = rm.retreat_id AND p.name <> '')
           ) ORDER BY b.name_ru, ro.number, rm.d)
    FROM fin_upkeep_rooms(v_from, v_end, p_kind) rm
    JOIN rooms ro ON ro.id = rm.room_id
    LEFT JOIN buildings b ON b.id = ro.building_id), '[]'::jsonb);
END $function$;
