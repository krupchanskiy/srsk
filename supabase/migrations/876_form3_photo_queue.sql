-- 876: очередь фото для карточек Form III (ВГ 08.12).
-- Claude вырезает лицо из скана паспорта и кладёт JPEG (base64) сюда вместе с остальными данными Формы III.
-- Страница Form III под входом суперпользователя сама переносит фото в vaishnava-photos → vaishnavas.photo_url
-- и удаляет строку. Уже стоящее фото не заменяется, если replace = false.

create table public.form3_photo_queue (
    id uuid primary key default gen_random_uuid(),
    vaishnava_id uuid not null references public.vaishnavas(id) on delete cascade,
    image_base64 text not null,
    replace boolean not null default false,
    created_at timestamptz not null default now()
);

comment on table public.form3_photo_queue is
    'Фото лица для карточки (Form III): кладёт Claude, страница Form III загружает в vaishnava-photos и удаляет строку';

alter table public.form3_photo_queue enable row level security;

create policy form3_photo_queue_superuser_all on public.form3_photo_queue
    for all to authenticated
    using (public.is_superuser(auth.uid()))
    with check (public.is_superuser(auth.uid()));
