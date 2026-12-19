-- 917: в сообщениях о тратах — кто конкретно платил (ВГ 19.12.2026, правило для всех департаментов).
--   «🧾 «Касса» оплатил за «Гест-хаус»: 200 ₹» → «🧾 Ванамали Гопал дас («Касса») оплатил за «Гест-хаус»: 200 ₹».
--   Плательщик: держатель на стороне выдачи, иначе тот, кто провёл выдачу.
--   Автор (created_by) — это auth-пользователь, а бот искал его по vaishnavas.id → имя было пустым
--   во всех чатах («Написал», «Потратил», «Оплатил (…)»). Теперь ищется по user_id (и по id для старых).
--   «Написал:» в теме «Траты других» — только если писал не сам плательщик.

DO $mig$
DECLARE v_def text; v_new text; v_pair text[];
BEGIN
  v_def := pg_get_functiondef('tg_notify_dept_expense(uuid,uuid,text,text,text)'::regprocedure);
  v_new := v_def;
  FOREACH v_pair SLICE 1 IN ARRAY ARRAY[
    [$$    LEFT JOIN vaishnavas v ON v.id = o.created_by$$,
     $$    LEFT JOIN vaishnavas v ON v.id = (SELECT x.id FROM vaishnavas x
                                        WHERE x.user_id = o.created_by OR x.id = o.created_by
                                        ORDER BY (x.id = o.created_by) DESC LIMIT 1)  -- 917$$],
    [$$  v_other boolean; v_holder uuid; v_nholders int;$$,
     $$  v_other boolean; v_holder uuid; v_nholders int;
  v_payer uuid;  -- 917: кто конкретно платил$$],
    [$$      IF v_reply IS NOT NULL AND v_dr IS NOT NULL THEN v_link := tg_source_link_line(v_dr); END IF;$$,
     $$      IF v_reply IS NOT NULL AND v_dr IS NOT NULL THEN v_link := tg_source_link_line(v_dr); END IF;
      -- 917: выдача той же транзакции на этот счёт → держатель на её стороне «out», иначе автор выдачи
      SELECT COALESCE((SELECT po.holder_person_id FROM fin_postings po
                        WHERE po.operation_id = t.id AND po.direction = 'out' AND po.holder_person_id IS NOT NULL LIMIT 1),
                      (SELECT x.id FROM vaishnavas x WHERE x.user_id = t.created_by OR x.id = t.created_by
                        ORDER BY (x.id = t.created_by) DESC LIMIT 1))
        INTO v_payer
        FROM fin_operations e
        JOIN fin_operations t ON t.type = 'transfer' AND t.created_at = e.created_at
        JOIN fin_postings pi ON pi.operation_id = t.id AND pi.account_id = p_account_id
                            AND pi.direction = 'in' AND pi.other_dept_spend
       WHERE e.id = p_operation_id
       LIMIT 1;$$],
    [$$THEN format('🧾 <b>«%s» оплатил за «%s»: %s</b>', tg_escape(p_payer_dept), tg_escape(v_dept), fin_fmt_money(v_total, v_cur))$$,
     $$THEN CASE WHEN v_payer IS NOT NULL AND tg_person_name(v_payer) IS NOT NULL
                     THEN format('🧾 <b>%s («%s») %s за «%s»: %s</b>', tg_escape(tg_person_name(v_payer)), tg_escape(p_payer_dept),
                                 tg_person_verb(v_payer, 'оплатил', 'оплатила'), tg_escape(v_dept), fin_fmt_money(v_total, v_cur))
                     ELSE format('🧾 <b>«%s» оплатил за «%s»: %s</b>', tg_escape(p_payer_dept), tg_escape(v_dept), fin_fmt_money(v_total, v_cur)) END$$],
    [$$        || CASE WHEN v_who IS NOT NULL THEN E'\nНаписал: ' || tg_escape(v_who) ELSE '' END,$$,
     $$        || CASE WHEN v_who IS NOT NULL AND v_who IS DISTINCT FROM tg_person_name(v_payer)
                THEN E'\nНаписал: ' || tg_escape(v_who) ELSE '' END,$$]
  ] LOOP
    IF (length(v_new) - length(replace(v_new, v_pair[1], ''))) / length(v_pair[1]) <> 1 THEN
      RAISE EXCEPTION '917: замена должна найтись ровно один раз: %', v_pair[1];
    END IF;
    v_new := replace(v_new, v_pair[1], v_pair[2]);
  END LOOP;
  EXECUTE v_new;
END
$mig$;
