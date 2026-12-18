-- Значки в новой подаче сообщений о деньгах (ВГ 18.12.2026, вариант А):
-- 🟢 деньги пришли на руки (выдано, приход), 🔴 потрачено, ⚪ ушли с рук (возврат, передано),
-- ❌ отмена — без изменений. «Расход» → «Потрачено». Только чаты с money_by_holder (896).
DO $mig$
DECLARE v_def text; v_pair text[]; v_job record;
BEGIN
  FOR v_job IN
    SELECT * FROM (VALUES
      ('public.tg_notify_posting(uuid)'::regprocedure, ARRAY[
        ['📥 <b>Выдано на руки: ', '🟢 <b>Выдано на руки: '],
        ['📥 <b>Выдано на сдачу: ', '🟢 <b>Выдано на сдачу: '],
        ['📥 <b>Выдано под отчёт: ', '🟢 <b>Выдано под отчёт: '],
        ['🔁 <b>Передано «', '⚪ <b>Передано «'],
        ['📤 <b>Возвращено в кассу: ', '⚪ <b>Возвращено в кассу: '],
        ['💸 <b>Расход: ', '🔴 <b>Потрачено: '],
        ['📥 <b>Приход: ', '🟢 <b>Приход: '],
        ['📤 <b>Списание: ', '🔴 <b>Списание: ']
      ]),
      ('public.tg_notify_dept_expense(uuid, uuid, text, text, text)'::regprocedure, ARRAY[
        ['💸 <b>Расход: −%s</b>', '🔴 <b>Потрачено: −%s</b>']
      ]),
      ('public.tg_credit_payment_text(uuid, uuid)'::regprocedure, ARRAY[
        [$$format('📥 <b>%s: +%s</b>', $$,
         $$format('%s <b>%s: +%s</b>', CASE WHEN tg_chat_money_by_holder(v_chat) THEN '🟢' ELSE '📥' END, $$]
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
