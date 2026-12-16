-- «Участники»: не брать удалённые регистрации (is_deleted).
-- Авторегистрация ставит is_deleted, когда место ушло с события (триггер
-- residents_link_retreat_registration), но список участников этого не проверял —
-- люди, чьи места давно убраны из шахматки, висели в событии без денег
-- (Свадьба 03.12: Версинев, Малыгина, Яшин; ВГ 16.12).
-- Люди с начислениями/платежами/сделкой остаются — их берут другие ветки union.
create or replace function public.fin_list_retreat_participants(p_retreat uuid)
returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare
  v_result jsonb;
begin
  if not fin_can_read_all() then
    raise exception 'forbidden' using detail = 'Недостаточно прав';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'participant_id', ids.pid,
      'name', fin_private_person_name(ids.pid),
      'balance', fin_private_participant_balance_v2(ids.pid, p_retreat),
      'crm_cancelled', (
        exists (select 1 from crm_deals cd where cd.vaishnava_id = ids.pid and cd.retreat_id = p_retreat and cd.status = 'cancelled')
        and not exists (select 1 from crm_deals cd2 where cd2.vaishnava_id = ids.pid and cd2.retreat_id = p_retreat and cd2.status <> 'cancelled')
      )
    ) order by fin_private_person_name(ids.pid)
  ), '[]'::jsonb) into v_result
  from (
    select distinct participant_id as pid from fin_charges where retreat_id = p_retreat
    union
    select distinct participant_id from fin_participant_opening_balances where retreat_id = p_retreat
    union
    select distinct p.participant_id from fin_postings p
    join fin_accounting_objects o on o.id = p.object_id
    where o.retreat_id = p_retreat and p.participant_id is not null
    union
    -- зарегистрированные в модуле проживания (удалённые регистрации — нет)
    select distinct rr.vaishnava_id from retreat_registrations rr
    where rr.retreat_id = p_retreat and rr.status <> 'cancelled'
      and not coalesce(rr.is_deleted, false) and rr.vaishnava_id is not null
    union
    -- купившие через CRM: именно они платят, и именно их казначей ищет
    select distinct cd.vaishnava_id from crm_deals cd
    where cd.retreat_id = p_retreat
      and cd.status not in ('lead', 'cancelled')
      and cd.vaishnava_id is not null
  ) ids
  where ids.pid is not null;

  return jsonb_build_object('ok', true, 'result', v_result);
end;
$$;
