-- 972: сообщения о зарплате в личку — за какой месяц выдано, как в самой выплате
--
-- Напоминание «подтвердите получение» показывало только сумму, департамент
-- и дату — непонятно, за что деньги. Первое сообщение брало месяц не из выплаты,
-- а из общего баланса человека (fin_payroll_paid_phrase), поэтому выплата за
-- октябрь могла прийти как «зарплата за ноябрь — выдана частично».
--
-- Теперь у всех трёх сообщений (первое, напоминание, после «Получил») один блок:
--   💰 Зарплата за октябрь: 50 000 ₹
--   • Выдано: 17.11.2026
--   • Департамент: Кухня
-- Месяцы — из fin_payroll_payment_periods этой выплаты.
--
-- Месяцы выплаты пишет fin_pay_payroll уже ПОСЛЕ вставки строки, а первое
-- сообщение уходило из триггера сразу при вставке — до месяцев. Поэтому триггер
-- отправки теперь отложенный: срабатывает в конце транзакции, когда месяцы на месте.

CREATE OR REPLACE FUNCTION public.tg_payroll_msg_block(p_payment uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_pay fin_payroll_payments%ROWTYPE;
  v_amount numeric;
  v_cur text;
  v_on date;
  v_hand numeric;
  v_dept text;
  v_m text[];
  v_n int;
  v_label text;
  v_names text[] := ARRAY['январь','февраль','март','апрель','май','июнь',
                          'июль','август','сентябрь','октябрь','ноябрь','декабрь'];
BEGIN
  SELECT * INTO v_pay FROM fin_payroll_payments WHERE id = p_payment;
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT po.amount, po.currency_code, o.occurred_on INTO v_amount, v_cur, v_on
    FROM fin_postings po JOIN fin_operations o ON o.id = po.operation_id
   WHERE po.id = v_pay.posting_id;
  v_hand := v_amount - v_pay.withheld_amount;

  SELECT d.name INTO v_dept FROM fin_payroll_positions p JOIN fin_departments d ON d.id = p.department_id
   WHERE p.id = v_pay.position_id;

  IF fin_payroll_is_salaried(v_pay.position_id) THEN
    SELECT array_agg(v_names[extract(month FROM period)::int]
                     || CASE WHEN extract(year FROM period) <> extract(year FROM v_on)
                             THEN ' ' || extract(year FROM period)::int ELSE '' END
                     ORDER BY period)
      INTO v_m FROM fin_payroll_payment_periods WHERE payment_id = p_payment;
    v_n := COALESCE(array_length(v_m, 1), 0);
    v_label := CASE WHEN v_n = 0 THEN 'Зарплата'
                    WHEN v_n = 1 THEN 'Зарплата за ' || v_m[1]
                    ELSE 'Зарплата за ' || array_to_string(v_m[1:v_n - 1], ', ') || ' и ' || v_m[v_n] END;
  ELSE
    v_label := 'Благодарность за служение';
  END IF;

  RETURN CASE WHEN v_pay.withheld_amount > 0
              THEN format('💰 %s: %s', v_label, fin_fmt_money(v_amount, v_cur))
                   || format(E'\n• Удержано за прасад семьи: %s', fin_fmt_money(v_pay.withheld_amount, v_cur))
                   || format(E'\n• На руки: <b>%s</b>', fin_fmt_money(v_hand, v_cur))
              ELSE format('💰 %s: <b>%s</b>', v_label, fin_fmt_money(v_amount, v_cur)) END
    || format(E'\n• Выдано: %s', to_char(v_on, 'DD.MM.YYYY'))
    || format(E'\n• Департамент: %s', tg_escape(v_dept));
END;
$function$;

REVOKE ALL ON FUNCTION public.tg_payroll_msg_block(uuid) FROM public, anon, authenticated;

-- Первое сообщение
CREATE OR REPLACE FUNCTION public.tg_payroll_send_dm(p_payment uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_pay fin_payroll_payments%ROWTYPE;
  v_pos fin_payroll_positions%ROWTYPE;
  v_tg bigint;
  v_amount numeric;
  v_cur text;
  v_reversed boolean;
  v_id bigint;
BEGIN
  SELECT * INTO v_pay FROM fin_payroll_payments WHERE id = p_payment;
  IF NOT FOUND OR v_pay.confirmed_at IS NOT NULL THEN RETURN false; END IF;
  SELECT * INTO v_pos FROM fin_payroll_positions WHERE id = v_pay.position_id;

  SELECT tg_user_id INTO v_tg FROM tg_user_links WHERE vaishnava_id = v_pos.vaishnava_id
   ORDER BY linked_at DESC LIMIT 1;
  IF v_tg IS NULL THEN RETURN false; END IF;

  SELECT po.amount, po.currency_code, o.is_reversed INTO v_amount, v_cur, v_reversed
    FROM fin_postings po JOIN fin_operations o ON o.id = po.operation_id
   WHERE po.id = v_pay.posting_id;
  IF v_reversed THEN RETURN false; END IF;
  IF v_amount - v_pay.withheld_amount <= 0 THEN RETURN false; END IF;

  INSERT INTO tg_outbox (chat_id, text, reply_to, kind, reply_markup)
  VALUES (v_tg,
    E'Харе Кришна! Примите, пожалуйста, мои поклоны.\n\nСпасибо большое за ваше служение!\n\n'
    || tg_payroll_msg_block(p_payment)
    || CASE WHEN v_pos.housing_amount IS NOT NULL AND v_pos.salary_amount IS NOT NULL
            THEN format(E'\n\n🏠 Ваш пакет в месяц: оклад %s + жильё %s = %s. Жильё ШРСК оплачивает отдельно.',
                        fin_fmt_money(v_pos.salary_amount, v_cur), fin_fmt_money(v_pos.housing_amount, v_cur),
                        fin_fmt_money(v_pos.salary_amount + v_pos.housing_amount, v_cur))
            ELSE '' END
    || E'\n\nЕсли денежки у вас, нажмите, пожалуйста, «✅ Получил».',
    NULL, 'finance',
    jsonb_build_object('inline_keyboard', jsonb_build_array(jsonb_build_array(
      jsonb_build_object('text', '✅ Получил', 'callback_data', 'pc:' || p_payment::text)))))
  RETURNING id INTO v_id;
  PERFORM tg_outbox_try(v_id);

  UPDATE fin_payroll_payments SET dm_sent_at = now(), dm_outbox_id = v_id WHERE id = p_payment;
  RETURN true;
EXCEPTION WHEN OTHERS THEN
  RETURN false;
END;
$function$;

-- Напоминание через двое суток
CREATE OR REPLACE FUNCTION public.tg_payroll_remind()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r record;
  v_id bigint;
  v_n int := 0;
BEGIN
  FOR r IN
    SELECT fp.id, l.tg_user_id
      FROM fin_payroll_payments fp
      JOIN fin_payroll_positions p ON p.id = fp.position_id
      JOIN fin_postings po ON po.id = fp.posting_id
      JOIN fin_operations o ON o.id = po.operation_id
      JOIN LATERAL (SELECT tg_user_id FROM tg_user_links WHERE vaishnava_id = p.vaishnava_id
                     ORDER BY linked_at DESC LIMIT 1) l ON true
     WHERE fp.confirm_requested_at IS NOT NULL
       AND fp.confirmed_at IS NULL
       AND fp.dm_sent_at IS NOT NULL
       AND NOT o.is_reversed
       AND fin_payroll_tg_enabled(p.vaishnava_id)
       AND COALESCE(fp.reminded_at, fp.dm_sent_at) <= now() - interval '47 hours'
  LOOP
    BEGIN
      INSERT INTO tg_outbox (chat_id, text, reply_to, kind, reply_markup)
      VALUES (r.tg_user_id,
        E'Харе Кришна! Примите, пожалуйста, мои поклоны.\n\nНапоминаем о выплате, которую вы ещё не подтвердили:\n\n'
        || tg_payroll_msg_block(r.id)
        || E'\n\nЕсли денежки у вас, нажмите, пожалуйста, «✅ Получил».',
        NULL, 'finance',
        jsonb_build_object('inline_keyboard', jsonb_build_array(jsonb_build_array(
          jsonb_build_object('text', '✅ Получил', 'callback_data', 'pc:' || r.id::text)))))
      RETURNING id INTO v_id;
      PERFORM tg_outbox_try(v_id);
      UPDATE fin_payroll_payments SET reminded_at = now() WHERE id = r.id;
      v_n := v_n + 1;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END LOOP;
  RETURN v_n;
END;
$function$;

-- После «Получил» сообщение заменяется этим текстом
CREATE OR REPLACE FUNCTION public.tg_payroll_confirm(p_payment uuid, p_tg_user bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_pay fin_payroll_payments%ROWTYPE;
  v_vaishnava uuid;
  v_reversed boolean;
BEGIN
  SELECT fpp.* INTO v_pay FROM fin_payroll_payments fpp WHERE fpp.id = p_payment FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;

  SELECT pp.vaishnava_id INTO v_vaishnava FROM fin_payroll_positions pp WHERE pp.id = v_pay.position_id;
  IF NOT EXISTS (SELECT 1 FROM tg_user_links WHERE tg_user_id = p_tg_user AND vaishnava_id = v_vaishnava) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_recipient');
  END IF;

  SELECT o.is_reversed INTO v_reversed
    FROM fin_postings po JOIN fin_operations o ON o.id = po.operation_id
   WHERE po.id = v_pay.posting_id;
  IF v_reversed THEN RETURN jsonb_build_object('ok', false, 'error', 'reversed'); END IF;

  IF v_pay.confirmed_at IS NULL THEN
    UPDATE fin_payroll_payments SET confirmed_at = now() WHERE id = p_payment
    RETURNING * INTO v_pay;
  END IF;

  RETURN jsonb_build_object('ok', true, 'text',
    tg_payroll_msg_block(p_payment)
    || format(E'\n\n✅ Получение подтверждено %s. Спасибо!',
              to_char(v_pay.confirmed_at AT TIME ZONE 'Asia/Kolkata', 'DD.MM.YYYY HH24:MI')));
END;
$function$;

-- Отправка первого сообщения — в конце транзакции, когда месяцы выплаты уже записаны
DROP TRIGGER fin_payroll_payment_after_insert ON public.fin_payroll_payments;
CREATE CONSTRAINT TRIGGER fin_payroll_payment_after_insert
  AFTER INSERT ON public.fin_payroll_payments
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION fin_payroll_payment_after_insert();
