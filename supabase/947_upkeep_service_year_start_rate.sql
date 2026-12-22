-- 947. Ставка обслуживания: год начинается со средней ставки прошлого года и корректируется до 31 декабря (ВГ 22.12.2026).
-- Ставка = (ремонты с начала года + план до конца года) ÷ (занятые ночи с начала года + план ночей до конца года).
-- 31 декабря план обнуляется, остаётся факт — год сходится в ноль. 2026 — только факт (с 27.11).
-- План 2027 задан ВГ: 430 ₹ и 3 022 ночи (столько ночей в 2026 по шахматке). С 2028 — факт предыдущего года.
CREATE OR REPLACE FUNCTION public.fin_private_upkeep_service_rate(p_year integer)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_since date := fin_private_upkeep_cfg('service_since')::date;
  v_from date := greatest(make_date(p_year, 1, 1), v_since);
  v_year_end date := make_date(p_year, 12, 31);
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_asof date := least(v_today, v_year_end);
  v_spent numeric := 0;
  v_nights numeric := 0;
  v_start numeric;            -- стартовая ставка года
  v_plan_nights numeric := 0; -- ожидаемые ночи за год
  v_left numeric := 0;        -- из них на оставшиеся дни
BEGIN
  IF p_year = 2027 THEN
    v_start := 430; v_plan_nights := 3022;
  ELSIF p_year > 2027 THEN
    SELECT coalesce(sum(share), 0) INTO v_plan_nights
      FROM fin_upkeep_rooms(make_date(p_year - 1, 1, 1), least(v_today, make_date(p_year - 1, 12, 31)), 'service');
    SELECT round(sum(labor + mat) / nullif(v_plan_nights, 0), 6) INTO v_start
      FROM fin_upkeep_service_days WHERE day BETWEEN make_date(p_year - 1, 1, 1) AND make_date(p_year - 1, 12, 31);
  END IF;
  IF v_asof >= v_from THEN
    SELECT coalesce(sum(labor + mat), 0) INTO v_spent FROM fin_upkeep_service_days WHERE day BETWEEN v_from AND v_asof;
    SELECT coalesce(sum(share), 0) INTO v_nights FROM fin_upkeep_rooms(v_from, v_asof, 'service');
  END IF;
  IF v_start IS NOT NULL THEN
    v_left := v_plan_nights * (v_year_end - greatest(v_asof, v_from - 1)) / (v_year_end - make_date(p_year, 1, 1) + 1);
  END IF;
  RETURN jsonb_build_object('year', p_year, 'from', v_from, 'asof', v_asof, 'days', greatest(v_asof - v_from + 1, 0),
    'spent', round(v_spent, 2), 'nights', round(v_nights, 2),
    'start_rate', v_start, 'plan_nights_left', round(v_left, 2), 'plan_spent_left', round(v_left * coalesce(v_start, 0), 2),
    'rate', round((v_spent + v_left * coalesce(v_start, 0)) / nullif(v_nights + v_left, 0), 6),
    'final', v_today > v_year_end);
END;
$function$;
