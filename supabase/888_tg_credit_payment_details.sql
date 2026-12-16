-- Приход в кассу департамента: одно сообщение на оплату и понятно, откуда деньги.
--
-- Было (16.12, свадьба): оплата Канай Кришны даса наличными в кассу Ашиша
-- разложена по балансам (проживание + доп.) — бот прислал два «📥 Приход»
-- без плательщика и мероприятия, держателю непонятно, что за деньги.
--
-- Стало: для прихода (payment / income / donation) строки складываются в
-- одно сообщение на (операция, счёт):
--   📥 Оплата от участника: +170 500 ₹      ← статья, если она одна; иначе «Приход»
--   От: Канай Кришна дас                    ← плательщик / участник
--   Мероприятие: Свадьба                    ← объект учёта (ретрит/проект)
--   • проживание — 149 502 ₹               ← разбивка, если частей больше одной
--   Наличными                               ← способ оплаты
--   На что / Пояснение / Провёл / На руках — как раньше
--
-- Как: строки операции вставляются по одной, поэтому строчный триггер не
-- знает, будут ли ещё части. Он кладёт (операция, счёт) в очередь (решение
-- «глушить ли чат» принимается здесь же, в момент вставки, как раньше),
-- а отложенный триггер на очереди срабатывает при фиксации транзакции —
-- тогда все строки уже есть — и шлёт одно сообщение.
-- Остальные виды (выдачи, расходы, возвраты, сторно) не меняются.

CREATE TABLE IF NOT EXISTS public.tg_credit_notify_queue (
  operation_id uuid NOT NULL,
  account_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (operation_id, account_id)
);
ALTER TABLE public.tg_credit_notify_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tg_credit_notify_queue FROM anon, authenticated;

-- 1. Строчный триггер: приход — в очередь, остальное — как было.
CREATE OR REPLACE FUNCTION public.tg_notify_dept_credit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_acc fin_accounts%ROWTYPE;
  v_optype text;
  v_orig_type text;
  v_orig_op uuid;
  v_reason text;
  v_comment text;
  v_created_by uuid;
  v_chat bigint;
  v_bal numeric;
  v_head text;
  v_sign text;
  v_amount text;
  v_text text;
  v_other_acc text;
  v_other_dept text;
  v_purpose text;
  v_reply_to bigint;
  v_src_chat bigint;
  v_dr uuid;
  v_link text;
  v_who text;
  v_note text; v_note_who text;
BEGIN
  IF COALESCE(current_setting('tg.suppress_chat_notify', true), '') = '1' THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_acc FROM fin_accounts WHERE id = NEW.account_id;
  IF v_acc.department_id IS NULL OR v_acc.kind <> 'custodial' THEN RETURN NEW; END IF;

  SELECT chat_id INTO v_chat FROM tg_chat_links
   WHERE department_id = v_acc.department_id AND is_active;
  IF v_chat IS NULL THEN RETURN NEW; END IF;

  SELECT o.type::text,
         (SELECT oo.type::text FROM fin_operations oo WHERE oo.id = o.original_operation_id),
         o.original_operation_id,
         NULLIF(btrim(o.reason), ''),
         NULLIF(btrim(o.comment), ''),
         o.created_by
    INTO v_optype, v_orig_type, v_orig_op, v_reason, v_comment, v_created_by
    FROM fin_operations o WHERE o.id = NEW.operation_id;

  -- Приход: одно сообщение на операцию — собирается при фиксации (888).
  IF NEW.direction = 'in' AND v_optype IN ('payment', 'income', 'donation') THEN
    INSERT INTO tg_credit_notify_queue (operation_id, account_id)
    VALUES (NEW.operation_id, NEW.account_id)
    ON CONFLICT DO NOTHING;
    RETURN NEW;
  END IF;

  SELECT a2.name, d2.name
    INTO v_other_acc, v_other_dept
    FROM fin_postings p2
    JOIN fin_accounts a2 ON a2.id = p2.account_id
    LEFT JOIN fin_departments d2 ON d2.id = a2.department_id
   WHERE p2.operation_id = NEW.operation_id
     AND p2.direction <> NEW.direction
   LIMIT 1;

  SELECT NULLIF(btrim(dr.purpose), ''),
         dr.source_message_id,
         dr.chat_id,
         dr.id,
         NULLIF(btrim(dr.note), '')
    INTO v_purpose, v_reply_to, v_src_chat, v_dr, v_note
    FROM tg_drafts dr
   WHERE dr.id IN (SELECT dop.draft_id FROM tg_draft_operations dop
                    WHERE dop.operation_id = COALESCE(v_orig_op, NEW.operation_id))
      OR dr.operation_id = COALESCE(v_orig_op, NEW.operation_id)
      OR dr.id = COALESCE(v_orig_op, NEW.operation_id)
   LIMIT 1;

  IF v_src_chat IS DISTINCT FROM v_chat THEN
    v_reply_to := NULL;
    IF v_dr IS NOT NULL THEN v_link := tg_source_link_line(v_dr); END IF;
  END IF;

  -- Оплата труда, заведённая на сайте, — в чат не пишем (см. 682).
  IF v_dr IS NULL AND NEW.category_id IS NOT NULL
     AND NEW.category_id = (SELECT id FROM fin_categories WHERE code = 'dept_labor') THEN
    RETURN NEW;
  END IF;

  -- Черновика бота нет — операция заведена прямо на сайте. Комментарий,
  -- который вписал администратор, и есть «на что»/«кому», плюс кто провёл.
  IF v_dr IS NULL THEN
    v_purpose := v_comment;
    IF v_created_by IS NOT NULL THEN
      SELECT COALESCE(NULLIF(v.spiritual_name, ''),
                      NULLIF(TRIM(COALESCE(v.first_name,'') || ' ' || COALESCE(v.last_name,'')), ''))
        INTO v_who FROM vaishnavas v WHERE v.user_id = v_created_by;
    END IF;
  END IF;

  v_sign := CASE WHEN NEW.direction = 'in' THEN '+' ELSE '−' END;
  v_amount := v_sign || fin_fmt_money(NEW.amount, v_acc.currency_code);

  v_head := CASE
    WHEN v_optype = 'transfer' AND NEW.direction = 'in' AND v_other_dept IS NOT NULL
      THEN format('📥 <b>Получено от «%s»: %s</b>', tg_escape(v_other_dept), v_amount)
    WHEN v_optype = 'transfer' AND NEW.direction = 'in'
      THEN format('📥 <b>Выдано под отчёт: %s</b>', v_amount)
    WHEN v_optype = 'transfer' AND NEW.direction = 'out' AND v_other_dept IS NOT NULL
      THEN format('🔁 <b>Передано «%s»: %s</b>', tg_escape(v_other_dept), v_amount)
    WHEN v_optype = 'transfer' AND NEW.direction = 'out'
      THEN format('📤 <b>Возвращено в кассу: %s</b>', v_amount)
    WHEN v_optype = 'expense'  THEN format('💸 <b>Проведён расход: %s</b>', v_amount)
    WHEN v_optype = 'refund'   THEN format('↩️ <b>Возврат: %s</b>', v_amount)
    WHEN v_optype = 'reversal' AND v_orig_type = 'transfer'
      THEN format('❌ <b>Выдача отменена: %s</b>', v_amount)
    WHEN v_optype = 'reversal' AND v_orig_type = 'expense'
      THEN format('❌ <b>Расход отменён: %s</b>', v_amount)
    WHEN v_optype = 'reversal' THEN format('❌ <b>Операция отменена: %s</b>', v_amount)
    WHEN NEW.direction = 'in'  THEN format('📥 <b>Приход: %s</b>', v_amount)
    ELSE format('📤 <b>Списание: %s</b>', v_amount)
  END;

  v_text := v_head;

  IF v_optype = 'transfer' AND v_other_acc IS NOT NULL THEN
    v_text := v_text || format(E'\n%s: %s',
      CASE WHEN NEW.direction = 'in' THEN 'Со счёта' ELSE 'На счёт' END,
      tg_escape(v_other_acc));
  END IF;

  IF v_purpose IS NOT NULL AND v_reply_to IS NULL AND v_link IS NULL THEN
    v_text := v_text || format(E'\nНа что: %s', tg_escape(v_purpose));
  END IF;

  -- пояснение пишет тот, кто проводит прямо сейчас (auth.uid())
  IF v_note IS NOT NULL THEN
    SELECT COALESCE(NULLIF(v.spiritual_name, ''),
                    NULLIF(TRIM(COALESCE(v.first_name,'') || ' ' || COALESCE(v.last_name,'')), ''))
      INTO v_note_who FROM vaishnavas v WHERE v.user_id = auth.uid() LIMIT 1;
    v_text := v_text || format(E'\nПояснение%s: %s',
                               COALESCE(' (' || tg_escape(v_note_who) || ')', ''), tg_escape(v_note));
  END IF;

  IF v_who IS NOT NULL THEN
    v_text := v_text || format(E'\nПровёл: %s', tg_escape(v_who));
  END IF;

  IF v_optype = 'reversal' THEN
    v_text := v_text || format(E'\nПричина: %s', tg_escape(COALESCE(v_reason, 'не указана')));
  END IF;

  SELECT COALESCE(SUM(CASE direction WHEN 'in' THEN amount ELSE -amount END), 0)
    INTO v_bal FROM fin_postings WHERE account_id = NEW.account_id;

  v_text := v_text || format(E'\nНа руках у департамента: %s',
                             fin_fmt_money(v_bal, v_acc.currency_code));

  PERFORM tg_send_chat(v_chat, COALESCE(v_link || E'\n', '') || v_text, v_reply_to);
  RETURN NEW;
END;
$function$;

-- 2. Текст сообщения о приходе (отдельно — чтобы можно было посмотреть без отправки).
CREATE OR REPLACE FUNCTION public.tg_credit_payment_text(p_operation_id uuid, p_account_id uuid)
 RETURNS TABLE (chat_id bigint, body text, reply_to bigint)
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_acc fin_accounts%ROWTYPE;
  v_chat bigint;
  v_op fin_operations%ROWTYPE;
  v_total numeric;
  v_ncat int;
  v_cat text;
  v_payer uuid;
  v_payer_name text;
  v_objects text;
  v_channels text;
  v_lines text;
  v_nlines int;
  v_purpose text;
  v_reply_to bigint;
  v_src_chat bigint;
  v_dr uuid;
  v_link text;
  v_who text;
  v_note text; v_note_who text;
  v_bal numeric;
  v_text text;
BEGIN
  SELECT * INTO v_acc FROM fin_accounts WHERE id = p_account_id;
  SELECT l.chat_id INTO v_chat FROM tg_chat_links l
   WHERE l.department_id = v_acc.department_id AND l.is_active;
  IF v_chat IS NULL THEN RETURN; END IF;

  SELECT * INTO v_op FROM fin_operations WHERE id = p_operation_id;

  SELECT SUM(p.amount), COUNT(DISTINCT p.category_id), MIN(c.name)
    INTO v_total, v_ncat, v_cat
    FROM fin_postings p LEFT JOIN fin_categories c ON c.id = p.category_id
   WHERE p.operation_id = p_operation_id AND p.account_id = p_account_id AND p.direction = 'in';
  IF v_total IS NULL THEN RETURN; END IF;

  -- плательщик: указанный в операции, иначе единственный участник
  v_payer := v_op.payer_contact_id;
  IF v_payer IS NULL THEN
    SELECT CASE WHEN COUNT(DISTINCT p.participant_id) = 1 THEN MIN(p.participant_id::text)::uuid END
      INTO v_payer FROM fin_postings p
     WHERE p.operation_id = p_operation_id AND p.participant_id IS NOT NULL;
  END IF;
  IF v_payer IS NOT NULL THEN
    SELECT COALESCE(NULLIF(v.spiritual_name, ''),
                    NULLIF(TRIM(COALESCE(v.first_name,'') || ' ' || COALESCE(v.last_name,'')), ''))
      INTO v_payer_name FROM vaishnavas v WHERE v.id = v_payer;
  END IF;

  SELECT string_agg(DISTINCT ao.display_name, ', ')
    INTO v_objects
    FROM fin_postings p JOIN fin_accounting_objects ao ON ao.id = p.object_id
   WHERE p.operation_id = p_operation_id AND p.account_id = p_account_id AND p.direction = 'in';

  SELECT string_agg(DISTINCT CASE p.payment_channel::text
                      WHEN 'cash' THEN 'наличными'
                      WHEN 'card' THEN 'картой'
                      WHEN 'bank_transfer' THEN 'переводом'
                      WHEN 'paypal' THEN 'PayPal' END, ', ')
    INTO v_channels
    FROM fin_postings p
   WHERE p.operation_id = p_operation_id AND p.account_id = p_account_id AND p.direction = 'in';

  -- разбивка: по балансу участника, иначе по статье
  SELECT string_agg(format('• %s — %s', tg_escape(x.label), fin_fmt_money(x.amt, v_acc.currency_code)),
                    E'\n' ORDER BY x.amt DESC),
         COUNT(*)
    INTO v_lines, v_nlines
    FROM (
      SELECT COALESCE(CASE p.participant_balance_kind::text
                        WHEN 'accommodation' THEN 'проживание'
                        WHEN 'meals'         THEN 'питание'
                        WHEN 'org_fee'       THEN 'оргвзнос'
                        WHEN 'extra'         THEN 'дополнительно'
                      END, c.name, 'без статьи') AS label,
             SUM(p.amount) AS amt
        FROM fin_postings p LEFT JOIN fin_categories c ON c.id = p.category_id
       WHERE p.operation_id = p_operation_id AND p.account_id = p_account_id AND p.direction = 'in'
       GROUP BY 1
    ) x;

  SELECT NULLIF(btrim(dr.purpose), ''), dr.source_message_id, dr.chat_id, dr.id, NULLIF(btrim(dr.note), '')
    INTO v_purpose, v_reply_to, v_src_chat, v_dr, v_note
    FROM tg_drafts dr
   WHERE dr.id IN (SELECT dop.draft_id FROM tg_draft_operations dop WHERE dop.operation_id = p_operation_id)
      OR dr.operation_id = p_operation_id
      OR dr.id = p_operation_id
   LIMIT 1;

  IF v_src_chat IS DISTINCT FROM v_chat THEN
    v_reply_to := NULL;
    IF v_dr IS NOT NULL THEN v_link := tg_source_link_line(v_dr); END IF;
  END IF;

  IF v_dr IS NULL THEN
    v_purpose := NULLIF(btrim(v_op.comment), '');
    IF v_op.created_by IS NOT NULL THEN
      SELECT COALESCE(NULLIF(v.spiritual_name, ''),
                      NULLIF(TRIM(COALESCE(v.first_name,'') || ' ' || COALESCE(v.last_name,'')), ''))
        INTO v_who FROM vaishnavas v WHERE v.user_id = v_op.created_by;
    END IF;
  END IF;

  v_text := format('📥 <b>%s: +%s</b>',
                   tg_escape(CASE WHEN v_ncat = 1 AND v_cat IS NOT NULL THEN v_cat ELSE 'Приход' END),
                   fin_fmt_money(v_total, v_acc.currency_code));

  IF v_payer_name IS NOT NULL THEN
    v_text := v_text || format(E'\nОт: %s', tg_escape(v_payer_name));
  END IF;
  IF v_objects IS NOT NULL THEN
    v_text := v_text || format(E'\nМероприятие: %s', tg_escape(v_objects));
  END IF;
  IF v_nlines > 1 THEN
    v_text := v_text || E'\n' || v_lines;
  END IF;
  IF v_channels IS NOT NULL THEN
    v_text := v_text || E'\n' || upper(left(v_channels, 1)) || substr(v_channels, 2);
  END IF;

  IF v_purpose IS NOT NULL AND v_reply_to IS NULL AND v_link IS NULL THEN
    v_text := v_text || format(E'\nНа что: %s', tg_escape(v_purpose));
  END IF;

  IF v_note IS NOT NULL THEN
    SELECT COALESCE(NULLIF(v.spiritual_name, ''),
                    NULLIF(TRIM(COALESCE(v.first_name,'') || ' ' || COALESCE(v.last_name,'')), ''))
      INTO v_note_who FROM vaishnavas v WHERE v.user_id = auth.uid() LIMIT 1;
    v_text := v_text || format(E'\nПояснение%s: %s',
                               COALESCE(' (' || tg_escape(v_note_who) || ')', ''), tg_escape(v_note));
  END IF;

  IF v_who IS NOT NULL THEN
    v_text := v_text || format(E'\nПровёл: %s', tg_escape(v_who));
  END IF;

  SELECT COALESCE(SUM(CASE direction WHEN 'in' THEN amount ELSE -amount END), 0)
    INTO v_bal FROM fin_postings WHERE account_id = p_account_id;
  v_text := v_text || format(E'\nНа руках у департамента: %s', fin_fmt_money(v_bal, v_acc.currency_code));

  chat_id := v_chat;
  body := COALESCE(v_link || E'\n', '') || v_text;
  reply_to := v_reply_to;
  RETURN NEXT;
END;
$function$;

REVOKE ALL ON FUNCTION public.tg_credit_payment_text(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- 3. Отложенный триггер на очереди: при фиксации — одно сообщение.
CREATE OR REPLACE FUNCTION public.tg_notify_dept_credit_flush()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r record;
BEGIN
  DELETE FROM tg_credit_notify_queue
   WHERE operation_id = NEW.operation_id AND account_id = NEW.account_id;
  -- откатили/удалили сами строки — молчим
  FOR r IN SELECT * FROM tg_credit_payment_text(NEW.operation_id, NEW.account_id) LOOP
    PERFORM tg_send_chat(r.chat_id, r.body, r.reply_to);
  END LOOP;
  RETURN NULL;
END;
$function$;

DROP TRIGGER IF EXISTS trg_tg_notify_dept_credit_flush ON public.tg_credit_notify_queue;
CREATE CONSTRAINT TRIGGER trg_tg_notify_dept_credit_flush
  AFTER INSERT ON public.tg_credit_notify_queue
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.tg_notify_dept_credit_flush();
