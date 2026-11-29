-- 841: деньги отменивших — решение из CRM и счёт поступления (ВГ, 29.11)
--
-- Случай Ксении Голубовой: 24 000 ₽ вернули 02.06 (CRM → «Возврат», выплачен),
-- а 03.10 сигнал «нет в учёте» предложил положить их на баланс гостя — и положил:
-- сигнал и fin_deposit_from_payments не видели решения менеджера в CRM.
--
-- 1) Решение менеджера в CRM (возврат выплачен / пожертвование) само ставит
--    отметку в финансах — вопрос в сигналах больше не возникает.
-- 2) «На баланс человека» отказывает, если в CRM по платежу уже есть решение.
-- 3) Баланс гостя без ретрита знает счёт, куда пришли деньги: «Вернуть»
--    списывает с него, без выбора из всех счетов.

-- 1) CRM → отметка в финансах ------------------------------------------------
create or replace function fin_private_crm_op_disposition()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if new.payment_id is null or not coalesce(new.is_confirmed, false) then return new; end if;
  if new.operation_type not in ('refund', 'donation') then return new; end if;
  if new.operation_type = 'refund' and new.refund_status is distinct from 'paid' then return new; end if;

  -- Только старые платежи, которые иначе зажгли бы сигнал «нет в учёте»:
  -- не проведены в ДДС и не зачтены гостю начальным остатком
  insert into fin_payment_dispositions (payment_id, disposition, occurred_on, note, created_by)
  select cp.id, new.operation_type,
         coalesce(case when new.operation_type = 'refund' then new.refund_paid_at::date end,
                  new.confirmed_at::date, current_date),
         format('%s %s %s, %s (из CRM, подтверждено менеджером)',
                case when new.operation_type = 'refund' then 'Возврат' else 'Пожертвование' end,
                new.amount, new.currency,
                fin_fmt_date_ru(coalesce(case when new.operation_type = 'refund' then new.refund_paid_at::date end,
                                         new.confirmed_at::date, current_date))),
         coalesce(new.refund_paid_by, new.confirmed_by, new.created_by)
    from crm_payments cp
    join crm_deals cd on cd.id = cp.deal_id
   where cp.id = new.payment_id
     and cp.is_confirmed
     and not exists (select 1 from fin_operations o where o.id = cp.id)
     and not exists (select 1 from fin_participant_opening_balances ob
                      where ob.participant_id = cd.vaishnava_id and ob.retreat_id = cd.retreat_id)
  on conflict (payment_id) do nothing;
  return new;
end;
$$;

drop trigger if exists trg_crm_op_disposition on crm_prepayment_operations;
create trigger trg_crm_op_disposition
  after insert or update of is_confirmed, refund_status, operation_type on crm_prepayment_operations
  for each row execute function fin_private_crm_op_disposition();

-- 2) «На баланс человека» не идёт против решения CRM ---------------------------
create or replace function public.fin_deposit_from_payments(payload jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_actor uuid; v_request_id uuid; v_participant uuid; v_retreat uuid;
  v_container uuid := fin_private_deposit_retreat();
  v_ids uuid[]; v_строк int := 0; v_detail text; d record; v_crm text;
begin
  v_actor := fin_actor();
  if not fin_is_admin(v_actor) then
    raise exception 'forbidden' using detail = 'Доступно только администратору финансов';
  end if;
  perform fin_private_assert_keys(payload, array['request_id', 'participant_id', 'retreat_id']);
  v_request_id  := fin_private_get_uuid(payload, 'request_id', true);
  v_participant := fin_private_get_uuid(payload, 'participant_id', true);
  v_retreat     := fin_private_get_uuid(payload, 'retreat_id', true);

  select array_agg(cp.id) into v_ids
    from crm_payments cp join crm_deals cd on cd.id = cp.deal_id
   where cd.vaishnava_id = v_participant and cd.retreat_id = v_retreat
     and cp.is_confirmed
     and not exists (select 1 from fin_operations o where o.id = cp.id)
     and not exists (select 1 from fin_payment_dispositions pd where pd.payment_id = cp.id);
  if v_ids is null then
    raise exception 'nothing_to_resolve'
      using detail = 'По этому человеку не осталось неразобранных платежей — сигнал уже погашен';
  end if;

  -- мигр. 841: менеджер уже решил в CRM — на баланс не кладём
  select string_agg(format('%s %s %s', case o.operation_type
                             when 'refund' then 'возврат' when 'donation' then 'пожертвование'
                             when 'transfer' then 'перенос на другой ретрит' else o.operation_type end,
                           o.amount, o.currency), ', ')
    into v_crm
    from crm_prepayment_operations o
   where o.payment_id = any (v_ids) and o.is_confirmed;
  if v_crm is not null then
    raise exception 'crm_decided'
      using detail = format('В CRM по этим деньгам уже решено: %s. На баланс гостя не кладутся — уточните у менеджера', v_crm);
  end if;

  if (select count(distinct cp.currency) from crm_payments cp where cp.id = any (v_ids))
     + (select count(*) from fin_private_deposit_balance(v_participant) b
         where b.advance <> 0 and b.currency not in (select cp.currency from crm_payments cp where cp.id = any (v_ids))) > 1 then
    raise exception 'mixed_currencies'
      using detail = 'Платежи в разных валютах — баланс гостя ведётся в одной; разберите вручную';
  end if;

  for d in
    select cp.currency, sum(cp.amount) as сумма, count(*) as n,
           string_agg(cp.amount || ' ' || cp.currency || ' от ' || fin_fmt_date_ru(coalesce(cp.received_at, cp.confirmed_at)::date), ', ') as что,
           min(cd.id::text) as deal_id
      from crm_payments cp join crm_deals cd on cd.id = cp.deal_id
     where cp.id = any (v_ids)
     group by cp.currency
  loop
    insert into fin_participant_opening_balances (
      id, participant_id, retreat_id, amount, currency_code, kind, balance_kind,
      source_document, source_row_id, request_hash, comment, created_by
    ) values (
      fin_private_child_uuid(v_request_id, d.currency), v_participant, v_container,
      d.сумма, d.currency, 'credit', 'general',
      'Баланс гостя: оплата отменённого участия', d.deal_id,
      fin_private_hash(jsonb_build_object('command', 'deposit_from_payments',
        'participant_id', lower(v_participant::text), 'retreat_id', lower(v_retreat::text),
        'currency', d.currency, 'amount', fin_private_norm_money(d.сумма))),
      format('С ретрита «%s»: %s', (select coalesce(name_ru, name_en) from retreats where id = v_retreat), d.что),
      v_actor
    ) on conflict (id) do nothing;
    v_строк := v_строк + 1;
  end loop;

  insert into fin_payment_dispositions (payment_id, disposition, occurred_on, note, created_by)
  select u, 'deposit', current_date, 'Участие отменено, деньги оставлены на балансе гостя', v_actor
    from unnest(v_ids) u
  on conflict (payment_id) do nothing;

  perform crm_apply_deal_totals(cd.id) from crm_deals cd
    where cd.vaishnava_id = v_participant and cd.retreat_id = v_retreat;

  return jsonb_build_object('ok', true, 'result', jsonb_build_object('rows', v_строк, 'payments', array_length(v_ids, 1)),
                            'warnings', '[]'::jsonb);
exception when others then
  get stacked diagnostics v_detail = pg_exception_detail;
  if sqlerrm ~ '^[a-z_]{3,60}$' then
    return jsonb_build_object('ok', false, 'error', jsonb_build_object('code', sqlerrm, 'message', coalesce(nullif(v_detail, ''), sqlerrm)));
  end if;
  return jsonb_build_object('ok', false, 'error', jsonb_build_object('code', 'internal_error', 'message', sqlerrm));
end;
$function$;

-- 3) Счёт, куда пришли деньги гостя без ретрита --------------------------------
-- Счёт у самого платежа; нет — тот, куда в новой системе приходят платежи
-- той же платёжной системы в той же валюте (Т-Банк ₽ → «ИП ШРСК (₽)»).
-- Не определился — null, тогда на странице остаётся выбор счёта.
create or replace function fin_private_deposit_source_account(p_participant uuid, p_currency text)
returns uuid
language sql
stable
security definer
set search_path to 'public'
as $$
  select coalesce(cp.fin_account_id,
           (select po.account_id
              from crm_payments cp2
              join fin_postings po on po.operation_id = cp2.id and po.direction = 'in'
              join fin_accounts a on a.id = po.account_id and a.is_active and a.currency_code = cp.currency
             where cp2.payment_system_id = cp.payment_system_id and cp2.currency = cp.currency
             group by po.account_id
             order by count(*) desc
             limit 1))
    from fin_payment_dispositions pd
    join crm_payments cp on cp.id = pd.payment_id
    join crm_deals cd on cd.id = cp.deal_id
   where pd.disposition = 'deposit'
     and cd.vaishnava_id = p_participant
     and cp.currency = p_currency
   order by cp.amount desc
   limit 1;
$$;
revoke all on function fin_private_deposit_source_account(uuid, text) from public, anon, authenticated;

create or replace function public.fin_get_deposits(p_participant uuid default null::uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare v_rows jsonb;
begin
  if not fin_can_read_all() then
    return jsonb_build_object('ok', true, 'result', '[]'::jsonb);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'participant_id', x.participant_id,
           'name', fin_private_person_name(x.participant_id),
           'currency', b.currency,
           'amount', b.advance,
           'since', x.since,
           'comment', x.comment,
           'source_account_id', s.acc,
           'source_account_name', (select a.name from fin_accounts a where a.id = s.acc),
           'retreats', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'name', coalesce(r.name_ru, r.name_en)) order by r.start_date), '[]'::jsonb)
                          from retreats r
                         where not r.is_system and r.end_date >= current_date
                           and (exists (select 1 from retreat_registrations rr where rr.retreat_id = r.id
                                          and rr.vaishnava_id = x.participant_id and rr.status <> 'cancelled')
                             or exists (select 1 from crm_deals d where d.retreat_id = r.id
                                          and d.vaishnava_id = x.participant_id and d.status::text <> 'cancelled')))
         ) order by x.since), '[]'::jsonb)
    into v_rows
    from (select ob.participant_id, min(ob.created_at)::date as since,
                 (array_agg(ob.comment order by ob.created_at) filter (where ob.kind = 'credit'))[1] as comment
            from fin_participant_opening_balances ob
           where ob.retreat_id = fin_private_deposit_retreat()
             and (p_participant is null or ob.participant_id = p_participant)
           group by ob.participant_id) x
    cross join lateral fin_private_deposit_balance(x.participant_id) b
    cross join lateral (select fin_private_deposit_source_account(x.participant_id, b.currency) as acc) s
   where b.advance > 0.005;
  return jsonb_build_object('ok', true, 'result', v_rows);
end;
$function$;
