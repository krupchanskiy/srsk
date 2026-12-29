-- «Выселить вместе»: группа «Платят вместе», своё время и «куда едет» у каждого остаются (ВГ 29.12.2026)
INSERT INTO translations (key, ru, en, hi, page) VALUES
    ('timeline_checkout_mates_title2', 'Выселить вместе', 'Check out together', 'साथ में चेक-आउट', 'timeline'),
    ('timeline_checkout_mates_hint', 'Дата общая. Время и «куда едет» — как выше, а если у человека указано своё, останется его. Обед в день выезда у каждого свой.', 'The date is shared. Time and destination are as above; if a person has their own, it is kept. Lunch on check-out day is individual.', 'तारीख़ साझा है। समय और गंतव्य ऊपर जैसे; किसी का अपना दर्ज हो तो वही रहेगा। चेक-आउट के दिन का भोजन हर एक का अपना है।', 'timeline')
ON CONFLICT (key) DO UPDATE SET ru = EXCLUDED.ru, en = EXCLUDED.en, hi = EXCLUDED.hi;
