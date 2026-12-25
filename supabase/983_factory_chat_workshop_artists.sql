-- 983: чат Завода — «мастерская» и «художники» в тексте (ВГ, 25.12.2026).
-- Завод платит за Мастерскую → пишет «(мастерская)», за ретрит художников → «(художники)».
-- Получатель в обоих случаях — Мастерская, что бы ни стояло после «заказчик»: раньше
-- «Сундара Говинда» находился как Кухня (Сундара Рупа), а два совпадения давали «не понял».
-- Ретрит по слову «художники» ставит окно проведения (fin-inbox.js).
-- Швейная мастерская — это Поклонение, её правило не касается. Другие чаты не меняются.

CREATE OR REPLACE FUNCTION tg_factory_workshop(p_text text, p_exclude uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT m.id FROM fin_departments m
   WHERE m.name = 'Мастерская'
     AND EXISTS (SELECT 1 FROM fin_departments z WHERE z.name = 'Завод' AND z.id = p_exclude)
     AND lower(p_text) ~ 'мастерск|художник'
     AND lower(p_text) !~ 'швейн';
$$;
REVOKE ALL ON FUNCTION tg_factory_workshop(text, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.tg_match_department(p_text text, p_exclude uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH t AS (SELECT lower(translate(p_text, 'Ёё', 'Ее')) AS txt),
  keys AS (
    SELECT d.id, lower(translate(left(d.name, 4), 'Ёё', 'Ее')) AS k
    FROM fin_departments d
    UNION ALL
    SELECT d.id, lower(translate(left(COALESCE(NULLIF(v.spiritual_name,''),
             trim(COALESCE(v.first_name,'') || ' ' || COALESCE(v.last_name,''))), 4), 'Ёё', 'Ее'))
    FROM fin_departments d JOIN vaishnavas v ON v.id = d.responsible_person_id
  ),
  hits AS (
    SELECT DISTINCT k.id FROM keys k, t
    WHERE length(k.k) >= 3 AND t.txt LIKE '%' || k.k || '%'
      AND k.id <> COALESCE(p_exclude, '00000000-0000-0000-0000-000000000000')
  )
  SELECT COALESCE(tg_factory_workshop(p_text, p_exclude),
                  (SELECT id FROM hits WHERE (SELECT count(*) FROM hits) = 1));
$function$;
