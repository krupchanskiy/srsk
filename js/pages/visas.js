// ==================== ВИЗЫ: РЕГИСТРАЦИЯ В e-FRRO (миграция 950) ====================
// Одна карточка на человека; порядок шагов и полей — ровно как на портале indianfrro.gov.in/efrro
// (требование ВГ 22.12: шаг за шагом переносить анкету на портал). Видят только суперпользователи.
// Стандартные ответы ШРСК лежат в базе (visa_defaults): поле пустое → берётся стандартное.
const Visas = (() => {
    const e = s => Layout.escapeHtml(s == null ? '' : String(s));
    const $ = id => document.getElementById(id);
    const PORTAL = 'https://indianfrro.gov.in/efrro/sessions/user-login';
    const LIMIT = 1000000;   // портал: файл до 1 МБ

    // [ключ, название на портале, подсказка, { date, req, long }]
    const STEPS = [
        { title: '1. Basic Details', ru: 'Основное и услуга', fields: [
            ['surname', 'Surname', 'Фамилия, как в паспорте', { req: 1 }],
            ['given_name', 'Given Name', 'Имя, как в паспорте', { req: 1 }],
            ['gender', 'Gender', 'Male / Female', { req: 1 }],
            ['to_mission', 'Are you submitting this application to Indian Missions Abroad?', '', {}],
            ['diplomatic', 'Are you a foreign national holding diplomatic or official or service passport?', '', {}],
            ['nationality', 'Present Nationality', 'Гражданство', { req: 1 }],
            ['frro_state', 'FRRO/FRO State in India', '', {}],
            ['frro_city', 'City/District', '', {}],
            ['newborn', 'Whether newly born child (born in India only)?', '', {}],
            ['refugee', 'Refugee?', '', {}],
            ['surrendered', 'Have you surrendered your Indian passport?', '', {}]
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
            ['category', 'Category', '', {}],
            ['indian_origin', 'Whether person of Indian Origin?', '', {}],
            ['religion', 'Religion', '', {}]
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
            ['mode', 'Mode of Journey', '', {}],
            ['arrival_place', 'Place of disembarkation/arrival in India', 'Аэропорт прилёта', { req: 1 }],
            ['flight', 'Flight/Train/Bus/Ship Number', 'Не обязательно', {}],
            ['purpose', 'Purpose of visit to India', '', {}]
        ] },
        { title: '4. Address Details', ru: 'Адреса, организация, экстренный контакт', fields: [
            ['home_address', 'Address of last residence (Outside India)', 'Домашний адрес', { req: 1 }],
            ['home_city', 'City', 'Город', { req: 1 }],
            ['home_country', 'Country', 'Страна', { req: 1 }],
            ['in_address', 'Address intended for longer stay in India', '', {}],
            ['in_state', 'State', '', {}],
            ['in_city', 'City/District', '', {}],
            ['in_pin', 'Pincode', '', {}],
            ['in_phone', 'Phone Number', '', {}],
            ['in_mobile', 'Mobile Number', 'Индийский номер человека, 10 цифр', {}],
            ['other_address', 'Any other Address in India', 'Если живёт не в ШРСК', {}],
            ['other_state', 'Other address: State', '', {}],
            ['other_city', 'Other address: City/District', '', {}],
            ['other_pin', 'Other address: Pincode', '', {}],
            ['other_phone', 'Other address: Phone Number', '', {}],
            ['email', 'Email-ID', 'Почта человека', {}],
            ['profession', 'Profession/Occupation', '', {}],
            ['org_name', 'Organization: Name', '', {}],
            ['org_address', 'Organization: Address', '', {}],
            ['org_state', 'Organization: State', '', {}],
            ['org_city', 'Organization: City/District', '', {}],
            ['org_phone', 'Organization: Telephone Number', '', {}],
            ['org_email', 'Organization: Email-ID', '', {}],
            ['org_epfo', 'Employer EPFO ID', '', {}],
            ['org_establishment', 'Establishment ID', '', {}],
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
            ['reg_current', 'Are you registered in current locality FRRO/FRO in the current visit?', '', {}],
            ['q1', 'Q1', 'Для визы E2 — третий сектор (NGO)', { long: 1 }]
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
    const ALL = [...STEPS, EXTRA].flatMap(s => s.fields);
    const FIELD = Object.fromEntries(ALL.map(f => [f[0], f]));

    // Документы в порядке портала. common — один файл на всех (person_id пусто)
    const DOCS = [
        { n: 1, name: 'Photo', ru: 'Фото: светлый фон, анфас', type: 'photo' },
        { n: 2, name: 'Passport and Visa', ru: 'Паспорт и виза', type: 'passport_visa' },
        { n: 3, name: 'Residence proof', ru: 'С-форма (Form III)', type: 'residence' },
        { n: 4, name: 'Contract paper', ru: 'Контракт', type: 'contract' },
        { n: 5, name: 'Tenant Verification', ru: 'PPP', type: 'ppp', common: 1 },
        { n: 6, name: 'Request letter & Undertaking letter', ru: 'Письмо об ответственности', type: 'undertaking' },
        { n: 7, name: 'Registration Certificate', ru: 'PPP', type: 'ppp', common: 1 },
        { n: 8, name: 'FCRA', ru: 'FCRA Говардхан', type: 'fcra', common: 1 },
        { n: 9, name: 'Annual Report', ru: 'ITR', type: 'itr', common: 1 },
        { n: 10, name: 'Others', ru: 'Другое, если портал попросит', type: 'other', optional: 1 }
    ];
    const COMMON = DOCS.filter((d, i) => d.common && DOCS.findIndex(x => x.type === d.type) === i);

    const STATUS = {
        action: { ru: 'Требуется доработка', cls: 'badge-error' },
        submitted: { ru: 'На рассмотрении', cls: 'badge-info' },
        draft: { ru: 'Готовим', cls: 'badge-warning' },
        granted: { ru: 'Выдано', cls: 'badge-success' },
        rejected: { ru: 'Отказано', cls: 'badge-neutral' },
        none: { ru: 'Оформляли не мы — данные на будущее', cls: 'badge-ghost' }
    };
    const SERVICES = ['Registration', 'Visa Extension', 'Stay Visa Extension', 'Exit Permit'];

    const S = { people: [], apps: [], files: [], defaults: {}, docs: {}, contacts: {}, tab: 'list', id: null, search: '', imp: null };

    // ==================== ДАННЫЕ ====================
    async function load() {
        const db = Layout.db;
        const [p, a, f, d] = await Promise.all([
            db.from('visa_people').select('*').order('created_at'),
            db.from('visa_applications').select('*').order('created_at', { ascending: false }),
            db.from('visa_files').select('*').order('created_at'),
            db.from('visa_defaults').select('key, value')
        ]);
        const err = p.error || a.error || f.error || d.error;
        if (err) { Layout.handleError(err, 'Визы'); return false; }
        S.people = p.data; S.apps = a.data; S.files = f.data;
        S.defaults = Object.fromEntries(d.data.map(x => [x.key, x.value]));
        const ids = S.people.map(x => x.vaishnava_id).filter(Boolean);
        S.docs = {}; S.contacts = {};
        if (ids.length) {
            const [vd, v] = await Promise.all([
                db.from('vaishnava_documents').select('*').in('vaishnava_id', ids),
                db.from('vaishnavas').select('id, spiritual_name, first_name, last_name, gender, birth_date, email, indian_phone, visa_expiry').in('id', ids)
            ]);
            if (vd.error || v.error) { Layout.handleError(vd.error || v.error, 'Визы: контакты'); return false; }
            vd.data.forEach(x => { S.docs[x.vaishnava_id] = x; });
            v.data.forEach(x => { S.contacts[x.id] = x; });
        }
        return true;
    }

    const person = id => S.people.find(p => p.id === id);
    const appOf = id => S.apps.find(a => a.person_id === id && a.kind === 'registration');
    const val = (p, k) => (p.data[k] || '').trim() || S.defaults[k] || '';
    const shown = (k, v) => FIELD[k]?.[3].date && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v.split('-').reverse().join('/') : v;
    const latin = p => `${p.data.surname || ''} ${p.data.given_name || ''}`.trim() || 'Без имени';
    const spiritual = p => S.contacts[p.vaishnava_id]?.spiritual_name || p.data.spiritual_name || '';
    const filesOf = (p, d) => S.files.filter(f => f.doc_type === d.type && (d.common ? !f.person_id : f.person_id === p.id));
    const missing = p => ALL.filter(f => f[3].req && !val(p, f[0]));
    const cyrillic = p => STEPS.flatMap(s => s.fields).filter(f => /[а-яё]/i.test(p.data[f[0]] || ''));
    const noDocs = p => DOCS.filter(d => !d.optional && !filesOf(p, d).length);
    const today = () => DateUtils.toISO(new Date());
    const checkedToday = a => a.last_checked_at && DateUtils.toISO(new Date(a.last_checked_at)) === today();
    const waiting = a => a && (a.status === 'submitted' || a.status === 'action');
    const dt = v => v ? new Date(v).toLocaleDateString('ru-RU') : '—';
    const kb = b => b >= 1000000 ? (b / 1000000).toFixed(1) + ' МБ' : Math.max(1, Math.round(b / 1000)) + ' КБ';

    async function save(table, id, patch) {
        const { data, error } = await Layout.db.from(table).update(patch).eq('id', id).select();
        if (error || !data?.length) { Layout.handleError(error || new Error('Запись не сохранена'), 'Сохранение'); return null; }
        const list = table === 'visa_people' ? S.people : S.apps;
        const i = list.findIndex(x => x.id === id);
        if (i >= 0) list[i] = data[0];
        return data[0];
    }

    // ==================== СПИСОК ====================
    function render() {
        document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('tab-active', b.dataset.tab === S.tab && !S.id));
        const box = $('visaPane');
        if (S.id && person(S.id)) { box.innerHTML = cardHtml(person(S.id)); return; }
        S.id = null;
        box.innerHTML = { list: listHtml, common: commonHtml, import: importHtml, bookmark: bookmarkHtml }[S.tab]();
    }

    function listHtml() {
        const q = S.search.toLowerCase();
        const rows = S.people.filter(p => !q || `${latin(p)} ${spiritual(p)} ${appOf(p.id)?.portal_id || ''}`.toLowerCase().includes(q));
        const due = S.people.map(p => appOf(p.id)).filter(a => waiting(a) && !checkedToday(a));
        const groups = Object.keys(STATUS).map(k => [k, rows.filter(p => (appOf(p.id)?.status || 'none') === k)]).filter(g => g[1].length);
        return `
            ${due.length ? `<div class="alert alert-warning mb-4 text-sm"><span>⚠ Сегодня ещё не проверены на портале: <b>${due.length}</b>. Зайдите, посмотрите статус и нажмите «Проверено».</span></div>` : ''}
            <div class="flex flex-wrap gap-2 mb-4">
                <input type="search" id="visaSearch" class="input input-bordered input-sm w-full max-w-xs" placeholder="Поиск: имя, номер заявки" value="${e(S.search)}">
                <button class="btn btn-primary btn-sm" data-act="new">+ Новый человек</button>
            </div>
            ${groups.map(([k, list]) => `
                <h2 class="font-semibold mt-5 mb-2">${STATUS[k].ru} <span class="opacity-60">${list.length}</span></h2>
                <div class="bg-base-100 rounded-lg divide-y divide-base-200">${list.map(rowHtml).join('')}</div>`).join('')
            || '<div class="bg-base-100 rounded-lg p-6">Пока никого нет. Перенесите ответы из Google-таблицы на вкладке «Импорт» или добавьте человека.</div>'}`;
    }

    function rowHtml(p) {
        const a = appOf(p.id);
        const warn = [];
        if (a && a.status !== 'granted') {
            const m = missing(p).length, d = noDocs(p).length, c = cyrillic(p).length;
            if (m) warn.push(`не заполнено: ${m}`);
            if (d) warn.push(`нет документов: ${d}`);
            if (c) warn.push(`кириллица: ${c}`);
        }
        const checked = waiting(a) ? (checkedToday(a)
            ? '<span class="text-success text-sm">проверено сегодня</span>'
            : `<button class="btn btn-xs btn-outline" data-act="checked" data-app="${a.id}">Проверено</button>`) : '';
        return `<div class="p-3 flex flex-wrap items-center gap-x-4 gap-y-1 hover:bg-base-200 cursor-pointer" data-act="open" data-id="${p.id}">
            <div class="flex-1 min-w-[200px]"><div class="font-medium">${e(latin(p))}</div>
                <div class="text-sm opacity-70">${e(spiritual(p))}</div></div>
            <div class="text-sm min-w-[150px]">${a ? `${e(a.service)}<br><span class="opacity-70">${e(a.portal_id || 'номера заявки нет')}</span>` : ''}</div>
            <div class="text-sm min-w-[150px] opacity-80">${a ? `изменён статус: ${dt(a.status_changed_at)}<br>проверяли: ${dt(a.last_checked_at)}` : ''}</div>
            ${warn.length ? `<div class="text-sm text-error">⚠ ${warn.join(' · ')}</div>` : ''}
            <div class="flex gap-2 items-center">${checked}
                ${p.portal_login ? `<button class="btn btn-xs" data-act="login" data-id="${p.id}">Войти на портал</button>` : ''}</div>
        </div>`;
    }

    // ==================== КАРТОЧКА ====================
    const copyBtn = (k, title) => `<button class="btn btn-ghost btn-xs" data-act="copy" data-key="${k}" title="${title || 'Скопировать'}" aria-label="Скопировать">
        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.7" stroke="currentColor" class="w-4 h-4"><path stroke-linecap="round" stroke-linejoin="round" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"/></svg></button>`;

    function fieldHtml(p, [k, label, hint, o]) {
        const v = p.data[k] || '';
        const def = S.defaults[k] || '';
        const badDate = o.date && v && !/^\d{4}-\d{2}-\d{2}$/.test(v);
        const cls = o.req && !v && !def ? 'input-error' : '';
        const attrs = `data-field="${k}" id="vf_${k}" placeholder="${e(def)}"`;
        const input = o.long
            ? `<textarea ${attrs} rows="2" class="textarea textarea-bordered textarea-sm w-full">${e(v)}</textarea>`
            : `<input ${attrs} type="${o.date && !badDate ? 'date' : 'text'}" value="${e(v)}" class="input input-bordered input-sm w-full ${cls}">`;
        const notes = [hint, !v && def ? 'стандартно' : ''].filter(Boolean).join(' · ');
        return `<div class="${o.long ? 'sm:col-span-2 lg:col-span-3' : ''}">
            <label class="text-sm font-medium" for="vf_${k}">${e(label)}${o.req ? ' <span class="text-error">*</span>' : ''}</label>
            <div class="flex items-center gap-1">${input}${copyBtn(k)}</div>
            <div class="text-xs opacity-70">${e(notes)}${badDate ? ' <span class="text-error">⚠ дата не распознана: ДД.ММ.ГГГГ</span>' : ''}${/[а-яё]/i.test(v) && k !== 'spiritual_name' ? ' <span class="text-error">⚠ кириллица — портал принимает только латиницу</span>' : ''}</div>
        </div>`;
    }

    const stepHtml = (p, s) => {
        const m = s.fields.filter(f => f[3].req && !val(p, f[0])).length;
        return `<details class="bg-base-100 rounded-lg" ${s === EXTRA ? '' : 'open'}>
            <summary class="p-4 cursor-pointer font-semibold">${e(s.title)} <span class="font-normal opacity-70">— ${e(s.ru)}</span>${m ? ` <span class="text-error text-sm font-normal">⚠ не заполнено: ${m}</span>` : ''}</summary>
            <div class="p-4 pt-0 grid sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-3">${s.fields.map(f => fieldHtml(p, f)).join('')}</div>
        </details>`;
    };

    const fileHtml = f => `<div class="flex flex-wrap items-center gap-2 text-sm">
        <button class="link" data-act="file-open" data-file="${f.id}">${e(f.file_name)}</button>
        <span class="${f.size_bytes > LIMIT ? 'text-error' : 'opacity-70'}">${kb(f.size_bytes)}</span>
        <button class="btn btn-ghost btn-xs" data-act="file-save" data-file="${f.id}">Скачать</button>
        <button class="btn btn-ghost btn-xs text-error" data-act="file-del" data-file="${f.id}">Удалить</button></div>`;
    const uploadBtn = d => `<label class="btn btn-xs btn-outline">Загрузить<input type="file" class="hidden" data-upload="${d.type}" data-common="${d.common ? 1 : ''}" ${d.type === 'photo' ? '' : 'multiple'} accept="${d.type === 'photo' ? 'image/*' : 'image/*,application/pdf'}"></label>`;

    function docsHtml(p) {
        return `<details class="bg-base-100 rounded-lg" open>
            <summary class="p-4 cursor-pointer font-semibold">7. Upload Documents <span class="font-normal opacity-70">— документы в порядке портала</span></summary>
            <div class="px-4 pb-4 divide-y divide-base-200">${DOCS.map(d => {
                const list = filesOf(p, d);
                return `<div class="py-2 grid sm:grid-cols-[260px_1fr_auto] gap-2 items-start">
                    <div><div class="font-medium text-sm">${d.n}. ${e(d.name)}</div><div class="text-xs opacity-70">${e(d.ru)}${d.common ? ' · общий для всех' : ''}</div></div>
                    <div>${list.map(fileHtml).join('') || (d.optional ? '' : '<span class="text-sm text-error">⚠ нет файла</span>')}</div>
                    ${d.common ? '<button class="btn btn-xs btn-ghost" data-act="tab" data-to="common">Данные ШРСК</button>' : uploadBtn(d)}</div>`;
            }).join('')}</div></details>`;
    }

    function appHtml(p) {
        const a = appOf(p.id);
        if (!a) return `<div class="bg-base-100 rounded-lg p-4 flex flex-wrap items-center gap-3"><span>Нашей заявки нет — данные хранятся на будущее.</span>
            <button class="btn btn-sm btn-primary" data-act="app-new">Начать регистрацию</button></div>`;
        const opt = (list, cur) => list.map(([v, t]) => `<option value="${e(v)}" ${v === cur ? 'selected' : ''}>${e(t)}</option>`).join('');
        return `<div class="bg-base-100 rounded-lg p-4">
            <div class="flex flex-wrap items-center gap-3 mb-3"><h2 class="font-semibold">Заявка</h2>
                <span class="badge ${STATUS[a.status].cls}">${STATUS[a.status].ru}</span>
                <span class="text-sm opacity-70">статус изменён ${dt(a.status_changed_at)} · портал проверяли ${dt(a.last_checked_at)}</span>
                ${waiting(a) && !checkedToday(a) ? `<button class="btn btn-xs btn-outline" data-act="checked" data-app="${a.id}">Проверено</button>` : ''}</div>
            <div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 text-sm">
                <label>Услуга<select class="select select-bordered select-sm w-full" data-app-field="service">${opt(SERVICES.map(s => [s, s]), a.service)}</select></label>
                <label>Статус<select class="select select-bordered select-sm w-full" data-app-field="status">${opt(Object.entries(STATUS).filter(x => x[0] !== 'none').map(([k, s]) => [k, s.ru]), a.status)}</select></label>
                <label>Номер заявки<input class="input input-bordered input-sm w-full" data-app-field="portal_id" value="${e(a.portal_id)}"></label>
                <label>Подано<input type="date" class="input input-bordered input-sm w-full" data-app-field="submitted_on" value="${e(a.submitted_on)}"></label>
                <label>Выдано, действует до<input type="date" class="input input-bordered input-sm w-full" data-app-field="valid_until" value="${e(a.valid_until)}"></label>
                <label>Что просит портал<input class="input input-bordered input-sm w-full" data-app-field="remarks" value="${e(a.remarks)}"></label>
            </div></div>`;
    }

    // Сверка с Form III: паспорт и виза там уже есть
    function fromForm3(p) {
        const d = S.docs[p.vaishnava_id] || {}, v = S.contacts[p.vaishnava_id];
        if (!v) return {};
        return {
            surname: d.passport_surname, given_name: d.passport_given_name, passport_number: d.passport_number,
            passport_expiry: d.passport_expiry, visa_number: d.visa_number, visa_type: d.portal_visa_type, visa_subtype: d.portal_visa_subtype,
            visa_expiry: v.visa_expiry, birth_date: v.birth_date, email: v.email, in_mobile: v.indian_phone,
            gender: { male: 'Male', female: 'Female' }[v.gender]
        };
    }
    const norm = s => (s || '').toUpperCase().replace(/[\s-]/g, '');

    function contactHtml(p) {
        const v = S.contacts[p.vaishnava_id];
        if (!v) return `<div class="text-sm"><span class="text-error">⚠ Не связан с контактом</span> — паспорт и виза из Form III не подтянутся.
            <div class="flex flex-wrap gap-2 mt-1"><input id="visaContact" class="input input-bordered input-sm" placeholder="Имя контакта"><button class="btn btn-sm" data-act="contact-find">Найти</button></div>
            <div id="visaContactList" class="mt-1 flex flex-wrap gap-1"></div></div>`;
        const f = fromForm3(p);
        const empty = Object.keys(f).filter(k => f[k] && !p.data[k]);
        const diff = Object.keys(f).filter(k => f[k] && p.data[k] && norm(f[k]) !== norm(p.data[k]) && !['email', 'in_mobile'].includes(k));
        return `<div class="text-sm">Контакт: <a class="link" href="../vaishnavas/person.html?id=${v.id}">${e(Layout.getPersonName(v))}</a>
            <button class="btn btn-ghost btn-xs" data-act="contact-off">Отвязать</button>
            ${empty.length ? `<div class="mt-1"><button class="btn btn-xs btn-outline" data-act="form3-take">Дополнить из Form III: ${empty.length}</button></div>` : ''}
            ${diff.map(k => `<div class="text-error mt-1">⚠ ${e(FIELD[k][1])}: здесь ${e(shown(k, p.data[k]))}, в Form III ${e(shown(k, f[k]))}</div>`).join('')}</div>`;
    }

    function cardHtml(p) {
        return `<button class="btn btn-ghost btn-sm mb-2" data-act="back">← К списку</button>
            <div class="bg-base-100 rounded-lg p-4 mb-4 grid md:grid-cols-2 gap-4">
                <div><h2 class="text-xl font-bold">${e(latin(p))}</h2><div class="opacity-70 mb-2">${e(spiritual(p))}</div>${contactHtml(p)}</div>
                <div><div class="font-semibold mb-2">Вход в e-FRRO</div>
                    <div class="grid sm:grid-cols-2 gap-2 text-sm">
                        <label>Логин<span class="flex items-center gap-1"><input class="input input-bordered input-sm w-full" data-person-field="portal_login" value="${e(p.portal_login)}" autocomplete="off">${copyBtn('@login')}</span></label>
                        <label>Пароль<span class="flex items-center gap-1"><input type="password" class="input input-bordered input-sm w-full" id="visaPassword" placeholder="${p.portal_password_id ? 'сохранён' : 'не сохранён'}" autocomplete="new-password">${p.portal_password_id ? copyBtn('@password') : ''}</span></label>
                        <label>Почта для кодов<input class="input input-bordered input-sm w-full" data-person-field="portal_email" value="${e(p.portal_email)}"></label>
                        <label>Телефон для кодов<input class="input input-bordered input-sm w-full" data-person-field="portal_phone" value="${e(p.portal_phone)}"></label>
                    </div>
                    <button class="btn btn-sm btn-primary mt-3" data-act="login" data-id="${p.id}" ${p.portal_login && p.portal_password_id ? '' : 'disabled'}>Войти на портал</button></div>
            </div>
            <div class="space-y-4">${appHtml(p)}${STEPS.map(s => stepHtml(p, s)).join('')}${docsHtml(p)}${stepHtml(p, EXTRA)}
                <div class="bg-base-100 rounded-lg p-4"><label class="font-semibold" for="visaNotes">Заметки</label>
                    <textarea id="visaNotes" class="textarea textarea-bordered w-full mt-1" rows="3" data-person-field="notes">${e(p.notes)}</textarea></div>
                <button class="btn btn-ghost btn-sm text-error" data-act="person-del">Удалить человека из раздела</button></div>`;
    }

    // ==================== ДАННЫЕ ШРСК ====================
    function commonHtml() {
        const keys = ALL.filter(f => f[0] in S.defaults);
        return `<div class="bg-base-100 rounded-lg p-4 mb-4"><h2 class="font-semibold">Общие документы</h2>
                <p class="text-sm opacity-70 mb-2">Загружаются один раз, видны в карточке каждого. Файл больше 1 МБ сожмётся сам.</p>
                <div class="divide-y divide-base-200">${COMMON.map(d => `<div class="py-2 grid sm:grid-cols-[260px_1fr_auto] gap-2">
                    <div class="text-sm"><div class="font-medium">${e(d.ru)}</div><div class="text-xs opacity-70">${DOCS.filter(x => x.type === d.type).map(x => e(x.name)).join(', ')}</div></div>
                    <div>${S.files.filter(f => !f.person_id && f.doc_type === d.type).map(fileHtml).join('') || '<span class="text-sm text-error">⚠ нет файла</span>'}</div>${uploadBtn(d)}</div>`).join('')}</div></div>
            <div class="bg-base-100 rounded-lg p-4"><h2 class="font-semibold">Стандартные ответы</h2>
                <p class="text-sm opacity-70 mb-3">Подставляются всем, у кого поле пустое. Исправление здесь сразу действует для всех.</p>
                <div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-3">${keys.map(([k, label]) => `<div>
                    <label class="text-sm font-medium" for="vd_${k}">${e(label)}</label>
                    <div class="flex items-center gap-1"><input id="vd_${k}" data-default="${k}" class="input input-bordered input-sm w-full" value="${e(S.defaults[k])}">${copyBtn('=' + k)}</div></div>`).join('')}</div></div>`;
    }

    // ==================== ИМПОРТ ИЗ GOOGLE-ТАБЛИЦЫ ====================
    // Человек сам копирует таблицу и вставляет сюда: пароли идут из его браузера сразу в базу.
    const COLS = { 1: 'photo_url', 2: 'spiritual_name', 3: 'surname', 4: 'given_name', 5: 'gender', 10: 'spouse_name', 11: 'birth_date',
        12: 'birth_country', 13: 'birth_place', 14: 'nationality', 15: 'acquired_by', 16: 'dual', 17: 'passport_number', 18: 'passport_country',
        19: 'passport_place', 20: 'passport_issued', 21: 'passport_expiry', 22: 'visa_number', 23: 'visa_country', 24: 'visa_place',
        25: 'visa_issued', 26: 'visa_expiry', 27: 'visa_type', 28: 'visa_subtype', 29: 'board_country', 30: 'board_city', 31: 'arrival_place',
        32: 'arrival_date', 33: 'home_address', 34: 'home_city', 35: 'home_country', 36: 'home_postcode', 37: 'stay_days', 38: 'next_country',
        39: 'next_city', 40: 'home_phone', 41: 'in_mobile', 42: 'email', 43: 'em_name', 44: 'em_relation', 45: 'em_phone', 46: 'em_email',
        47: 'em_address', 48: 'other_address', 49: 'accompanying' };
    const FIRST_FREE = 50;   // дальше — столбцы без вопросов: логины и пароли

    function parseTsv(text) {
        const rows = []; let row = [], cell = '', q = false;
        for (let i = 0; i < text.length; i++) {
            const c = text[i];
            if (q) {
                if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
            } else if (c === '"' && cell === '') q = true;
            else if (c === '\t') { row.push(cell); cell = ''; }
            else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
            else cell += c;
        }
        if (cell || row.length) { row.push(cell); rows.push(row); }
        return rows;
    }

    // ДД.ММ.ГГГГ → ISO; не распознали — оставляем как есть, карточка покажет ⚠
    function isoDate(s) {
        const m = (s || '').trim().match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
        if (!m) return (s || '').trim();
        const iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
        const d = DateUtils.parseDate(iso);
        return d && !isNaN(d) && DateUtils.toISO(d) === iso ? iso : s.trim();
    }

    function rowData(r) {
        const data = {};
        const put = (k, v) => { v = (v || '').replace(/\s+/g, ' ').trim(); if (v) data[k] = v; };
        Object.entries(COLS).forEach(([i, k]) => {
            const raw = (r[i] || '').trim();
            if (FIELD[k][3].date) put(k, isoDate(raw));
            else if (['photo_url', 'spiritual_name'].includes(k)) put(k, raw);
            else if (['email', 'em_email'].includes(k)) put(k, raw.toLowerCase());
            else if (k === 'gender') put(k, /^(ж|f)/i.test(raw) ? 'Female' : /^(м|m)/i.test(raw) ? 'Male' : raw);
            else if (k === 'dual') put(k, /^(нет|no)/i.test(raw) ? 'No' : /^(да|yes)/i.test(raw) ? 'Yes' : raw);
            else if (k === 'acquired_by') put(k, /birth|рожд/i.test(raw) ? 'Birth' : raw);
            else put(k, raw.toUpperCase());
        });
        put('father_name', `${r[6] || ''} ${r[7] || ''}`.replace(/\s+/g, ' ').toUpperCase());
        put('mother_name', `${r[8] || ''} ${r[9] || ''}`.replace(/\s+/g, ' ').toUpperCase());
        return data;
    }

    function importHtml() {
        const imp = S.imp;
        let next = '';
        if (imp) {
            const free = [];
            const width = Math.max(...imp.rows.map(r => r.length));
            for (let i = FIRST_FREE; i < width; i++) {
                const filled = imp.rows.map(r => (r[i] || '').trim()).filter(Boolean);
                if (filled.length) free.push([i, imp.head[i], filled]);
            }
            next = `<div class="mt-4 pt-4 border-t border-base-200">
                <div class="mb-2">Найдено людей: <b>${imp.rows.length}</b>. Укажите, в каком столбце что лежит:</div>
                ${free.map(([i, h, filled]) => `<div class="flex flex-wrap items-center gap-2 mb-2 text-sm">
                    <span class="min-w-[220px]">${e(h || 'Без названия')} · заполнено ${filled.length} · начинается с «${e(filled[0].slice(0, 2))}…»</span>
                    <select class="select select-bordered select-sm" data-imp-col="${i}"><option value="">не переносить</option><option value="login">логин</option><option value="password">пароль</option><option value="phone">телефон для кодов</option><option value="notes">заметка</option></select></div>`).join('')
                || '<div class="text-sm text-error mb-2">⚠ Столбцов с логинами в скопированном нет — выделяйте таблицу целиком.</div>'}
                <button class="btn btn-primary btn-sm" data-act="imp-run">Перенести</button></div>`;
        }
        return `<div class="bg-base-100 rounded-lg p-4 max-w-3xl"><h2 class="font-semibold mb-2">Перенос из Google-таблицы</h2>
            <ol class="list-decimal ml-5 text-sm space-y-1 mb-3"><li>Откройте таблицу «Регистрация команды ШРСК (Ответы)».</li>
                <li>Выделите всё (Cmd+A) и скопируйте (Cmd+C).</li><li>Вставьте сюда (Cmd+V).</li></ol>
            <textarea id="visaPaste" class="textarea textarea-bordered w-full" rows="3" placeholder="Вставьте таблицу сюда" aria-label="Скопированная таблица"></textarea>${next}</div>`;
    }

    function readPaste(text) {
        const rows = parseTsv(text);
        $('visaPaste').value = '';
        if (!/passport number/i.test(rows[0]?.[17] || '')) {
            Layout.showNotification('Не похоже на таблицу регистраций: выделите её целиком, вместе с первой строкой', 'error');
            return;
        }
        S.imp = { head: rows[0], rows: rows.slice(1).filter(r => (r[3] || '').trim()) };
        render();
    }

    async function runImport(btn) {
        const map = {};
        document.querySelectorAll('[data-imp-col]').forEach(s => { if (s.value) map[s.value] = Number(s.dataset.impCol); });
        btn.disabled = true;
        const db = Layout.db;
        const { data: docs, error } = await db.from('vaishnava_documents').select('vaishnava_id, passport_number, passport_surname, passport_given_name');
        if (error) { Layout.handleError(error, 'Импорт'); btn.disabled = false; return; }
        const taken = new Set(S.people.map(p => p.vaishnava_id).filter(Boolean));
        const key = d => norm(d.surname) + '|' + norm(d.given_name);
        const have = new Set(S.people.map(p => key(p.data)));
        let added = 0, linked = 0, failed = 0;
        const skipped = [];
        for (const r of S.imp.rows) {
            const data = rowData(r);
            if (have.has(key(data))) { skipped.push(`${data.surname} ${data.given_name}`); continue; }
            const byPass = docs.filter(d => d.passport_number && norm(d.passport_number) === norm(data.passport_number));
            const byName = docs.filter(d => norm(d.passport_surname) === norm(data.surname) && norm(d.passport_given_name) === norm(data.given_name));
            const hit = byPass.length === 1 ? byPass[0] : byName.length === 1 ? byName[0] : null;
            const vid = hit && !taken.has(hit.vaishnava_id) ? hit.vaishnava_id : null;
            const cell = k => k in map ? (r[map[k]] || '').trim() || null : null;
            const ins = await db.from('visa_people').insert({ data, vaishnava_id: vid, portal_login: cell('login'),
                portal_phone: cell('phone'), portal_email: data.email || null, notes: cell('notes') }).select('id').single();
            if (ins.error) { failed++; console.error('Импорт визы:', ins.error.message); continue; }
            have.add(key(data)); added++;
            if (vid) { taken.add(vid); linked++; }
            if (cell('password')) {
                const pw = await db.rpc('visa_set_password', { p_person: ins.data.id, p_password: cell('password') });
                if (pw.error) { failed++; console.error('Импорт визы, пароль:', pw.error.message); }
            }
        }
        S.imp = null; S.tab = 'list';
        await load(); render();
        Layout.showNotification(`Перенесено: ${added}, связано с контактами: ${linked}` + (skipped.length ? `, уже были: ${skipped.join(', ')}` : '') + (failed ? `, ошибок: ${failed}` : ''), failed ? 'error' : 'success');
    }

    // ==================== ВХОД НА ПОРТАЛ ====================
    // Кнопка кладёт логин и пароль в буфер, закладка на портале их вписывает и буфер очищает.
    // Коды и капчу вводит человек, «Login» нажимает он же.
    function bmLogin() {
        (async () => {
            if (location.hostname !== 'indianfrro.gov.in') { alert('Эта закладка работает только на портале e-FRRO.'); return; }
            const sleep = ms => new Promise(r => setTimeout(r, ms));
            const see = sel => [...document.querySelectorAll(sel)].find(x => x.offsetParent && !x.disabled);
            const put = (el, v) => {
                el.focus();
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
                ['input', 'change', 'blur'].forEach(n => el.dispatchEvent(new Event(n, { bubbles: true })));
            };
            let d = window.__srskEfrro;
            if (!d) {
                try { d = JSON.parse(await navigator.clipboard.readText()); } catch (err) { d = null; }
                if (!d || !d.srsk_efrro) { alert('Сначала нажмите «Войти на портал» у человека в ШРСК.'); return; }
                window.__srskEfrro = d;
            }
            if (!see('input[type=password]')) {
                const u = see('input[placeholder="username" i]') || see('input[type=text]');
                if (!u) { alert('Не вижу поля логина. Откройте страницу входа.'); return; }
                put(u, d.login);
                await sleep(400);
                const next = [...document.querySelectorAll('button')].find(b => b.offsetParent && /^\s*next\s*$/i.test(b.innerText));
                if (next && !next.disabled) next.click();
                for (let i = 0; i < 40 && !see('input[type=password]'); i++) await sleep(300);
            }
            const p = see('input[type=password]');
            if (!p) { alert('Логин вписан. Когда появится поле пароля, нажмите закладку ещё раз.'); return; }
            put(p, d.password);
            delete window.__srskEfrro;
            try { await navigator.clipboard.writeText(''); } catch (err) { /* буфер не очистился */ }
        })();
    }

    function bookmarkHtml() {
        const href = 'javascript:' + encodeURIComponent('(' + bmLogin.toString() + ')()');
        return `<div class="bg-base-100 rounded-lg p-4 max-w-3xl space-y-3"><h2 class="font-semibold">Закладка для входа</h2>
            <a class="btn btn-primary" href="${e(href)}" title="Перетащите на панель закладок">ШРСК → вход e-FRRO</a>
            <ol class="list-decimal ml-5 text-sm space-y-1"><li>Один раз перетащите эту кнопку на панель закладок.</li>
                <li>У человека нажмите «Войти на портал» — откроется портал.</li>
                <li>На портале нажмите закладку. Если браузер спросит про вставку, разрешите.</li>
                <li>Логин и пароль впишутся сами. Капчу или код введите и войдите.</li>
                <li>Посмотрели статус — в ШРСК нажмите «Проверено» или смените статус.</li></ol>
            <p class="text-sm opacity-70">Под другим человеком входите после выхода из предыдущего кабинета.</p></div>`;
    }

    async function getPassword(p) {
        const { data, error } = await Layout.db.rpc('visa_get_password', { p_person: p.id });
        if (error) { Layout.handleError(error, 'Пароль'); return null; }
        return data;
    }

    async function copy(text, note) {
        try { await navigator.clipboard.writeText(text); Layout.showNotification(note || 'Скопировано', 'success'); return true; }
        catch (err) { Layout.showNotification('Браузер не дал скопировать', 'error'); return false; }
    }

    async function login(p) {
        const w = window.open('', '_blank');   // сразу, пока браузер помнит нажатие
        const pw = await getPassword(p);
        if (!pw) { w?.close(); Layout.showNotification('Пароль не сохранён', 'error'); return; }
        const ok = await copy(JSON.stringify({ srsk_efrro: 1, login: p.portal_login, password: pw }), 'На портале нажмите закладку «ШРСК → вход e-FRRO»');
        if (!ok) { w?.close(); return; }
        if (w) { w.opener = null; w.location.href = PORTAL; } else Layout.showNotification('Разрешите всплывающие окна', 'error');
    }

    // ==================== ФАЙЛЫ ====================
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

    async function upload(input, id) {
        const files = [...input.files], type = input.dataset.upload;
        const p = input.dataset.common ? null : person(id);
        if (!files.length) return;
        Layout.showNotification('Готовлю файл…', 'info');
        try {
            const out = [];
            if (type === 'photo') out.push(await photoFile(files[0]));
            else {
                // Фотографии страниц складываем в один PDF; готовые PDF — каждый отдельно
                const pics = files.filter(f => f.type !== 'application/pdf');
                if (pics.length) out.push(await toPdf(await Promise.all(pics.map(imageCanvas))));
                for (const f of files.filter(x => x.type === 'application/pdf')) out.push(f.size <= LIMIT ? f : await toPdf(await pdfPages(f)));
            }
            for (const [i, blob] of out.entries()) {
                const ext = type === 'photo' ? 'jpg' : 'pdf';
                const n = S.files.filter(f => f.doc_type === type && f.person_id === (p?.id || null)).length + i + 1;
                const who = p ? norm(p.data.surname).replace(/[^A-Z]/g, '') || 'PERSON' : 'SRSK';
                const path = `${p?.id || 'common'}/${crypto.randomUUID()}.${ext}`;
                const up = await Layout.db.storage.from('visa-files').upload(path, blob, { contentType: ext === 'jpg' ? 'image/jpeg' : 'application/pdf' });
                if (up.error) throw up.error;
                const ins = await Layout.db.from('visa_files').insert({ person_id: p?.id || null, doc_type: type,
                    file_name: `${who}_${type}${n > 1 ? '_' + n : ''}.${ext}`, storage_path: path, size_bytes: blob.size });
                if (ins.error) { await Layout.db.storage.from('visa-files').remove([path]); throw ins.error; }
            }
            Layout.showNotification(`Загружено: ${out.map(b => kb(b.size)).join(', ')}`, 'success');
        } catch (err) { Layout.showNotification(err.message || 'Файл не загрузился', 'error'); }
        await load(); render();
    }

    async function openFile(f, download) {
        const w = download ? null : window.open('', '_blank');
        const { data, error } = await Layout.db.storage.from('visa-files').createSignedUrl(f.storage_path, 120, download ? { download: f.file_name } : undefined);
        if (error) { w?.close(); Layout.handleError(error, 'Файл'); return; }
        if (w) w.location.href = data.signedUrl;
        else { const a = document.createElement('a'); a.href = data.signedUrl; a.click(); }
    }

    async function removeFiles(list) {
        if (!list.length) return true;
        const { error } = await Layout.db.storage.from('visa-files').remove(list.map(f => f.storage_path));
        if (error) { Layout.handleError(error, 'Удаление файла'); return false; }
        const del = await Layout.db.from('visa_files').delete().in('id', list.map(f => f.id));
        if (del.error) { Layout.handleError(del.error, 'Удаление файла'); return false; }
        return true;
    }

    // Окно подтверждения из layout.js (системный confirm во встроенных браузерах не виден)
    function ask(title, text, yes) {
        const d = $('подтверждение');
        $('пдЗаголовок').textContent = title; $('пдТекст').textContent = text;
        $('пдДа').onclick = () => { d.close(); yes(); };
        d.showModal();
    }

    // ==================== СОБЫТИЯ ====================
    const open = id => { S.id = id; history.replaceState(null, '', id ? '?id=' + id : location.pathname); render(); scrollTo(0, 0); };

    async function onClick(ev) {
        const tab = ev.target.closest('[data-tab]');
        if (tab) { S.tab = tab.dataset.tab; open(null); return; }
        const b = ev.target.closest('[data-act]');
        if (!b) return;
        const p = person(b.dataset.id || S.id);
        const f = S.files.find(x => x.id === b.dataset.file);
        switch (b.dataset.act) {
            case 'open': open(b.dataset.id); break;
            case 'back': open(null); break;
            case 'tab': S.tab = b.dataset.to; open(null); break;
            case 'new': {
                const { data, error } = await Layout.db.from('visa_people').insert({}).select().single();
                if (error) { Layout.handleError(error, 'Новый человек'); return; }
                S.people.push(data); open(data.id); break;
            }
            case 'app-new': {
                const { data, error } = await Layout.db.from('visa_applications').insert({ person_id: p.id }).select().single();
                if (error) { Layout.handleError(error, 'Заявка'); return; }
                S.apps.unshift(data); render(); break;
            }
            case 'checked': if (await save('visa_applications', b.dataset.app, { last_checked_at: new Date().toISOString() })) render(); break;
            case 'login': login(p); break;
            case 'copy': {
                const k = b.dataset.key;
                const text = k === '@login' ? p.portal_login : k === '@password' ? await getPassword(p)
                    : k[0] === '=' ? S.defaults[k.slice(1)] : shown(k, val(p, k));
                if (text) copy(text); else Layout.showNotification('Поле пустое', 'error');
                break;
            }
            case 'contact-find': {
                const q = $('visaContact').value.trim().replace(/[,()%]/g, '');
                if (q.length < 2) return;
                const { data, error } = await Layout.db.from('vaishnavas').select('id, spiritual_name, first_name, last_name').eq('is_deleted', false)
                    .or(`spiritual_name.ilike.%${q}%,first_name.ilike.%${q}%,last_name.ilike.%${q}%`).limit(12);
                if (error) { Layout.handleError(error, 'Поиск'); return; }
                $('visaContactList').innerHTML = data.map(v => `<button class="btn btn-xs" data-act="contact-set" data-vid="${v.id}">${e([v.spiritual_name, v.first_name, v.last_name].filter(Boolean).join(' '))}</button>`).join('') || 'Никого не нашли';
                break;
            }
            case 'contact-set': if (await save('visa_people', p.id, { vaishnava_id: b.dataset.vid })) { await load(); render(); } break;
            case 'contact-off': if (await save('visa_people', p.id, { vaishnava_id: null })) render(); break;
            case 'form3-take': {
                const src = fromForm3(p), data = { ...p.data };
                Object.keys(src).forEach(k => { if (src[k] && !data[k]) data[k] = src[k]; });
                if (await save('visa_people', p.id, { data })) render();
                break;
            }
            case 'file-open': openFile(f); break;
            case 'file-save': openFile(f, true); break;
            case 'file-del': ask('Удалить файл?', `${f.file_name}\nВосстановить его будет нельзя.`, async () => { if (await removeFiles([f])) { await load(); render(); } }); break;
            case 'person-del': ask('Удалить человека?', `${latin(p)}: анкета, логин, пароль, заявка и файлы удалятся без восстановления. Контакт в ШРСК останется.`, async () => {
                if (!await removeFiles(S.files.filter(x => x.person_id === p.id))) return;
                const { error } = await Layout.db.from('visa_people').delete().eq('id', p.id);
                if (error) { Layout.handleError(error, 'Удаление'); return; }
                await load(); open(null);
            }); break;
            case 'imp-run': runImport(b); break;
        }
    }

    // Сохраняем строго по очереди: анкета лежит одним полем, параллельные записи затирали бы друг друга
    let queue = Promise.resolve();
    const onChange = ev => { const t = ev.target, id = S.id; queue = queue.then(() => saveInput(t, id)).catch(err => Layout.handleError(err, 'Сохранение')); };

    async function saveInput(t, id) {
        const p = person(id), v = (t.value || '').trim();
        if (t.dataset.upload) { await upload(t, id); return; }
        if (t.dataset.default) {
            const { error } = await Layout.db.from('visa_defaults').update({ value: v }).eq('key', t.dataset.default);
            if (error) { Layout.handleError(error, 'Стандартные ответы'); return; }
            S.defaults[t.dataset.default] = v; Layout.showNotification('Сохранено', 'success'); return;
        }
        if (!p) return;
        let ok = null;
        if (t.dataset.field) {
            const k = t.dataset.field, data = { ...p.data };
            const value = FIELD[k][3].date ? isoDate(v) : v;
            if (value) data[k] = value; else delete data[k];
            ok = await save('visa_people', p.id, { data });
        } else if (t.dataset.personField) ok = await save('visa_people', p.id, { [t.dataset.personField]: v || null });
        else if (t.dataset.appField) {
            const patch = { [t.dataset.appField]: v || null };
            if (t.dataset.appField === 'status') patch.last_checked_at = new Date().toISOString();
            ok = await save('visa_applications', appOf(p.id).id, patch);
            if (ok && t.dataset.appField === 'status') render();
        } else if (t.id === 'visaPassword' && v) {
            const { error } = await Layout.db.rpc('visa_set_password', { p_person: p.id, p_password: t.value });
            if (error) { Layout.handleError(error, 'Пароль'); return; }
            ok = true; await load(); render();
        }
        if (ok) Layout.showNotification('Сохранено', 'success');
    }

    async function init() {
        const main = document.querySelector('main');
        main.addEventListener('click', onClick);
        main.addEventListener('change', onChange);
        main.addEventListener('input', ev => {
            if (ev.target.id === 'visaPaste') { if (ev.target.value) readPaste(ev.target.value); }
            if (ev.target.id === 'visaSearch') {
                S.search = ev.target.value; render();
                const s = $('visaSearch'); s.focus(); s.setSelectionRange(s.value.length, s.value.length);
            }
        });
        if (!await load()) return;
        S.id = new URLSearchParams(location.search).get('id');
        render();
    }

    return { init };
})();
