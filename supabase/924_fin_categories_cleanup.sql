-- 924: порядок в статьях расхода (решение ВГ 19.12.2026)
--
-- 1. Пояснение «что относится» у статьи (hint) — для подсказок в боте и формах.
-- 2. Общий набор (is_common) — короткий список для департаментов БЕЗ своего набора.
--    Раньше общий набор = все статьи с visible_to_departments (45 штук) — перегрузка.
--    Правило прежнее (ВГ): свой набор департамента ЗАМЕНЯЕТ общий, не дополняет.
--    visible_to_departments по-прежнему значит «департамент может вносить по ней трату»
--    (проверка в fin_private_create_flow и вид fin_v_categories не меняются).
-- 3. Новая статья «Расходные материалы», переименования, точечная правка наборов
--    департаментов, архив пустых статей. Перенос старых трат — отдельным шагом.

alter table fin_categories add column if not exists hint text;
alter table fin_categories add column if not exists is_common boolean not null default false;

-- Вид справочника: добавляем hint и is_common в конец
create or replace view fin_v_categories as
 select id, code, name, direction, visible_to_departments, is_active, hint, is_common
   from fin_categories
  where (fin_can_read_all() or (visible_to_departments and (fin_is_account_user() or fin_is_dept_viewer())));

-- ── Новая статья ────────────────────────────────────────────────
insert into fin_categories (code, name, direction, visible_to_departments, is_active)
values ('dept_supplies', 'Расходные материалы', 'out', true, true)
on conflict (code) do nothing;

-- ── Переименования ─────────────────────────────────────────────
update fin_categories set name = 'Хозтовары'             where code = 'dept_household';
update fin_categories set name = 'Защита от вредителей'  where code = 'protective gear';
update fin_categories set name = 'Декорация программ'    where code = 'decoration';
update fin_categories set name = 'Аренда жилья'          where code = 'dept_rent';
update fin_categories set name = 'Такси и транспорт'     where code = 'taxi';
update fin_categories set name = 'Растения: деревья'     where code = 'trees';
update fin_categories set name = 'Растения: кусты'       where code = 'bushes';
update fin_categories set name = 'Растения: цветы'       where code = 'flowers';
update fin_categories set name = 'Растения: семена'      where code = 'seeds';

-- ── Пояснения ──────────────────────────────────────────────────
update fin_categories c set hint = v.hint from (values
  ('dept_household',      'уборка и гигиена: моющие, туалетная бумага, мусорные пакеты, мыло, губки, батарейки, перчатки, шапочки, фартуки'),
  ('dept_supplies',       'материалы для работы, кончаются при использовании: краски, кисти, смола, плёнка, бумага, канцелярия, ящики для рассады'),
  ('inventory',           'многоразовое без мотора: мебель, текстиль (матрасы, подушки, покрывала), ручной инструмент, лампы'),
  ('equipment',           'техника: работает от сети, с мотором или на газу (миксер, микроволновка, телефон, измельчитель)'),
  ('capital_equipment',   'техника на годы, без неё департамент не работает: морозильник, плита, генератор; считаем износ'),
  ('kitchen_utensils',    'посуда и утварь кухни: кастрюли, сковороды, ножи, ковши, противни'),
  ('disposable_tableware','одноразовые тарелки, стаканы, ложки'),
  ('packaging',           'упаковка для продажи: коробочки, стаканчики для десертов, пакеты'),
  ('dept_food',           'любые продукты питания'),
  ('prasad_order',        'готовый прасад, купленный на стороне'),
  ('strategic_stock',     'закупка продуктов впрок, на запас'),
  ('dept_repair',         'ремонт и стройматериалы: цемент, трубы, краска для стен, работа мастера'),
  ('taxi',                'такси, рикши, машины до аэропорта и обратно'),
  ('delivery',            'доставка покупок и грузов'),
  ('fuel',                'бензин, дизель'),
  ('dept_utilities',      'электричество, вода, газ (баллоны)'),
  ('dept_labor',          'зарплата сотрудникам'),
  ('dept_other',          'только если ничего не подошло — напишите в комментарии, что это'),
  ('tickets',             'билеты на самолёт и поезд'),
  ('visa',                'визовые сборы'),
  ('outside_accommodation','жильё вне ШРСК: гостиницы, квартиры'),
  ('dept_rent',           'аренда жилья сотрудников'),
  ('laundry',             'стирка белья и полотенец'),
  ('trees',               'саженцы деревьев'),
  ('bushes',              'кусты'),
  ('flowers',             'цветы для посадки'),
  ('seeds',               'семена и рассада'),
  ('fertilizers',         'подкормка: навоз, компост, минеральные удобрения'),
  ('Мульча',              'укрытие почвы: опилки, солома, кора'),
  ('protective gear',     'от муравьёв, ос и вредителей: спреи, масло нима'),
  ('watering',            'шланги, капельный полив, насадки'),
  ('garlands_flowers',    'гирлянды и цветы для поклонения'),
  ('bhoga_sweets',        'сладости для бхоги'),
  ('paraphernalia',       'масла, благовония, фитили'),
  ('jewelry_fabrics',     'украшения и ткани'),
  ('sewing_workshop',     'пошив одежды для Божеств'),
  ('store_procurement',   'товар для продажи в магазине')
) as v(code, hint) where c.code = v.code;

-- ── Общий набор: для департаментов без своего списка ───────────
update fin_categories set is_common = (code in (
  'dept_household', 'dept_supplies', 'inventory', 'equipment', 'capital_equipment',
  'dept_repair', 'taxi', 'delivery', 'fuel', 'dept_utilities', 'dept_labor',
  'dept_other', 'tickets', 'visa', 'outside_accommodation'))
where direction = 'out';

-- ── Свои наборы: остаются как были, кроме слитых статей ─────────
-- «Уборка», «Транспорт», «Садовый инвентарь» сливаются (перенос трат — позже):
-- из наборов убираем. Что добавить из общего набора — по отметкам ВГ (ниже).
delete from fin_department_categories
 where category_id in (select id from fin_categories where code in ('cleaning', 'dept_transport', 'garden_tools'));

-- Добавления из общего набора — отмечены ВГ 19.12.2026
insert into fin_department_categories (department_id, category_id)
select d.id, c.id
  from (values
    ('Гест-хаус',  array['dept_supplies','capital_equipment']),
    ('Зелёные',    array['inventory','dept_supplies','dept_repair','capital_equipment']),
    ('Кафе',       array['dept_supplies','inventory','delivery']),
    ('Кухня',      array['dept_supplies']),
    ('Магазин',    array['dept_supplies','taxi']),
    ('Поклонение', array['dept_supplies','inventory','delivery','fuel'])
  ) as s(dept, codes)
  join fin_departments d on d.name = s.dept
  join fin_categories c on c.code = any (s.codes)
on conflict do nothing;

-- ── Архив пустых статей (трат по ним нет) ──────────────────────
update fin_categories set is_active = false, is_common = false
 where code in ('dept_plants', 'dept_expense', 'prasad');

-- ── Список статей для бота: свой набор департамента чата, а нет своего — общий ──
-- Возвращаемый тип меняется (добавлен hint) — пересоздаём; старый вариант без
-- аргумента убираем совсем (никто не вызывает: бот передаёт p_chat).
drop function if exists tg_list_expense_categories();
drop function if exists tg_list_expense_categories(bigint);
create function tg_list_expense_categories(p_chat bigint default null)
returns table(id uuid, name text, hint text)
language sql stable security definer set search_path to 'public' as $$
  with dept as (
    select l.department_id from tg_chat_links l
     where p_chat is not null and l.chat_id = p_chat and l.is_active
  )
  , own as (
    select dc.category_id from fin_department_categories dc
     where dc.department_id = (select department_id from dept)
  )
  select c.id, c.name, c.hint from fin_categories c
   where c.direction = 'out' and c.is_active
     and (c.id in (select category_id from own)
          or (not exists (select 1 from own) and c.is_common))
   order by c.name;
$$;

grant execute on function tg_list_expense_categories(bigint) to service_role;

-- ── Чат счетов ИП: свой набор департамента (нет — общий) + оплата труда/билеты/виза ──
create or replace function tg_ip_options(p_id uuid, p_need text)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
DECLARE d tg_ip_drafts%ROWTYPE; v jsonb;
BEGIN
  SELECT * INTO d FROM tg_ip_drafts WHERE id = p_id;
  IF p_need = 'kind' THEN
    RETURN '[{"v":"income","t":"📥 Приход"},{"v":"expense","t":"💸 Расход"},{"v":"move","t":"🔁 Перевод между счетами"}]'::jsonb;
  ELSIF p_need IN ('account', 'target') THEN
    SELECT jsonb_agg(jsonb_build_object('v', left(a.account_id::text, 8), 't', f.name) ORDER BY a.sort) INTO v
      FROM tg_account_chat_accounts a JOIN fin_accounts f ON f.id = a.account_id
     WHERE a.chat_id = d.chat_id
       AND (p_need = 'account' OR a.account_id <> d.account_id);
  ELSIF p_need = 'category' AND d.kind = 'income' THEN
    SELECT jsonb_agg(jsonb_build_object('v', left(c.id::text, 8), 't', c.name)
                     ORDER BY array_position(ARRAY['murti','cafe_cash','shop_cash','tree_donation','interest_received','other_income'], c.code)) INTO v
      FROM fin_categories c
     WHERE c.code IN ('murti', 'cafe_cash', 'shop_cash', 'tree_donation', 'interest_received', 'other_income') AND c.is_active
       AND (c.code <> 'other_income' OR tg_ip_other_note(d.raw_text) ~ '[[:alpha:]]');
  ELSIF p_need = 'department' THEN
    SELECT jsonb_build_array(jsonb_build_object('v', 'none', 't', '🧾 Налоги — без департамента'))
           || COALESCE(jsonb_agg(jsonb_build_object('v', left(x.id::text, 8), 't', x.name) ORDER BY x.name), '[]'::jsonb)
      INTO v FROM fin_departments x;
  ELSIF p_need = 'category' AND d.kind = 'expense' THEN
    WITH own AS (
      SELECT c.id, c.name FROM fin_department_categories dc JOIN fin_categories c ON c.id = dc.category_id
       WHERE dc.department_id = d.department_id AND c.is_active AND c.direction = 'out'
    ), base AS (
      SELECT id, name FROM own
      UNION
      SELECT c.id, c.name FROM fin_categories c
       WHERE NOT EXISTS (SELECT 1 FROM own) AND c.direction = 'out' AND c.is_common AND c.is_active
      UNION
      SELECT c.id, c.name FROM fin_categories c WHERE c.code IN ('dept_labor', 'tickets', 'visa') AND c.is_active
    )
    SELECT jsonb_agg(jsonb_build_object('v', left(id::text, 8), 't', name) ORDER BY name) INTO v FROM base;
  ELSIF p_need = 'murti_size' THEN
    RETURN '[{"v":"small","t":"Маленький"},{"v":"medium","t":"Средний"},{"v":"large","t":"Большой"}]'::jsonb;
  ELSIF p_need = 'murti_count' THEN
    SELECT jsonb_agg(jsonb_build_object('v', n::text, 't', n::text) ORDER BY n) INTO v FROM generate_series(1, 6) n;
  END IF;
  RETURN COALESCE(v, '[]'::jsonb);
END $function$;

-- ── Справочник: сохранение пояснения и признака «общая» ─────────
create or replace function fin_save_category(payload jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
DECLARE
  v_id uuid;
  v_detail text;
BEGIN
  IF NOT fin_is_admin() THEN
    RAISE EXCEPTION 'forbidden' USING DETAIL = 'Только администратор финансов';
  END IF;
  PERFORM fin_private_assert_keys(payload, ARRAY['id','code','name','direction','visible_to_departments','is_active','is_common','hint']);
  v_id := fin_private_get_uuid(payload, 'id');
  IF NULLIF(trim(payload->>'code'), '') IS NULL OR NULLIF(trim(payload->>'name'), '') IS NULL THEN
    RAISE EXCEPTION 'invalid_payload' USING DETAIL = 'code и name обязательны';
  END IF;
  IF v_id IS NULL THEN
    INSERT INTO fin_categories (code, name, direction, visible_to_departments, is_active, is_common, hint)
    VALUES (trim(payload->>'code'), trim(payload->>'name'),
            (payload->>'direction')::fin_direction,
            COALESCE((payload->>'visible_to_departments')::boolean, false),
            COALESCE((payload->>'is_active')::boolean, true),
            COALESCE((payload->>'is_common')::boolean, false),
            NULLIF(trim(COALESCE(payload->>'hint', '')), ''))
    RETURNING id INTO v_id;
  ELSE
    UPDATE fin_categories SET
      code = COALESCE(NULLIF(trim(payload->>'code'), ''), code),
      name = COALESCE(NULLIF(trim(payload->>'name'), ''), name),
      visible_to_departments = COALESCE((payload->>'visible_to_departments')::boolean, visible_to_departments),
      is_active = COALESCE((payload->>'is_active')::boolean, is_active),
      is_common = COALESCE((payload->>'is_common')::boolean, is_common),
      hint = CASE WHEN payload ? 'hint' THEN NULLIF(trim(COALESCE(payload->>'hint', '')), '') ELSE hint END
    WHERE id = v_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'invalid_payload' USING DETAIL = 'Статья не найдена'; END IF;
  END IF;
  RETURN jsonb_build_object('ok', true, 'result', jsonb_build_object('id', v_id));
EXCEPTION WHEN unique_violation THEN
  RETURN jsonb_build_object('ok', false, 'error', jsonb_build_object('code', 'code_taken', 'message', 'Код уже используется'));
WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
  IF SQLERRM ~ '^[a-z_]{3,60}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', jsonb_build_object('code', SQLERRM, 'message', COALESCE(NULLIF(v_detail, ''), SQLERRM)));
  END IF;
  RETURN jsonb_build_object('ok', false, 'error', jsonb_build_object('code', 'internal_error', 'message', SQLERRM));
END;
$function$;

-- ── Карточка статьи: подпись про пустой набор под новое правило ──
create or replace function fin_save_category_departments(payload jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare
  v_cat uuid;
  v_dir fin_direction;
  v_ids uuid[];
  v_emptied text;
begin
  if not fin_is_admin() then
    raise exception 'forbidden' using detail = 'Только администратор финансов';
  end if;
  perform fin_private_assert_keys(payload, array['category_id','department_ids']);
  v_cat := fin_private_get_uuid(payload, 'category_id');
  select direction into v_dir from fin_categories where id = v_cat;
  if v_dir is null then
    raise exception 'invalid_payload' using detail = 'Статья не найдена';
  end if;
  v_ids := coalesce(array(select jsonb_array_elements_text(payload->'department_ids')::uuid), '{}');

  if v_dir = 'out' then
    select string_agg(d.name, ', ') into v_emptied
      from fin_departments d
     where d.id <> all (v_ids)
       and exists (select 1 from fin_department_categories dc where dc.department_id = d.id and dc.category_id = v_cat)
       and (select count(*) from fin_department_categories dc where dc.department_id = d.id) = 1;
    if v_emptied is not null then
      raise exception 'invalid_payload' using detail =
        'Это последняя статья в своём наборе департамента: ' || v_emptied || '. Пустой набор = общий: департамент увидит статьи общего набора, а бот в его чате перестанет спрашивать статью. Поправьте набор в карточке департамента.';
    end if;

    delete from fin_department_categories
     where category_id = v_cat and department_id <> all (v_ids);
    insert into fin_department_categories (department_id, category_id)
    select d.id, v_cat from fin_departments d
     where d.id = any (v_ids)
       and exists (select 1 from fin_department_categories dc where dc.department_id = d.id)
    on conflict do nothing;
  else
    delete from fin_department_income_categories
     where category_id = v_cat and department_id <> all (v_ids);
    insert into fin_department_income_categories (department_id, category_id)
    select d.id, v_cat from fin_departments d where d.id = any (v_ids)
    on conflict do nothing;
  end if;

  return jsonb_build_object('ok', true, 'result', jsonb_build_object('id', v_cat));
exception when others then
  declare v_detail text;
  begin
    get stacked diagnostics v_detail = pg_exception_detail;
    if sqlerrm ~ '^[a-z_]{3,60}$' then
      return jsonb_build_object('ok', false, 'error', jsonb_build_object('code', sqlerrm, 'message', coalesce(nullif(v_detail, ''), sqlerrm)));
    end if;
    return jsonb_build_object('ok', false, 'error', jsonb_build_object('code', 'internal_error', 'message', sqlerrm));
  end;
end;
$function$;

-- ── Подписи справочника под правило «общий набор + свой» ───────
insert into translations (key, ru, en, hi, page) values
  ('fin_cat_common', 'В общем наборе — для департаментов без своего списка', 'In the common set — for departments without their own list', 'सामान्य सूची में — जिन विभागों की अपनी सूची नहीं', 'Справочники'),
  ('fin_cat_common_short', 'общий набор', 'common set', 'सामान्य सूची', 'Справочники'),
  ('fin_cat_hint', 'Что относится (подсказка)', 'What belongs here (hint)', 'इसमें क्या आता है (संकेत)', 'Справочники'),
  ('fin_cat_hint_ph', 'например: моющие, туалетная бумага, мусорные пакеты', 'e.g. detergents, toilet paper, bin bags', 'जैसे: डिटर्जेंट, टॉयलेट पेपर, कचरा बैग', 'Справочники'),
  ('fin_cat_depts_hint',
   'Департаменты без своего набора видят статьи с галочкой «В общем наборе». У кого есть свой набор — видит только его.',
   'Departments without their own set see the categories ticked «In the common set». A department with its own set sees only that.',
   'जिन विभागों की अपनी सूची नहीं, वे «सामान्य सूची में» वाली श्रेणियाँ देखते हैं। अपनी सूची वाला विभाग केवल उसे देखता है।', 'Справочники')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi;
