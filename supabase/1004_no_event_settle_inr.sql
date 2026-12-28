-- 1004: «Гости без события» — долг всегда в ₹ (ВГ, 28.12.2026).
-- Раньше валюту расчёта назначал первый платёж: предоплата 50 € переводила весь долг
-- в евро. Теперь, пока валюту не выбрали вручную, она ₹; деньги в другой валюте
-- засчитываются по курсу дня, когда их внесли. Уже выбранные валюты не меняются.
create or replace function public.fin_private_settlement_currency(p_participant uuid, p_retreat uuid, out o_currency text, out o_source text)
 returns record
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare
v_obj uuid;
begin
select currency_code into o_currency from fin_participant_settlements
where participant_id = p_participant and retreat_id = p_retreat;
if o_currency is not null then o_source := 'chosen'; return; end if;
if p_retreat = fin_private_no_event_retreat() then
o_currency := 'INR'; o_source := 'no_event'; return;
end if;
select id into v_obj from fin_accounting_objects where retreat_id = p_retreat;
select c into o_currency from (
select b.currency_code c, 0 ord, b.created_at::date d, 0::bigint seq
from fin_participant_opening_balances b
where b.participant_id = p_participant and b.retreat_id = p_retreat and b.kind = 'credit'
union all
select p.currency_code, 1, o.occurred_on, p.ledger_seq
from fin_postings p join fin_operations o on o.id = p.operation_id
where p.participant_id = p_participant and p.object_id = v_obj and p.direction = 'in'
and p.participant_balance_kind is not null and p.participant_balance_kind <> 'none'
and not o.is_reversed and o.type <> 'reversal'
) x order by ord, d, seq limit 1;
o_source := case when o_currency is null then 'default' else 'first_payment' end;
o_currency := coalesce(o_currency, 'INR');
end;
$function$;
