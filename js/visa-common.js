// ==================== ВИЗЫ: ОБЩЕЕ ДЛЯ КАРТОЧКИ И АНКЕТ ====================
// Поля портала, вопросы анкет для людей и подготовка файлов. Подключают settings/visas.html и visa-form.html.
const VisaCommon = (() => {
    const LIMIT = 1000000;   // портал: файл до 1 МБ

    // [ключ, название на портале, подсказка, { date, req, long }]
    const STEPS = [
        { title: '1. Basic Details', ru: 'Основное и услуга', fields: [
            ['surname', 'Surname', 'Фамилия, как в паспорте', { req: 1 }],
            ['given_name', 'Given Name', 'Имя, как в паспорте', { req: 1 }],
            ['gender', 'Gender', 'Male / Female', { req: 1 }],
            ['to_mission', 'Are you submitting this application to Indian Missions Abroad?', 'Подаёте в посольство Индии за границей?', {}],
            ['diplomatic', 'Are you a foreign national holding diplomatic or official or service passport?', 'Дипломатический или служебный паспорт?', {}],
            ['nationality', 'Present Nationality', 'Гражданство', { req: 1 }],
            ['frro_state', 'FRRO/FRO State in India', 'Штат отделения FRRO', {}],
            ['frro_city', 'City/District', 'Город отделения FRRO', {}],
            ['newborn', 'Whether newly born child (born in India only)?', 'Ребёнок, родившийся в Индии?', {}],
            ['refugee', 'Refugee?', 'Беженец?', {}],
            ['surrendered', 'Have you surrendered your Indian passport?', 'Сдавали индийский паспорт?', {}]
        ] },
        { title: '2. Personal Details', ru: 'Личные данные', fields: [
            ['father_name', "Father's Name", 'Отец: фамилия и имя', { req: 1 }],
            ['mother_name', "Mother's Name", 'Мать: фамилия и имя', { req: 1 }],
            ['spouse_name', "Spouse's Name", 'Супруг(а)', {}],
            ['birth_date', 'Date of Birth', 'Дата рождения', { date: 1, req: 1 }],
            ['birth_place', 'Place of Birth', 'Город рождения', { req: 1 }],
            ['birth_country', 'Birth Country', 'Страна рождения', { req: 1 }],
            ['acquired_by', 'Manner of acquiring present nationality', 'Как получено гражданство', {}],
            ['acquired_on', 'Date of acquiring present nationality', 'Если гражданство не по рождению', { date: 1 }],
            ['prev_nationality', 'Previous Nationality (if any)', 'Прежнее гражданство', {}],
            ['height', 'Height', 'Рост, см', {}],
            ['marks', 'Any identification mark(s)', 'Особые приметы', {}],
            ['dual', 'Whether Holding Dual Nationality?', 'Второе гражданство', {}],
            ['military', 'Have you served in Military/Navy or Air Force?', 'Служба в армии', {}],
            ['category', 'Category', 'Категория', {}],
            ['indian_origin', 'Whether person of Indian Origin?', 'Индийское происхождение?', {}],
            ['religion', 'Religion', 'Религия', {}]
        ] },
        { title: '3. Passport, Visa & Arrival Details', ru: 'Паспорт, виза, приезд', fields: [
            ['passport_number', 'Passport Number', 'Номер паспорта', { req: 1 }],
            ['passport_country', 'Passport: Country of Issue', 'Страна выдачи', { req: 1 }],
            ['passport_place', 'Passport: Place of Issue', 'Место выдачи', { req: 1 }],
            ['passport_issued', 'Passport: Date of Issue', 'Дата выдачи', { date: 1, req: 1 }],
            ['passport_expiry', 'Passport: Expiry Date', 'Действует до', { date: 1, req: 1 }],
            ['visa_number', 'Visa Number', 'Номер визы', { req: 1 }],
            ['visa_country', 'Visa: Country of Issue', 'Страна выдачи визы', { req: 1 }],
            ['visa_place', 'Visa: Place of Issue', 'Город выдачи визы', { req: 1 }],
            ['visa_issued', 'Visa: Date of Issue', 'Дата выдачи визы', { date: 1, req: 1 }],
            ['visa_expiry', 'Visa: Expiry Date', 'Виза до', { date: 1, req: 1 }],
            ['visa_entries', 'Valid for', 'Multiple Entry / Single Entry — смотреть в визе', { req: 1 }],
            ['visa_type', 'Visa Type', 'Например EMPLOYMENT VISA', { req: 1 }],
            ['visa_subtype', 'Visa Subtype', 'Например E2', {}],
            ['visa_endorsement', 'Special Endorsement, if any', 'Отметка на визе', {}],
            ['board_place', 'Place of embarkation/boarding for India', 'Откуда вылетел: место', { req: 1 }],
            ['board_city', 'City of embarkation/boarding for India', 'Город', { req: 1 }],
            ['board_country', 'Country of embarkation/boarding for India', 'Страна', { req: 1 }],
            ['arrival_date', 'Date of Arrival in India', 'Дата прилёта в Индию', { date: 1, req: 1 }],
            ['mode', 'Mode of Journey', 'Чем прибыл', {}],
            ['arrival_place', 'Place of disembarkation/arrival in India', 'Аэропорт прилёта', { req: 1 }],
            ['flight', 'Flight/Train/Bus/Ship Number', 'Не обязательно', {}],
            ['purpose', 'Purpose of visit to India', 'Цель приезда', {}]
        ] },
        { title: '4. Address Details', ru: 'Адреса, организация, экстренный контакт', fields: [
            ['home_address', 'Address of last residence (Outside India)', 'Домашний адрес', { req: 1 }],
            ['home_city', 'City', 'Город', { req: 1 }],
            ['home_country', 'Country', 'Страна', { req: 1 }],
            ['in_address', 'Address intended for longer stay in India', 'Адрес ШРСК', {}],
            ['in_state', 'State', 'Штат ШРСК', {}],
            ['in_city', 'City/District', 'Город ШРСК', {}],
            ['in_pin', 'Pincode', 'Индекс ШРСК', {}],
            ['in_phone', 'Phone Number', 'Телефон ШРСК', {}],
            ['in_mobile', 'Mobile Number', 'Индийский номер человека, 10 цифр', {}],
            ['other_address', 'Any other Address in India', 'Если живёт не в ШРСК', {}],
            ['other_state', 'Other address: State', 'Другой адрес: штат', {}],
            ['other_city', 'Other address: City/District', 'Другой адрес: город', {}],
            ['other_pin', 'Other address: Pincode', 'Другой адрес: индекс', {}],
            ['other_phone', 'Other address: Phone Number', 'Другой адрес: телефон', {}],
            ['email', 'Email-ID', 'Почта человека', {}],
            ['profession', 'Profession/Occupation', 'Профессия', {}],
            ['org_name', 'Organization: Name', 'Организация: название', {}],
            ['org_address', 'Organization: Address', 'Организация: адрес', {}],
            ['org_state', 'Organization: State', 'Организация: штат', {}],
            ['org_city', 'Organization: City/District', 'Организация: город', {}],
            ['org_phone', 'Organization: Telephone Number', 'Организация: телефон', {}],
            ['org_email', 'Organization: Email-ID', 'Организация: почта', {}],
            ['org_epfo', 'Employer EPFO ID', 'Номер работодателя в EPFO', {}],
            ['org_establishment', 'Establishment ID', 'Номер организации', {}],
            ['em_name', 'Emergency: Name', 'Экстренный контакт: имя', { req: 1 }],
            ['em_country', 'Emergency: Country', 'Страна', {}],
            ['em_relation', 'Emergency: Relationship', 'Кем приходится', {}],
            ['em_address', 'Emergency: Address', 'Адрес', {}],
            ['em_city', 'Emergency: City/District', 'Город', {}],
            ['em_phone', 'Emergency: Phone Number', 'Телефон', {}]
        ] },
        { title: '5. Registration & Accompanying', ru: 'Прошлые регистрации и сопровождающие', fields: [
            ['prev_reg', 'Have you Registered Previously in India?', 'Был ли зарегистрирован раньше: Yes / No', { req: 1 }],
            ['prev_reg_details', 'Previous Registration Details', 'Номер, с какого по какое, штат, город, тип визы', { long: 1 }],
            ['accompanying', 'Accompanying Person Details', 'Имя, номер паспорта, родство, гражданство', { long: 1 }]
        ] },
        { title: '6. Service Details', ru: 'Вопросы по услуге', fields: [
            ['reg_current', 'Are you registered in current locality FRRO/FRO in the current visit?', 'Уже зарегистрированы здесь в этот приезд?', {}],
            ['q1', 'Q1', 'Вопрос портала по визе E2: где работает (третий сектор, NGO)', { long: 1 }]
        ] }
    ];
    // Этого портал при регистрации не спрашивает — из опросника, пригодится для визы
    const EXTRA = { title: 'Дополнительно', ru: 'портал при регистрации не спрашивает', fields: [
        ['spiritual_name', 'Духовное имя', '', {}],
        ['home_phone', 'Телефон в своей стране', '', {}],
        ['home_postcode', 'Почтовый индекс', '', {}],
        ['stay_days', 'Сколько дней в ШРСК', '', {}],
        ['next_country', 'Куда едет после Индии: страна', '', {}],
        ['next_city', 'Куда едет после Индии: город', '', {}],
        ['em_email', 'Экстренный контакт: почта', '', {}],
        ['photo_url', 'Фото из Google-формы (ссылка)', '', {}]
    ] };

    // ==================== АНКЕТЫ ДЛЯ ЛЮДЕЙ (951) ====================
    // Вопрос: [ключ, по-русски, как на портале, { t: вид, req, hint, show: ответы → показывать ли, cols, upload }]
    // Ключ с «_» — только развилка внутри анкеты, в базу не уходит. Скрытое по ветке не спрашиваем и не отправляем.
    const YN = 'yesno';
    const work = d => /EMPLOY/i.test(d.visa_type || '');   // приглашение и контракт — только для E2
    const is = (k, v) => d => d[k] === v;
    const yes = k => is(k, 'Yes');
    const NATION = [['Birth', 'По рождению'], ['Naturalization', 'Получено позже']];
    const FAMILY = [['Single', 'Не в браке'], ['Married', 'В браке'], ['Divorced', 'В разводе'], ['Widowed', 'Вдова / вдовец']];
    const REQ = { req: 1 }, DAY = { t: 'date', req: 1 };

    const WHO = [
        ['surname', 'Фамилия', 'Surname', { req: 1, hint: 'как в загранпаспорте' }],
        ['given_name', 'Имя', 'Given Name', { req: 1, hint: 'как в загранпаспорте' }],
        ['spiritual_name', 'Духовное имя', '', { any: 1 }],
        ['gender', 'Пол', 'Gender', { t: 'select', req: 1, opts: [['Male', 'Мужской'], ['Female', 'Женский']] }],
        ['birth_date', 'Дата рождения', 'Date of Birth', DAY],
        ['birth_place', 'Город рождения', 'Place of Birth', REQ],
        ['birth_country', 'Страна рождения', 'Birth Country', REQ],
        ['email', 'Ваша почта', 'Email', { req: 1, t: 'email' }]
    ];
    const CITIZEN = [
        ['nationality', 'Гражданство', 'Present Nationality', REQ],
        ['acquired_by', 'Как получено гражданство', 'Manner of acquiring nationality', { t: 'select', req: 1, opts: NATION }],
        ['acquired_on', 'Когда получено', 'Date of acquiring', { t: 'date', req: 1, show: is('acquired_by', 'Naturalization') }],
        ['prev_nationality', 'Прежнее гражданство', 'Previous Nationality', { req: 1, show: is('acquired_by', 'Naturalization') }]
    ];
    const PASSPORT = [
        ['passport_number', 'Номер загранпаспорта', 'Passport Number', REQ],
        ['passport_country', 'Страна выдачи', 'Country of Issue', REQ],
        ['passport_place', 'Место выдачи', 'Place of Issue', { req: 1, hint: 'как в паспорте, например MVD 77001' }],
        ['passport_issued', 'Дата выдачи', 'Date of Issue', DAY],
        ['passport_expiry', 'Действует до', 'Expiry Date', DAY]
    ];
    const HOME = [
        ['home_address', 'Адрес проживания', 'Address outside India', { req: 1, hint: 'улица, дом, квартира' }],
        ['home_city', 'Город', 'City', REQ],
        ['home_country', 'Страна', 'Country', REQ]
    ];
    const MARKS = ['marks', 'Особые приметы', 'Identification marks', { req: 1, hint: 'родинка, шрам и где; если нет — NONE' }];

    const FORMS = {
        registration: { title: 'Анкета для регистрации в FRRO', sections: [
            ['О вас', [...WHO, ...CITIZEN,
                ['dual', 'Есть второе гражданство?', 'Dual Nationality', { t: YN, req: 1 }],
                ['height', 'Рост, см', 'Height', REQ], MARKS,
                ['military', 'Служили в армии?', 'Served in Military/Navy/Air Force', { t: YN, req: 1 }],
                ['indian_origin', 'Есть индийское происхождение?', 'Person of Indian Origin', { t: YN, req: 1 }]]],
            ['Семья', [
                ['father_name', 'Отец: фамилия и имя', "Father's Name", REQ],
                ['mother_name', 'Мать: фамилия и имя', "Mother's Name", REQ],
                ['marital_status', 'Семейное положение', 'Marital Status', { t: 'select', req: 1, opts: FAMILY }],
                ['spouse_name', 'Супруг(а): фамилия и имя', "Spouse's Name", { req: 1, show: is('marital_status', 'Married') }]]],
            ['Загранпаспорт', PASSPORT],
            ['Виза', [
                ['visa_number', 'Номер визы', 'Visa Number', REQ],
                ['visa_country', 'Страна выдачи', 'Country of Issue', REQ],
                ['visa_place', 'Город выдачи', 'Place of Issue', REQ],
                ['visa_issued', 'Дата выдачи', 'Date of Issue', DAY],
                ['visa_expiry', 'Действует до', 'Expiry Date', DAY],
                ['visa_entries', 'Число въездов', 'Valid for', { t: 'select', req: 1, opts: [['Multiple Entry', 'Многократная (Multiple)'], ['Single Entry', 'Однократная (Single)'], ['Double Entry', 'Двукратная (Double)']] }],
                ['visa_type', 'Тип визы', 'Visa Type', { req: 1, hint: 'как в визе, например EMPLOYMENT' }],
                ['visa_subtype', 'Подтип', 'Visa Subtype', { hint: 'если указан, например E-2' }]]],
            ['Прилёт в Индию', [
                ['board_place', 'Аэропорт вылета', 'Place of boarding', REQ],
                ['board_city', 'Город вылета', 'City of boarding', REQ],
                ['board_country', 'Страна вылета', 'Country of boarding', REQ],
                ['arrival_date', 'Дата прилёта', 'Date of Arrival', DAY],
                ['arrival_place', 'Аэропорт прилёта', 'Place of arrival', { req: 1, hint: 'например DELHI' }],
                ['flight', 'Номер рейса', 'Flight Number', {}]]],
            ['Адреса и контакты', [...HOME,
                ['in_mobile', 'Индийский номер телефона', 'Mobile Number', { hint: '10 цифр, если есть' }],
                ['_srsk', 'Живёте в ШРСК?', '', { t: YN, req: 1 }],
                ['other_address', 'Адрес в Индии', 'Other Address in India', { req: 1, show: is('_srsk', 'No') }],
                ['other_state', 'Штат', 'State', { req: 1, show: is('_srsk', 'No') }],
                ['other_city', 'Город', 'City/District', { req: 1, show: is('_srsk', 'No') }],
                ['other_pin', 'Индекс', 'Pincode', { show: is('_srsk', 'No') }],
                ['other_phone', 'Телефон там', 'Phone Number', { show: is('_srsk', 'No') }]]],
            ['Экстренный контакт', [
                ['em_name', 'Фамилия и имя', 'Name', REQ],
                ['em_relation', 'Кем приходится', 'Relationship', { req: 1, hint: 'например MOTHER' }],
                ['em_phone', 'Телефон', 'Phone Number', REQ],
                ['_em_same', 'Живёт по вашему домашнему адресу?', '', { t: YN, req: 1 }],
                ['em_address', 'Адрес', 'Address', { req: 1, show: is('_em_same', 'No') }],
                ['em_city', 'Город', 'City', { req: 1, show: is('_em_same', 'No') }],
                ['em_country', 'Страна', 'Country', { req: 1, show: is('_em_same', 'No') }]]],
            ['Прошлые регистрации и спутники', [
                ['prev_reg', 'Регистрировались раньше в FRRO в Индии?', 'Registered Previously in India', { t: YN, req: 1 }],
                ['prev_reg_details', 'Прошлые регистрации', 'Previous Registration', { t: 'rows', req: 1, show: yes('prev_reg'), cols: ['Номер', 'С какого', 'По какое', 'Штат', 'Город', 'Тип визы'] }],
                ['_with', 'С вами едет семья или спутники?', 'Accompanying Person', { t: YN, req: 1 }],
                ['accompanying', 'Кто с вами', 'Accompanying Person Details', { t: 'rows', req: 1, show: yes('_with'), cols: ['Фамилия и имя', 'Номер паспорта', 'Кем приходится', 'Гражданство'] }]]],
            ['Документы', [
                ['_photo_sent', 'Уже присылали нам фото с анкетой на визу?', '', { t: YN, req: 1, hint: 'если да, второй раз не нужно' }],
                ['photo', 'Фото', 'Photo', { t: 'file', req: 1, show: is('_photo_sent', 'No'), hint: 'анфас, светлый фон, без обработки' }],
                ['_passport_note', 'Паспорт с визой и штампом въезда', '', { t: 'passport' }],
                ['invitation', 'Приглашение', 'Invitation', { t: 'file', many: 1, show: work, hint: 'по которому получали визу, если есть под рукой' }],
                ['contract', 'Контракт', 'Contract', { t: 'file', many: 1, show: work, hint: 'если есть под рукой' }]]],
            ['Кабинет e-FRRO', [
                ['_cabinet', 'Вы уже зарегистрировались на сайте e-FRRO?', '', { t: YN, req: 1, hint: 'заявку подаём от вашего имени, поэтому нужны ваши логин и пароль' }],
                ['_register', 'Зарегистрируйтесь, пожалуйста', '', { t: 'register', show: is('_cabinet', 'No') }],
                ['_login', 'Логин', 'Username', { any: 1, req: 1, show: yes('_cabinet'), hint: 'почта, с которой вы регистрировались на e-FRRO' }],
                ['_password', 'Пароль', 'Password', { t: 'password', any: 1, req: 1, show: yes('_cabinet') }]]]
        ] },
        visa: { title: 'Анкета для визы в Индию', sections: [
            ['О вас', [...WHO,
                ['_renamed', 'Меняли фамилию или имя?', 'Have you ever changed your name?', { t: YN, req: 1 }],
                ['prev_surname', 'Прежняя фамилия', 'Previous Surname', { req: 1, show: yes('_renamed') }],
                ['prev_given_name', 'Прежнее имя', 'Previous Name', { hint: 'если менялось', show: yes('_renamed') }],
                ['national_id', 'Номер внутреннего паспорта', 'Citizenship/National ID No.', REQ],
                MARKS,
                ['education', 'Образование', 'Educational Qualification', { req: 1, hint: 'например GRADUATE' }],
                ...CITIZEN]],
            ['Загранпаспорт', [...PASSPORT,
                ['_passport2', 'Есть второй действующий загранпаспорт?', 'Any other valid Passport', { t: YN, req: 1 }],
                ['passport2_country', 'Второй: страна выдачи', 'Country of Issue', { req: 1, show: yes('_passport2') }],
                ['passport2_number', 'Второй: номер', 'Passport No.', { req: 1, show: yes('_passport2') }],
                ['passport2_issued', 'Второй: дата выдачи', 'Date of Issue', { t: 'date', req: 1, show: yes('_passport2') }],
                ['passport2_place', 'Второй: место выдачи', 'Place of Issue', { req: 1, show: yes('_passport2') }]]],
            ['Адрес и телефон', [...HOME,
                ['home_postcode', 'Почтовый индекс', 'Postal/Zip Code', REQ],
                ['home_phone', 'Телефон', 'Phone', REQ],
                ['_same_address', 'Прописка по этому же адресу?', 'Permanent Address same', { t: YN, req: 1 }],
                ['permanent_address', 'Адрес прописки', 'Permanent Address', { req: 1, show: is('_same_address', 'No') }]]],
            ['Семья', [
                ['father_name', 'Отец: фамилия и имя', "Father's Name", REQ],
                ['father_nationality', 'Отец: гражданство', 'Nationality', REQ],
                ['father_prev_nationality', 'Отец: прежнее гражданство', 'Previous Nationality', { hint: 'если было' }],
                ['father_birth_place', 'Отец: город рождения', 'Place of Birth', REQ],
                ['father_birth_country', 'Отец: страна рождения', 'Country of Birth', REQ],
                ['mother_name', 'Мать: фамилия и имя', "Mother's Name", REQ],
                ['mother_nationality', 'Мать: гражданство', 'Nationality', REQ],
                ['mother_prev_nationality', 'Мать: прежнее гражданство', 'Previous Nationality', { hint: 'если было' }],
                ['mother_birth_place', 'Мать: город рождения', 'Place of Birth', REQ],
                ['mother_birth_country', 'Мать: страна рождения', 'Country of Birth', REQ],
                ['marital_status', 'Семейное положение', 'Marital Status', { t: 'select', req: 1, opts: FAMILY }],
                ...[['spouse_name', 'Супруг(а): фамилия и имя', "Spouse's Name"], ['spouse_nationality', 'Супруг(а): гражданство', 'Nationality'],
                    ['spouse_birth_place', 'Супруг(а): город рождения', 'Place of Birth'], ['spouse_birth_country', 'Супруг(а): страна рождения', 'Country of Birth']]
                    .map(f => [...f, { req: 1, show: is('marital_status', 'Married') }]),
                ['spouse_prev_nationality', 'Супруг(а): прежнее гражданство', 'Previous Nationality', { hint: 'если было', show: is('marital_status', 'Married') }]]],
            ['Работа', [
                ['occupation', 'Профессия', 'Present Occupation', { req: 1, hint: 'не работаете — UNEMPLOYED, на пенсии — RETIRED' }],
                ['_works', 'Сейчас работаете?', '', { t: YN, req: 1 }],
                ['employer_name', 'Организация', 'Employer Name', { req: 1, show: yes('_works') }],
                ['employer_address', 'Адрес организации', 'Address', { req: 1, show: yes('_works') }],
                ['employer_phone', 'Телефон организации', 'Phone', { show: yes('_works') }],
                ['military', 'Служили в армии, полиции или охране?', 'Military/Police/Security', { t: YN, req: 1 }],
                ['military_org', 'Где служили', 'Organization', { req: 1, show: yes('military') }],
                ['military_rank', 'Звание и должность', 'Rank, Designation', { req: 1, show: yes('military') }],
                ['military_place', 'Место службы', 'Place of Posting', { req: 1, show: yes('military') }]]],
            ['Поездка', [
                ['visa_wanted', 'Какую визу оформляем', 'Purpose', { t: 'select', req: 1, opts: [['E2', 'E2 — рабочая, NGO'], ['X2', 'X2 — храмы и подобные организации'], ['?', 'Не знаю']] }],
                ['apply_country', 'В какой стране подаёте на визу', 'Country you are applying from', REQ],
                ['apply_city', 'В каком городе консульство', 'Indian Mission', { req: 1, hint: 'например MOSCOW' }],
                ['planned_arrival', 'Когда планируете въезд', 'Expected Date of Arrival', DAY],
                ['port_arrival', 'Аэропорт прилёта', 'Port of Arrival', { req: 1, hint: 'например DELHI' }],
                ['port_exit', 'Аэропорт вылета', 'Expected Port of Exit', { req: 1, hint: 'например DELHI' }]]],
            ['Прошлые поездки', [
                ['visited_india', 'Были в Индии раньше?', 'Have you ever visited India before?', { t: YN, req: 1 }],
                ['last_india_address', 'Где жили в последний раз', 'Address', { req: 1, show: yes('visited_india') }],
                ['last_india_cities', 'Какие города посетили', 'Cities previously visited', { req: 1, show: yes('visited_india') }],
                ['last_visa_number', 'Номер последней визы', 'Last Indian Visa No.', { req: 1, show: yes('visited_india') }],
                ['last_visa_type', 'Тип последней визы', 'Type of Visa', { req: 1, show: yes('visited_india') }],
                ['last_visa_place', 'Где выдана', 'Place of Issue', { req: 1, show: yes('visited_india') }],
                ['last_visa_issued', 'Когда выдана', 'Date of Issue', { t: 'date', req: 1, show: yes('visited_india') }],
                ['visa_refused', 'Вам отказывали в визе или продлении в Индии?', 'Permission refused', { t: YN, req: 1 }],
                ['visa_refused_details', 'Когда и кем отказано', 'Details', { req: 1, show: yes('visa_refused') }],
                ['_ten', 'Были в других странах за последние 10 лет?', 'Countries visited in last 10 years', { t: YN, req: 1 }],
                ['countries_10y', 'Какие страны', '', { req: 1, show: yes('_ten') }],
                ['saarc', 'За последние 3 года были в Непале, Шри-Ланке, Бангладеш, Бутане, на Мальдивах, в Пакистане или Афганистане?', 'SAARC countries in last 3 years', { t: YN, req: 1 }],
                ['saarc_details', 'Куда и когда ездили', 'Country, Year, Number of visits', { t: 'rows', req: 1, show: yes('saarc'), full: 1, cols: ['Страна', 'Год', 'Сколько раз'] }]]],
            ['Контакт в вашей стране', [
                ['ref_name', 'Фамилия и имя', 'Reference Name', REQ],
                ['ref_address', 'Адрес', 'Address', REQ],
                ['ref_country', 'Страна', 'Country', REQ],
                ['ref_phone', 'Телефон', 'Phone', REQ]]],
            ['Документы', [
                ['photo', 'Фото', 'Photo', { t: 'file', req: 1, hint: 'квадратное, анфас, белый фон, не старше месяца' }],
                ['passport_visa', 'Разворот загранпаспорта', 'Passport', { t: 'file', req: 1, many: 1 }],
                ['education_file', 'Диплом', 'Education', { t: 'file', many: 1, upload: 'education', hint: 'если есть под рукой' }],
                ['invitation', 'Приглашение', 'Invitation', { t: 'file', many: 1, hint: 'если уже получили' }],
                ['contract', 'Контракт', 'Contract', { t: 'file', many: 1, hint: 'если уже подписан' }]]]
        ] }
    };

    // ==================== ФАЙЛЫ ====================
    // Сроки (952): срочное — в плашку Финансов и наверх вкладки
    const ISSUES = {
        visa_over: ['Срок пребывания прошёл', 1], stay_over: ['Выезд записан позже срока', 0], flight_over: ['Билет позже срока', 0],   // срочно — с visa_soon, за 30 дней (ВГ 23.12)
        visa_soon: ['Срок пребывания заканчивается', 1], passport_over: ['Паспорт закончился', 1], reg_soon: ['Регистрация FRRO заканчивается', 1],
        reg_due: ['Пора подавать на регистрацию', 1], left_check: ['Улетел?', 1], fly_soon: ['Скоро улетает', 0], away: ['Улетел, ждём новый штамп', 0], run_back: ['Возвращение с визарана: нужен новый штамп', 1],
        type_due: ['Узнать тип визы', true],
        no_ticket: ['Обратного билета нет', 0], passport_year: ['Паспорту меньше года, пора менять', 0],
        dates_differ: ['Разные даты здесь и в контакте', 0], no_entry: ['Нет штампа о въезде', 0], no_type: ['Тип визы неизвестен', 0], no_visa: ['Срок визы неизвестен', 0], no_passport: ['Срок паспорта неизвестен', 0]
    };
    const kb = b => b >= 1000000 ? (b / 1000000).toFixed(1) + ' МБ' : Math.max(1, Math.round(b / 1000)) + ' КБ';
    const script = src => new Promise((ok, no) => {
        if (document.querySelector(`script[src="${src}"]`)) { ok(); return; }
        const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('Не загрузилась библиотека PDF')); document.head.append(s);
    });
    const blobOf = (canvas, q) => new Promise(r => canvas.toBlob(r, 'image/jpeg', q));

    async function imageCanvas(file) {
        let bmp;
        try { bmp = await createImageBitmap(file); } catch (err) { throw new Error(`«${file.name}» не открывается. Сохраните как JPG и загрузите снова`); }
        const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0);
        return c;
    }
    function shrink(c, side) {
        const k = Math.min(1, side / Math.max(c.width, c.height));
        if (k === 1) return c;
        const r = document.createElement('canvas'); r.width = Math.round(c.width * k); r.height = Math.round(c.height * k);
        const g = r.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(c, 0, 0, r.width, r.height);
        return r;
    }
    // От лучшего качества к худшему — берём первое, что влезло в лимит
    const LEVELS = [[2600, .9], [2200, .85], [2000, .75], [1700, .7], [1500, .6], [1250, .55]];

    async function photoFile(file) {
        if (file.type === 'image/jpeg' && file.size <= LIMIT) return file;   // портал не принимает обработанные — не трогаем
        const c = await imageCanvas(file);
        for (const [side, q] of LEVELS) { const b = await blobOf(shrink(c, side), q); if (b.size <= LIMIT) return b; }
        throw new Error('Фото не уместилось в 1 МБ');
    }

    async function pdfPages(file) {
        await script('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js');
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
        const doc = await window.pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
        const out = [];
        for (let i = 1; i <= doc.numPages; i++) {
            const page = await doc.getPage(i);
            const base = page.getViewport({ scale: 1 });
            const view = page.getViewport({ scale: 2600 / Math.max(base.width, base.height) });
            const c = document.createElement('canvas'); c.width = view.width; c.height = view.height;
            await page.render({ canvasContext: c.getContext('2d'), viewport: view }).promise;
            out.push(c);
        }
        return out;
    }

    async function toPdf(canvases) {
        await script('https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js');
        for (const [side, q] of LEVELS) {
            const doc = await window.PDFLib.PDFDocument.create();
            for (const c of canvases) {
                const img = await doc.embedJpg(await (await blobOf(shrink(c, side), q)).arrayBuffer());
                const k = (c.width > c.height ? 842 : 595) / img.width;   // ширина листа А4
                doc.addPage([img.width * k, img.height * k]).drawImage(img, { x: 0, y: 0, width: img.width * k, height: img.height * k });
            }
            const bytes = await doc.save();
            if (bytes.length <= LIMIT) return new Blob([bytes], { type: 'application/pdf' });
        }
        throw new Error('Не уместилось в 1 МБ. Загрузите страницы несколькими файлами');
    }

    // Имя файла сразу говорит, чей он, что это и когда пришёл (ВГ 23.12): MAKAROV_NIKITA_photo_2026-12-23.jpg
    function fileName(data, type, ext, n = 1) {
        const w = s => (s || '').toUpperCase().replace(/[^A-Z]+/g, '');
        const who = [w(data?.surname), w(data?.given_name)].filter(Boolean).join('_') || 'PERSON';
        return `${data ? who : 'SRSK'}_${type}_${new Date().toLocaleDateString('sv-SE')}${n > 1 ? '_' + n : ''}.${ext}`;
    }

    // Файлы человека → то, что примет портал: фото JPG или PDF, каждый до 1 МБ
    async function prepare(files, type) {
        if (type === 'photo') return [await photoFile(files[0])];
        // Фотографии страниц складываем в один PDF; готовые PDF — каждый отдельно
        const out = [], pics = files.filter(f => f.type !== 'application/pdf');
        if (pics.length) out.push(await toPdf(await Promise.all(pics.map(imageCanvas))));
        for (const f of files.filter(x => x.type === 'application/pdf')) out.push(f.size <= LIMIT ? f : await toPdf(await pdfPages(f)));
        return out;
    }

    const REGISTER = 'https://indianfrro.gov.in/efrro/sessions/user-registration';   // проверено 24.12.2026
    return { REGISTER, STEPS, EXTRA, FORMS, ISSUES, LIMIT, prepare, fileName, kb };
})();
