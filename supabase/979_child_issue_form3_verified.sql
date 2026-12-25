-- 979: договорённость CRM «ребёнок» сильнее возраста по паспорту (ВГ 25.12.2026).
-- Дата сверена поданной Form III — 14 лет и старше больше не мешает перевести сделку в «Готов».
do $do$
declare s text; a text := 'when x.birth_date is not null and x.отмечен';
begin
  s := pg_get_functiondef('public.crm_deal_child_issue'::regproc);
  if (length(s)-length(replace(s,a,'')))/length(a) <> 1 then raise exception 'шаблон не найден один раз'; end if;
  s := replace(s, a, a || E'\n             and not exists (select 1 from form3_entries f where f.vaishnava_id = d.vaishnava_id and f.submitted_at is not null)');
  execute s;
end $do$;
