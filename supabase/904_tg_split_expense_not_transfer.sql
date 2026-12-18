-- 904: расход с разбивкой на несколько статей — это трата, а не передача (ВГ 18.12.2026, «Телеграм-бот 5»).
-- В /мои (899), /сводке (900) и напоминании о сверке (901) «передача» определялась как
-- «у операции есть другая проводка». Расход из чата с разбивкой (одна операция, несколько строк
-- на том же счёте) попадал в «⚪ Отдал(а) (→ Кафе)» / «Возвращено и передано», а у Кафе со сдачей
-- без держателя пропадал совсем; в напоминании не считался тратой.
-- Теперь передача — только если у операции есть проводка на ДРУГОМ счёте или в обратную сторону
-- (передача от держателя держателю внутри одного счёта остаётся передачей).
-- Замер на сухом прогоне (/сводка 8 чатов и /мои держателей за 4 месяца): у Кафе без изменений;
-- приходы с разбивкой (Ашиш, Гест-хаус) ушли из «Выдано на руки» в «Приход», расходы с разбивкой
-- (Гест-хаус, Кухня, Поклонение) — из «Возвращено» в «Потрачено».
-- Правка точечная, текстом по действующим функциям: число замен проверяется.
DO $mig$
DECLARE v_def text; v_job record; v_n int;
BEGIN
  FOR v_job IN
    SELECT * FROM (VALUES
      ('public.tg_my_statement(bigint, uuid, integer, boolean)'::regprocedure, 2),
      ('public.tg_dept_summary(bigint, integer)'::regprocedure, 1),
      ('public.tg_reconcile_remind(boolean)'::regprocedure, 1)
    ) AS t(oid, cnt)
  LOOP
    v_def := pg_get_functiondef(v_job.oid);
    v_n := (length(v_def) - length(replace(v_def, 'p2.id <> p.id', ''))) / length('p2.id <> p.id');
    IF v_n <> v_job.cnt THEN
      RAISE EXCEPTION '%: ожидалось замен %, найдено %', v_job.oid, v_job.cnt, v_n;
    END IF;
    EXECUTE replace(v_def, 'p2.id <> p.id',
                    'p2.id <> p.id AND (p2.account_id <> p.account_id OR p2.direction <> p.direction)');
  END LOOP;
END
$mig$;
