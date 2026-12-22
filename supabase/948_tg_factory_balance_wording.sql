-- 948: чат Завода — «Баланс» вместо «На руках» (ВГ 22.12.2026).
--   С Заводом деньги ходят в обе стороны: плюс — Завод должен ШРСК, минус — ШРСК должен Заводу.
--   Это не наличные на руках, поэтому:
--     • «👛 Баланс: было → стало» вместо «👛 На руках департамента», так же в /мои и /сводке;
--     • оплата за Завод — «🟢 Оплачено за «Завод»: +…», без просьбы отметить, на что ушла;
--     • сверки наличных нет (кнопку «Сверить» убирает 949).
--   Проводки, расчёт баланса и остальные чаты не меняются.

ALTER TABLE tg_chat_links ADD COLUMN IF NOT EXISTS two_way_balance boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN tg_chat_links.two_way_balance IS
  'Деньги с департаментом ходят в обе стороны (Завод): в чате «Баланс», а не «На руках» (948)';
-- все движения — в одной теме, отдельная «Траты других департаментов» Заводу не нужна
UPDATE tg_chat_links SET two_way_balance = true, topic_other_spend = NULL WHERE chat_id = -1004432987624;

CREATE OR REPLACE FUNCTION public.tg_dept_two_way(p_dept uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $f$
  SELECT COALESCE((SELECT two_way_balance FROM tg_chat_links WHERE department_id = p_dept AND is_active LIMIT 1), false)
$f$;

CREATE OR REPLACE FUNCTION public.tg_balance_words(p_dept uuid, p_text text)
 RETURNS text LANGUAGE sql STABLE SET search_path TO 'public'
AS $f$
  SELECT CASE WHEN NOT tg_dept_two_way(p_dept) THEN p_text ELSE
    regexp_replace(
      replace(replace(replace(replace(p_text,
        '👛 На руках департамента:', '👛 Баланс:'),
        '👛 <b>На руках ', '👛 <b>Баланс '),
        '👛 На руках:', '👛 Баланс:'),
        E'\nБыло на руках ', E'\nБаланс на '),
      ' · (сверки не было|сверено \d\d\.\d\d|⚠ расхождение \d\d\.\d\d)', '', 'g') END
$f$;

DO $mig$
DECLARE v_def text; r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('tg_holders_block(uuid,uuid,numeric)',
     $$    RETURN E'\n\n👛 На руках департамента: '$$,
     $$    RETURN E'\n\n' || CASE WHEN tg_dept_two_way(v_acc.department_id) THEN '👛 Баланс: ' ELSE '👛 На руках департамента: ' END  -- 948$$),
    ('tg_notify_dept_incoming(uuid,numeric,text,text,text,uuid)',
     $$    || format('📥 <b>На «%s» отнесена трата: %s</b>', tg_escape(v_name),$$,
     $$    || format(CASE WHEN tg_dept_two_way(p_department) THEN '🟢 <b>Оплачено за «%s»: +%s</b>'  -- 948
                   ELSE '📥 <b>На «%s» отнесена трата: %s</b>' END, tg_escape(v_name),$$),
    ('tg_notify_dept_incoming(uuid,numeric,text,text,text,uuid)',
     $$    || E'\n⚠️ Сумма пока числится на вашем остатке — отметьте, на что она ушла.'$$,
     $$    || CASE WHEN tg_dept_two_way(p_department) THEN ''  -- 948
            ELSE E'\n⚠️ Сумма пока числится на вашем остатке — отметьте, на что она ушла.' END$$),
    ('tg_my_statement(bigint,uuid,integer,boolean)',
     $$'ok', true, 'text', v_text,$$,
     $$'ok', true, 'text', tg_balance_words(v_dept, v_text), 'can_reconcile', NOT tg_dept_two_way(v_dept),$$),
    ('tg_dept_summary(bigint,integer)',
     $$'ok', true, 'text', v_text,$$,
     $$'ok', true, 'text', tg_balance_words(v_dept, v_text),$$)
  ) AS t(fn, old_s, new_s)
  LOOP
    v_def := pg_get_functiondef(r.fn::regprocedure);
    IF (length(v_def) - length(replace(v_def, r.old_s, ''))) / length(r.old_s) <> 1 THEN
      RAISE EXCEPTION '948: в % ожидалось ровно одно место: %', r.fn, r.old_s;
    END IF;
    EXECUTE replace(v_def, r.old_s, r.new_s);
  END LOOP;
END $mig$;
