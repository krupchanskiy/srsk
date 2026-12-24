-- 971: «Итоги» — месяц зарплаты из ведомости, а не из комментария и даты
--
-- Раньше месяц «Оплаты труда» угадывался по словам «за … ноябрь» в комментарии,
-- без них — по дате выдачи, а несколько месяцев делились поровну. Теперь у выплат
-- из ведомости месяцы и суммы берутся из fin_payroll_payment_periods (828).
-- Сторно идёт в те же месяцы, что и исходная выплата. Разовые выплаты вне
-- ведомости — по-прежнему по комментарию «за <месяц>».
--
-- Правятся живые определения fin_itogi_month_rows и fin_itogi_month_ops; если
-- искомый кусок не найден ровно один раз — ошибка, ничего не меняется.

DO $mig$
DECLARE
  v_fn text;
  v_def text;
  v_pairs text[][];
  i int;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['fin_itogi_month_rows', 'fin_itogi_month_ops'] LOOP
    v_def := pg_get_functiondef(('public.' || v_fn || '(date)')::regprocedure);
    v_pairs := ARRAY[
      -- выплата ведомости, к которой относится проводка (у сторно — исходная)
      ARRAY[$a$    JOIN fin_categories c ON c.id = p.category_id AND c.direction = 'out'
$a$, $b$    JOIN fin_categories c ON c.id = p.category_id AND c.direction = 'out'
    LEFT JOIN LATERAL (
      SELECT fp.id AS pay_id FROM fin_payroll_payments fp JOIN fin_postings q ON q.id = fp.posting_id
      WHERE q.operation_id = coalesce(o.original_operation_id, o.id)
        AND (q.id = p.id OR (o.original_operation_id IS NOT NULL AND q.account_id = p.account_id AND q.amount = p.amount))
        AND EXISTS (SELECT 1 FROM fin_payroll_payment_periods x WHERE x.payment_id = fp.id)
      ORDER BY fp.id LIMIT 1) pay ON true
$b$],
      ARRAY[$a$coalesce(p.note,'')) AS txt,$a$, $b$coalesce(p.note,'')) AS txt, pay.pay_id,$b$],
      ARRAY[$a$  ex_months AS ($a$, $b$  ex_txt AS ($b$],
      ARRAY[$a$  ex_alloc AS ($a$, $b$  ex_months AS (
    SELECT t.id, t.per, 1::numeric / count(*) OVER (PARTITION BY t.id) AS share
    FROM ex_txt t JOIN ex ON ex.id = t.id WHERE ex.pay_id IS NULL
    UNION ALL
    SELECT ex.id, x.period, x.amount / sum(x.amount) OVER (PARTITION BY ex.id)
    FROM ex JOIN fin_payroll_payment_periods x ON x.payment_id = ex.pay_id
  ),
  ex_alloc AS ($b$],
      ARRAY[$a$ex.amt / count(*) OVER (PARTITION BY ex.id)$a$, $b$ex.amt * em.share$b$]
    ];
    IF v_fn = 'fin_itogi_month_ops' THEN
      v_pairs := v_pairs || ARRAY[ARRAY[$a$' мес. — поровну'$a$,
        $b$CASE WHEN ea.pay_id IS NOT NULL THEN ' мес. — по ведомости' ELSE ' мес. — поровну' END$b$]];
    END IF;
    FOR i IN 1 .. array_length(v_pairs, 1) LOOP
      IF (length(v_def) - length(replace(v_def, v_pairs[i][1], ''))) <> length(v_pairs[i][1]) THEN
        RAISE EXCEPTION '%: кусок % не найден ровно один раз', v_fn, i;
      END IF;
      v_def := replace(v_def, v_pairs[i][1], v_pairs[i][2]);
    END LOOP;
    EXECUTE v_def;
  END LOOP;
END $mig$;
