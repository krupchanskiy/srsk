-- 930: сверка кнопками-цифрами в сообщении (ВГ 20.12).
-- Всплывающее поле (ForceReply) оставляло подсказку в поле ввода после крестика — путаница.
-- Теперь сумму набирают кнопками под сообщением «🧮 Сверка», засчитывается только «✅ Готово».

ALTER TABLE tg_reconcile_waits ADD COLUMN IF NOT EXISTS typed text NOT NULL DEFAULT '';

-- «Сверить» заново — набор с нуля
DO $$
DECLARE v_def text; v_new text;
BEGIN
  v_def := pg_get_functiondef('public.tg_reconcile_start'::regproc);
  v_new := replace(v_def, 'prompt_message_id = NULL, created_at = now()',
                          'prompt_message_id = NULL, created_at = now(), typed = ''''');
  IF v_new = v_def THEN RAISE EXCEPTION 'tg_reconcile_start: место не найдено'; END IF;
  EXECUTE v_new;
END $$;

-- Нажатие кнопки на клавиатуре сверки.
-- p_key: '0'..'9', 'b' (стереть), 'x' (отмена). «Готово» — tg_reconcile_submit с p_reply_to = id сообщения.
-- Ошибки: not_owner — сверку начал другой человек; stale — сверка уже не действует.
CREATE OR REPLACE FUNCTION public.tg_reconcile_key(p_chat bigint, p_tg_user bigint, p_message_id bigint, p_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE w tg_reconcile_waits%ROWTYPE; v_cur text; v_dept text; v_typed text;
BEGIN
  SELECT * INTO w FROM tg_reconcile_waits
   WHERE chat_id = p_chat AND tg_user_id = p_tg_user AND prompt_message_id = p_message_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error',
      CASE WHEN EXISTS (SELECT 1 FROM tg_reconcile_waits WHERE chat_id = p_chat AND prompt_message_id = p_message_id)
           THEN 'not_owner' ELSE 'stale' END);
  END IF;

  IF p_key = 'x' THEN
    DELETE FROM tg_reconcile_waits WHERE chat_id = p_chat AND tg_user_id = p_tg_user;
    RETURN jsonb_build_object('ok', true, 'cancelled', true);
  END IF;

  v_typed := w.typed;
  IF p_key = 'b' THEN
    v_typed := left(v_typed, greatest(length(v_typed) - 1, 0));
  ELSIF p_key ~ '^[0-9]$' THEN
    IF v_typed = '0' THEN v_typed := ''; END IF;      -- «0» и следующая цифра — без ведущего нуля
    IF length(v_typed) < 9 THEN v_typed := v_typed || p_key; END IF;
  ELSE
    RETURN jsonb_build_object('ok', false, 'error', 'bad_key');
  END IF;
  UPDATE tg_reconcile_waits SET typed = v_typed WHERE chat_id = p_chat AND tg_user_id = p_tg_user;

  SELECT ac.currency_code, d.name INTO v_cur, v_dept
    FROM fin_accounts ac JOIN fin_departments d ON d.id = ac.department_id WHERE ac.id = w.account_id;
  RETURN jsonb_build_object('ok', true, 'typed', v_typed,
    'shown', CASE WHEN v_typed = '' THEN '' ELSE fin_fmt_money(v_typed::numeric, v_cur) END,
    'changed', v_typed IS DISTINCT FROM w.typed,
    'department', v_dept, 'person_name', tg_person_name(w.person_id));
END;
$function$;

-- Сумма для «Готово» — то, что набрано
CREATE OR REPLACE FUNCTION public.tg_reconcile_typed(p_chat bigint, p_tg_user bigint, p_message_id bigint)
 RETURNS text
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT typed FROM tg_reconcile_waits WHERE chat_id = p_chat AND tg_user_id = p_tg_user AND prompt_message_id = p_message_id;
$function$;

REVOKE ALL ON FUNCTION public.tg_reconcile_key(bigint, bigint, bigint, text) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.tg_reconcile_typed(bigint, bigint, bigint) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tg_reconcile_key(bigint, bigint, bigint, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.tg_reconcile_typed(bigint, bigint, bigint) TO service_role;
-- 929 пересоздал tg_reconcile_submit с правами по умолчанию — только боту, как было у start/set_prompt
REVOKE ALL ON FUNCTION public.tg_reconcile_submit(bigint, bigint, numeric, bigint) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tg_reconcile_submit(bigint, bigint, numeric, bigint) TO service_role;
