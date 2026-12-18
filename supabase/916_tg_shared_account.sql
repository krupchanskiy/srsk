-- 916: «общий счёт» в чатах без держателей (ВГ 18.12.2026, «Телеграм-бот 6»).
-- Завод — один счёт на двоих (Вамши-прия и Акшара), Ашиш, Гест-хаус, Кухня — пишет один человек.
-- Правило: у департамента нет активных держателей → бот показывает весь счёт департамента:
--   /мои у любого — весь счёт («Счёт департамента — Завод», Получено/Потрачено/Отдано, ждущие заявки всех);
--   «🧮 Сверить» может любой, сверяется остаток всего счёта, в журнал пишется, кто пересчитал;
--   /сводка — блок «Счёт «Завод»» вместо «Без держателя», с датой сверки;
--   напоминание о сверке — ответственному за счёт (fin_accounts.responsible_person_id);
--   выдача на счёт — без строки «Кому: не указано».
-- Появился держатель — всё само переходит на «по людям» (остаток «без держателя» переносить fin_reassign_holder).
-- Данные и сайт не меняются.

CREATE OR REPLACE FUNCTION pg_temp.patch(v text, s text, r text, n int, tag text) RETURNS text
LANGUAGE plpgsql AS $$
BEGIN
  IF (length(v) - length(replace(v, s, ''))) / length(s) <> n THEN
    RAISE EXCEPTION '916 %: ожидалось % вхождений «%», найдено %', tag, n, s, (length(v) - length(replace(v, s, ''))) / length(s);
  END IF;
  RETURN replace(v, s, r);
END $$;

CREATE OR REPLACE FUNCTION tg_dept_is_shared(p_dept uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT NOT EXISTS (SELECT 1 FROM fin_department_holders fh WHERE fh.department_id = p_dept AND fh.is_active);
$$;

DO $mig$
DECLARE v text;
BEGIN
  -- 1. /мои
  v := pg_get_functiondef('tg_my_statement'::regproc);
  v := pg_temp.patch(v, 'v_dept uuid; v_dept_name text;', 'v_dept uuid; v_shared boolean; v_dept_name text;', 1, 'мои/decl');
  v := pg_temp.patch(v, 'SELECT name INTO v_dept_name FROM fin_departments WHERE id = v_dept;',
    E'SELECT name INTO v_dept_name FROM fin_departments WHERE id = v_dept;\n  v_shared := tg_dept_is_shared(v_dept);  -- 916', 1, 'мои/shared');
  v := pg_temp.patch(v, 'person_id = p_person AND matched', '(v_shared OR person_id = p_person) AND matched', 2, 'мои/сверка');
  v := pg_temp.patch(v, 'p.holder_person_id = p_person', 'p.holder_person_id IS NOT DISTINCT FROM CASE WHEN v_shared THEN NULL ELSE p_person END', 6, 'мои/держатель');
  v := pg_temp.patch(v, 'AND author_vaishnava_id = p_person AND', 'AND (v_shared OR author_vaishnava_id = p_person) AND', 1, 'мои/заявки');
  v := pg_temp.patch(v, $s$tg_escape(COALESCE(tg_person_name(p_person), 'без имени'))$s$,
    $s$CASE WHEN v_shared THEN 'Счёт департамента' ELSE tg_escape(COALESCE(tg_person_name(p_person), 'без имени')) END$s$, 1, 'мои/заголовок');
  v := pg_temp.patch(v, $s$tg_person_verb(p_person, 'Получил', 'Получила')$s$, $s$CASE WHEN v_shared THEN 'Получено' ELSE tg_person_verb(p_person, 'Получил', 'Получила') END$s$, 1, 'мои/получил');
  v := pg_temp.patch(v, $s$tg_person_verb(p_person, 'Потратил', 'Потратила')$s$, $s$CASE WHEN v_shared THEN 'Потрачено' ELSE tg_person_verb(p_person, 'Потратил', 'Потратила') END$s$, 1, 'мои/потратил');
  v := pg_temp.patch(v, $s$tg_person_verb(p_person, 'Отдал', 'Отдала')$s$, $s$CASE WHEN v_shared THEN 'Отдано' ELSE tg_person_verb(p_person, 'Отдал', 'Отдала') END$s$, 1, 'мои/отдал');
  EXECUTE v;

  -- 2. начало сверки: в общем счёте может любой привязанный, в журнал — он сам
  v := pg_get_functiondef('tg_reconcile_start'::regproc);
  v := pg_temp.patch(v, $s$IF v_who IS DISTINCT FROM p_person THEN RETURN jsonb_build_object('ok', false, 'error', 'not_owner'); END IF;
  SELECT department_id INTO v_dept FROM tg_chat_links WHERE chat_id = p_chat AND is_active LIMIT 1;$s$,
    $s$SELECT department_id INTO v_dept FROM tg_chat_links WHERE chat_id = p_chat AND is_active LIMIT 1;
  IF v_who IS NOT NULL AND tg_dept_is_shared(v_dept) THEN p_person := v_who; END IF;  -- 916
  IF v_who IS DISTINCT FROM p_person THEN RETURN jsonb_build_object('ok', false, 'error', 'not_owner'); END IF;$s$, 1, 'старт');
  EXECUTE v;

  -- 3. приём суммы: в общем счёте — остаток всего счёта и ждущие заявки всех
  v := pg_get_functiondef('tg_reconcile_submit'::regproc);
  v := pg_temp.patch(v, 'SELECT * INTO v_acc FROM fin_accounts WHERE id = w.account_id;',
    E'SELECT * INTO v_acc FROM fin_accounts WHERE id = w.account_id;\n  v_shared := tg_dept_is_shared(v_acc.department_id);  -- 916', 1, 'сумма/shared');
  v := pg_temp.patch(v, 'v_tre uuid;', 'v_tre uuid; v_shared boolean;', 1, 'сумма/decl');
  v := pg_temp.patch(v, 'holder_person_id = w.person_id', 'holder_person_id IS NOT DISTINCT FROM CASE WHEN v_shared THEN NULL ELSE w.person_id END', 1, 'сумма/остаток');
  v := pg_temp.patch(v, 'AND author_vaishnava_id = w.person_id AND', 'AND (v_shared OR author_vaishnava_id = w.person_id) AND', 1, 'сумма/заявки');
  EXECUTE v;

  -- 4. /сводка
  v := pg_get_functiondef('tg_dept_summary'::regproc);
  v := pg_temp.patch(v, 'v_dept uuid; v_dept_name text;', 'v_dept uuid; v_shared boolean; v_dept_name text;', 1, 'сводка/decl');
  v := pg_temp.patch(v, 'INTO v_dept_name, v_float FROM fin_departments WHERE id = v_dept;',
    E'INTO v_dept_name, v_float FROM fin_departments WHERE id = v_dept;\n  v_shared := tg_dept_is_shared(v_dept);  -- 916', 1, 'сводка/shared');
  v := pg_temp.patch(v, $s$CASE WHEN b.hid IS NULL THEN 'Без держателя' ELSE$s$,
    $s$CASE WHEN b.hid IS NULL THEN CASE WHEN v_shared THEN 'Счёт «' || v_dept_name || '»' ELSE 'Без держателя' END ELSE$s$, 1, 'сводка/метка');
  v := pg_temp.patch(v, $s$CASE WHEN h.hid IS NULL THEN '' ELSE COALESCE($s$, $s$CASE WHEN h.hid IS NULL AND NOT v_shared THEN '' ELSE COALESCE($s$, 1, 'сводка/сверка');
  v := pg_temp.patch(v, 'r.account_id = a.id AND r.person_id = h.hid', 'r.account_id = a.id AND (h.hid IS NULL OR r.person_id = h.hid)', 1, 'сводка/сверка2');
  -- отдано другому департаменту — куда: «• 01.12 — 1 440 ₹ → Зелёные» (Завод и Ашиш платят за других)
  v := pg_temp.patch(v, $s$CASE WHEN o.original_operation_id IS NULL AND p.direction = 'in' THEN tg_giver_text(o.id, p.id) END$s$,
    $s$CASE WHEN o.original_operation_id IS NOT NULL THEN NULL
              WHEN p.direction = 'in' THEN tg_giver_text(o.id, p.id)
              ELSE (SELECT '→ ' || string_agg(DISTINCT COALESCE(d2.name, regexp_replace(ac2.name, '\s*\([^)]*\)$', '')), ', ')
                      FROM fin_postings p2 JOIN fin_accounts ac2 ON ac2.id = p2.account_id
                      LEFT JOIN fin_departments d2 ON d2.id = ac2.department_id
                     WHERE p2.operation_id = o.id AND p2.id <> p.id AND p2.account_id <> p.account_id) END$s$, 1, 'сводка/куда');
  v := pg_temp.patch(v, E'fin_fmt_money(x.amount, a.currency_code)), E''\\n'' ORDER BY x.d, x.ord)\n          INTO v_lines\n          FROM (SELECT d, ord, amount FROM _sum_rows5 WHERE acc = a.id AND holder IS NOT DISTINCT FROM h.hid AND dir = ''out''',
    E'fin_fmt_money(x.amount, a.currency_code)) || COALESCE('' '' || tg_escape(x.giver), ''''), E''\\n'' ORDER BY x.d, x.ord)\n          INTO v_lines\n          FROM (SELECT d, ord, amount, giver FROM _sum_rows5 WHERE acc = a.id AND holder IS NOT DISTINCT FROM h.hid AND dir = ''out''', 1, 'сводка/список отдано');
  v := pg_temp.patch(v, $s$CASE WHEN h.hid IS NULL THEN 'Возвращено' ELSE$s$,
    $s$CASE WHEN h.hid IS NULL THEN CASE WHEN v_shared THEN 'Отдано' ELSE 'Возвращено' END ELSE$s$, 1, 'сводка/отдано');
  EXECUTE v;

  -- 5. напоминание: в общем счёте — ответственному за счёт
  v := pg_get_functiondef('tg_reconcile_remind'::regproc);
  v := pg_temp.patch(v, E'p.holder_person_id AS person_id\n        FROM tg_chat_links l',
    E'p.holder_person_id AS person_id, COALESCE(p.holder_person_id, ac.responsible_person_id) AS target\n        FROM tg_chat_links l', 1, 'напом/target');
  v := pg_temp.patch(v, 'JOIN fin_postings p ON p.account_id = ac.id AND p.holder_person_id IS NOT NULL',
    'JOIN fin_postings p ON p.account_id = ac.id AND (p.holder_person_id IS NOT NULL OR tg_dept_is_shared(ac.department_id))', 1, 'напом/счета');
  v := pg_temp.patch(v, 'rc.person_id = h.person_id', '(h.person_id IS NULL OR rc.person_id = h.person_id)', 1, 'напом/сверка');
  v := pg_temp.patch(v, 'p.holder_person_id = h.person_id', 'p.holder_person_id IS NOT DISTINCT FROM h.person_id', 1, 'напом/h');
  v := pg_temp.patch(v, 'p.holder_person_id = s.person_id', 'p.holder_person_id IS NOT DISTINCT FROM s.person_id', 3, 'напом/s');
  v := pg_temp.patch(v, 'p.holder_person_id = m.person_id', 'p.holder_person_id IS NOT DISTINCT FROM m.person_id', 1, 'напом/m');
  v := pg_temp.patch(v, 'x.person_id = m.person_id', 'x.person_id = m.target', 1, 'напом/повтор');
  v := pg_temp.patch(v, '     WHERE m.has_ops', '     WHERE m.has_ops AND m.target IS NOT NULL', 1, 'напом/без ответственного');
  -- «потрачено» — только траты и их отмены; приходы (оплаты участников у Ашиша) не вычитаем
  v := pg_temp.patch(v, $s$sum(CASE p.direction WHEN 'out' THEN p.amount ELSE -p.amount END)$s$,
    $s$sum(CASE WHEN o.original_operation_id IS NULL AND p.direction = 'out' THEN p.amount
                    WHEN o.original_operation_id IS NOT NULL AND p.direction = 'in' THEN -p.amount ELSE 0 END)$s$, 1, 'напом/потрачено');
  v := replace(v, 'r.person_id', 'r.target');
  EXECUTE v;

  -- 6. выдача на счёт без держателей — без «Кому: не указано»
  v := pg_get_functiondef('tg_notify_posting(uuid)'::regprocedure);
  v := pg_temp.patch(v, $s$|| E'\nКому: не указано'$s$,
    $s$|| CASE WHEN tg_dept_is_shared(v_acc.department_id) THEN '' ELSE E'\nКому: не указано' END$s$, 1, 'выдача');
  EXECUTE v;
END
$mig$;
