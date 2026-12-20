-- 929: сверка без 30 минут, если ответили на сообщение бота (ВГ 20.12).
-- При «🧮 Сверить» у человека само открывается поле ответа (ForceReply).
-- Ответ на это сообщение принимается в любое время, пока человек не нажал «Сверить» заново.
-- Просто число в чате, без ответа на сообщение, — как раньше, только 30 минут:
-- чтобы через день случайное «500» не стало сверкой.

DROP FUNCTION IF EXISTS public.tg_reconcile_submit(bigint, bigint, numeric);

CREATE OR REPLACE FUNCTION public.tg_reconcile_submit(p_chat bigint, p_tg_user bigint, p_amount numeric, p_reply_to bigint DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  w tg_reconcile_waits%ROWTYPE; v_acc fin_accounts%ROWTYPE;
  v_book numeric; v_pending numeric; v_expected numeric; v_diff numeric; v_ok boolean;
  v_tre uuid; v_shared boolean; v_tre_tg bigint; v_name text; v_dept text; v_date text;
BEGIN
  SELECT * INTO w FROM tg_reconcile_waits WHERE chat_id = p_chat AND tg_user_id = p_tg_user;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- ответ на сообщение сверки — без срока; просто число — 30 минут
  IF p_reply_to IS DISTINCT FROM w.prompt_message_id AND w.created_at < now() - interval '30 minutes' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_acc FROM fin_accounts WHERE id = w.account_id;
  v_shared := tg_dept_is_shared(v_acc.department_id);  -- 916

  SELECT COALESCE(sum(CASE direction WHEN 'in' THEN amount ELSE -amount END), 0) INTO v_book
    FROM fin_postings WHERE account_id = w.account_id AND holder_person_id IS NOT DISTINCT FROM CASE WHEN v_shared THEN NULL ELSE w.person_id END AND NOT other_dept_spend;
  SELECT COALESCE(sum(amount), 0) INTO v_pending FROM tg_drafts
   WHERE department_id = v_acc.department_id AND (v_shared OR author_vaishnava_id = w.person_id) AND status = 'pending'
     AND COALESCE(currency, 'INR') = v_acc.currency_code;
  v_expected := v_book - v_pending;
  v_diff := p_amount - v_expected;
  v_ok := v_diff = 0;

  INSERT INTO fin_holder_reconciliations (department_id, account_id, person_id, book_amount, pending_amount,
                                          counted_amount, diff, matched, tg_chat_id, tg_user_id)
  VALUES (v_acc.department_id, w.account_id, w.person_id, v_book, v_pending, p_amount, v_diff, v_ok, p_chat, p_tg_user);
  DELETE FROM tg_reconcile_waits WHERE chat_id = p_chat AND tg_user_id = p_tg_user;

  v_name := tg_person_name(w.person_id);
  SELECT name INTO v_dept FROM fin_departments WHERE id = v_acc.department_id;
  v_date := to_char(now() AT TIME ZONE 'Asia/Kolkata', 'DD.MM');
  SELECT vaishnava_id INTO v_tre FROM tg_treasurer();
  SELECT tg_user_id INTO v_tre_tg FROM tg_user_links WHERE vaishnava_id = v_tre LIMIT 1;

  RETURN jsonb_build_object('ok', true, 'matched', v_ok, 'prompt_message_id', w.prompt_message_id,
    'treasurer_tg', CASE WHEN v_ok THEN NULL ELSE v_tre_tg END,
    'text', CASE WHEN v_ok
      THEN format('✅ Сверено %s: %s — %s', v_date, fin_fmt_money(p_amount, v_acc.currency_code), tg_escape(v_name))
      ELSE format(E'⚠️ Не сходится: по учёту %s, у вас %s, разница %s%s.\nСообщил Ванамали Гопалу. Можно пересчитать и нажать «🧮 Сверить» ещё раз.',
                  fin_fmt_money(v_expected, v_acc.currency_code), fin_fmt_money(p_amount, v_acc.currency_code),
                  CASE WHEN v_diff > 0 THEN '+' ELSE '' END, fin_fmt_money(v_diff, v_acc.currency_code)) END,
    'treasurer_text', CASE WHEN v_ok THEN NULL ELSE format(
      E'⚠️ <b>Расхождение при сверке — %s</b>\n%s, %s\nПо учёту: %s%s\nНасчитал(а): %s\nРазница: %s%s',
      tg_escape(v_dept), tg_escape(v_name), v_date,
      fin_fmt_money(v_book, v_acc.currency_code),
      CASE WHEN v_pending <> 0 THEN format(' − ждут проведения %s = %s', fin_fmt_money(v_pending, v_acc.currency_code), fin_fmt_money(v_expected, v_acc.currency_code)) ELSE '' END,
      fin_fmt_money(p_amount, v_acc.currency_code),
      CASE WHEN v_diff > 0 THEN '+' ELSE '' END, fin_fmt_money(v_diff, v_acc.currency_code)) END);
END;
$function$;

