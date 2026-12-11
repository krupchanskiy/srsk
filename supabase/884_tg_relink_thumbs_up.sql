-- Перепроведение после сторно возвращает 👍 (ВГ, 11.12.2026).
-- Сторно ставит на сообщение в чате 👎 (457). Когда ту же трату проводят заново
-- (например, расход Завода переделали в выдачу на счёт Завода — долг), новая
-- операция к сообщению не была привязана, и 👎 оставался навсегда: человек в чате
-- видел «отклонено», хотя деньги учтены.
--
-- Правило: новую операцию привязываем к заявке (tg_draft_operations). Если при
-- этом последняя реакция на сообщении — 👎, а операция в силе, бот ставит 👍.
-- При обычном проведении (tg_post_draft) последней реакции 👎 нет — ничего не
-- меняется, двойного 👍 не будет.

CREATE OR REPLACE FUNCTION public.tg_on_draft_link_reaction()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_d record;
  v_last text;
BEGIN
  SELECT d.chat_id, d.source_message_id INTO v_d
    FROM tg_drafts d
   WHERE d.id = NEW.draft_id AND d.status = 'posted';
  IF NOT FOUND THEN RETURN NEW; END IF;

  -- операция в силе
  IF NOT EXISTS (
    SELECT 1 FROM fin_operations o
     WHERE o.id = NEW.operation_id AND o.type::text <> 'reversal' AND NOT o.is_reversed
  ) THEN
    RETURN NEW;
  END IF;

  SELECT r.emoji INTO v_last
    FROM tg_reactions r
   WHERE r.chat_id = v_d.chat_id AND r.message_id = v_d.source_message_id
     AND r.status IN ('pending', 'sent', 'failed')
   ORDER BY r.created_at DESC, r.id DESC
   LIMIT 1;

  IF v_last = '👎' THEN
    PERFORM tg_set_reaction(v_d.chat_id, v_d.source_message_id, '👍');
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.tg_on_draft_link_reaction() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_tg_draft_link_reaction ON public.tg_draft_operations;
CREATE TRIGGER trg_tg_draft_link_reaction
  AFTER INSERT ON public.tg_draft_operations
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_on_draft_link_reaction();

-- Разово: 8 такси Ашиша, перепроведённых в долг Завода 20.11 и 11.12 без привязки
-- (выдачи Ашиш → Завод fa7a2011-…). Привязка ставит 👍 через триггер выше.
INSERT INTO public.tg_draft_operations (draft_id, operation_id, role, seq) VALUES
  ('1632babf-2d0d-4984-b538-d7a8dff55b04', 'fa7a2011-0000-4000-8000-000000000103', 'transfer', 2), -- 10/10 Дамодар
  ('ea95d1f6-ee3d-45b3-bb92-8f54fbc8cc82', 'fa7a2011-0000-4000-8000-000000000104', 'transfer', 2), -- 21/10 Юрий
  ('227b06f2-beac-48aa-840b-c0dad2c951fd', 'fa7a2011-0000-4000-8000-000000000105', 'transfer', 2), -- 27/10 Василий
  ('e053b876-6513-468d-9911-5c9a3ab867d8', 'fa7a2011-0000-4000-8000-000000000106', 'transfer', 2), -- 26/10 Джаянта
  ('8526c6cc-0ef1-4b51-9cf4-ad1ffc30e55e', 'fa7a2011-0000-4000-8000-000000000107', 'transfer', 2), -- 30/10 Дамодар
  ('7e6244d6-7829-4556-b141-e1b280002f58', 'fa7a2011-0000-4000-8000-000000000108', 'transfer', 2), -- 4/11 Вамши Прия
  ('0f5560d0-962d-421f-821d-886ffa7af3ba', 'fa7a2011-0000-4000-8000-000000001201', 'transfer', 2), -- 20/10 Джаянта
  ('4c5bf158-b8ab-4eff-8837-e55f27a809bc', 'fa7a2011-0000-4000-8000-000000001202', 'transfer', 2)  -- 31/07 Джаянта
ON CONFLICT DO NOTHING;
