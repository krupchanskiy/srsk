-- 878: подпись «Фото, поданное в FRRO» в «Моём профиле» портала гостя (мигр. 877)
insert into public.translations (key, ru, en, hi, context, page)
values ('portal_frro_photo',
        'Фото, поданное в FRRO (видите только вы)',
        'Photo submitted to FRRO (visible only to you)',
        'FRRO को भेजी गई फ़ोटो (केवल आपको दिखती है)',
        'Подпись под фото профиля: паспортное фото для Form III', 'guest-portal')
on conflict (key) do nothing;
