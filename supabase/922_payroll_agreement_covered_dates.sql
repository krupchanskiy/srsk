-- 922: договорённость — свой месяц от даты приезда (ВГ 19.12).
-- Месяц человека: с 21.11 по 20.12. У начисления запоминаем, за какие дни оно
-- («оплачено с — по»), чтобы следующий расчёт начинался со дня после «по»:
-- по дням до 19.12 → дальше с 20.12; целиком → дальше с 21.12.
-- Начисление по-прежнему пишется на календарный месяц, в котором период начался.

ALTER TABLE fin_payroll_accruals
  ADD COLUMN IF NOT EXISTS covered_from date,
  ADD COLUMN IF NOT EXISTS covered_to date;

ALTER TABLE fin_payroll_accruals
  DROP CONSTRAINT IF EXISTS fin_payroll_accruals_covered_chk;
ALTER TABLE fin_payroll_accruals
  ADD CONSTRAINT fin_payroll_accruals_covered_chk CHECK (
    (covered_from IS NULL AND covered_to IS NULL)
    OR (covered_from IS NOT NULL AND covered_to IS NOT NULL AND covered_to >= covered_from)
  );

CREATE OR REPLACE VIEW fin_v_payroll_accruals AS
 SELECT a.id,
    a.position_id,
    a.period,
    a.amount,
    a.currency_code,
    a.days_worked,
    a.days_in_month,
    a.is_manual,
    a.created_at,
    a.covered_from,
    a.covered_to
   FROM fin_payroll_accruals a
     JOIN fin_payroll_positions p ON p.id = a.position_id
  WHERE fin_is_admin();

-- covered_from / covered_to — необязательные: не переданы — прежние даты остаются
CREATE OR REPLACE FUNCTION public.fin_set_payroll_accrual(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_pos fin_payroll_positions%ROWTYPE;
  v_period date;
  v_period_end date;
  v_amount numeric;
  v_this_month date;
  v_detail text;
  v_cov_from date;
  v_cov_to date;
  v_has_cov boolean;
BEGIN
  IF NOT fin_is_admin() THEN
    RAISE EXCEPTION 'forbidden' USING DETAIL = 'Только администратор финансов';
  END IF;
  PERFORM fin_private_assert_keys(payload, ARRAY['position_id', 'period', 'amount', 'covered_from', 'covered_to']);

  SELECT * INTO v_pos FROM fin_payroll_positions
    WHERE id = fin_private_get_uuid(payload, 'position_id', true) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_payload' USING DETAIL = 'Позиция не найдена';
  END IF;

  v_period     := date_trunc('month', fin_private_get_date(payload, 'period', true))::date;
  v_period_end := (v_period + interval '1 month' - interval '1 day')::date;
  v_amount     := fin_private_get_money(payload, 'amount', true);
  v_this_month := date_trunc('month', (now() AT TIME ZONE 'Asia/Kolkata')::date)::date;

  v_has_cov  := payload ? 'covered_from' OR payload ? 'covered_to';
  v_cov_from := fin_private_get_date(payload, 'covered_from', false);
  v_cov_to   := fin_private_get_date(payload, 'covered_to', false);
  IF v_has_cov AND (v_cov_from IS NULL OR v_cov_to IS NULL OR v_cov_to < v_cov_from) THEN
    RAISE EXCEPTION 'invalid_payload' USING DETAIL = 'Проверьте даты «с — по»';
  END IF;
  IF v_has_cov AND date_trunc('month', v_cov_from)::date <> v_period THEN
    RAISE EXCEPTION 'invalid_payload' USING DETAIL = 'Период должен начинаться в месяце начисления';
  END IF;

  IF v_period > v_this_month THEN
    RAISE EXCEPTION 'invalid_payload' USING DETAIL = 'Нельзя начислить за будущий месяц';
  END IF;
  IF v_pos.effective_from > v_period_end
     OR (v_pos.effective_to IS NOT NULL AND v_pos.effective_to < v_period) THEN
    RAISE EXCEPTION 'invalid_payload' USING DETAIL = 'В этом месяце позиция не действовала';
  END IF;

  INSERT INTO fin_payroll_accruals (position_id, period, amount, currency_code, is_manual, covered_from, covered_to)
  VALUES (v_pos.id, v_period, v_amount, v_pos.currency_code, true, v_cov_from, v_cov_to)
  ON CONFLICT (position_id, period)
  DO UPDATE SET amount = EXCLUDED.amount, is_manual = true, days_worked = NULL, days_in_month = NULL,
    covered_from = CASE WHEN v_has_cov THEN EXCLUDED.covered_from ELSE fin_payroll_accruals.covered_from END,
    covered_to   = CASE WHEN v_has_cov THEN EXCLUDED.covered_to   ELSE fin_payroll_accruals.covered_to   END;

  RETURN jsonb_build_object('ok', true, 'result', jsonb_build_object('position_id', v_pos.id, 'period', v_period));
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
  IF SQLERRM ~ '^[a-z_]{3,60}$' THEN
    RETURN jsonb_build_object('ok', false, 'error',
      jsonb_build_object('code', SQLERRM, 'message', COALESCE(NULLIF(v_detail, ''), SQLERRM)));
  END IF;
  RETURN jsonb_build_object('ok', false, 'error',
    jsonb_build_object('code', 'internal_error', 'message', SQLERRM));
END;
$function$;

INSERT INTO translations (key, ru, en, hi, context) VALUES
  ('fin_payroll_ag_past_end', '«по» позже конца месяца ({end}) — оплатите целиком, остальное в следующий раз', '“To” is after the end of the month ({end}) — pay the whole month, the rest next time', '“तक” महीने के अंत ({end}) के बाद है — पूरा महीना भुगतान करें, बाकी अगली बार', 'Финансы'),
  ('fin_payroll_ag_period', 'месяц {from}–{to}', 'month {from}–{to}', 'महीना {from}–{to}', 'Финансы'),
  ('fin_payroll_ag_paid_through', 'оплачено по {date}', 'paid through {date}', '{date} तक भुगतान', 'Финансы'),
  ('fin_payroll_ag_goes_to', 'пойдёт за {month}', 'goes to {month}', '{month} में जाएगा', 'Финансы'),
  ('fin_payroll_ag_after_departure', '⚠ по шахматке выехал {date}', '⚠ checked out {date} per timeline', '⚠ टाइमलाइन के अनुसार {date} को गए', 'Финансы'),
  ('fin_payroll_ag_apply', 'Подставить', 'Fill in', 'भरें', 'Финансы')
ON CONFLICT (key) DO UPDATE SET ru = EXCLUDED.ru, en = EXCLUDED.en, hi = EXCLUDED.hi, context = EXCLUDED.context;
