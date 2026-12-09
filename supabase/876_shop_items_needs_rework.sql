-- 876: галочка «Дорабатываем» у товара магазина (ВГ 09.12).
-- Два фото нужны только для дорабатываемого товара: верхнее — готовый (на кассе),
-- нижнее — как покупаем (закупщику у продавца). Без доработки — одно фото на всё.
-- У кого уже есть отдельное фото образца — галочка ставится сама.

alter table shop_items add column if not exists needs_rework boolean not null default false;

update shop_items set needs_rework = true
 where sample_photo_url is not null
   and sample_photo_url is distinct from photo_url;

comment on column shop_items.needs_rework is
  'Товар дорабатываем (масло и т.п.): photo_url — готовый, sample_photo_url — как покупаем';
