-- 911: /сводка — отдельный блок на каждого держателя (ВГ 18.12.2026, «Телеграм-бот 5»).
-- Для проверки: у каждого — было, выдали (по датам), потратил(а) (по статьям), вернул(а), на руках · сверка.
-- Внизу — «Итого на руках департамента» и «На сдаче в кассе» (только если там не ноль).

CREATE OR REPLACE FUNCTION public.tg_dept_summary(p_chat bigint, p_month_offset integer DEFAULT 0)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_dept uuid; v_dept_name text; v_float boolean; v_today date; v_from date; v_to date;
  v_text text; v_block text; v_lines text; v_sum numeric; v_any boolean := false; v_multi boolean;
  v_people int; v_total numeric; v_float_bal numeric; v_n int;
  a record; h record;
  c_max constant int := 12;   -- строк в списке выдач, дальше «…и ещё N»
BEGIN
  SELECT l.department_id INTO v_dept FROM tg_chat_links l WHERE l.chat_id = p_chat AND l.is_active LIMIT 1;
  IF v_dept IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_dept'); END IF;
  SELECT name, COALESCE(change_float, false) INTO v_dept_name, v_float FROM fin_departments WHERE id = v_dept;
  v_today := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_from := (date_trunc('month', v_today) + make_interval(months => p_month_offset))::date;
  v_to := LEAST((v_from + interval '1 month' - interval '1 day')::date, v_today);
  v_text := format(E'📊 <b>%s — %s %s</b>\nс %s по %s', tg_escape(v_dept_name),
    (ARRAY['январь','февраль','март','апрель','май','июнь','июль','август','сентябрь','октябрь','ноябрь','декабрь'])[extract(month FROM v_from)::int],
    extract(year FROM v_from), to_char(v_from, 'DD.MM'), to_char(v_to, 'DD.MM'));

  CREATE TEMP TABLE IF NOT EXISTS _sum_rows2 (acc uuid, dir text, holder uuid, is_tr boolean, cat text, amount numeric, d date, ord timestamptz) ON COMMIT DROP;
  TRUNCATE _sum_rows2;
  WITH win AS (SELECT o.* FROM fin_operations o WHERE o.occurred_on BETWEEN v_from AND v_to)
  INSERT INTO _sum_rows2
  SELECT p.account_id, CASE WHEN o.original_operation_id IS NULL THEN p.direction::text WHEN p.direction = 'in' THEN 'out' ELSE 'in' END,  -- 905
         p.holder_person_id,
         EXISTS (SELECT 1 FROM fin_postings p2 WHERE p2.operation_id = o.id AND p2.id <> p.id AND (p2.account_id <> p.account_id OR p2.direction <> p.direction)),
         CASE WHEN o.original_operation_id IS NOT NULL THEN 'Отмена: ' ELSE '' END || COALESCE(c.name, 'Без статьи'),
         CASE WHEN o.original_operation_id IS NULL THEN p.amount ELSE -p.amount END,  -- 905
         o.occurred_on, o.created_at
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
     AND (EXISTS (SELECT 1 FROM _sum_rows2 r WHERE r.acc = ac.id)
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
          FROM _sum_rows2 WHERE acc = a.id GROUP BY 1)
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
        SELECT count(*) INTO v_n FROM _sum_rows2 WHERE acc = a.id AND holder IS NOT DISTINCT FROM h.hid AND dir = 'in' AND is_tr;
        SELECT string_agg(format('• %s — %s', to_char(x.d, 'DD.MM'), fin_fmt_money(x.amount, a.currency_code)), E'\n' ORDER BY x.d, x.ord)
          INTO v_lines
          FROM (SELECT d, ord, amount FROM _sum_rows2 WHERE acc = a.id AND holder IS NOT DISTINCT FROM h.hid AND dir = 'in' AND is_tr
                 ORDER BY d, ord LIMIT c_max) x;
        v_block := v_block || E'\n🟢 Выдали: ' || fin_fmt_money(h.given, a.currency_code) || E'\n' || v_lines
          || CASE WHEN v_n > c_max THEN format(E'\n• …и ещё %s', v_n - c_max) ELSE '' END;
      END IF;

      -- 🟢 приход (выручка и т.п.) — по статьям
      IF h.income <> 0 THEN
        SELECT string_agg(format('• %s — %s', tg_escape(x.cat), fin_fmt_money(x.s, a.currency_code)), E'\n' ORDER BY x.s DESC)
          INTO v_lines
          FROM (SELECT cat, sum(amount) s FROM _sum_rows2 WHERE acc = a.id AND holder IS NOT DISTINCT FROM h.hid AND dir = 'in' AND NOT is_tr GROUP BY cat) x;
        v_block := v_block || E'\n🟢 Приход: ' || fin_fmt_money(h.income, a.currency_code) || E'\n' || v_lines;
      END IF;

      -- 🔴 потратил(а) — по статьям
      IF h.spent <> 0 THEN
        SELECT string_agg(format('• %s — %s', tg_escape(x.cat), fin_fmt_money(x.s, a.currency_code)), E'\n' ORDER BY x.s DESC, x.cat)
          INTO v_lines
          FROM (SELECT cat, sum(amount) s FROM _sum_rows2 WHERE acc = a.id AND holder IS NOT DISTINCT FROM h.hid AND dir = 'out' AND NOT is_tr GROUP BY cat) x;
        v_block := v_block || E'\n🔴 ' || CASE WHEN h.hid IS NULL THEN 'Потрачено' ELSE tg_person_verb(h.hid, 'Потратил', 'Потратила') END
          || ': ' || fin_fmt_money(h.spent, a.currency_code) || E'\n' || v_lines;
      END IF;

      -- ⚪ вернул(а) / передал(а) — по датам
      IF h.returned <> 0 THEN
        SELECT count(*) INTO v_n FROM _sum_rows2 WHERE acc = a.id AND holder IS NOT DISTINCT FROM h.hid AND dir = 'out' AND is_tr;
        SELECT string_agg(format('• %s — %s', to_char(x.d, 'DD.MM'), fin_fmt_money(x.amount, a.currency_code)), E'\n' ORDER BY x.d, x.ord)
          INTO v_lines
          FROM (SELECT d, ord, amount FROM _sum_rows2 WHERE acc = a.id AND holder IS NOT DISTINCT FROM h.hid AND dir = 'out' AND is_tr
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
  RETURN jsonb_build_object('ok', true, 'text', v_text, 'month_from', v_from);
END;
$function$;
