-- 899: сверка держателя (ВГ 18.12.2026, шаг 2).
-- [🧮 Сверить] под /мои → бот просит пересчитать и написать сумму → сходится: «✅ Сверено», новая точка
-- отсчёта («С последней сверки»); не сходится: «по учёту X, у вас Y, разница Z» + ВГ в личку.
-- Ожидаемая сумма = остаток по учёту − заявки автора, ждущие проведения (деньги уже потрачены).
-- «С последней сверки» считается по времени ввода операций (created_at), а не по дате:
-- операция, внесённая задним числом после сверки, попадает в выписку после сверки.

CREATE TABLE IF NOT EXISTS fin_holder_reconciliations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id uuid NOT NULL REFERENCES fin_departments(id),
  account_id uuid NOT NULL REFERENCES fin_accounts(id),
  person_id uuid NOT NULL,
  book_amount numeric NOT NULL,      -- на руках по учёту в момент сверки
  pending_amount numeric NOT NULL,   -- заявки автора, ждущие проведения
  counted_amount numeric NOT NULL,   -- насчитал человек
  diff numeric NOT NULL,             -- counted − (book − pending)
  matched boolean NOT NULL,
  tg_chat_id bigint, tg_user_id bigint,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE fin_holder_reconciliations IS 'Сверки держателей денег департамента из Телеграма (899)';
CREATE INDEX IF NOT EXISTS fin_holder_reconciliations_person_idx
  ON fin_holder_reconciliations (person_id, account_id, created_at DESC);
ALTER TABLE fin_holder_reconciliations ENABLE ROW LEVEL SECURITY;

-- Ждём от человека сумму: одна строка на человека в чате, живёт 30 минут
CREATE TABLE IF NOT EXISTS tg_reconcile_waits (
  chat_id bigint NOT NULL, tg_user_id bigint NOT NULL,
  person_id uuid NOT NULL, account_id uuid NOT NULL,
  prompt_message_id bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chat_id, tg_user_id)
);
ALTER TABLE tg_reconcile_waits ENABLE ROW LEVEL SECURITY;

-- [🧮 Сверить]: только сам человек; счёт — по валюте в департаменте чата
CREATE OR REPLACE FUNCTION tg_reconcile_start(p_chat bigint, p_tg_user bigint, p_person uuid, p_currency text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_dept uuid; v_acc uuid; v_who uuid;
BEGIN
  SELECT vaishnava_id INTO v_who FROM tg_user_links WHERE tg_user_id = p_tg_user;
  IF v_who IS DISTINCT FROM p_person THEN RETURN jsonb_build_object('ok', false, 'error', 'not_owner'); END IF;
  SELECT department_id INTO v_dept FROM tg_chat_links WHERE chat_id = p_chat AND is_active LIMIT 1;
  SELECT id INTO v_acc FROM fin_accounts
   WHERE department_id = v_dept AND kind = 'custodial' AND currency_code = p_currency AND is_active LIMIT 1;
  IF v_acc IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_account'); END IF;
  INSERT INTO tg_reconcile_waits (chat_id, tg_user_id, person_id, account_id)
  VALUES (p_chat, p_tg_user, p_person, v_acc)
  ON CONFLICT (chat_id, tg_user_id) DO UPDATE
    SET person_id = EXCLUDED.person_id, account_id = EXCLUDED.account_id, prompt_message_id = NULL, created_at = now();
  RETURN jsonb_build_object('ok', true,
    'person_name', tg_person_name(p_person),
    'department', (SELECT name FROM fin_departments WHERE id = v_dept));
END;
$function$;

CREATE OR REPLACE FUNCTION tg_reconcile_set_prompt(p_chat bigint, p_tg_user bigint, p_message_id bigint)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public'
AS $function$
  UPDATE tg_reconcile_waits SET prompt_message_id = p_message_id WHERE chat_id = p_chat AND tg_user_id = p_tg_user;
$function$;

-- Сумма от человека. Нет ожидания (или старше 30 минут) — NULL, сообщение идёт дальше как обычно.
CREATE OR REPLACE FUNCTION tg_reconcile_submit(p_chat bigint, p_tg_user bigint, p_amount numeric)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  w tg_reconcile_waits%ROWTYPE; v_acc fin_accounts%ROWTYPE;
  v_book numeric; v_pending numeric; v_expected numeric; v_diff numeric; v_ok boolean;
  v_tre uuid; v_tre_tg bigint; v_name text; v_dept text; v_date text;
BEGIN
  SELECT * INTO w FROM tg_reconcile_waits WHERE chat_id = p_chat AND tg_user_id = p_tg_user;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF w.created_at < now() - interval '30 minutes' THEN
    DELETE FROM tg_reconcile_waits WHERE chat_id = p_chat AND tg_user_id = p_tg_user;
    RETURN NULL;
  END IF;
  SELECT * INTO v_acc FROM fin_accounts WHERE id = w.account_id;

  SELECT COALESCE(sum(CASE direction WHEN 'in' THEN amount ELSE -amount END), 0) INTO v_book
    FROM fin_postings WHERE account_id = w.account_id AND holder_person_id = w.person_id AND NOT other_dept_spend;
  SELECT COALESCE(sum(amount), 0) INTO v_pending FROM tg_drafts
   WHERE department_id = v_acc.department_id AND author_vaishnava_id = w.person_id AND status = 'pending'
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

REVOKE ALL ON FUNCTION tg_reconcile_start(bigint, bigint, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION tg_reconcile_set_prompt(bigint, bigint, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION tg_reconcile_submit(bigint, bigint, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION tg_reconcile_start(bigint, bigint, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION tg_reconcile_set_prompt(bigint, bigint, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION tg_reconcile_submit(bigint, bigint, numeric) TO service_role;

-- /мои: третий период «С последней сверки» (p_since_reconcile). Строки периода — без пар
-- «операция + её сторно», если обе в периоде; одиночное сторно показывается как «Отмена: …»,
-- чтобы «было + получил − потратил − отдал = на руках» сходилось всегда.
DROP FUNCTION IF EXISTS tg_my_statement(bigint, uuid, int);
CREATE OR REPLACE FUNCTION tg_my_statement(p_chat bigint, p_person uuid, p_month_offset int DEFAULT 0,
                                           p_since_reconcile boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_dept uuid; v_dept_name text; v_today date; v_from date; v_to date;
  v_text text; v_block text; v_lines text; v_sum numeric; v_open numeric; v_close numeric;
  v_any boolean := false; v_multi boolean; v_cnt int; v_has_recon boolean;
  v_since timestamptz; v_last_recon timestamptz; v_curs text[] := '{}';
  a record; rc record;
BEGIN
  SELECT l.department_id INTO v_dept FROM tg_chat_links l WHERE l.chat_id = p_chat AND l.is_active LIMIT 1;
  IF v_dept IS NULL OR p_person IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_dept'); END IF;
  SELECT name INTO v_dept_name FROM fin_departments WHERE id = v_dept;
  v_today := (now() AT TIME ZONE 'Asia/Kolkata')::date;

  SELECT max(created_at) INTO v_last_recon FROM fin_holder_reconciliations
   WHERE department_id = v_dept AND person_id = p_person AND matched;
  v_has_recon := v_last_recon IS NOT NULL;
  IF p_since_reconcile AND NOT v_has_recon THEN p_since_reconcile := false; p_month_offset := 0; END IF;

  IF p_since_reconcile OR p_month_offset IS NULL THEN
    SELECT min(o.occurred_on) INTO v_from
      FROM fin_postings p JOIN fin_operations o ON o.id = p.operation_id
      JOIN fin_accounts ac ON ac.id = p.account_id
     WHERE ac.department_id = v_dept AND ac.kind = 'custodial' AND p.holder_person_id = p_person;
    v_from := COALESCE(v_from, v_today);
    v_to := v_today;
  ELSE
    v_from := (date_trunc('month', v_today) + make_interval(months => p_month_offset))::date;
    v_to := LEAST((v_from + interval '1 month' - interval '1 day')::date, v_today);
  END IF;

  v_text := format(E'📒 <b>%s — %s</b>\n%s',
    tg_escape(COALESCE(tg_person_name(p_person), 'без имени')), tg_escape(v_dept_name),
    CASE WHEN p_since_reconcile THEN 'с последней сверки — ' || to_char(v_last_recon AT TIME ZONE 'Asia/Kolkata', 'DD.MM.YYYY')
         WHEN p_month_offset IS NULL THEN 'за всё время, с ' || to_char(v_from, 'DD.MM.YYYY')
         ELSE format('с %s по %s', to_char(v_from, 'DD.MM'), to_char(v_to, 'DD.MM.YYYY')) END);

  SELECT count(*) > 1 INTO v_multi FROM (
    SELECT DISTINCT p.account_id FROM fin_postings p JOIN fin_accounts ac ON ac.id = p.account_id
     WHERE ac.department_id = v_dept AND ac.kind = 'custodial' AND p.holder_person_id = p_person) z;

  FOR a IN
    SELECT ac.id, ac.currency_code FROM fin_accounts ac
     WHERE ac.department_id = v_dept AND ac.kind = 'custodial'
       AND EXISTS (SELECT 1 FROM fin_postings p WHERE p.account_id = ac.id AND p.holder_person_id = p_person)
     ORDER BY ac.currency_code <> 'INR', ac.currency_code
  LOOP
    v_any := true;
    v_curs := v_curs || a.currency_code;
    v_since := NULL;
    v_block := CASE WHEN v_multi THEN E'\n\n<b>— ' || a.currency_code || '</b>' ELSE '' END;

    IF p_since_reconcile THEN
      SELECT * INTO rc FROM fin_holder_reconciliations
       WHERE account_id = a.id AND person_id = p_person AND matched ORDER BY created_at DESC LIMIT 1;
      IF FOUND THEN
        v_since := rc.created_at; v_open := rc.book_amount;
        v_block := v_block || format(E'\n\nНа руках при сверке %s: %s',
          to_char(rc.created_at AT TIME ZONE 'Asia/Kolkata', 'DD.MM'), fin_fmt_money(rc.book_amount, a.currency_code));
      ELSE
        v_since := '-infinity'; v_open := 0;
        v_block := v_block || E'\n\nСверки ещё не было — за всё время.';
      END IF;
    ELSE
      SELECT COALESCE(sum(CASE p.direction WHEN 'in' THEN p.amount ELSE -p.amount END), 0) INTO v_open
        FROM fin_postings p JOIN fin_operations o ON o.id = p.operation_id
       WHERE p.account_id = a.id AND p.holder_person_id = p_person AND NOT p.other_dept_spend
         AND o.occurred_on < v_from;
      IF p_month_offset IS NOT NULL THEN
        v_block := v_block || format(E'\n\nБыло на руках %s: %s', to_char(v_from, 'DD.MM'), fin_fmt_money(v_open, a.currency_code));
      END IF;
    END IF;

    SELECT COALESCE(sum(CASE p.direction WHEN 'in' THEN p.amount ELSE -p.amount END), 0) INTO v_close
      FROM fin_postings p JOIN fin_operations o ON o.id = p.operation_id
     WHERE p.account_id = a.id AND p.holder_person_id = p_person AND NOT p.other_dept_spend
       AND (v_since IS NOT NULL OR o.occurred_on <= v_to);

    CREATE TEMP TABLE IF NOT EXISTS _my_rows (dir text, d date, label text, cat text, amount numeric, is_tr boolean) ON COMMIT DROP;
    TRUNCATE _my_rows;
    WITH win AS (
      SELECT o.* FROM fin_operations o
       WHERE CASE WHEN v_since IS NOT NULL THEN o.created_at > v_since ELSE o.occurred_on BETWEEN v_from AND v_to END
    )
    INSERT INTO _my_rows
    SELECT p.direction::text, o.occurred_on,
           (SELECT string_agg(DISTINCT regexp_replace(ac2.name, '\s*\([^)]*\)$', ''), ', ') FROM fin_postings p2 JOIN fin_accounts ac2 ON ac2.id = p2.account_id
             WHERE p2.operation_id = o.id AND p2.id <> p.id),
           CASE WHEN o.original_operation_id IS NOT NULL THEN 'Отмена: ' ELSE '' END || COALESCE(c.name, 'Без статьи'),
           p.amount,
           EXISTS (SELECT 1 FROM fin_postings p2 WHERE p2.operation_id = o.id AND p2.id <> p.id)
      FROM fin_postings p JOIN win o ON o.id = p.operation_id
      LEFT JOIN fin_categories c ON c.id = p.category_id
     WHERE p.account_id = a.id AND p.holder_person_id = p_person AND NOT p.other_dept_spend
       AND NOT (o.is_reversed AND EXISTS (SELECT 1 FROM win s WHERE s.original_operation_id = o.id))
       AND NOT (o.original_operation_id IS NOT NULL AND EXISTS (SELECT 1 FROM win s WHERE s.id = o.original_operation_id));

    -- 🟢 получил(а): по датам и откуда
    SELECT sum(amount) INTO v_sum FROM _my_rows WHERE dir = 'in';
    SELECT string_agg(format('• %s — %s (%s)', to_char(x.d, 'DD.MM'), fin_fmt_money(x.s, a.currency_code), tg_escape(x.l)), E'\n' ORDER BY x.d, x.l)
      INTO v_lines
      FROM (SELECT d, COALESCE(label, cat) l, sum(amount) s FROM _my_rows WHERE dir = 'in' GROUP BY d, COALESCE(label, cat)) x;
    v_block := v_block || format(E'\n\n🟢 %s: ', tg_person_verb(p_person, 'Получил', 'Получила'))
      || CASE WHEN v_sum IS NULL THEN '—' ELSE fin_fmt_money(v_sum, a.currency_code) || E'\n' || v_lines END;

    -- 🔴 потратил(а): по статьям
    SELECT sum(amount) INTO v_sum FROM _my_rows WHERE dir = 'out' AND NOT is_tr;
    SELECT string_agg(format('• %s — %s', tg_escape(x.cat), fin_fmt_money(x.s, a.currency_code)), E'\n' ORDER BY x.s DESC, x.cat)
      INTO v_lines
      FROM (SELECT cat, sum(amount) s FROM _my_rows WHERE dir = 'out' AND NOT is_tr GROUP BY cat) x;
    v_block := v_block || format(E'\n\n🔴 %s: ', tg_person_verb(p_person, 'Потратил', 'Потратила'))
      || CASE WHEN v_sum IS NULL THEN '—' ELSE fin_fmt_money(v_sum, a.currency_code) || E'\n' || v_lines END;

    -- ⚪ отдал(а): вернул(а) или передал(а) другому — только если было
    SELECT sum(amount) INTO v_sum FROM _my_rows WHERE dir = 'out' AND is_tr;
    IF v_sum IS NOT NULL THEN
      SELECT string_agg(format('• %s — %s (→ %s)', to_char(x.d, 'DD.MM'), fin_fmt_money(x.s, a.currency_code), tg_escape(x.label)), E'\n' ORDER BY x.d, x.label)
        INTO v_lines
        FROM (SELECT d, label, sum(amount) s FROM _my_rows WHERE dir = 'out' AND is_tr GROUP BY d, label) x;
      v_block := v_block || format(E'\n\n⚪ %s: %s\n%s', tg_person_verb(p_person, 'Отдал', 'Отдала'), fin_fmt_money(v_sum, a.currency_code), v_lines);
    END IF;

    -- ⏳ ждут проведения — заявки автора в этой валюте (для прошлых месяцев не показываем)
    IF p_since_reconcile OR p_month_offset IS NULL OR p_month_offset = 0 THEN
      SELECT count(*), sum(amount) INTO v_cnt, v_sum FROM tg_drafts
       WHERE department_id = v_dept AND author_vaishnava_id = p_person AND status = 'pending'
         AND COALESCE(currency, 'INR') = a.currency_code;
      v_block := v_block || E'\n\n⏳ Ждут проведения: '
        || CASE WHEN v_cnt = 0 THEN 'нет' ELSE format('%s — %s', v_cnt, fin_fmt_money(v_sum, a.currency_code)) END;
    END IF;

    v_block := v_block || format(E'\n\n👛 <b>На руках %s: %s</b>',
      CASE WHEN v_since IS NOT NULL OR v_to = v_today THEN 'сейчас' ELSE to_char(v_to, 'DD.MM') END,
      fin_fmt_money(v_close, a.currency_code));
    v_text := v_text || v_block;
  END LOOP;

  IF NOT v_any THEN
    v_text := v_text || E'\n\nДенег департамента у вас на руках не было.';
  END IF;

  RETURN jsonb_build_object('ok', true, 'text', v_text, 'has_ops', v_any, 'has_recon', v_has_recon,
    'mode', CASE WHEN p_since_reconcile THEN 'recon' WHEN p_month_offset IS NULL THEN 'all' ELSE 'month' END,
    'currencies', to_jsonb(v_curs), 'month_from', v_from);
END;
$function$;

REVOKE ALL ON FUNCTION tg_my_statement(bigint, uuid, int, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION tg_my_statement(bigint, uuid, int, boolean) TO service_role;
NOTIFY pgrst, 'reload schema';
