-- 942: «Поддержание ШРСК» — какие номера и в какие дни занимал ретрит (ВГ 21.12: вместо «в среднем N номеров»)
-- Те же номера, что в расчёте долей (fin_upkeep_rooms): день × номер × ретрит × доля номера.
-- Доля < 1 — номер в этот день делили люди разных ретритов.
CREATE OR REPLACE FUNCTION public.fin_upkeep_room_days(p_month date, p_kind text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_m date := date_trunc('month', p_month)::date;
  v_end date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_from date := v_m;
BEGIN
  IF NOT public.is_superuser(auth.uid()) THEN
    RAISE EXCEPTION 'forbidden' USING DETAIL = 'Поддержание ШРСК видят только суперпользователи';
  END IF;
  IF p_kind NOT IN ('electricity', 'service') THEN
    RAISE EXCEPTION 'bad kind %', p_kind;
  END IF;
  IF p_kind = 'service' THEN
    v_from := greatest(v_m, fin_private_upkeep_cfg('service_since')::date);
    IF v_from > v_end THEN RETURN '[]'::jsonb; END IF;
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('d', rm.d, 'retreat_id', rm.retreat_id, 'share', round(rm.share, 4),
             'room', coalesce(b.name_ru || ', ', '') || '№ ' || ro.number) ORDER BY b.name_ru, ro.number, rm.d)
    FROM fin_upkeep_rooms(v_from, v_end, p_kind) rm
    JOIN rooms ro ON ro.id = rm.room_id
    LEFT JOIN buildings b ON b.id = ro.building_id), '[]'::jsonb);
END $$;

REVOKE ALL ON FUNCTION public.fin_upkeep_room_days(date, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.fin_upkeep_room_days(date, text) TO authenticated;
