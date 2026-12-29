-- 1008: возврат денег участнику — всегда от имени человека и его ретрита (ВГ 29.12.2026)
-- 1) «Возврат участнику» / «Сдача участнику» нельзя записать обычным расходом (ни новым, ни сменой статьи):
--    расход не знает человека, ретрит в нём выбирают руками — так 19 650 ₹ БЧС-2026 ушли на ретрит 2027 года.
-- 2) «Итоги» за месяц: возвраты уменьшают оплаты участников (раньше не попадали ни в приход, ни в расход).
DO $mig$
DECLARE
  f text; s text; n text;
  PROCEDURE_NAMES text[] := ARRAY['fin_itogi_month_rows', 'fin_itogi_month_ops'];
BEGIN
  -- 1а. новая проводка
  s := pg_get_functiondef('public.fin_postings_validate()'::regprocedure);
  n := replace(s, $a$    ELSIF v_op.type IN ('expense', 'refund') THEN
$a$, $b$    ELSIF v_op.type IN ('expense', 'refund') THEN
      IF v_op.type = 'expense' AND v_cat_code IN ('participant_change', 'participant_refund') THEN
        RAISE EXCEPTION 'refund_needs_participant'
          USING DETAIL = 'Возврат участнику не записывают расходом: откройте ретрит в «Участниках», карточку человека и нажмите «Возврат»';
      END IF;
$b$);
  IF n = s THEN RAISE EXCEPTION '1008: fin_postings_validate не изменилась'; END IF;
  EXECUTE n;

  -- 1б. смена статьи у готового расхода
  s := pg_get_functiondef('public.fin_update_posting_analytics(jsonb)'::regprocedure);
  n := replace(s, $a$  IF v_new_cc IS NOT NULL AND NOT EXISTS$a$, $b$  IF v_op.type = 'expense' AND v_new_cat IS DISTINCT FROM v_p.category_id
     AND v_cat.code IN ('participant_change', 'participant_refund') THEN
    RAISE EXCEPTION 'refund_needs_participant'
      USING DETAIL = 'Возврат участнику не записывают расходом: откройте ретрит в «Участниках», карточку человека и нажмите «Возврат»';
  END IF;
  IF v_new_cc IS NOT NULL AND NOT EXISTS$b$);
  IF n = s THEN RAISE EXCEPTION '1008: fin_update_posting_analytics не изменилась'; END IF;
  EXECUTE n;

  -- 2. «Итоги»: возврат — оплата участника с минусом; общий возврат ложится на переплаченные блоки
  FOREACH f IN ARRAY PROCEDURE_NAMES LOOP
    s := pg_get_functiondef(('public.' || f || '(date)')::regprocedure);
    n := replace(s, $a$JOIN fin_categories c ON c.id = p.category_id AND c.direction = 'in'$a$,
                    $b$JOIN fin_categories c ON c.id = p.category_id AND (c.direction = 'in' OR c.code = 'participant_refund')$b$);
    IF n = s THEN RAISE EXCEPTION '1008: % — статьи прихода', f; END IF;
    s := n;
    n := regexp_replace(s, $a$(inc AS \(\s+SELECT [^;]*?o\.occurred_on, )c\.name AS cat$a$,
                           $b$\1CASE WHEN c.code = 'participant_refund' THEN 'Оплата от участника' ELSE c.name END AS cat$b$);
    IF n = s THEN RAISE EXCEPTION '1008: % — название статьи', f; END IF;
    s := n;
    n := regexp_replace(s, $a$greatest\((coalesce\(\(gb\.b->'blocks'->k\.blk->>'charged'\)::numeric,0\)[^;]*?'written_off'\)::numeric,0\)), 0\) AS sf$a$,
                           $b$greatest(CASE WHEN gb.g < 0 THEN coalesce((gb.b->'blocks'->k.blk->>'paid')::numeric,0)
                                              - coalesce((gb.b->'blocks'->k.blk->>'charged')::numeric,0)
                       ELSE \1 END, 0) AS sf$b$);
    IF n = s THEN RAISE EXCEPTION '1008: % — разнесение возврата', f; END IF;
    EXECUTE n;
  END LOOP;
END
$mig$;
