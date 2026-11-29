-- 839: общий вход без семейной связи → задача менеджеру CRM «кто кем».
-- Правило ВГ (29.11): дубли и «кто кем» уточняет менеджер CRM — он общается с людьми;
-- ВГ видит живую плашку shared_login_blocks_portal, но сам не уточняет.
-- Задача ставится один раз на состав карточек входа (журнал crm_shared_login_tasks):
-- закрыл менеджер, а вход всё ещё общий — новой задачи нет, плашка у ВГ остаётся;
-- на вход добавилась карточка — состав другой, задача новая.
-- Задача висит на сделке (deal_id обязателен): живая сделка любого из людей, иначе
-- последняя. У входа без сделок задачи нет — остаётся только плашка.

create table if not exists public.crm_shared_login_tasks (
  user_id    uuid not null,
  cards_key  text not null,              -- id карточек входа по порядку, через запятую
  task_id    uuid references public.crm_tasks(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (user_id, cards_key)
);
alter table public.crm_shared_login_tasks enable row level security;
revoke all on public.crm_shared_login_tasks from anon, authenticated;

-- Входы, как в проверке shared_login_blocks_portal (700): живые карточки, больше одной,
-- и хотя бы одна без семейной связи с остальными на этом входе.
create or replace function public.crm_shared_login_groups()
returns table (user_id uuid, cards_key text, card_ids uuid[])
language sql stable security definer set search_path to 'public'
as $$
  select v.user_id,
         string_agg(v.id::text, ',' order by v.id),
         array_agg(v.id order by v.created_at)
    from vaishnavas v
   where v.user_id is not null and not coalesce(v.is_deleted, false)
   group by v.user_id
  having count(*) > 1
     and exists (
       select 1 from vaishnavas v1
        where v1.user_id = v.user_id and not coalesce(v1.is_deleted, false)
          and not exists (
            select 1 from family_links fl
              join vaishnavas v2 on v2.id = case when fl.vaishnava_id = v1.id then fl.relative_id else fl.vaishnava_id end
             where (fl.vaishnava_id = v1.id or fl.relative_id = v1.id)
               and v2.user_id = v.user_id and not coalesce(v2.is_deleted, false)))
$$;
revoke all on function public.crm_shared_login_groups() from public, anon, authenticated;

create or replace function public.crm_create_shared_login_tasks()
returns integer
language plpgsql security definer set search_path to 'public'
as $$
declare
  g record;
  v_deal uuid;
  v_mgr  uuid;
  v_task uuid;
  v_n    int;
  v_names text;
  v_list  text;
  v_email text;
  v_created int := 0;
begin
  for g in
    select s.* from crm_shared_login_groups() s
     where not exists (select 1 from crm_shared_login_tasks l
                        where l.user_id = s.user_id and l.cards_key = s.cards_key)
  loop
    select d.id,
           case when exists (select 1 from crm_manager_queue q where q.manager_id = d.manager_id and q.is_active)
                then d.manager_id end
      into v_deal, v_mgr
      from crm_deals d
     where d.vaishnava_id = any(g.card_ids)
     order by (d.status in ('cancelled', 'completed')), d.created_at desc
     limit 1;
    continue when v_deal is null;   -- сделок нет — задачу не на что повесить, остаётся плашка

    if v_mgr is null then
      select q.manager_id into v_mgr from crm_manager_queue q
       where q.is_active order by q.last_assigned_at nulls first limit 1;
    end if;

    v_n := cardinality(g.card_ids);
    select string_agg(coalesce(nullif(v.spiritual_name, ''), trim(coalesce(v.first_name, '') || ' ' || coalesce(v.last_name, ''))), ', ' order by x.ord),
           string_agg('• ' || coalesce(nullif(v.spiritual_name, '') || coalesce(' (' || nullif(trim(coalesce(v.first_name, '') || ' ' || coalesce(v.last_name, '')), '') || ')', ''),
                                       trim(coalesce(v.first_name, '') || ' ' || coalesce(v.last_name, '')))
                      || coalesce(', тел. ' || nullif(v.phone, ''), '')
                      || coalesce(', д. р. ' || to_char(v.birth_date, 'DD.MM.YYYY'), ''),
                      E'\n' order by x.ord)
      into v_names, v_list
      from unnest(g.card_ids) with ordinality x(id, ord)
      join vaishnavas v on v.id = x.id;
    select email into v_email from auth.users where id = g.user_id;

    insert into crm_tasks (deal_id, assignee_id, title, description, due_date, priority, is_auto_created)
    values (v_deal, v_mgr,
            'Один вход на ' || case v_n when 2 then 'двоих' when 3 then 'троих' when 4 then 'четверых' else v_n || ' чел.' end
              || ': ' || v_names,
            'На одной почте' || coalesce(' (' || v_email || ')', '') || ' ' || v_n || case when v_n < 5 then ' карточки' else ' карточек' end || ', в базе они не связаны как семья:'
              || E'\n' || v_list || E'\n'
              || 'Из-за этого они не могут войти в портал гостя каждый под собой.' || E'\n'
              || 'Уточните: это один человек, семья (кто кем приходится) или разные люди? Если разные — почта у каждого.' || E'\n'
              || 'Ответ напишите в комментарии при закрытии задачи.',
            current_date + 3, 'normal', true)
    returning id into v_task;

    insert into crm_shared_login_tasks (user_id, cards_key, task_id) values (g.user_id, g.cards_key, v_task);
    v_created := v_created + 1;
  end loop;
  return v_created;
end;
$$;
revoke all on function public.crm_create_shared_login_tasks() from public, anon, authenticated;

-- Пять задач, поставленных вручную 29.11, — в журнал, чтобы не продублировать
insert into public.crm_shared_login_tasks (user_id, cards_key, task_id)
select s.user_id, s.cards_key, t.id
  from crm_shared_login_groups() s
  join crm_tasks t on t.id in ('024a58af-a279-42f0-ab7d-49d5e77cb72f', 'e7e1789d-3526-4909-90b5-8319586cecfb',
                               'bd4ea34b-7809-4e14-bffd-b2823fc556f5', '1769f426-03d5-4af0-9dc8-7a842ede928a',
                               '96f13a26-93f7-4c8d-a245-d1f6f0ceb69d')
  join crm_deals d on d.id = t.deal_id and d.vaishnava_id = any(s.card_ids)
on conflict do nothing;

-- Раз в час
select cron.schedule('crm-shared-login-tasks', '17 * * * *', 'SELECT public.crm_create_shared_login_tasks()');
