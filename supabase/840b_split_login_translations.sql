-- 840b: надписи «общий вход» в карточке человека (person.js v=37)
insert into public.translations (key, ru, en, hi, page) values
 ('person_dup_reason_login', 'один вход в портал', 'same portal login', 'एक ही पोर्टल लॉगिन', 'person'),
 ('person_same_merge', 'Один человек — слить', 'Same person — merge', 'एक ही व्यक्ति — मिलाएँ', 'person'),
 ('person_dup_family', 'Семья…', 'Family…', 'परिवार…', 'person'),
 ('person_split_title', 'Чей это вход?', 'Whose login is it?', 'यह लॉगिन किसका है?', 'person'),
 ('person_split_hint', 'У этих людей один вход в портал гостя. Выберите, чья это почта, — вход останется у него, у второго отвяжется. Брони, оплаты и данные обоих не меняются.',
   'These people share one guest portal login. Choose whose email it is — the login stays with them and is unlinked from the other. Bookings, payments and details of both stay unchanged.',
   'इन लोगों का अतिथि पोर्टल में एक ही लॉगिन है। चुनें कि ईमेल किसका है — लॉगिन उसके पास रहेगा, दूसरे से हट जाएगा। दोनों की बुकिंग, भुगतान और जानकारी नहीं बदलेगी।', 'person'),
 ('person_split_keep', 'Вход — у {name}', 'Login belongs to {name}', 'लॉगिन {name} का है', 'person'),
 ('person_split_done', 'Вход разделён', 'Login separated', 'लॉगिन अलग किया गया', 'person')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi;
