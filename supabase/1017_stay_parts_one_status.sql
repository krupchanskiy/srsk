-- Одно пребывание из двух частей (continues_from): «сам» + мероприятие или наоборот.
-- Выселили или вернули продолжение — первая часть получает тот же статус, с какой бы страницы это ни сделали
-- («Отъезды» закрывали только часть мероприятия, первая оставалась «живёт»). ВГ 30.12.2026
CREATE OR REPLACE FUNCTION public.residents_sync_stay_parts()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.status = 'checked_out' then
    update residents set status = 'checked_out'
     where id = new.continues_from and check_out = new.check_in and status in ('confirmed', 'booked');
    -- закрыли первую часть, а срок продолжения уже вышел — человек уехал совсем;
    -- продолжение ещё идёт — человек живёт дальше, его не трогаем
    if new.room_id is not null then
      update residents set status = 'checked_out'
       where continues_from = new.id and check_in = new.check_out
         and status = 'confirmed' and arrived_at is not null
         and check_out <= (now() at time zone 'Asia/Kolkata')::date;
    end if;
  elsif new.status = 'confirmed' and old.status = 'checked_out' then
    update residents set status = 'confirmed'
     where id = new.continues_from and check_out = new.check_in and status = 'checked_out';
  end if;
  return null;
end $function$;

DROP TRIGGER IF EXISTS residents_sync_stay_parts ON residents;
CREATE TRIGGER residents_sync_stay_parts AFTER UPDATE OF status ON residents
  FOR EACH ROW WHEN (old.status IS DISTINCT FROM new.status)
  EXECUTE FUNCTION residents_sync_stay_parts();

INSERT INTO translations (key, ru, en, hi, page) VALUES
    ('timeline_whole_stay', 'Всё пребывание', 'Whole stay', 'पूरा प्रवास', 'timeline'),
    ('timeline_whole_stay_hint', 'Ниже — данные выделенного периода. Нажмите на другой, чтобы открыть его. «Выселить» и «Отменить выселение» действуют на всё пребывание.', 'Details of the highlighted period are below. Tap another one to open it. Check-out and its undo apply to the whole stay.', 'नीचे चुनी हुई अवधि का विवरण है। दूसरी अवधि खोलने के लिए उस पर दबाएँ। चेक-आउट और उसे रद्द करना पूरे प्रवास पर लागू होता है।', 'timeline')
ON CONFLICT (key) DO UPDATE SET ru = EXCLUDED.ru, en = EXCLUDED.en, hi = EXCLUDED.hi;
