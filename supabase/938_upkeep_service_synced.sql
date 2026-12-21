-- 938: обслуживание — признак «отчёт Дины загружен» (synced_at), иначе «нет данных», а не 0 ₹

CREATE OR REPLACE FUNCTION public.fin_private_upkeep_service(p_month date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_m date := date_trunc('month', p_month)::date;
  v_end date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_since date := fin_private_upkeep_cfg('service_since')::date;
  v_full numeric := fin_private_upkeep_cfg('full_house')::numeric;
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

  WITH rm AS (SELECT * FROM fin_upkeep_rooms(v_from, v_end, 'service')),
  nd AS (SELECT rm.d, sum(rm.share) AS n FROM rm GROUP BY rm.d),
  per AS (
    SELECT rm.retreat_id, sum(rm.share) AS room_nights,
           sum(rm.share * v_r * v_full / greatest(nd.n, v_full)) AS paid
    FROM rm JOIN nd ON nd.d = rm.d GROUP BY rm.retreat_id
  )
  SELECT jsonb_build_object(
    'month', v_m, 'has_data', true, 'from', v_from, 'complete', current_date > v_end,
    'synced_at', (SELECT max(synced_at) FROM fin_upkeep_service_days),
    'spent', (SELECT round(coalesce(sum(labor + mat), 0), 2) FROM fin_upkeep_service_days WHERE day BETWEEN v_from AND v_end),
    'labor', (SELECT round(coalesce(sum(labor), 0), 2) FROM fin_upkeep_service_days WHERE day BETWEEN v_from AND v_end),
    'mat', (SELECT round(coalesce(sum(mat), 0), 2) FROM fin_upkeep_service_days WHERE day BETWEEN v_from AND v_end),
    'rate', v_rate,
    'room_nights', (SELECT round(coalesce(sum(n), 0), 2) FROM nd),
    'covered', (SELECT round(coalesce(sum(paid), 0), 2) FROM per),
    'retreats', coalesce((SELECT jsonb_agg(jsonb_build_object(
                    'retreat_id', per.retreat_id, 'name', rt.name_ru, 'no_event', rt.is_system,
                    'room_nights', round(per.room_nights, 2), 'paid', round(per.paid, 2)) ORDER BY per.paid DESC)
                  FROM per JOIN retreats rt ON rt.id = per.retreat_id), '[]'::jsonb))
  INTO v_res;
  RETURN v_res;
END;
$$;
