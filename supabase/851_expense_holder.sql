-- 851: «Чьи деньги» в расходе с сайта (ВГ 03.12.2026).
-- У департамента бывает несколько держателей (Поклонение: трое). Бот ставит
-- держателя расходу сам (tg_post_draft), а форма сайта не могла — расход
-- записывался ни на кого. Теперь строка расхода может нести holder_person_id:
-- проверяем, что человек держит деньги департамента счёта, создаём расход
-- прежним путём (без этого ключа) и проставляем держателя проводке — как бот.
CREATE OR REPLACE FUNCTION fin_create_expense(payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r jsonb;
  v_res jsonb;
  v_holder uuid;
BEGIN
  IF jsonb_typeof(payload->'rows') IS DISTINCT FROM 'array'
     OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(payload->'rows') x WHERE x ? 'holder_person_id') THEN
    RETURN fin_private_create_flow('expense', payload);
  END IF;

  FOR r IN SELECT x FROM jsonb_array_elements(payload->'rows') x LOOP
    v_holder := NULLIF(r->>'holder_person_id', '')::uuid;
    CONTINUE WHEN v_holder IS NULL;
    IF NOT EXISTS (
      SELECT 1 FROM fin_accounts a
        JOIN fin_department_holders h ON h.department_id = a.department_id
       WHERE a.id = NULLIF(r->>'account_id', '')::uuid
         AND h.vaishnava_id = v_holder AND h.is_active
    ) THEN
      RETURN jsonb_build_object('ok', false, 'error', jsonb_build_object(
        'code', 'invalid_payload',
        'message', 'Этот человек не держит деньги департамента выбранного счёта'));
    END IF;
  END LOOP;

  v_res := fin_private_create_flow('expense', jsonb_set(payload, '{rows}',
    (SELECT jsonb_agg(x - 'holder_person_id') FROM jsonb_array_elements(payload->'rows') x)));
  IF NOT COALESCE((v_res->>'ok')::boolean, false) THEN
    RETURN v_res;
  END IF;

  -- проводка расхода = id строки; при повторе запроса строк с новыми id нет — ничего не меняем
  UPDATE fin_postings p SET holder_person_id = NULLIF(x->>'holder_person_id', '')::uuid
    FROM jsonb_array_elements(payload->'rows') x
   WHERE NULLIF(x->>'holder_person_id', '') IS NOT NULL
     AND p.id = (x->>'id')::uuid
     AND p.account_id = (x->>'account_id')::uuid
     AND p.holder_person_id IS NULL;

  RETURN v_res;
END;
$$;
