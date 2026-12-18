-- «Траты других департаментов» (ВГ 18.12.2026).
-- Счёт департамента делится на две части:
--   • «На руках департамента» — деньги, реально отданные держателю, и его траты;
--   • «Траты других департаментов» — другой департамент (Завод, ВГ, Касса ДДС у ГХ…)
--     оплатил за этот департамент напрямую: выдача и трата одним проведением,
--     на руки никому не попадало.
-- Отметка ставится только функциями при проведении (клиенты в fin_postings не пишут),
-- у отмеченной проводки держателя быть не может — это проверяет база.

ALTER TABLE fin_postings
  ADD COLUMN IF NOT EXISTS other_dept_spend boolean NOT NULL DEFAULT false;

ALTER TABLE fin_postings
  ADD CONSTRAINT fin_postings_other_dept_spend_no_holder
  CHECK (NOT other_dept_spend OR holder_person_id IS NULL);

COMMENT ON COLUMN fin_postings.other_dept_spend IS
  'Трата другого департамента за этот департамент: приход перевода и расход на подотчёте получателя, без держателя (894)';

-- Пара «перевод на подотчёт → расход с него же»: отметить обе стороны на счёте получателя
-- и снять держателя. Проверяет, что это действительно пара на одном подотчёте и суммы равны.
CREATE OR REPLACE FUNCTION fin_private_mark_other_dept_spend(p_transfer_op uuid, p_expense_op uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_acc uuid; v_in numeric; v_out numeric; v_n int;
BEGIN
  SELECT p.account_id, sum(p.amount) INTO v_acc, v_in
    FROM fin_postings p
    JOIN fin_operations o ON o.id = p.operation_id AND o.type = 'transfer'
    JOIN fin_accounts a ON a.id = p.account_id AND a.kind = 'custodial' AND a.department_id IS NOT NULL
   WHERE p.operation_id = p_transfer_op AND p.direction = 'in'
   GROUP BY p.account_id;
  IF v_acc IS NULL THEN
    RAISE EXCEPTION 'other_dept_spend' USING DETAIL = 'Перевод не на подотчёт департамента';
  END IF;

  SELECT sum(p.amount) INTO v_out
    FROM fin_postings p JOIN fin_operations o ON o.id = p.operation_id AND o.type = 'expense'
   WHERE p.operation_id = p_expense_op AND p.account_id = v_acc AND p.direction = 'out';
  IF v_out IS NULL OR round(v_out, 2) <> round(v_in, 2) THEN
    RAISE EXCEPTION 'other_dept_spend'
      USING DETAIL = format('Расход %s не сходится с переводом %s на том же счёте', v_out, v_in);
  END IF;

  UPDATE fin_postings SET holder_person_id = NULL, other_dept_spend = true
   WHERE account_id = v_acc
     AND ((operation_id = p_transfer_op AND direction = 'in')
       OR (operation_id = p_expense_op AND direction = 'out'))
     AND NOT other_dept_spend;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$function$;

REVOKE ALL ON FUNCTION fin_private_mark_other_dept_spend(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Сторно сохраняет отметку, как сохраняет держателя (765).
-- Проведение из чата ставит отметку сразу после пары «перевод + расход».
-- Правка точечная, текстом по действующим функциям: каждая замена обязана найтись ровно один раз.
DO $mig$
DECLARE
  v_oid regprocedure;
  v_def text;
  v_pair text[];
  v_job record;
BEGIN
  FOR v_job IN
    SELECT * FROM (VALUES
      ('public.fin_create_reversal(jsonb)'::regprocedure, ARRAY[
        ['contractor_id, payment_channel, holder_person_id',
         'contractor_id, payment_channel, holder_person_id, other_dept_spend'],
        ['p.contractor_id, p.payment_channel, p.holder_person_id',
         'p.contractor_id, p.payment_channel, p.holder_person_id, p.other_dept_spend']
      ]),
      ('public.tg_post_draft(uuid, jsonb, uuid, text, uuid, boolean)'::regprocedure, ARRAY[
        -- расход, часть которого отнесена на другой департамент «уже потрачено»
        [E'          VALUES (v_d.id, v_grp_op, \'dept_expense\', v_seq)\n          ON CONFLICT DO NOTHING;\n',
         E'          VALUES (v_d.id, v_grp_op, \'dept_expense\', v_seq)\n          ON CONFLICT DO NOTHING;\n'
         || E'          PERFORM fin_private_mark_other_dept_spend(v_op, v_grp_op);  -- 894\n'],
        -- выдача, сразу разнесённая по статьям расхода получателя
        [E'        VALUES (v_d.id, v_grp_op, \'dept_expense\', 1)\n        ON CONFLICT DO NOTHING;\n',
         E'        VALUES (v_d.id, v_grp_op, \'dept_expense\', 1)\n        ON CONFLICT DO NOTHING;\n'
         || E'        PERFORM fin_private_mark_other_dept_spend(v_main, v_grp_op);  -- 894\n']
      ])
    ) AS t(oid, pairs)
  LOOP
    v_def := pg_get_functiondef(v_job.oid);
    FOREACH v_pair SLICE 1 IN ARRAY v_job.pairs LOOP
      IF (length(v_def) - length(replace(v_def, v_pair[1], ''))) / length(v_pair[1]) <> 1 THEN
        RAISE EXCEPTION '%: замена должна найтись ровно один раз: %', v_job.oid, v_pair[1];
      END IF;
      v_def := replace(v_def, v_pair[1], v_pair[2]);
    END LOOP;
    EXECUTE v_def;
  END LOOP;
END
$mig$;
