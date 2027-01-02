CREATE OR REPLACE FUNCTION public.tg_on_integrity_alert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Вопросы о людях ведёт CRM (плашка на главной финансов), в Телеграм — только о деньгах
  IF NEW.check_name IN ('shared_login_blocks_portal', 'registration_dates_drift') THEN RETURN NEW; END IF;
  PERFORM tg_send('finance', format(
    E'🔴 <b>Нарушение целостности</b>\n%s\nЗатронуто записей: %s\n\n<a href="https://in.rupaseva.com/finance/index.html">Открыть финмодуль</a>',
    tg_escape(NEW.detail), NEW.bad_count));
  RETURN NEW;
END;
$function$;
