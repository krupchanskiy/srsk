-- 915: в выдаче — кто выдал, счёт в скобках (ВГ 18.12.2026, «Телеграм-бот 6», пункт 4 проверки новичка).
-- Было «Откуда: Касса ДДС у ГХ (₹)» — никто не понимает, кто такая «Касса». Стало
-- «Выдала: Нитья-виласини деви даси (Касса ДДС у ГХ)», «Выдал: Ванамали Гопал дас (Касса)».
-- Счёт ВГ оставил в скобках — по нему видно ошибочное списание.
-- Кто выдал: держатель на стороне списания → автор заявки в чате («Выдала …») → ответственный за счёт списания.
-- Меняются только тексты бота: сообщение о выдаче, «Получил(а)» в /мои, «Выдали» в /сводке. Сайт не меняется.

CREATE OR REPLACE FUNCTION tg_giver_person(p_op uuid, p_posting uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT COALESCE(
    (SELECT p2.holder_person_id FROM fin_postings p JOIN fin_postings p2 ON p2.operation_id = p.operation_id
      WHERE p.id = p_posting AND p2.direction <> p.direction AND p2.holder_person_id IS NOT NULL LIMIT 1),
    (SELECT dr.author_vaishnava_id FROM tg_drafts dr
      WHERE (dr.operation_id = p_op OR dr.id IN (SELECT dop.draft_id FROM tg_draft_operations dop WHERE dop.operation_id = p_op))
        AND dr.author_vaishnava_id IS NOT NULL LIMIT 1),
    (SELECT a2.responsible_person_id FROM fin_postings p JOIN fin_postings p2 ON p2.operation_id = p.operation_id
       JOIN fin_accounts a2 ON a2.id = p2.account_id
      WHERE p.id = p_posting AND p2.direction <> p.direction LIMIT 1));
$$;

-- «Имя (Счёт)» без валюты в названии счёта; без имени — только счёт. Не экранировано.
CREATE OR REPLACE FUNCTION tg_giver_text(p_op uuid, p_posting uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT CASE WHEN g IS NULL THEN acc ELSE tg_person_name(g) || COALESCE(' (' || acc || ')', '') END
    FROM (SELECT tg_giver_person(p_op, p_posting) g,
                 (SELECT regexp_replace(a2.name, '\s*\([^)]*\)$', '')
                    FROM fin_postings p JOIN fin_postings p2 ON p2.operation_id = p.operation_id
                    JOIN fin_accounts a2 ON a2.id = p2.account_id
                   WHERE p.id = p_posting AND p2.direction <> p.direction LIMIT 1) acc) x;
$$;

DO $mig$
DECLARE v text; s text; t text;
BEGIN
  -- 1. Сообщение о выдаче: «Откуда: счёт» → «Выдал(а): имя (счёт)»
  v := pg_get_functiondef('tg_notify_posting(uuid)'::regprocedure);
  s := $s$format(E'\n%s: %s', CASE WHEN r.direction = 'in' THEN 'Откуда' ELSE 'Куда' END, tg_escape(v_other_acc));$s$;
  IF (length(v) - length(replace(v, s, ''))) / length(s) <> 1 THEN RAISE EXCEPTION '915: notify — нет строки «Откуда»'; END IF;
  v := replace(v, s, $s$CASE WHEN r.direction = 'in' AND tg_giver_person(r.operation_id, r.id) IS NOT NULL
      THEN format(E'\n%s: %s', tg_person_verb(tg_giver_person(r.operation_id, r.id), 'Выдал', 'Выдала'), tg_escape(tg_giver_text(r.operation_id, r.id)))
      ELSE format(E'\n%s: %s', CASE WHEN r.direction = 'in' THEN 'Откуда' ELSE 'Куда' END, tg_escape(v_other_acc)) END;$s$);
  EXECUTE v;

  -- 2. /мои: «• 03.11 — 10 000 ₹ · Нитья-виласини деви даси (Касса ДДС у ГХ)»
  v := pg_get_functiondef('tg_my_statement(bigint,uuid,integer,boolean)'::regprocedure);
  s := $s$CASE WHEN o.original_operation_id IS NOT NULL THEN 'отмена, ' ELSE '' END || (SELECT$s$;
  IF (length(v) - length(replace(v, s, ''))) / length(s) <> 1 THEN RAISE EXCEPTION '915: мои — нет подписи'; END IF;
  v := replace(v, s, $s$COALESCE(CASE WHEN o.original_operation_id IS NULL AND p.direction = 'in' THEN tg_giver_text(o.id, p.id) END, $s$ || s);
  s := E'(p2.account_id <> p.account_id OR p2.direction <> p.direction)),\n           CASE WHEN o.original_operation_id IS NOT NULL THEN ''Отмена: ''';
  IF (length(v) - length(replace(v, s, ''))) / length(s) <> 1 THEN RAISE EXCEPTION '915: мои — нет конца подписи'; END IF;
  v := replace(v, s, E'(p2.account_id <> p.account_id OR p2.direction <> p.direction))),\n           CASE WHEN o.original_operation_id IS NOT NULL THEN ''Отмена: ''');
  s := $s$format('• %s — %s (%s)', to_char(x.d, 'DD.MM')$s$;
  IF (length(v) - length(replace(v, s, ''))) / length(s) <> 1 THEN RAISE EXCEPTION '915: мои — нет строки получения'; END IF;
  v := replace(v, s, $s$format('• %s — %s · %s', to_char(x.d, 'DD.MM')$s$);
  EXECUTE v;

  -- 3. /сводка: «Выдали» — тоже кто выдал
  v := pg_get_functiondef('tg_dept_summary(bigint,integer)'::regprocedure);
  s := 'note text, payroll boolean) ON COMMIT DROP;';
  IF (length(v) - length(replace(v, s, ''))) / length(s) <> 1 THEN RAISE EXCEPTION '915: сводка — нет описания таблицы'; END IF;
  v := replace(v, s, 'note text, payroll boolean, giver text) ON COMMIT DROP;');
  s := E'AND NOT EXISTS (SELECT 1 FROM tg_drafts dd WHERE dd.operation_id = o.id)\n    FROM';
  IF (length(v) - length(replace(v, s, ''))) / length(s) <> 1 THEN RAISE EXCEPTION '915: сводка — нет выборки'; END IF;
  v := replace(v, s, E'AND NOT EXISTS (SELECT 1 FROM tg_drafts dd WHERE dd.operation_id = o.id),\n'
    || E'         CASE WHEN o.original_operation_id IS NULL AND p.direction = ''in'' THEN tg_giver_text(o.id, p.id) END\n    FROM');
  s := E'fin_fmt_money(x.amount, a.currency_code)), E''\\n'' ORDER BY x.d, x.ord)\n          INTO v_lines\n          FROM (SELECT d, ord, amount FROM _sum_rows4 WHERE acc = a.id AND holder IS NOT DISTINCT FROM h.hid AND dir = ''in''';
  IF (length(v) - length(replace(v, s, ''))) / length(s) <> 1 THEN RAISE EXCEPTION '915: сводка — нет списка выдач'; END IF;
  v := replace(v, s, E'fin_fmt_money(x.amount, a.currency_code)) || COALESCE('' · '' || tg_escape(x.giver), ''''), E''\\n'' ORDER BY x.d, x.ord)\n          INTO v_lines\n          FROM (SELECT d, ord, amount, giver FROM _sum_rows4 WHERE acc = a.id AND holder IS NOT DISTINCT FROM h.hid AND dir = ''in''');
  v := replace(v, '_sum_rows4', '_sum_rows5');   -- новая форма временной таблицы
  EXECUTE v;
END
$mig$;
