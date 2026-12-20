-- 932: кнопка «000» на клавиатуре сверки (ВГ 20.12): 12 000 = «12» + «000».
-- В начале набора «000» = «0». Не больше 9 цифр.

DO $$
DECLARE v_def text; v_new text;
BEGIN
  v_def := pg_get_functiondef('public.tg_reconcile_key'::regproc);
  v_new := replace(v_def, $a$IF p_key = 'b' OR p_key ~ '^[0-9]$' THEN$a$,
                          $a$IF p_key = 'b' OR p_key ~ '^([0-9]|000)$' THEN$a$);
  v_new := replace(v_new, $a$IF length(v_typed) < 9 THEN v_typed := v_typed || p_key; END IF;$a$,
                          $a$IF v_typed = '' AND p_key = '000' THEN p_key := '0'; END IF;
      IF length(v_typed) + length(p_key) <= 9 THEN v_typed := v_typed || p_key; END IF;$a$);
  IF length(v_new) - length(v_def) < 60 THEN RAISE EXCEPTION 'tg_reconcile_key: места не найдены'; END IF;
  EXECUTE v_new;
END $$;
