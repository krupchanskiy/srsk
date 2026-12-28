-- 1006: группа «платят вместе» — постоянная запись с названием, и пометка «G» / «G1», «G2» в шахматке
-- (ВГ, 28.12.2026). Одинаково для семьи и группы. Связка только денежная: места, даты и статус у каждого свои.
create table if not exists public.fin_pay_groups (
    id uuid primary key default gen_random_uuid(),
    name text,
    created_by uuid,
    created_at timestamptz not null default now()
);
alter table public.fin_pay_groups enable row level security;
revoke all on public.fin_pay_groups from anon, authenticated;
insert into public.fin_pay_groups (id, created_at)
select group_id, min(created_at) from public.fin_pay_group_members group by 1 on conflict do nothing;

-- members — карточки, residents — проживания без карточки: кто платит вместе (меньше двух — связки нет);
-- remove — кого вывести; split — разбить связки этих людей целиком; name — название группы («Семья Патель»).
-- Пересохранили тех же людей — группа прежняя: её номер в шахматке и название не меняются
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
    v_group uuid;
    v_detail text;
begin
    v_actor := fin_actor();
    if not fin_is_admin(v_actor) then
        raise exception 'forbidden' using detail = 'Кто платит вместе, меняет администратор финансов';
    end if;
    perform fin_private_assert_keys(payload, array['members', 'residents', 'remove', 'payer_id', 'split', 'name']);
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
        delete from fin_pay_groups g where not exists (select 1 from fin_pay_group_members m where m.group_id = g.id);
        return jsonb_build_object('ok', true, 'result', jsonb_build_object('group_id', null), 'warnings', '[]'::jsonb);
    end if;
    -- прежняя группа, если из неё никто не остаётся за бортом (иначе это другая, новая)
    select g.id into v_group from fin_pay_groups g
     where exists (select 1 from fin_private_pay_group_people() p where p.o_group = g.id and coalesce(p.o_person, p.o_resident) = any (v_all))
       and not exists (select 1 from fin_private_pay_group_people() p where p.o_group = g.id
                          and not coalesce(p.o_person, p.o_resident) = any (v_all || v_remove))
     order by g.created_at, g.id limit 1;
    delete from fin_pay_group_members where id in
        (select o_id from fin_private_pay_group_people() where coalesce(o_person, o_resident) = any (v_all || v_remove));
    if cardinality(v_all) > 1 then
        if v_payer is null or not v_payer = any (v_all) then v_payer := v_all[1]; end if;
        if v_group is null then insert into fin_pay_groups (created_by) values (v_actor) returning id into v_group; end if;
        if payload ? 'name' then
            update fin_pay_groups set name = nullif(left(btrim(coalesce(payload->>'name', '')), 60), '') where id = v_group;
        end if;
        insert into fin_pay_group_members (group_id, participant_id, is_payer, created_by)
        select v_group, m, m = v_payer, v_actor from unnest(v_members) m;
        insert into fin_pay_group_members (group_id, resident_id, is_payer, created_by)
        select v_group, m, m = v_payer, v_actor from unnest(v_residents) m;
    end if;
    -- остался один — это уже не связка
    delete from fin_pay_group_members where group_id in
        (select group_id from fin_pay_group_members group by 1 having count(*) < 2);
    delete from fin_pay_groups g where not exists (select 1 from fin_pay_group_members m where m.group_id = g.id);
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

-- Пометки для шахматки и списка гостей: кто в группе, кто платит, без сумм — видит любой сотрудник.
-- Одна группа на эти даты — «G», несколько — «G1», «G2». Номер берётся по порядку создания среди
-- пересекающихся по датам и не меняется, когда другая группа уехала (её проживания остаются в базе)
create or replace function public.fin_pay_group_marks()
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
declare
    v_stays jsonb;
    v_no jsonb := '{}';
    v_out jsonb := '[]';
    v_near uuid[];
    g record;
    n int;
begin
    if not is_staff(auth.uid()) then raise exception 'forbidden'; end if;
    -- проживания без события у людей группы; прошлогодние визиты до появления группы не в счёт
    select coalesce(jsonb_agg(jsonb_build_object('g', p.o_group, 'r', r.id, 'a', r.check_in, 'b', coalesce(r.check_out, r.check_in))), '[]')
      into v_stays
      from (select distinct o_group, o_person, o_resident from fin_private_pay_group_people()) p
      join fin_pay_groups pg on pg.id = p.o_group
      join residents r on r.id = p.o_resident or (p.o_person is not null and r.vaishnava_id = p.o_person)
      join resident_categories rc on rc.id = r.category_id and rc.slug in ('guest', 'visiting_volunteer')
     where r.retreat_id is null and r.status in ('confirmed', 'checked_out')
       and coalesce(r.check_out, r.check_in) >= pg.created_at::date - 60;
    for g in select pg.id, pg.name from fin_pay_groups pg
              where exists (select 1 from jsonb_array_elements(v_stays) s where (s->>'g')::uuid = pg.id)
              order by pg.created_at, pg.id loop
        select coalesce(array_agg(distinct (y->>'g')::uuid), '{}') into v_near
          from jsonb_array_elements(v_stays) x, jsonb_array_elements(v_stays) y
         where (x->>'g')::uuid = g.id and (y->>'g')::uuid <> g.id
           and (x->>'a')::date <= (y->>'b')::date and (y->>'a')::date <= (x->>'b')::date;
        select min(i) into n from generate_series(1, cardinality(v_near) + 1) i
         where not exists (select 1 from unnest(v_near) k where (v_no->>k::text)::int = i);
        v_no := v_no || jsonb_build_object(g.id::text, n);
        v_out := v_out || jsonb_build_array(jsonb_build_object(
            'group_id', g.id, 'name', g.name, 'label', case when cardinality(v_near) = 0 then 'G' else 'G' || n end,
            'stays', (select jsonb_agg(s->>'r') from jsonb_array_elements(v_stays) s where (s->>'g')::uuid = g.id),
            'members', (select jsonb_agg(jsonb_build_object('participant_id', z.o_person, 'resident_id', z.o_resident,
                                                            'name', z.o_name, 'is_payer', z.payer) order by z.payer desc, z.o_name)
                          from (select p.o_person, p.o_resident, max(p.o_name) o_name, bool_or(p.o_payer) payer
                                  from fin_private_pay_group_people() p where p.o_group = g.id group by 1, 2) z)));
    end loop;
    return v_out;
end;
$function$;
revoke all on function public.fin_pay_group_marks() from public, anon;
grant execute on function public.fin_pay_group_marks() to authenticated;

insert into public.translations (key, ru, en, hi, context) values
    ('timeline_pay_together', 'Платят вместе', 'Paying together', 'साथ में भुगतान', 'Шахматка'),
    ('timeline_pay_payer', 'Главный, кто платит', 'Main payer', 'मुख्य भुगतानकर्ता', 'Шахматка'),
    ('timeline_pay_each', 'Каждый платит за себя', 'Everyone pays separately', 'हर कोई अलग भुगतान करता है', 'Шахматка'),
    ('timeline_pay_split', 'Разбить группу', 'Split the group', 'समूह अलग करें', 'Шахматка'),
    ('timeline_pay_group_debt', 'Долг группы', 'Group debt', 'समूह का बकाया', 'Шахматка'),
    ('timeline_pay_group_name', 'Название, если нужно: Семья Патель', 'Name, optional: Patel family', 'नाम, वैकल्पिक: पटेल परिवार', 'Шахматка'),
    ('timeline_pay_in_room', 'В номере ещё', 'Also in the room', 'कमरे में और', 'Шахматка'),
    ('timeline_pay_split_confirm', 'Разбить группу? Каждый будет платить отдельно. Начисления и внесённые деньги не изменятся', 'Split the group? Everyone will pay separately. Charges and payments already made will not change', 'समूह अलग करें? हर कोई अलग भुगतान करेगा। लगाए गए शुल्क और जमा राशि नहीं बदलेगी', 'Шахматка'),
    ('timeline_pay_charge', 'Начислить', 'Charge', 'शुल्क लगाएँ', 'Шахматка'),
    ('timeline_pay_accept', 'Принять оплату', 'Accept payment', 'भुगतान लें', 'Шахматка'),
    ('timeline_pay_accept_group', 'Принять оплату за группу', 'Accept payment for the group', 'समूह का भुगतान लें', 'Шахматка')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi;
