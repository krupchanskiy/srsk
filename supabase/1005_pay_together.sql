-- 1005: «Платят вместе» (ВГ, 28.12.2026). Гость без события платит за нескольких —
-- связка сохраняется уже с начисления, и начисление или оплата любого из них снова
-- открывает всех. Начислений и платежей не касается: это только список, кого показать.
create table if not exists public.fin_pay_group_members (
    id uuid primary key default gen_random_uuid(),
    group_id uuid not null,
    -- без unique: слияние дублей карточек (merge_vaishnavas) переносит ссылку как есть
    participant_id uuid references public.vaishnavas(id) on delete cascade,
    -- в шахматке только имя, карточки ещё нет: появится — человек берётся из проживания.
    -- FK нет намеренно: таблица не должна стать связью residents ↔ vaishnavas для PostgREST
    resident_id uuid,
    is_payer boolean not null default false,
    created_by uuid,
    created_at timestamptz not null default now(),
    check (num_nonnulls(participant_id, resident_id) = 1)
);
create index if not exists fin_pay_group_members_participant on public.fin_pay_group_members (participant_id);
create index if not exists fin_pay_group_members_group on public.fin_pay_group_members (group_id);
alter table public.fin_pay_group_members enable row level security;
revoke all on public.fin_pay_group_members from anon, authenticated;

-- Участники связок с учётом карточек, появившихся после записи
create or replace function public.fin_private_pay_group_people()
 returns table (o_id uuid, o_group uuid, o_person uuid, o_resident uuid, o_name text, o_payer boolean, o_at timestamptz)
 language sql stable security definer set search_path to 'public'
as $function$
    select m.id, m.group_id, coalesce(m.participant_id, r.vaishnava_id),
           case when m.participant_id is null and r.vaishnava_id is null then r.id end,
           coalesce(nullif(fin_private_person_name(coalesce(m.participant_id, r.vaishnava_id)), ''), r.guest_name),
           m.is_payer, m.created_at
      from fin_pay_group_members m
      left join residents r on r.id = m.resident_id
     where m.participant_id is not null or r.id is not null;
$function$;

-- Все, кто платит вместе с этими людьми (p_ids — карточки, p_residents — проживания без карточки)
create or replace function public.fin_pay_group_get(p_ids uuid[], p_residents uuid[] default '{}')
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
begin
    if not fin_can_read_all() then raise exception 'forbidden' using detail = 'Недостаточно прав'; end if;
    return coalesce((
        select jsonb_agg(jsonb_build_object('group_id', z.o_group, 'participant_id', z.o_person, 'resident_id', z.o_resident,
                                            'name', z.o_name, 'is_payer', z.payer) order by z.payer desc, z.o_name)
          from (select p.o_group, p.o_person, p.o_resident, max(p.o_name) o_name, bool_or(p.o_payer) payer
                  from fin_private_pay_group_people() p
                 where p.o_group in (select distinct on (coalesce(x.o_person, x.o_resident)) x.o_group
                                       from fin_private_pay_group_people() x
                                      where x.o_person = any (p_ids) or x.o_resident = any (p_residents)
                                      order by coalesce(x.o_person, x.o_resident), x.o_at desc)
                 group by 1, 2, 3) z), '[]'::jsonb);
end;
$function$;

-- members — карточки, residents — проживания без карточки: кто платит вместе (меньше двух — связки нет);
-- remove — кого вывести; split — разбить связки этих людей целиком
create or replace function public.fin_pay_group_save(payload jsonb)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare
    v_actor uuid;
    v_members uuid[];
    v_residents uuid[];
    v_remove uuid[];
    v_all uuid[];
    v_payer uuid;
    v_group uuid := gen_random_uuid();
    v_detail text;
begin
    v_actor := fin_actor();
    if not fin_is_admin(v_actor) then
        raise exception 'forbidden' using detail = 'Кто платит вместе, меняет администратор финансов';
    end if;
    perform fin_private_assert_keys(payload, array['members', 'residents', 'remove', 'payer_id', 'split']);
    v_payer := fin_private_get_uuid(payload, 'payer_id', false);
    select coalesce(array_agg(distinct x::uuid), '{}') into v_members from jsonb_array_elements_text(coalesce(payload->'members', '[]')) x;
    select coalesce(array_agg(distinct x::uuid), '{}') into v_residents from jsonb_array_elements_text(coalesce(payload->'residents', '[]')) x;
    select coalesce(array_agg(distinct x::uuid), '{}') into v_remove from jsonb_array_elements_text(coalesce(payload->'remove', '[]')) x;
    if (select count(*) from vaishnavas where id = any (v_members)) <> cardinality(v_members)
       or (select count(*) from residents where id = any (v_residents)) <> cardinality(v_residents) then
        raise exception 'invalid_payload' using detail = 'Гость не найден';
    end if;
    -- карточка у проживания уже появилась — считаем по карточке
    select coalesce(array_agg(distinct x), '{}') into v_members from (
        select unnest(v_members) x union select vaishnava_id from residents where id = any (v_residents) and vaishnava_id is not null) z;
    select coalesce(array_agg(id), '{}') into v_residents from residents where id = any (v_residents) and vaishnava_id is null;
    v_all := v_members || v_residents;
    if cardinality(v_all) = 0 then raise exception 'invalid_payload' using detail = 'Нужен хотя бы один гость'; end if;

    perform pg_advisory_xact_lock(hashtext('fin_pay_group'));
    if coalesce((payload->>'split')::boolean, false) then
        delete from fin_pay_group_members where group_id in
            (select o_group from fin_private_pay_group_people() where coalesce(o_person, o_resident) = any (v_all));
        return jsonb_build_object('ok', true, 'result', jsonb_build_object('group_id', null), 'warnings', '[]'::jsonb);
    end if;
    delete from fin_pay_group_members where id in
        (select o_id from fin_private_pay_group_people() where coalesce(o_person, o_resident) = any (v_all || v_remove));
    if cardinality(v_all) > 1 then
        if v_payer is null or not v_payer = any (v_all) then v_payer := v_all[1]; end if;
        insert into fin_pay_group_members (group_id, participant_id, is_payer, created_by)
        select v_group, m, m = v_payer, v_actor from unnest(v_members) m;
        insert into fin_pay_group_members (group_id, resident_id, is_payer, created_by)
        select v_group, m, m = v_payer, v_actor from unnest(v_residents) m;
    end if;
    -- остался один — это уже не связка
    delete from fin_pay_group_members where group_id in
        (select group_id from fin_pay_group_members group by 1 having count(*) < 2);
    return jsonb_build_object('ok', true, 'result', jsonb_build_object('group_id',
        case when cardinality(v_all) > 1 then v_group end), 'warnings', '[]'::jsonb);
exception when others then
    get stacked diagnostics v_detail = pg_exception_detail;
    if sqlerrm ~ '^[a-z_]{3,60}$' then
        return jsonb_build_object('ok', false, 'error', jsonb_build_object('code', sqlerrm, 'message', coalesce(nullif(v_detail, ''), sqlerrm)));
    end if;
    return jsonb_build_object('ok', false, 'error', jsonb_build_object('code', 'internal_error', 'message', sqlerrm));
end;
$function$;
revoke all on function public.fin_private_pay_group_people() from public, anon, authenticated;
revoke all on function public.fin_pay_group_get(uuid[], uuid[]) from public, anon;
revoke all on function public.fin_pay_group_save(jsonb) from public, anon;
grant execute on function public.fin_pay_group_get(uuid[], uuid[]) to authenticated;
grant execute on function public.fin_pay_group_save(jsonb) to authenticated;
