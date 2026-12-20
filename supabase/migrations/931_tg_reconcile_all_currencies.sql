-- 931: сверка всех валют по очереди и «По учёту должно быть» сразу (ВГ 20.12).
-- «🧮 Сверить» ведёт по всем валютам департамента, где у человека было движение:
-- ₹ → «Готово» → ₽ → … В конце одно сообщение-итог. «⏭ Пропустить» — валюту не сверяли.
-- Сумма по учёту видна сразу (учёт − заявки, ждущие проведения).
-- Учёт в минусе (департамент тратил свои, ШРСК должен ему) — на руках должно быть 0,
-- сошлось при 0, в тексте «ШРСК должен департаменту N».

ALTER TABLE tg_reconcile_waits
  ADD COLUMN IF NOT EXISTS queue text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS results jsonb NOT NULL DEFAULT '[]';

CREATE OR REPLACE FUNCTION public.tg_currency_label(p_cur text)
 RETURNS text LANGUAGE sql IMMUTABLE
AS $$
  SELECT CASE p_cur WHEN 'INR' THEN 'рупии (₹)' WHEN 'RUB' THEN 'рубли (₽)'
                    WHEN 'USD' THEN 'доллары ($)' WHEN 'EUR' THEN 'евро (€)' ELSE p_cur END;
$$;

-- Учёт по счёту сверки: на руках по проводкам, ждущие заявки, должно быть
CREATE OR REPLACE FUNCTION public.tg_reconcile_book(p_account uuid, p_person uuid)
 RETURNS TABLE(book numeric, pending numeric, expected numeric)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_acc fin_accounts%ROWTYPE; v_shared boolean;
BEGIN
  SELECT * INTO v_acc FROM fin_accounts WHERE id = p_account;
  v_shared := tg_dept_is_shared(v_acc.department_id);
  SELECT COALESCE(sum(CASE direction WHEN 'in' THEN amount ELSE -amount END), 0) INTO book
    FROM fin_postings WHERE account_id = p_account
     AND holder_person_id IS NOT DISTINCT FROM CASE WHEN v_shared THEN NULL ELSE p_person END AND NOT other_dept_spend;
  SELECT COALESCE(sum(amount), 0) INTO pending FROM tg_drafts
   WHERE department_id = v_acc.department_id AND (v_shared OR author_vaishnava_id = p_person) AND status = 'pending'
     AND COALESCE(currency, 'INR') = v_acc.currency_code;
  expected := book - pending;
  RETURN NEXT;
END;
$function$;

-- Начало сверки: очередь из всех валют с движением у человека (₹, ₽, $, € …)
CREATE OR REPLACE FUNCTION public.tg_reconcile_start(p_chat bigint, p_tg_user bigint, p_person uuid, p_currency text)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_dept uuid; v_who uuid; v_shared boolean; v_curs text[]; v_acc uuid;
BEGIN
  SELECT vaishnava_id INTO v_who FROM tg_user_links WHERE tg_user_id = p_tg_user;
  SELECT department_id INTO v_dept FROM tg_chat_links WHERE chat_id = p_chat AND is_active LIMIT 1;
  v_shared := tg_dept_is_shared(v_dept);
  IF v_who IS NOT NULL AND v_shared THEN p_person := v_who; END IF;  -- 916
  IF v_who IS DISTINCT FROM p_person THEN RETURN jsonb_build_object('ok', false, 'error', 'not_owner'); END IF;

  SELECT array_agg(ac.currency_code ORDER BY CASE ac.currency_code WHEN 'INR' THEN 1 WHEN 'RUB' THEN 2 WHEN 'USD' THEN 3 WHEN 'EUR' THEN 4 ELSE 5 END, ac.currency_code)
    INTO v_curs
    FROM fin_accounts ac
   WHERE ac.department_id = v_dept AND ac.kind = 'custodial' AND ac.is_active
     AND (ac.currency_code = p_currency
          OR EXISTS (SELECT 1 FROM fin_postings p WHERE p.account_id = ac.id
                      AND (v_shared OR p.holder_person_id = p_person)));
  IF v_curs IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_account'); END IF;

  SELECT id INTO v_acc FROM fin_accounts
   WHERE department_id = v_dept AND kind = 'custodial' AND is_active AND currency_code = v_curs[1] LIMIT 1;
  INSERT INTO tg_reconcile_waits (chat_id, tg_user_id, person_id, account_id, queue)
  VALUES (p_chat, p_tg_user, p_person, v_acc, v_curs[2:])
  ON CONFLICT (chat_id, tg_user_id) DO UPDATE
    SET person_id = EXCLUDED.person_id, account_id = EXCLUDED.account_id, prompt_message_id = NULL,
        created_at = now(), typed = '', queue = EXCLUDED.queue, results = '[]';
  RETURN jsonb_build_object('ok', true);
END;
$function$;

-- Что показать в сообщении сверки сейчас
CREATE OR REPLACE FUNCTION public.tg_reconcile_view(p_chat bigint, p_tg_user bigint)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE w tg_reconcile_waits%ROWTYPE; v_cur text; v_dept text; b record;
BEGIN
  SELECT * INTO w FROM tg_reconcile_waits WHERE chat_id = p_chat AND tg_user_id = p_tg_user;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT ac.currency_code, d.name INTO v_cur, v_dept
    FROM fin_accounts ac JOIN fin_departments d ON d.id = ac.department_id WHERE ac.id = w.account_id;
  SELECT * INTO b FROM tg_reconcile_book(w.account_id, w.person_id);
  RETURN jsonb_build_object(
    'department', v_dept, 'person_name', tg_person_name(w.person_id),
    'currency', v_cur, 'currency_label', tg_currency_label(v_cur),
    'step', jsonb_array_length(w.results) + 1,
    'steps', jsonb_array_length(w.results) + 1 + COALESCE(array_length(w.queue, 1), 0),
    'next_label', CASE WHEN array_length(w.queue, 1) > 0 THEN tg_currency_label(w.queue[1]) END,
    'typed_shown', CASE WHEN w.typed = '' THEN '' ELSE fin_fmt_money(w.typed::numeric, v_cur) END,
    'expected_shown', fin_fmt_money(greatest(b.expected, 0), v_cur),
    'owed_shown', CASE WHEN b.expected < 0 THEN fin_fmt_money(-b.expected, v_cur) END,
    'pending_shown', CASE WHEN b.pending <> 0 THEN fin_fmt_money(b.pending, v_cur) END,
    'results', (SELECT COALESCE(jsonb_agg(x->>'line'), '[]') FROM jsonb_array_elements(w.results) x));
END;
$function$;

-- Нажатие кнопки: '0'..'9', 'b' стереть, 'ok' готово, 's' пропустить валюту, 'x' отмена.
-- Возвращает ok/error; view — новое состояние; done + final — итог; treasurer_* — расхождение ВГ в личку.
CREATE OR REPLACE FUNCTION public.tg_reconcile_key(p_chat bigint, p_tg_user bigint, p_message_id bigint, p_key text)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  w tg_reconcile_waits%ROWTYPE; v_cur text; v_dept text; v_typed text; v_name text; v_date text;
  b record; v_amount numeric; v_target numeric; v_diff numeric; v_ok boolean; v_line text;
  v_tre uuid; v_tre_tg bigint; v_tre_text text; v_next uuid; v_final text;
BEGIN
  SELECT * INTO w FROM tg_reconcile_waits
   WHERE chat_id = p_chat AND tg_user_id = p_tg_user AND prompt_message_id = p_message_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error',
      CASE WHEN EXISTS (SELECT 1 FROM tg_reconcile_waits WHERE chat_id = p_chat AND prompt_message_id = p_message_id)
           THEN 'not_owner' ELSE 'stale' END);
  END IF;
  SELECT ac.currency_code, d.name INTO v_cur, v_dept
    FROM fin_accounts ac JOIN fin_departments d ON d.id = ac.department_id WHERE ac.id = w.account_id;
  v_name := tg_person_name(w.person_id);
  v_date := to_char(now() AT TIME ZONE 'Asia/Kolkata', 'DD.MM');

  -- цифры и «стереть»
  IF p_key = 'b' OR p_key ~ '^[0-9]$' THEN
    v_typed := w.typed;
    IF p_key = 'b' THEN
      v_typed := left(v_typed, greatest(length(v_typed) - 1, 0));
    ELSE
      IF v_typed = '0' THEN v_typed := ''; END IF;
      IF length(v_typed) < 9 THEN v_typed := v_typed || p_key; END IF;
    END IF;
    IF v_typed = w.typed THEN RETURN jsonb_build_object('ok', true, 'changed', false); END IF;
    UPDATE tg_reconcile_waits SET typed = v_typed WHERE chat_id = p_chat AND tg_user_id = p_tg_user;
    RETURN jsonb_build_object('ok', true, 'changed', true, 'view', tg_reconcile_view(p_chat, p_tg_user));
  END IF;

  IF p_key NOT IN ('ok', 's', 'x') THEN RETURN jsonb_build_object('ok', false, 'error', 'bad_key'); END IF;

  IF p_key = 'ok' THEN
    IF w.typed = '' THEN RETURN jsonb_build_object('ok', false, 'error', 'empty'); END IF;
    v_amount := w.typed::numeric;
    SELECT * INTO b FROM tg_reconcile_book(w.account_id, w.person_id);
    v_target := greatest(b.expected, 0);          -- учёт в минусе: на руках должно быть 0
    v_diff := v_amount - v_target;
    v_ok := v_diff = 0;
    INSERT INTO fin_holder_reconciliations (department_id, account_id, person_id, book_amount, pending_amount,
                                            counted_amount, diff, matched, tg_chat_id, tg_user_id)
    SELECT ac.department_id, w.account_id, w.person_id, b.book, b.pending, v_amount, v_diff, v_ok, p_chat, p_tg_user
      FROM fin_accounts ac WHERE ac.id = w.account_id;
    v_line := CASE WHEN v_ok
      THEN format('✅ %s — сошлось', fin_fmt_money(v_amount, v_cur))
      ELSE format('⚠️ по учёту %s, у вас %s, разница %s%s', fin_fmt_money(v_target, v_cur), fin_fmt_money(v_amount, v_cur),
                  CASE WHEN v_diff > 0 THEN '+' ELSE '' END, fin_fmt_money(v_diff, v_cur)) END
      || CASE WHEN b.expected < 0 THEN format(' (ШРСК должен %s)', fin_fmt_money(-b.expected, v_cur)) ELSE '' END;
    IF NOT v_ok THEN
      SELECT vaishnava_id INTO v_tre FROM tg_treasurer();
      SELECT tg_user_id INTO v_tre_tg FROM tg_user_links WHERE vaishnava_id = v_tre LIMIT 1;
      v_tre_text := format(
        E'⚠️ <b>Расхождение при сверке — %s</b>\n%s, %s\nПо учёту: %s%s%s\nНасчитал(а): %s\nРазница: %s%s',
        tg_escape(v_dept), tg_escape(v_name), v_date,
        fin_fmt_money(b.book, v_cur),
        CASE WHEN b.pending <> 0 THEN format(' − ждут проведения %s = %s', fin_fmt_money(b.pending, v_cur), fin_fmt_money(b.expected, v_cur)) ELSE '' END,
        CASE WHEN b.expected < 0 THEN ' (на руках должно быть 0)' ELSE '' END,
        fin_fmt_money(v_amount, v_cur),
        CASE WHEN v_diff > 0 THEN '+' ELSE '' END, fin_fmt_money(v_diff, v_cur));
    END IF;
    w.results := w.results || jsonb_build_array(jsonb_build_object('line', v_line, 'ok', v_ok));
  ELSIF p_key = 's' THEN
    w.results := w.results || jsonb_build_array(jsonb_build_object('line', format('⏭ %s — не сверяли', tg_currency_label(v_cur)), 'ok', true));
  END IF;

  -- дальше: следующая валюта или итог
  IF p_key <> 'x' AND array_length(w.queue, 1) > 0 THEN
    SELECT id INTO v_next FROM fin_accounts
     WHERE department_id = (SELECT department_id FROM fin_accounts WHERE id = w.account_id)
       AND kind = 'custodial' AND is_active AND currency_code = w.queue[1] LIMIT 1;
    UPDATE tg_reconcile_waits SET account_id = v_next, queue = w.queue[2:], typed = '', results = w.results
     WHERE chat_id = p_chat AND tg_user_id = p_tg_user;
    RETURN jsonb_build_object('ok', true, 'changed', true, 'view', tg_reconcile_view(p_chat, p_tg_user),
                              'treasurer_tg', v_tre_tg, 'treasurer_text', v_tre_text);
  END IF;

  DELETE FROM tg_reconcile_waits WHERE chat_id = p_chat AND tg_user_id = p_tg_user;
  IF jsonb_array_length(w.results) = 0 THEN
    RETURN jsonb_build_object('ok', true, 'cancelled', true);   -- ничего не сверили — сообщение убрать
  END IF;
  v_final := format(E'🧮 <b>Сверка: %s</b> — %s, %s\n', tg_escape(v_dept), v_date, tg_escape(v_name))
    || (SELECT string_agg(x->>'line', E'\n' ORDER BY n) FROM jsonb_array_elements(w.results) WITH ORDINALITY AS t(x, n))
    || CASE WHEN p_key = 'x' THEN E'\n✖ Остальное не сверяли' ELSE '' END
    || CASE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(w.results) x WHERE NOT (x->>'ok')::boolean)
            THEN E'\nСообщил Ванамали Гопалу. Можно пересчитать и нажать «🧮 Сверить» ещё раз.' ELSE '' END;
  RETURN jsonb_build_object('ok', true, 'done', true, 'final', v_final,
                            'treasurer_tg', v_tre_tg, 'treasurer_text', v_tre_text);
END;
$function$;

REVOKE ALL ON FUNCTION public.tg_reconcile_book(uuid, uuid) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.tg_reconcile_view(bigint, bigint) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.tg_reconcile_key(bigint, bigint, bigint, text) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.tg_reconcile_start(bigint, bigint, uuid, text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tg_reconcile_book(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.tg_reconcile_view(bigint, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.tg_reconcile_key(bigint, bigint, bigint, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.tg_reconcile_start(bigint, bigint, uuid, text) TO service_role;
