-- 934 (в журнале базы записана как 928_tg_other_spend_writer_poster — номер 928 занят напоминанием о сверке): трата другого департамента — «Написал» и «Провёл» отдельно (ВГ 21.12.2026, вариант В).
--   917 ставил в заголовок «кто платил» = держатель отдающего счёта, иначе тот, кто провёл.
--   Держателей у отдающих счетов нет → везде «Ванамали Гопал дас («Завод»)», «… («Ашиш»)» и т.п.
--   Теперь:
--     • заголовок с именем — только если на отдающей стороне есть держатель (точно плательщик),
--       иначе по департаменту: «🧾 «Завод» оплатил за «Зелёные»: 12 383 ₹»;
--     • «Написал:» — автор заявки (если это не плательщик и не тот, кто провёл);
--     • «Провёл:» — кто подтвердил проведение (всегда, если известен).

DO $mig$
DECLARE v_def text; v_new text; v_pair text[];
BEGIN
  v_def := pg_get_functiondef('tg_notify_dept_expense(uuid,uuid,text,text,text)'::regprocedure);
  v_new := v_def;
  FOREACH v_pair SLICE 1 IN ARRAY ARRAY[
    [$$  v_payer uuid;  -- 917: кто конкретно платил$$,
     $$  v_payer uuid;  -- 917: кто конкретно платил
  v_poster text; -- 934: кто провёл$$],
    [$$      SELECT COALESCE((SELECT po.holder_person_id FROM fin_postings po
                        WHERE po.operation_id = t.id AND po.direction = 'out' AND po.holder_person_id IS NOT NULL LIMIT 1),
                      (SELECT x.id FROM vaishnavas x WHERE x.user_id = t.created_by OR x.id = t.created_by
                        ORDER BY (x.id = t.created_by) DESC LIMIT 1))
        INTO v_payer$$,
     $$      -- 934: плательщик — только держатель на стороне «out», без подстановки того, кто провёл
      SELECT (SELECT po.holder_person_id FROM fin_postings po
               WHERE po.operation_id = t.id AND po.direction = 'out' AND po.holder_person_id IS NOT NULL LIMIT 1)
        INTO v_payer$$],
    [$$       WHERE e.id = p_operation_id
       LIMIT 1;$$,
     $$       WHERE e.id = p_operation_id
       LIMIT 1;
      SELECT tg_person_name(x.id) INTO v_poster
        FROM fin_operations o2
        JOIN vaishnavas x ON x.user_id = o2.created_by OR x.id = o2.created_by
       WHERE o2.id = p_operation_id
       ORDER BY (x.id = o2.created_by) DESC
       LIMIT 1;$$],
    [$$        || CASE WHEN v_who IS NOT NULL AND v_who IS DISTINCT FROM tg_person_name(v_payer)
                THEN E'\nНаписал: ' || tg_escape(v_who) ELSE '' END,$$,
     $$        || CASE WHEN v_who IS NOT NULL AND v_who IS DISTINCT FROM tg_person_name(v_payer)
                     AND v_who IS DISTINCT FROM v_poster
                THEN E'\nНаписал: ' || tg_escape(v_who) ELSE '' END
        || CASE WHEN v_poster IS NOT NULL THEN E'\nПровёл: ' || tg_escape(v_poster) ELSE '' END,$$]
  ] LOOP
    IF (length(v_new) - length(replace(v_new, v_pair[1], ''))) / length(v_pair[1]) <> 1 THEN
      RAISE EXCEPTION '934: замена должна найтись ровно один раз: %', v_pair[1];
    END IF;
    v_new := replace(v_new, v_pair[1], v_pair[2]);
  END LOOP;
  EXECUTE v_new;
END
$mig$;
