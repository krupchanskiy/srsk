-- Разметка старых операций «Траты других департаментов» (ВГ 18.12.2026, по правилу 894).
-- Пара = перевод на подотчёт департамента + расход с него же на ту же сумму, проведённые
-- одним действием:
--   А) из чата — обе операции привязаны к одной заявке (tg_draft_operations: transfer + dept_expense);
--   Б) из формы ДДС «Деньги уже потрачены» — связи нет: та же дата, тот же комментарий, та же сумма,
--      и без держателя (форма держателя не ставит).
-- Сторнированные операции не трогаются. Держатель у пары был один и тот же на обеих половинах,
-- поэтому остатки людей не меняются (проверено перед применением).
-- Не входят: 7 пар Кафе с держателем Васудева Датта (ДДС, 21.08–09.09, 88 650 ₹) — ждут решения ВГ.

DO $mig$
DECLARE r record; v_n int := 0; v_pairs int := 0;
BEGIN
  FOR r IN
    WITH rev AS (SELECT original_operation_id id FROM fin_operations
                  WHERE type = 'reversal' AND original_operation_id IS NOT NULL),
    tin AS (SELECT p.operation_id op, p.account_id acc, sum(p.amount) amt, max(p.holder_person_id::text) holder,
                   o.occurred_on d, btrim(COALESCE(o.comment, '')) c
              FROM fin_postings p
              JOIN fin_operations o ON o.id = p.operation_id AND o.type = 'transfer'
              JOIN fin_accounts a ON a.id = p.account_id AND a.kind = 'custodial' AND a.department_id IS NOT NULL
             WHERE p.direction = 'in' AND NOT p.other_dept_spend
               AND p.operation_id NOT IN (SELECT id FROM rev)
             GROUP BY 1, 2, o.occurred_on, o.comment),
    tex AS (SELECT p.operation_id op, p.account_id acc, sum(p.amount) amt, max(p.holder_person_id::text) holder,
                   o.occurred_on d, btrim(COALESCE(o.comment, '')) c
              FROM fin_postings p
              JOIN fin_operations o ON o.id = p.operation_id AND o.type = 'expense'
             WHERE p.direction = 'out' AND NOT p.other_dept_spend
               AND p.operation_id NOT IN (SELECT id FROM rev)
             GROUP BY 1, 2, o.occurred_on, o.comment),
    a AS (SELECT DISTINCT ON (x.op) x.op t, y.op e
            FROM tg_draft_operations dx
            JOIN tg_draft_operations dy ON dy.draft_id = dx.draft_id AND dx.role = 'transfer' AND dy.role = 'dept_expense'
            JOIN tin x ON x.op = dx.operation_id
            JOIN tex y ON y.op = dy.operation_id AND y.acc = x.acc AND y.amt = x.amt
                      AND x.holder IS NOT DISTINCT FROM y.holder
           ORDER BY x.op, dy.seq),
    b AS (SELECT DISTINCT ON (x.op) x.op t, y.op e
            FROM tin x
            JOIN tex y ON y.acc = x.acc AND y.amt = x.amt AND y.d = x.d AND y.c = x.c AND y.c <> ''
           WHERE x.holder IS NULL AND y.holder IS NULL
             AND NOT EXISTS (SELECT 1 FROM tg_draft_operations WHERE operation_id IN (x.op, y.op))
           ORDER BY x.op, y.op)
    SELECT DISTINCT t, e FROM (SELECT * FROM a UNION ALL SELECT * FROM b) s
  LOOP
    -- одна операция расхода не должна закрывать две выдачи
    CONTINUE WHEN EXISTS (SELECT 1 FROM fin_postings WHERE operation_id = r.e AND other_dept_spend);
    v_n := v_n + fin_private_mark_other_dept_spend(r.t, r.e);
    v_pairs := v_pairs + 1;
  END LOOP;
  RAISE NOTICE 'Пар: %, проводок отмечено: %', v_pairs, v_n;
END
$mig$;
