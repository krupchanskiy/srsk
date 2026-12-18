-- 912: сворачиваемые списки трат с датами в /сводке и /мои (ВГ 18.12.2026, «Телеграм-бот 5»).
-- Под каждой статьёй — <blockquote expandable>: «ДД.ММ — сумма · комментарий». Не влезает в 4096 знаков —
-- по 5 последних на статью («…ранее ещё N — на сайте»), не влезает и так — без списков.

CREATE OR REPLACE FUNCTION tg_note_short(p text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN length(t) > 60 THEN left(t, 59) || '…' ELSE t END
    FROM (SELECT NULLIF(btrim(regexp_replace(regexp_replace(COALESCE(p, ''), '^Из чата:\s*', ''), '\s+', ' ', 'g')), '') t) z
$$;

-- Пояснение к трате; у оплаты труда — только если трату написали в чате (зарплата из ведомости в чат не идёт, 909)
CREATE OR REPLACE FUNCTION tg_spend_note(p_op uuid, p_comment text, p_cat_code text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT CASE WHEN p_cat_code IN ('dept_labor', 'salary', 'retreat_fee', 'lecture_fee')
               AND NOT EXISTS (SELECT 1 FROM tg_draft_operations d WHERE d.operation_id = p_op)
               AND NOT EXISTS (SELECT 1 FROM tg_drafts d WHERE d.operation_id = p_op)
              THEN NULL ELSE tg_note_short(p_comment) END
$$;

CREATE OR REPLACE FUNCTION tg_fold_list(p_lines text[], p_lim int)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_lim <= 0 OR COALESCE(cardinality(p_lines), 0) = 0 THEN ''
              ELSE E'\n<blockquote expandable>'
                   || CASE WHEN cardinality(p_lines) > p_lim
                           THEN format(E'…ранее ещё %s — на сайте\n', cardinality(p_lines) - p_lim) ELSE '' END
                   || array_to_string(p_lines[greatest(1, cardinality(p_lines) - p_lim + 1):cardinality(p_lines)], E'\n')
                   || '</blockquote>' END
$$;

CREATE OR REPLACE FUNCTION public.tg_dept_summary(p_chat bigint, p_month_offset integer DEFAULT 0)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_dept uuid; v_dept_name text; v_float boolean; v_today date; v_from date; v_to date;
  v_text text; v_block text; v_lines text; v_sum numeric; v_any boolean := false; v_multi boolean;
  v_people int; v_total numeric; v_float_bal numeric; v_n int;
  a record; h record; v_pass int; v_lim int;
  c_max constant int := 12;   -- строк в списке выдач, дальше «…и ещё N»
BEGIN
  SELECT l.department_id INTO v_dept FROM tg_chat_links l WHERE l.chat_id = p_chat AND l.is_active LIMIT 1;
  IF v_dept IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_dept'); END IF;
  SELECT name, COALESCE(change_float, false) INTO v_dept_name, v_float FROM fin_departments WHERE id = v_dept;
  v_today := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_from := (date_trunc('month', v_today) + make_interval(months => p_month_offset))::date;
  v_to := LEAST((v_from + interval '1 month' - interval '1 day')::date, v_today);
  -- 912: не влезло в сообщение Телеграма — короче списки, потом без них
  FOR v_pass IN 1..3 LOOP
  v_lim := (ARRAY[1000, 5, 0])[v_pass]; v_any := false;
  v_text := format(E'📊 <b>%s — %s %s</b>\nс %s по %s', tg_escape(v_dept_name),
    (ARRAY['январь','февраль','март','апрель','май','июнь','июль','август','сентябрь','октябрь','ноябрь','декабрь'])[extract(month FROM v_from)::int],
    extract(year FROM v_from), to_char(v_from, 'DD.MM'), to_char(v_to, 'DD.MM'));

  CREATE TEMP TABLE IF NOT EXISTS _sum_rows3 (acc uuid, dir text, holder uuid, is_tr boolean, cat text, amount numeric, d date, ord timestamptz, note text) ON COMMIT DROP;
  TRUNCATE _sum_rows3;
  WITH win AS (SELECT o.* FROM fin_operations o WHERE o.occurred_on BETWEEN v_from AND v_to)
  INSERT INTO _sum_rows3
  SELECT p.account_id, CASE WHEN o.original_operation_id IS NULL THEN p.direction::text WHEN p.direction = 'in' THEN 'out' ELSE 'in' END,  -- 905
         p.holder_person_id,
         EXISTS (SELECT 1 FROM fin_postings p2 WHERE p2.operation_id = o.id AND p2.id <> p.id AND (p2.account_id <> p.account_id OR p2.direction <> p.direction)),
         CASE WHEN o.original_operation_id IS NOT NULL THEN 'Отмена: ' ELSE '' END || COALESCE(c.name, 'Без статьи'),
         CASE WHEN o.original_operation_id IS NULL THEN p.amount ELSE -p.amount END,  -- 905
         o.occurred_on, o.created_at, tg_spend_note(o.id, o.comment, c.code)
    FROM fin_postings p JOIN win o ON o.id = p.operation_id
    JOIN fin_accounts ac ON ac.id = p.account_id
    LEFT JOIN fin_categories c ON c.id = p.category_id
   WHERE ac.department_id = v_dept AND ac.kind = 'custodial' AND NOT p.other_dept_spend   -- 909: траты других — на сайте
     AND NOT (o.is_reversed AND EXISTS (SELECT 1 FROM win s WHERE s.original_operation_id = o.id))
     AND NOT (o.original_operation_id IS NOT NULL AND EXISTS (SELECT 1 FROM win s WHERE s.id = o.original_operation_id));

  -- счета с движением за месяц или с деньгами на руках на конец месяца
  CREATE TEMP TABLE IF NOT EXISTS _sum_accs (id uuid, currency_code text) ON COMMIT DROP;
  TRUNCATE _sum_accs;
  INSERT INTO _sum_accs
  SELECT ac.id, ac.currency_code FROM fin_accounts ac
   WHERE ac.department_id = v_dept AND ac.kind = 'custodial'
     AND (EXISTS (SELECT 1 FROM _sum_rows3 r WHERE r.acc = ac.id)
          OR EXISTS (SELECT 1 FROM fin_postings p JOIN fin_operations o ON o.id = p.operation_id
                      WHERE p.account_id = ac.id AND o.occurred_on <= v_to AND NOT p.other_dept_spend
                     HAVING sum(CASE p.direction WHEN 'in' THEN p.amount ELSE -p.amount END) <> 0));
  SELECT count(*) > 1 INTO v_multi FROM _sum_accs;

  FOR a IN SELECT * FROM _sum_accs ORDER BY currency_code <> 'INR', currency_code LOOP
    v_any := true;
    v_block := CASE WHEN v_multi THEN E'\n\n<b>— ' || a.currency_code || '</b>' ELSE '' END;
    v_people := 0; v_total := 0;

    -- по человеку: было + выдали + приход − потратил − вернул = на руках
    FOR h IN
      WITH bal AS (
        SELECT p.holder_person_id hid,
               sum(CASE WHEN o.occurred_on < v_from THEN CASE p.direction WHEN 'in' THEN p.amount ELSE -p.amount END ELSE 0 END) open,
               sum(CASE p.direction WHEN 'in' THEN p.amount ELSE -p.amount END) close
          FROM fin_postings p JOIN fin_operations o ON o.id = p.operation_id
         WHERE p.account_id = a.id AND NOT p.other_dept_spend AND o.occurred_on <= v_to
         GROUP BY 1),
      mv AS (
        SELECT holder hid,
               sum(amount) FILTER (WHERE dir = 'in' AND is_tr) given,
               sum(amount) FILTER (WHERE dir = 'in' AND NOT is_tr) income,
               sum(amount) FILTER (WHERE dir = 'out' AND NOT is_tr) spent,
               sum(amount) FILTER (WHERE dir = 'out' AND is_tr) returned
          FROM _sum_rows3 WHERE acc = a.id GROUP BY 1)
      SELECT b.hid, COALESCE(b.open, 0) open, COALESCE(b.close, 0) close,
             COALESCE(m.given, 0) given, COALESCE(m.income, 0) income,
             COALESCE(m.spent, 0) spent, COALESCE(m.returned, 0) returned,
             CASE WHEN b.hid IS NULL THEN 'Без держателя' ELSE tg_person_name(b.hid) END l
        FROM bal b LEFT JOIN mv m ON m.hid IS NOT DISTINCT FROM b.hid   -- у каждого из mv есть проводки в bal
       WHERE NOT (b.hid IS NULL AND v_float)                             -- сдача — отдельной строкой
         AND (b.close <> 0 OR COALESCE(m.given, 0) <> 0 OR COALESCE(m.income, 0) <> 0
              OR COALESCE(m.spent, 0) <> 0 OR COALESCE(m.returned, 0) <> 0)
       ORDER BY b.hid IS NULL, b.close DESC, 8
    LOOP
      v_people := v_people + 1; v_total := v_total + h.close;
      v_block := v_block || E'\n\n👤 <b>' || tg_escape(h.l) || '</b>';
      IF h.open <> 0 THEN
        v_block := v_block || E'\nБыло: ' || fin_fmt_money(h.open, a.currency_code);
      END IF;

      -- 🟢 выдали — по датам
      IF h.given <> 0 THEN
        SELECT count(*) INTO v_n FROM _sum_rows3 WHERE acc = a.id AND holder IS NOT DISTINCT FROM h.hid AND dir = 'in' AND is_tr;
        SELECT string_agg(format('• %s — %s', to_char(x.d, 'DD.MM'), fin_fmt_money(x.amount, a.currency_code)), E'\n' ORDER BY x.d, x.ord)
          INTO v_lines
          FROM (SELECT d, ord, amount FROM _sum_rows3 WHERE acc = a.id AND holder IS NOT DISTINCT FROM h.hid AND dir = 'in' AND is_tr
                 ORDER BY d, ord LIMIT c_max) x;
        v_block := v_block || E'\n🟢 Выдали: ' || fin_fmt_money(h.given, a.currency_code) || E'\n' || v_lines
          || CASE WHEN v_n > c_max THEN format(E'\n• …и ещё %s', v_n - c_max) ELSE '' END;
      END IF;

      -- 🟢 приход (выручка и т.п.) — по статьям
      IF h.income <> 0 THEN
        SELECT string_agg(format('• %s — %s', tg_escape(x.cat), fin_fmt_money(x.s, a.currency_code)), E'\n' ORDER BY x.s DESC)
          INTO v_lines
          FROM (SELECT cat, sum(amount) s FROM _sum_rows3 WHERE acc = a.id AND holder IS NOT DISTINCT FROM h.hid AND dir = 'in' AND NOT is_tr GROUP BY cat) x;
        v_block := v_block || E'\n🟢 Приход: ' || fin_fmt_money(h.income, a.currency_code) || E'\n' || v_lines;
      END IF;

      -- 🔴 потратил(а) — по статьям
      IF h.spent <> 0 THEN
        -- 912: под статьёй — сворачиваемый список трат с датами
        SELECT string_agg(format('• %s — %s', tg_escape(x.cat), fin_fmt_money(x.s, a.currency_code)) || tg_fold_list(x.ls, v_lim), E'\n' ORDER BY x.s DESC, x.cat)
          INTO v_lines
          FROM (SELECT cat, sum(amount) s,
                       array_agg(to_char(d, 'DD.MM') || ' — ' || fin_fmt_money(amount, a.currency_code) || COALESCE(' · ' || tg_escape(note), '') ORDER BY d, ord) ls
                  FROM _sum_rows3 WHERE acc = a.id AND holder IS NOT DISTINCT FROM h.hid AND dir = 'out' AND NOT is_tr GROUP BY cat) x;
        v_block := v_block || E'\n🔴 ' || CASE WHEN h.hid IS NULL THEN 'Потрачено' ELSE tg_person_verb(h.hid, 'Потратил', 'Потратила') END
          || ': ' || fin_fmt_money(h.spent, a.currency_code) || E'\n' || v_lines;
      END IF;

      -- ⚪ вернул(а) / передал(а) — по датам
      IF h.returned <> 0 THEN
        SELECT count(*) INTO v_n FROM _sum_rows3 WHERE acc = a.id AND holder IS NOT DISTINCT FROM h.hid AND dir = 'out' AND is_tr;
        SELECT string_agg(format('• %s — %s', to_char(x.d, 'DD.MM'), fin_fmt_money(x.amount, a.currency_code)), E'\n' ORDER BY x.d, x.ord)
          INTO v_lines
          FROM (SELECT d, ord, amount FROM _sum_rows3 WHERE acc = a.id AND holder IS NOT DISTINCT FROM h.hid AND dir = 'out' AND is_tr
                 ORDER BY d, ord LIMIT c_max) x;
        v_block := v_block || E'\n⚪ ' || CASE WHEN h.hid IS NULL THEN 'Возвращено' ELSE tg_person_verb(h.hid, 'Вернул', 'Вернула') END
          || ': ' || fin_fmt_money(h.returned, a.currency_code) || E'\n' || v_lines
          || CASE WHEN v_n > c_max THEN format(E'\n• …и ещё %s', v_n - c_max) ELSE '' END;
      END IF;

      v_block := v_block || E'\n👛 На руках: <b>' || fin_fmt_money(h.close, a.currency_code) || '</b>'
        || CASE WHEN h.hid IS NULL THEN '' ELSE COALESCE(
             (SELECT CASE WHEN r.matched THEN ' · сверено ' ELSE ' · ⚠ расхождение ' END
                     || to_char(r.created_at AT TIME ZONE 'Asia/Kolkata', 'DD.MM')
                FROM fin_holder_reconciliations r
               WHERE r.account_id = a.id AND r.person_id = h.hid
               ORDER BY r.created_at DESC LIMIT 1), ' · сверки не было') END;
    END LOOP;

    IF v_people > 1 THEN
      v_block := v_block || E'\n\n💰 Итого на руках департамента: <b>' || fin_fmt_money(v_total, a.currency_code) || '</b>';
    END IF;

    -- 🪙 сдача — только остаток, если не ноль
    v_float_bal := NULL;
    IF v_float THEN
      SELECT sum(CASE p.direction WHEN 'in' THEN p.amount ELSE -p.amount END) INTO v_float_bal
        FROM fin_postings p JOIN fin_operations o ON o.id = p.operation_id
       WHERE p.account_id = a.id AND p.holder_person_id IS NULL AND NOT p.other_dept_spend AND o.occurred_on <= v_to;
      IF COALESCE(v_float_bal, 0) <> 0 THEN
        v_block := v_block || format(E'\n\n🪙 На сдаче в кассе «%s»: ', tg_escape(v_dept_name)) || fin_fmt_money(v_float_bal, a.currency_code);
      END IF;
    END IF;

    IF v_people = 0 AND COALESCE(v_float_bal, 0) = 0 THEN
      v_block := v_block || E'\n\n👛 На руках: ' || fin_fmt_money(0, a.currency_code);
    END IF;
    v_text := v_text || v_block;
  END LOOP;

  IF NOT v_any THEN v_text := v_text || E'\n\nДвижения денег за месяц не было.'; END IF;
  EXIT WHEN length(v_text) <= 4000;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'text', v_text, 'month_from', v_from);
END;
$function$;

-- /мои: те же списки под статьями трат; текстовая правка живой функции, каждое место — ровно один раз
CREATE OR REPLACE FUNCTION pg_temp.mig_rep(s text, a text, b text) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  IF (length(s) - length(replace(s, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION '912: не найдено ровно один раз: %', left(a, 80); END IF;
  RETURN replace(s, a, b);
END $f$;

DO $mig$
DECLARE v text;
BEGIN
  v := pg_get_functiondef('tg_my_statement(bigint,uuid,integer,boolean)'::regprocedure);
  v := pg_temp.mig_rep(v, $a$_my_rows (dir text, d date, label text, cat text, amount numeric, is_tr boolean) ON COMMIT DROP;$a$,
                          $a$_my_rows (dir text, d date, label text, cat text, amount numeric, is_tr boolean, note text, ord timestamptz) ON COMMIT DROP;$a$);
  v := pg_temp.mig_rep(v, $a$p2.direction <> p.direction))
      FROM fin_postings p JOIN win o ON o.id = p.operation_id$a$,
                          $a$p2.direction <> p.direction)),
           tg_spend_note(o.id, o.comment, c.code), o.created_at
      FROM fin_postings p JOIN win o ON o.id = p.operation_id$a$);
  v := pg_temp.mig_rep(v, $a$    SELECT string_agg(format('• %s — %s', tg_escape(x.cat), fin_fmt_money(x.s, a.currency_code)), E'\n' ORDER BY x.s DESC, x.cat)
      INTO v_lines
      FROM (SELECT cat, sum(amount) s FROM _my_rows WHERE dir = 'out' AND NOT is_tr GROUP BY cat) x;$a$,
                          $a$    -- 912: под статьёй — сворачиваемый список трат с датами
    SELECT string_agg(format('• %s — %s', tg_escape(x.cat), fin_fmt_money(x.s, a.currency_code)) || tg_fold_list(x.ls, v_lim), E'\n' ORDER BY x.s DESC, x.cat)
      INTO v_lines
      FROM (SELECT cat, sum(amount) s,
                   array_agg(to_char(d, 'DD.MM') || ' — ' || fin_fmt_money(amount, a.currency_code) || COALESCE(' · ' || tg_escape(note), '') ORDER BY d, ord) ls
              FROM _my_rows WHERE dir = 'out' AND NOT is_tr GROUP BY cat) x;$a$);
  v := pg_temp.mig_rep(v, $a$  a record; rc record;
BEGIN$a$, $a$  a record; rc record; v_pass int; v_lim int;
BEGIN$a$);
  v := pg_temp.mig_rep(v, $a$  v_text := format(E'📒$a$, $a$  -- 912: не влезло в сообщение Телеграма — короче списки, потом без них
  FOR v_pass IN 1..3 LOOP
  v_lim := (ARRAY[1000, 5, 0])[v_pass]; v_any := false; v_curs := '{}';
  v_text := format(E'📒$a$);
  v := pg_temp.mig_rep(v, $a$  RETURN jsonb_build_object('ok', true, 'text', v_text, 'has_ops'$a$, $a$  EXIT WHEN length(v_text) <= 4000;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'text', v_text, 'has_ops'$a$);
  v := replace(v, '_my_rows', '_my_rows2');   -- новая форма временной таблицы
  EXECUTE v;
END
$mig$;
