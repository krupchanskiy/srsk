-- 935: «Поддержание ШРСК» — электричество и обслуживание (решения ВГ 21.12, чаты «Итоги 4–5»).
--
-- Электричество: счёт DVVNL один на всё (стройка, Завод, ШРСК). Каждый день счёта:
--   дневная сумма = начислено за месяц ÷ дней; f = гостевые номера ÷ 30, не больше 1;
--   Стройка и Завод 70 % − 40 %·f · база ШРСК всегда 30 % · гости 40 %·f.
--   Гостевой номер — хотя бы один гость (Гость / ВИП / Группа) в своих зданиях (не временных).
--   На номер: гостям 40 % ÷ max(N, 30), базе «оплачено гостями» 30 % ÷ max(N, 30); остаток базы — простой.
-- Обслуживание: мастера Дины kind=maintenance (кроме Завода), с 27.11.2026.
--   Ставка за номер в сутки = траты года ÷ (30 × дней года); ретрит платит ставку × свои номеро-ночи.
-- Деньги: каждый месяц само — перевод «Стройка (₹)» → «Касса (₹)» на долю ШРСК и расход с «Касса (₹)»
--   по статье «Электричество» / «Обслуживание». Поправили шахматку или задачи — пара сторнируется и
--   проводится заново («было → стало»). Погашение — ВГ руками переводом «Касса (₹)» → «Стройка (₹)».
-- Доля ретрита — расчёт для отчёта, не проводка.

-- ===== 1. Галочки у ретрита =====
ALTER TABLE retreats
  ADD COLUMN IF NOT EXISTS count_electricity boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS count_service boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN retreats.count_electricity IS 'Учитывать в электричестве: номера ретрита — гостевые (выкл. — свет в доле Стройки)';
COMMENT ON COLUMN retreats.count_service IS 'Учитывать в обслуживании: ретрит платит ставку за свои номеро-ночи (выкл. — простой)';
-- внутренние ретриты (Художники) — выкл. (ВГ 21.12: 1А, 2А)
UPDATE retreats SET count_electricity = false, count_service = false WHERE is_internal;

-- ===== 2. Статьи =====
INSERT INTO fin_categories (code, name, direction, visible_to_departments, is_active, is_common, hint)
SELECT v.code, v.name, 'out', false, true, true, v.hint
FROM (VALUES
  ('upkeep_electricity', 'Электричество', 'Доля ШРСК в счёте DVVNL за месяц — проводится сама со страницы «Поддержание ШРСК»'),
  ('upkeep_service', 'Обслуживание', 'Работы мастеров стройки по обслуживанию ШРСК за месяц — проводится сама со страницы «Поддержание ШРСК»')
) v(code, name, hint)
WHERE NOT EXISTS (SELECT 1 FROM fin_categories c WHERE c.code = v.code);

-- ===== 3. Счета DVVNL =====
CREATE TABLE IF NOT EXISTS fin_electricity_bills (
  month date PRIMARY KEY CHECK (extract(day FROM month) = 1),
  period_from date NOT NULL,
  period_to date NOT NULL,           -- по показанию, обычно 1-е следующего месяца
  amount numeric(14,2) NOT NULL CHECK (amount > 0),   -- начислено за месяц, без пени
  penalty numeric(14,2) NOT NULL DEFAULT 0,           -- пени — на Стройке, не делится
  kvah numeric,
  bill_no text,
  account_no text,
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'dina')),
  note text,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE fin_electricity_bills ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS fin_electricity_bills_read ON fin_electricity_bills;
CREATE POLICY fin_electricity_bills_read ON fin_electricity_bills FOR SELECT TO authenticated
  USING (public.is_superuser(auth.uid()));

-- ===== 4. Обслуживание по дням (копия отчёта Дины, пишет edge-функция maintenance-report) =====
CREATE TABLE IF NOT EXISTS fin_upkeep_service_days (
  day date PRIMARY KEY,
  labor numeric(14,2) NOT NULL DEFAULT 0,
  mat numeric(14,2) NOT NULL DEFAULT 0,
  tasks int NOT NULL DEFAULT 0,
  synced_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE fin_upkeep_service_days ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS fin_upkeep_service_days_read ON fin_upkeep_service_days;
CREATE POLICY fin_upkeep_service_days_read ON fin_upkeep_service_days FOR SELECT TO authenticated
  USING (public.is_superuser(auth.uid()));

-- ===== 5. Проводки месяца (что сейчас проведено) =====
CREATE TABLE IF NOT EXISTS fin_upkeep_postings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  month date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('electricity', 'service')),
  amount numeric(14,2) NOT NULL,
  prev_amount numeric(14,2),
  transfer_op uuid REFERENCES fin_operations(id),
  expense_op uuid REFERENCES fin_operations(id),
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS fin_upkeep_postings_active ON fin_upkeep_postings (month, kind) WHERE is_active;
ALTER TABLE fin_upkeep_postings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS fin_upkeep_postings_read ON fin_upkeep_postings;
CREATE POLICY fin_upkeep_postings_read ON fin_upkeep_postings FOR SELECT TO authenticated
  USING (public.is_superuser(auth.uid()));

-- ===== 6. Настройки =====
CREATE OR REPLACE FUNCTION public.fin_private_upkeep_cfg(p_key text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_key
    WHEN 'construction_account' THEN '73744d78-66e6-4a66-b5e5-2d1e8d319192'   -- Стройка (₹)
    WHEN 'cash_account'         THEN 'c3f2fdc9-3599-4830-9c06-a92ba46b7626'   -- Касса (₹), без департамента
    WHEN 'electricity_since'    THEN '2026-08-01'                             -- учёт света с августа (ВГ 21.12)
    WHEN 'service_since'        THEN '2026-11-27'                             -- запуск системы Дины
    WHEN 'auto_actor'           THEN '8b7c3cfb-9ba8-4ea6-9c94-652c6ee33746'   -- автор автопроводок без пользователя: ВГ
    WHEN 'full_house'           THEN '30'                                     -- номера Гостевого дома
  END
$$;

CREATE OR REPLACE FUNCTION public.fin_private_month_ru(p_month date)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT (ARRAY['январь','февраль','март','апрель','май','июнь','июль','август','сентябрь','октябрь','ноябрь','декабрь'])
         [extract(month FROM p_month)::int] || ' ' || extract(year FROM p_month)::int
$$;

-- ===== 7. Гостевые номера по дням =====
-- Строка = ночь d, номер, ретрит (без ретрита / системный → «Гости без события»), доля номера по людям.
CREATE OR REPLACE FUNCTION public.fin_upkeep_rooms(p_from date, p_to date, p_kind text)
RETURNS TABLE(d date, room_id uuid, retreat_id uuid, share numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  WITH g AS (
    SELECT dd::date AS d, r.room_id,
           CASE WHEN rt.id IS NULL OR rt.is_system THEN fin_private_no_event_retreat() ELSE rt.id END AS rid
    FROM generate_series(p_from, p_to, interval '1 day') dd
    JOIN residents r ON r.check_in <= dd::date AND r.check_out > dd::date
    JOIN rooms ro ON ro.id = r.room_id
    JOIN buildings b ON b.id = ro.building_id AND NOT coalesce(b.is_temporary, false)
    JOIN resident_categories c ON c.id = r.category_id AND c.slug IN ('guest', 'vip', 'group', 'retreat')
    LEFT JOIN retreats rt ON rt.id = r.retreat_id
    WHERE coalesce(r.status, '') <> 'cancelled' AND coalesce(r.has_housing, true)
      AND CASE p_kind WHEN 'electricity' THEN coalesce(rt.count_electricity, true)
                      ELSE coalesce(rt.count_service, true) END
  )
  SELECT g.d, g.room_id, g.rid, count(*)::numeric / sum(count(*)) OVER (PARTITION BY g.d, g.room_id)
  FROM g GROUP BY g.d, g.room_id, g.rid
$$;
REVOKE ALL ON FUNCTION public.fin_upkeep_rooms(date, date, text) FROM public, anon, authenticated;

-- ===== 8. Электричество за месяц =====
CREATE OR REPLACE FUNCTION public.fin_private_upkeep_electricity(p_month date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_m date := date_trunc('month', p_month)::date;
  v_end date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_full numeric := fin_private_upkeep_cfg('full_house')::numeric;
  v_bill fin_electricity_bills%ROWTYPE;
  v_daily numeric;
  v_res jsonb;
BEGIN
  SELECT * INTO v_bill FROM fin_electricity_bills WHERE month = v_m;
  IF v_bill.month IS NULL OR v_m < fin_private_upkeep_cfg('electricity_since')::date THEN
    RETURN jsonb_build_object('month', v_m, 'has_bill', false);
  END IF;
  v_daily := v_bill.amount / (v_end - v_m + 1);

  WITH rm AS (SELECT * FROM fin_upkeep_rooms(v_m, v_end, 'electricity')),
  nd AS (SELECT rm.d, sum(rm.share) AS n FROM rm GROUP BY rm.d),
  dy AS (
    SELECT dd::date AS d, coalesce(nd.n, 0) AS n,
           least(coalesce(nd.n, 0) / v_full, 1) AS f
    FROM generate_series(v_m, v_end, interval '1 day') dd LEFT JOIN nd ON nd.d = dd::date
  ),
  per AS (
    SELECT rm.retreat_id, sum(rm.share) AS room_nights,
           sum(rm.share * 0.40 * v_daily / greatest(dy.n, v_full)) AS direct,
           sum(rm.share * 0.30 * v_daily / greatest(dy.n, v_full)) AS base_paid
    FROM rm JOIN dy ON dy.d = rm.d GROUP BY rm.retreat_id
  )
  SELECT jsonb_build_object(
    'month', v_m, 'has_bill', true,
    'bill', jsonb_build_object('amount', v_bill.amount, 'penalty', v_bill.penalty, 'kvah', v_bill.kvah,
                               'bill_no', v_bill.bill_no, 'period_from', v_bill.period_from, 'period_to', v_bill.period_to,
                               'source', v_bill.source),
    'days', (v_end - v_m + 1), 'daily', round(v_daily, 2),
    'construction', round(sum(v_daily * (0.70 - 0.40 * dy.f)), 2),
    'base', round(sum(v_daily * 0.30), 2),
    'guest', round(sum(v_daily * 0.40 * dy.f), 2),
    'shrsk', round(sum(v_daily * (0.30 + 0.40 * dy.f)), 2),
    'base_paid', round(sum(v_daily * 0.30 * dy.f), 2),
    'idle', round(sum(v_daily * 0.30 * (1 - dy.f)), 2),
    'room_nights', round(sum(dy.n), 2),
    'by_day', jsonb_agg(jsonb_build_object('d', dy.d, 'n', round(dy.n, 2), 'f', round(dy.f, 4)) ORDER BY dy.d),
    'retreats', coalesce((SELECT jsonb_agg(jsonb_build_object(
                    'retreat_id', per.retreat_id, 'name', rt.name_ru, 'no_event', rt.is_system,
                    'room_nights', round(per.room_nights, 2), 'direct', round(per.direct, 2),
                    'base_paid', round(per.base_paid, 2)) ORDER BY per.direct DESC)
                  FROM per JOIN retreats rt ON rt.id = per.retreat_id), '[]'::jsonb))
  INTO v_res FROM dy;
  RETURN v_res;
END;
$$;
REVOKE ALL ON FUNCTION public.fin_private_upkeep_electricity(date) FROM public, anon, authenticated;

-- ===== 9. Обслуживание: ставка года и месяц =====
CREATE OR REPLACE FUNCTION public.fin_private_upkeep_service_rate(p_year int)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_from date := greatest(make_date(p_year, 1, 1), fin_private_upkeep_cfg('service_since')::date);
  v_year_end date := make_date(p_year, 12, 31);
  v_asof date := least(current_date - 1, v_year_end);   -- последний полный день
  v_spent numeric;
  v_days int;
BEGIN
  IF v_asof < v_from THEN
    RETURN jsonb_build_object('year', p_year, 'from', v_from, 'rate', NULL, 'final', false);
  END IF;
  SELECT coalesce(sum(labor + mat), 0) INTO v_spent FROM fin_upkeep_service_days WHERE day BETWEEN v_from AND v_asof;
  v_days := v_asof - v_from + 1;
  RETURN jsonb_build_object('year', p_year, 'from', v_from, 'asof', v_asof, 'days', v_days,
    'spent', round(v_spent, 2), 'rate', round(v_spent / (fin_private_upkeep_cfg('full_house')::numeric * v_days), 2),
    'final', current_date > v_year_end);
END;
$$;
REVOKE ALL ON FUNCTION public.fin_private_upkeep_service_rate(int) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fin_private_upkeep_service(p_month date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_m date := date_trunc('month', p_month)::date;
  v_end date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_since date := fin_private_upkeep_cfg('service_since')::date;
  v_full numeric := fin_private_upkeep_cfg('full_house')::numeric;
  v_from date;
  v_rate jsonb;
  v_r numeric;
  v_res jsonb;
BEGIN
  IF v_end < v_since THEN
    RETURN jsonb_build_object('month', v_m, 'has_data', false);
  END IF;
  v_from := greatest(v_m, v_since);
  v_rate := fin_private_upkeep_service_rate(extract(year FROM v_m)::int);
  v_r := coalesce((v_rate->>'rate')::numeric, 0);

  WITH rm AS (SELECT * FROM fin_upkeep_rooms(v_from, v_end, 'service')),
  nd AS (SELECT rm.d, sum(rm.share) AS n FROM rm GROUP BY rm.d),
  per AS (
    SELECT rm.retreat_id, sum(rm.share) AS room_nights,
           sum(rm.share * v_r * v_full / greatest(nd.n, v_full)) AS paid
    FROM rm JOIN nd ON nd.d = rm.d GROUP BY rm.retreat_id
  )
  SELECT jsonb_build_object(
    'month', v_m, 'has_data', true, 'from', v_from, 'complete', current_date > v_end,
    'spent', (SELECT round(coalesce(sum(labor + mat), 0), 2) FROM fin_upkeep_service_days WHERE day BETWEEN v_from AND v_end),
    'labor', (SELECT round(coalesce(sum(labor), 0), 2) FROM fin_upkeep_service_days WHERE day BETWEEN v_from AND v_end),
    'mat', (SELECT round(coalesce(sum(mat), 0), 2) FROM fin_upkeep_service_days WHERE day BETWEEN v_from AND v_end),
    'rate', v_rate,
    'room_nights', (SELECT round(coalesce(sum(n), 0), 2) FROM nd),
    'covered', (SELECT round(coalesce(sum(paid), 0), 2) FROM per),
    'retreats', coalesce((SELECT jsonb_agg(jsonb_build_object(
                    'retreat_id', per.retreat_id, 'name', rt.name_ru, 'no_event', rt.is_system,
                    'room_nights', round(per.room_nights, 2), 'paid', round(per.paid, 2)) ORDER BY per.paid DESC)
                  FROM per JOIN retreats rt ON rt.id = per.retreat_id), '[]'::jsonb))
  INTO v_res;
  RETURN v_res;
END;
$$;
REVOKE ALL ON FUNCTION public.fin_private_upkeep_service(date) FROM public, anon, authenticated;

-- ===== 10. Проводки =====
CREATE OR REPLACE FUNCTION public.fin_private_upkeep_reverse(p_op uuid, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_src fin_operations%ROWTYPE;
  v_id uuid := gen_random_uuid();
  p fin_postings%ROWTYPE;
BEGIN
  SELECT * INTO v_src FROM fin_operations WHERE id = p_op FOR UPDATE;
  IF NOT FOUND OR v_src.is_reversed THEN RETURN; END IF;
  INSERT INTO fin_operations (id, request_hash, type, occurred_on, approval, original_operation_id, reason, created_by)
  VALUES (v_id, fin_private_hash(jsonb_build_object('command', 'upkeep_reversal', 'op', p_op, 'id', v_id)),
          'reversal', v_src.occurred_on, 'not_required', p_op, p_reason, v_src.created_by);
  FOR p IN SELECT * FROM fin_postings WHERE operation_id = p_op ORDER BY ledger_seq LOOP
    INSERT INTO fin_postings (id, operation_id, account_id, direction, amount, currency_code,
      amount_base, rate_used, category_id, cost_center_id, object_id, is_post_close, note)
    VALUES (fin_private_child_uuid(v_id, p.id::text), v_id, p.account_id,
      CASE p.direction WHEN 'in' THEN 'out'::fin_direction ELSE 'in'::fin_direction END,
      p.amount, p.currency_code, p.amount_base, p.rate_used, p.category_id, p.cost_center_id,
      p.object_id, p.is_post_close, p.note);
  END LOOP;
  UPDATE fin_operations SET is_reversed = true WHERE id = p_op;
END;
$$;
REVOKE ALL ON FUNCTION public.fin_private_upkeep_reverse(uuid, text) FROM public, anon, authenticated;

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
      format('%s за %s: было %s → стало %s', v_label, fin_private_month_ru(v_m), v_cur.amount, v_target));
    PERFORM fin_private_upkeep_reverse(v_cur.transfer_op,
      format('%s за %s: было %s → стало %s', v_label, fin_private_month_ru(v_m), v_cur.amount, v_target));
    UPDATE fin_upkeep_postings SET is_active = false WHERE id = v_cur.id;
  END IF;

  IF v_target > 0 THEN
    v_comment := format('%s за %s — доля ШРСК (Поддержание ШРСК)%s', v_label, fin_private_month_ru(v_m),
                        CASE WHEN v_cur.id IS NOT NULL THEN format(', было %s → стало %s', v_cur.amount, v_target) ELSE '' END);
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
REVOKE ALL ON FUNCTION public.fin_private_upkeep_set(date, text, numeric) FROM public, anon, authenticated;

-- Свести проводки месяца с расчётом. Свет — когда есть счёт; обслуживание — за прошедший месяц (1-го числа следующего).
CREATE OR REPLACE FUNCTION public.fin_upkeep_sync(p_month date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_m date := date_trunc('month', p_month)::date;
  v_end date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_el jsonb;
  v_sv jsonb;
  v_out jsonb := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_superuser(auth.uid()) THEN
    RAISE EXCEPTION 'forbidden' USING DETAIL = 'Поддержание ШРСК видят только суперпользователи';
  END IF;
  IF v_m >= fin_private_upkeep_cfg('electricity_since')::date THEN
    v_el := fin_private_upkeep_electricity(v_m);
    v_out := v_out || fin_private_upkeep_set(v_m, 'electricity',
               CASE WHEN (v_el->>'has_bill')::boolean THEN (v_el->>'shrsk')::numeric ELSE 0 END);
  END IF;
  IF v_end >= fin_private_upkeep_cfg('service_since')::date AND current_date > v_end THEN
    v_sv := fin_private_upkeep_service(v_m);
    v_out := v_out || fin_private_upkeep_set(v_m, 'service', (v_sv->>'spent')::numeric);
  END IF;
  RETURN v_out;
END;
$$;
REVOKE ALL ON FUNCTION public.fin_upkeep_sync(date) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.fin_upkeep_sync(date) TO authenticated;

CREATE OR REPLACE FUNCTION public.fin_upkeep_sync_all()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_m date;
  v_out jsonb := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_superuser(auth.uid()) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  FOR v_m IN SELECT generate_series(fin_private_upkeep_cfg('electricity_since')::date,
                                    date_trunc('month', current_date)::date, interval '1 month')::date LOOP
    v_out := v_out || fin_upkeep_sync(v_m);
  END LOOP;
  RETURN (SELECT coalesce(jsonb_agg(x), '[]'::jsonb) FROM jsonb_array_elements(v_out) x WHERE (x->>'changed')::boolean);
END;
$$;
REVOKE ALL ON FUNCTION public.fin_upkeep_sync_all() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.fin_upkeep_sync_all() TO authenticated;

-- счёт добавлен / поправлен / удалён — сразу пересчитать месяц
CREATE OR REPLACE FUNCTION public.fin_trg_electricity_bill_sync()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
BEGIN
  PERFORM fin_upkeep_sync(CASE WHEN TG_OP = 'DELETE' THEN OLD.month ELSE NEW.month END);
  IF TG_OP = 'UPDATE' AND OLD.month <> NEW.month THEN PERFORM fin_upkeep_sync(OLD.month); END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_fin_electricity_bill_sync ON fin_electricity_bills;
CREATE TRIGGER trg_fin_electricity_bill_sync AFTER INSERT OR UPDATE OR DELETE ON fin_electricity_bills
  FOR EACH ROW EXECUTE FUNCTION fin_trg_electricity_bill_sync();

-- ===== 11. Приём дней обслуживания из отчёта Дины (только edge-функция, service_role) =====
CREATE OR REPLACE FUNCTION public.fin_upkeep_service_store(p_from date, p_to date, p_days jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_m date;
  v_out jsonb := '[]'::jsonb;
BEGIN
  DELETE FROM fin_upkeep_service_days WHERE day BETWEEN p_from AND p_to;
  INSERT INTO fin_upkeep_service_days (day, labor, mat, tasks)
  SELECT (x->>'day')::date, coalesce((x->>'labor')::numeric, 0), coalesce((x->>'mat')::numeric, 0),
         coalesce((x->>'tasks')::int, 0)
  FROM jsonb_array_elements(coalesce(p_days, '[]'::jsonb)) x
  WHERE (x->>'day')::date BETWEEN p_from AND p_to;
  -- прошедшие месяцы периода — свести проводки
  FOR v_m IN SELECT generate_series(date_trunc('month', p_from), date_trunc('month', p_to), interval '1 month')::date LOOP
    v_out := v_out || fin_upkeep_sync(v_m);
  END LOOP;
  RETURN v_out;
END;
$$;
REVOKE ALL ON FUNCTION public.fin_upkeep_service_store(date, date, jsonb) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fin_upkeep_service_store(date, date, jsonb) TO service_role;

-- секрет для ночного вызова edge-функции из pg_cron (как prasad-dept-recalc, 779)
SELECT vault.create_secret(encode(gen_random_bytes(24), 'hex'), 'upkeep_secret')
 WHERE NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'upkeep_secret');
CREATE OR REPLACE FUNCTION public.fin_private_upkeep_secret()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$ SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'upkeep_secret' $$;
REVOKE ALL ON FUNCTION public.fin_private_upkeep_secret() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fin_private_upkeep_secret() TO service_role;

-- ===== 12. Чтение для страниц =====
-- Месяц для страницы «Поддержание ШРСК» и «Итогов»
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
                   FROM fin_upkeep_postings WHERE month = v_m), '[]'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION public.fin_upkeep_month(date) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.fin_upkeep_month(date) TO authenticated;

-- Доля ретрита для отчёта ретрита: по месяцам, где жили его люди
CREATE OR REPLACE FUNCTION public.fin_upkeep_retreat(p_retreat uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_rt retreats%ROWTYPE;
  v_from date;
  v_to date;
  v_m date;
  v_el jsonb;
  v_sv jsonb;
  v_x jsonb;
  v_months jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.is_superuser(auth.uid()) THEN
    RETURN NULL;   -- отчёт ретрита видят не только суперпользователи: им строк Поддержания нет
  END IF;
  SELECT * INTO v_rt FROM retreats WHERE id = p_retreat;
  IF v_rt.id IS NULL THEN RETURN NULL; END IF;
  SELECT min(check_in), max(check_out) - 1 INTO v_from, v_to
    FROM residents WHERE retreat_id = p_retreat AND coalesce(status, '') <> 'cancelled' AND coalesce(has_housing, true);
  v_from := greatest(coalesce(v_from, v_rt.start_date), fin_private_upkeep_cfg('electricity_since')::date);
  v_to := least(coalesce(v_to, v_rt.end_date), current_date);
  IF v_to >= v_from THEN
    FOR v_m IN SELECT generate_series(date_trunc('month', v_from), date_trunc('month', v_to), interval '1 month')::date LOOP
      v_el := fin_private_upkeep_electricity(v_m);
      v_sv := fin_private_upkeep_service(v_m);
      v_x := jsonb_build_object('month', v_m,
        'has_bill', coalesce((v_el->>'has_bill')::boolean, false),
        'electricity', (SELECT e FROM jsonb_array_elements(coalesce(v_el->'retreats', '[]')) e WHERE (e->>'retreat_id')::uuid = p_retreat),
        'service_has_data', coalesce((v_sv->>'has_data')::boolean, false),
        'service', (SELECT e FROM jsonb_array_elements(coalesce(v_sv->'retreats', '[]')) e WHERE (e->>'retreat_id')::uuid = p_retreat),
        'service_rate', v_sv->'rate');
      v_months := v_months || v_x;
    END LOOP;
  END IF;
  RETURN jsonb_build_object('retreat_id', p_retreat,
    'count_electricity', v_rt.count_electricity, 'count_service', v_rt.count_service,
    'months', v_months,
    'direct', (SELECT round(coalesce(sum((m->'electricity'->>'direct')::numeric), 0), 2) FROM jsonb_array_elements(v_months) m),
    'base_paid', (SELECT round(coalesce(sum((m->'electricity'->>'base_paid')::numeric), 0), 2) FROM jsonb_array_elements(v_months) m),
    'service_paid', (SELECT round(coalesce(sum((m->'service'->>'paid')::numeric), 0), 2) FROM jsonb_array_elements(v_months) m),
    'missing_bills', (SELECT coalesce(jsonb_agg(m->'month'), '[]') FROM jsonb_array_elements(v_months) m
                       WHERE NOT (m->>'has_bill')::boolean AND m->'electricity' IS NULL),
    'service_final', (SELECT bool_and(coalesce((m->'service_rate'->>'final')::boolean, false)) FROM jsonb_array_elements(v_months) m
                       WHERE m->'service' IS NOT NULL));
END;
$$;
REVOKE ALL ON FUNCTION public.fin_upkeep_retreat(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.fin_upkeep_retreat(uuid) TO authenticated;

-- ===== 13. Ночью: свежие задачи Дины → дни обслуживания, затем свести все месяцы =====
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname IN ('upkeep-service-fetch', 'upkeep-sync');
SELECT cron.schedule('upkeep-service-fetch', '20 21 * * *', $c$
  SELECT net.http_post(
    url := 'https://mymrijdfqeevoaocbzfy.supabase.co/functions/v1/maintenance-report',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-upkeep-key', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'upkeep_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
$c$);
SELECT cron.schedule('upkeep-sync', '40 21 * * *', $c$ SELECT public.fin_upkeep_sync_all() $c$);
