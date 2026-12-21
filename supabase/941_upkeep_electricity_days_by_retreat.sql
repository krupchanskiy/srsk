-- 941: календарь заполненности — у каждого дня номера по ретритам (parts: retreat_id → номеров)
CREATE OR REPLACE FUNCTION public.fin_private_upkeep_electricity(p_month date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_m date := date_trunc('month', p_month)::date;
  v_end date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_full numeric := fin_private_upkeep_cfg('full_house')::numeric;
  v_bill fin_electricity_bills%ROWTYPE;
  v_daily numeric;
  v_res jsonb;
BEGIN
  SELECT * INTO v_bill FROM fin_electricity_bills WHERE month = v_m;
  IF v_bill.month IS NULL OR v_m < fin_private_upkeep_cfg('electricity_since')::date THEN
    RETURN jsonb_build_object('month', v_m, 'has_bill', false);
  END IF;
  v_daily := v_bill.amount / (v_end - v_m + 1);

  WITH rm AS (SELECT * FROM fin_upkeep_rooms(v_m, v_end, 'electricity')),
  nd AS (SELECT rm.d, sum(rm.share) AS n FROM rm GROUP BY rm.d),
  dy AS (
    SELECT dd::date AS d, coalesce(nd.n, 0) AS n,
           least(coalesce(nd.n, 0) / v_full, 1) AS f
    FROM generate_series(v_m, v_end, interval '1 day') dd LEFT JOIN nd ON nd.d = dd::date
  ),
  per AS (
    SELECT rm.retreat_id, sum(rm.share) AS room_nights,
           sum(rm.share * 0.40 * v_daily / greatest(dy.n, v_full)) AS direct,
           sum(rm.share * 0.30 * v_daily / greatest(dy.n, v_full)) AS base_paid
    FROM rm JOIN dy ON dy.d = rm.d GROUP BY rm.retreat_id
  )
  SELECT jsonb_build_object(
    'month', v_m, 'has_bill', true,
    'bill', jsonb_build_object('amount', v_bill.amount, 'penalty', v_bill.penalty, 'kvah', v_bill.kvah,
                               'bill_no', v_bill.bill_no, 'period_from', v_bill.period_from, 'period_to', v_bill.period_to,
                               'source', v_bill.source),
    'days', (v_end - v_m + 1), 'daily', round(v_daily, 2),
    'construction', round(sum(v_daily * (0.70 - 0.40 * dy.f)), 2),
    'base', round(sum(v_daily * 0.30), 2),
    'guest', round(sum(v_daily * 0.40 * dy.f), 2),
    'shrsk', round(sum(v_daily * (0.30 + 0.40 * dy.f)), 2),
    'base_paid', round(sum(v_daily * 0.30 * dy.f), 2),
    'idle', round(sum(v_daily * 0.30 * (1 - dy.f)), 2),
    'room_nights', round(sum(dy.n), 2),
    'by_day', jsonb_agg(jsonb_build_object('d', dy.d, 'n', round(dy.n, 2), 'f', round(dy.f, 4),
                'parts', (SELECT coalesce(jsonb_object_agg(x.retreat_id, round(x.s, 2)), '{}'::jsonb)
                            FROM (SELECT rm.retreat_id, sum(rm.share) AS s FROM rm WHERE rm.d = dy.d GROUP BY rm.retreat_id) x))
              ORDER BY dy.d),
    'retreats', coalesce((SELECT jsonb_agg(jsonb_build_object(
                    'retreat_id', per.retreat_id, 'name', rt.name_ru, 'no_event', rt.is_system,
                    'room_nights', round(per.room_nights, 2), 'direct', round(per.direct, 2),
                    'base_paid', round(per.base_paid, 2)) ORDER BY per.direct DESC)
                  FROM per JOIN retreats rt ON rt.id = per.retreat_id), '[]'::jsonb))
  INTO v_res FROM dy;
  RETURN v_res;
END;
$$;
