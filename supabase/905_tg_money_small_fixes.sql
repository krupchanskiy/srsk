-- 905: три мелочи после проверки Кафе (ВГ 18.12.2026, «Телеграм-бот 5»). Только чаты с money_by_holder.
--  1. Отмена в /мои и /сводке — в той же строке, что и отменённое, минусом:
--     отменённый расход уменьшает «🔴 Потратил(а)» («• Отмена: Продукты — −500 ₹»), а не попадает
--     в «🟢 Получил(а)»; отменённая выдача уменьшает «Получил(а)» («отмена, Касса ДДС»).
--     «Было + получил − потратил − отдал = на руках» сохраняется.
--  2. Ответ бота на трату с разбивкой на статьи: «🔴 Потрачено: −N», строки, «Потратил(а): X»,
--     «На руках департамента» было → стало (раньше — старое «💸 Проведён расход»).
--  3. Отмена «траты другого департамента» больше не молчит: «❌ Отменена трата за «Кафе»: N»
--     в теме «Траты других департаментов» — одно сообщение на операцию.
-- Правки точечные, текстом по действующим функциям: каждая замена обязана найтись ровно один раз.

CREATE OR REPLACE FUNCTION tg_notify_other_spend_reversal(p_posting uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  r fin_postings%ROWTYPE; v_acc fin_accounts%ROWTYPE; v_chat bigint; v_dept text;
  v_type text; v_orig uuid; v_orig_type text; v_orig_date date; v_reason text;
  v_total numeric; v_rows int; v_one text; v_lines text;
BEGIN
  SELECT * INTO r FROM fin_postings WHERE id = p_posting;
  IF NOT FOUND OR NOT r.other_dept_spend OR r.direction <> 'in' THEN RETURN; END IF;
  SELECT o.type::text, o.original_operation_id, NULLIF(btrim(o.reason), '') INTO v_type, v_orig, v_reason
    FROM fin_operations o WHERE o.id = r.operation_id;
  IF v_type <> 'reversal' THEN RETURN; END IF;
  SELECT type::text, occurred_on INTO v_orig_type, v_orig_date FROM fin_operations WHERE id = v_orig;
  IF v_orig_type <> 'expense' THEN RETURN; END IF;   -- отмену выдачи из пары не показываем: одно сообщение на трату
  -- одно сообщение на операцию: пишет первая по id проводка
  IF r.id <> (SELECT p.id FROM fin_postings p WHERE p.operation_id = r.operation_id AND p.account_id = r.account_id
                AND p.direction = 'in' AND p.other_dept_spend ORDER BY p.id LIMIT 1) THEN RETURN; END IF;
  SELECT * INTO v_acc FROM fin_accounts WHERE id = r.account_id;
  SELECT l.chat_id, d.name INTO v_chat, v_dept
    FROM tg_chat_links l JOIN fin_departments d ON d.id = l.department_id
   WHERE l.department_id = v_acc.department_id AND l.is_active;
  IF v_chat IS NULL OR NOT tg_chat_money_by_holder(v_chat) THEN RETURN; END IF;

  SELECT sum(p.amount), count(*), min(c.name),
         string_agg(format('• %s — %s', tg_escape(COALESCE(c.name, '—')), fin_fmt_money(p.amount, v_acc.currency_code)),
                    E'\n' ORDER BY p.amount DESC)
    INTO v_total, v_rows, v_one, v_lines
    FROM fin_postings p LEFT JOIN fin_categories c ON c.id = p.category_id
   WHERE p.operation_id = r.operation_id AND p.account_id = r.account_id AND p.direction = 'in' AND p.other_dept_spend;

  PERFORM tg_send_chat(v_chat,
    format('❌ <b>Отменена трата за «%s»: %s</b>', tg_escape(v_dept), fin_fmt_money(v_total, v_acc.currency_code))
    || CASE WHEN v_rows = 1 THEN COALESCE(E'\n' || tg_escape(v_one), '') ELSE E'\n' || v_lines END
    || format(E'\nДата траты: %s', to_char(v_orig_date, 'DD.MM.YYYY'))
    || format(E'\nПричина: %s', tg_escape(COALESCE(v_reason, 'не указана'))),
    NULL, 'other_spend');
END;
$function$;

REVOKE ALL ON FUNCTION tg_notify_other_spend_reversal(uuid) FROM PUBLIC, anon, authenticated;

DO $mig$
DECLARE v_def text; v_pair text[]; v_job record;
BEGIN
  FOR v_job IN
    SELECT * FROM (VALUES
      -- 1. /мои: отмена — в строке отменённого, с обратным знаком
      ('public.tg_my_statement(bigint, uuid, integer, boolean)'::regprocedure, ARRAY[
        [E'    SELECT p.direction::text, o.occurred_on,\n           (SELECT string_agg(DISTINCT',
         E'    SELECT CASE WHEN o.original_operation_id IS NULL THEN p.direction::text\n'
         || E'                WHEN p.direction = \'in\' THEN \'out\' ELSE \'in\' END, o.occurred_on,  -- 905\n'
         || E'           CASE WHEN o.original_operation_id IS NOT NULL THEN \'отмена, \' ELSE \'\' END || (SELECT string_agg(DISTINCT'],
        [E'           p.amount,\n           EXISTS',
         E'           CASE WHEN o.original_operation_id IS NULL THEN p.amount ELSE -p.amount END,  -- 905\n           EXISTS']
      ]),
      -- 1. /сводка: то же
      ('public.tg_dept_summary(bigint, integer)'::regprocedure, ARRAY[
        [E'  SELECT p.account_id, p.direction::text, p.holder_person_id, p.other_dept_spend,',
         E'  SELECT p.account_id, CASE WHEN o.original_operation_id IS NULL THEN p.direction::text\n'
         || E'                            WHEN p.direction = \'in\' THEN \'out\' ELSE \'in\' END,  -- 905\n'
         || E'         p.holder_person_id, p.other_dept_spend,'],
        [E'         p.amount\n    FROM fin_postings p JOIN win o',
         E'         CASE WHEN o.original_operation_id IS NULL THEN p.amount ELSE -p.amount END  -- 905\n    FROM fin_postings p JOIN win o']
      ]),
      -- 2. ответ на трату с разбивкой
      ('public.tg_post_draft(uuid, jsonb, uuid, text, uuid, boolean)'::regprocedure, ARRAY[
        [E'    ELSE\n      PERFORM tg_send_chat(v_d.chat_id,\n        format(\'💸 <b>Проведён расход: %s</b>\', fin_fmt_money(v_d.amount, v_d.currency))',
         E'    ELSIF tg_chat_money_by_holder(v_d.chat_id) THEN  -- 905\n'
         || E'      PERFORM tg_send_chat(v_d.chat_id,\n'
         || E'        format(\'🔴 <b>Потрачено: −%s</b>\', fin_fmt_money(v_d.amount, v_d.currency))\n'
         || E'        || COALESCE(E\'\\n\' || v_own_summary, \'\')\n'
         || E'        || CASE WHEN v_holder IS NOT NULL THEN format(E\'\\n%s: %s\', tg_person_verb(v_holder, \'Потратил\', \'Потратила\'), tg_escape(tg_person_name(v_holder))) ELSE \'\' END\n'
         || E'        || v_note_tg\n'
         || E'        || CASE WHEN v_src_is_dept THEN tg_holders_block(v_acc, v_holder, -v_d.amount) ELSE v_bal_line END,\n'
         || E'        v_d.source_message_id);\n'
         || E'    ELSE\n      PERFORM tg_send_chat(v_d.chat_id,\n        format(\'💸 <b>Проведён расход: %s</b>\', fin_fmt_money(v_d.amount, v_d.currency))']
      ]),
      -- 3. отмена траты другого департамента: в очередь, при фиксации — сообщение в теме
      ('public.tg_notify_dept_credit()'::regprocedure, ARRAY[
        [E'  IF NEW.other_dept_spend THEN RETURN NEW; END IF;\n',
         E'  IF NEW.other_dept_spend THEN\n'
         || E'    IF v_optype = \'reversal\' AND NEW.direction = \'in\' AND tg_chat_money_by_holder(v_chat) THEN  -- 905\n'
         || E'      INSERT INTO tg_posting_notify_queue (posting_id) VALUES (NEW.id) ON CONFLICT DO NOTHING;\n'
         || E'    END IF;\n'
         || E'    RETURN NEW;\n'
         || E'  END IF;\n']
      ]),
      ('public.tg_notify_posting(uuid)'::regprocedure, ARRAY[
        [E'  IF NOT FOUND OR r.other_dept_spend THEN RETURN; END IF;\n',
         E'  IF NOT FOUND THEN RETURN; END IF;\n'
         || E'  IF r.other_dept_spend THEN PERFORM tg_notify_other_spend_reversal(p_posting); RETURN; END IF;  -- 905\n']
      ])
    ) AS t(oid, pairs)
  LOOP
    v_def := pg_get_functiondef(v_job.oid);
    FOREACH v_pair SLICE 1 IN ARRAY v_job.pairs LOOP
      IF (length(v_def) - length(replace(v_def, v_pair[1], ''))) / length(v_pair[1]) <> 1 THEN
        RAISE EXCEPTION '%: замена должна найтись ровно один раз: %', v_job.oid, v_pair[1];
      END IF;
      v_def := replace(v_def, v_pair[1], v_pair[2]);
    END LOOP;
    EXECUTE v_def;
  END LOOP;
END
$mig$;
