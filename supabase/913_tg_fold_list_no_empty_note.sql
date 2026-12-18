-- 913: строка без пояснения в сворачиваемом списке — без хвоста « · » (tg_escape(NULL) даёт пустую строку).
DO $mig$
DECLARE v text; f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['tg_dept_summary(bigint,integer)', 'tg_my_statement(bigint,uuid,integer,boolean)'] LOOP
    v := pg_get_functiondef(f::regprocedure);
    IF (length(v) - length(replace(v, $a$COALESCE(' · ' || tg_escape(note), '')$a$, ''))) / length($a$COALESCE(' · ' || tg_escape(note), '')$a$) <> 1 THEN
      RAISE EXCEPTION '913: % — нет места', f; END IF;
    EXECUTE replace(v, $a$COALESCE(' · ' || tg_escape(note), '')$a$, $a$CASE WHEN note IS NULL THEN '' ELSE ' · ' || tg_escape(note) END$a$);
  END LOOP;
END
$mig$;
