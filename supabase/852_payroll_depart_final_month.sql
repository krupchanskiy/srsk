-- =============================================================
-- 852. Отъезд сотрудника: последний месяц — сразу, суммы по дням — до 50 ₹
-- (ВГ 03.12, Кришна Кумар уезжает в середине декабря)
--
-- 1. «Уехал → Надолго» с датой в текущем месяце: оклад за этот месяц по дням
--    начисляется сразу, а не 1-го числа следующего. Так же прасад по договорной
--    цене за людей, за которых он платит (семья), — по дням до выезда из
--    шахматки, если выезд в текущем месяце. Удержание при выплате видит весь
--    долг, и расчёт делается одной выплатой до отъезда.
-- 2. Любая сумма за неполный месяц (оклад, жильё, прасад по договорной цене) —
--    до 50 ₹, ближайшее. Полный месяц — как в договорённости. Уже начисленное
--    не меняется, кроме пересчёта после «Уехал».
-- =============================================================

CREATE OR REPLACE FUNCTION public.fin_private_round50(p numeric)
 RETURNS numeric
 LANGUAGE sql
 IMMUTABLE
AS $function$ SELECT round(p / 50) * 50 $function$;
REVOKE ALL ON FUNCTION fin_private_round50(numeric) FROM anon, authenticated;

-- сумма за месяц: полный — как есть, неполный — по дням до 50 ₹
CREATE OR REPLACE FUNCTION public.fin_private_month_part(p_base numeric, p_days int, p_dim int)
 RETURNS numeric
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE WHEN p_days >= p_dim THEN p_base ELSE fin_private_round50(p_base * p_days / p_dim) END
$function$;
REVOKE ALL ON FUNCTION fin_private_month_part(numeric, int, int) FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.fin_run_payroll_accrual()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_last_period date;   -- последний полностью завершённый месяц (IST)
  v_this_month date;    -- текущий месяц (IST): жильё начисляется вперёд
  r fin_payroll_positions%ROWTYPE;
  v_cursor date;
  v_period_end date;
  v_days_in_month int;
  v_worked_start date;
  v_worked_end date;
  v_days_worked int;
  v_amount numeric;
BEGIN
  v_this_month  := date_trunc('month', (now() AT TIME ZONE 'Asia/Kolkata')::date)::date;
  v_last_period := (v_this_month - interval '1 month')::date;

  FOR r IN
    SELECT * FROM fin_payroll_positions
    WHERE salary_amount IS NOT NULL
      AND date_trunc('month', effective_from)::date <= v_this_month
  LOOP
    v_cursor := date_trunc('month', r.effective_from)::date;
    WHILE v_cursor <= v_this_month LOOP
      v_period_end    := (v_cursor + interval '1 month' - interval '1 day')::date;
      -- текущий месяц — только если позиция в нём закрывается (уехал, 852)
      EXIT WHEN v_cursor = v_this_month AND (r.effective_to IS NULL OR r.effective_to > v_period_end);
      v_days_in_month := v_period_end - v_cursor + 1;
      v_worked_start  := GREATEST(r.effective_from, v_cursor);
      v_worked_end    := LEAST(COALESCE(r.effective_to, v_period_end), v_period_end);

      IF v_worked_start <= v_worked_end THEN
        -- минус дни «временно, без оплаты» (796)
        v_days_worked := v_worked_end - v_worked_start + 1
          - fin_private_payroll_absent_days(r.vaishnava_id, r.department_id, v_worked_start, v_worked_end, false);
        v_amount := fin_private_month_part(r.salary_amount, v_days_worked, v_days_in_month);

        IF v_days_worked > 0 THEN
        INSERT INTO fin_payroll_accruals (position_id, period, amount, currency_code, days_worked, days_in_month)
        VALUES (r.id, v_cursor, v_amount, r.currency_code, v_days_worked, v_days_in_month)
        ON CONFLICT (position_id, period) DO NOTHING;
        END IF;
      END IF;

      v_cursor := (v_cursor + interval '1 month')::date;
    END LOOP;
  END LOOP;

  -- Жильё (790): с текущим месяцем включительно; неполный месяц — по дням,
  -- как оклад, чтобы смена суммы посреди месяца не задвоила начисление
  FOR r IN
    SELECT * FROM fin_payroll_positions
    WHERE housing_amount IS NOT NULL
      AND date_trunc('month', effective_from)::date <= v_this_month
  LOOP
    v_cursor := date_trunc('month', r.effective_from)::date;
    WHILE v_cursor <= v_this_month LOOP
      v_period_end    := (v_cursor + interval '1 month' - interval '1 day')::date;
      v_days_in_month := v_period_end - v_cursor + 1;
      v_worked_start  := GREATEST(r.effective_from, v_cursor);
      v_worked_end    := LEAST(COALESCE(r.effective_to, v_period_end), v_period_end);

      IF v_worked_start <= v_worked_end THEN
        v_days_worked := v_worked_end - v_worked_start + 1
          - fin_private_payroll_absent_days(r.vaishnava_id, r.department_id, v_worked_start, v_worked_end, true);
        v_amount := fin_private_month_part(r.housing_amount, v_days_worked, v_days_in_month);

        IF v_days_worked > 0 THEN
        INSERT INTO fin_payroll_housing_accruals (position_id, period, amount, currency_code, days_worked, days_in_month)
        VALUES (r.id, v_cursor, v_amount, r.currency_code, v_days_worked, v_days_in_month)
        ON CONFLICT (position_id, period) WHERE NOT is_manual DO NOTHING;
        END IF;
      END IF;

      v_cursor := (v_cursor + interval '1 month')::date;
    END LOOP;
  END LOOP;

  -- Прасад по договорной цене в месяц (790) — за завершённые месяцы
  PERFORM fin_private_charge_monthly_meals(v_last_period);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fin_private_payroll_recalc(p_vaishnava uuid, p_dept uuid, p_from date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_month date := date_trunc('month', p_from)::date;
  v_this_month date := date_trunc('month', (now() AT TIME ZONE 'Asia/Kolkata')::date)::date;
  r record;
  v_end date; v_dim int; v_s date; v_e date; v_days int;
  v_warn jsonb := '[]'::jsonb;
BEGIN
  FOR r IN
    SELECT a.id, a.period, a.is_manual, a.amount, p.salary_amount AS base, p.effective_from, p.effective_to, p.currency_code
      FROM fin_payroll_accruals a JOIN fin_payroll_positions p ON p.id = a.position_id
     WHERE p.vaishnava_id = p_vaishnava AND p.department_id = p_dept AND a.period >= v_month
  LOOP
    IF r.is_manual THEN
      v_warn := v_warn || jsonb_build_array(jsonb_build_object('code', 'manual_accrual',
        'message', format('Оклад за %s начислен вручную (%s) — не пересчитан, поправьте сами',
                          to_char(r.period, 'MM.YYYY'), fin_fmt_money(r.amount, r.currency_code))));
      CONTINUE;
    END IF;
    CONTINUE WHEN r.base IS NULL;
    v_end := (r.period + interval '1 month' - interval '1 day')::date;
    v_dim := v_end - r.period + 1;
    v_s := GREATEST(r.effective_from, r.period);
    v_e := LEAST(COALESCE(r.effective_to, v_end), v_end);
    v_days := CASE WHEN v_s > v_e THEN 0
                   ELSE v_e - v_s + 1 - fin_private_payroll_absent_days(p_vaishnava, p_dept, v_s, v_e, false) END;
    -- незавершённый месяц без отъезда в нём — ждёт 1-го числа (852)
    IF r.period >= v_this_month AND (r.effective_to IS NULL OR r.effective_to > v_end) THEN
      v_days := 0;
    END IF;
    IF v_days <= 0 THEN
      DELETE FROM fin_payroll_accruals WHERE id = r.id;
    ELSE
      UPDATE fin_payroll_accruals
         SET amount = fin_private_month_part(r.base, v_days, v_dim), days_worked = v_days, days_in_month = v_dim
       WHERE id = r.id;
    END IF;
  END LOOP;

  FOR r IN
    SELECT a.id, a.period, p.housing_amount AS base, p.effective_from, p.effective_to
      FROM fin_payroll_housing_accruals a JOIN fin_payroll_positions p ON p.id = a.position_id
     WHERE p.vaishnava_id = p_vaishnava AND p.department_id = p_dept AND a.period >= v_month
       AND NOT a.is_manual AND a.cancelled_at IS NULL
  LOOP
    CONTINUE WHEN r.base IS NULL;
    v_end := (r.period + interval '1 month' - interval '1 day')::date;
    v_dim := v_end - r.period + 1;
    v_s := GREATEST(r.effective_from, r.period);
    v_e := LEAST(COALESCE(r.effective_to, v_end), v_end);
    v_days := CASE WHEN v_s > v_e THEN 0
                   ELSE v_e - v_s + 1 - fin_private_payroll_absent_days(p_vaishnava, p_dept, v_s, v_e, true) END;
    IF v_days <= 0 THEN
      DELETE FROM fin_payroll_housing_accruals WHERE id = r.id;
    ELSE
      UPDATE fin_payroll_housing_accruals
         SET amount = fin_private_month_part(r.base, v_days, v_dim), days_worked = v_days, days_in_month = v_dim
       WHERE id = r.id;
    END IF;
  END LOOP;

  -- вернувшиеся/отменённые дни: недостающие месяцы досоздаёт обычное начисление
  PERFORM fin_run_payroll_accrual();
  RETURN v_warn;
END;
$function$;
REVOKE ALL ON FUNCTION fin_private_payroll_recalc(uuid, uuid, date) FROM anon, authenticated;

-- Прасад по договорной цене: p_payer — ещё и месяц выезда из шахматки
-- у людей этого плательщика, если выезд не позже конца текущего месяца (852)
DROP FUNCTION IF EXISTS public.fin_private_charge_monthly_meals(date);
CREATE OR REPLACE FUNCTION public.fin_private_charge_monthly_meals(p_through date, p_payer uuid DEFAULT NULL)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ret uuid := fin_private_no_event_retreat();
  v_months text[] := ARRAY['январь','февраль','март','апрель','май','июнь',
                           'июль','август','сентябрь','октябрь','ноябрь','декабрь'];
  v_this_month date := date_trunc('month', (now() AT TIME ZONE 'Asia/Kolkata')::date)::date;
  r record;
  v_cursor date;
  v_end date;
  v_cur text;
  v_id uuid;
  v_name text;
  v_n int := 0;
  v_from date;
  v_to date;
  v_days int;
  v_dim int;
  v_amount numeric;
  v_through date;
BEGIN
  IF v_ret IS NULL THEN RETURN 0; END IF;
  FOR r IN
    SELECT res.id, res.check_in, res.check_out, res.guest_name, res.vaishnava_id,
           COALESCE(res.payer_id, b.payer_id, res.vaishnava_id) AS payer,
           a.value AS price, a.created_by AS ag_by, b.name AS booking_name
      FROM residents res
      JOIN fin_stay_agreements a ON a.resident_id = res.id AND a.field = 'meals_month' AND a.value > 0
      LEFT JOIN bookings b ON b.id = res.booking_id
     WHERE res.retreat_id IS NULL
       AND COALESCE(res.status, '') <> 'cancelled'
  LOOP
    CONTINUE WHEN r.payer IS NULL OR COALESCE(r.ag_by, auth.uid()) IS NULL;
    SELECT o_currency INTO v_cur FROM fin_private_settlement_currency(r.payer, v_ret);
    -- договорная цена — в рупиях; плательщик с другой валютой расчёта — вручную
    CONTINUE WHEN v_cur <> 'INR';
    v_through := p_through;
    IF p_payer IS NOT NULL AND r.payer = p_payer AND r.check_out IS NOT NULL
       AND date_trunc('month', r.check_out)::date <= v_this_month THEN
      v_through := GREATEST(p_through, date_trunc('month', r.check_out)::date);
    END IF;
    v_name := COALESCE(NULLIF(fin_private_person_name(r.vaishnava_id), ''), NULLIF(btrim(r.guest_name), ''),
                       'без имени' || COALESCE(' (бронь «' || r.booking_name || '»)', ''));
    v_cursor := date_trunc('month', r.check_in)::date;
    WHILE v_cursor <= LEAST(v_through, date_trunc('month', COALESCE(r.check_out, v_through))::date) LOOP
      v_end := (v_cursor + interval '1 month' - interval '1 day')::date;
      IF NOT EXISTS (SELECT 1 FROM fin_monthly_meal_charges WHERE resident_id = r.id AND period = v_cursor) THEN
        -- неполный месяц — по дням проживания, до 50 ₹ (ВГ 03.12; было до рупий)
        v_from := GREATEST(r.check_in, v_cursor);
        v_to   := LEAST(COALESCE(r.check_out, v_end), v_end);
        v_days := v_to - v_from + 1;
        v_dim  := v_end - v_cursor + 1;
        v_amount := fin_private_month_part(r.price, v_days, v_dim);
        v_id := gen_random_uuid();
        INSERT INTO fin_charges (id, request_hash, participant_id, retreat_id, kind, description, quantity,
                                 unit_price, amount, discount_amount, currency_code, creation_reason,
                                 created_by, occurred_on, resident_id)
        VALUES (v_id,
                fin_private_hash(jsonb_build_object('command', 'monthly_meals', 'resident_id', lower(r.id::text), 'period', v_cursor)),
                r.payer, v_ret, 'meals',
                format('Прасад за %s %s — %s (договорная цена %s в месяц%s)',
                       v_months[extract(month FROM v_cursor)::int], extract(year FROM v_cursor)::int, v_name,
                       fin_fmt_money(r.price, 'INR'),
                       CASE WHEN v_days >= v_dim THEN '' ELSE format(', %s из %s дн.', v_days, v_dim) END),
                1, v_amount, v_amount, 0, 'INR', 'Прасад: договорная цена в месяц',
                COALESCE(r.ag_by, auth.uid()), v_end, r.id);
        INSERT INTO fin_monthly_meal_charges (resident_id, period, charge_id) VALUES (r.id, v_cursor, v_id);
        -- чтобы список визитов видел эти дни начисленными
        INSERT INTO fin_visit_charge_periods (charge_id, resident_id, d_from, d_to)
        VALUES (v_id, r.id, v_from, v_to);
        v_n := v_n + 1;
      END IF;
      v_cursor := (v_cursor + interval '1 month')::date;
    END LOOP;
  END LOOP;
  RETURN v_n;
END;
$function$;
REVOKE ALL ON FUNCTION fin_private_charge_monthly_meals(date, uuid) FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.fin_payroll_depart(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_pos fin_payroll_positions%ROWTYPE;
  v_kind text; v_from date; v_to date; v_reason text; v_warn jsonb := '[]'::jsonb; v_detail text;
BEGIN
  IF NOT fin_is_admin() THEN
    RAISE EXCEPTION 'forbidden' USING DETAIL = 'Только администратор финансов';
  END IF;
  PERFORM fin_private_assert_keys(payload, ARRAY['position_id', 'kind', 'd_from', 'd_to', 'stop_housing', 'reason']);
  SELECT * INTO v_pos FROM fin_payroll_positions WHERE id = fin_private_get_uuid(payload, 'position_id', true) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid_payload' USING DETAIL = 'Позиция не найдена'; END IF;
  IF v_pos.effective_to IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_payload' USING DETAIL = 'Позиция уже закрыта';
  END IF;
  v_kind := payload->>'kind';
  IF v_kind IS NULL OR v_kind NOT IN ('left', 'unpaid', 'paid') THEN
    RAISE EXCEPTION 'invalid_payload' USING DETAIL = 'Выберите: надолго / временно без оплаты / временно с оплатой';
  END IF;
  v_from := fin_private_get_date(payload, 'd_from', true);
  v_to := fin_private_get_date(payload, 'd_to', false);
  v_reason := NULLIF(btrim(COALESCE(payload->>'reason', '')), '');
  IF v_from < v_pos.effective_from THEN
    RAISE EXCEPTION 'invalid_payload' USING DETAIL = 'Дата раньше начала работы в департаменте';
  END IF;
  IF v_kind = 'unpaid' AND v_to IS NULL THEN
    RAISE EXCEPTION 'invalid_payload' USING DETAIL = 'Укажите, по какое число без оплаты';
  END IF;
  IF v_to IS NOT NULL AND v_to < v_from THEN
    RAISE EXCEPTION 'invalid_payload' USING DETAIL = 'Дата «по» раньше даты «с»';
  END IF;

  INSERT INTO fin_payroll_absences (vaishnava_id, department_id, kind, d_from, d_to, stop_housing, reason, created_by)
  VALUES (v_pos.vaishnava_id, v_pos.department_id, v_kind, v_from, CASE WHEN v_kind = 'left' THEN NULL ELSE v_to END,
          v_kind = 'unpaid' AND COALESCE((payload->>'stop_housing')::boolean, false), v_reason, auth.uid());

  IF v_kind = 'left' THEN
    UPDATE fin_payroll_positions SET effective_to = v_from WHERE id = v_pos.id;
  END IF;
  IF v_kind IN ('left', 'unpaid') THEN
    v_warn := fin_private_payroll_recalc(v_pos.vaishnava_id, v_pos.department_id, v_from);
  END IF;
  -- уехал надолго: прасад людей, за которых он платит, — по выезд из шахматки (852)
  IF v_kind = 'left' THEN
    PERFORM fin_private_charge_monthly_meals(
      (date_trunc('month', (now() AT TIME ZONE 'Asia/Kolkata')::date) - interval '1 month')::date,
      v_pos.vaishnava_id);
  END IF;
  RETURN jsonb_build_object('ok', true, 'warnings', v_warn);
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
  IF SQLERRM ~ '^[a-z_]{3,60}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', jsonb_build_object('code', SQLERRM, 'message', COALESCE(NULLIF(v_detail, ''), SQLERRM)));
  END IF;
  RETURN jsonb_build_object('ok', false, 'error', jsonb_build_object('code', 'internal_error', 'message', SQLERRM));
END;
$function$;
