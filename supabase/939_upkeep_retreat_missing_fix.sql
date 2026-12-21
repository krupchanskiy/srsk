-- 939: доля ретрита — месяцы без счёта за свет в «⚠ нет счёта» (JSON null ≠ SQL NULL), признак «обслуживание считалось»
CREATE OR REPLACE FUNCTION public.fin_upkeep_retreat(p_retreat uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_rt retreats%ROWTYPE;
  v_from date;
  v_to date;
  v_m date;
  v_el jsonb;
  v_sv jsonb;
  v_x jsonb;
  v_months jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.is_superuser(auth.uid()) THEN
    RETURN NULL;   -- отчёт ретрита видят не только суперпользователи: им строк Поддержания нет
  END IF;
  SELECT * INTO v_rt FROM retreats WHERE id = p_retreat;
  IF v_rt.id IS NULL THEN RETURN NULL; END IF;
  SELECT min(check_in), max(check_out) - 1 INTO v_from, v_to
    FROM residents WHERE retreat_id = p_retreat AND coalesce(status, '') <> 'cancelled' AND coalesce(has_housing, true);
  v_from := greatest(coalesce(v_from, v_rt.start_date), fin_private_upkeep_cfg('electricity_since')::date);
  v_to := least(coalesce(v_to, v_rt.end_date), current_date);
  IF v_to >= v_from THEN
    FOR v_m IN SELECT generate_series(date_trunc('month', v_from), date_trunc('month', v_to), interval '1 month')::date LOOP
      v_el := fin_private_upkeep_electricity(v_m);
      v_sv := fin_private_upkeep_service(v_m);
      v_x := jsonb_build_object('month', v_m,
        'has_bill', coalesce((v_el->>'has_bill')::boolean, false),
        'electricity', (SELECT e FROM jsonb_array_elements(coalesce(v_el->'retreats', '[]')) e WHERE (e->>'retreat_id')::uuid = p_retreat),
        'service_has_data', coalesce((v_sv->>'has_data')::boolean, false),
        'service', (SELECT e FROM jsonb_array_elements(coalesce(v_sv->'retreats', '[]')) e WHERE (e->>'retreat_id')::uuid = p_retreat),
        'service_rate', v_sv->'rate');
      v_months := v_months || v_x;
    END LOOP;
  END IF;
  RETURN jsonb_build_object('retreat_id', p_retreat,
    'count_electricity', v_rt.count_electricity, 'count_service', v_rt.count_service,
    'months', v_months,
    'direct', (SELECT round(coalesce(sum((m->'electricity'->>'direct')::numeric), 0), 2) FROM jsonb_array_elements(v_months) m),
    'base_paid', (SELECT round(coalesce(sum((m->'electricity'->>'base_paid')::numeric), 0), 2) FROM jsonb_array_elements(v_months) m),
    'service_paid', (SELECT round(coalesce(sum((m->'service'->>'paid')::numeric), 0), 2) FROM jsonb_array_elements(v_months) m),
    'missing_bills', (SELECT coalesce(jsonb_agg(m->'month'), '[]') FROM jsonb_array_elements(v_months) m
                       WHERE NOT (m->>'has_bill')::boolean),
    -- обслуживание считается с 27.11: ни одного такого месяца — «нет данных», не 0
    'service_any', (SELECT coalesce(bool_or((m->>'service_has_data')::boolean), false) FROM jsonb_array_elements(v_months) m),
    'service_final', (SELECT coalesce(bool_and(coalesce((m->'service_rate'->>'final')::boolean, false)), false)
                       FROM jsonb_array_elements(v_months) m WHERE jsonb_typeof(m->'service') = 'object'));
END;
$$;
