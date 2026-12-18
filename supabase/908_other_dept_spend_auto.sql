-- 908: «выдано и сразу потрачено» — всегда «Траты других департаментов» (ВГ 18.12.2026, «Телеграм-бот 5»).
-- Отметку (894) ставил только бот. Сайт её не ставил: форма перевода «Деньги уже потрачены»,
-- зарплата по ведомости (fin_pay_payroll), выплата наёмным (fin_hired_pay), жильё в ведомости,
-- лист проводок — деньги проходили через счёт департамента транзитом, ни у кого на руках не были,
-- а в /мои и /сводке попадали в «Потрачено» без «Выдано» (Кафе 27.11: 60 000 ₹ зарплаты).
--   1. fin_private_mark_other_dept_spend_multi — пара «выдача + несколько трат» (зарплата по месяцам).
--   2. Автоотметка: выдача на счёт департамента без держателя и траты с него без держателя на ту же
--      сумму в ОДНОЙ транзакции → отметка при фиксации (функции сайта и ведомости).
--   3. fin_create_transfer_spent — форма перевода на сайте проводит выдачу и траты одной транзакцией,
--      дальше срабатывает п. 2. В чате с «На руках» по людям — сообщение в теме «Траты других департаментов».
--   4. Разметка старых: 9 пар, найденных по времени ввода (трата в течение 10 секунд после выдачи
--      тем же человеком, сумма совпадает): Кафе 27.11 ×3 (60 000), Кухня 29.11 ×3 (300 000),
--      Гест-хаус 09.12 (6 000), Поклонение 19.08 (30 000) и 29.11 (9 160).
-- Остатки людей не меняются: у всех этих проводок держателя нет.

CREATE OR REPLACE FUNCTION fin_private_mark_other_dept_spend_multi(p_transfer_op uuid, p_expense_ops uuid[])
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_acc uuid; v_in numeric; v_out numeric; v_n int;
BEGIN
  SELECT p.account_id, sum(p.amount) INTO v_acc, v_in
    FROM fin_postings p
    JOIN fin_operations o ON o.id = p.operation_id AND o.type = 'transfer'
    JOIN fin_accounts a ON a.id = p.account_id AND a.kind = 'custodial' AND a.department_id IS NOT NULL
   WHERE p.operation_id = p_transfer_op AND p.direction = 'in' AND p.holder_person_id IS NULL
   GROUP BY p.account_id;
  IF v_acc IS NULL THEN
    RAISE EXCEPTION 'other_dept_spend' USING DETAIL = 'Перевод не на подотчёт департамента или с держателем';
  END IF;
  SELECT sum(p.amount) INTO v_out
    FROM fin_postings p JOIN fin_operations o ON o.id = p.operation_id AND o.type = 'expense'
   WHERE p.operation_id = ANY (p_expense_ops) AND p.account_id = v_acc AND p.direction = 'out'
     AND p.holder_person_id IS NULL;
  IF v_out IS NULL OR round(v_out, 2) <> round(v_in, 2) THEN
    RAISE EXCEPTION 'other_dept_spend'
      USING DETAIL = format('Расходы %s не сходятся с переводом %s на том же счёте', v_out, v_in);
  END IF;
  UPDATE fin_postings SET other_dept_spend = true
   WHERE account_id = v_acc AND holder_person_id IS NULL AND NOT other_dept_spend
     AND ((operation_id = p_transfer_op AND direction = 'in')
       OR (operation_id = ANY (p_expense_ops) AND direction = 'out'));
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$function$;
REVOKE ALL ON FUNCTION fin_private_mark_other_dept_spend_multi(uuid, uuid[]) FROM PUBLIC, anon, authenticated;

-- Форма перевода на сайте «Деньги уже потрачены»: выдача и траты ОДНОЙ транзакцией
-- (раньше — отдельными вызовами: при ошибке траты выдача оставалась, отметка не ставилась).
-- payload: {"transfer": {…как fin_create_transfer…}, "expenses": [{…как fin_create_expense…}, …]}
CREATE OR REPLACE FUNCTION fin_create_transfer_spent(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_res jsonb; v_exp jsonb; v_e jsonb;
BEGIN
  IF jsonb_typeof(payload->'expenses') <> 'array' OR jsonb_array_length(payload->'expenses') = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', jsonb_build_object('code', 'invalid_payload', 'message', 'Нет расходов'));
  END IF;
  v_res := fin_create_transfer(payload->'transfer');
  IF NOT COALESCE((v_res->>'ok')::boolean, false) THEN RETURN v_res; END IF;
  FOR v_e IN SELECT * FROM jsonb_array_elements(payload->'expenses') LOOP
    v_exp := fin_create_expense(v_e);
    IF NOT COALESCE((v_exp->>'ok')::boolean, false) THEN
      -- откатить и выдачу: деньги «уже потрачены» — без расхода выдача неверна
      RAISE EXCEPTION 'transfer_spent_failed'
        USING DETAIL = COALESCE(v_exp#>>'{error,message}', 'не удалось провести расход');
    END IF;
  END LOOP;
  RETURN v_res;
EXCEPTION WHEN OTHERS THEN
  DECLARE v_detail text;
  BEGIN
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
    RETURN jsonb_build_object('ok', false, 'error', jsonb_build_object('code', 'transfer_spent_failed',
      'message', COALESCE(NULLIF(v_detail, ''), SQLERRM)));
  END;
END;
$function$;
REVOKE ALL ON FUNCTION fin_create_transfer_spent(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION fin_create_transfer_spent(jsonb) TO authenticated;

-- Автоотметка в одной транзакции: копим операции, решаем при фиксации (держатель мог проставиться позже)
CREATE TABLE IF NOT EXISTS fin_other_spend_queue (
  txid bigint NOT NULL,
  operation_id uuid NOT NULL,
  PRIMARY KEY (txid, operation_id)
);
ALTER TABLE fin_other_spend_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON fin_other_spend_queue FROM anon, authenticated;

CREATE OR REPLACE FUNCTION fin_trg_other_spend_enqueue()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_type text;
BEGIN
  IF NEW.other_dept_spend OR NEW.holder_person_id IS NOT NULL THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM fin_accounts a WHERE a.id = NEW.account_id AND a.kind = 'custodial' AND a.department_id IS NOT NULL) THEN
    RETURN NEW;
  END IF;
  SELECT type::text INTO v_type FROM fin_operations WHERE id = NEW.operation_id;
  IF (v_type = 'transfer' AND NEW.direction = 'in') OR (v_type = 'expense' AND NEW.direction = 'out') THEN
    INSERT INTO fin_other_spend_queue (txid, operation_id) VALUES (txid_current(), NEW.operation_id)
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION fin_trg_other_spend_check()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE r record; v_ops uuid[]; v_dept uuid; v_chat bigint; v_payer text; v_e uuid;
BEGIN
  WITH d AS (DELETE FROM fin_other_spend_queue WHERE txid = NEW.txid RETURNING operation_id)
  SELECT array_agg(operation_id) INTO v_ops FROM d;
  IF v_ops IS NULL THEN RETURN NULL; END IF;   -- уже разобрано первой строкой этой транзакции
  BEGIN
    FOR r IN
      WITH t AS (
        SELECT p.account_id acc, p.operation_id op, sum(p.amount) amt
          FROM fin_postings p JOIN fin_operations o ON o.id = p.operation_id AND o.type = 'transfer'
         WHERE p.operation_id = ANY (v_ops) AND p.direction = 'in' AND p.holder_person_id IS NULL AND NOT p.other_dept_spend
         GROUP BY 1, 2),
      e AS (
        SELECT p.account_id acc, array_agg(DISTINCT p.operation_id) ops, sum(p.amount) amt
          FROM fin_postings p JOIN fin_operations o ON o.id = p.operation_id AND o.type = 'expense'
         WHERE p.operation_id = ANY (v_ops) AND p.direction = 'out' AND p.holder_person_id IS NULL AND NOT p.other_dept_spend
         GROUP BY 1)
      SELECT t.op, e.ops FROM t JOIN e ON e.acc = t.acc AND round(e.amt, 2) = round(t.amt, 2)
       WHERE (SELECT count(*) FROM t t2 WHERE t2.acc = t.acc) = 1   -- одна выдача на счёт — без догадок
    LOOP
      PERFORM fin_private_mark_other_dept_spend_multi(r.op, r.ops);
      -- в чатах с «На руках» по людям — одно сообщение в теме «Траты других департаментов»
      -- (сообщения «выдано/потрачено» по этим проводкам при фиксации уже не уйдут: отметка раньше)
      IF COALESCE(current_setting('tg.suppress_chat_notify', true), '') <> '1' THEN
        SELECT a.department_id INTO v_dept FROM fin_accounts a
         WHERE a.id = (SELECT p.account_id FROM fin_postings p WHERE p.operation_id = r.op AND p.direction = 'in' LIMIT 1);
        SELECT l.chat_id INTO v_chat FROM tg_chat_links l WHERE l.department_id = v_dept AND l.is_active;
        IF v_chat IS NOT NULL AND tg_chat_money_by_holder(v_chat) THEN
          SELECT COALESCE(d.name, regexp_replace(a.name, '\s*\([^)]*\)$', '')) INTO v_payer
            FROM fin_postings p JOIN fin_accounts a ON a.id = p.account_id LEFT JOIN fin_departments d ON d.id = a.department_id
           WHERE p.operation_id = r.op AND p.direction = 'out' LIMIT 1;
          FOREACH v_e IN ARRAY r.ops LOOP
            PERFORM tg_notify_dept_expense(v_e,
              (SELECT p.account_id FROM fin_postings p WHERE p.operation_id = r.op AND p.direction = 'in' LIMIT 1),
              NULL, NULL, v_payer);
          END LOOP;
        END IF;
      END IF;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    -- отметка не должна ронять денежную операцию
    INSERT INTO tg_log (purpose, text, status) VALUES ('other_spend_auto', array_to_string(v_ops, ','), 'error: ' || SQLERRM);
  END;
  RETURN NULL;
END;
$function$;

DROP TRIGGER IF EXISTS trg_fin_other_spend_enqueue ON fin_postings;
CREATE TRIGGER trg_fin_other_spend_enqueue AFTER INSERT ON fin_postings
  FOR EACH ROW EXECUTE FUNCTION fin_trg_other_spend_enqueue();

DROP TRIGGER IF EXISTS trg_fin_other_spend_check ON fin_other_spend_queue;
CREATE CONSTRAINT TRIGGER trg_fin_other_spend_check AFTER INSERT ON fin_other_spend_queue
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fin_trg_other_spend_check();

-- Разметка старых: 9 пар (см. шапку). Без сообщений в чаты.
SELECT fin_private_mark_other_dept_spend_multi(t, e) FROM (VALUES
  ('52c56656-7157-4c2c-89bf-dae8e0df62c4'::uuid, ARRAY['d75e28db-54bf-4803-ab2a-bb146bccf901','da2dfb3f-e1db-495f-b0ec-026ca099b7e8']::uuid[]),
  ('0cd39727-50bd-405f-af48-f8d4f718c028', ARRAY['ebc479c7-96cd-4342-bd37-1785c3c28d41','99543e3b-7ef3-4a13-aaa4-6da4b3ee4643']::uuid[]),
  ('c0af2a6e-2b2d-43d7-a152-17031f95a996', ARRAY['23073bde-113d-47df-beaa-91c7a6188150','bc72206c-fe86-4816-b4de-8cd3629a5c38']::uuid[]),
  ('fa2526e6-8ca6-479c-8991-0ae8d103d9d7', ARRAY['107b79d3-8e4e-44e4-9916-81e10e6285fd','8fcd1b90-9ec5-4d4d-8199-b3ec23fcf367']::uuid[]),
  ('6a99f44a-81d0-4cf6-a538-ee5ca71419e5', ARRAY['4bd05984-3109-4bd8-b165-5a1b1086427c','4a4d88cb-46f5-4e07-9ab8-db223d5a59c0']::uuid[]),
  ('e771c9d5-7cdc-4f84-af98-b49a6f09f93a', ARRAY['748ec0ab-8477-4f6b-86f2-a346eaf7273a','5233ad82-4f22-42bf-bb18-09ed29492e5c']::uuid[]),
  ('36fd5087-8cb5-e175-adfc-99399cd328e3', ARRAY['b0a1e5e0-0912-4c6a-9a1e-2026120900a1']::uuid[]),
  ('3b506101-ec42-4df0-8e05-9709ecadad55', ARRAY['580ced1a-a7e3-4456-b334-b89c214ef639']::uuid[]),
  ('6a5b3e18-9dca-4e5b-9631-a29f330f55a6', ARRAY['d57b2544-e119-4052-85e8-73f33501a532']::uuid[])
) AS v(t, e);
