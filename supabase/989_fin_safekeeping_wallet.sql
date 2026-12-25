-- 989: Деньги на хранении — кошелёк человека (ВГ 25.12.2026)
-- Было: конверт = хозяин + одна валюта. Стало: один кошелёк на человека, внутри —
-- своё движение в любых валютах, обмен с курсом и у кого из держателей лежат деньги.
-- С ДДС ШРСК не пересекается; операция в ДДС — только при «Передать в ШРСК» (to_shrsk).
-- Хозяин — карточка из справочника (vaishnava_id), без карточки — имя текстом.
-- Новые виды движения (одна строка = обе стороны, отменяются вместе):
--   exchange — обмен: ушло amount/currency_code, пришло amount_to/currency_to
--   handover — пачка перешла от одного держателя к другому: holder_id → holder_to

ALTER TABLE fin_safekeeping
    ADD COLUMN IF NOT EXISTS vaishnava_id uuid REFERENCES vaishnavas(id),
    ALTER COLUMN currency_code DROP NOT NULL;
COMMENT ON COLUMN fin_safekeeping.currency_code IS 'Не используется с 989: валюта — у движения';

ALTER TABLE fin_safekeeping_moves
    ADD COLUMN IF NOT EXISTS currency_code text REFERENCES fin_currencies(code),
    ADD COLUMN IF NOT EXISTS holder_id uuid REFERENCES vaishnavas(id),   -- у кого лежат
    ADD COLUMN IF NOT EXISTS amount_to numeric(14,2) CHECK (amount_to > 0),
    ADD COLUMN IF NOT EXISTS currency_to text,
    ADD COLUMN IF NOT EXISTS holder_to uuid REFERENCES vaishnavas(id);

UPDATE fin_safekeeping_moves m
   SET currency_code = s.currency_code,
       holder_id = (SELECT v.id FROM vaishnavas v WHERE v.user_id = m.created_by LIMIT 1)
  FROM fin_safekeeping s
 WHERE s.id = m.safekeeping_id AND m.currency_code IS NULL;

ALTER TABLE fin_safekeeping_moves
    ALTER COLUMN currency_code SET NOT NULL,
    ALTER COLUMN holder_id SET NOT NULL,
    DROP CONSTRAINT IF EXISTS fin_safekeeping_moves_kind_check,
    ADD CONSTRAINT fin_safekeeping_moves_kind_check
        CHECK (kind IN ('in', 'return', 'spent', 'to_shrsk', 'exchange', 'handover')),
    ADD CONSTRAINT fin_safekeeping_moves_pair_check CHECK (
        CASE WHEN kind IN ('exchange', 'handover')
             THEN amount_to IS NOT NULL AND currency_to IS NOT NULL AND holder_to IS NOT NULL
             ELSE amount_to IS NULL AND currency_to IS NULL AND holder_to IS NULL END);

-- Стороны движений со знаком: из них считаются все остатки
CREATE OR REPLACE VIEW fin_v_safekeeping_legs WITH (security_invoker = true) AS
SELECT id AS move_id, safekeeping_id, occurred_on, kind, cancelled_at, currency_code, holder_id,
       CASE WHEN kind = 'in' THEN amount ELSE -amount END AS amount
  FROM fin_safekeeping_moves
UNION ALL
SELECT id, safekeeping_id, occurred_on, kind, cancelled_at, currency_to, holder_to, amount_to
  FROM fin_safekeeping_moves WHERE amount_to IS NOT NULL;
REVOKE ALL ON fin_v_safekeeping_legs FROM anon;
GRANT SELECT ON fin_v_safekeeping_legs TO authenticated;

-- Остатки: строка на кошелёк × валюту × держателя
CREATE OR REPLACE VIEW fin_v_safekeeping WITH (security_invoker = true) AS
SELECT s.id, s.owner_name, l.currency_code, s.purpose, s.created_at,
       COALESCE(sum(l.amount) FILTER (WHERE l.cancelled_at IS NULL), 0) AS balance,
       min(l.occurred_on) FILTER (WHERE l.kind = 'in' AND l.cancelled_at IS NULL) AS since,
       max(l.occurred_on) FILTER (WHERE l.cancelled_at IS NULL) AS last_move_on,
       l.holder_id, s.vaishnava_id
  FROM fin_safekeeping s
  LEFT JOIN fin_v_safekeeping_legs l ON l.safekeeping_id = s.id
 GROUP BY s.id, l.currency_code, l.holder_id;

DROP FUNCTION IF EXISTS fin_private_safekeeping_balance(uuid);
CREATE FUNCTION fin_private_safekeeping_balance(p_id uuid, p_currency text, p_holder uuid)
RETURNS numeric LANGUAGE sql STABLE SET search_path = public AS $$
    SELECT COALESCE(sum(amount), 0) FROM fin_v_safekeeping_legs
     WHERE safekeeping_id = p_id AND currency_code = p_currency AND holder_id = p_holder
       AND cancelled_at IS NULL;
$$;

-- Держатель: указанный или сам пользователь; принимать к себе может только суперпользователь
CREATE OR REPLACE FUNCTION fin_private_safekeeping_holder(p_holder uuid)
RETURNS uuid LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE v_id uuid;
BEGIN
    SELECT id INTO v_id FROM vaishnavas
     WHERE is_superuser AND user_id IS NOT NULL AND NOT COALESCE(is_deleted, false)
       AND CASE WHEN p_holder IS NULL THEN user_id = auth.uid() ELSE id = p_holder END
     LIMIT 1;
    IF v_id IS NULL THEN RAISE EXCEPTION 'Выберите, у кого лежат деньги'; END IF;
    RETURN v_id;
END $$;

-- Принять. Кошелёк: указанный, иначе — этого человека (карточка или то же имя), иначе новый
DROP FUNCTION IF EXISTS fin_safekeeping_receive(uuid, text, text, text, numeric, date, text);
CREATE FUNCTION fin_safekeeping_receive(
    p_safekeeping_id uuid, p_owner_name text, p_currency text, p_purpose text,
    p_amount numeric, p_on date, p_comment text,
    p_vaishnava_id uuid DEFAULT NULL, p_holder_id uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_id uuid := p_safekeeping_id;
    v_holder uuid;
    v_name text;
    v_comment text := NULLIF(trim(p_comment), '');
BEGIN
    IF NOT is_superuser(auth.uid()) THEN
        RAISE EXCEPTION 'Принимать на хранение может только суперпользователь';
    END IF;
    IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'Сумма должна быть больше нуля'; END IF;
    IF p_on IS NULL OR p_on > CURRENT_DATE + 1 THEN RAISE EXCEPTION 'Проверьте дату'; END IF;
    IF p_currency IS NULL THEN RAISE EXCEPTION 'Выберите валюту'; END IF;
    v_holder := fin_private_safekeeping_holder(p_holder_id);

    IF v_id IS NULL THEN
        v_name := COALESCE(fin_private_person_name(p_vaishnava_id), NULLIF(trim(p_owner_name), ''));
        IF v_name IS NULL THEN RAISE EXCEPTION 'Укажите, чьи деньги'; END IF;
        SELECT id INTO v_id FROM fin_safekeeping
         WHERE CASE WHEN p_vaishnava_id IS NOT NULL THEN vaishnava_id = p_vaishnava_id
                    ELSE lower(owner_name) = lower(v_name) END
         ORDER BY created_at LIMIT 1;
        IF v_id IS NULL THEN
            INSERT INTO fin_safekeeping (owner_name, vaishnava_id, purpose)
            VALUES (v_name, p_vaishnava_id, NULLIF(trim(p_purpose), ''))
            RETURNING id INTO v_id;
        ELSE
            v_comment := NULLIF(concat_ws('; ', NULLIF(trim(p_purpose), ''), v_comment), '');
        END IF;
    ELSIF NOT EXISTS (SELECT 1 FROM fin_safekeeping WHERE id = v_id) THEN
        RAISE EXCEPTION 'Кошелёк не найден';
    END IF;
    INSERT INTO fin_safekeeping_moves (safekeeping_id, occurred_on, kind, amount, currency_code, holder_id, comment)
    VALUES (v_id, p_on, 'in', p_amount, p_currency, v_holder, v_comment);
    RETURN v_id;
END $$;

-- Всё, что уменьшает пачку: return | spent | to_shrsk | exchange | handover
DROP FUNCTION IF EXISTS fin_safekeeping_issue(uuid, text, numeric, date, text, uuid, uuid, uuid);
CREATE FUNCTION fin_safekeeping_issue(
    p_safekeeping_id uuid, p_kind text, p_amount numeric, p_on date, p_comment text,
    p_target_account_id uuid DEFAULT NULL, p_debt_account_id uuid DEFAULT NULL,
    p_category_id uuid DEFAULT NULL,
    p_currency text DEFAULT NULL, p_holder_id uuid DEFAULT NULL,
    p_amount_to numeric DEFAULT NULL, p_currency_to text DEFAULT NULL, p_holder_to uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_sk fin_safekeeping%ROWTYPE;
    v_cur text := p_currency;
    v_holder uuid := p_holder_id;
    v_amount_to numeric; v_cur_to text; v_holder_to uuid;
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
    IF p_kind IS NULL OR p_kind NOT IN ('return', 'spent', 'to_shrsk', 'exchange', 'handover') THEN
        RAISE EXCEPTION 'Неизвестный вид движения';
    END IF;
    IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'Сумма должна быть больше нуля'; END IF;
    IF p_on IS NULL OR p_on > CURRENT_DATE + 1 THEN RAISE EXCEPTION 'Проверьте дату'; END IF;
    IF p_kind = 'spent' AND NULLIF(trim(p_comment), '') IS NULL THEN
        RAISE EXCEPTION 'Напишите, на что потрачено';
    END IF;

    SELECT * INTO v_sk FROM fin_safekeeping WHERE id = p_safekeeping_id FOR UPDATE;
    IF v_sk.id IS NULL THEN RAISE EXCEPTION 'Кошелёк не найден'; END IF;
    -- Валюта и держатель не указаны — годится, только если пачка одна
    IF v_cur IS NULL OR v_holder IS NULL THEN
        IF (SELECT count(*) FROM fin_v_safekeeping WHERE id = v_sk.id AND balance > 0) <> 1 THEN
            RAISE EXCEPTION 'Выберите валюту и у кого лежат деньги (обновите страницу)';
        END IF;
        SELECT currency_code, holder_id INTO v_cur, v_holder
          FROM fin_v_safekeeping WHERE id = v_sk.id AND balance > 0;
    END IF;
    v_bal := fin_private_safekeeping_balance(v_sk.id, v_cur, v_holder);
    IF p_amount > v_bal THEN
        RAISE EXCEPTION 'На хранении только % %', v_bal, v_cur;
    END IF;

    IF p_kind = 'exchange' THEN
        IF p_amount_to IS NULL OR p_amount_to <= 0 THEN RAISE EXCEPTION 'Напишите, сколько получили'; END IF;
        IF p_currency_to IS NULL OR p_currency_to = v_cur
           OR NOT EXISTS (SELECT 1 FROM fin_currencies WHERE code = p_currency_to) THEN
            RAISE EXCEPTION 'Выберите другую валюту, на которую обменяли';
        END IF;
        v_amount_to := p_amount_to; v_cur_to := p_currency_to; v_holder_to := v_holder;
    ELSIF p_kind = 'handover' THEN
        IF p_holder_to IS NULL OR p_holder_to = v_holder THEN RAISE EXCEPTION 'Выберите, кому передали'; END IF;
        v_amount_to := p_amount; v_cur_to := v_cur;
        v_holder_to := fin_private_safekeeping_holder(p_holder_to);
    ELSIF p_kind = 'to_shrsk' THEN
        SELECT * INTO v_acc FROM fin_accounts WHERE id = p_target_account_id;
        IF v_acc.id IS NULL OR v_acc.kind <> 'real' OR NOT v_acc.is_active THEN
            RAISE EXCEPTION 'Выберите счёт ШРСК, куда легли деньги';
        END IF;
        IF v_acc.currency_code <> v_cur THEN
            RAISE EXCEPTION 'Валюта счёта ШРСК должна совпадать с валютой хранения';
        END IF;
        v_text := 'С хранения: ' || v_sk.owner_name
            || COALESCE(' (' || v_sk.purpose || ')', '')
            || COALESCE(' — ' || NULLIF(trim(p_comment), ''), '');
        v_op := gen_random_uuid();
        IF p_debt_account_id IS NOT NULL THEN
            SELECT * INTO v_debt FROM fin_accounts WHERE id = p_debt_account_id;
            IF v_debt.id IS NULL OR v_debt.kind <> 'custodial' OR v_debt.currency_code <> v_cur THEN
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

    INSERT INTO fin_safekeeping_moves (safekeeping_id, occurred_on, kind, amount, currency_code, holder_id,
                                       amount_to, currency_to, holder_to, comment, operation_id)
    VALUES (v_sk.id, p_on, p_kind, p_amount, v_cur, v_holder,
            v_amount_to, v_cur_to, v_holder_to, NULLIF(trim(p_comment), ''), v_op);
    RETURN jsonb_build_object('ok', true, 'operation_id', v_op,
                              'warnings', COALESCE(v_res->'warnings', '[]'::jsonb));
END $$;

-- Отменить движение целиком. Операция в ДДС, если была, сторнируется.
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
    PERFORM 1 FROM fin_safekeeping
      WHERE id = (SELECT safekeeping_id FROM fin_safekeeping_moves WHERE id = p_move_id) FOR UPDATE;
    SELECT * INTO v_m FROM fin_safekeeping_moves WHERE id = p_move_id FOR UPDATE;
    IF v_m.id IS NULL OR v_m.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'Движение не найдено или уже отменено'; END IF;
    -- Пришедшее этим движением могли уже потратить — отмена не должна увести остаток в минус
    IF EXISTS (SELECT 1 FROM fin_v_safekeeping_legs l
                WHERE l.move_id = v_m.id AND l.amount > 0
                  AND fin_private_safekeeping_balance(v_m.safekeeping_id, l.currency_code, l.holder_id) < l.amount) THEN
        RAISE EXCEPTION 'Эти деньги уже пошли дальше — сначала отмените более поздние движения';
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

-- Поправить хозяина (карточка или имя) и заметку
DROP FUNCTION IF EXISTS fin_safekeeping_update(uuid, text, text);
CREATE FUNCTION fin_safekeeping_update(p_id uuid, p_owner_name text, p_purpose text, p_vaishnava_id uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_name text := COALESCE(fin_private_person_name(p_vaishnava_id), NULLIF(trim(p_owner_name), ''));
BEGIN
    IF NOT is_superuser(auth.uid()) THEN RAISE EXCEPTION 'Только суперпользователь'; END IF;
    IF v_name IS NULL THEN RAISE EXCEPTION 'Укажите, чьи деньги'; END IF;
    IF EXISTS (SELECT 1 FROM fin_safekeeping WHERE vaishnava_id = p_vaishnava_id AND id <> p_id) THEN
        RAISE EXCEPTION 'У этого человека уже есть кошелёк';
    END IF;
    UPDATE fin_safekeeping SET owner_name = v_name, vaishnava_id = p_vaishnava_id, purpose = NULLIF(trim(p_purpose), '')
     WHERE id = p_id;
END $$;

REVOKE EXECUTE ON FUNCTION fin_private_safekeeping_balance(uuid, text, uuid),
    fin_private_safekeeping_holder(uuid),
    fin_safekeeping_receive(uuid, text, text, text, numeric, date, text, uuid, uuid),
    fin_safekeeping_issue(uuid, text, numeric, date, text, uuid, uuid, uuid, text, uuid, numeric, text, uuid),
    fin_safekeeping_update(uuid, text, text, uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION fin_private_safekeeping_balance(uuid, text, uuid),
    fin_private_safekeeping_holder(uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION
    fin_safekeeping_receive(uuid, text, text, text, numeric, date, text, uuid, uuid),
    fin_safekeeping_issue(uuid, text, numeric, date, text, uuid, uuid, uuid, text, uuid, numeric, text, uuid),
    fin_safekeeping_update(uuid, text, text, uuid) TO authenticated;
