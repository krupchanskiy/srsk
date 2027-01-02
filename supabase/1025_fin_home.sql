-- Главная финансов: остаток на конец месяца, предоплаты за будущие события, названия департаментов
-- и общие входы в портал (вопрос к CRM, не к деньгам). Только чтение.
create or replace function public.fin_home()
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not fin_can_read_all() then raise exception 'forbidden' using detail = 'Недостаточно прав'; end if;
  return (
    with leg as materialized (
      select o.occurred_on d, p.currency_code c, case p.direction when 'in' then p.amount else -p.amount end a
        from fin_postings p
        join fin_operations o on o.id = p.operation_id
       where p.account_id in (select a.id from fin_accounts a where fin_can_see_account(a.id))
    ), m as (
      select g::date s from generate_series(
        greatest(date_trunc('month', current_date) - interval '5 months', date_trunc('month', (select min(d) from leg))),
        date_trunc('month', current_date) - interval '1 month', interval '1 month') g
    ), future as (
      select r.id, ob.id obj from retreats r left join fin_accounting_objects ob on ob.retreat_id = r.id
       where r.start_date > current_date
    ), pre as (
      select p.currency_code c, case p.direction when 'in' then p.amount else -p.amount end a
        from fin_postings p where p.participant_id is not null and p.object_id in (select obj from future)
      union all
      select currency_code, case kind::text when 'debt' then -amount else amount end
        from fin_participant_opening_balances where retreat_id in (select id from future)
    )
    select jsonb_build_object(
      'months', (select coalesce(jsonb_agg(jsonb_build_object('m', m.s, 's', (select jsonb_object_agg(x.c, x.a)
                   from (select c, sum(a) a from leg where d < m.s + interval '1 month' group by c) x)) order by m.s), '[]') from m),
      'prepaid', (select coalesce(jsonb_object_agg(x.c, x.a), '{}') from (select c, sum(a) a from pre group by c having sum(a) <> 0) x),
      'depts', (select coalesce(jsonb_object_agg(id, name), '{}') from fin_departments))
  );
end $$;
revoke all on function public.fin_home() from public, anon;
grant execute on function public.fin_home() to authenticated;

-- Общие входы: что с задачей менеджера. open — в работе, answered — есть ответ, closed — закрыта без ответа, none — задачи нет
create or replace function public.fin_shared_logins()
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not fin_can_read_all() then raise exception 'forbidden' using detail = 'Недостаточно прав'; end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
        'names', (select string_agg(fin_private_person_name(x.id), ', ' order by x.ord) from unnest(g.card_ids) with ordinality x(id, ord)),
        'person', g.card_ids[1],
        'state', case when t.id is null then 'none' when t.completed_at is null then 'open'
                      when nullif(trim(t.completion_comment), '') is null then 'closed' else 'answered' end,
        'answer', nullif(trim(t.completion_comment), '')) order by t.completed_at nulls first), '[]')
      from crm_shared_login_groups() g
      left join crm_shared_login_tasks l on l.user_id = g.user_id and l.cards_key = g.cards_key
      left join crm_tasks t on t.id = l.task_id);
end $$;
revoke all on function public.fin_shared_logins() from public, anon;
grant execute on function public.fin_shared_logins() to authenticated;
