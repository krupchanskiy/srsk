-- 901: напоминание о сверке держателю (ВГ 18.12.2026, шаг 5).
-- Только при движении за последние 7 дней (ВГ: не спамить) И с последней (сошедшейся) сверки потрачено ≥ 20 000 ₹ или прошло ≥ 30 дней →
-- одно сообщение в чат департамента с тегом и кнопками «🧮 Сверить» / «📒 Выписка».
-- Не чаще раза в неделю на человека и счёт. Пока только чаты с «На руках» по людям (money_by_holder — Кафе).
-- Порог 20 000 — только для ₹; у других валют — только правило 30 дней.
-- «С последней сверки» — по времени ввода операций (created_at), как в /мои (899).

CREATE TABLE IF NOT EXISTS tg_reconcile_reminders (
  person_id uuid NOT NULL,
  account_id uuid NOT NULL REFERENCES fin_accounts(id),
  sent_at timestamptz NOT NULL DEFAULT now(),
  spent numeric, days int
);
CREATE INDEX IF NOT EXISTS tg_reconcile_reminders_idx ON tg_reconcile_reminders (person_id, account_id, sent_at DESC);
ALTER TABLE tg_reconcile_reminders ENABLE ROW LEVEL SECURITY;

-- p_dry: только показать, кому ушло бы, ничего не отправлять и не записывать
CREATE OR REPLACE FUNCTION tg_reconcile_remind(p_dry boolean DEFAULT false)
RETURNS TABLE (chat_id bigint, person text, spent numeric, days int, text text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  r record; v_text text; v_tg bigint; v_who text; v_reason text; v_id bigint;
BEGIN
  FOR r IN
    WITH h AS (
      SELECT DISTINCT l.chat_id, ac.id AS account_id, ac.currency_code, ac.department_id, d.name AS dept,
             p.holder_person_id AS person_id
        FROM tg_chat_links l
        JOIN fin_accounts ac ON ac.department_id = l.department_id AND ac.kind = 'custodial'
        JOIN fin_departments d ON d.id = ac.department_id
        JOIN fin_postings p ON p.account_id = ac.id AND p.holder_person_id IS NOT NULL
       WHERE l.is_active AND l.money_by_holder
    ), s AS (
      SELECT h.*,
             (SELECT max(rc.created_at) FROM fin_holder_reconciliations rc
               WHERE rc.account_id = h.account_id AND rc.person_id = h.person_id AND rc.matched) AS last_recon,
             (SELECT min(o.created_at) FROM fin_postings p JOIN fin_operations o ON o.id = p.operation_id
               WHERE p.account_id = h.account_id AND p.holder_person_id = h.person_id) AS first_op
        FROM h
    ), m AS (
      SELECT s.*,
             COALESCE(s.last_recon, s.first_op) AS since,
             -- потрачено с рук после сверки: расходы минус их сторно, без «трат других департаментов»
             (SELECT COALESCE(sum(CASE p.direction WHEN 'out' THEN p.amount ELSE -p.amount END), 0)
                FROM fin_postings p JOIN fin_operations o ON o.id = p.operation_id
               WHERE p.account_id = s.account_id AND p.holder_person_id = s.person_id AND NOT p.other_dept_spend
                 AND o.created_at > COALESCE(s.last_recon, '-infinity')
                 AND NOT EXISTS (SELECT 1 FROM fin_postings p2 WHERE p2.operation_id = o.id AND p2.id <> p.id)) AS spent,
             EXISTS (SELECT 1 FROM fin_postings p JOIN fin_operations o ON o.id = p.operation_id
                      WHERE p.account_id = s.account_id AND p.holder_person_id = s.person_id
                        AND o.created_at > COALESCE(s.last_recon, '-infinity')) AS has_ops,
             (SELECT COALESCE(sum(CASE p.direction WHEN 'in' THEN p.amount ELSE -p.amount END), 0)
                FROM fin_postings p WHERE p.account_id = s.account_id AND p.holder_person_id = s.person_id
                 AND NOT p.other_dept_spend) AS balance
        FROM s
    )
    SELECT m.*, (now()::date - (m.since AT TIME ZONE 'Asia/Kolkata')::date) AS days_since
      FROM m
     WHERE m.has_ops
       -- главное правило ВГ: напоминать только при свежем движении — операции за последние 7 дней.
       -- Нет движения — молчим, сколько бы ни прошло со сверки (не спамить людям).
       AND EXISTS (SELECT 1 FROM fin_postings p JOIN fin_operations o ON o.id = p.operation_id
                    WHERE p.account_id = m.account_id AND p.holder_person_id = m.person_id
                      AND o.created_at > now() - interval '7 days')
       AND ((m.currency_code = 'INR' AND m.spent >= 20000)
            OR (now() - m.since >= interval '30 days'))
       AND NOT (m.balance = 0 AND m.last_recon IS NULL AND m.spent = 0)
       AND NOT EXISTS (SELECT 1 FROM tg_reconcile_reminders x
                        WHERE x.person_id = m.person_id AND x.account_id = m.account_id
                          AND x.sent_at > now() - interval '7 days')
  LOOP
    SELECT u.tg_user_id INTO v_tg FROM tg_user_links u WHERE u.vaishnava_id = r.person_id LIMIT 1;
    v_who := CASE WHEN v_tg IS NOT NULL
                  THEN format('<a href="tg://user?id=%s">%s</a>', v_tg, tg_escape(tg_person_name(r.person_id)))
                  ELSE tg_escape(tg_person_name(r.person_id)) END;
    v_reason := CASE
      WHEN r.last_recon IS NULL THEN format('сверки ещё не было, за всё время потрачено %s', fin_fmt_money(r.spent, r.currency_code))
      WHEN r.currency_code = 'INR' AND r.spent >= 20000
        THEN format('с последней сверки %s потрачено %s', to_char(r.last_recon AT TIME ZONE 'Asia/Kolkata', 'DD.MM'), fin_fmt_money(r.spent, r.currency_code))
      ELSE format('последняя сверка была %s дн. назад', r.days_since) END;
    v_text := format(E'🧮 %s, пора сверить деньги %s на руках: %s.\nПересчитайте, пожалуйста, и нажмите «🧮 Сверить».',
                     v_who, tg_escape(r.dept), v_reason);

    chat_id := r.chat_id; person := tg_person_name(r.person_id); spent := r.spent; days := r.days_since; text := v_text;
    RETURN NEXT;

    IF NOT p_dry THEN
      INSERT INTO tg_reconcile_reminders (person_id, account_id, spent, days)
      VALUES (r.person_id, r.account_id, r.spent, r.days_since);
      INSERT INTO tg_outbox (chat_id, text, kind, reply_markup)
      VALUES (r.chat_id, v_text, 'finance', jsonb_build_object('inline_keyboard', jsonb_build_array(jsonb_build_array(
                jsonb_build_object('text', '🧮 Сверить', 'callback_data', format('rs:%s:%s', r.currency_code, r.person_id)),
                jsonb_build_object('text', '📒 Выписка', 'callback_data', format('my:s:%s', r.person_id))))))
      RETURNING id INTO v_id;
      PERFORM tg_outbox_try(v_id);
    END IF;
  END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION tg_reconcile_remind(boolean) FROM PUBLIC, anon, authenticated;

-- каждый день в 10:00 по Индии, вместе с другими напоминаниями
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'tg-reconcile-remind';
SELECT cron.schedule('tg-reconcile-remind', '30 4 * * *', 'SELECT count(*) FROM public.tg_reconcile_remind()');
