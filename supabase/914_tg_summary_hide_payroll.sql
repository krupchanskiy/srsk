-- 914: зарплата из ведомости — не в /сводку чата (ВГ 18.12.2026, «Телеграм-бот 5»).
-- Ведомость проводит через счёт департамента без держателя одной транзакцией выдачу, удержание и трату
-- (Зелёные: 25 000 + 18 000 = 43 000 ₹). Автоотметка 908 ловит только «выдали = потратили», поэтому такие
-- записи оставались в блоке «Без держателя». Правило: записи без держателя, созданные одной транзакцией
-- (одно created_at), если среди них оплата труда не из чата и в сумме по счёту ноль, — в /сводку не идут.
-- Сайт не меняется: только текст бота.
DO $mig$
DECLARE v text;
BEGIN
  v := pg_get_functiondef('tg_dept_summary(bigint,integer)'::regprocedure);
  IF (length(v) - length(replace(v, 'd date, ord timestamptz, note text) ON COMMIT DROP;', ''))) / length('d date, ord timestamptz, note text) ON COMMIT DROP;') <> 1 THEN
    RAISE EXCEPTION '914: нет описания таблицы'; END IF;
  v := replace(v, 'd date, ord timestamptz, note text) ON COMMIT DROP;', 'd date, ord timestamptz, note text, payroll boolean) ON COMMIT DROP;');
  IF (length(v) - length(replace(v, E'tg_spend_note(o.id, o.comment, c.code)\n    FROM', ''))) / length(E'tg_spend_note(o.id, o.comment, c.code)\n    FROM') <> 1 THEN
    RAISE EXCEPTION '914: нет выборки'; END IF;
  v := replace(v, E'tg_spend_note(o.id, o.comment, c.code)\n    FROM',
    E'tg_spend_note(o.id, o.comment, c.code),\n'
    || E'         c.code IN (''dept_labor'', ''salary'', ''retreat_fee'', ''lecture_fee'')\n'
    || E'           AND NOT EXISTS (SELECT 1 FROM tg_draft_operations dd WHERE dd.operation_id = o.id)\n'
    || E'           AND NOT EXISTS (SELECT 1 FROM tg_drafts dd WHERE dd.operation_id = o.id)\n'
    || E'    FROM');
  IF (length(v) - length(replace(v, '  -- счета с движением за месяц или с деньгами на руках на конец месяца', ''))) / length('  -- счета с движением за месяц или с деньгами на руках на конец месяца') <> 1 THEN
    RAISE EXCEPTION '914: нет места для чистки'; END IF;
  v := replace(v, '  -- счета с движением за месяц или с деньгами на руках на конец месяца',
    E'  -- 914: зарплата из ведомости транзитом через счёт без держателя — не в чат\n'
    || E'  DELETE FROM _sum_rows4 r USING (\n'
    || E'    SELECT acc, ord FROM _sum_rows4 WHERE holder IS NULL GROUP BY acc, ord\n'
    || E'    HAVING bool_or(payroll) AND sum(CASE dir WHEN ''in'' THEN amount ELSE -amount END) = 0) g\n'
    || E'   WHERE r.acc = g.acc AND r.ord = g.ord AND r.holder IS NULL;\n\n'
    || '  -- счета с движением за месяц или с деньгами на руках на конец месяца');
  v := replace(v, '_sum_rows3', '_sum_rows4');   -- новая форма временной таблицы
  EXECUTE v;
END
$mig$;

-- Кухня 29.11, Кешава Гопал: выдача 100 000 и две траты по 50 000 через форму сайта (трата через 29 с —
-- поиск для 908 брал 10 с). Та же пара, что девять размеченных в 908.
SELECT fin_private_mark_other_dept_spend_multi('c58cb7f4-e0f9-4f2d-bea6-34c749910cd0',
  ARRAY['80725de0-80f9-4938-9b84-cec6ac0242d8', 'ff06001a-8c3e-4f47-b71f-e0b05c035ba1']::uuid[]);
