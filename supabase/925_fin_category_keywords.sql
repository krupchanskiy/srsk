-- 925: подсказка статьи по словам (решение ВГ 19.12.2026)
--
-- У статьи — слова-подсказки (keywords). Одна функция угадывания для бота
-- и для «Входящих»: fin_guess_category(текст, департамент).
-- Слово — начало слова в тексте («краск» найдёт «краски», «краску»);
-- со знаком «!» на конце — только целое слово («рис!» не найдёт «рискнули»).
-- Буква ё приравнена к е. Побеждает самое длинное совпавшее слово, статьи
-- из набора департамента — впереди: «цветы» у Зелёных — «Растения: цветы»,
-- у Поклонения — «Гирлянды/пушпа».

alter table fin_categories add column if not exists keywords text[] not null default '{}';

create or replace view fin_v_categories as
 select id, code, name, direction, visible_to_departments, is_active, hint, is_common, keywords
   from fin_categories
  where (fin_can_read_all() or (visible_to_departments and (fin_is_account_user() or fin_is_dept_viewer())));

update fin_categories c set keywords = v.kw from (values
  ('dept_household', array['хозтовар','харпик','туалетн','мусорн','для мусора','мыло','мыла','жидкое мыло','моющ','средство для мыт','губк','мочалк','тряпк','отбелив','стиральн','фумигатор','рефил','освежител','салфетк','батарейк','удлинител','перчатк','шапочк','чепчик','фартук','бахил','дубликат','ключ','аптечк','пластыр','бинт','прищепк']),
  ('dept_supplies', array['расходник','расходные материал','краск','кист','кисточк','смол','грунт','primer','fevicol','клей','калька','кальку','пленк','ящик','кассетниц','горшк','горшок','веревк','рулетк','скотч','фольг','пекарск','бумага для выпечки','бумагу для выпечки','ящики для','ящик для','касетниц','подложк','шпажк','канцеляр','фломастер','маркер','карандаш','тетрад','скоб','картридж','чернил','ватн','бумаг','распечатк','рамк']),
  ('inventory', array['инвентар','стул','стуль','табурет','стол','полк','полочк','матрас','наматрасник','подушк','одеял','покрывал','наволоч','простын','пододеяльник','полотенц','чехл','штор','карниз','ламп','ковр','ковер','ведр','ведер','швабр','вайпер','тачк','лопат','грабл','секатор','опрыскивател','краскопульт','тележк','вешалк','корзин','зеркал','палатк','диван','матрац','тазы','таз!']),
  ('equipment', array['оборудован','техник','миксер','блендер','микроволнов','электрочайник','чайник','телефон','утюг','фен!','пылесос','вентилятор','обогревател','измельчител','травоизмельчител','кофемашин','комбайн','принтер','ноутбук','роутер','колонк','бензопил','chainsaw','триммер','газонокосил','насос','весы','термометр']),
  ('capital_equipment', array['капитальн','морозильн','холодильн','генератор','стиральная машин','стиральную машин','водонагревател','бойлер','кондиционер','мотоблок','инвертор']),
  ('kitchen_utensils', array['кухонный инвентар','кастрюл','сковород','нож','ножи','ковш','половник','поварешк','противен','противн','венчик','досточк','разделочн','терк','дуршлаг','сито','скороварк','лопатк','картофелемялк','кондитерск','чашк','миск','сахарниц','формы для выпечки']),
  ('disposable_tableware', array['одноразов','стаканчик','тарелочк','бумажные тарел']),
  ('packaging', array['упаковк','коробоч','для десерт','для мусс','крафт']),
  ('dept_food', array['продукт','овощ','фрукт','молок','молоч','круп','бакале','киноа','рис!','риса!','мука!','муки!','муку!','муке!','сахар','соль!','соли!','специ','орех','изюм','чай!','чая!','кофе','дахи','пюре','творог','панир','сыр!','сыра!','сливк','сгущ','банан','манго','яблок','ананас','лимон','шпинат','картоф','помидор','томат','огурц','морков','свекл','капуст','баклажан','горох','нут!','нута!','чечевиц','фасол','мед!','меда!','агар','крахмал','ваниль','какао','кокос','финик','чиа!','хмель','каркад','сок!','соки!','гхи!','масло подсолн','сода!','соды!','соду!','горчиц','тмин','имбир','оливков','цикори','зелень','молочк']),
  ('prasad_order', array['готовый прасад','готового прасад','заказ прасад']),
  ('strategic_stock', array['впрок','на запас','стратегическ']),
  ('dept_repair', array['ремонт','цемент','стройматериал','кирпич','песок','песка','трубы','труба','сантехник','электрик','плитк','краска для стен','шпаклевк','сварк','запчаст','ремень','шланг газов','газовый шланг']),
  ('taxi', array['такси','рикш','седан','sedan','трансфер','проезд','fare','uber','ola!']),
  ('delivery', array['доставк','курьер','перевозк','грузчик']),
  ('fuel', array['бензин','дизел','топлив','солярк','petrol','diesel']),
  ('dept_utilities', array['электричеств','за свет','газовый баллон','газового баллон','баллон','за воду','водоснабжен']),
  ('dept_labor', array['зп!','зарплат','оклад','оплата труда','оплату труда','жалован']),
  ('tickets', array['билет','авиабилет']),
  ('visa', array['виза!','визы!','визу!','визов']),
  ('outside_accommodation', array['гостиниц','отел','hotel']),
  ('dept_rent', array['аренд']),
  ('laundry', array['стирк','прачечн','химчистк']),
  ('trees', array['дерев','саженц']),
  ('bushes', array['куст']),
  ('flowers', array['цветы!','цветов!','цветок!','цветами!','цветочн']),
  ('seeds', array['семен','семян','семена','рассад']),
  ('fertilizers', array['удобрен','навоз','компост','npk']),
  ('Мульча', array['мульч','опилк','солом']),
  ('protective gear', array['вредител','муравь','от ос','спрей от','масло ним','нима!','сзр!','инсектицид']),
  ('watering', array['полив','шланг','капельн','разбрызгив','коннектор','конектор']),
  ('garlands_flowers', array['гирлянд','пушп','цветы!','цветов!','цветок!','цветами!','цветочн']),
  ('bhoga_sweets', array['бхог','сладост']),
  ('paraphernalia', array['параферн','благовони','фитил','лампадк','дипы','дипов','камфор','агарбат','гхи!']),
  ('jewelry_fabrics', array['ткан','украшен','бусы']),
  ('sewing_workshop', array['пошив','швейн']),
  ('store_procurement', array['для магазина','товар для'])
) as v(code, kw) where c.code = v.code;

-- ── Угадывание статьи по тексту ─────────────────────────────────
-- Возвращает подходящие статьи по убыванию уверенности; allowed = статья
-- из списка департамента (свой набор, а нет своего — общий набор).
create or replace function fin_guess_category(p_text text, p_department uuid default null)
returns table(category_id uuid, code text, name text, hint text, word text, allowed boolean)
language sql stable security definer set search_path to 'public' as $$
  with t as (select ' ' || lower(translate(coalesce(p_text, ''), 'Ёё', 'ее')) || ' ' as txt),
  own as (
    select dc.category_id from fin_department_categories dc where dc.department_id = p_department
  ),
  hits as (
    select c.id, c.code, c.name, c.hint, k.kw,
           length(rtrim(k.kw, '!')) as len,
           (p_department is null
            or c.id in (select category_id from own)
            or (not exists (select 1 from own) and c.is_common)) as allowed
      from fin_categories c
      cross join lateral unnest(c.keywords) as k(kw)
      cross join t
     where c.is_active and c.direction = 'out'
       and t.txt ~ ('[^а-яa-z0-9]' || regexp_replace(lower(translate(rtrim(k.kw, '!'), 'Ёё', 'ее')), '([.*+?^${}()|\[\]\\])', '\\\1', 'g')
                    || case when right(k.kw, 1) = '!' then '([^а-яa-z0-9])' else '' end)
  ),
  best as (
    select distinct on (id) id, code, name, hint, kw, len, allowed
      from hits order by id, len desc
  )
  select id, code, name, hint, rtrim(kw, '!'), allowed
    from best order by allowed desc, len desc, name
$$;
grant execute on function fin_guess_category(text, uuid) to authenticated, service_role;

-- ── Список статей для бота: + код (бот узнаёт «Прочее») ─────────
drop function if exists tg_list_expense_categories(bigint);
create function tg_list_expense_categories(p_chat bigint default null)
returns table(id uuid, name text, hint text, code text)
language sql stable security definer set search_path to 'public' as $$
  with dept as (
    select l.department_id from tg_chat_links l
     where p_chat is not null and l.chat_id = p_chat and l.is_active
  )
  , own as (
    select dc.category_id from fin_department_categories dc
     where dc.department_id = (select department_id from dept)
  )
  select c.id, c.name, c.hint, c.code from fin_categories c
   where c.direction = 'out' and c.is_active
     and (c.id in (select category_id from own)
          or (not exists (select 1 from own) and c.is_common))
   order by c.name;
$$;
grant execute on function tg_list_expense_categories(bigint) to service_role;

-- ── Справочник: сохранение слов-подсказок ───────────────────────
create or replace function fin_save_category(payload jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
DECLARE
  v_id uuid;
  v_detail text;
  v_kw text[];
BEGIN
  IF NOT fin_is_admin() THEN
    RAISE EXCEPTION 'forbidden' USING DETAIL = 'Только администратор финансов';
  END IF;
  PERFORM fin_private_assert_keys(payload, ARRAY['id','code','name','direction','visible_to_departments','is_active','is_common','hint','keywords']);
  v_id := fin_private_get_uuid(payload, 'id');
  IF NULLIF(trim(payload->>'code'), '') IS NULL OR NULLIF(trim(payload->>'name'), '') IS NULL THEN
    RAISE EXCEPTION 'invalid_payload' USING DETAIL = 'code и name обязательны';
  END IF;
  -- Слова: строка через запятую → массив, без пустых, в нижнем регистре
  IF payload ? 'keywords' THEN
    v_kw := coalesce(array(
      select distinct lower(btrim(x)) from regexp_split_to_table(coalesce(payload->>'keywords', ''), '[,;\n]') x
       where btrim(x) <> ''), '{}');
  END IF;
  IF v_id IS NULL THEN
    INSERT INTO fin_categories (code, name, direction, visible_to_departments, is_active, is_common, hint, keywords)
    VALUES (trim(payload->>'code'), trim(payload->>'name'),
            (payload->>'direction')::fin_direction,
            COALESCE((payload->>'visible_to_departments')::boolean, false),
            COALESCE((payload->>'is_active')::boolean, true),
            COALESCE((payload->>'is_common')::boolean, false),
            NULLIF(trim(COALESCE(payload->>'hint', '')), ''),
            COALESCE(v_kw, '{}'))
    RETURNING id INTO v_id;
  ELSE
    UPDATE fin_categories SET
      code = COALESCE(NULLIF(trim(payload->>'code'), ''), code),
      name = COALESCE(NULLIF(trim(payload->>'name'), ''), name),
      visible_to_departments = COALESCE((payload->>'visible_to_departments')::boolean, visible_to_departments),
      is_active = COALESCE((payload->>'is_active')::boolean, is_active),
      is_common = COALESCE((payload->>'is_common')::boolean, is_common),
      hint = CASE WHEN payload ? 'hint' THEN NULLIF(trim(COALESCE(payload->>'hint', '')), '') ELSE hint END,
      keywords = CASE WHEN payload ? 'keywords' THEN v_kw ELSE keywords END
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

insert into translations (key, ru, en, hi, page) values
  ('fin_cat_keywords', 'Слова для подсказки (через запятую)', 'Hint words (comma-separated)', 'संकेत शब्द (अल्पविराम से)', 'Справочники'),
  ('fin_cat_keywords_help', 'Начало слова: «краск» найдёт «краски», «краску». Целое слово — с «!» на конце: «рис!».', 'Word start: «краск» matches «краски». Whole word — end with «!»: «рис!».', 'शब्द की शुरुआत; पूरा शब्द — अंत में «!»', 'Справочники')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi;
