-- Удаление места: что станет с регистрацией человека на событие (ВГ 16.12).
-- Авторегистрация снимается сама при смене человека/события у места (триггер
-- residents_link_retreat_registration), но не при удалении места — регистрация висела,
-- и человек оставался в «Участниках» (Свадьба 03.12). Окно удаления спрашивает:
-- оставить (место поставят заново / удаляют временно) или снять.
-- Функция отвечает, у кого после удаления этих мест на событии не останется ни одного места,
-- и можно ли снимать: есть ли деньги по событию и живая сделка. Сами суммы не отдаёт —
-- окно видят и те, у кого нет прав на финансы.
create or replace function public.resident_delete_reg_check(p_residents uuid[])
returns jsonb
language sql stable security definer set search_path to 'public' as $$
  with del as (
    select distinct r.vaishnava_id, r.retreat_id
    from residents r
    where r.id = any(p_residents) and r.vaishnava_id is not null and r.retreat_id is not null
  ),
  left_alone as (
    select d.* from del d
    where not exists (select 1 from residents x
                      where x.vaishnava_id = d.vaishnava_id and x.retreat_id = d.retreat_id
                        and x.status <> 'cancelled' and not (x.id = any(p_residents)))
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'vaishnava_id', l.vaishnava_id,
    'name', coalesce(nullif(v.spiritual_name, ''), trim(coalesce(v.first_name, '') || ' ' || coalesce(v.last_name, ''))),
    'retreat_id', l.retreat_id,
    'retreat_name', rt.name_ru,
    'regs', regs.list,
    'auto', regs.all_auto,
    'has_money', exists (select 1 from fin_charges c where c.participant_id = l.vaishnava_id
                           and c.retreat_id = l.retreat_id and not c.is_cancelled)
              or exists (select 1 from fin_postings p join fin_accounting_objects o on o.id = p.object_id
                           where p.participant_id = l.vaishnava_id and o.retreat_id = l.retreat_id),
    'has_deal', exists (select 1 from crm_deals d where d.vaishnava_id = l.vaishnava_id
                          and d.retreat_id = l.retreat_id and d.status not in ('lead', 'cancelled'))
  ) order by v.spiritual_name, v.first_name), '[]'::jsonb)
  from left_alone l
  join vaishnavas v on v.id = l.vaishnava_id
  join retreats rt on rt.id = l.retreat_id
  cross join lateral (
    select jsonb_agg(rr.id) list, bool_and(coalesce(rr.is_auto_created, false)) all_auto
    from retreat_registrations rr
    where rr.vaishnava_id = l.vaishnava_id and rr.retreat_id = l.retreat_id
      and rr.status <> 'cancelled' and not coalesce(rr.is_deleted, false)
  ) regs
  where regs.list is not null
    and auth.uid() is not null;
$$;

revoke all on function public.resident_delete_reg_check(uuid[]) from public, anon;
grant execute on function public.resident_delete_reg_check(uuid[]) to authenticated;
