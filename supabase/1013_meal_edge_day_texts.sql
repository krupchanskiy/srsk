-- Галочки early_checkin / late_checkout в окне брони — про питание в крайний день, а не про полосу шахматки (ВГ 29.12.2026)
INSERT INTO translations (key, ru, en, hi, page) VALUES
    ('arrival_legacy_breakfast', 'Завтрак в день заезда', 'Breakfast on check-in day', 'चेक-इन के दिन नाश्ता', 'timeline'),
    ('departure_legacy_lunch', 'Обед в день выезда', 'Lunch on check-out day', 'चेक-आउट के दिन दोपहर का भोजन', 'timeline'),
    ('arrival_hint_legacy', 'в день заезда считаются завтрак и обед', 'breakfast and lunch are counted on check-in day', 'चेक-इन के दिन नाश्ता और दोपहर का भोजन गिने जाते हैं', 'timeline'),
    ('departure_hint_legacy', 'в день выезда считаются завтрак и обед', 'breakfast and lunch are counted on check-out day', 'चेक-आउट के दिन नाश्ता और दोपहर का भोजन गिने जाते हैं', 'timeline'),
    ('arrival_legacy_note', 'Кухня считает этот приём. Снимите, если питание не нужно. Если время не указано, номер в шахматке занят весь этот день.', 'The kitchen counts this meal. Untick it if the meal is not needed. If no time is set, the room shows as occupied all that day.', 'रसोई यह भोजन गिनती है। ज़रूरत न हो तो हटाएँ। समय न हो तो कमरा उस पूरे दिन भरा दिखता है।', 'timeline')
ON CONFLICT (key) DO UPDATE SET ru = EXCLUDED.ru, en = EXCLUDED.en, hi = EXCLUDED.hi;
