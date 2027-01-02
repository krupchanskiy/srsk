-- 1022: «Должники» — выдано в долг человеку (ВГ 02.01.2027).
-- Долг — деньги ШРСК: выдача и возврат — переводы ДДС, не расход и не доход.
-- Счёта на человека нет: одна служебная строка «Должники» на валюту, а кто должен —
-- holder_person_id проводки («у кого на руках»). Плюс = человек должен нам.

ALTER TABLE fin_accounts ADD COLUMN IF NOT EXISTS is_debtors boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS fin_accounts_debtors_uniq ON fin_accounts (currency_code) WHERE is_debtors;

-- Правка существующих функций: каждый образец обязан встретиться ровно один раз
CREATE OR REPLACE FUNCTION pg_temp.patch(p_src text, p_old text, p_new text) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  IF (length(p_src) - length(replace(p_src, p_old, ''))) / length(p_old) <> 1 THEN
    RAISE EXCEPTION 'Образец должен встретиться один раз: %', p_old;
  END IF;
  RETURN replace(p_src, p_old, p_new);
END $f$;

DO $do$
DECLARE s text;
BEGIN
  -- остатки: признак «Должники» последним столбцом
  s := pg_get_viewdef('public.fin_v_account_balances'::regclass);
  IF s !~ 'is_debtors' THEN
    s := pg_temp.patch(s, E'a.cashbox_department_id\n   FROM', E'a.cashbox_department_id,\n    a.is_debtors\n   FROM');
    EXECUTE 'CREATE OR REPLACE VIEW public.fin_v_account_balances AS ' || s;
  END IF;

  -- перевод: у «Должников» человек обязателен и он не держатель департамента
  s := pg_get_functiondef('public.fin_create_transfer(jsonb)'::regprocedure);
  IF s !~ 'is_debtors' THEN
    s := pg_temp.patch(s, 'IF v_target_holder IS NOT NULL AND NOT EXISTS (',
$x$-- 1022: «Должники»
  IF v_target.is_debtors OR v_source.is_debtors THEN
    IF NOT v_is_admin THEN
      RAISE EXCEPTION 'forbidden' USING DETAIL = 'Выдачу и возврат долга проводит администратор финансов';
    END IF;
    IF (v_target.is_debtors AND v_target_holder IS NULL) OR (v_source.is_debtors AND v_source_holder IS NULL) THEN
      RAISE EXCEPTION 'invalid_payload' USING DETAIL = 'Укажите человека, который взял в долг';
    END IF;
  END IF;

  IF v_target_holder IS NOT NULL AND NOT v_target.is_debtors AND NOT EXISTS ($x$);
    s := pg_temp.patch(s, 'IF v_source_holder IS NOT NULL AND NOT EXISTS (',
                          'IF v_source_holder IS NOT NULL AND NOT v_source.is_debtors AND NOT EXISTS (');
    EXECUTE s;
  END IF;

  -- заявка из чата: строка с debtor_id — в долг человеку
  s := pg_get_functiondef('public.tg_post_draft(uuid,jsonb,uuid,text,uuid,boolean)'::regprocedure);
  IF s !~ 'v_debts' THEN
    s := pg_temp.patch(s, E'  v_src_is_dept boolean; v_bal_line text; v_bal_acc uuid;\n',
                          E'  v_src_is_dept boolean; v_bal_line text; v_bal_acc uuid;\n  v_debts jsonb; v_debt_sum numeric := 0;  -- 1022\n');
    s := pg_temp.patch(s, E'jsonb_array_length(p_rows) > 0 THEN\n',
$x$jsonb_array_length(p_rows) > 0 THEN
    -- 1022: строки «в долг» — отдельно, дальше p_rows без них
    SELECT jsonb_agg(r ORDER BY ord) FILTER (WHERE NULLIF(r->>'debtor_id','') IS NOT NULL),
           COALESCE(jsonb_agg(r ORDER BY ord) FILTER (WHERE NULLIF(r->>'debtor_id','') IS NULL), '[]'::jsonb),
           COALESCE(sum((r->>'amount')::numeric) FILTER (WHERE NULLIF(r->>'debtor_id','') IS NOT NULL), 0)
      INTO v_debts, p_rows, v_debt_sum
      FROM jsonb_array_elements(p_rows) WITH ORDINALITY AS t(r, ord);
    IF v_debts IS NOT NULL THEN
      IF v_d.kind <> 'expense' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'В долг относится только трата; выдачу проведите через «Счета → Должники»');
      END IF;
      IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_debts) r WHERE COALESCE((r->>'amount')::numeric, 0) <= 0) THEN
        RETURN jsonb_build_object('ok', false, 'error', 'В разбивке есть строка с нулевой или отрицательной суммой');
      END IF;
      IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_debts) r
                  WHERE NOT EXISTS (SELECT 1 FROM vaishnavas v WHERE v.id = (r->>'debtor_id')::uuid AND NOT COALESCE(v.is_deleted, false))) THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Человек, взявший в долг, не найден в справочнике');
      END IF;
    END IF;

$x$);
    s := pg_temp.patch(s, 'IF round(v_sum, 2) <> round(v_d.amount, 2) THEN', E'v_sum := v_sum + v_debt_sum;\n    IF round(v_sum, 2) <> round(v_d.amount, 2) THEN');
    s := pg_temp.patch(s, 'v_suppress := v_has_dept OR', 'v_suppress := v_debts IS NOT NULL OR v_has_dept OR');
    s := pg_temp.patch(s, 'IF v_has_dept THEN v_bal_before', 'IF v_has_dept OR v_debts IS NOT NULL THEN v_bal_before');
    s := pg_temp.patch(s, E'    ELSE\n      IF v_d.target_department_id IS NULL THEN\n',
$x$      -- 1022: в долг — перевод на «Должники» с именем; в чат имя не пишем
      FOR v_grp IN
        SELECT (r->>'debtor_id')::uuid AS person, (r->>'amount')::numeric AS total, ord
          FROM jsonb_array_elements(COALESCE(v_debts, '[]'::jsonb)) WITH ORDINALITY AS t(r, ord) ORDER BY ord
      LOOP
        v_seq := v_seq + 1;
        v_op := fin_private_child_uuid(v_d.id, 'chat-debt-' || v_grp.ord::text);
        v_res := fin_create_transfer(jsonb_build_object(
          'request_id', v_op,
          'occurred_on', COALESCE(v_d.occurred_on, v_d.created_at::date),
          'source_account_id', v_acc, 'target_account_id', fin_private_debtors_account(v_d.currency),
          'source_amount', v_grp.total, 'target_amount', v_grp.total,
          'target_holder_person_id', v_grp.person,
          'comment', format('В долг: %s — %s%s', fin_private_person_name(v_grp.person), btrim(v_d.purpose), v_chat_note)));
        IF NOT COALESCE((v_res->>'ok')::boolean, false) THEN
          RAISE EXCEPTION 'chat_post_failed'
            USING DETAIL = COALESCE(v_res#>>'{error,message}', 'не удалось записать долг');
        END IF;
        v_main := COALESCE(v_main, v_op);
        INSERT INTO tg_draft_operations (draft_id, operation_id, role, seq)
        VALUES (v_d.id, v_op, 'transfer', v_seq) ON CONFLICT DO NOTHING;
        IF v_holder IS NOT NULL THEN
          UPDATE fin_postings SET holder_person_id = v_holder
           WHERE operation_id = v_op AND account_id = v_acc AND direction = 'out';
        END IF;
        v_summary := v_summary || format(E'\n• В долг — %s', fin_fmt_money(v_grp.total, v_d.currency));
      END LOOP;

    ELSE
      IF v_d.target_department_id IS NULL THEN
$x$);
    s := pg_temp.patch(s, E'    IF v_has_dept THEN\n      PERFORM tg_send_chat(', E'    IF v_has_dept OR v_debts IS NOT NULL THEN\n      PERFORM tg_send_chat(');
    s := pg_temp.patch(s, $x$|| E'\nОтнесено на департаменты:' || v_summary$x$,
                          $x$|| CASE WHEN v_debts IS NULL THEN E'\nОтнесено на департаменты:' ELSE E'\nОтнесено:' END || v_summary$x$);
    EXECUTE s;
  END IF;
END $do$;

-- Служебная строка «Должники» нужной валюты (заводится при первом долге)
CREATE OR REPLACE FUNCTION fin_private_debtors_account(p_currency text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_id uuid;
BEGIN
  SELECT id INTO v_id FROM fin_accounts WHERE is_debtors AND currency_code = p_currency;
  IF v_id IS NULL THEN
    INSERT INTO fin_accounts (name, kind, reconciliation_mode, currency_code, group_name, is_active, is_debtors, created_by)
    VALUES ('Должники (' || COALESCE((SELECT symbol FROM fin_currencies WHERE code = p_currency), p_currency) || ')',
            'custodial', 'statement', p_currency, 'Должники', true, true, fin_actor())
    ON CONFLICT (currency_code) WHERE is_debtors DO NOTHING RETURNING id INTO v_id;
    IF v_id IS NULL THEN
      SELECT id INTO v_id FROM fin_accounts WHERE is_debtors AND currency_code = p_currency;
    END IF;
  END IF;
  RETURN v_id;
END $f$;

-- Выдать в долг / принять возврат без заявки из чата
CREATE OR REPLACE FUNCTION fin_debtor_move(payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE
  v_req uuid; v_person uuid; v_acc fin_accounts%ROWTYPE; v_debt uuid; v_amount numeric; v_left numeric;
  v_return boolean; v_name text; v_comment text; v_detail text;
BEGIN
  IF NOT fin_is_admin(fin_actor()) THEN
    RAISE EXCEPTION 'forbidden' USING DETAIL = 'Долги ведёт администратор финансов';
  END IF;
  PERFORM fin_private_assert_keys(payload, ARRAY['request_id', 'kind', 'person_id', 'account_id', 'amount', 'occurred_on', 'comment']);
  v_req    := fin_private_get_uuid(payload, 'request_id', true);
  v_person := fin_private_get_uuid(payload, 'person_id', true);
  v_amount := fin_private_get_money(payload, 'amount', true);
  IF payload->>'kind' NOT IN ('lend', 'return') OR payload->>'kind' IS NULL THEN
    RAISE EXCEPTION 'invalid_payload' USING DETAIL = 'kind: lend | return';
  END IF;
  v_return := payload->>'kind' = 'return';
  v_name := fin_private_person_name(v_person);
  IF v_name IS NULL THEN RAISE EXCEPTION 'invalid_payload' USING DETAIL = 'Человек не найден в справочнике'; END IF;
  SELECT * INTO v_acc FROM fin_accounts WHERE id = fin_private_get_uuid(payload, 'account_id', true);
  IF v_acc.id IS NULL OR v_acc.is_debtors THEN RAISE EXCEPTION 'account_not_found' USING DETAIL = 'Выберите кассу или счёт'; END IF;
  v_debt := fin_private_debtors_account(v_acc.currency_code);

  -- вернуть больше долга нельзя; повтор той же заявки после обрыва связи не проверяем
  IF v_return AND NOT EXISTS (SELECT 1 FROM fin_operations WHERE id = v_req) THEN
    PERFORM 1 FROM fin_accounts WHERE id = v_debt FOR UPDATE;
    SELECT COALESCE(sum(CASE direction WHEN 'in' THEN amount ELSE -amount END), 0) INTO v_left
      FROM fin_postings WHERE account_id = v_debt AND holder_person_id = v_person;
    IF v_amount > v_left THEN
      RAISE EXCEPTION 'invalid_payload' USING DETAIL = format('Долг — %s, вернуть больше нельзя', fin_fmt_money(v_left, v_acc.currency_code));
    END IF;
  END IF;

  v_comment := NULLIF(btrim(COALESCE(payload->>'comment', '')), '');
  RETURN fin_create_transfer(jsonb_build_object(
    'request_id', v_req, 'occurred_on', payload->>'occurred_on',
    'source_account_id', CASE WHEN v_return THEN v_debt ELSE v_acc.id END,
    'target_account_id', CASE WHEN v_return THEN v_acc.id ELSE v_debt END,
    'source_amount', v_amount,
    'comment', CASE WHEN v_return THEN 'Возврат долга: ' ELSE 'В долг: ' END || v_name || COALESCE(' — ' || v_comment, ''))
    || jsonb_build_object(CASE WHEN v_return THEN 'source_holder_person_id' ELSE 'target_holder_person_id' END, v_person));
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
  RETURN jsonb_build_object('ok', false, 'error', jsonb_build_object(
    'code', CASE WHEN SQLERRM ~ '^[a-z_]{3,60}$' THEN SQLERRM ELSE 'internal_error' END,
    'message', COALESCE(NULLIF(v_detail, ''), SQLERRM)));
END $f$;

-- Движение по долгам: всех или одного человека; остаток страница складывает сама
CREATE OR REPLACE FUNCTION fin_debtors(p_person uuid DEFAULT NULL)
RETURNS TABLE (operation_id uuid, person_id uuid, person_name text, currency_code text, amount numeric,
               occurred_on date, comment text, account_name text, is_reversed boolean, is_reversal boolean, ledger_seq bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
BEGIN
  IF NOT fin_can_read_all(auth.uid()) THEN RAISE EXCEPTION 'forbidden'; END IF;
  RETURN QUERY
  SELECT o.id, p.holder_person_id, fin_private_person_name(p.holder_person_id), p.currency_code,
         CASE p.direction WHEN 'in' THEN p.amount ELSE -p.amount END,
         o.occurred_on, COALESCE(o.comment, o.reason),
         (SELECT a2.name FROM fin_postings p2 JOIN fin_accounts a2 ON a2.id = p2.account_id
           WHERE p2.operation_id = o.id AND p2.id <> p.id LIMIT 1),
         o.is_reversed, o.type = 'reversal', p.ledger_seq
    FROM fin_postings p
    JOIN fin_accounts a ON a.id = p.account_id AND a.is_debtors
    JOIN fin_operations o ON o.id = p.operation_id
   WHERE p_person IS NULL OR p.holder_person_id = p_person
   ORDER BY o.occurred_on, p.ledger_seq;
END $f$;

-- У кого из людей есть невозвращённый долг — без сумм, для предупреждения при выезде
CREATE OR REPLACE FUNCTION fin_has_loan(p_people uuid[]) RETURNS SETOF uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
BEGIN
  IF NOT is_staff(auth.uid()) THEN RAISE EXCEPTION 'forbidden'; END IF;
  RETURN QUERY
  SELECT DISTINCT x.person FROM (
    SELECT p.holder_person_id AS person FROM fin_postings p
      JOIN fin_accounts a ON a.id = p.account_id AND a.is_debtors
     WHERE p.holder_person_id = ANY (p_people)
     GROUP BY p.holder_person_id, p.account_id
    HAVING sum(CASE p.direction WHEN 'in' THEN p.amount ELSE -p.amount END) > 0) x;
END $f$;

REVOKE ALL ON FUNCTION fin_private_debtors_account(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION fin_debtor_move(jsonb), fin_debtors(uuid), fin_has_loan(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION fin_debtor_move(jsonb), fin_debtors(uuid), fin_has_loan(uuid[]) TO authenticated;
