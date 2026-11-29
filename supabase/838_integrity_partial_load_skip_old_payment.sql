-- 838: проверка advance_partial_load не учитывает «Старые платежи».
-- «Старый платёж» (fin_private_credit_old_payment) зачитывается гостю 1:1 отдельной
-- строкой начального остатка: на новых ретритах — в валюте платежа, на старых — в ₹,
-- дата платежа может быть и после запуска. Проверка же сравнивала платежи «до запуска»
-- в ₹ по курсу CRM с остатками по курсу ретрита — и ложно срабатывала:
--   Павани дд: €100 по 108 в CRM против €100 по 106 ретрита → «не хватает 200 ₹»;
--   Вринда-кишори дд: €1 от 18.10 (после запуска) не попал в платежи → «лишних 106 ₹».
-- Теперь с обеих сторон исключены платежи, у которых есть строка «Старый платёж»,
-- и сами эти строки. Меняем точечно (replace), как в 700.

do $mig$
declare
  v_def text;
  v_new text;
begin
  -- 1. Счётчик в fin_run_integrity_checks (SQL внутри строкового литерала — кавычки удвоены)
  v_def := pg_get_functiondef('public.fin_run_integrity_checks()'::regprocedure);
  v_new := replace(v_def,
    'AND NOT EXISTS (SELECT 1 FROM fin_operations o WHERE o.id=p.id AND NOT o.is_reversed) GROUP BY d.id) s JOIN (SELECT source_row_id, round(SUM(fin_private_to_inr(amount, currency_code, retreat_id, created_at::date)),2) AS ob FROM fin_participant_opening_balances WHERE cutover_batch_id IS NOT NULL GROUP BY source_row_id)',
    $r$AND NOT EXISTS (SELECT 1 FROM fin_operations o WHERE o.id=p.id AND NOT o.is_reversed) AND NOT EXISTS (SELECT 1 FROM fin_participant_opening_balances x WHERE x.id = fin_private_child_uuid(p.id, ''old-payment-credit'')) GROUP BY d.id) s JOIN (SELECT source_row_id, round(SUM(fin_private_to_inr(amount, currency_code, retreat_id, created_at::date)),2) AS ob FROM fin_participant_opening_balances WHERE cutover_batch_id IS NOT NULL AND source_document IS DISTINCT FROM ''Старый платёж: подтверждён в CRM'' GROUP BY source_row_id)$r$);
  if v_new = v_def then
    raise exception '838: fin_run_integrity_checks — замена не нашлась';
  end if;
  execute v_new;

  -- 2. Список в fin_get_integrity_details
  v_def := pg_get_functiondef('public.fin_get_integrity_details(text)'::regprocedure);
  v_new := replace(v_def,
    'and not exists (select 1 from fin_operations op where op.id = p.id and not op.is_reversed)
             group by d.id) s',
    'and not exists (select 1 from fin_operations op where op.id = p.id and not op.is_reversed)
               and not exists (select 1 from fin_participant_opening_balances x
                                where x.id = fin_private_child_uuid(p.id, ''old-payment-credit''))
             group by d.id) s');
  v_new := replace(v_new,
    'from fin_participant_opening_balances
             where cutover_batch_id is not null
             group by source_row_id) o on o.source_row_id = s.id::text',
    'from fin_participant_opening_balances
             where cutover_batch_id is not null
               and source_document is distinct from ''Старый платёж: подтверждён в CRM''
             group by source_row_id) o on o.source_row_id = s.id::text');
  if v_new not like '%old-payment-credit%' or v_new not like '%source_document is distinct from%' then
    raise exception '838: fin_get_integrity_details — замена не нашлась';
  end if;
  execute v_new;
end
$mig$;

-- Обновить открытую плашку сразу, не дожидаясь ночного прогона
select fin_integrity_sweep();
