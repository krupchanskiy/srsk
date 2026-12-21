-- 940: «Поддержание ШРСК» как у департаментов — в месяце операции долга Стройке (раскрытие сумм) и люди с листов проходной
CREATE OR REPLACE FUNCTION public.fin_upkeep_month(p_month date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_m date := date_trunc('month', p_month)::date;
BEGIN
  IF NOT public.is_superuser(auth.uid()) THEN
    RAISE EXCEPTION 'forbidden' USING DETAIL = 'Поддержание ШРСК видят только суперпользователи';
  END IF;
  RETURN jsonb_build_object(
    'month', v_m,
    'electricity', fin_private_upkeep_electricity(v_m),
    'service', fin_private_upkeep_service(v_m),
    'postings', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', kind, 'amount', amount, 'prev_amount', prev_amount,
                     'is_active', is_active, 'created_at', created_at, 'transfer_op', transfer_op, 'expense_op', expense_op)
                     ORDER BY created_at)
                   FROM fin_upkeep_postings WHERE month = v_m), '[]'::jsonb),
    -- наёмные рабочие по листам проходной: только показ, расходы уже в департаментах
    'hired', coalesce((SELECT jsonb_agg(jsonb_build_object('department', h.dept, 'amount', h.amount, 'people', h.people,
                     'posted', h.posted) ORDER BY h.amount DESC)
                   FROM (SELECT coalesce(d.name, 'Без департамента') AS dept, sum(r.amount) AS amount,
                                count(*) AS people, bool_and(s.status = 'posted') AS posted
                           FROM fin_gate_sheets s JOIN fin_gate_rows r ON r.sheet_id = s.id AND r.alloc = 'dept' AND r.amount > 0
                           LEFT JOIN fin_departments d ON d.id = r.department_id
                          WHERE s.period = v_m GROUP BY 1) h), '[]'::jsonb),
    -- люди с листов проходной (раскрытие департамента на вкладке «Наёмные рабочие»)
    'hired_rows', coalesce((SELECT jsonb_agg(jsonb_build_object('department', coalesce(d.name, 'Без департамента'),
                     'name', r.name, 'days', r.days, 'hours', r.hours, 'amount', r.amount, 'advance', r.advance)
                     ORDER BY d.name, r.amount DESC)
                   FROM fin_gate_sheets s JOIN fin_gate_rows r ON r.sheet_id = s.id AND r.alloc = 'dept' AND r.amount > 0
                   LEFT JOIN fin_departments d ON d.id = r.department_id
                  WHERE s.period = v_m), '[]'::jsonb),
    -- операции долга Стройке за месяц (и их сторно) — раскрытие сумм до операций
    'ops', coalesce((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'kind', u.kind, 'type', o.type,
                     'occurred_on', o.occurred_on, 'created_at', o.created_at, 'comment', coalesce(o.comment, o.reason),
                     'is_reversed', o.is_reversed, 'active', u.is_active,
                     'lines', (SELECT jsonb_agg(jsonb_build_object('account', a.name, 'direction', p.direction, 'amount', p.amount,
                                                                   'category', c.name) ORDER BY p.ledger_seq)
                                 FROM fin_postings p JOIN fin_accounts a ON a.id = p.account_id
                                 LEFT JOIN fin_categories c ON c.id = p.category_id
                                WHERE p.operation_id = o.id)) ORDER BY o.created_at, o.type)
                   FROM fin_upkeep_postings u
                   JOIN fin_operations o ON o.id IN (u.transfer_op, u.expense_op)
                                         OR o.original_operation_id IN (u.transfer_op, u.expense_op)
                  WHERE u.month = v_m), '[]'::jsonb));
END;
$$;
