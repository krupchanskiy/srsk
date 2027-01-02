-- Новый вид ДДС «Движение денег» (ВГ 02.01.2027)
-- 1) fin_operation_links — чем заменена отменённая операция (или «отменена насовсем»)
-- 2) fin_money_flow()    — все видимые человеку операции со следом: кто написал в чат, когда, кто провёл
-- 3) fin_link_operation  — указать замену / отменено насовсем
-- «Изменить» — в 1021

create table if not exists public.fin_operation_links (
    old_operation_id uuid primary key references public.fin_operations(id),
    new_operation_id uuid references public.fin_operations(id),   -- null = отменено насовсем
    created_by uuid,
    created_at timestamptz not null default now(),
    check (old_operation_id is distinct from new_operation_id)
);
create index if not exists fin_operation_links_new_idx on public.fin_operation_links (new_operation_id);
alter table public.fin_operation_links enable row level security;
revoke all on public.fin_operation_links from anon, authenticated;
comment on table public.fin_operation_links is 'Чем заменена отменённая операция; new_operation_id null — отменена насовсем. Пишут fin_link_operation и fin_change_operation';

-- Видимость — та же fin_can_see_account, что у выписок: глава получает только счета своего департамента.
-- От чужого счёта виден лишь его вид в переводе (название), как и раньше в «contra_account».
create or replace function public.fin_money_flow()
returns json language sql stable security definer set search_path to 'public' as $$
with acc as materialized (
    select a.id, a.name, a.currency_code, a.is_restricted, d.name as dept,
           fin_can_see_account(a.id) as vis,
           row_number() over (order by a.name, a.id) - 1 as i
      from fin_accounts a left join fin_departments d on d.id = a.department_id
), leg as materialized (
    select p.operation_id, p.ledger_seq, p.category_id, p.object_id, p.participant_id, p.holder_person_id,
           p.note, p.cafe_point, a.i, a.vis, a.is_restricted,
           case p.direction when 'in' then p.amount else -p.amount end as amt
      from fin_postings p join acc a on a.id = p.account_id
), seen as materialized (
    select operation_id, bool_or(is_restricted and not vis) as hidden
      from leg group by operation_id having bool_or(vis)
), dr as materialized (
    select distinct on (x.operation_id) x.operation_id, x.id, x.created_at, x.author_vaishnava_id, x.author_text
      from (select t.operation_id, d.id::text, d.created_at, d.author_vaishnava_id, null::text as author_text
              from tg_draft_operations t join tg_drafts d on d.id = t.draft_id
            union all select operation_id, id::text, created_at, author_vaishnava_id, null from tg_drafts where operation_id is not null
            union all select operation_id, 'ip' || id, created_at, author_vaishnava_id, null from tg_ip_drafts where operation_id is not null
            union all select operation_id, 'in' || id, received_at, null, full_name from tg_incoming where operation_id is not null) x
      join seen s on s.operation_id = x.operation_id
     order by x.operation_id, x.created_at
), who as materialized (
    select distinct on (user_id) user_id, fin_private_person_name(id) as n
      from vaishnavas where user_id is not null order by user_id, created_at
), person as materialized (
    select v.id, fin_private_person_name(v.id) as n from vaishnavas v
     where v.id in (select participant_id from leg union select holder_person_id from leg union select author_vaishnava_id from dr)
), vleg as materialized (
    select l.* from leg l
      join seen s on s.operation_id = l.operation_id
      join fin_operations o on o.id = l.operation_id
      left join fin_operations oo on oo.id = o.original_operation_id
     where l.vis or (not l.is_restricted and 'transfer' in (o.type::text, oo.type::text))
), legs as materialized (
    select l.operation_id, json_agg(json_build_array(l.i, l.amt, c.name, pp.n, hp.n, ob.display_name,
               l.cafe_point, l.note, l.category_id, l.object_id) order by l.ledger_seq) as j
      from vleg l
      left join fin_categories c on c.id = l.category_id
      left join fin_accounting_objects ob on ob.id = l.object_id
      left join person pp on pp.id = l.participant_id
      left join person hp on hp.id = l.holder_person_id
     group by l.operation_id
)
select json_build_object(
  'acc', (select json_agg(json_build_array(id, case when vis or i in (select v.i from vleg v) then name else '' end, currency_code,
             case when vis or i in (select v.i from vleg v) then dept end, vis) order by i) from acc),
  'ops', (select coalesce(json_agg(json_build_array(
        o.id, o.type, o.occurred_on,
        to_char(o.created_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI'),
        extract(epoch from o.created_at),
        case when s.hidden then 'Перевод' else o.comment end,
        case when s.hidden then null else o.reason end,
        o.is_reversed, o.original_operation_id, w.n, coalesce(au.n, dr.author_text),
        to_char(dr.created_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI'), dr.id,
        g.j,
        exists (select 1 from fin_attachments t where t.parent_type = 'operation' and t.parent_id = o.id)
      ) order by o.occurred_on, o.created_at, o.type, o.id), '[]'::json)
      from seen s
      join fin_operations o on o.id = s.operation_id
      join legs g on g.operation_id = o.id
      left join dr on dr.operation_id = o.id
      left join who w on w.user_id = o.created_by
      left join person au on au.id = dr.author_vaishnava_id),
  'links', (select coalesce(json_agg(json_build_array(k.old_operation_id, n.operation_id, k.new_operation_id is null)), '[]'::json)
      from fin_operation_links k join seen s on s.operation_id = k.old_operation_id
      left join seen n on n.operation_id = k.new_operation_id)
);
$$;

create or replace function public.fin_link_operation(payload jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  v_actor uuid; v_old fin_operations%rowtype; v_new fin_operations%rowtype; v_new_id uuid; v_detail text;
begin
  v_actor := fin_actor();
  if not fin_is_admin(v_actor) then
    raise exception 'forbidden' using detail = 'Только администратор финансов';
  end if;
  perform fin_private_assert_keys(payload, array['operation_id', 'new_operation_id', 'remove']);
  select * into v_old from fin_operations where id = fin_private_get_uuid(payload, 'operation_id', true);
  if not found or not v_old.is_reversed then
    raise exception 'invalid_payload' using detail = 'Замену указывают у отменённой операции';
  end if;
  if coalesce((payload->>'remove')::boolean, false) then
    delete from fin_operation_links where old_operation_id = v_old.id;
  else
    v_new_id := fin_private_get_uuid(payload, 'new_operation_id', false);
    if v_new_id is not null then
      select * into v_new from fin_operations where id = v_new_id;
      if not found or v_new.type = 'reversal' then
        raise exception 'invalid_payload' using detail = 'Замена не найдена';
      end if;
    end if;
    insert into fin_operation_links (old_operation_id, new_operation_id, created_by)
    values (v_old.id, v_new_id, v_actor)
    on conflict (old_operation_id) do update
      set new_operation_id = excluded.new_operation_id, created_by = excluded.created_by, created_at = now();
  end if;
  return jsonb_build_object('ok', true, 'result', jsonb_build_object('operation_id', v_old.id));
exception when others then
  get stacked diagnostics v_detail = pg_exception_detail;
  return jsonb_build_object('ok', false, 'error', jsonb_build_object(
    'code', case when sqlerrm ~ '^[a-z_]{3,60}$' then sqlerrm else 'internal_error' end,
    'message', coalesce(nullif(v_detail, ''), sqlerrm)));
end $$;

revoke all on function public.fin_money_flow(), public.fin_link_operation(jsonb) from public, anon;
grant execute on function public.fin_money_flow(), public.fin_link_operation(jsonb) to authenticated, service_role;
