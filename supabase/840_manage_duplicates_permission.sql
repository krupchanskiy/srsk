-- 840: право «Дубли и семьи» (manage_duplicates) — менеджер CRM сам разбирает,
-- кто есть кто: слить дубль, отметить «разные люди» и разделить общий вход,
-- связать семью. Без edit_vaishnava, которое даёт править любые поля карточки.
-- Решение ВГ 29.11: «кто кем» уточняет менеджер CRM, ему нужны инструменты.
--
-- + vaishnava_duplicates видит общий вход (reason = 'login') при любом числе карточек
--   (по почте пара ловилась, только когда карточек ровно две);
-- + vaishnava_split_login(keep, other): «разные люди» на общем входе — вход остаётся
--   у keep, other отвязывается (user_id = null), пара помечается «не дубль».

insert into public.permissions (code, name_ru, name_en, name_hi, category, sort_order)
values ('manage_duplicates', 'Дубли и семьи', 'Duplicates and families', 'डुप्लिकेट और परिवार', 'vaishnavas', 5)
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id from public.roles r, public.permissions p
 where r.code in ('sales_manager', 'sales_head') and p.code = 'manage_duplicates'
on conflict do nothing;

-- Слить / «разные люди»: edit_vaishnava ИЛИ manage_duplicates
do $mig$
declare v_def text; v_new text; f text;
begin
  foreach f in array array['public.vaishnava_merge(uuid,uuid)', 'public.vaishnava_mark_not_duplicate(uuid,uuid)'] loop
    v_def := pg_get_functiondef(f::regprocedure);
    v_new := replace(v_def,
      'has_permission(auth.uid(), ''edit_vaishnava''))',
      'has_permission(auth.uid(), ''edit_vaishnava'') or has_permission(auth.uid(), ''manage_duplicates''))');
    if v_new = v_def then raise exception '840: % — замена не нашлась', f; end if;
    execute v_new;
  end loop;
end
$mig$;

-- Семья: правят с edit_vaishnava или manage_duplicates
drop policy if exists "Family links write with permission" on public.family_links;
create policy "Family links write with permission" on public.family_links
  for all
  using (has_permission((select auth.uid()), 'edit_vaishnava') or has_permission((select auth.uid()), 'manage_duplicates'))
  with check (has_permission((select auth.uid()), 'edit_vaishnava') or has_permission((select auth.uid()), 'manage_duplicates'));

-- Поиск дублей: + общий вход
create or replace function public.vaishnava_duplicates(p_id uuid default null)
returns table(a_id uuid, b_id uuid, reason text, a_signed_in boolean, b_signed_in boolean)
language plpgsql stable security definer set search_path to 'public'
as $function$
#variable_conflict use_column
begin
    if not (is_superuser(auth.uid()) or has_permission(auth.uid(), 'view_vaishnavas')
            or has_permission(auth.uid(), 'edit_vaishnava') or has_permission(auth.uid(), 'manage_duplicates')) then
        raise exception 'Нет прав';
    end if;
    return query
    with v as (
        select id, parent_id, user_id,
               vaishnava_name_key(nullif(spiritual_name, '')) sk,
               vaishnava_name_key(nullif(trim(coalesce(first_name, '') || ' ' || coalesce(last_name, '')), '')) fk,
               nullif(right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10), '') ph,
               lower(nullif(trim(email), '')) em
          from vaishnavas
         where not coalesce(is_deleted, false)
    ), v2 as (
        select v.*, count(*) over (partition by ph) ph_n, count(*) over (partition by em) em_n from v
    ), pairs as (
        select a.id a_id, b.id b_id,
               case when a.user_id = b.user_id then 'login'
                    when a.sk = b.sk or a.fk = b.fk or a.sk = b.fk or a.fk = b.sk then 'name'
                    when length(a.ph) = 10 and a.ph = b.ph and a.ph_n = 2 then 'phone'
                    else 'email' end reason
          from v2 a join v2 b on a.id < b.id
           and (a.user_id = b.user_id
                or a.sk = b.sk or a.fk = b.fk or a.sk = b.fk or a.fk = b.sk
                or (length(a.ph) = 10 and a.ph = b.ph and a.ph_n = 2)
                or (a.em = b.em and a.em_n = 2))
         where (p_id is null or p_id in (a.id, b.id))
           and a.parent_id is distinct from b.id and b.parent_id is distinct from a.id
    )
    select p.a_id, p.b_id, p.reason,
           vaishnava_signed_in((select x.user_id from v x where x.id = p.a_id)),
           vaishnava_signed_in((select x.user_id from v x where x.id = p.b_id))
      from pairs p
     where not exists (select 1 from family_links f
                        where (f.vaishnava_id = p.a_id and f.relative_id = p.b_id)
                           or (f.vaishnava_id = p.b_id and f.relative_id = p.a_id))
       and not exists (select 1 from vaishnava_not_duplicates n
                        where n.a_id = p.a_id and n.b_id = p.b_id);
end $function$;

-- «Разные люди» на общем входе: вход остаётся у p_keep, p_other отвязывается
create or replace function public.vaishnava_split_login(p_keep uuid, p_other uuid)
returns jsonb
language plpgsql security definer set search_path to 'public'
as $function$
declare v_keep_user uuid; v_other_user uuid;
begin
    if not (is_superuser(auth.uid()) or has_permission(auth.uid(), 'edit_vaishnava')
            or has_permission(auth.uid(), 'manage_duplicates')) then
        raise exception 'Нет прав';
    end if;
    select user_id into v_keep_user from vaishnavas where id = p_keep and not coalesce(is_deleted, false);
    select user_id into v_other_user from vaishnavas where id = p_other and not coalesce(is_deleted, false);
    if v_keep_user is null or v_other_user is distinct from v_keep_user or p_keep = p_other then
        return jsonb_build_object('ok', false, 'error', 'У этих карточек не общий вход');
    end if;
    update vaishnavas set user_id = null where id = p_other;
    insert into vaishnava_not_duplicates (a_id, b_id)
    values (least(p_keep, p_other), greatest(p_keep, p_other))
    on conflict do nothing;
    return jsonb_build_object('ok', true);
end $function$;
revoke all on function public.vaishnava_split_login(uuid, uuid) from public, anon;
grant execute on function public.vaishnava_split_login(uuid, uuid) to authenticated;
