-- Сообщения бота: «На руках департамента» по людям и тема «Траты других департаментов»
-- (ВГ 18.12.2026). Сначала проба в чате Кафе (tg_chat_links.money_by_holder), остальные чаты
-- пишут по-старому до переноса.
--   • в каждом сообщении о деньгах держателей вместо «На руках у департамента: N» —
--     блок «👛 На руках департамента» по каждому держателю с ненулевым остатком,
--     у затронутого «было → стало» (14 691 → 29 691 ₹);
--   • выдача: «📥 Выдано на руки / Кому / Откуда»; расход: «💸 Расход / Потратил(а)»;
--   • трата другого департамента (894) — «🧾 «Завод» оплатил за «Кафе»» без блока остатков,
--     в своей теме (tg_chat_links.topic_other_spend, вид отправки 'other_spend').

ALTER TABLE tg_chat_links
  ADD COLUMN IF NOT EXISTS money_by_holder boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS topic_other_spend integer;

COMMENT ON COLUMN tg_chat_links.money_by_holder IS 'Новые сообщения о деньгах: остатки по держателям (896), проба — Кафе';
COMMENT ON COLUMN tg_chat_links.topic_other_spend IS 'Тема «Траты других департаментов» — пишет только бот (896)';

UPDATE tg_chat_links SET money_by_holder = true
 WHERE department_id = fin_private_cafe_department() AND is_active;

-- Имя человека, как везде в боте
CREATE OR REPLACE FUNCTION tg_person_name(p_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT COALESCE(NULLIF(v.spiritual_name, ''),
                  NULLIF(TRIM(COALESCE(v.first_name,'') || ' ' || COALESCE(v.last_name,'')), ''))
    FROM vaishnavas v WHERE v.id = p_id
$function$;

-- «Потратил» / «Потратила» по полу человека
CREATE OR REPLACE FUNCTION tg_person_verb(p_id uuid, p_male text, p_female text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT CASE (SELECT gender FROM vaishnavas WHERE id = p_id)
           WHEN 'female' THEN p_female WHEN 'male' THEN p_male
           ELSE p_male || '(а)' END
$function$;

CREATE OR REPLACE FUNCTION tg_chat_money_by_holder(p_chat bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT COALESCE((SELECT money_by_holder FROM tg_chat_links WHERE chat_id = p_chat AND is_active LIMIT 1), false)
$function$;

-- Блок «👛 На руках департамента»: по держателям, без «Трат других департаментов».
-- Нулевые не показываются, кроме того, кого коснулась операция (p_holder + p_delta).
CREATE OR REPLACE FUNCTION tg_holders_block(p_account uuid, p_holder uuid DEFAULT NULL, p_delta numeric DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_acc fin_accounts%ROWTYPE; v_float boolean; v_has_holders boolean;
  v_total numeric; v_lines text; v_moved boolean;
BEGIN
  SELECT * INTO v_acc FROM fin_accounts WHERE id = p_account;
  IF v_acc.department_id IS NULL OR v_acc.kind <> 'custodial' THEN RETURN ''; END IF;
  SELECT COALESCE(change_float, false) INTO v_float FROM fin_departments WHERE id = v_acc.department_id;
  SELECT EXISTS (SELECT 1 FROM fin_department_holders WHERE department_id = v_acc.department_id AND is_active)
    INTO v_has_holders;
  -- у затронутого «было → стало», знак валюты один раз в конце (ВГ 18.12: скобка «(+15 000)» читалась двояко)
  v_moved := p_delta IS NOT NULL AND p_delta <> 0;

  IF NOT v_has_holders THEN
    SELECT COALESCE(sum(CASE direction WHEN 'in' THEN amount ELSE -amount END), 0) INTO v_total
      FROM fin_postings WHERE account_id = p_account AND NOT other_dept_spend;
    RETURN E'\n\n👛 На руках департамента: '
        || CASE WHEN v_moved THEN regexp_replace(fin_fmt_money(v_total - p_delta, v_acc.currency_code), '[\s\u00A0\u202F]+\S+$', '') || ' → ' ELSE '' END
        || fin_fmt_money(v_total, v_acc.currency_code);
  END IF;

  SELECT string_agg(format('• %s — %s%s', tg_escape(x.label),
                           CASE WHEN v_moved AND x.h IS NOT DISTINCT FROM p_holder
                                THEN regexp_replace(fin_fmt_money(x.bal - p_delta, v_acc.currency_code), '[\s\u00A0\u202F]+\S+$', '') || ' → ' ELSE '' END,
                           fin_fmt_money(x.bal, v_acc.currency_code)),
                    E'\n' ORDER BY x.h IS NULL, x.bal DESC, x.label)
    INTO v_lines
    FROM (SELECT p.holder_person_id AS h,
                 COALESCE(tg_person_name(p.holder_person_id),
                          CASE WHEN v_float THEN 'выдано на сдачу' ELSE 'не привязано' END) AS label,
                 sum(CASE p.direction WHEN 'in' THEN p.amount ELSE -p.amount END) AS bal
            FROM fin_postings p
           WHERE p.account_id = p_account AND NOT p.other_dept_spend
           GROUP BY p.holder_person_id) x
   WHERE x.bal <> 0 OR (v_moved AND x.h IS NOT DISTINCT FROM p_holder);

  RETURN E'\n\n👛 На руках департамента:' || COALESCE(E'\n' || v_lines, ' ' || fin_fmt_money(0, v_acc.currency_code));
END;
$function$;

REVOKE ALL ON FUNCTION tg_holders_block(uuid, uuid, numeric) FROM PUBLIC, anon;

-- Отправка в тему «Траты других департаментов» (если темы нет — в финансовую)
DO $mig$
DECLARE v_def text; v_old CONSTANT text :=
  $$select case v_row.kind when 'notify' then topic_notify when 'menu' then topic_menu else topic_finance end$$;
BEGIN
  v_def := pg_get_functiondef('public.tg_outbox_try(bigint)'::regprocedure);
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'tg_outbox_try: не найдено'; END IF;
  v_def := replace(v_def, v_old,
    $$select case v_row.kind when 'notify' then topic_notify when 'menu' then topic_menu when 'other_spend' then coalesce(topic_other_spend, topic_finance) else topic_finance end$$);
  EXECUTE v_def;
END
$mig$;

-- Выдача / возврат / расход / сторно на подотчёте департамента.
-- В чате с новой подачей сообщение собирается при фиксации транзакции: держатель
-- проставляется уже после записи проводки (tg_post_draft, fin_create_transfer),
-- и в момент вставки его ещё не видно. Очередь — как у прихода (888).
CREATE TABLE IF NOT EXISTS tg_posting_notify_queue (
  posting_id uuid PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE tg_posting_notify_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON tg_posting_notify_queue FROM anon, authenticated;

CREATE OR REPLACE FUNCTION tg_notify_posting(p_posting uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  r fin_postings%ROWTYPE;
  v_acc fin_accounts%ROWTYPE; v_optype text; v_orig_type text; v_orig_op uuid; v_reason text; v_comment text; v_created_by uuid;
  v_chat bigint; v_amount text; v_text text; v_other_acc text; v_other_dept text;
  v_purpose text; v_reply_to bigint; v_src_chat bigint; v_dr uuid; v_link text; v_who text; v_note text; v_note_who text;
  v_hname text; v_float boolean; v_cat text;
BEGIN
  SELECT * INTO r FROM fin_postings WHERE id = p_posting;
  IF NOT FOUND OR r.other_dept_spend THEN RETURN; END IF;
  SELECT * INTO v_acc FROM fin_accounts WHERE id = r.account_id;
  SELECT chat_id INTO v_chat FROM tg_chat_links WHERE department_id = v_acc.department_id AND is_active;
  IF v_chat IS NULL THEN RETURN; END IF;
  SELECT o.type::text, (SELECT oo.type::text FROM fin_operations oo WHERE oo.id = o.original_operation_id),
         o.original_operation_id, NULLIF(btrim(o.reason), ''), NULLIF(btrim(o.comment), ''), o.created_by
    INTO v_optype, v_orig_type, v_orig_op, v_reason, v_comment, v_created_by
    FROM fin_operations o WHERE o.id = r.operation_id;
  SELECT a2.name, d2.name INTO v_other_acc, v_other_dept
    FROM fin_postings p2 JOIN fin_accounts a2 ON a2.id = p2.account_id LEFT JOIN fin_departments d2 ON d2.id = a2.department_id
   WHERE p2.operation_id = r.operation_id AND p2.direction <> r.direction LIMIT 1;
  SELECT NULLIF(btrim(dr.purpose), ''), dr.source_message_id, dr.chat_id, dr.id, NULLIF(btrim(dr.note), '')
    INTO v_purpose, v_reply_to, v_src_chat, v_dr, v_note
    FROM tg_drafts dr
   WHERE dr.id IN (SELECT dop.draft_id FROM tg_draft_operations dop WHERE dop.operation_id = COALESCE(v_orig_op, r.operation_id))
      OR dr.operation_id = COALESCE(v_orig_op, r.operation_id) OR dr.id = COALESCE(v_orig_op, r.operation_id) LIMIT 1;
  IF v_src_chat IS DISTINCT FROM v_chat THEN v_reply_to := NULL; IF v_dr IS NOT NULL THEN v_link := tg_source_link_line(v_dr); END IF; END IF;
  IF v_dr IS NULL AND r.category_id IS NOT NULL AND r.category_id = (SELECT id FROM fin_categories WHERE code = 'dept_labor') THEN RETURN; END IF;
  IF v_dr IS NULL THEN
    v_purpose := v_comment;
    IF v_created_by IS NOT NULL THEN
      SELECT COALESCE(NULLIF(v.spiritual_name, ''), NULLIF(TRIM(COALESCE(v.first_name,'') || ' ' || COALESCE(v.last_name,'')), ''))
        INTO v_who FROM vaishnavas v WHERE v.user_id = v_created_by;
    END IF;
  END IF;

  v_amount := CASE WHEN r.direction = 'in' THEN '+' ELSE '−' END || fin_fmt_money(r.amount, v_acc.currency_code);
  v_hname := tg_person_name(r.holder_person_id);
  SELECT COALESCE(change_float, false) INTO v_float FROM fin_departments WHERE id = v_acc.department_id;
  SELECT name INTO v_cat FROM fin_categories WHERE id = r.category_id;

  v_text := CASE
    WHEN v_optype = 'transfer' AND r.direction = 'in' AND v_hname IS NOT NULL
      THEN format('📥 <b>Выдано на руки: %s</b>', v_amount) || format(E'\nКому: %s', tg_escape(v_hname))
    WHEN v_optype = 'transfer' AND r.direction = 'in' AND v_float
      THEN format('📥 <b>Выдано на сдачу: %s</b>', v_amount)
    WHEN v_optype = 'transfer' AND r.direction = 'in'
      THEN format('📥 <b>Выдано под отчёт: %s</b>', v_amount) || E'\nКому: не указано'
    WHEN v_optype = 'transfer' AND r.direction = 'out' AND v_other_dept IS NOT NULL
      THEN format('🔁 <b>Передано «%s»: %s</b>', tg_escape(v_other_dept), v_amount)
    WHEN v_optype = 'transfer' AND r.direction = 'out'
      THEN format('📤 <b>Возвращено в кассу: %s</b>', v_amount)
    WHEN v_optype = 'expense'
      THEN format('💸 <b>Расход: %s</b>', v_amount) || COALESCE(E'\n' || tg_escape(v_cat), '')
    WHEN v_optype = 'refund'   THEN format('↩️ <b>Возврат: %s</b>', v_amount)
    WHEN v_optype = 'reversal' AND v_orig_type = 'transfer' THEN format('❌ <b>Выдача отменена: %s</b>', v_amount)
    WHEN v_optype = 'reversal' AND v_orig_type = 'expense' THEN format('❌ <b>Расход отменён: %s</b>', v_amount)
    WHEN v_optype = 'reversal' THEN format('❌ <b>Операция отменена: %s</b>', v_amount)
    WHEN r.direction = 'in'  THEN format('📥 <b>Приход: %s</b>', v_amount)
    ELSE format('📤 <b>Списание: %s</b>', v_amount) END;
  IF v_optype = 'transfer' AND v_other_acc IS NOT NULL THEN
    v_text := v_text || format(E'\n%s: %s', CASE WHEN r.direction = 'in' THEN 'Откуда' ELSE 'Куда' END, tg_escape(v_other_acc));
  END IF;
  IF v_hname IS NOT NULL AND NOT (v_optype = 'transfer' AND r.direction = 'in') THEN
    v_text := v_text || format(E'\n%s: %s',
      CASE WHEN v_optype = 'expense' THEN tg_person_verb(r.holder_person_id, 'Потратил', 'Потратила')
           WHEN v_optype = 'transfer' THEN tg_person_verb(r.holder_person_id, 'Отдал', 'Отдала')
           ELSE 'У кого' END,
      tg_escape(v_hname));
  END IF;
  IF v_purpose IS NOT NULL AND v_reply_to IS NULL AND v_link IS NULL THEN v_text := v_text || format(E'\nНа что: %s', tg_escape(v_purpose)); END IF;
  IF v_note IS NOT NULL THEN
    SELECT COALESCE(NULLIF(v.spiritual_name, ''), NULLIF(TRIM(COALESCE(v.first_name,'') || ' ' || COALESCE(v.last_name,'')), ''))
      INTO v_note_who FROM vaishnavas v WHERE v.user_id = auth.uid() LIMIT 1;
    v_text := v_text || format(E'\nПояснение%s: %s', COALESCE(' (' || tg_escape(v_note_who) || ')', ''), tg_escape(v_note));
  END IF;
  IF v_who IS NOT NULL THEN v_text := v_text || format(E'\nПровёл: %s', tg_escape(v_who)); END IF;
  IF v_optype = 'reversal' THEN v_text := v_text || format(E'\nПричина: %s', tg_escape(COALESCE(v_reason, 'не указана'))); END IF;
  v_text := v_text || tg_holders_block(r.account_id, r.holder_person_id,
                                       CASE WHEN r.direction = 'in' THEN r.amount ELSE -r.amount END);
  PERFORM tg_send_chat(v_chat, COALESCE(v_link || E'\n', '') || v_text, v_reply_to);
END;
$function$;

REVOKE ALL ON FUNCTION tg_notify_posting(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION tg_notify_posting_flush()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  DELETE FROM tg_posting_notify_queue WHERE posting_id = NEW.posting_id;
  BEGIN
    PERFORM tg_notify_posting(NEW.posting_id);
  EXCEPTION WHEN OTHERS THEN
    -- сообщение не должно ронять денежную операцию
    INSERT INTO tg_log (purpose, text, status)
    VALUES ('posting_notify', NEW.posting_id::text, 'error: ' || SQLERRM);
  END;
  RETURN NULL;
END;
$function$;

DROP TRIGGER IF EXISTS trg_tg_notify_posting_flush ON tg_posting_notify_queue;
CREATE CONSTRAINT TRIGGER trg_tg_notify_posting_flush AFTER INSERT ON tg_posting_notify_queue
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION tg_notify_posting_flush();

-- Триггер: в чате с новой подачей — в очередь до фиксации, остальные — как раньше
DO $mig$
DECLARE v_def text; v_old CONSTANT text := E'  -- Приход: одно сообщение на операцию — собирается при фиксации (888).\n';
BEGIN
  v_def := pg_get_functiondef('public.tg_notify_dept_credit()'::regprocedure);
  IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
    RAISE EXCEPTION 'tg_notify_dept_credit: замена должна найтись ровно один раз';
  END IF;
  v_def := replace(v_def, v_old,
       E'  -- Трата другого департамента: о ней пишет tg_notify_dept_expense в своей теме (896).\n'
    || E'  IF NEW.other_dept_spend THEN RETURN NEW; END IF;\n'
    || E'  -- Новая подача (896): кроме прихода — сообщение при фиксации, когда известен держатель.\n'
    || E'  IF tg_chat_money_by_holder(v_chat)\n'
    || E'     AND NOT (NEW.direction = \'in\' AND v_optype IN (\'payment\', \'income\', \'donation\')) THEN\n'
    || E'    INSERT INTO tg_posting_notify_queue (posting_id) VALUES (NEW.id) ON CONFLICT DO NOTHING;\n'
    || E'    RETURN NEW;\n'
    || E'  END IF;\n'
    || v_old);
  EXECUTE v_def;
END
$mig$;

-- Приход (888): «Принял(а)» и блок держателей
DO $mig$
DECLARE v_def text; v_pair text[];
BEGIN
  v_def := pg_get_functiondef('public.tg_credit_payment_text(uuid, uuid)'::regprocedure);
  FOREACH v_pair SLICE 1 IN ARRAY ARRAY[
    [$$  v_reply_to bigint; v_src_chat bigint; v_dr uuid; v_link text; v_who text; v_note text; v_note_who text; v_bal numeric; v_text text;$$,
     $$  v_reply_to bigint; v_src_chat bigint; v_dr uuid; v_link text; v_who text; v_note text; v_note_who text; v_bal numeric; v_text text;
  v_holder uuid; v_nholders int;$$],
    [$$  SELECT COALESCE(SUM(CASE direction WHEN 'in' THEN amount ELSE -amount END), 0) INTO v_bal FROM fin_postings WHERE account_id = p_account_id;
  v_text := v_text || format(E'\nНа руках у департамента: %s', fin_fmt_money(v_bal, v_acc.currency_code));$$,
     $$  IF tg_chat_money_by_holder(v_chat) THEN
    SELECT count(DISTINCT p.holder_person_id), min(p.holder_person_id::text)::uuid INTO v_nholders, v_holder
      FROM fin_postings p WHERE p.operation_id = p_operation_id AND p.account_id = p_account_id AND p.direction = 'in';
    IF v_nholders = 1 AND v_holder IS NOT NULL THEN
      v_text := v_text || format(E'\n%s: %s', tg_person_verb(v_holder, 'Принял', 'Приняла'), tg_escape(tg_person_name(v_holder)));
    ELSE v_holder := NULL; END IF;
    v_text := v_text || tg_holders_block(p_account_id, v_holder, v_total);
  ELSE
  SELECT COALESCE(SUM(CASE direction WHEN 'in' THEN amount ELSE -amount END), 0) INTO v_bal FROM fin_postings WHERE account_id = p_account_id;
  v_text := v_text || format(E'\nНа руках у департамента: %s', fin_fmt_money(v_bal, v_acc.currency_code));
  END IF;$$]
  ] LOOP
    IF (length(v_def) - length(replace(v_def, v_pair[1], ''))) / length(v_pair[1]) <> 1 THEN
      RAISE EXCEPTION 'tg_credit_payment_text: замена должна найтись ровно один раз: %', v_pair[1];
    END IF;
    v_def := replace(v_def, v_pair[1], v_pair[2]);
  END LOOP;
  EXECUTE v_def;
END
$mig$;

-- Расход департамента, проведённый из чата (в т.ч. «оплатил другой департамент»)
CREATE OR REPLACE FUNCTION public.tg_notify_dept_expense(p_operation_id uuid, p_account_id uuid, p_who text DEFAULT NULL::text, p_what text DEFAULT NULL::text, p_payer_dept text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_chat  bigint;
  v_dept  text;
  v_cur   text;
  v_when  date;
  v_total numeric;
  v_lines text;
  v_one   text;
  v_rows  int;
  v_labor_rows int;
  v_what  text;
  v_who   text;
  v_подпись text;
  v_dr uuid; v_src_chat bigint; v_src_msg bigint;
  v_reply bigint; v_link text;
  v_other boolean; v_holder uuid; v_nholders int;
BEGIN
  SELECT l.chat_id, d.name, a.currency_code, o.occurred_on,
         COALESCE(p_what, o.comment),
         COALESCE(p_who, NULLIF(v.spiritual_name, ''),
                  NULLIF(TRIM(COALESCE(v.first_name,'') || ' ' || COALESCE(v.last_name,'')), ''))
    INTO v_chat, v_dept, v_cur, v_when, v_what, v_who
    FROM fin_operations o
    JOIN fin_accounts a ON a.id = p_account_id
    JOIN fin_departments d ON d.id = a.department_id
    LEFT JOIN tg_chat_links l ON l.department_id = d.id AND l.is_active
    LEFT JOIN vaishnavas v ON v.id = o.created_by
   WHERE o.id = p_operation_id;

  IF v_chat IS NULL THEN RETURN; END IF;

  SELECT COALESCE(sum(p.amount), 0), count(*), min(c.name),
         string_agg(format('• %s — %s', tg_escape(COALESCE(c.name, '—')),
                           fin_fmt_money(p.amount, p.currency_code)), E'\n' ORDER BY p.amount DESC),
         count(*) FILTER (WHERE c.code = 'dept_labor'),
         bool_or(p.other_dept_spend),
         count(DISTINCT p.holder_person_id), min(p.holder_person_id::text)::uuid
    INTO v_total, v_rows, v_one, v_lines, v_labor_rows, v_other, v_nholders, v_holder
    FROM fin_postings p
    LEFT JOIN fin_categories c ON c.id = p.category_id
   WHERE p.operation_id = p_operation_id AND p.account_id = p_account_id AND p.direction = 'out';

  IF v_rows = 0 THEN RETURN; END IF;

  v_who := NULLIF(btrim(COALESCE(v_who, '')), '');

  IF p_payer_dept IS NOT NULL AND p_payer_dept IS DISTINCT FROM v_dept THEN
    v_подпись := format('Оплатил: «%s»', tg_escape(p_payer_dept))
                 || CASE WHEN v_who IS NULL THEN '' ELSE format(' (%s)', tg_escape(v_who)) END;
  ELSIF v_who IS NOT NULL THEN
    v_подпись := 'Потратил: ' || tg_escape(v_who);
  ELSE
    v_подпись := '';
  END IF;

  SELECT dr.id, dr.chat_id, dr.source_message_id INTO v_dr, v_src_chat, v_src_msg
    FROM tg_drafts dr
   WHERE dr.id IN (SELECT dop.draft_id FROM tg_draft_operations dop WHERE dop.operation_id = p_operation_id)
      OR dr.operation_id = p_operation_id
      OR dr.id = p_operation_id
   LIMIT 1;
  IF v_dr IS NOT NULL THEN
    IF v_src_chat = v_chat THEN v_reply := v_src_msg;
    ELSE v_link := tg_source_link_line(v_dr);
    END IF;
  END IF;

  -- Оплата труда — только ответом в чате, где о выдаче написали сами (774).
  IF v_reply IS NULL AND v_labor_rows = v_rows THEN RETURN; END IF;

  IF tg_chat_money_by_holder(v_chat) THEN
    IF v_other THEN
      -- Трата другого департамента: своя тема, без остатков; ответом на заявку из другой темы
      -- не отвечаем — ссылка на неё (896)
      IF v_reply IS NOT NULL AND v_dr IS NOT NULL THEN v_link := tg_source_link_line(v_dr); END IF;
      PERFORM tg_send_chat(v_chat,
        COALESCE(v_link || E'\n', '')
        || CASE WHEN p_payer_dept IS NOT NULL AND p_payer_dept IS DISTINCT FROM v_dept
                THEN format('🧾 <b>«%s» оплатил за «%s»: %s</b>', tg_escape(p_payer_dept), tg_escape(v_dept), fin_fmt_money(v_total, v_cur))
                ELSE format('🧾 <b>Оплачено за «%s»: %s</b>', tg_escape(v_dept), fin_fmt_money(v_total, v_cur)) END
        || CASE WHEN v_rows = 1 THEN COALESCE(E'\n' || tg_escape(v_one), '') ELSE E'\n' || v_lines END
        || CASE WHEN v_dr IS NULL THEN COALESCE(E'\nНа что: ' || tg_escape(NULLIF(btrim(v_what), '')), '') ELSE '' END
        || format(E'\nДата: %s', to_char(v_when, 'DD.MM.YYYY'))
        || CASE WHEN v_who IS NOT NULL THEN E'\nНаписал: ' || tg_escape(v_who) ELSE '' END,
        NULL, 'other_spend');
      RETURN;
    END IF;

    IF v_nholders <> 1 THEN v_holder := NULL; END IF;
    PERFORM tg_send_chat(v_chat,
      COALESCE(v_link || E'\n', '')
      || format('💸 <b>Расход: −%s</b>', fin_fmt_money(v_total, v_cur))
      || CASE WHEN v_rows = 1 THEN COALESCE(E'\n' || tg_escape(v_one), '')
              ELSE E'\n' || v_lines END
      || CASE WHEN v_dr IS NULL THEN COALESCE(E'\nНа что: ' || tg_escape(NULLIF(btrim(v_what), '')), '') ELSE '' END
      || format(E'\nДата: %s', to_char(v_when, 'DD.MM.YYYY'))
      || CASE WHEN v_holder IS NOT NULL
              THEN format(E'\n%s: %s', tg_person_verb(v_holder, 'Потратил', 'Потратила'), tg_escape(tg_person_name(v_holder)))
              WHEN v_подпись <> '' THEN E'\n' || v_подпись ELSE '' END
      || tg_holders_block(p_account_id, v_holder, -v_total),
      v_reply);
    RETURN;
  END IF;

  PERFORM tg_send_chat(v_chat,
    COALESCE(v_link || E'\n', '')
    || format('💸 <b>Расход по «%s»: %s</b>', tg_escape(v_dept), fin_fmt_money(v_total, v_cur))
    || CASE WHEN v_rows = 1 THEN COALESCE(E'\n' || tg_escape(v_one), '')
            ELSE E'\n' || v_lines END
    || CASE WHEN v_dr IS NULL THEN COALESCE(E'\nНа что: ' || tg_escape(NULLIF(btrim(v_what), '')), '') ELSE '' END
    || format(E'\nДата: %s', to_char(v_when, 'DD.MM.YYYY'))
    || CASE WHEN v_подпись = '' THEN '' ELSE E'\n' || v_подпись END
    || format(E'\nНа руках: %s',
              fin_fmt_money(fin_private_account_balance(p_account_id), v_cur)),
    v_reply);
END;
$function$;

-- «На «X» отнесена трата» — блок держателей вместо общей суммы
DO $mig$
DECLARE v_def text; v_old CONSTANT text := $$    || format(E'\nНа руках: %s',
              fin_fmt_money(fin_private_account_balance(v_acc), p_currency)));$$;
BEGIN
  v_def := pg_get_functiondef('public.tg_notify_dept_incoming(uuid, numeric, text, text, text, uuid)'::regprocedure);
  IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
    RAISE EXCEPTION 'tg_notify_dept_incoming: замена должна найтись ровно один раз';
  END IF;
  v_def := replace(v_def, v_old, $$    || CASE WHEN tg_chat_money_by_holder(v_chat) THEN tg_holders_block(v_acc)
            ELSE format(E'\nНа руках: %s',
              fin_fmt_money(fin_private_account_balance(v_acc), p_currency)) END);$$);
  EXECUTE v_def;
END
$mig$;

-- Ответ бота на заявку: в чате с новой подачей — блок держателей того же счёта
DO $mig$
DECLARE v_def text; v_old CONSTANT text := E'    v_bal_line := COALESCE(v_bal_line, \'\');\n';
BEGIN
  v_def := pg_get_functiondef('public.tg_post_draft(uuid, jsonb, uuid, text, uuid, boolean)'::regprocedure);
  IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
    RAISE EXCEPTION 'tg_post_draft: замена должна найтись ровно один раз';
  END IF;
  v_def := replace(v_def, v_old, v_old
    || E'    IF v_bal_acc IS NOT NULL AND tg_chat_money_by_holder(v_d.chat_id)\n'
    || E'       AND tg_holders_block(v_bal_acc) <> \'\' THEN\n'
    || E'      v_bal_line := tg_holders_block(v_bal_acc);  -- 896\n'
    || E'    END IF;\n');
  EXECUTE v_def;
END
$mig$;

-- 18.12: тема создана ботом в чате Кафе (createForumTopic → 616) и закрыта (closeForumTopic):
-- писать в неё может только бот. Привязка:
UPDATE tg_chat_links SET topic_other_spend = 616 WHERE chat_id = -1003433058678 AND is_active;
