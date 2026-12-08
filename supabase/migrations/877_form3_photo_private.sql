-- 877: фото для FRRO отдельно от личного фото (ВГ 08.12).
-- Личное фото (photo_url) выбирает сам человек, его видят все. Фото для FRRO (паспортное) —
-- в закрытом хранилище form3-photos, видят только сам человек и суперпользователи (ВГ, АК, Нитья).
-- Путь: <vaishnava_id>/<время>.jpg. Ссылки — только подписанные (createSignedUrl).

alter table public.vaishnavas add column if not exists form3_photo_path text;
comment on column public.vaishnavas.form3_photo_path is
    'Фото для FRRO (Form III): путь в закрытом хранилище form3-photos; видят сам человек и суперпользователи';

insert into storage.buckets (id, name, public)
values ('form3-photos', 'form3-photos', false)
on conflict (id) do nothing;

-- читать: суперпользователь или сам человек (папка = id его карточки)
create policy form3_photos_read on storage.objects
    for select to authenticated
    using (bucket_id = 'form3-photos' and (
        public.is_superuser(auth.uid())
        or (storage.foldername(name))[1] in (
            select v.id::text from public.vaishnavas v where v.user_id = auth.uid() and v.is_deleted = false)
    ));

-- класть, менять, удалять: только суперпользователь
create policy form3_photos_insert on storage.objects
    for insert to authenticated
    with check (bucket_id = 'form3-photos' and public.is_superuser(auth.uid()));
create policy form3_photos_update on storage.objects
    for update to authenticated
    using (bucket_id = 'form3-photos' and public.is_superuser(auth.uid()));
create policy form3_photos_delete on storage.objects
    for delete to authenticated
    using (bucket_id = 'form3-photos' and public.is_superuser(auth.uid()));

-- очередь фото (876): по просьбе убрать паспортное фото из личного (photo_url)
alter table public.form3_photo_queue add column if not exists clear_photo_url boolean not null default false;
