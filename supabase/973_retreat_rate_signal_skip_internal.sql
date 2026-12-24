-- 973: плашка «Нет курса ретрита» — без внутренних ретритов (ВГ 24.12.2026).
-- Внутренний ретрит (галочка is_internal, «Ретрит Художников») считается по общему курсу
-- (fin_private_retreat_rate, 579), свой курс ему не заводят. Остальное — как в 616.
create or replace function public.fin_get_retreats_without_rate()
returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare
  v_rows jsonb;
begin
  if not fin_can_read_all() then
    return jsonb_build_object('ok', true, 'result', '[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'retreat_id', x.id,
           'title', x.name,
           'start_date', x.start_date,
           'end_date', x.end_date,
           'waiting', x.ждут,
           'participants', x.людей
         ) order by x.start_date), '[]'::jsonb)
    into v_rows
    from (
      select r.id, coalesce(r.name_ru, r.name_en) as name, r.start_date, r.end_date,
             (select string_agg(format('%s — %s', fin_fmt_money(w.сумма, w.currency), w.n || ' плат.'), ', ')
                from (select cp.currency, sum(cp.amount) сумма, count(*) n
                        from crm_payments cp join crm_deals d on d.id = cp.deal_id
                       where d.retreat_id = r.id and cp.is_confirmed and cp.currency <> 'INR'
                         and not exists (select 1 from fin_exchange_rates er
                                           join fin_accounting_objects o on o.id = er.object_id
                                          where o.retreat_id = r.id and er.from_currency = cp.currency)
                       group by cp.currency) w) as ждут,
             (select count(*) from retreat_registrations rr
               where rr.retreat_id = r.id and rr.status <> 'cancelled') as людей,
             exists (select 1 from fin_exchange_rates er join fin_accounting_objects o on o.id = er.object_id
                      where o.retreat_id = r.id) as есть_курс
        from retreats r
       where not coalesce(r.is_external, false)
         and not coalesce(r.is_internal, false)
         and r.id <> fin_private_no_event_retreat()
         and r.end_date >= current_date
    ) x
   where x.start_date <= current_date + 3
     and (x.ждут is not null or (not x.есть_курс and x.людей > 0));

  return jsonb_build_object('ok', true, 'result', v_rows);
end;
$$;
revoke all on function public.fin_get_retreats_without_rate() from public, anon;
grant execute on function public.fin_get_retreats_without_rate() to authenticated;
