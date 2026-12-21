-- 936: Поддержание ШРСК — суммы «было → стало» в комментариях полностью (191 345,70 ₹),
-- в месяце — наёмные рабочие по листам проходной (вкладка «Наёмные рабочие», строка «в т.ч.» в «Итогах»).

CREATE OR REPLACE FUNCTION public.fin_private_upkeep_set(p_month date, p_kind text, p_target numeric)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_m date := date_trunc('month', p_month)::date;
  v_on date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_cur fin_upkeep_postings%ROWTYPE;
  v_actor uuid := coalesce(auth.uid(), fin_private_upkeep_cfg('auto_actor')::uuid);
  v_constr uuid := fin_private_upkeep_cfg('construction_account')::uuid;
  v_cash uuid := fin_private_upkeep_cfg('cash_account')::uuid;
  v_label text := CASE p_kind WHEN 'electricity' THEN 'Электричество' ELSE 'Обслуживание' END;
  v_cat uuid := (SELECT id FROM fin_categories WHERE code = 'upkeep_' || p_kind);
  v_t uuid := gen_random_uuid();
  v_e uuid := gen_random_uuid();
  v_comment text;
  v_prev_notify text := coalesce(current_setting('tg.suppress_chat_notify', true), '');
  v_target numeric := round(coalesce(p_target, 0), 2);
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('fin_upkeep_' || p_kind || v_m::text));
  SELECT * INTO v_cur FROM fin_upkeep_postings WHERE month = v_m AND kind = p_kind AND is_active;
  IF coalesce(v_cur.amount, 0) = v_target THEN
    RETURN jsonb_build_object('kind', p_kind, 'month', v_m, 'changed', false, 'amount', v_target);
  END IF;

  -- проводки Поддержания — не события для чатов департаментов
  PERFORM set_config('tg.suppress_chat_notify', '1', true);

  IF v_cur.id IS NOT NULL THEN
    PERFORM fin_private_upkeep_reverse(v_cur.expense_op,
      format('%s за %s: было %s → стало %s', v_label, fin_private_month_ru(v_m), fin_fmt_money(v_cur.amount) || ' ₹', fin_fmt_money(v_target) || ' ₹'));
    PERFORM fin_private_upkeep_reverse(v_cur.transfer_op,
      format('%s за %s: было %s → стало %s', v_label, fin_private_month_ru(v_m), fin_fmt_money(v_cur.amount) || ' ₹', fin_fmt_money(v_target) || ' ₹'));
    UPDATE fin_upkeep_postings SET is_active = false WHERE id = v_cur.id;
  END IF;

  IF v_target > 0 THEN
    v_comment := format('%s за %s — доля ШРСК (Поддержание ШРСК)%s', v_label, fin_private_month_ru(v_m),
                        CASE WHEN v_cur.id IS NOT NULL THEN format(', было %s → стало %s', fin_fmt_money(v_cur.amount) || ' ₹', fin_fmt_money(v_target) || ' ₹') ELSE '' END);
    INSERT INTO fin_operations (id, request_hash, type, occurred_on, approval, comment, created_by)
    VALUES (v_t, fin_private_hash(jsonb_build_object('command', 'upkeep_transfer', 'id', v_t)),
            'transfer', v_on, 'not_required', v_comment, v_actor);
    INSERT INTO fin_postings (id, operation_id, account_id, direction, amount, currency_code, amount_base, rate_used)
    VALUES (fin_private_child_uuid(v_t, 'out'), v_t, v_constr, 'out', v_target, 'INR', v_target, 1),
           (fin_private_child_uuid(v_t, 'in'),  v_t, v_cash,   'in',  v_target, 'INR', v_target, 1);

    INSERT INTO fin_operations (id, request_hash, type, occurred_on, approval, comment, created_by)
    VALUES (v_e, fin_private_hash(jsonb_build_object('command', 'upkeep_expense', 'id', v_e)),
            'expense', v_on, 'not_required', v_comment, v_actor);
    INSERT INTO fin_postings (id, operation_id, account_id, direction, amount, currency_code, amount_base, rate_used,
                              category_id, note)
    VALUES (fin_private_child_uuid(v_e, 'row'), v_e, v_cash, 'out', v_target, 'INR', v_target, 1,
            v_cat, format('%s за %s', v_label, fin_private_month_ru(v_m)));

    INSERT INTO fin_upkeep_postings (month, kind, amount, prev_amount, transfer_op, expense_op, created_by)
    VALUES (v_m, p_kind, v_target, v_cur.amount, v_t, v_e, v_actor);
  END IF;

  PERFORM set_config('tg.suppress_chat_notify', v_prev_notify, true);
  RETURN jsonb_build_object('kind', p_kind, 'month', v_m, 'changed', true, 'was', v_cur.amount, 'amount', v_target);
END;
$$;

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
                          WHERE s.period = v_m GROUP BY 1) h), '[]'::jsonb));
END;
$$;
