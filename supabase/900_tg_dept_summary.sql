-- 900: /сводка — месяц по департаменту, только по запросу (ВГ 18.12.2026, шаг 4).
-- Выдано на руки (по людям), потрачено по статьям, возвращено/передано, траты других департаментов,
-- на руках по людям с датой последней сверки; сдача кафе (без держателя) — только остатком в «На руках» (ВГ 18.12) (⚠ если последняя — с расхождением). Кнопки ◀ месяц ▶.
-- Отменённые операции и их сторно в пределах месяца не показываются.
CREATE OR REPLACE FUNCTION tg_dept_summary(p_chat bigint, p_month_offset int DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_dept uuid; v_dept_name text; v_float boolean; v_today date; v_from date; v_to date;
  v_text text; v_block text; v_lines text; v_sum numeric; v_any boolean := false; v_multi boolean;
  v_nobody text;
  a record;
BEGIN
  SELECT l.department_id INTO v_dept FROM tg_chat_links l WHERE l.chat_id = p_chat AND l.is_active LIMIT 1;
  IF v_dept IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_dept'); END IF;
  SELECT name, COALESCE(change_float, false) INTO v_dept_name, v_float FROM fin_departments WHERE id = v_dept;
  v_nobody := CASE WHEN v_float THEN 'на сдачу' ELSE 'без держателя' END;
  v_today := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_from := (date_trunc('month', v_today) + make_interval(months => p_month_offset))::date;
  v_to := LEAST((v_from + interval '1 month' - interval '1 day')::date, v_today);

  v_text := format(E'📊 <b>%s — %s %s</b>\nс %s по %s', tg_escape(v_dept_name),
    (ARRAY['январь','февраль','март','апрель','май','июнь','июль','август','сентябрь','октябрь','ноябрь','декабрь'])[extract(month FROM v_from)::int],
    extract(year FROM v_from), to_char(v_from, 'DD.MM'), to_char(v_to, 'DD.MM'));

  CREATE TEMP TABLE IF NOT EXISTS _sum_rows (acc uuid, dir text, holder uuid, other_spend boolean, is_tr boolean, cat text, amount numeric) ON COMMIT DROP;
  TRUNCATE _sum_rows;
  WITH win AS (SELECT o.* FROM fin_operations o WHERE o.occurred_on BETWEEN v_from AND v_to)
  INSERT INTO _sum_rows
  SELECT p.account_id, p.direction::text, p.holder_person_id, p.other_dept_spend,
         EXISTS (SELECT 1 FROM fin_postings p2 WHERE p2.operation_id = o.id AND p2.id <> p.id),
         CASE WHEN o.original_operation_id IS NOT NULL THEN 'Отмена: ' ELSE '' END || COALESCE(c.name, 'Без статьи'),
         p.amount
    FROM fin_postings p JOIN win o ON o.id = p.operation_id
    JOIN fin_accounts ac ON ac.id = p.account_id
    LEFT JOIN fin_categories c ON c.id = p.category_id
   WHERE ac.department_id = v_dept AND ac.kind = 'custodial'
     AND NOT (o.is_reversed AND EXISTS (SELECT 1 FROM win s WHERE s.original_operation_id = o.id))
     AND NOT (o.original_operation_id IS NOT NULL AND EXISTS (SELECT 1 FROM win s WHERE s.id = o.original_operation_id));

  -- счета с движением за месяц или с деньгами на руках на конец месяца
  SELECT count(*) > 1 INTO v_multi FROM fin_accounts ac
   WHERE ac.department_id = v_dept AND ac.kind = 'custodial'
     AND (EXISTS (SELECT 1 FROM _sum_rows r WHERE r.acc = ac.id)
          OR EXISTS (SELECT 1 FROM fin_postings p JOIN fin_operations o ON o.id = p.operation_id
                      WHERE p.account_id = ac.id AND o.occurred_on <= v_to AND NOT p.other_dept_spend
                     HAVING sum(CASE p.direction WHEN 'in' THEN p.amount ELSE -p.amount END) <> 0));

  FOR a IN
    SELECT ac.id, ac.currency_code FROM fin_accounts ac
     WHERE ac.department_id = v_dept AND ac.kind = 'custodial'
       AND (EXISTS (SELECT 1 FROM _sum_rows r WHERE r.acc = ac.id)
            OR EXISTS (SELECT 1 FROM fin_postings p JOIN fin_operations o ON o.id = p.operation_id
                        WHERE p.account_id = ac.id AND o.occurred_on <= v_to AND NOT p.other_dept_spend
                       HAVING sum(CASE p.direction WHEN 'in' THEN p.amount ELSE -p.amount END) <> 0))
     ORDER BY ac.currency_code <> 'INR', ac.currency_code
  LOOP
    v_any := true;
    v_block := CASE WHEN v_multi THEN E'\n\n<b>— ' || a.currency_code || '</b>' ELSE '' END;

    -- 🟢 выдано на руки: переводы на счёт департамента, по людям
    SELECT sum(amount) INTO v_sum FROM _sum_rows WHERE acc = a.id AND dir = 'in' AND is_tr AND NOT other_spend AND NOT (holder IS NULL AND v_float);
    SELECT string_agg(format('• %s — %s', tg_escape(x.l), fin_fmt_money(x.s, a.currency_code)), E'\n' ORDER BY x.h IS NULL, x.s DESC)
      INTO v_lines
      FROM (SELECT holder h, COALESCE(tg_person_name(holder), v_nobody) l, sum(amount) s
              FROM _sum_rows WHERE acc = a.id AND dir = 'in' AND is_tr AND NOT other_spend AND NOT (holder IS NULL AND v_float) GROUP BY holder) x;
    v_block := v_block || E'\n\n🟢 Выдано на руки: ' || CASE WHEN v_sum IS NULL THEN '—' ELSE fin_fmt_money(v_sum, a.currency_code) || E'\n' || v_lines END;

    -- приходы без перевода (выручка и т.п.) — только если были
    SELECT sum(amount) INTO v_sum FROM _sum_rows WHERE acc = a.id AND dir = 'in' AND NOT is_tr AND NOT other_spend;
    IF v_sum IS NOT NULL THEN
      SELECT string_agg(format('• %s — %s', tg_escape(x.cat), fin_fmt_money(x.s, a.currency_code)), E'\n' ORDER BY x.s DESC)
        INTO v_lines FROM (SELECT cat, sum(amount) s FROM _sum_rows WHERE acc = a.id AND dir = 'in' AND NOT is_tr AND NOT other_spend GROUP BY cat) x;
      v_block := v_block || E'\n\n🟢 Приход: ' || fin_fmt_money(v_sum, a.currency_code) || E'\n' || v_lines;
    END IF;

    -- 🔴 потрачено с рук: по статьям
    SELECT sum(amount) INTO v_sum FROM _sum_rows WHERE acc = a.id AND dir = 'out' AND NOT is_tr AND NOT other_spend;
    SELECT string_agg(format('• %s — %s', tg_escape(x.cat), fin_fmt_money(x.s, a.currency_code)), E'\n' ORDER BY x.s DESC, x.cat)
      INTO v_lines FROM (SELECT cat, sum(amount) s FROM _sum_rows WHERE acc = a.id AND dir = 'out' AND NOT is_tr AND NOT other_spend GROUP BY cat) x;
    v_block := v_block || E'\n\n🔴 Потрачено: ' || CASE WHEN v_sum IS NULL THEN '—' ELSE fin_fmt_money(v_sum, a.currency_code) || E'\n' || v_lines END;

    -- ⚪ возвращено / передано: переводы со счёта департамента, по людям
    SELECT sum(amount) INTO v_sum FROM _sum_rows WHERE acc = a.id AND dir = 'out' AND is_tr AND NOT other_spend AND NOT (holder IS NULL AND v_float);
    IF v_sum IS NOT NULL THEN
      SELECT string_agg(format('• %s — %s', tg_escape(x.l), fin_fmt_money(x.s, a.currency_code)), E'\n' ORDER BY x.h IS NULL, x.s DESC)
        INTO v_lines
        FROM (SELECT holder h, COALESCE(tg_person_name(holder), v_nobody) l, sum(amount) s
                FROM _sum_rows WHERE acc = a.id AND dir = 'out' AND is_tr AND NOT other_spend AND NOT (holder IS NULL AND v_float) GROUP BY holder) x;
      v_block := v_block || E'\n\n⚪ Возвращено и передано: ' || fin_fmt_money(v_sum, a.currency_code) || E'\n' || v_lines;
    END IF;

    -- 🧾 траты других департаментов: по статьям
    SELECT sum(amount) INTO v_sum FROM _sum_rows WHERE acc = a.id AND dir = 'out' AND other_spend;
    IF v_sum IS NOT NULL THEN
      SELECT string_agg(format('• %s — %s', tg_escape(x.cat), fin_fmt_money(x.s, a.currency_code)), E'\n' ORDER BY x.s DESC, x.cat)
        INTO v_lines FROM (SELECT cat, sum(amount) s FROM _sum_rows WHERE acc = a.id AND dir = 'out' AND other_spend GROUP BY cat) x;
      v_block := v_block || E'\n\n🧾 Траты других департаментов: ' || fin_fmt_money(v_sum, a.currency_code) || E'\n' || v_lines;
    END IF;

    -- 👛 на руках на конец периода, по людям, с последней сверкой
    SELECT string_agg(format('• %s — %s%s', tg_escape(x.l), fin_fmt_money(x.bal, a.currency_code), x.rc), E'\n' ORDER BY x.h IS NULL, x.bal DESC, x.l)
      INTO v_lines
      FROM (SELECT p.holder_person_id h, COALESCE(tg_person_name(p.holder_person_id), v_nobody) l,
                   sum(CASE p.direction WHEN 'in' THEN p.amount ELSE -p.amount END) bal,
                   COALESCE((SELECT CASE WHEN r.matched THEN ' · сверено ' ELSE ' · ⚠ расхождение ' END
                                    || to_char(r.created_at AT TIME ZONE 'Asia/Kolkata', 'DD.MM')
                               FROM fin_holder_reconciliations r
                              WHERE r.account_id = a.id AND r.person_id = p.holder_person_id
                              ORDER BY r.created_at DESC LIMIT 1),
                            CASE WHEN p.holder_person_id IS NOT NULL THEN ' · сверки не было' ELSE '' END) rc
              FROM fin_postings p JOIN fin_operations o ON o.id = p.operation_id
             WHERE p.account_id = a.id AND NOT p.other_dept_spend AND o.occurred_on <= v_to
             GROUP BY p.holder_person_id) x
     WHERE x.bal <> 0;
    v_block := v_block || format(E'\n\n👛 <b>На руках %s:</b>', CASE WHEN v_to = v_today THEN 'сейчас' ELSE to_char(v_to, 'DD.MM') END)
      || COALESCE(E'\n' || v_lines, ' ' || fin_fmt_money(0, a.currency_code));
    v_text := v_text || v_block;
  END LOOP;

  IF NOT v_any THEN v_text := v_text || E'\n\nДвижения денег за месяц не было.'; END IF;
  RETURN jsonb_build_object('ok', true, 'text', v_text, 'month_from', v_from);
END;
$function$;

REVOKE ALL ON FUNCTION tg_dept_summary(bigint, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION tg_dept_summary(bigint, int) TO service_role;
