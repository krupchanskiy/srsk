-- 949: у Завода в /мои нет кнопки «🧮 Сверить» (ВГ 22.12.2026): там баланс, а не наличные.
--   Бот рисует кнопку, только если currencies не пуст, — код tg-webhook менять не нужно.
DO $mig$
DECLARE v_def text; v_new text;
BEGIN
  v_def := pg_get_functiondef('tg_my_statement(bigint,uuid,integer,boolean)'::regprocedure);
  v_new := replace(v_def, $$ 'can_reconcile', NOT tg_dept_two_way(v_dept),$$, '');
  v_new := replace(v_new, $$'currencies', to_jsonb(v_curs)$$,
    $$'currencies', CASE WHEN tg_dept_two_way(v_dept) THEN '[]'::jsonb ELSE to_jsonb(v_curs) END$$);
  IF v_new NOT LIKE '%''[]''::jsonb ELSE to_jsonb(v_curs)%' OR v_new LIKE '%can_reconcile%' THEN
    RAISE EXCEPTION '949: не нашёл место для замены';
  END IF;
  EXECUTE v_new;
END $mig$;
