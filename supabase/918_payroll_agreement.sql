-- 918: договорённость у должности сотрудника (ВГ 19.12.2026)
-- Садовник приезжает время от времени: «$200 в месяц в рупиях, только когда здесь».
-- Это не оклад (ничего не начисляется само), а памятка + основа для расчёта
-- в окне «Выплатить»: целиком за месяц или по дням, по общему курсу.

ALTER TABLE fin_payroll_positions
  ADD COLUMN IF NOT EXISTS agreement_amount numeric(14,2) CHECK (agreement_amount IS NULL OR agreement_amount > 0),
  ADD COLUMN IF NOT EXISTS agreement_currency text REFERENCES fin_currencies(code),
  ADD COLUMN IF NOT EXISTS agreement_note text;

COMMENT ON COLUMN fin_payroll_positions.agreement_amount IS 'Договорённость: сумма за месяц пребывания (не оклад, само не начисляется)';
COMMENT ON COLUMN fin_payroll_positions.agreement_currency IS 'Валюта договорённости (выплата — в валюте позиции по общему курсу)';
COMMENT ON COLUMN fin_payroll_positions.agreement_note IS 'Договорённость текстом — чтобы не переспрашивать';

CREATE OR REPLACE VIEW fin_v_payroll_positions AS
 SELECT pp.id,
    pp.vaishnava_id,
    fin_private_person_name(pp.vaishnava_id) AS employee_name,
    pp.department_id,
    d.name AS department_name,
    pp.position_title,
    pp.salary_amount,
    pp.currency_code,
    pp.effective_from,
    pp.effective_to,
    pp.effective_to IS NULL AS is_current,
    COALESCE(acc.total_accrued, 0::numeric) AS total_accrued,
    COALESCE(pay.total_paid, 0::numeric) AS total_paid,
    COALESCE(acc.total_accrued, 0::numeric) - COALESCE(pay.total_paid, 0::numeric) AS balance,
    pay.last_payment_on,
    fin_payroll_tg_enabled(pp.vaishnava_id) AS telegram_enabled,
    pp.housing_amount,
    COALESCE(hacc.total, 0::numeric) AS housing_accrued,
    COALESCE(hpay.total, 0::numeric) AS housing_paid,
    COALESCE(hacc.total, 0::numeric) - COALESCE(hpay.total, 0::numeric) AS housing_balance,
    fin_payroll_person_debt(pp.vaishnava_id, pp.currency_code) AS person_debt,
    pp.housing_paid_to,
    pp.housing_payee,
    pp.agreement_amount,
    pp.agreement_currency,
    pp.agreement_note
   FROM fin_payroll_positions pp
     JOIN fin_departments d ON d.id = pp.department_id
     LEFT JOIN ( SELECT fin_payroll_accruals.position_id,
            sum(fin_payroll_accruals.amount) AS total_accrued
           FROM fin_payroll_accruals
          GROUP BY fin_payroll_accruals.position_id) acc ON acc.position_id = pp.id
     LEFT JOIN ( SELECT fpp.position_id,
            sum(po.amount) AS total_paid,
            max(o.occurred_on) AS last_payment_on
           FROM fin_payroll_payments fpp
             JOIN fin_postings po ON po.id = fpp.posting_id
             JOIN fin_operations o ON o.id = po.operation_id
          WHERE NOT o.is_reversed
          GROUP BY fpp.position_id) pay ON pay.position_id = pp.id
     LEFT JOIN ( SELECT fin_payroll_housing_accruals.position_id,
            sum(fin_payroll_housing_accruals.amount) AS total
           FROM fin_payroll_housing_accruals
          WHERE fin_payroll_housing_accruals.cancelled_at IS NULL
          GROUP BY fin_payroll_housing_accruals.position_id) hacc ON hacc.position_id = pp.id
     LEFT JOIN ( SELECT hp.position_id,
            sum(po.amount) AS total
           FROM fin_payroll_housing_payments hp
             JOIN fin_postings po ON po.id = hp.posting_id
             JOIN fin_operations o ON o.id = po.operation_id
          WHERE NOT o.is_reversed
          GROUP BY hp.position_id) hpay ON hpay.position_id = pp.id
  WHERE fin_is_admin();

CREATE OR REPLACE FUNCTION public.fin_save_payroll_position(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_id uuid;
  v_cur fin_payroll_positions%ROWTYPE;
  v_vaishnava uuid;
  v_department uuid;
  v_title text;
  v_salary numeric;
  v_housing numeric;
  v_currency text;
  v_from date;
  v_ag_amount numeric;
  v_ag_currency text;
  v_ag_note text;
  v_has_history boolean;
  v_new_id uuid;
  v_detail text;
BEGIN
  IF NOT fin_is_admin() THEN
    RAISE EXCEPTION 'forbidden' USING DETAIL = 'Только администратор финансов';
  END IF;
  PERFORM fin_private_assert_keys(payload, ARRAY[
    'id', 'vaishnava_id', 'department_id', 'position_title', 'salary_amount', 'currency_code', 'effective_from', 'housing_amount',
    'agreement_amount', 'agreement_currency', 'agreement_note'
  ]);

  v_id         := fin_private_get_uuid(payload, 'id', false);
  v_vaishnava  := fin_private_get_uuid(payload, 'vaishnava_id', true);
  v_department := fin_private_get_uuid(payload, 'department_id', true);
  v_title      := NULLIF(btrim(COALESCE(payload->>'position_title', '')), '');
  v_currency   := COALESCE(NULLIF(payload->>'currency_code', ''), 'INR');
  v_from       := COALESCE(fin_private_get_date(payload, 'effective_from', false), current_date);
  v_salary     := CASE WHEN NULLIF(payload->>'salary_amount', '') IS NULL
                        THEN NULL ELSE fin_private_get_money(payload, 'salary_amount', false) END;
  v_housing    := CASE WHEN NULLIF(payload->>'housing_amount', '') IS NULL
                        THEN NULL ELSE fin_private_get_money(payload, 'housing_amount', false) END;
  v_ag_amount  := CASE WHEN NULLIF(payload->>'agreement_amount', '') IS NULL
                        THEN NULL ELSE fin_private_get_money(payload, 'agreement_amount', false) END;
  v_ag_currency := NULLIF(payload->>'agreement_currency', '');
  v_ag_note    := NULLIF(btrim(COALESCE(payload->>'agreement_note', '')), '');

  IF v_title IS NULL THEN
    RAISE EXCEPTION 'invalid_payload' USING DETAIL = 'Должность обязательна';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM vaishnavas WHERE id = v_vaishnava) THEN
    RAISE EXCEPTION 'invalid_payload' USING DETAIL = 'Человек не найден в справочнике людей';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM fin_departments WHERE id = v_department) THEN
    RAISE EXCEPTION 'invalid_payload' USING DETAIL = 'Департамент не найден';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM fin_currencies WHERE code = v_currency AND is_active) THEN
    RAISE EXCEPTION 'invalid_payload' USING DETAIL = 'Валюта не найдена';
  END IF;

  IF v_id IS NOT NULL THEN
    SELECT * INTO v_cur FROM fin_payroll_positions WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'invalid_payload' USING DETAIL = 'Позиция не найдена';
    END IF;
    IF v_cur.effective_to IS NOT NULL THEN
      RAISE EXCEPTION 'invalid_payload' USING DETAIL = 'Эта запись уже закрыта — заведите новую позицию';
    END IF;
    -- старый экран не знает про жильё/договорённость — не передал ключ, значит не меняем
    IF NOT (payload ? 'housing_amount') THEN v_housing := v_cur.housing_amount; END IF;
    IF NOT (payload ? 'agreement_amount') THEN v_ag_amount := v_cur.agreement_amount; END IF;
    IF NOT (payload ? 'agreement_currency') THEN v_ag_currency := v_cur.agreement_currency; END IF;
    IF NOT (payload ? 'agreement_note') THEN v_ag_note := v_cur.agreement_note; END IF;
  END IF;

  IF v_ag_amount IS NULL THEN
    v_ag_currency := NULL;
  ELSE
    v_ag_currency := COALESCE(v_ag_currency, v_currency);
    IF NOT EXISTS (SELECT 1 FROM fin_currencies WHERE code = v_ag_currency AND is_active) THEN
      RAISE EXCEPTION 'invalid_payload' USING DETAIL = 'Валюта договорённости не найдена';
    END IF;
  END IF;

  IF v_id IS NOT NULL THEN
    v_has_history := EXISTS (SELECT 1 FROM fin_payroll_accruals WHERE position_id = v_id)
                   OR EXISTS (SELECT 1 FROM fin_payroll_payments WHERE position_id = v_id)
                   OR EXISTS (SELECT 1 FROM fin_payroll_housing_accruals WHERE position_id = v_id)
                   OR EXISTS (SELECT 1 FROM fin_payroll_housing_payments WHERE position_id = v_id);

    IF NOT v_has_history THEN
      UPDATE fin_payroll_positions
         SET vaishnava_id = v_vaishnava, department_id = v_department, position_title = v_title,
             salary_amount = v_salary, housing_amount = v_housing, currency_code = v_currency, effective_from = v_from,
             agreement_amount = v_ag_amount, agreement_currency = v_ag_currency, agreement_note = v_ag_note
       WHERE id = v_id
      RETURNING id INTO v_new_id;
    ELSIF v_from = v_cur.effective_from
          AND v_vaishnava = v_cur.vaishnava_id AND v_department = v_cur.department_id
          AND v_title = v_cur.position_title AND v_currency = v_cur.currency_code
          AND v_salary IS NOT DISTINCT FROM v_cur.salary_amount
          AND v_housing IS NOT DISTINCT FROM v_cur.housing_amount THEN
      -- поменялась только договорённость — это памятка, история оклада не нужна
      UPDATE fin_payroll_positions
         SET agreement_amount = v_ag_amount, agreement_currency = v_ag_currency, agreement_note = v_ag_note
       WHERE id = v_id
      RETURNING id INTO v_new_id;
    ELSE
      IF v_from <= v_cur.effective_from THEN
        RAISE EXCEPTION 'invalid_payload' USING DETAIL = 'Дата изменения должна быть позже даты начала текущей записи';
      END IF;
      UPDATE fin_payroll_positions SET effective_to = v_from - 1 WHERE id = v_id;
      INSERT INTO fin_payroll_positions
        (vaishnava_id, department_id, position_title, salary_amount, housing_amount, currency_code, effective_from, created_by,
         agreement_amount, agreement_currency, agreement_note)
      VALUES (v_vaishnava, v_department, v_title, v_salary, v_housing, v_currency, v_from, fin_actor(),
         v_ag_amount, v_ag_currency, v_ag_note)
      RETURNING id INTO v_new_id;
    END IF;
  ELSE
    IF EXISTS (SELECT 1 FROM fin_payroll_positions
               WHERE vaishnava_id = v_vaishnava AND department_id = v_department AND effective_to IS NULL) THEN
      RAISE EXCEPTION 'invalid_payload' USING DETAIL = 'У этого человека уже есть действующая позиция в этом департаменте';
    END IF;
    INSERT INTO fin_payroll_positions
      (vaishnava_id, department_id, position_title, salary_amount, housing_amount, currency_code, effective_from, created_by,
       agreement_amount, agreement_currency, agreement_note)
    VALUES (v_vaishnava, v_department, v_title, v_salary, v_housing, v_currency, v_from, fin_actor(),
       v_ag_amount, v_ag_currency, v_ag_note)
    RETURNING id INTO v_new_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'result', jsonb_build_object('id', v_new_id));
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
