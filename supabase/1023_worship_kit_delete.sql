-- 1023: удалить подборку может старший пуджари (просьба Ачинтьи Чайтаньи,
-- 02.01.2027). Право то же, что у стандартов, материалов и снимков:
-- пишет пуджари, удаляет старший.
--
-- Вместе с подборкой уходят её пункты и выдачи (каскад): у тех, кому она была
-- выдана, доступ закрывается сразу. Сами стандарты, материалы и папки остаются.

create or replace function worship_kit_delete(p_kit uuid)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
set "TimeZone" = 'Asia/Kolkata'
as $$
begin
    if not worship_can_approve() then
        raise exception 'Удалять подборки может старший пуджари' using errcode = '42501';
    end if;

    delete from worship_kits where id = p_kit;
    if not found then raise exception 'Подборка не найдена'; end if;

    -- письмо о подборке, которой уже нет, только собьёт (как в worship_kit_revoke)
    delete from worship_notifications
     where kind = 'kit_granted' and sent_at is null
       and payload->>'kit_id' = p_kit::text;

    return jsonb_build_object('ok', true);
end $$;
revoke all on function worship_kit_delete(uuid) from public, anon;
grant execute on function worship_kit_delete(uuid) to authenticated;
