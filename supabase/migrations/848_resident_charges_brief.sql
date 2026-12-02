-- Предупреждение при удалении проживания (ВГ 02.12.2026): если к записи привязаны начисления,
-- шахматка спрашивает ещё раз. Иначе начисление теряет ссылку (ON DELETE SET NULL), а новая
-- запись того же человека получает серый $ «не начислено», хотя оплата уже есть (ГД №13).
-- fin_charges закрыта для страниц, поэтому только краткий список через функцию.
create or replace function public.resident_charges_brief(p_resident uuid)
returns table(description text, amount numeric, currency_code text)
language plpgsql stable security definer set search_path to 'public'
as $$
begin
    if not is_staff(auth.uid()) then raise exception 'forbidden'; end if;
    return query
    select c.description, c.amount - coalesce(c.discount_amount, 0), c.currency_code::text
      from fin_charges c
     where c.resident_id = p_resident and not c.is_cancelled
     order by c.occurred_on, c.created_at;
end;
$$;

revoke all on function public.resident_charges_brief(uuid) from public, anon;
grant execute on function public.resident_charges_brief(uuid) to authenticated;
