-- 994: привязать группу (бронь шахматки и/или запись «Расписания») к ретриту одним действием (ВГ 26.12.2026)
-- Бронь и её места — на ретрит; места без имени: стороннее мероприятие → «Группа», наш ретрит → «Гость»;
-- запись «Расписания» — связана и подтверждена; контакта у ретрита нет — берём из брони (или записи):
-- карточка по телефону или имени, не нашлась — черновая (842).
CREATE OR REPLACE FUNCTION public.link_group_to_retreat(
    p_retreat uuid, p_bookings uuid[] DEFAULT '{}', p_plans uuid[] DEFAULT '{}')
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
    v_ret retreats%ROWTYPE;
    v_seats int;
    v_name text; v_phone text; v_tg text; v_digits text;
    v_ids uuid[]; v_contact uuid;
BEGIN
    IF NOT is_staff(auth.uid()) THEN RAISE EXCEPTION 'Нет прав'; END IF;
    SELECT * INTO v_ret FROM retreats WHERE id = p_retreat;
    IF NOT FOUND THEN RAISE EXCEPTION 'Ретрит не найден'; END IF;
    IF EXISTS (SELECT 1 FROM bookings WHERE id = ANY(p_bookings) AND retreat_id <> p_retreat)
       OR EXISTS (SELECT 1 FROM retreat_plans WHERE id = ANY(p_plans) AND retreat_id <> p_retreat) THEN
        RAISE EXCEPTION 'Группа уже относится к другому ретриту';
    END IF;

    UPDATE bookings SET retreat_id = p_retreat WHERE id = ANY(p_bookings) AND retreat_id IS NULL;
    UPDATE residents SET retreat_id = p_retreat
     WHERE booking_id = ANY(p_bookings) AND retreat_id IS NULL AND status <> 'cancelled';
    UPDATE residents r SET category_id = c.id
      FROM resident_categories c
     WHERE c.slug = CASE WHEN v_ret.is_external THEN 'group' ELSE 'guest' END
       AND r.booking_id = ANY(p_bookings) AND r.retreat_id = p_retreat AND r.status <> 'cancelled'
       AND r.vaishnava_id IS NULL AND r.guest_name IS NULL
       AND r.category_id IN (SELECT id FROM resident_categories WHERE slug IN ('group', 'guest'))
       AND r.category_id <> c.id;

    UPDATE retreat_plans SET retreat_id = p_retreat, status = 'confirmed'
     WHERE retreat_id IS NULL AND kind = 'event'
       AND (id = ANY(p_plans) OR id IN (SELECT plan_id FROM bookings WHERE id = ANY(p_bookings)));

    IF v_ret.contact_vaishnava_id IS NULL THEN
        -- Без контакта в окно группы пишется название группы — это не человек
        SELECT x.n, x.p, x.t INTO v_name, v_phone, v_tg FROM (
            SELECT 1 o, btrim(contact_name) n, contact_phone p, contact_telegram t FROM bookings
             WHERE id = ANY(p_bookings) AND btrim(contact_name) IS DISTINCT FROM btrim(name)
            UNION ALL
            SELECT 2, btrim(contact_name), contact_phone, NULL FROM retreat_plans WHERE id = ANY(p_plans)
        ) x WHERE x.n <> '' ORDER BY x.o, x.p IS NULL LIMIT 1;
        IF v_name IS NOT NULL THEN
            v_digits := right(regexp_replace(coalesce(v_phone, ''), '\D', '', 'g'), 10);
            IF length(v_digits) = 10 THEN
                SELECT array_agg(id) INTO v_ids FROM vaishnavas WHERE NOT coalesce(is_deleted, false)
                   AND right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10) = v_digits;
            END IF;
            IF v_ids IS NULL THEN
                SELECT array_agg(id) INTO v_ids FROM vaishnavas WHERE NOT coalesce(is_deleted, false)
                   AND lower(v_name) IN (lower(btrim(spiritual_name)),
                       lower(btrim(concat_ws(' ', first_name, last_name))), lower(btrim(concat_ws(' ', last_name, first_name))));
            END IF;
            IF cardinality(v_ids) = 1 THEN v_contact := v_ids[1];
            ELSIF v_ids IS NULL THEN
                INSERT INTO vaishnavas (spiritual_name, phone, telegram, status, is_draft, notes)
                VALUES (v_name, nullif(btrim(v_phone), ''), nullif(btrim(v_tg), ''), 'guest', true,
                        'Контактное лицо: ' || v_ret.name_ru)
                RETURNING id INTO v_contact;
            END IF;   -- подходят несколько карточек — не гадаем, контакт выберут в карточке ретрита
            UPDATE retreats SET contact_vaishnava_id = v_contact WHERE id = p_retreat AND v_contact IS NOT NULL;
        END IF;
    END IF;

    SELECT count(*) INTO v_seats FROM residents
     WHERE booking_id = ANY(p_bookings) AND retreat_id = p_retreat AND status <> 'cancelled';
    RETURN jsonb_build_object('seats', v_seats, 'contact_id', v_contact, 'contact_name', CASE WHEN v_contact IS NOT NULL THEN v_name END);
END $$;
REVOKE ALL ON FUNCTION public.link_group_to_retreat(uuid, uuid[], uuid[]) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.link_group_to_retreat(uuid, uuid[], uuid[]) TO authenticated;

INSERT INTO translations (key, ru, en, hi) VALUES
  ('gb_new_retreat', 'Создать ретрит', 'Create retreat', 'रिट्रीट बनाएँ'),
  ('gb_new_retreat_cancel', 'Не создавать', 'Do not create', 'न बनाएँ'),
  ('gb_new_retreat_name', 'Название нового ретрита', 'New retreat name', 'नए रिट्रीट का नाम'),
  ('gb_new_retreat_external', 'Стороннее мероприятие (приезжает группа)', 'External event (a group is coming)', 'बाहरी कार्यक्रम (समूह आ रहा है)'),
  ('gb_new_retreat_own', 'Наш ретрит', 'Our retreat', 'हमारा रिट्रीट'),
  ('gb_new_retreat_hint', 'Создастся вместе с сохранением группы: даты, номера и контакт — из этого окна. Цены и остальное — потом в карточке ретрита.', 'It is created when the group is saved: dates, rooms and contact come from this window. Prices and the rest can be added later in the retreat card.', 'समूह सहेजने पर बनेगा: तिथियाँ, कमरे और संपर्क इसी विंडो से। कीमतें आदि बाद में रिट्रीट कार्ड में।'),
  ('gb_new_retreat_exists', 'На эти даты уже есть: {names}. Если это он — выберите его в списке.', 'Already on these dates: {names}. If it is the same one, pick it in the list.', 'इन तिथियों पर पहले से है: {names}। यदि यही है तो सूची में चुनें।'),
  ('gb_new_retreat_name_required', 'Впишите название ретрита', 'Enter the retreat name', 'रिट्रीट का नाम लिखें')
ON CONFLICT (key) DO UPDATE SET ru = excluded.ru, en = excluded.en, hi = excluded.hi;
