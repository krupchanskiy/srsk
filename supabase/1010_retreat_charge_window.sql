-- 1010: окно «Начислить и принять оплату» для наших ретритов (ВГ, 29.12.2026).
-- fin_retreat_overview — расчёт каждого участника для списка, только чтение.
-- fin_retreat_charge — условия, питание по дням, дополнительное и начисление одной операцией;
-- dry_run считает то же самое и ничего не записывает, поэтому цифры в окне и в записи совпадают.

create or replace function public.fin_private_retreat_person(p_participant uuid, p_retreat uuid, p_sync jsonb)
 returns jsonb language sql stable security definer set search_path to 'public'
as $function$
    select jsonb_build_object(
        'participant_id', p_participant,
        'no_deal', coalesce((p_sync->'result'->>'no_deal')::boolean, false),
        'frozen', coalesce((p_sync->'result'->>'frozen')::boolean, false),
        'changes', coalesce(p_sync->'changes', '[]'::jsonb),
        'deal_id', p_sync->'calc'->'deal_id', 'dates', p_sync->'calc'->'dates', 'blocks', p_sync->'calc'->'blocks',
        'currency', (select o_currency from fin_private_settlement_currency(p_participant, p_retreat)),
        'active', (select count(*) from fin_charges c where c.participant_id = p_participant and c.retreat_id = p_retreat
                      and not c.is_cancelled and c.kind <> 'extra'));
$function$;

create or replace function public.fin_retreat_overview(p_retreat uuid, p_ids uuid[])
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
declare
    v_out jsonb := '[]';
    v_id uuid;
    v_sync jsonb;
begin
    if not fin_is_admin(fin_actor()) then raise exception 'forbidden' using detail = 'Начисления видит администратор финансов'; end if;
    foreach v_id in array p_ids loop
        v_sync := fin_sync_charges_from_crm(v_id, p_retreat, 'preview');
        v_out := v_out || jsonb_build_array(fin_private_retreat_person(v_id, p_retreat, v_sync)
            || case when coalesce((v_sync->>'ok')::boolean, false) then '{}'::jsonb
                    else jsonb_build_object('error', v_sync->'error'->>'message') end);
    end loop;
    return v_out;
end;
$function$;

-- people: [{ participant_id, currency_code,
--            terms: [{ block, type: fixed|discount|free|clear, amount, percent, reason }],
--            extra: [{ id, kind, description, amount, occurred_on }],
--            meals: [payload fin_set_meal_skips] }]
-- mode: apply — начислить и пересчитать; new_only — только то, чего ещё нет
create or replace function public.fin_retreat_charge(payload jsonb)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare
    v_actor uuid;
    v_retreat uuid;
    v_dry boolean;
    v_mode text;
    v_person jsonb;
    v_pid uuid;
    v_deal uuid;
    v_cur text;
    v_new_cur text;
    x jsonb;
    v_block text;
    v_type text;
    v_reason text;
    v_last fin_charges%rowtype;
    v_main fin_charges%rowtype;
    v_n int;
    v_calc jsonb;
    v_gross numeric;
    v_net numeric;
    v_res jsonb;
    v_notes text[];
    v_out jsonb := '[]';
    v_detail text;
    v_label text;
    v_who text := '';
begin
    v_actor := fin_actor();
    if not fin_is_admin(v_actor) then raise exception 'forbidden' using detail = 'Начисляет администратор финансов'; end if;
    perform fin_private_assert_keys(payload, array['retreat_id', 'people', 'dry_run', 'mode']);
    v_retreat := fin_private_get_uuid(payload, 'retreat_id', true);
    v_dry := coalesce((payload->>'dry_run')::boolean, false);
    v_mode := coalesce(payload->>'mode', 'apply');
    if v_mode not in ('apply', 'new_only') then raise exception 'invalid_payload' using detail = 'mode: apply | new_only'; end if;
    if jsonb_typeof(payload->'people') is distinct from 'array' or jsonb_array_length(payload->'people') = 0 then
        raise exception 'invalid_payload' using detail = 'Не выбран ни один человек';
    end if;
    if exists (select 1 from fin_accounting_objects where retreat_id = v_retreat and legacy_inr_settlement) then
        raise exception 'legacy_inr_only' using detail = 'Ретрит на прежней системе расчёта: начисления правятся в карточке';
    end if;

    for v_person in select value from jsonb_array_elements(payload->'people') loop
        perform fin_private_assert_keys(v_person, array['participant_id', 'currency_code', 'terms', 'extra', 'meals']);
        v_pid := fin_private_get_uuid(v_person, 'participant_id', true);
        v_who := coalesce(fin_private_person_name(v_pid), '') || ': ';
        v_notes := '{}';
        v_new_cur := nullif(v_person->>'currency_code', '');
        v_cur := coalesce(v_new_cur, (select o_currency from fin_private_settlement_currency(v_pid, v_retreat)));
        select id into v_deal from crm_deals
         where vaishnava_id = v_pid and retreat_id = v_retreat and status <> 'cancelled'
         order by updated_at desc nulls last limit 1;

        for x in select value from jsonb_array_elements(coalesce(v_person->'meals', '[]')) loop
            if not exists (select 1 from residents where id = (x->>'resident_id')::uuid and vaishnava_id = v_pid) then
                raise exception 'invalid_payload' using detail = 'Проживание другого человека';
            end if;
            v_res := fin_set_meal_skips(x);
            if not coalesce((v_res->>'ok')::boolean, false) then
                raise exception 'invalid_payload' using detail = coalesce(v_res->'error'->>'message', 'Питание не сохранилось');
            end if;
            v_notes := v_notes || 'питание по дням'::text;
        end loop;

        for x in select value from jsonb_array_elements(coalesce(v_person->'terms', '[]')) loop
            v_block := x->>'block';
            v_type := x->>'type';
            v_reason := nullif(btrim(coalesce(x->>'reason', '')), '');
            v_label := case v_block when 'org_fee' then 'Оргвзнос' when 'accommodation' then 'Проживание' when 'meals' then 'Питание' end;
            if v_label is null or v_type not in ('fixed', 'discount', 'free', 'clear') then
                raise exception 'invalid_payload' using detail = 'Условие: блок и вид';
            end if;
            if v_type <> 'clear' and v_reason is null then
                if not v_dry then raise exception 'invalid_payload' using detail = v_label || ': впишите причину'; end if;
                v_reason := '…';
            end if;
            if v_type = 'fixed' and coalesce((x->>'amount')::numeric, -1) < 0 then
                raise exception 'invalid_payload' using detail = v_label || ': впишите сумму';
            end if;
            if v_type = 'discount' and not coalesce((x->>'percent')::numeric, 0) between 1 and 100 then
                raise exception 'invalid_payload' using detail = v_label || ': скидка от 1 до 100%';
            end if;

            -- условие — в сделку CRM: одна договорённость на обе стороны
            if v_deal is not null then
                if v_type = 'clear' then
                    delete from crm_deal_terms where deal_id = v_deal and block = v_block;
                else
                    insert into crm_deal_terms (deal_id, block, condition_type, percent, amount, currency, reason, manager_id, created_by)
                    values (v_deal, v_block, v_type, case when v_type = 'discount' then (x->>'percent')::numeric end,
                            case when v_type = 'fixed' then round((x->>'amount')::numeric, 2) end,
                            case when v_type = 'fixed' then v_cur end, v_reason,
                            (select id from vaishnavas where user_id = v_actor limit 1), v_actor)
                    on conflict (deal_id, block) do update
                       set condition_type = excluded.condition_type, percent = excluded.percent, amount = excluded.amount,
                           currency = excluded.currency, reason = excluded.reason, manager_id = excluded.manager_id, updated_at = now();
                end if;
            end if;

        end loop;

        -- валюта — после условий: пересчёт в неё уже видит новые условия и проходит один раз
        if v_new_cur is not null then
            perform fin_private_apply_settlement_currency(v_pid, v_retreat, v_new_cur, current_date, v_actor);
        end if;

        for x in select value from jsonb_array_elements(coalesce(v_person->'terms', '[]')) loop
            v_block := x->>'block';
            v_type := x->>'type';
            v_reason := coalesce(nullif(btrim(coalesce(x->>'reason', '')), ''), case when v_type <> 'clear' then '…' end);
            v_label := case v_block when 'org_fee' then 'Оргвзнос' when 'accommodation' then 'Проживание' else 'Питание' end;
            select * into v_last from fin_charges
             where participant_id = v_pid and retreat_id = v_retreat and kind = v_block::fin_charge_kind
             order by created_at desc limit 1;
            -- начислено из CRM (или ещё не начислено) — блок обновит синхронизация ниже
            if v_deal is null or (v_last.id is not null and (v_last.is_cancelled or v_last.creation_reason is distinct from 'crm_auto')) then
                v_main := null;
                select count(*) into v_n from fin_charges where participant_id = v_pid and retreat_id = v_retreat
                   and kind = v_block::fin_charge_kind and not is_cancelled;
                select * into v_main from fin_charges where participant_id = v_pid and retreat_id = v_retreat
                   and kind = v_block::fin_charge_kind and not is_cancelled
                   and (creation_reason = 'crm_auto' or v_n = 1) order by created_at limit 1;
                if v_n > 0 and v_main.id is null then
                    raise exception 'invalid_payload' using detail = v_label || ': несколько ручных строк, исправьте нужную отдельно';
                end if;
                v_calc := case when v_deal is not null then crm_calc_participation(v_deal)->'blocks'->v_block end;
                v_gross := coalesce((v_calc->'standard'->>v_cur)::numeric, v_main.amount);
                v_net := case v_type when 'fixed' then round((x->>'amount')::numeric, 2)
                                     when 'free' then 0
                                     when 'discount' then round(v_gross * (1 - (x->>'percent')::numeric / 100), 2)
                                     else (v_calc->'final'->>v_cur)::numeric end;
                if v_net is null then
                    raise exception 'invalid_payload' using detail = v_label || ': в прайсе ретрита нет цены, впишите сумму';
                end if;
                v_gross := greatest(coalesce(v_gross, v_net), v_net);
                if v_main.id is not null then
                    v_res := fin_cancel_charge(jsonb_build_object('charge_id', v_main.id, 'reason',
                        format('Перерасчёт: было %s → стало %s. %s', fin_private_fmt_money(v_main.amount - v_main.discount_amount, v_main.currency_code),
                               fin_private_fmt_money(v_net, v_cur), coalesce(v_reason, 'Как в прайсе'))));
                    if not coalesce((v_res->>'ok')::boolean, false) then
                        raise exception 'invalid_payload' using detail = v_res->'error'->>'message';
                    end if;
                end if;
                v_res := fin_create_charge(jsonb_build_object('rows', jsonb_build_array(jsonb_build_object(
                    'id', gen_random_uuid(), 'participant_id', v_pid, 'retreat_id', v_retreat, 'kind', v_block,
                    'description', coalesce(v_main.description, v_label), 'quantity', 1, 'unit_price', v_gross,
                    'discount_amount', v_gross - v_net, 'discount_reason', coalesce(v_reason, 'Условия CRM'),
                    'creation_reason', case when v_main.id is null then coalesce(v_reason, 'Как в прайсе')
                        else format('Перерасчёт: %s (было %s)', coalesce(v_reason, 'как в прайсе'),
                                    fin_private_fmt_money(v_main.amount - v_main.discount_amount, v_main.currency_code)) end))));
                if not coalesce((v_res->>'ok')::boolean, false) then
                    raise exception 'invalid_payload' using detail = v_res->'error'->>'message';
                end if;
            end if;
            v_notes := v_notes || (lower(v_label) || ' — ' || case v_type
                when 'fixed' then fin_private_fmt_money((x->>'amount')::numeric, v_cur)
                when 'discount' then 'скидка ' || (x->>'percent') || '%'
                when 'free' then 'не берём' else 'как в прайсе' end
                || case when v_type <> 'clear' then ' (' || v_reason || ')' else '' end);
        end loop;

        v_res := fin_sync_charges_from_crm(v_pid, v_retreat, v_mode);
        if not coalesce((v_res->>'ok')::boolean, false) then
            raise exception 'invalid_payload' using detail = coalesce(v_res->'error'->>'message', 'Расчёт не получился');
        end if;
        x := v_res;

        if jsonb_array_length(coalesce(v_person->'extra', '[]')) > 0 then
            v_res := fin_create_charge(jsonb_build_object('rows', (select jsonb_agg(jsonb_build_object(
                'id', r->>'id', 'participant_id', v_pid, 'retreat_id', v_retreat, 'kind', coalesce(r->>'kind', 'extra'),
                'description', r->>'description', 'quantity', 1, 'unit_price', r->>'amount',
                'occurred_on', r->>'occurred_on', 'creation_reason', 'Окно начисления')) from jsonb_array_elements(v_person->'extra') r)));
            if not coalesce((v_res->>'ok')::boolean, false) then
                raise exception 'invalid_payload' using detail = v_res->'error'->>'message';
            end if;
        end if;

        if v_deal is not null and cardinality(v_notes) > 0 then
            insert into crm_communications (deal_id, type, direction, summary, content, created_by)
            select v_deal, 'placement', 'internal', s, s, (select id from vaishnavas where user_id = v_actor limit 1)
              from (select 'Финансы, условия: ' || array_to_string(array(select distinct n from unnest(v_notes) n), '; ') s) z;
        end if;

        v_out := v_out || jsonb_build_array(fin_private_retreat_person(v_pid, v_retreat, x) || jsonb_build_object(
            'balance', fin_private_participant_balance_v2(v_pid, v_retreat),
            'charges', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'description', c.description,
                            'net', c.amount - c.discount_amount, 'amount', c.amount, 'discount', c.discount_amount,
                            'currency', c.currency_code, 'reason', c.discount_reason, 'auto', c.creation_reason = 'crm_auto')
                            order by c.created_at, c.kind), '[]'::jsonb)
                          from fin_charges c where c.participant_id = v_pid and c.retreat_id = v_retreat and not c.is_cancelled)));
    end loop;
    if v_dry then raise exception 'dry_run_done'; end if;
    return jsonb_build_object('ok', true, 'result', v_out, 'warnings', '[]'::jsonb);
exception when others then
    if sqlerrm = 'dry_run_done' then
        return jsonb_build_object('ok', true, 'dry_run', true, 'result', v_out, 'warnings', '[]'::jsonb);
    end if;
    get stacked diagnostics v_detail = pg_exception_detail;
    if sqlerrm ~ '^[a-z_]{3,60}$' then
        return jsonb_build_object('ok', false, 'error', jsonb_build_object('code', sqlerrm, 'message', v_who || coalesce(nullif(v_detail, ''), sqlerrm)));
    end if;
    return jsonb_build_object('ok', false, 'error', jsonb_build_object('code', 'internal_error', 'message', v_who || sqlerrm));
end;
$function$;

revoke all on function public.fin_private_retreat_person(uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.fin_retreat_overview(uuid, uuid[]) from public, anon;
revoke all on function public.fin_retreat_charge(jsonb) from public, anon;
grant execute on function public.fin_retreat_overview(uuid, uuid[]) to authenticated;
grant execute on function public.fin_retreat_charge(jsonb) to authenticated;
