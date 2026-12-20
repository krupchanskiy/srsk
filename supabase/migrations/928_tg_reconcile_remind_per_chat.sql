-- 928: напоминание о сверке можно выключить для отдельного чата (ВГ 20.12).
-- Завод: взаимозачёт с ВГ, деньги ходят туда-сюда — напоминание мешает.
-- /мои, /сводка и «🧮 Сверить» работают как прежде, не приходит только напоминание по cron.

ALTER TABLE tg_chat_links ADD COLUMN IF NOT EXISTS reconcile_remind boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN tg_chat_links.reconcile_remind IS 'false — не присылать в чат напоминание «пора сверить деньги» (tg_reconcile_remind)';

UPDATE tg_chat_links SET reconcile_remind = false
 WHERE chat_id = -1004432987624 AND department_id = '37c1cfb8-540c-4b52-b18f-4860ea544f4f'; -- Завод

DO $$
DECLARE v_def text; v_new text;
BEGIN
  v_def := pg_get_functiondef('public.tg_reconcile_remind'::regproc);
  v_new := replace(v_def, 'WHERE l.is_active AND l.money_by_holder',
                          'WHERE l.is_active AND l.money_by_holder AND l.reconcile_remind');
  IF v_new = v_def OR (length(v_new) - length(v_def)) <> length(' AND l.reconcile_remind') THEN
    RAISE EXCEPTION 'tg_reconcile_remind: условие не найдено ровно один раз';
  END IF;
  EXECUTE v_new;
END $$;
