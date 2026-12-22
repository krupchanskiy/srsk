-- 946. «Поддержание ШРСК»: ремонты делятся только на занятые ночи (ВГ 22.12.2026).
-- Было: ставка = работы года ÷ (30 номеров × дни), пустые ночи — за счёт ШРСК (145 ₹).
-- Стало: ставка = работы года ÷ занятые гостями ночи; за год ретриты и гости покрывают 100 %.
-- Потолок «30 номеров в день» для обслуживания снят. Идущий месяц — ночи по сегодня (Индия), будущие брони не считаются.
-- Электричество не трогаем. Долг Стройке = все работы месяца, не меняется.

CREATE OR REPLACE FUNCTION public.fin_private_upkeep_service_rate(p_year integer)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_from date := greatest(make_date(p_year, 1, 1), fin_private_upkeep_cfg('service_since')::date);
  v_year_end date := make_date(p_year, 12, 31);
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_asof date := least(v_today, v_year_end);
  v_spent numeric;
  v_nights numeric;
BEGIN
  IF v_asof < v_from THEN
    RETURN jsonb_build_object('year', p_year, 'from', v_from, 'rate', NULL, 'final', false);
  END IF;
  SELECT coalesce(sum(labor + mat), 0) INTO v_spent FROM fin_upkeep_service_days WHERE day BETWEEN v_from AND v_asof;
  SELECT coalesce(sum(share), 0) INTO v_nights FROM fin_upkeep_rooms(v_from, v_asof, 'service');
  -- занятых ночей ещё не было — ставки нет (NULL), работы ждут первых гостей
  RETURN jsonb_build_object('year', p_year, 'from', v_from, 'asof', v_asof, 'days', v_asof - v_from + 1,
    'spent', round(v_spent, 2), 'nights', round(v_nights, 2), 'rate', round(v_spent / nullif(v_nights, 0), 6),
    'final', v_today > v_year_end);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fin_private_upkeep_service(p_month date)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_m date := date_trunc('month', p_month)::date;
  v_end date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_since date := fin_private_upkeep_cfg('service_since')::date;
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_from date;
  v_rate jsonb;
  v_r numeric;
  v_res jsonb;
BEGIN
  IF v_end < v_since THEN
    RETURN jsonb_build_object('month', v_m, 'has_data', false);
  END IF;
  v_from := greatest(v_m, v_since);
  v_rate := fin_private_upkeep_service_rate(extract(year FROM v_m)::int);
  v_r := coalesce((v_rate->>'rate')::numeric, 0);

  WITH per AS (
    SELECT rm.retreat_id, sum(rm.share) AS room_nights, sum(rm.share) * v_r AS paid
    FROM fin_upkeep_rooms(v_from, least(v_end, v_today), 'service') rm GROUP BY rm.retreat_id
  )
  SELECT jsonb_build_object(
    'month', v_m, 'has_data', true, 'from', v_from, 'complete', current_date > v_end,
    'synced_at', (SELECT max(synced_at) FROM fin_upkeep_service_days),
    'spent', (SELECT round(coalesce(sum(labor + mat), 0), 2) FROM fin_upkeep_service_days WHERE day BETWEEN v_from AND v_end),
    'labor', (SELECT round(coalesce(sum(labor), 0), 2) FROM fin_upkeep_service_days WHERE day BETWEEN v_from AND v_end),
    'mat', (SELECT round(coalesce(sum(mat), 0), 2) FROM fin_upkeep_service_days WHERE day BETWEEN v_from AND v_end),
    'rate', v_rate,
    'room_nights', (SELECT round(coalesce(sum(room_nights), 0), 2) FROM per),
    'covered', (SELECT round(coalesce(sum(paid), 0), 2) FROM per),
    'retreats', coalesce((SELECT jsonb_agg(jsonb_build_object(
                    'retreat_id', per.retreat_id, 'name', rt.name_ru, 'no_event', rt.is_system,
                    'room_nights', round(per.room_nights, 2), 'paid', round(per.paid, 2)) ORDER BY per.paid DESC)
                  FROM per JOIN retreats rt ON rt.id = per.retreat_id), '[]'::jsonb))
  INTO v_res;
  RETURN v_res;
END;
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
    v_end := least(v_end, (now() AT TIME ZONE 'Asia/Kolkata')::date);   -- те же ночи, что в расчёте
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
