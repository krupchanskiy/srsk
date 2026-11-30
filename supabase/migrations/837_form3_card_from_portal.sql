-- Form III: данные с портала FRRO → карточка ШРСК (ВГ 30.11.2026).
-- Правило ВГ: номер анкеты в ШРСК есть — карточка полная, не трогаем; человека нашли на портале
-- по имени — карточка неполная, берём данные с портала.
--   • у проживания есть карточка → дописать только пустое (гражданство, паспорт, имя по паспорту, виза);
--     расхождения не перезаписываются, а возвращаются списком;
--   • бронь «на имя» → искать дубль (паспорт — сразу привязать; имя/фамилия/духовное — вернуть кандидатов
--     и ничего не создавать), иначе завести карточку и привязать к ней бронь и анкету.
-- Почту и телефон с портала не берём: карточка с почтой сама заводит вход (auto_create_auth_for_vaishnava).

create or replace function form3_card_from_portal(
    p_resident_id uuid,
    p_form3_id    text,
    p_given       text,          -- имя по паспорту (латиница, с портала)
    p_surname     text,          -- фамилия по паспорту
    p_first       text,          -- имя для карточки (как принято у нас: кириллица из брони или латиница)
    p_last        text,          -- фамилия для карточки
    p_spiritual   text,          -- духовное имя из брони, если есть
    p_citizenship text,          -- ISO3
    p_passport    text,
    p_visa_number text,
    p_visa_type   text,          -- как на портале: «e-VISA (e-TV)»
    p_existing    uuid default null,   -- выбрали карточку из кандидатов
    p_force_new   boolean default false -- кандидаты не те — завести новую
) returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
    r         residents;
    v_id      uuid;
    v_action  text;
    v_pass    text := nullif(upper(regexp_replace(coalesce(p_passport, ''), '\s', '', 'g')), '');
    v_type    text := nullif(trim(regexp_replace(coalesce(p_visa_type, ''), '\s*\(.*\)\s*$', '')), '');
    v_sub     text;
    v_cands   jsonb;
    v_doc     vaishnava_documents;
    v_v       vaishnavas;
    v_diff    text[] := '{}';
    v_me      uuid := (select id from vaishnavas where user_id = auth.uid() and not coalesce(is_deleted, false) limit 1);
begin
    if not is_superuser(auth.uid()) then
        raise exception 'Только суперпользователь' using errcode = '42501';
    end if;
    v_sub := coalesce(nullif(substring(p_visa_type from '\(([^)]+)\)'), ''), v_type);

    select * into r from residents where id = p_resident_id for update;
    if not found then raise exception 'Нет такого проживания'; end if;

    if r.vaishnava_id is not null then
        v_id := r.vaishnava_id;
        v_action := 'filled';
    elsif p_existing is not null then
        v_id := p_existing;
        v_action := 'linked_existing';
    else
        -- дубль по паспорту — та же карточка, без вопросов
        if v_pass is not null then
            select d.vaishnava_id into v_id
              from vaishnava_documents d join vaishnavas v on v.id = d.vaishnava_id
             where upper(regexp_replace(coalesce(d.passport_number, ''), '\s', '', 'g')) = v_pass
               and not coalesce(v.is_deleted, false)
             limit 1;
        end if;
        if v_id is not null then
            v_action := 'linked_by_passport';
        elsif not p_force_new then
            -- возможные дубли по имени — не создаём, спрашиваем
            select jsonb_agg(jsonb_build_object('id', v.id,
                       'name', coalesce(nullif(v.spiritual_name, ''), trim(coalesce(v.first_name, '') || ' ' || coalesce(v.last_name, ''))),
                       'civil', trim(coalesce(v.first_name, '') || ' ' || coalesce(v.last_name, '')),
                       'citizenship', v.citizenship, 'passport', d.passport_number))
              into v_cands
              from vaishnavas v left join vaishnava_documents d on d.vaishnava_id = v.id
             where not coalesce(v.is_deleted, false)
               and (   (lower(trim(v.last_name)) = lower(trim(p_last)) and lower(trim(v.first_name)) = lower(trim(p_first)))
                    or (lower(trim(v.last_name)) = lower(trim(p_surname))
                        and lower(trim(v.first_name)) = lower(split_part(trim(p_given), ' ', 1)))
                    or (upper(d.passport_surname) = upper(trim(p_surname)) and upper(split_part(d.passport_given_name, ' ', 1)) = upper(split_part(trim(p_given), ' ', 1)))
                    or (nullif(trim(p_spiritual), '') is not null and lower(trim(v.spiritual_name)) = lower(trim(p_spiritual))));
            if v_cands is not null then
                return jsonb_build_object('action', 'possible_dupes', 'candidates', v_cands);
            end if;
        end if;
        if v_id is null then
            insert into vaishnavas (spiritual_name, first_name, last_name, citizenship, notes)
            values (nullif(trim(p_spiritual), ''), nullif(trim(p_first), ''), nullif(trim(p_last), ''), p_citizenship,
                    'Карточка заведена по анкете FRRO ' || coalesce(p_form3_id, '') || ' (' || to_char(now(), 'DD.MM.YYYY') || ')')
            returning id into v_id;
            v_action := 'created';
        end if;
    end if;

    -- гражданство — только если пусто
    select * into v_v from vaishnavas where id = v_id;
    if v_v.citizenship is null and p_citizenship is not null then
        update vaishnavas set citizenship = p_citizenship where id = v_id;
    elsif v_v.citizenship is distinct from p_citizenship and p_citizenship is not null then
        v_diff := v_diff || ('гражданство: у нас ' || v_v.citizenship || ', на портале ' || p_citizenship);
    end if;

    -- документы — только пустые поля
    select * into v_doc from vaishnava_documents where vaishnava_id = v_id;
    if not found then
        insert into vaishnava_documents (vaishnava_id, passport_number, passport_surname, passport_given_name,
                                         visa_number, portal_visa_type, portal_visa_subtype, updated_at, updated_by)
        values (v_id, v_pass, nullif(upper(trim(p_surname)), ''), nullif(upper(trim(p_given)), ''),
                nullif(trim(p_visa_number), ''), v_type, v_sub, now(), v_me);
    else
        if v_doc.passport_number is not null and v_pass is not null
           and upper(regexp_replace(v_doc.passport_number, '\s', '', 'g')) <> v_pass then
            v_diff := v_diff || ('паспорт: у нас ' || v_doc.passport_number || ', на портале ' || v_pass);
        end if;
        if v_doc.visa_number is not null and nullif(trim(p_visa_number), '') is not null
           and upper(v_doc.visa_number) <> upper(trim(p_visa_number)) then
            v_diff := v_diff || ('виза: у нас ' || v_doc.visa_number || ', на портале ' || trim(p_visa_number));
        end if;
        update vaishnava_documents set
            passport_number     = coalesce(passport_number, v_pass),
            passport_surname    = coalesce(passport_surname, nullif(upper(trim(p_surname)), '')),
            passport_given_name = coalesce(passport_given_name, nullif(upper(trim(p_given)), '')),
            visa_number         = coalesce(visa_number, nullif(trim(p_visa_number), '')),
            portal_visa_type    = coalesce(portal_visa_type, v_type),
            portal_visa_subtype = coalesce(portal_visa_subtype, v_sub),
            updated_at = now(), updated_by = v_me
         where vaishnava_id = v_id;
    end if;

    -- бронь «на имя» и её анкета — к карточке
    if r.vaishnava_id is null then
        update residents set vaishnava_id = v_id, guest_name = null where id = p_resident_id and vaishnava_id is null;
    end if;
    update form3_entries set vaishnava_id = v_id, updated_at = now()
     where resident_id = p_resident_id and vaishnava_id is null;

    return jsonb_build_object('action', v_action, 'vaishnava_id', v_id, 'diff', to_jsonb(v_diff));
end
$$;

grant execute on function form3_card_from_portal(uuid, text, text, text, text, text, text, text, text, text, text, uuid, boolean) to authenticated;
