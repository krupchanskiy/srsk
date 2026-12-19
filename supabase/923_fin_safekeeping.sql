-- 923: Деньги на хранении (ВГ 19.12.2026)
-- Чужие деньги, которые ШРСК держит у себя: отдельная подписанная пачка в сейфе.
-- Это НЕ деньги ШРСК: не попадают в остатки счетов, «Итоги» и аналитику.
-- Поэтому учёт — отдельным журналом, а не счётом ДДС.
-- Конверт = хозяин + валюта + «на что». Движения:
--   in        — приняли на хранение
--   return    — вернули хозяину
--   spent     — потратили по поручению хозяина (его деньги, не расход ШРСК)
--   to_shrsk  — передали в ШРСК: в долг (перевод с долгового счёта хозяина)
--               или как приход ШРСК (статья прихода) — тогда в ДДС создаётся операция
-- Принимать и выдавать — только суперпользователи.

CREATE TABLE IF NOT EXISTS fin_safekeeping (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_name text NOT NULL CHECK (length(trim(owner_name)) > 0),
    currency_code text NOT NULL REFERENCES fin_currencies(code),
    purpose text,
    created_by uuid DEFAULT auth.uid(),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS fin_safekeeping_moves (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    safekeeping_id uuid NOT NULL REFERENCES fin_safekeeping(id),
    occurred_on date NOT NULL,
    kind text NOT NULL CHECK (kind IN ('in', 'return', 'spent', 'to_shrsk')),
    amount numeric(14,2) NOT NULL CHECK (amount > 0),
    comment text,
    operation_id uuid REFERENCES fin_operations(id),
    created_by uuid DEFAULT auth.uid(),
    created_at timestamptz NOT NULL DEFAULT now(),
    cancelled_at timestamptz,
    cancelled_by uuid,
    cancel_reason text
);
CREATE INDEX IF NOT EXISTS fin_safekeeping_moves_sk_idx ON fin_safekeeping_moves(safekeeping_id);

ALTER TABLE fin_safekeeping ENABLE ROW LEVEL SECURITY;
ALTER TABLE fin_safekeeping_moves ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS fin_safekeeping_read ON fin_safekeeping;
CREATE POLICY fin_safekeeping_read ON fin_safekeeping FOR SELECT TO authenticated
    USING (is_superuser(auth.uid()));
DROP POLICY IF EXISTS fin_safekeeping_moves_read ON fin_safekeeping_moves;
CREATE POLICY fin_safekeeping_moves_read ON fin_safekeeping_moves FOR SELECT TO authenticated
    USING (is_superuser(auth.uid()));
-- Пишут только функции ниже
REVOKE INSERT, UPDATE, DELETE ON fin_safekeeping, fin_safekeeping_moves FROM anon, authenticated;

-- Остаток конверта (отменённые движения не считаются)
CREATE OR REPLACE FUNCTION fin_private_safekeeping_balance(p_id uuid)
RETURNS numeric LANGUAGE sql STABLE SET search_path = public AS $$
    SELECT COALESCE(sum(CASE WHEN kind = 'in' THEN amount ELSE -amount END), 0)
      FROM fin_safekeeping_moves
     WHERE safekeeping_id = p_id AND cancelled_at IS NULL;
$$;

-- Список конвертов с остатком и датой первого приёма
CREATE OR REPLACE VIEW fin_v_safekeeping WITH (security_invoker = true) AS
SELECT s.id, s.owner_name, s.currency_code, s.purpose, s.created_at,
       COALESCE(sum(CASE WHEN m.kind = 'in' THEN m.amount ELSE -m.amount END)
                FILTER (WHERE m.cancelled_at IS NULL), 0) AS balance,
       min(m.occurred_on) FILTER (WHERE m.kind = 'in' AND m.cancelled_at IS NULL) AS since,
       max(m.occurred_on) FILTER (WHERE m.cancelled_at IS NULL) AS last_move_on
  FROM fin_safekeeping s
  LEFT JOIN fin_safekeeping_moves m ON m.safekeeping_id = s.id
 GROUP BY s.id;
GRANT SELECT ON fin_v_safekeeping TO authenticated;

-- Принять на хранение: новый конверт (owner_name+currency+purpose) или в существующий (safekeeping_id)
CREATE OR REPLACE FUNCTION fin_safekeeping_receive(
    p_safekeeping_id uuid, p_owner_name text, p_currency text, p_purpose text,
    p_amount numeric, p_on date, p_comment text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id uuid := p_safekeeping_id;
BEGIN
    IF NOT is_superuser(auth.uid()) THEN
        RAISE EXCEPTION 'Принимать на хранение может только суперпользователь';
    END IF;
    IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'Сумма должна быть больше нуля'; END IF;
    IF p_on IS NULL OR p_on > CURRENT_DATE + 1 THEN RAISE EXCEPTION 'Проверьте дату'; END IF;
    IF v_id IS NULL THEN
        IF NULLIF(trim(p_owner_name), '') IS NULL THEN RAISE EXCEPTION 'Укажите, чьи деньги'; END IF;
        INSERT INTO fin_safekeeping (owner_name, currency_code, purpose)
        VALUES (trim(p_owner_name), p_currency, NULLIF(trim(p_purpose), ''))
        RETURNING id INTO v_id;
    ELSIF NOT EXISTS (SELECT 1 FROM fin_safekeeping WHERE id = v_id) THEN
        RAISE EXCEPTION 'Конверт не найден';
    END IF;
    INSERT INTO fin_safekeeping_moves (safekeeping_id, occurred_on, kind, amount, comment)
    VALUES (v_id, p_on, 'in', p_amount, NULLIF(trim(p_comment), ''));
    RETURN v_id;
END $$;

-- Выдать из конверта.
-- p_kind: return | spent | to_shrsk.
-- to_shrsk: p_target_account_id — реальный счёт ШРСК, куда легли деньги;
--   p_debt_account_id задан → в долг (перевод долговой счёт хозяина → счёт ШРСК),
--   иначе p_category_id — приход ШРСК по статье.
CREATE OR REPLACE FUNCTION fin_safekeeping_issue(
    p_safekeeping_id uuid, p_kind text, p_amount numeric, p_on date, p_comment text,
    p_target_account_id uuid DEFAULT NULL, p_debt_account_id uuid DEFAULT NULL,
    p_category_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_sk fin_safekeeping%ROWTYPE;
    v_bal numeric;
    v_op uuid;
    v_res jsonb;
    v_acc fin_accounts%ROWTYPE;
    v_debt fin_accounts%ROWTYPE;
    v_text text;
BEGIN
    IF NOT is_superuser(auth.uid()) THEN
        RAISE EXCEPTION 'Выдавать с хранения может только суперпользователь';
    END IF;
    IF p_kind NOT IN ('return', 'spent', 'to_shrsk') THEN RAISE EXCEPTION 'Неизвестный вид выдачи'; END IF;
    IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'Сумма должна быть больше нуля'; END IF;
    IF p_on IS NULL OR p_on > CURRENT_DATE + 1 THEN RAISE EXCEPTION 'Проверьте дату'; END IF;
    IF p_kind = 'spent' AND NULLIF(trim(p_comment), '') IS NULL THEN
        RAISE EXCEPTION 'Напишите, на что потрачено';
    END IF;

    SELECT * INTO v_sk FROM fin_safekeeping WHERE id = p_safekeeping_id FOR UPDATE;
    IF v_sk.id IS NULL THEN RAISE EXCEPTION 'Конверт не найден'; END IF;
    v_bal := fin_private_safekeeping_balance(v_sk.id);
    IF p_amount > v_bal THEN
        RAISE EXCEPTION 'На хранении только % %', v_bal, v_sk.currency_code;
    END IF;

    IF p_kind = 'to_shrsk' THEN
        SELECT * INTO v_acc FROM fin_accounts WHERE id = p_target_account_id;
        IF v_acc.id IS NULL OR v_acc.kind <> 'real' OR NOT v_acc.is_active THEN
            RAISE EXCEPTION 'Выберите счёт ШРСК, куда легли деньги';
        END IF;
        IF v_acc.currency_code <> v_sk.currency_code THEN
            RAISE EXCEPTION 'Валюта счёта ШРСК должна совпадать с валютой хранения';
        END IF;
        v_text := 'С хранения: ' || v_sk.owner_name
            || COALESCE(' (' || v_sk.purpose || ')', '')
            || COALESCE(' — ' || NULLIF(trim(p_comment), ''), '');
        v_op := gen_random_uuid();
        IF p_debt_account_id IS NOT NULL THEN
            SELECT * INTO v_debt FROM fin_accounts WHERE id = p_debt_account_id;
            IF v_debt.id IS NULL OR v_debt.kind <> 'custodial' OR v_debt.currency_code <> v_sk.currency_code THEN
                RAISE EXCEPTION 'Долговой счёт хозяина должен быть подотчётным и в той же валюте';
            END IF;
            v_res := fin_create_transfer(jsonb_build_object(
                'request_id', v_op, 'occurred_on', p_on,
                'source_account_id', v_debt.id, 'target_account_id', v_acc.id,
                'source_amount', p_amount, 'comment', v_text || ' — в долг'));
        ELSE
            IF p_category_id IS NULL THEN RAISE EXCEPTION 'Выберите статью прихода или долговой счёт'; END IF;
            v_res := fin_create_income(jsonb_build_object(
                'request_id', v_op, 'occurred_on', p_on, 'comment', v_text,
                'rows', jsonb_build_array(jsonb_build_object(
                    'id', gen_random_uuid(), 'account_id', v_acc.id,
                    'amount', p_amount, 'category_id', p_category_id))));
        END IF;
        IF NOT COALESCE((v_res->>'ok')::boolean, false) THEN
            RAISE EXCEPTION '%', COALESCE(v_res->'error'->>'message', 'Не удалось провести операцию в ДДС');
        END IF;
    END IF;

    INSERT INTO fin_safekeeping_moves (safekeeping_id, occurred_on, kind, amount, comment, operation_id)
    VALUES (v_sk.id, p_on, p_kind, p_amount, NULLIF(trim(p_comment), ''), v_op);
    RETURN jsonb_build_object('ok', true, 'balance', fin_private_safekeeping_balance(v_sk.id),
                              'operation_id', v_op, 'warnings', COALESCE(v_res->'warnings', '[]'::jsonb));
END $$;

-- Отменить ошибочное движение. Если оно провело операцию в ДДС — она сторнируется.
CREATE OR REPLACE FUNCTION fin_safekeeping_cancel(p_move_id uuid, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_m fin_safekeeping_moves%ROWTYPE;
    v_res jsonb;
BEGIN
    IF NOT is_superuser(auth.uid()) THEN
        RAISE EXCEPTION 'Отменять может только суперпользователь';
    END IF;
    IF NULLIF(trim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'Напишите причину отмены'; END IF;
    SELECT * INTO v_m FROM fin_safekeeping_moves WHERE id = p_move_id FOR UPDATE;
    IF v_m.id IS NULL OR v_m.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'Движение не найдено или уже отменено'; END IF;
    -- Отмена приёма не должна увести конверт в минус
    IF v_m.kind = 'in' AND fin_private_safekeeping_balance(v_m.safekeeping_id) - v_m.amount < 0 THEN
        RAISE EXCEPTION 'Из этих денег уже выдавали — сначала отмените выдачу';
    END IF;
    IF v_m.operation_id IS NOT NULL
       AND NOT (SELECT is_reversed FROM fin_operations WHERE id = v_m.operation_id) THEN
        v_res := fin_create_reversal(jsonb_build_object(
            'request_id', gen_random_uuid(), 'original_operation_id', v_m.operation_id,
            'reason', 'Отмена выдачи с хранения: ' || trim(p_reason)));
        IF NOT COALESCE((v_res->>'ok')::boolean, false) THEN
            RAISE EXCEPTION '%', COALESCE(v_res->'error'->>'message', 'Не удалось сторнировать операцию в ДДС');
        END IF;
    END IF;
    UPDATE fin_safekeeping_moves
       SET cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = trim(p_reason)
     WHERE id = v_m.id;
END $$;

-- Поправить «чьи» и «на что»
CREATE OR REPLACE FUNCTION fin_safekeeping_update(p_id uuid, p_owner_name text, p_purpose text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF NOT is_superuser(auth.uid()) THEN RAISE EXCEPTION 'Только суперпользователь'; END IF;
    IF NULLIF(trim(p_owner_name), '') IS NULL THEN RAISE EXCEPTION 'Укажите, чьи деньги'; END IF;
    UPDATE fin_safekeeping SET owner_name = trim(p_owner_name), purpose = NULLIF(trim(p_purpose), '')
     WHERE id = p_id;
END $$;

REVOKE EXECUTE ON FUNCTION fin_private_safekeeping_balance(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION fin_safekeeping_receive(uuid, text, text, text, numeric, date, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION fin_safekeeping_issue(uuid, text, numeric, date, text, uuid, uuid, uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION fin_safekeeping_cancel(uuid, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION fin_safekeeping_update(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION fin_safekeeping_receive(uuid, text, text, text, numeric, date, text),
    fin_safekeeping_issue(uuid, text, numeric, date, text, uuid, uuid, uuid),
    fin_safekeeping_cancel(uuid, text), fin_safekeeping_update(uuid, text, text) TO authenticated;
