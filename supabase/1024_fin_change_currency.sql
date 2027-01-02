-- Смена валюты одним действием: у «выдано и сразу потрачено» (source_account_id — кто выдал в новой валюте)
-- и у заявки из чата до проведения. Держатель денег переходит на другой счёт того же отдела.
-- Тот же счёт или другой счёт того же отдела (другая валюта): держатель остаётся
create or replace function public.fin_private_same_holders(a uuid, b uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select a = b or exists (select 1 from fin_accounts x join fin_accounts y on y.department_id = x.department_id
                           where x.id = a and y.id = b);
$$;
revoke all on function public.fin_private_same_holders(uuid, uuid) from public, anon, authenticated;

create or replace function pg_temp.patch(s text, a text, b text) returns text language plpgsql as $$
begin
  if length(s) - length(replace(s, a, '')) <> length(a) then raise exception 'не найдено ровно раз: %', a; end if;
  return replace(s, a, b);
end $$;

do $mig$
declare s text := pg_get_functiondef('public.fin_change_operation(jsonb)'::regprocedure);
begin
  s := pg_temp.patch(s, 'v_account uuid; v_target uuid;', 'v_account uuid; v_target uuid; v_source uuid;');
  s := pg_temp.patch(s, $a$'comment', 'reason']$a$, $a$'comment', 'reason', 'source_account_id']$a$);
  s := pg_temp.patch(s, 'case when v_account = t_out.account_id then t_out', 'case when fin_private_same_holders(v_account, t_out.account_id) then t_out');
  s := pg_temp.patch(s, 'case when v_target = t_in.account_id then', 'case when fin_private_same_holders(v_target, t_in.account_id) then');
  s := pg_temp.patch(s, 'case when v_account = t_in.account_id then', 'case when fin_private_same_holders(v_account, t_in.account_id) then');
  s := pg_temp.patch(s, $a$'source_holder_person_id', t_out.holder_person_id$a$, $a$'source_holder_person_id', case when fin_private_same_holders(v_source, t_out.account_id) then t_out.holder_person_id end$a$);
  s := pg_temp.patch(s, $a$v_op.type = 'expense' and v_account = p.account_id and$a$, $a$v_op.type = 'expense' and fin_private_same_holders(v_account, p.account_id) and$a$);
  s := pg_temp.patch(s, 'if v_pair.id is not null and v_account <> t_out.account_id then',
    $a$v_source := coalesce(fin_private_get_uuid(payload, 'source_account_id', false), t_out.account_id);
    if v_pair.id is not null and v_account <> v_source then$a$);
  s := pg_temp.patch(s, 'from fin_accounts where id = t_out.account_id;', 'from fin_accounts where id = v_source;');
  s := pg_temp.patch(s, 'v_src.currency_code <> v_acc.currency_code', 'v_src.currency_code is distinct from v_acc.currency_code');
  s := pg_temp.patch(s, $a$'use_other_page' using detail = format('Деньги выдал счёт «%s» в другой валюте. Отмените операцию и внесите выдачу и трату заново'$a$,
    $a$'invalid_payload' using detail = format('Деньги выдал счёт «%s» в другой валюте. Выберите, с какого счёта они выданы в новой валюте'$a$);
  s := pg_temp.patch(s, $a$'source_account_id', t_out.account_id,$a$, $a$'source_account_id', v_source,$a$);
  execute s;
end $mig$;

-- Исправить валюту заявки до проведения — вместе с суммой (806)
drop function public.tg_set_draft_amount(uuid, numeric);
create function public.tg_set_draft_amount(p_id uuid, p_amount numeric, p_currency text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
DECLARE
  v_d tg_drafts%ROWTYPE;
  v_amount numeric := round(p_amount, 2);
  v_cur text;
  v_orig numeric;
  v_note text;
BEGIN
  IF NOT fin_is_admin(auth.uid()) THEN RETURN jsonb_build_object('ok', false, 'error', 'forbidden'); END IF;
  IF v_amount IS NULL OR v_amount <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Сумма должна быть больше нуля');
  END IF;

  SELECT * INTO v_d FROM tg_drafts WHERE id = p_id AND status = 'pending' FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found_or_resolved'); END IF;
  v_cur := COALESCE(NULLIF(p_currency, ''), v_d.currency);
  IF v_cur IS DISTINCT FROM v_d.currency THEN
    IF NOT EXISTS (SELECT 1 FROM fin_currencies WHERE code = v_cur) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Такой валюты нет');
    END IF;
    IF v_d.source_account_id IS NOT NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Счёт у заявки выбран в прежней валюте: попросите автора исправить сообщение в чате');
    END IF;
  END IF;
  IF v_amount = v_d.amount AND v_cur IS NOT DISTINCT FROM v_d.currency THEN RETURN jsonb_build_object('ok', true); END IF;

  v_orig := COALESCE(v_d.amount_original, v_d.amount);
  -- прежняя отметка об исправлении заменяется, а не копится при повторной правке
  v_note := NULLIF(btrim(regexp_replace(COALESCE(v_d.note, ''), '( · )?сумма исправлена: [^·]*', '', 'g')), '');
  IF v_cur IS DISTINCT FROM v_d.currency THEN
    v_note := concat_ws(' · ', v_note, format('валюта исправлена: %s → %s',
      fin_fmt_money(v_d.amount, v_d.currency), fin_fmt_money(v_amount, v_cur)));
  ELSIF v_amount <> v_orig THEN
    v_note := concat_ws(' · ', v_note, format('сумма исправлена: %s → %s',
      fin_fmt_money(v_orig, v_cur), fin_fmt_money(v_amount, v_cur)));
  END IF;

  UPDATE tg_drafts
     SET amount = v_amount,
         currency = v_cur,
         amount_original = CASE WHEN v_amount = v_orig THEN NULL ELSE v_orig END,
         note = v_note
   WHERE id = p_id;

  RETURN jsonb_build_object('ok', true);
END;
$$;
revoke all on function public.tg_set_draft_amount(uuid, numeric, text) from public, anon;
grant execute on function public.tg_set_draft_amount(uuid, numeric, text) to authenticated, service_role;
