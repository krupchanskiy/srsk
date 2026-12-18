-- 898: /мои — выписка держателя по деньгам департамента (ВГ 18.12.2026, шаг 1).
-- Одно сообщение, период кнопками: календарный месяц (◀ прошлые) или всё время.
-- «Было на руках» на начало периода, 🟢 получил(а) по датам и откуда, 🔴 потратил(а) по статьям,
-- ⚪ отдал(а) (если было), ⏳ ждут проведения (только текущий месяц / всё время), 👛 на руках.
-- Траты других департаментов не входят. Отменённые операции и их сторно не показываются.
-- p_month_offset: 0 — текущий месяц, -1 — прошлый...; NULL — всё время.
CREATE OR REPLACE FUNCTION tg_my_statement(p_chat bigint, p_person uuid, p_month_offset int DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_dept uuid; v_dept_name text; v_today date; v_from date; v_to date;
  v_text text; v_block text; v_lines text; v_sum numeric; v_open numeric; v_close numeric;
  v_any boolean := false; v_multi boolean; v_cnt int;
  a record;
BEGIN
  SELECT l.department_id INTO v_dept FROM tg_chat_links l WHERE l.chat_id = p_chat AND l.is_active LIMIT 1;
  IF v_dept IS NULL OR p_person IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no_dept'); END IF;
  SELECT name INTO v_dept_name FROM fin_departments WHERE id = v_dept;
  v_today := (now() AT TIME ZONE 'Asia/Kolkata')::date;

  IF p_month_offset IS NULL THEN
    SELECT min(o.occurred_on) INTO v_from
      FROM fin_postings p JOIN fin_operations o ON o.id = p.operation_id
      JOIN fin_accounts ac ON ac.id = p.account_id
     WHERE ac.department_id = v_dept AND ac.kind = 'custodial' AND p.holder_person_id = p_person;
    v_from := COALESCE(v_from, v_today);
    v_to := v_today;
  ELSE
    v_from := (date_trunc('month', v_today) + make_interval(months => p_month_offset))::date;
    v_to := LEAST((v_from + interval '1 month' - interval '1 day')::date, v_today);
  END IF;

  v_text := format(E'📒 <b>%s — %s</b>\n%s',
    tg_escape(COALESCE(tg_person_name(p_person), 'без имени')), tg_escape(v_dept_name),
    CASE WHEN p_month_offset IS NULL THEN 'за всё время, с ' || to_char(v_from, 'DD.MM.YYYY')
         ELSE format('с %s по %s', to_char(v_from, 'DD.MM'), to_char(v_to, 'DD.MM.YYYY')) END);

  SELECT count(*) > 1 INTO v_multi FROM (
    SELECT DISTINCT p.account_id FROM fin_postings p JOIN fin_accounts ac ON ac.id = p.account_id
     WHERE ac.department_id = v_dept AND ac.kind = 'custodial' AND p.holder_person_id = p_person) z;

  FOR a IN
    SELECT ac.id, ac.currency_code FROM fin_accounts ac
     WHERE ac.department_id = v_dept AND ac.kind = 'custodial'
       AND EXISTS (SELECT 1 FROM fin_postings p WHERE p.account_id = ac.id AND p.holder_person_id = p_person)
     ORDER BY ac.currency_code <> 'INR', ac.currency_code
  LOOP
    v_any := true;
    SELECT COALESCE(sum(CASE p.direction WHEN 'in' THEN p.amount ELSE -p.amount END), 0) INTO v_open
      FROM fin_postings p JOIN fin_operations o ON o.id = p.operation_id
     WHERE p.account_id = a.id AND p.holder_person_id = p_person AND NOT p.other_dept_spend
       AND o.occurred_on < v_from;
    SELECT COALESCE(sum(CASE p.direction WHEN 'in' THEN p.amount ELSE -p.amount END), 0) INTO v_close
      FROM fin_postings p JOIN fin_operations o ON o.id = p.operation_id
     WHERE p.account_id = a.id AND p.holder_person_id = p_person AND NOT p.other_dept_spend
       AND o.occurred_on <= v_to;

    v_block := CASE WHEN v_multi THEN E'\n\n<b>— ' || a.currency_code || '</b>' ELSE '' END;
    IF p_month_offset IS NOT NULL THEN
      v_block := v_block || format(E'\n\nБыло на руках %s: %s', to_char(v_from, 'DD.MM'), fin_fmt_money(v_open, a.currency_code));
    END IF;

    -- период: без отменённых операций и их сторно
    CREATE TEMP TABLE IF NOT EXISTS _my_rows (dir text, d date, label text, cat text, amount numeric, is_tr boolean) ON COMMIT DROP;
    TRUNCATE _my_rows;
    INSERT INTO _my_rows
    SELECT p.direction::text, o.occurred_on,
           (SELECT string_agg(DISTINCT regexp_replace(ac2.name, '\s*\([^)]*\)$', ''), ', ') FROM fin_postings p2 JOIN fin_accounts ac2 ON ac2.id = p2.account_id
             WHERE p2.operation_id = o.id AND p2.id <> p.id),
           COALESCE(c.name, 'Без статьи'), p.amount,
           EXISTS (SELECT 1 FROM fin_postings p2 WHERE p2.operation_id = o.id AND p2.id <> p.id)
      FROM fin_postings p JOIN fin_operations o ON o.id = p.operation_id
      LEFT JOIN fin_categories c ON c.id = p.category_id
     WHERE p.account_id = a.id AND p.holder_person_id = p_person AND NOT p.other_dept_spend
       AND o.occurred_on BETWEEN v_from AND v_to
       AND NOT o.is_reversed AND o.original_operation_id IS NULL;

    -- 🟢 получил(а): по датам и откуда
    SELECT sum(amount) INTO v_sum FROM _my_rows WHERE dir = 'in';
    SELECT string_agg(format('• %s — %s (%s)', to_char(x.d, 'DD.MM'), fin_fmt_money(x.s, a.currency_code), tg_escape(x.l)), E'\n' ORDER BY x.d, x.l)
      INTO v_lines
      FROM (SELECT d, COALESCE(label, cat) l, sum(amount) s FROM _my_rows WHERE dir = 'in' GROUP BY d, COALESCE(label, cat)) x;
    v_block := v_block || format(E'\n\n🟢 %s: ', tg_person_verb(p_person, 'Получил', 'Получила'))
      || CASE WHEN v_sum IS NULL THEN '—' ELSE fin_fmt_money(v_sum, a.currency_code) || E'\n' || v_lines END;

    -- 🔴 потратил(а): по статьям
    SELECT sum(amount) INTO v_sum FROM _my_rows WHERE dir = 'out' AND NOT is_tr;
    SELECT string_agg(format('• %s — %s', tg_escape(x.cat), fin_fmt_money(x.s, a.currency_code)), E'\n' ORDER BY x.s DESC, x.cat)
      INTO v_lines
      FROM (SELECT cat, sum(amount) s FROM _my_rows WHERE dir = 'out' AND NOT is_tr GROUP BY cat) x;
    v_block := v_block || format(E'\n\n🔴 %s: ', tg_person_verb(p_person, 'Потратил', 'Потратила'))
      || CASE WHEN v_sum IS NULL THEN '—' ELSE fin_fmt_money(v_sum, a.currency_code) || E'\n' || v_lines END;

    -- ⚪ отдал(а): вернул(а) или передал(а) другому — только если было
    SELECT sum(amount) INTO v_sum FROM _my_rows WHERE dir = 'out' AND is_tr;
    IF v_sum IS NOT NULL THEN
      SELECT string_agg(format('• %s — %s (→ %s)', to_char(x.d, 'DD.MM'), fin_fmt_money(x.s, a.currency_code), tg_escape(x.label)), E'\n' ORDER BY x.d, x.label)
        INTO v_lines
        FROM (SELECT d, label, sum(amount) s FROM _my_rows WHERE dir = 'out' AND is_tr GROUP BY d, label) x;
      v_block := v_block || format(E'\n\n⚪ %s: %s\n%s', tg_person_verb(p_person, 'Отдал', 'Отдала'), fin_fmt_money(v_sum, a.currency_code), v_lines);
    END IF;

    -- ⏳ ждут проведения — заявки автора в этой валюте (для прошлых месяцев не показываем)
    IF p_month_offset IS NULL OR p_month_offset = 0 THEN
      SELECT count(*), sum(amount) INTO v_cnt, v_sum FROM tg_drafts
       WHERE department_id = v_dept AND author_vaishnava_id = p_person AND status = 'pending'
         AND COALESCE(currency, 'INR') = a.currency_code;
      v_block := v_block || E'\n\n⏳ Ждут проведения: '
        || CASE WHEN v_cnt = 0 THEN 'нет' ELSE format('%s — %s', v_cnt, fin_fmt_money(v_sum, a.currency_code)) END;
    END IF;

    v_block := v_block || format(E'\n\n👛 <b>На руках %s: %s</b>',
      CASE WHEN v_to = v_today THEN 'сейчас' ELSE to_char(v_to, 'DD.MM') END,
      fin_fmt_money(v_close, a.currency_code));
    v_text := v_text || v_block;
  END LOOP;

  IF NOT v_any THEN
    v_text := v_text || E'\n\nДенег департамента у вас на руках не было.';
  END IF;

  RETURN jsonb_build_object('ok', true, 'text', v_text, 'has_ops', v_any,
    'month_from', v_from, 'can_next', p_month_offset IS NOT NULL AND p_month_offset < 0);
END;
$function$;

REVOKE ALL ON FUNCTION tg_my_statement(bigint, uuid, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION tg_my_statement(bigint, uuid, int) TO service_role;
