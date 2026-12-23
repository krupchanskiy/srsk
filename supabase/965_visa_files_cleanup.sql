-- 965: файлы анкеты загрузили, а анкету не отправили — через 2 дня ночная уборка их удаляет (ВГ 23.12).
-- Удаляет функция fin-cleanup через Storage API (199); файлы, записанные в visa_files, не трогает никогда.
create or replace function public.visa_private_unbound_files() returns table (name text)
language sql stable security definer set search_path to '' as $$
    select o.name from storage.objects o
    where o.bucket_id = 'visa-files' and o.created_at < now() - interval '2 days'
      and not exists (select 1 from public.visa_files f where f.storage_path = o.name);
$$;
revoke all on function public.visa_private_unbound_files() from public, anon, authenticated;
grant execute on function public.visa_private_unbound_files() to service_role;
