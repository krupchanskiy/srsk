-- 1027: общий вход — менеджер отвечает «кто кем», и ответ сразу связывает карточки (ВГ 02.01.2027).
-- Вопрос ставится, когда человек на подходе: есть живая сделка или бронь. Уехал и не появляется — ждёт.
-- «Пока не узнал» закрывает задачу до следующей новой заявки или брони.
-- Закрыть задачу без ответа нельзя, пока вход общий.

alter table public.crm_tasks alter column deal_id drop not null;   -- бронь бывает и без сделки

alter table public.crm_shared_login_tasks
  add column if not exists answer text check (answer in ('resolved', 'later')),
  add column if not exists answered_at timestamptz;

-- Человек на подходе: живая сделка на ещё не прошедший ретрит или бронь, которая не закончилась.
-- p_after — только то, что появилось позже (после «пока не узнал»)
create or replace function public.crm_shared_login_active(p_ids uuid[], p_after timestamptz default null)
returns boolean language sql stable security definer set search_path to 'public'
as $$
  select exists (select 1 from crm_deals d left join retreats r on r.id = d.retreat_id
                  where d.vaishnava_id = any(p_ids) and d.status not in ('cancelled', 'completed')
                    and (r.end_date is null or r.end_date >= current_date)
                    and (p_after is null or d.created_at > p_after))
      or exists (select 1 from residents s
                  where s.vaishnava_id = any(p_ids) and s.status = 'confirmed' and s.check_out >= current_date
                    and (p_after is null or s.created_at > p_after))
$$;
revoke all on function public.crm_shared_login_active(uuid[], timestamptz) from public, anon, authenticated;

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
  -- разобрали в карточке человека (или состав входа изменился) — задача больше не нужна
  update crm_tasks t set completed_at = now(), completion_comment = 'Закрыто автоматически: карточки уже разобраны'
    from crm_shared_login_tasks l
   where l.task_id = t.id and t.completed_at is null
     and not exists (select 1 from crm_shared_login_groups() s where s.user_id = l.user_id and s.cards_key = l.cards_key);

  for g in
    select s.*, t.completion_comment as said
      from crm_shared_login_groups() s
      left join crm_shared_login_tasks l on l.user_id = s.user_id and l.cards_key = s.cards_key
      left join crm_tasks t on t.id = l.task_id
     where not (t.id is not null and t.completed_at is null)
       and crm_shared_login_active(s.card_ids, l.answered_at)
  loop
    select d.id,
           case when exists (select 1 from crm_manager_queue q where q.manager_id = d.manager_id and q.is_active)
                then d.manager_id end
      into v_deal, v_mgr
      from crm_deals d
     where d.vaishnava_id = any(g.card_ids)
     order by (d.status in ('cancelled', 'completed')), d.created_at desc
     limit 1;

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
            'Они собираются к нам, а почта для входа в портал гостя у них одна' || coalesce(' (' || v_email || ')', '') || ':'
              || E'\n' || v_list || E'\n'
              || coalesce('В прошлый раз ответили: «' || nullif(trim(g.said), '') || '»' || E'\n', '')
              || 'Спросите при разговоре, кто кем приходится, и нажмите «Ответить, кто кем».',
            current_date + 3, 'normal', true)
    returning id into v_task;

    insert into crm_shared_login_tasks as l (user_id, cards_key, task_id) values (g.user_id, g.cards_key, v_task)
    on conflict (user_id, cards_key) do update
       set task_id = excluded.task_id, created_at = now(), answer = null, answered_at = null;
    v_created := v_created + 1;
  end loop;
  return v_created;
end;
$$;
revoke all on function public.crm_create_shared_login_tasks() from public, anon, authenticated;

-- Открытые вопросы с людьми — для окна ответа
create or replace function public.crm_shared_login_open()
returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
begin
  if not (is_superuser(auth.uid()) or has_permission(auth.uid(), 'edit_vaishnava') or has_permission(auth.uid(), 'manage_duplicates')) then
    return '[]'::jsonb;
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('task', l.task_id, 'people', (
             select jsonb_agg(jsonb_build_object('id', v.id,
                      'name', coalesce(nullif(v.spiritual_name, ''), trim(coalesce(v.first_name, '') || ' ' || coalesce(v.last_name, ''))),
                      'passport_name', case when nullif(v.spiritual_name, '') is not null then nullif(trim(coalesce(v.first_name, '') || ' ' || coalesce(v.last_name, '')), '') end,
                      'phone', nullif(v.phone, ''), 'birth_date', v.birth_date) order by x.ord)
               from unnest(g.card_ids) with ordinality x(id, ord) join vaishnavas v on v.id = x.id))), '[]')
      from crm_shared_login_groups() g
      join crm_shared_login_tasks l on l.user_id = g.user_id and l.cards_key = g.cards_key
      join crm_tasks t on t.id = l.task_id and t.completed_at is null);
end $$;
revoke all on function public.crm_shared_login_open() from public, anon;
grant execute on function public.crm_shared_login_open() to authenticated;

-- Ответ менеджера. p_main — у кого остаётся вход; p_people: {"<id>": "spouse|child|parent|sibling|relative|same|other"}
-- — кем каждый приходится p_main («same» — та же карточка, «other» — не родня). p_people null — «пока не узнал».
create or replace function public.crm_shared_login_answer(p_task uuid, p_main uuid, p_people jsonb, p_comment text default null)
returns jsonb language plpgsql security definer set search_path to 'public'
as $$
declare
  g record;
  v_id uuid;
  v_rel text;
  v_res jsonb;
  v_name text;
  v_said text := '';
  v_comment text := nullif(trim(p_comment), '');
begin
  if not (is_superuser(auth.uid()) or has_permission(auth.uid(), 'edit_vaishnava') or has_permission(auth.uid(), 'manage_duplicates')) then
    raise exception 'Нет прав';
  end if;
  select s.*, l.cards_key as k into g
    from crm_shared_login_tasks l
    join crm_shared_login_groups() s on s.user_id = l.user_id and s.cards_key = l.cards_key
    join crm_tasks t on t.id = l.task_id and t.completed_at is null
   where l.task_id = p_task;
  if g.user_id is null then raise exception 'Этот вопрос уже разобран, обновите страницу'; end if;

  if p_people is null then
    if v_comment is null then raise exception 'Напишите, почему пока не узнали'; end if;
    v_said := 'Пока не узнали';
  else
    if p_main is null or not p_main = any(g.card_ids) then raise exception 'Выберите, у кого остаётся вход'; end if;
    foreach v_id in array g.card_ids loop
      continue when v_id = p_main;
      v_rel := p_people ->> v_id::text;
      if v_rel is null or v_rel not in ('spouse', 'child', 'parent', 'sibling', 'relative', 'same', 'other') then
        raise exception 'Ответьте про каждого человека';
      end if;
      select coalesce(nullif(spiritual_name, ''), trim(coalesce(first_name, '') || ' ' || coalesce(last_name, ''))) into v_name
        from vaishnavas where id = v_id;
      if v_rel = 'same' then
        v_res := vaishnava_merge(p_main, v_id);
      elsif v_rel = 'other' then
        v_res := vaishnava_split_login(p_main, v_id);
      else
        insert into family_links (vaishnava_id, relative_id, relation, created_by)
        values (p_main, v_id, v_rel, (select id from vaishnavas where user_id = auth.uid() and not coalesce(is_deleted, false) limit 1))
        on conflict do nothing;
        v_res := '{"ok": true}';
      end if;
      if not coalesce((v_res ->> 'ok')::boolean, false) then raise exception '%: %', v_name, v_res ->> 'error'; end if;
      v_said := v_said || case when v_said = '' then '' else ', ' end || v_name || ' — '
        || case v_rel when 'spouse' then 'супруг(а)' when 'child' then 'ребёнок' when 'parent' then 'родитель'
                      when 'sibling' then 'брат или сестра' when 'relative' then 'родственник'
                      when 'same' then 'тот же человек, карточки слиты' else 'не родня, вход отдельный' end;
    end loop;
    select coalesce(nullif(spiritual_name, ''), trim(coalesce(first_name, '') || ' ' || coalesce(last_name, ''))) into v_name
      from vaishnavas where id = p_main;
    v_said := 'Вход остался: ' || v_name || '. ' || v_said;
  end if;

  update crm_shared_login_tasks set answer = case when p_people is null then 'later' else 'resolved' end, answered_at = now()
   where user_id = g.user_id and cards_key = g.k;
  update crm_tasks set completed_at = now(), completion_comment = v_said || coalesce(case when p_people is null then ': ' else '. ' end || v_comment, ''),
         completed_by = (select id from vaishnavas where user_id = auth.uid() and not coalesce(is_deleted, false) limit 1)
   where id = p_task;
  return jsonb_build_object('ok', true, 'said', v_said);
end $$;
revoke all on function public.crm_shared_login_answer(uuid, uuid, jsonb, text) from public, anon;
grant execute on function public.crm_shared_login_answer(uuid, uuid, jsonb, text) to authenticated;

-- Без ответа не закрыть — ни из задач, ни из сделки
create or replace function public.crm_shared_login_guard()
returns trigger language plpgsql security definer set search_path to 'public'
as $$
begin
  if exists (select 1 from crm_shared_login_tasks l
               join crm_shared_login_groups() s on s.user_id = l.user_id and s.cards_key = l.cards_key
              where l.task_id = new.id and l.answered_at is null) then
    raise exception 'Сначала ответьте, кто кем приходится: кнопка «Ответить, кто кем» в задаче';
  end if;
  return new;
end $$;
revoke all on function public.crm_shared_login_guard() from public, anon, authenticated;
drop trigger if exists trg_crm_shared_login_guard on public.crm_tasks;
create trigger trg_crm_shared_login_guard before update of completed_at on public.crm_tasks
  for each row when (old.completed_at is null and new.completed_at is not null)
  execute function public.crm_shared_login_guard();

-- «Один человек» на общем входе: вход один и тот же, это не «вошли с обеих карточек»
do $mig$
declare v_def text := pg_get_functiondef('public.vaishnava_merge(uuid,uuid)'::regprocedure); v_new text;
begin
  v_new := replace(v_def, 'if vaishnava_signed_in(m.user_id) and vaishnava_signed_in(d.user_id) then',
                          'if m.user_id is distinct from d.user_id and vaishnava_signed_in(m.user_id) and vaishnava_signed_in(d.user_id) then');
  v_new := replace(v_new, E'\n    if vaishnava_signed_in(d.user_id) then', E'\n    if m.user_id is distinct from d.user_id and vaishnava_signed_in(d.user_id) then');
  if v_new = v_def or position('if vaishnava_signed_in(' in v_new) > 0 then raise exception '1027: vaishnava_merge — замена не нашлась'; end if;
  execute v_new;
end $mig$;

-- Главная финансов: в работе у менеджера или ждёт новой заявки либо брони
create or replace function public.fin_shared_logins()
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not fin_can_read_all() then raise exception 'forbidden' using detail = 'Недостаточно прав'; end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
        'names', (select string_agg(fin_private_person_name(x.id), ', ' order by x.ord) from unnest(g.card_ids) with ordinality x(id, ord)),
        'person', g.card_ids[1],
        'state', case when t.id is not null and t.completed_at is null then 'open' else 'wait' end,
        'answer', nullif(trim(t.completion_comment), '')) order by (t.id is not null and t.completed_at is null) desc, t.completed_at), '[]')
      from crm_shared_login_groups() g
      left join crm_shared_login_tasks l on l.user_id = g.user_id and l.cards_key = g.cards_key
      left join crm_tasks t on t.id = l.task_id);
end $$;
