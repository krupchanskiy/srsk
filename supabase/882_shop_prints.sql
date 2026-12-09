-- 882: карточка принта для одежды (ВГ 09.12).
-- Принт (например «Monkey Go Home») — одна карточка с фото «Перед» и «Спина» и
-- ценой по умолчанию. Каждая клетка «цвет × размер» — обычный товар shop_items
-- со своим остатком и ценой: касса, приход, списания и инвентаризация работают
-- с ней как с любым товаром, история продаж остаётся на прежних id.
-- Цвета не заводятся заранее: справочник пополняется, когда приходит футболка
-- нового цвета (ВГ: «все цвета сразу вводить не нужно»).
-- Фото спины — у принта, не в sample_photo_url: то поле значит «как покупаем».

create table shop_colors (
    id          uuid primary key default gen_random_uuid(),
    name_ru     text not null,
    name_en     text,
    name_hi     text,
    hex         text,
    sort_order  integer not null default 100,
    is_active   boolean not null default true,
    created_at  timestamptz not null default now()
);
create unique index shop_colors_name_ru_uq on shop_colors (lower(name_ru));

create table shop_sizes (
    id          uuid primary key default gen_random_uuid(),
    code        text not null unique,
    sort_order  integer not null default 100,
    is_active   boolean not null default true,
    created_at  timestamptz not null default now()
);

create table shop_prints (
    id              uuid primary key default gen_random_uuid(),
    category_id     uuid references shop_categories(id),
    name_ru         text not null,
    name_en         text,
    name_hi         text,
    translit        text,
    price           numeric not null default 0 check (price >= 0),
    photo_front_url text,
    photo_back_url  text,
    is_active       boolean not null default true,
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now()
);

alter table shop_items
    add column print_id uuid references shop_prints(id),
    add column color_id uuid references shop_colors(id),
    add column size_id  uuid references shop_sizes(id),
    add constraint shop_items_print_cell_ck check (
        (print_id is null and color_id is null and size_id is null)
        or (print_id is not null and color_id is not null and size_id is not null));
create unique index shop_items_print_cell_uq on shop_items (print_id, color_id, size_id)
    where print_id is not null;

-- права — как у товаров: смотрят все, кто видит магазин; правят те, кто принимает товар
do $$
declare т text;
begin
    foreach т in array array['shop_colors','shop_sizes','shop_prints'] loop
        execute format('alter table %I enable row level security', т);
        execute format('create policy "shop view" on %I for select using (shop_can_view())', т);
        execute format('create policy "shop write" on %I for insert with check (abk_current_user_has_permission(''shop_receive''))', т);
        execute format('create policy "shop edit" on %I for update using (abk_current_user_has_permission(''shop_receive'')) with check (abk_current_user_has_permission(''shop_receive''))', т);
        execute format('create policy "shop delete" on %I for delete using (abk_current_user_has_permission(''shop_receive''))', т);
        execute format('grant select, insert, update, delete on %I to authenticated', т);
    end loop;
end $$;

insert into shop_sizes (code, sort_order) values
    ('S', 10), ('M', 20), ('L', 30), ('XL', 40), ('XXL', 50), ('XXXL', 60);

-- Название клетки собирается из принта, цвета и размера — оно же в чеке,
-- отчётах и инвентаризации. Категория клетки = категория принта.
create or replace function shop_print_cell_fill() returns trigger
language plpgsql as $$
declare п shop_prints; ц shop_colors; р shop_sizes;
begin
    if new.print_id is null then return new; end if;
    select * into п from shop_prints where id = new.print_id;
    select * into ц from shop_colors where id = new.color_id;
    select * into р from shop_sizes  where id = new.size_id;
    new.name_ru     := п.name_ru || ' · ' || ц.name_ru || ' · ' || р.code;
    new.name_en     := coalesce(п.name_en, п.name_ru) || ' · ' || coalesce(ц.name_en, ц.name_ru) || ' · ' || р.code;
    new.name_hi     := case when п.name_hi is not null
                            then п.name_hi || ' · ' || coalesce(ц.name_hi, ц.name_en, ц.name_ru) || ' · ' || р.code end;
    new.translit    := п.translit;
    new.category_id := п.category_id;
    return new;
end $$;

create trigger shop_items_print_cell_fill
    before insert or update of print_id, color_id, size_id, name_ru, name_en, name_hi, category_id on shop_items
    for each row execute function shop_print_cell_fill();

-- переименование принта или цвета переписывает названия клеток
create or replace function shop_print_cells_rename() returns trigger
language plpgsql as $$
begin
    if tg_table_name = 'shop_prints' then
        update shop_items set updated_at = now(), name_ru = name_ru where print_id = new.id;
    else
        update shop_items set updated_at = now(), name_ru = name_ru where color_id = new.id;
    end if;
    return new;
end $$;

create trigger shop_prints_rename after update of name_ru, name_en, name_hi, translit, category_id on shop_prints
    for each row execute function shop_print_cells_rename();
create trigger shop_colors_rename after update of name_ru, name_en, name_hi on shop_colors
    for each row execute function shop_print_cells_rename();

-- Инвентаризация: клетки показываются под своим принтом (столбцы — в конец)
create or replace view shop_v_inventory_items as
 SELECT ii.inventory_id,
    ii.item_id,
    i.name_ru,
    i.name_en,
    i.name_hi,
    c.name_ru AS cat_ru,
    c.name_en AS cat_en,
    c.name_hi AS cat_hi,
    ii.expected_qty,
    ii.actual_qty,
    ii.reason,
    ii.at_whose_cost,
    COALESCE(st.qty, (0)::numeric) AS current_qty,
    (EXISTS ( SELECT 1
           FROM shop_batches b
          WHERE ((b.item_id = ii.item_id) AND (b.owner_id IS NOT NULL) AND (b.qty_left > (0)::numeric)))) AS has_owner,
    ii.counted_at,
    COALESCE(i.photo_url, i.sample_photo_url) AS photo_url,
    ( SELECT max(COALESCE(px.counted_at, pv.applied_at)) AS max
           FROM (shop_inventory_items px
             JOIN shop_inventories pv ON ((pv.id = px.inventory_id)))
          WHERE ((px.item_id = ii.item_id) AND (pv.status = 'applied'::text) AND (px.actual_qty IS NOT NULL))) AS last_counted_at,
    ii.applied_at,
    i.print_id,
    pr.name_ru AS print_ru,
    pr.name_en AS print_en,
    pr.name_hi AS print_hi,
    COALESCE(pr.photo_front_url, i.photo_url) AS print_photo_url,
    col.sort_order AS color_order,
    sz.sort_order AS size_order
   FROM (((shop_inventory_items ii
     JOIN shop_items i ON ((i.id = ii.item_id)))
     LEFT JOIN shop_categories c ON ((c.id = i.category_id)))
     LEFT JOIN shop_v_stock st ON ((st.item_id = ii.item_id)))
     LEFT JOIN shop_prints pr ON pr.id = i.print_id
     LEFT JOIN shop_colors col ON col.id = i.color_id
     LEFT JOIN shop_sizes sz ON sz.id = i.size_id
  WHERE (shop_can_view() AND (i.is_active OR (COALESCE(st.qty, (0)::numeric) <> (0)::numeric)));

-- Перенос 20 отдельных карточек футболок (6.12) в два принта. id товаров не меняются —
-- продажи, партии и инвентаризация остаются на них; фото каждой клетки сохраняется.
-- Три старые общие футболки без цвета и размера («monkey», «с тилакой», «с печатью»)
-- не трогаем.
do $$
declare
    v_кат uuid := (select id from shop_categories where name_ru = 'Одежда и текстиль');
    v_n   integer;
begin
    insert into shop_colors (name_ru, name_en, name_hi, hex, sort_order) values
        ('Чёрная',  'Black', 'काला',  '#1f2937', 10),
        ('Зелёная', 'Green', 'हरा',   '#4d7c0f', 20),
        ('Розовая', 'Pink',  'गुलाबी', '#f9a8d4', 30);

    insert into shop_prints (category_id, name_ru, name_en, translit, price) values
        (v_кат, 'Monkey Go Home',          'Monkey Go Home',          'monkey go home',          2500),
        (v_кат, 'Тилака & Giriraj Rocks',  'Tilaka & Giriraj Rocks',  'tilaka & giriraj rocks',  2500);

    with разбор as (
        select i.id,
               (regexp_match(i.name_ru, '^(.+), (S|M|L|XL), (\S+), Футболка$')) as m
          from shop_items i
         where i.category_id = v_кат and i.name_ru ~ ', (S|M|L|XL), \S+, Футболка$'
    )
    update shop_items i
       set print_id = п.id,
           color_id = ц.id,
           size_id  = р.id,
           updated_at = now()
      from разбор r
      join shop_prints п on п.name_ru = r.m[1]
      join shop_colors ц on lower(ц.name_ru) = lower(replace(r.m[3], 'Черная', 'Чёрная'))
      join shop_sizes  р on р.code = r.m[2]
     where i.id = r.id;
    get diagnostics v_n = row_count;
    if v_n <> 20 then
        raise exception 'Ожидалось 20 клеток футболок, собралось % — проверьте список', v_n;
    end if;
end $$;
