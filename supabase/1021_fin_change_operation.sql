-- «Изменить операцию». Статья, ретрит, комментарий — на месте. Сумма, счёт, дата —
-- отмена старой и новая запись одним действием; заявка из чата переходит к новой записи.
create or replace function public.fin_change_operation(payload jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  v_actor uuid; v_req uuid; v_op fin_operations%rowtype; v_pair fin_operations%rowtype;
  p fin_postings%rowtype; t_out fin_postings%rowtype; t_in fin_postings%rowtype;
  v_acc fin_accounts%rowtype; v_src fin_accounts%rowtype;
  v_account uuid; v_target uuid; v_amount numeric; v_target_amount numeric; v_on date;
  v_cat uuid; v_obj uuid; v_comment text; v_reason text;
  v_money boolean; v_res jsonb; v_warn jsonb := '[]'::jsonb; v_row jsonb; v_n int;
  v_new uuid; v_new_tr uuid; v_ids uuid[]; v_detail text;
begin
  v_actor := fin_actor();
  if not fin_is_admin(v_actor) then
    raise exception 'forbidden' using detail = 'Только администратор финансов';
  end if;
  perform fin_private_assert_keys(payload, array['request_id', 'operation_id', 'occurred_on', 'account_id',
    'target_account_id', 'amount', 'target_amount', 'category_id', 'object_id', 'comment', 'reason']);
  v_req    := fin_private_get_uuid(payload, 'request_id', true);
  v_reason := nullif(btrim(coalesce(payload->>'reason', '')), '');

  -- повтор после обрыва связи: новая запись уже есть
  select id into v_new from fin_operations where id = v_req;
  if found then
    return jsonb_build_object('ok', true, 'result', jsonb_build_object('operation_id', v_new, 'replaced', true), 'warnings', '[]'::jsonb);
  end if;

  select * into v_op from fin_operations where id = fin_private_get_uuid(payload, 'operation_id', true) for update;
  if not found then raise exception 'invalid_payload' using detail = 'Операция не найдена'; end if;
  if v_op.is_reversed or v_op.type = 'reversal' then
    raise exception 'invalid_payload' using detail = 'Операция уже отменена';
  end if;
  if v_op.type not in ('expense', 'income', 'donation', 'transfer') then
    raise exception 'use_other_page' using detail = 'Оплату участника меняют в его карточке: «Финансы → Участники»';
  end if;

  v_on      := fin_private_get_date(payload, 'occurred_on', true);
  v_account := fin_private_get_uuid(payload, 'account_id', true);
  v_amount  := fin_private_get_money(payload, 'amount', true);
  v_cat     := fin_private_get_uuid(payload, 'category_id', false);
  v_obj     := fin_private_get_uuid(payload, 'object_id', false);
  v_comment := nullif(btrim(coalesce(payload->>'comment', '')), '');
  select count(*) into v_n from fin_postings where operation_id = v_op.id;

  if v_op.type = 'transfer' then
    select * into t_out from fin_postings where operation_id = v_op.id and direction = 'out';
    select * into t_in  from fin_postings where operation_id = v_op.id and direction = 'in';
    v_target := fin_private_get_uuid(payload, 'target_account_id', true);
    v_target_amount := fin_private_get_money(payload, 'target_amount', false);
    v_money := v_on <> v_op.occurred_on or v_account <> t_out.account_id or v_target <> t_in.account_id
            or v_amount <> t_out.amount or coalesce(v_target_amount, t_in.amount) <> t_in.amount;
  else
    if v_n <> 1 then
      raise exception 'use_other_page' using detail = 'В операции несколько строк: статью меняют карандашом у строки, а сумму — через «Отменить операцию» и новую запись';
    end if;
    select * into p from fin_postings where operation_id = v_op.id;
    v_money := v_on <> v_op.occurred_on or v_account <> p.account_id or v_amount <> p.amount;
  end if;

  v_ids := array[v_op.id];
  -- Пара «выдано и сразу потрачено»: перевод той же заявки либо того же мгновения на счёт траты
  if v_op.type = 'expense' then
    select o.* into v_pair from fin_operations o
     where o.type = 'transfer' and not o.is_reversed and o.occurred_on = v_op.occurred_on
       and (o.created_at = v_op.created_at or exists (
             select 1 from tg_draft_operations a join tg_draft_operations b on b.draft_id = a.draft_id
              where a.operation_id = v_op.id and b.operation_id = o.id))
       and exists (select 1 from fin_postings x where x.operation_id = o.id and x.direction = 'in'
                     and x.account_id = p.account_id and x.amount = p.amount)
     order by o.created_at limit 1;
    if v_pair.id is not null then
      v_ids := v_ids || v_pair.id;
      select * into t_out from fin_postings where operation_id = v_pair.id and direction = 'out';
      select * into t_in  from fin_postings where operation_id = v_pair.id and direction = 'in';
    end if;
  end if;

  if not v_money then
    -- Деньги те же: правим на месте
    if v_op.type <> 'transfer' and (v_cat is distinct from p.category_id or v_obj is distinct from p.object_id) then
      v_res := fin_update_posting_analytics(jsonb_build_object(
        'posting_id', p.id,
        'expected_analytics_hash', fin_private_analytics_hash(p.category_id, p.cost_center_id, p.object_id,
                                     p.participant_id, p.participant_balance_kind, p.contractor_id),
        'target', jsonb_build_object('category_id', v_cat, 'cost_center_id', p.cost_center_id, 'object_id', v_obj,
                    'participant_id', p.participant_id, 'participant_balance_kind', p.participant_balance_kind,
                    'contractor_id', p.contractor_id),
        'reason', v_reason, 'audit_request_id', v_req));
      if not coalesce((v_res->>'ok')::boolean, false) then
        raise exception 'change_failed' using detail = v_res#>>'{error,message}';
      end if;
    end if;
    if v_comment is distinct from v_op.comment then
      perform set_config('app.change_reason', coalesce(v_reason, 'Изменён комментарий'), true);
      update fin_operations set comment = v_comment where id = any (v_ids) and comment is not distinct from v_op.comment;
    end if;
    return jsonb_build_object('ok', true, 'result', jsonb_build_object('operation_id', v_op.id, 'replaced', false), 'warnings', '[]'::jsonb);
  end if;

  if v_reason is null then
    raise exception 'invalid_payload' using detail = 'Напишите, почему меняете сумму, счёт или дату';
  end if;
  if v_n > 2 or p.cafe_point is not null then
    raise exception 'use_other_page' using detail = 'Кассу кафе меняют через «Отменить операцию» и новый приход';
  end if;
  -- Записи, которые ведут другие страницы: правка в обход собьёт их расчёт
  if exists (select 1 from fin_postings x where x.operation_id = any (v_ids) and (
         exists (select 1 from fin_payroll_payments z where z.posting_id = x.id)
      or exists (select 1 from fin_payroll_housing_payments z where z.posting_id = x.id)
      or exists (select 1 from fin_hired_payments z where z.posting_id = x.id)
      or exists (select 1 from fin_settlement_credits z where z.posting_id = x.id)
      or exists (select 1 from fin_gate_rows z where z.posting_id = x.id)
      or exists (select 1 from fin_gate_row_shares z where z.posting_id = x.id)
      or exists (select 1 from fin_postings z where z.refund_of_posting_id = x.id)))
     or exists (select 1 from fin_payroll_payments z where z.withhold_operation_id = any (v_ids))
     or exists (select 1 from fin_reconciliations z where z.adjustment_operation_id = any (v_ids))
     or exists (select 1 from fin_safekeeping_moves z where z.operation_id = any (v_ids))
     or exists (select 1 from tg_handoffs z where z.operation_id = any (v_ids))
     or exists (select 1 from fin_sales_fee_fixations z where z.operation_id = any (v_ids))
     or exists (select 1 from fin_settlement_writeoffs z where z.operation_id = any (v_ids))
     or exists (select 1 from fin_sponsor_offsets z where z.offset_operation_id = any (v_ids) or z.source_operation_id = any (v_ids))
     or exists (select 1 from fin_upkeep_postings z where z.expense_op = any (v_ids) or z.transfer_op = any (v_ids))
     or exists (select 1 from shop_handover_lines z where z.operation_id = any (v_ids))
     or exists (select 1 from shop_handovers z where z.operation_id = any (v_ids))
     or exists (select 1 from shop_settlements z where z.operation_id = any (v_ids))
     or exists (select 1 from shop_shifts z where z.handover_op_id = any (v_ids) or z.revenue_op_id = any (v_ids)) then
    raise exception 'use_other_page' using detail = 'Эту запись ведёт другая страница (зарплата, магазин, Поддержание, взаимозачёт или сверка). Сумму, счёт и дату меняйте там; статью и комментарий можно здесь';
  end if;
  -- Выдача, за которой уже идёт трата этих же денег: меняют трату, выдача поправится сама
  if v_op.type = 'transfer' and exists (
       select 1 from fin_operations e join fin_postings x on x.operation_id = e.id
        where e.type = 'expense' and not e.is_reversed and x.account_id = t_in.account_id and x.amount = t_in.amount
          and (e.created_at = v_op.created_at or exists (
                select 1 from tg_draft_operations a join tg_draft_operations b on b.draft_id = a.draft_id
                 where a.operation_id = v_op.id and b.operation_id = e.id))) then
    raise exception 'use_other_page' using detail = 'Эти деньги сразу потрачены: измените саму трату, выдача поправится вместе с ней';
  end if;

  select * into v_acc from fin_accounts where id = v_account;
  if not found then raise exception 'account_not_found' using detail = 'Счёт не найден'; end if;

  v_res := fin_create_reversal(jsonb_build_object('request_id', fin_private_child_uuid(v_req, 'reversal'),
    'original_operation_id', v_op.id, 'occurred_on_policy', 'same_as_original', 'occurred_on', null, 'reason', v_reason));
  if not coalesce((v_res->>'ok')::boolean, false) then
    raise exception 'change_failed' using detail = v_res#>>'{error,message}';
  end if;
  if v_pair.id is not null and not (select is_reversed from fin_operations where id = v_pair.id) then
    v_res := fin_create_reversal(jsonb_build_object('request_id', fin_private_child_uuid(v_req, 'reversal-pair'),
      'original_operation_id', v_pair.id, 'occurred_on_policy', 'same_as_original', 'occurred_on', null, 'reason', v_reason));
    if not coalesce((v_res->>'ok')::boolean, false) then
      raise exception 'change_failed' using detail = v_res#>>'{error,message}';
    end if;
  end if;

  if v_op.type = 'transfer' then
    v_res := fin_create_transfer(jsonb_strip_nulls(jsonb_build_object('request_id', v_req, 'occurred_on', v_on,
      'source_account_id', v_account, 'target_account_id', v_target, 'source_amount', v_amount::text,
      'target_amount', v_target_amount::text, 'comment', v_comment,
      'source_holder_person_id', case when v_account = t_out.account_id then t_out.holder_person_id end,
      'target_holder_person_id', case when v_target = t_in.account_id then t_in.holder_person_id end)));
  else
    -- трата с чужой выдачей: выдача на новый счёт той же суммой (сам источник — без выдачи)
    if v_pair.id is not null and v_account <> t_out.account_id then
      select * into v_src from fin_accounts where id = t_out.account_id;
      if v_src.currency_code <> v_acc.currency_code then
        raise exception 'use_other_page' using detail = format('Деньги выдал счёт «%s» в другой валюте. Отмените операцию и внесите выдачу и трату заново', v_src.name);
      end if;
      v_new_tr := fin_private_child_uuid(v_req, 'transfer');
      v_res := fin_create_transfer(jsonb_strip_nulls(jsonb_build_object('request_id', v_new_tr, 'occurred_on', v_on,
        'source_account_id', t_out.account_id, 'target_account_id', v_account, 'source_amount', v_amount::text,
        'comment', v_comment, 'source_holder_person_id', t_out.holder_person_id,
        'target_holder_person_id', case when v_account = t_in.account_id then t_in.holder_person_id end)));
      if not coalesce((v_res->>'ok')::boolean, false) then
        raise exception 'change_failed' using detail = v_res#>>'{error,message}';
      end if;
    end if;
    v_row := jsonb_strip_nulls(jsonb_build_object('id', fin_private_child_uuid(v_req, 'row'), 'account_id', v_account,
      'amount', v_amount::text, 'category_id', v_cat, 'object_id', v_obj, 'cost_center_id', p.cost_center_id,
      'contractor_id', p.contractor_id, 'participant_id', p.participant_id, 'note', p.note,
      'payment_channel', case when v_account = p.account_id then p.payment_channel end));
    if v_op.type = 'expense' and v_account = p.account_id and p.holder_person_id is not null then
      v_row := v_row || jsonb_build_object('holder_person_id', p.holder_person_id);
    end if;
    v_row := jsonb_strip_nulls(jsonb_build_object('request_id', v_req, 'occurred_on', v_on, 'comment', v_comment,
      'reason', v_reason, 'payer_contact_id', case when v_op.type = 'donation' then v_op.payer_contact_id end))
      || jsonb_build_object('rows', jsonb_build_array(v_row));
    v_res := case v_op.type when 'expense' then fin_create_expense(v_row)
                            when 'income' then fin_create_income(v_row) else fin_create_donation(v_row) end;
  end if;
  if not coalesce((v_res->>'ok')::boolean, false) then
    raise exception 'change_failed' using detail = v_res#>>'{error,message}';
  end if;
  v_warn := coalesce(v_res->'warnings', '[]'::jsonb);

  insert into fin_operation_links (old_operation_id, new_operation_id, created_by)
  select x, case when x = v_pair.id then coalesce(v_new_tr, v_req) else v_req end, v_actor from unnest(v_ids) x
  on conflict (old_operation_id) do update set new_operation_id = excluded.new_operation_id, created_by = excluded.created_by, created_at = now();
  -- след чата и чеки переходят к новой записи (бот сам вернёт 👍)
  insert into tg_draft_operations (draft_id, operation_id, role, seq)
  select d.draft_id, case when d.operation_id = v_pair.id then v_new_tr else v_req end, d.role, d.seq
    from tg_draft_operations d
   where d.operation_id = any (v_ids) and (d.operation_id <> coalesce(v_pair.id, v_req) or v_new_tr is not null)
  on conflict do nothing;
  perform tg_set_reaction(chat_id, message_id, '👍') from tg_incoming where operation_id = v_op.id and message_id is not null;
  update tg_incoming set operation_id = v_req where operation_id = v_op.id;
  perform tg_set_reaction(chat_id, source_message_id, '👍') from tg_ip_drafts where operation_id = v_op.id and status = 'posted';
  update tg_ip_drafts set operation_id = v_req where operation_id = v_op.id;
  update fin_attachments set parent_id = v_req where parent_type = 'operation' and parent_id = v_op.id;

  return jsonb_build_object('ok', true, 'result', jsonb_build_object('operation_id', v_req, 'replaced', true), 'warnings', v_warn);
exception when others then
  get stacked diagnostics v_detail = pg_exception_detail;
  return jsonb_build_object('ok', false, 'error', jsonb_build_object(
    'code', case when sqlerrm ~ '^[a-z_]{3,60}$' then sqlerrm else 'internal_error' end,
    'message', coalesce(nullif(v_detail, ''), sqlerrm)));
end $$;

revoke all on function public.fin_change_operation(jsonb) from public, anon;
grant execute on function public.fin_change_operation(jsonb) to authenticated, service_role;
