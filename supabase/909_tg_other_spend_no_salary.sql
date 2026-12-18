-- 909: зарплата — не в чат; /сводка — только подотчётные деньги (ВГ 18.12.2026, «Телеграм-бот 5»).
-- Чат департамента видят не только главы. Траты других департаментов в теме остаются,
-- кроме оплаты труда (Оплата труда, Зарплата, Гонорар за ретрит, Гонорар лектора), если трату
-- не написали в этом же чате. Отмена такой траты — тоже молча.
-- /сводка: убран блок «Траты других департаментов» и валюта, где были только они — общая картина на сайте.

DO $mig$
DECLARE v_def text; v_new text;
BEGIN
  -- 1. tg_notify_dept_expense: все статьи оплаты труда; в теме «Траты других» — молча, если есть хоть одна
  v_def := pg_get_functiondef('tg_notify_dept_expense(uuid,uuid,text,text,text)'::regprocedure);
  IF (length(v_def) - length(replace(v_def, $$count(*) FILTER (WHERE c.code = 'dept_labor')$$, ''))) / length($$count(*) FILTER (WHERE c.code = 'dept_labor')$$) <> 1 THEN
    RAISE EXCEPTION '909: tg_notify_dept_expense — нет места 1'; END IF;
  v_new := replace(v_def, $$count(*) FILTER (WHERE c.code = 'dept_labor')$$,
                          $$count(*) FILTER (WHERE c.code IN ('dept_labor', 'salary', 'retreat_fee', 'lecture_fee'))$$);
  IF (length(v_new) - length(replace(v_new, E'    IF v_other THEN\n', ''))) / length(E'    IF v_other THEN\n') <> 1 THEN
    RAISE EXCEPTION '909: tg_notify_dept_expense — нет места 2'; END IF;
  v_new := replace(v_new, E'    IF v_other THEN\n',
    E'    IF v_other THEN\n      -- 909: зарплату за департамент в чат не пишем\n      IF v_reply IS NULL AND v_labor_rows > 0 THEN RETURN; END IF;\n');
  EXECUTE v_new;

  -- 2. tg_notify_other_spend_reversal: отмена зарплаты — молча
  v_def := pg_get_functiondef('tg_notify_other_spend_reversal(uuid)'::regprocedure);
  IF (length(v_def) - length(replace(v_def, E'  SELECT * INTO v_acc FROM fin_accounts WHERE id = r.account_id;\n', ''))) / length(E'  SELECT * INTO v_acc FROM fin_accounts WHERE id = r.account_id;\n') <> 1 THEN
    RAISE EXCEPTION '909: tg_notify_other_spend_reversal — нет места'; END IF;
  v_new := replace(v_def, E'  SELECT * INTO v_acc FROM fin_accounts WHERE id = r.account_id;\n',
    E'  -- 909: зарплату за департамент в чат не пишем\n'
    || E'  IF EXISTS (SELECT 1 FROM fin_postings p JOIN fin_categories c ON c.id = p.category_id\n'
    || E'              WHERE p.operation_id = r.operation_id AND p.account_id = r.account_id AND p.other_dept_spend\n'
    || E'                AND c.code IN (''dept_labor'', ''salary'', ''retreat_fee'', ''lecture_fee'')) THEN RETURN; END IF;\n'
    || E'  SELECT * INTO v_acc FROM fin_accounts WHERE id = r.account_id;\n');
  EXECUTE v_new;

  -- 3. tg_dept_summary: без блока «Траты других департаментов», валюта — только при своём движении
  v_def := pg_get_functiondef('tg_dept_summary(bigint,integer)'::regprocedure);
  IF position('-- 🧾 траты других департаментов: по статьям' IN v_def) = 0
     OR position('    -- 👛 на руках на конец периода' IN v_def) = 0 THEN
    RAISE EXCEPTION '909: tg_dept_summary — нет блока'; END IF;
  v_new := substr(v_def, 1, position('    -- 🧾 траты других департаментов: по статьям' IN v_def) - 1)
        || substr(v_def, position('    -- 👛 на руках на конец периода' IN v_def));
  IF (length(v_new) - length(replace(v_new, 'EXISTS (SELECT 1 FROM _sum_rows r WHERE r.acc = ac.id)', ''))) / length('EXISTS (SELECT 1 FROM _sum_rows r WHERE r.acc = ac.id)') <> 2 THEN
    RAISE EXCEPTION '909: tg_dept_summary — нет условия счёта'; END IF;
  v_new := replace(v_new, 'EXISTS (SELECT 1 FROM _sum_rows r WHERE r.acc = ac.id)',
                          'EXISTS (SELECT 1 FROM _sum_rows r WHERE r.acc = ac.id AND NOT r.other_spend)');
  EXECUTE v_new;
END
$mig$;
