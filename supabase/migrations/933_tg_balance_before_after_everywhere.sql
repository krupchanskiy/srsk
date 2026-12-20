-- 933: «На руках» везде «было → стало» (ВГ 20.12.2026).
-- Раньше «было → стало» показывали только «Потрачено», приход и сообщения из очереди.
-- Теперь и:
--   • «✅ Проведено … Отнесено на департаменты» (трата за другие департаменты);
--   • «✅ Выдано «X» … Сразу учтено как расход получателя» (если платил департамент);
--   • «📥 На «X» отнесена трата» (у получателя);
--   • старые строки без разбивки по людям (Магазин): «На руках у департамента», «На руках», «На руках у «X»».
-- Где остаток не изменился (деньги пришли и сразу ушли), стрелки нет — как и раньше.
-- Правки точечные, текстом по действующим функциям: каждая замена обязана найтись ровно один раз.

-- «262 439 → 247 939 ₹»: знак валюты один раз в конце, как в tg_holders_block
CREATE OR REPLACE FUNCTION tg_bal_arrow(p_bal numeric, p_delta numeric, p_cur text)
RETURNS text
LANGUAGE sql IMMUTABLE SET search_path TO 'public'
AS $$
  SELECT CASE WHEN p_delta IS NOT NULL AND p_delta <> 0
              THEN regexp_replace(fin_fmt_money(p_bal - p_delta, p_cur), '[\s\u00A0\u202F]+\S+$', '') || ' → '
              ELSE '' END
         || fin_fmt_money(p_bal, p_cur);
$$;

REVOKE ALL ON FUNCTION tg_bal_arrow(numeric, numeric, text) FROM PUBLIC, anon, authenticated;

DO $mig$
DECLARE v_def text; v_pair text[]; v_job record;
BEGIN
  FOR v_job IN
    SELECT * FROM (VALUES
      ('public.tg_post_draft(uuid, jsonb, uuid, text, uuid, boolean)'::regprocedure, ARRAY[
        [E'fin_fmt_money(fin_private_account_balance(a.id), v_d.currency))\n        INTO v_bal_line',
         E'tg_bal_arrow(fin_private_account_balance(a.id), CASE WHEN a.id = v_acc THEN -v_d.amount END, v_d.currency))  -- 933\n        INTO v_bal_line'],
        [E'      v_bal_line := tg_holders_block(v_bal_acc);  -- 896',
         E'      v_bal_line := tg_holders_block(v_bal_acc, v_holder, CASE WHEN v_bal_acc = v_acc THEN -v_d.amount END);  -- 896, 933']
      ]),
      ('public.tg_notify_dept_incoming(uuid, numeric, text, text, text, uuid)'::regprocedure, ARRAY[
        [E'THEN tg_holders_block(v_acc)',
         E'THEN tg_holders_block(v_acc, NULL, p_amount)  -- 933'],
        [E'fin_fmt_money(fin_private_account_balance(v_acc), p_currency)) END);',
         E'tg_bal_arrow(fin_private_account_balance(v_acc), p_amount, p_currency)) END);  -- 933']
      ]),
      ('public.tg_credit_payment_text(uuid, uuid)'::regprocedure, ARRAY[
        [E'format(E\'\\nНа руках у департамента: %s\', fin_fmt_money(v_bal, v_acc.currency_code));',
         E'format(E\'\\nНа руках у департамента: %s\', tg_bal_arrow(v_bal, v_total, v_acc.currency_code));  -- 933']
      ]),
      ('public.tg_notify_dept_credit()'::regprocedure, ARRAY[
        [E'format(E\'\\nНа руках у департамента: %s\', fin_fmt_money(v_bal, v_acc.currency_code));',
         E'format(E\'\\nНа руках у департамента: %s\',\n'
         || E'    tg_bal_arrow(v_bal, CASE WHEN NEW.direction = \'in\' THEN NEW.amount ELSE -NEW.amount END, v_acc.currency_code));  -- 933']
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
