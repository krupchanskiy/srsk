// ==================== ВИЗЫ: РЕГИСТРАЦИЯ В e-FRRO (миграция 950) ====================
// Одна карточка на человека; порядок шагов и полей — ровно как на портале indianfrro.gov.in/efrro
// (требование ВГ 22.12: шаг за шагом переносить анкету на портал). Видят только суперпользователи.
// Стандартные ответы ШРСК лежат в базе (visa_defaults): поле пустое → берётся стандартное.
const Visas = (() => {
    const { REGISTER, STEPS, EXTRA, FORMS, ISSUES, LIMIT, prepare, fileName, kb } = VisaCommon;
    const e = s => Layout.escapeHtml(s == null ? '' : String(s));
    const $ = id => document.getElementById(id);
    const PORTAL = 'https://indianfrro.gov.in/efrro/sessions/user-login';

    // Вопросы анкеты на визу, которых нет среди полей FRRO: показываем отдельным блоком карточки
    const known = new Set([...STEPS, EXTRA].flatMap(s => s.fields).map(f => f[0]));
    const VISA = { title: 'Подача на визу', ru: 'ответы анкеты для консульства', fields: FORMS.visa.sections.flatMap(([, list]) => list)
        .filter(([k, , , o]) => k[0] !== '_' && o.t !== 'file' && !known.has(k))
        .map(([k, ru, en, o]) => [k, en || ru, en ? ru : '', { date: o.t === 'date', long: o.t === 'rows' }]) };
    // Файлы, которые приходят с анкетой на визу и порталу FRRO не нужны
    const VISA_DOCS = [{ type: 'invitation', ru: 'Приглашение', own: 1 }, { type: 'contract', ru: 'Контракт', own: 1 }, { type: 'education', ru: 'Диплом' }];
    // Чего не хватает для подачи: по обязательным вопросам, развилки не считаем
    const FRRO_NEED = STEPS.flatMap(s => s.fields).filter(f => f[3].req).map(f => f[0]);
    const VISA_NEED = FORMS.visa.sections.flatMap(([, list]) => list).filter(([k, , , o]) => k[0] !== '_' && o.req && !o.show && o.t !== 'file').map(f => f[0]);
    const ALL = [...STEPS, EXTRA, VISA].flatMap(s => s.fields);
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
        submitted: { ru: 'Ждём ответа', cls: 'badge-info' },
        draft: { ru: 'Ещё не подано', cls: 'badge-warning' },
        granted: { ru: 'Выдано', cls: 'badge-success' },
        rejected: { ru: 'Отказано', cls: 'badge-neutral' },
        closed: { ru: 'Не оформлена', cls: 'badge-ghost' }   // подавали, но не сделали (957)
    };
    const SERVICES = ['Registration', 'Visa Extension', 'Stay Visa Extension', 'Exit Permit'];

    const S = { people: [], apps: [], files: [], defaults: {}, docs: {}, contacts: {}, dates: [], checks: [], exts: {}, plans: {}, fold: { team: true, internal: true, ...JSON.parse(localStorage.getItem('visaFold') || '{}') }, f3: {}, entries: [], app: null, secs: {}, all: new Set(), tab: 'list', id: null, search: '', filter: '', sort: 'stage', kind: ['registration', 'tour'].includes(localStorage.getItem('visaKind')) ? localStorage.getItem('visaKind') : 'visa', open: new Set(), imp: null };

    // ==================== ДАННЫЕ ====================
    async function load() {
        const db = Layout.db;
        const [p, a, f, d, dl, ch, ex, pl] = await Promise.all([
            db.from('visa_people').select('*').order('created_at'),
            db.from('visa_applications').select('*').order('created_at', { ascending: false }),
            db.from('visa_files').select('*').order('created_at'),
            db.from('visa_defaults').select('key, value'),
            db.rpc('visa_deadlines'),
            db.from('visa_checks').select('*').order('created_at', { ascending: false }),
            db.rpc('visa_extensions'),
            db.from('visa_plans').select('vaishnava_id, kind, limit_on').order('created_at')
        ]);
        const err = p.error || a.error || f.error || d.error || dl.error || ch.error || ex.error || pl.error;
        if (err) { Layout.handleError(err, 'Визы'); return false; }
        S.people = p.data; S.apps = a.data; S.files = f.data; S.dates = dl.data; S.checks = ch.data;
        S.plans = Object.fromEntries(pl.data.map(x => [x.vaishnava_id, x]));
        S.exts = Object.fromEntries(ex.data.map(x => [x.person_id, x]));
        S.defaults = Object.fromEntries(d.data.map(x => [x.key, x.value]));
        const ids = [...new Set([...S.people, ...S.dates].map(x => x.vaishnava_id).filter(Boolean))];
        S.docs = {}; S.contacts = {}; S.f3 = {};
        if (ids.length) {
            const [vd, v, fe] = await Promise.all([
                db.from('vaishnava_documents').select('*').in('vaishnava_id', ids),
                db.from('vaishnavas').select('id, spiritual_name, first_name, last_name, gender, birth_date, email, indian_phone, visa_expiry').in('id', ids),
                db.from('form3_entries').select('vaishnava_id, arrival_date, arrived_from, submitted_at, form3_id').in('vaishnava_id', ids).order('arrival_date', { ascending: false })
            ]);
            if (vd.error || v.error || fe.error) { Layout.handleError(vd.error || v.error || fe.error, 'Визы: контакты'); return false; }
            vd.data.forEach(x => { S.docs[x.vaishnava_id] = x; });
            S.entries = fe.data;
            v.data.forEach(x => { S.contacts[x.id] = x; S.f3[x.id] = fromForm3(x.id); });
        }
        return true;
    }

    const person = id => S.people.find(p => p.id === id);
    const appOf = id => stepsOf(id)[0];
    // Прежние отказы по этой же заявке: после отказа рядом заводится новая (958)
    const refusals = a => a ? S.apps.filter(x => x.person_id === a.person_id && x.kind === a.kind && x.ext_no === a.ext_no && x.status === 'rejected' && x.id !== a.id) : [];
    // Регистрация и продления визы (959): одна карточка, текущее первым, прошедшее правее (ВГ 23.12)
    const appName = a => a.ext_no ? `Продление ${a.ext_no}` : 'Регистрация';
    const stepsOf = id => S.apps.filter(a => a.person_id === id && a.kind === 'registration').filter((a, i, l) => l.findIndex(x => x.ext_no === a.ext_no) === i).sort((a, b) => (b.ext_no || 0) - (a.ext_no || 0));
    // Пора продлевать: за 3 месяца готовимся, за 2 подаём, за месяц — крайний день
    const DUE = ['plan', 'soon', 'late'];
    const extOf = p => { const x = p && !p.archived_at && S.exts[p.id]; return x && !waiting(appOf(p.id)) ? x : null; };
    // Уезжает раньше, чем подавать на продление (смотрим поездки за месяц и продление в ближайшие 4 месяца после них)
    const awayAt = (r, x) => { const go = r && x && [...DUE, 'later'].includes(x.state) && (r.flight_on || r.check_out); return go && go < x.apply_by ? go : null; };
    const awaySoon = (r, x) => { const go = awayAt(r, x); return go && left(go) <= 30 && left(x.apply_by) - left(go) <= 120 ? go : null; };
    const visaOf = id => S.apps.find(a => a.person_id === id && a.kind === 'visa');
    // Тот же человек уже есть: по номеру паспорта или по имени с датой рождения
    const twin = p => S.people.find(x => x.id !== p.id && x.created_at <= p.created_at && (
        (norm(p.data.passport_number) && norm(x.data.passport_number) === norm(p.data.passport_number)) ||
        (p.data.birth_date && x.data.birth_date === p.data.birth_date && norm(x.data.surname) === norm(p.data.surname) && norm(x.data.given_name) === norm(p.data.given_name))));
    // Пустое поле анкеты → Form III → стандартный ответ ШРСК (ВГ 23.12)
    const val = (p, k) => (p.data[k] || '').trim() || S.f3[p.vaishnava_id]?.[k] || S.defaults[k] || '';
    const shown = (k, v) => FIELD[k]?.[3].date && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v.split('-').reverse().join('/') : v;
    // Имя как в паспорте: из анкеты, иначе из Form III — и тем, у кого карточки в «Визах» ещё нет (ВГ 26.12)
    const passName = (vid, p) => ['surname', 'given_name'].map(k => p?.data[k] || S.f3[vid]?.[k] || '').join(' ').trim();
    const latin = p => passName(p.vaishnava_id, p) || 'Без имени';
    // Паспорта нет — обычные имя и фамилия из контакта, если они не те же, что сверху
    const underName = (vid, p, name) => {
        const c = S.contacts[vid], civil = [c?.first_name, c?.last_name].map(x => (x || '').trim()).filter(Boolean).join(' '), pass = passName(vid, p);
        return pass ? (pass === name ? '' : pass) : [civil && norm(civil) !== norm(name) ? civil : '', '⚠ имя по паспорту не внесено'].filter(Boolean).join(' · ');
    };
    const whoFull = (vid, name) => { const l = passName(vid, S.people.find(x => x.vaishnava_id === vid)); return l && l !== name ? `${name} (${l})` : name; };
    const filesOf = (p, d) => S.files.filter(f => f.doc_type === d.type && (d.common ? !f.person_id : f.person_id === p.id));
    const missing = p => ALL.filter(f => f[3].req && !val(p, f[0]));
    const cyrillic = p => STEPS.flatMap(s => s.fields).filter(f => /[а-яё]/i.test(p.data[f[0]] || ''));
    const noDocs = p => DOCS.filter(d => !d.optional && !filesOf(p, d).length);
    // По E2 (раньше E3) у каждого свои приглашение и контракт, храним оба (ВГ 23.12)
    const isWork = p => /EMPLOY/i.test(S.f3[p.vaishnava_id]?.visa_type || p.data.visa_type || '');
    const noOwn = p => isWork(p) ? VISA_DOCS.filter(d => d.own && !filesOf(p, d).length) : [];
    // Обязательные файлы, которые человек обещал дослать и ещё не прислал (ВГ 23.12)
    const owedFiles = p => (p.data.files_later || '').split(',').filter(k => k && !S.files.some(f => f.person_id === p.id && f.doc_type === k));
    // Анкету FRRO прислал, а на e-FRRO не зарегистрировался: без его логина не подать (ВГ 24.12)
    const noLogin = p => p.form_kind === 'registration' && !p.portal_login && appOf(p.id)?.status === 'draft';
    const owed = p => [...owedFiles(p), ...(noLogin(p) ? ['login'] : [])];
    const OWED = { photo: 'фото', passport_visa: 'паспорта и визы', login: 'логина e-FRRO' };
    const owedText = p => `Нет ${owed(p).map(k => OWED[k] || k).join(', ')}`;
    const filesMessage = p => ['Харе Кришна! Примите, пожалуйста, мои поклоны.',
        noLogin(p) && `🔑 Нужна ваша регистрация на сайте e-FRRO\n${REGISTER}\nВпишите свою почту, введите код с сайта и придумайте пароль. Логин — это ваша почта. Потом пришлите почту и пароль, пожалуйста, мне лично. Без них мы не сможем подать заявку.`,
        owedFiles(p).length && `📎 К вашей анкете не хватает файлов\n${owedFiles(p).map(k => [p.form_kind || 'registration', 'visa'].flatMap(x => FORMS[x].sections.flatMap(s => s[1])).find(f => f[0] === k)).filter(Boolean).map(f => `• ${f[1].toLowerCase()}${f[3].hint ? `: ${f[3].hint}` : ''}`).join('\n')}\n\nПришлите, пожалуйста, сюда как файл, а не как фото: так не портится качество.`].filter(Boolean).join('\n\n');
    const today = () => DateUtils.toISO(new Date());
    const waiting = a => a && (a.status === 'submitted' || a.status === 'action');
    const CHECK_DAYS = 3;   // раз в 3 дня пора смотреть портал (ВГ 23.12); так же в плашке layout.js
    const dueCheck = a => !!waiting(a) && (!a.last_checked_at || (DateUtils.parseDate(today()) - DateUtils.parseDate(DateUtils.toISO(new Date(a.last_checked_at)))) / 86400000 >= CHECK_DAYS);
    const checksOf = a => S.checks.filter(c => c.application_id === a.id);
    // Зашли на портал, а результат ещё не отметили
    const pendingVisit = a => waiting(a) && checksOf(a)[0]?.kind === 'visit';
    const dt = v => v ? new Date(v).toLocaleDateString('ru-RU') : '—';

    async function save(table, id, patch) {
        const { data, error } = await Layout.db.from(table).update(patch).eq('id', id).select();
        if (error || !data?.length) { Layout.handleError(error || new Error('Запись не сохранена'), 'Сохранение'); return null; }
        const list = table === 'visa_people' ? S.people : S.apps;
        const i = list.findIndex(x => x.id === id);
        if (i >= 0) list[i] = data[0];
        return data[0];
    }

    function render() {
        // Вход на портал и Импорт — внутри «Данных ШРСК»: нужны редко (ВГ 23.12)
        const at = S.id ? '' : ['bookmark', 'import'].includes(S.tab) ? 'common' : S.tab;
        document.querySelectorAll('nav [data-tab]').forEach(b => { b.classList.toggle('btn-active', b.dataset.tab === at); if (b.dataset.tab === 'list') b.hidden = !at || at === 'list'; });
        const box = $('visaPane');
        if (S.id && person(S.id)) { box.innerHTML = cardHtml(person(S.id)); return; }
        S.id = null;
        box.innerHTML = { list: listHtml, common: commonHtml, import: importHtml, forms: formsHtml, bookmark: bookmarkHtml }[S.tab]();
    }

    // ==================== СПИСОК: ЛЮДИ, ЗАЯВКИ И СРОКИ ВМЕСТЕ (ВГ 23.12) ====================
    // Строка — человек. Раскрыли — три ветки: регистрация FRRO, виза, пребывание в Индии.
    // Статус вкладки: у «Подачи на визу» и «Регистрации FRRO» он свой, люди и данные общие. Порядок = порядок строк
    const STAGES = {
        urgent: ['Срочно', 'red'],
        soon: ['Скоро срок', 'amber'],   // 31–60 дней и те, кто уже обещал визаран или продление; свёрнуто
        draft: ['Ещё не подано', 'blue'],
        submitted: ['Ждём ответа', 'amber'],
        coming: ['Ожидаем приезда', 'gray'],   // ещё не приехали, по какой визе — неизвестно (ВГ 23.12)
        nostamp: ['Нет штампа, срок неизвестен', 'amber'],   // считаем только по штампу в паспорте (968)
        tour: ['Туристическая виза', 'violet'],   // в FRRO не подаём, следим за 90 и 180 днями
        granted: ['Выдано', 'green'],
        has: ['Виза есть, заявки здесь нет', 'green'],   // виза действует, но заявку вели не в этом разделе (969)
        self: ['Не через нас', 'gray'],   // оформляет сам: за сроками следим, подавать не зовём (961)
        none: ['Без заявок', 'gray']
    };
    const stageName = k => k === 'none' && S.kind !== 'visa' ? (S.kind === 'tour' ? 'Не по туристической визе' : 'Уточнить') : STAGES[k][0];
    const HANDLED = { '': 'уточнить', us: 'через нас', self: 'сам, не через нас', tourist: 'туристическая виза', none: 'не нужно (вид на жительство)' };
    const handledSelect = (p, vid) => `<select class="select select-bordered select-xs" data-act="pick" data-handled="${p?.id || ''}" data-vid="${vid || ''}" aria-label="Кто оформляет">${Object.entries(HANDLED).map(([k, t]) => `<option value="${k}" ${k === (p?.handled_by || '') ? 'selected' : ''}>${t}</option>`).join('')}</select>`;
    const hasScan = p => S.files.some(f => f.person_id === p.id && f.doc_type === 'passport_visa');
    const KINDS = { visa: 'Подача на визу', registration: 'Регистрация FRRO', tour: 'Туристические' };
    // Туристы — своей вкладкой, чтобы не прокручивать их в заявках; срочные видны в каждой (ВГ 23.12)
    const TOUR_TILES = { urgent: ['Срочно', 'red'], nostamp: ['Нет штампа', 'amber'], ticket: ['Нет обратного билета', 'violet'] };
    const GROUPS = { team: 'Команда и волонтёры', internal: 'Внутренний ретрит' };
    const COLOR = { action: 'red', rejected: 'red', draft: 'blue', submitted: 'amber', granted: 'green', closed: 'gray' };
    const SORTS = { stage: 'по статусу', limit: 'по крайнему дню', check: 'по дате проверки', name: 'по имени' };
    const plural = (n, a, b, c) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? b : c}`;
    const days = n => plural(n, 'день', 'дня', 'дней');
    const time = v => `${dt(v)}, ${new Date(v).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`;
    const ico = (d, cls = 'w-4 h-4') => `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.8" stroke="currentColor" class="${cls}" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="${d}"/></svg>`;
    const CHEVRON = 'M9 5l7 7-7 7';

    // Человек из раздела и/или из сроков команды и волонтёров — одна строка
    function items() {
        const byVid = new Map(S.dates.map(r => [r.vaishnava_id, r])), out = [];
        for (const p of S.people) { out.push(item(p, byVid.get(p.vaishnava_id))); byVid.delete(p.vaishnava_id); }
        for (const r of byVid.values()) out.push(item(null, r));
        return out;
    }
    // Сначала имя, под которым человека знаем (ВГ 23.12), латиница из паспорта — ниже
    const nameOf = p => (S.contacts[p.vaishnava_id] && Layout.getPersonName(S.contacts[p.vaishnava_id])) || p.data.spiritual_name || latin(p);
    // Тип визы коротко: E-2, X-2, F. Главное — Form III, нет там — анкета; у туристов тип и так в статусе (ВГ 23.12)
    function visaType(p, vid) {
        const f = S.f3[vid] || {}, src = f.visa_type || f.visa_subtype ? f : p?.data || {};
        const t = (src.visa_subtype || src.visa_type || '').trim().toUpperCase().replace(/Х/g, 'X').replace(/Е/g, 'E').replace(/^F$|^FAMILY.*/, 'F');
        return t.replace(/^([A-Z])[\s-]*(\d)$/, '$1-$2');
    }
    function item(p, r) {
        const reg = p && appOf(p.id), vis = p && visaOf(p.id), vid = p?.vaishnava_id || r?.vaishnava_id;
        const app = S.kind === 'registration' ? reg : vis, st = app?.status, f = S.f3[vid] || {};
        const late = !!r && r.issues.some(i => ISSUES[i][1]);
        const own = ['self', 'none'].includes(p?.handled_by), tour = p?.handled_by === 'tourist' || (r ? r.tourist : /tourist|e-?tv/i.test(`${f.visa_type || p?.data.visa_type || ''} ${f.visa_subtype || ''}`));
        const fresh = p && !p.form_seen && p.form_kind === S.kind;
        const ext = extOf(p), renew = S.kind === 'registration' && ext;
        const has = i => !!r && r.issues.includes(i), noStamp = tour && (has('no_entry') || (has('away') && !r.return_on));
        const soon = !late && r?.limit_on && left(r.limit_on) <= 60 && !noStamp && !(r.has_ticket && !has('flight_over')) && !['plan', 'soon', 'late', 'wait'].includes(ext?.state);
        const visaTo = p && (S.exts[p.id]?.visa_end || val(p, 'visa_expiry')), raw = visaType(p, vid), type = !tour ? raw : vis?.status === 'granted' && !/TV|TOUR/.test(raw) ? raw : '',
            here = !!r && r.entry_on <= today(), dates = [r?.visa_expiry, visaTo].filter(v => /^\d{4}-/.test(v || '')),
            // живёт у нас и тип известен — виза есть, даже если срок ещё не внесли (Ямуна-раса, ВГ 23.12)
            hasVisa = dates.length ? dates.some(v => v >= today()) : !tour && here && !!type;
        const stage = late || (p && twin(p)) ? 'urgent' : S.kind === 'tour' ? (soon ? 'soon' : noStamp ? 'nostamp' : tour ? 'tour' : 'none')
            : renew?.state === 'late' || st === 'action' || st === 'rejected' ? 'urgent' : st === 'draft' || fresh || renew?.state === 'soon' ? 'draft' : soon ? 'soon' : st && st !== 'closed' ? st : tour ? 'tour' : own ? 'self' : S.kind === 'visa' && hasVisa ? 'has' : r && !here ? 'coming' : 'none';
        const name = p ? nameOf(p) : r.who;
        // В архиве, пока человек не у нас; заселили снова — сам возвращается в список (ВГ 23.12)
        const archived = !!p?.archived_at && !r && p.form_seen;
        return { p, r, reg, vis, app, vid, archived, stage, late, hasVisa, noVisa: has('no_visa') && (tour || r.entry_on <= today()), tour, noStamp, own, name, ext, type, alarm: alarmOf(p, r), key: p ? p.id : 'v' + r.vaishnava_id,
            limit: r ? r.limit_on : /^\d{4}-/.test(visaTo || '') ? visaTo : null };
    }

    // Регистрация FRRO: 14 дней, день въезда — первый. 5 дней — жёлтое, 7 — оранжевое, 10 — красное (ВГ 23.12, 969)
    const regBy = r => { const x = DateUtils.parseDate(r.entry_on); x.setDate(x.getDate() + 13); return DateUtils.toISO(x); };
    function regAlarm(r) {
        const n = -left(r.entry_on), by = regBy(r), rest = left(by);
        return { rank: n >= 10 ? 0 : n >= 7 ? 1.5 : 2.5, c: n >= 10 ? 'red' : n >= 7 ? 'orange' : 'amber', reg: 1,
            title: rest < 0 ? 'Срок регистрации FRRO прошёл' : rest ? `Подать на регистрацию FRRO: осталось ${days(rest)}` : 'Подать на регистрацию FRRO: сегодня последний день',
            text: `${r.entry_exact ? 'Въехал' : 'Заселился'} ${day(r.entry_on)}, прошло ${days(n)}. Подать до ${day(by)}${r.entry_exact ? '' : '. Въезд не записан: он мог быть раньше'}${r.issues.includes('no_type') ? '. Тип визы неизвестен: если туристическая, отметьте это, регистрация не нужна' : ''}` };
    }
    // Тип визы неизвестен — не гадаем: спросить, до срока регистрации (ВГ 24.12, 976)
    const typeAlarm = r => ({ rank: 2.5, c: 'amber', type: 1, title: 'Узнать тип визы',
        text: `Заселился ${day(r.entry_on)}. Если виза не туристическая, подать на регистрацию FRRO нужно до ${day(regBy(r))}${r.entry_exact ? '' : ' или раньше: въезд не записан'}` });

    // Беда со сроком (ВГ 23.12): красное — прошёл точно; жёлтое — въезд не записан или продление подано; оранжевое — 14 дней и меньше
    function alarmOf(p, r) {
        if (!r) return null;
        if (r.issues.includes('left_check')) return null;   // сначала спросим, улетел ли
        if (r.issues.includes('run_back')) return { rank: 1, c: 'orange', run: 1, title: `Возвращение с визарана: ${day(r.return_on)}`, entry: 1,
            text: 'Попросите фото нового штампа и впишите въезд: начнём новый отсчёт. Form III подать в течение 24 часов после приезда к нам' };
        const n = r.limit_on ? left(r.limit_on) : 0, over = r.issues.includes('visa_over');
        if (over && guess(r)) return { rank: 1, c: 'amber', title: 'Срочно проверить: был ли выезд из Индии?', entry: 1,
            text: `${fromWhat(r)} срок прошёл ${day(r.limit_on)}. Нужна дата со штампа в паспорте` };
        if (over && p && S.apps.some(a => a.person_id === p.id && a.ext_no && ['submitted', 'action'].includes(a.status))) return { rank: 1, c: 'amber',
            title: 'Срок визы прошёл, продление на рассмотрении', text: `Виза была до ${day(r.limit_on)}. Проверьте ответ на портале` };
        if (over) return { rank: 0, c: 'red', title: r.limit_why === 'visa' ? 'СРОК ВИЗЫ ПРОШЁЛ' : 'СРОК ПРЕБЫВАНИЯ ПРОШЁЛ', days: -n,
            text: `${WHY[r.limit_why][0].toUpperCase()}${WHY[r.limit_why].slice(1)} ${day(r.limit_on)}, просрочено ${days(-n)}` };
        if (r.issues.includes('passport_over')) return { rank: 0, c: 'red', title: 'ЗАГРАНПАСПОРТ ПРОСРОЧЕН', days: -left(r.passport_expiry), text: `Действовал до ${day(r.passport_expiry)}` };
        if (r.issues.includes('reg_due')) return regAlarm(r);
        if (r.issues.includes('type_due')) return typeAlarm(r);
        if (r.issues.includes('visa_soon') && n <= 14) return { rank: 2, c: 'orange', title: n ? `Осталось ${r.entry_src === 'guess' && guess(r) ? 'не больше ' : ''}${days(n)}` : 'Сегодня последний день', entry: guess(r),
            text: `${guess(r) ? `${fromWhat(r)} ${WHY[r.limit_why]}` : `${WHY[r.limit_why][0].toUpperCase()}${WHY[r.limit_why].slice(1)}`} ${day(r.limit_on)}${guess(r) ? '. Штампа нет, точный срок неизвестен' : ''}. ${r.issues.includes('flight_over') ? 'Билет на более позднюю дату' : r.flight_on ? `Билет на ${day(r.flight_on)}` : r.has_ticket ? 'Рейс указан' : 'Обратного билета нет'}${r.tourist && r.issues.includes('no_visa') ? '. Срок самой визы не внесён, он может закончиться раньше' : ''}` };
        return null;
    }
    const alarmHtml = x => `<div class="vz-alarm"><div class="flex-1 min-w-0"><strong>${x.alarm.title}</strong><span>${x.alarm.text}${x.r?.return_on ? (x.alarm.run ? '' : `. ${runText(x.r)}`) : planOf(x.r) ? `. ${PLANS[planOf(x.r)]}` : ''}</span></div>
        <div class="flex flex-wrap gap-2">${x.alarm.rank === 2 && x.tour && !x.r.return_on ? `<button class="btn btn-sm vz-solid" data-act="ticket" data-vid="${x.vid}">Есть билет</button>` : ''}${x.r && (x.alarm.run || (x.tour && !x.alarm.reg && !x.alarm.type && x.alarm.days === undefined)) ? `<button class="btn btn-sm btn-outline" data-act="run" data-vid="${x.vid}">${x.r.return_on ? 'Изменить визаран' : 'Визаран'}</button>` : ''}
        ${x.alarm.reg ? (x.p ? `<button class="btn btn-sm vz-solid" data-act="open" data-id="${x.p.id}" data-sec="form">К анкете</button>` : `<button class="btn btn-sm vz-solid" data-act="card-new" data-vid="${x.vid}">Завести карточку</button>`) + `<button class="btn btn-sm btn-outline" data-act="trips" data-vid="${x.vid}">Въезд и билет</button>` : ''}
        ${x.alarm.type ? handledSelect(x.p, x.vid) : ''}
        ${x.alarm.entry ? `<button class="btn btn-sm ${x.alarm.rank === 2 ? 'btn-outline' : 'vz-solid'}" data-act="trips" data-vid="${x.vid}">Штамп о въезде</button>` : ''}
        ${dateLines(x.r).length ? `<button class="btn btn-sm ${x.alarm.entry || x.alarm.reg || x.tour ? 'btn-outline' : 'vz-solid'}" data-act="date-msg" data-vid="${x.vid}">Скопировать сообщение</button>` : ''}</div></div>`;


    // Билет есть, даты возвращения нет, а живёт у нас дальше: без ответа Form III не выпишет (ВГ 02.01, Ирина Зяблова)
    const askRun = r => !!r && !r.return_on && !r.away_since && !!r.flight_on && !!r.check_out && r.entry_on <= today() && left(r.check_out) - left(r.flight_on) >= 2;
    const askRunHtml = x => { const was = x.r.issues.includes('left_check'), vid = `data-vid="${x.vid}"`;
        return `<div class="vz-alarm"><div class="flex-1 min-w-0"><strong>Это визаран?</strong><span>${was ? 'Билет был на' : 'Улетает'} ${day(x.r.flight_on)}, а живёт у нас до ${day(x.r.check_out)}. ${was ? '' : 'Если уезжает совсем, исправьте дату выезда в шахматке'}</span></div>
        <div class="flex flex-wrap gap-2"><button class="btn btn-sm vz-solid" data-act="run" ${vid}>Да, визаран</button>${was ? `<button class="btn btn-sm btn-outline" data-act="left-yes" ${vid}>Улетел совсем</button><button class="btn btn-sm btn-outline" data-act="left-no" ${vid}>Не улетел</button>`
            : '<a class="btn btn-sm btn-outline" href="../placement/timeline.html">Открыть шахматку</a>'}</div></div>`; };

    function listHtml() {
        const every = items(), all = every.filter(x => !x.archived), old = every.length - all.length;
        const q = S.search.toLowerCase(), frro = S.kind === 'registration';
        const isIn = (x, k) => k === 'nostamp' ? x.noStamp : k === 'ticket' ? x.tour && !!x.r?.issues.includes('no_ticket') : k === 'novisa' ? x.noVisa : k === 'fly' ? !!x.r?.issues.includes('fly_soon') : k === 'askrun' ? askRun(x.r) : x.stage === k,
            tiles = S.kind === 'tour' ? Object.entries(TOUR_TILES) : Object.entries(STAGES).filter(([k]) => !(['none', 'coming'].includes(k) && S.filter !== k && !all.some(x => x.stage === k)) && !['tour', 'nostamp', 'soon', ...(frro ? ['has'] : [])].includes(k)),
            elsewhere = x => S.kind === 'tour' ? x.stage === 'none' : x.stage === 'tour', count = k => all.filter(x => isIn(x, k)).length;
        const toCheck = frro ? all.filter(x => dueCheck(x.reg)).length : 0;
        const renews = x => DUE.includes(x.ext?.state) || !!awaySoon(x.r, x.ext), toRenew = frro ? all.filter(renews).length : 0;
        const hit = x => (!S.filter || (S.filter === 'check' ? dueCheck(x.reg) : S.filter === 'renew' ? renews(x) : S.filter === 'archive' ? x.archived : isIn(x, S.filter)))
            && (!q || `${x.name} ${underName(x.vid, x.p, x.name)} ${x.p?.data.passport_number || S.f3[x.vid]?.passport_number || ''} ${x.reg?.portal_id || ''} ${x.type} ${x.type.replace('-', '')}`.toLowerCase().includes(q));
        const byLimit = (a, b) => (a.limit || '9').localeCompare(b.limit || '9') || a.name.localeCompare(b.name);
        const order = Object.keys(STAGES), due = x => frro && dueCheck(x.reg);
        const checked = x => x.reg?.last_checked_at || (waiting(x.reg) ? '' : '9');
        const rank = x => x.alarm ? x.alarm.rank : 3, over = all.filter(x => x.alarm?.rank === 0 && x.alarm.days).sort((a, b) => b.alarm.days - a.alarm.days);
        const by = {
            stage: (a, b) => (order.indexOf(a.stage) - order.indexOf(b.stage)) || (due(b) - due(a)) || byLimit(a, b), limit: byLimit,
            check: (a, b) => checked(a).localeCompare(checked(b)) || byLimit(a, b), name: (a, b) => a.name.localeCompare(b.name) }[S.sort];
        const rows = (S.filter === 'archive' ? every.filter(x => x.archived) : q ? every : ['fly', 'novisa', 'askrun'].includes(S.filter) ? all : all.filter(x => !elsewhere(x))).filter(hit).sort((a, b) => (rank(a) - rank(b)) || by(a, b));
        const flying = all.filter(x => isIn(x, 'fly')), asks = all.filter(x => askRun(x.r)), blank = count('nostamp'), undated = count('novisa');
        const strip = (k, c, icon, text, act = 'filter') => `<button class="vz-check vz-${c} ${S.filter === k ? 'vz-on' : ''}" data-act="${act}" data-to="${k}" aria-pressed="${S.filter === k}">${ico(icon, 'w-5 h-5')}<span>${text}</span></button>`;
        return `${over.length ? `<div class="vz-sos" role="alert">${ico('M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z', 'w-8 h-8')}
                <div class="flex-1 min-w-0"><strong>Срок прошёл: ${plural(over.length, 'человек', 'человека', 'человек')}</strong><span>${over.map(x => `${e(x.name)} (${days(x.alarm.days)})`).join(', ')}. Действовать сегодня</span></div>
                ${S.filter === 'urgent' ? '' : '<button class="btn btn-sm bg-white text-red-800 border-0" data-act="filter" data-to="urgent">Показать</button>'}</div>` : ''}
            <div class="vz-kinds" role="tablist">${Object.entries(KINDS).map(([k, ru]) => `<button role="tab" class="${S.kind === k ? 'vz-on' : ''}" aria-selected="${S.kind === k}" data-act="kind" data-to="${k}">${ru}${k === 'tour' ? ` <span class="vz-count">${all.filter(x => x.tour).length}</span>` : ''}</button>`).join('')}</div>
            <div class="vz-tiles">${tiles.map(([k, [ru, c]]) => `<button class="vz-tile vz-${c} ${S.filter === k ? 'vz-on' : ''}" data-act="filter" data-to="${k}" aria-pressed="${S.filter === k}">
                <span class="vz-num">${count(k)}</span><span>${k === 'none' ? stageName(k) : ru}</span></button>`).join('')}</div>
            <div class="vz-strips">${undated ? strip('novisa', 'red', 'M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z', `<b>Не внесён срок визы: ${plural(undated, 'человек', 'человека', 'человек')}.</b><span class="vz-hint"> Уточните, до какого числа действует виза</span>`) : ''}
                ${blank && S.kind !== 'tour' ? strip('tour', 'amber', 'M15 9h3.75M15 12h3.75M15 15h3.75M4.5 19.5h15a2.25 2.25 0 002.25-2.25V6.75A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25v10.5A2.25 2.25 0 004.5 19.5zm6-10.125a1.875 1.875 0 11-3.75 0 1.875 1.875 0 013.75 0zm1.294 6.336a6.721 6.721 0 01-3.17.789 6.721 6.721 0 01-3.168-.789 3.376 3.376 0 016.338 0z', `<b>Нет штампа о въезде: ${plural(blank, 'человек', 'человека', 'человек')}.</b><span class="vz-hint"> Туристы, срок посчитать не от чего</span>`, 'kind') : ''}
                ${asks.length ? strip('askrun', 'orange', 'M9.879 7.519c1.171-1.025 3.071-1.025 4.242 0 1.172 1.025 1.172 2.687 0 3.712-.203.179-.43.326-.67.442-.745.361-1.45.999-1.45 1.827v.75M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9 5.25h.008v.008H12v-.008z', `<b>Это визаран? ${asks.map(x => `${e(x.name)} ${day(x.r.flight_on)}`).join(', ')}.</b><span class="vz-hint"> Билет есть, а живёт у нас дальше</span>`) : ''}
                ${flying.length ? strip('fly', 'blue', 'M6 12L3.269 3.126A59.768 59.768 0 0121.485 12 59.77 59.77 0 013.27 20.876L5.999 12zm0 0h7.5', `<b>Скоро улетают: ${flying.map(x => `${e(x.name)} ${day(flyOn(x.r))}`).join(', ')}.</b><span class="vz-hint"> Напомните о вылете</span>`) : ''}
                ${toCheck ? strip('check', 'amber', 'M12 6v6l4 2m5-2a9 9 0 11-18 0 9 9 0 0118 0z', `<b>Пора проверить портал: ${plural(toCheck, 'человек', 'человека', 'человек')}.</b><span class="vz-hint"> Не смотрели ${days(CHECK_DAYS)} или дольше</span>`) : ''}
                ${toRenew ? strip('renew', 'blue', 'M16.023 9.348h4.992V4.356M2.985 19.644v-4.992h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182', `<b>Пора думать о продлении визы: ${plural(toRenew, 'человек', 'человека', 'человек')}.</b><span class="vz-hint"> Подать не позже чем за месяц до конца визы</span>`) : ''}</div>
            <div class="vz-tools flex flex-wrap items-center gap-2 my-4">
                <input type="search" id="visaSearch" class="input input-bordered input-sm w-full sm:max-w-xs" placeholder="Имя, паспорт, заявка или тип визы" value="${e(S.search)}" aria-label="Поиск">
                <label class="text-sm flex items-center gap-2">Порядок<select id="visaSort" class="select select-bordered select-sm">${Object.entries(SORTS).filter(([k]) => frro || k !== 'check').map(([k, t]) => `<option value="${k}" ${S.sort === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
                ${S.filter ? '<button class="btn btn-sm btn-ghost" data-act="filter" data-to="">Показать всех</button>' : ''}
                <span class="flex gap-2 sm:ml-auto">${old && S.filter !== 'archive' ? `<button class="btn btn-sm btn-outline" data-act="filter" data-to="archive">Архив: ${old}</button>` : ''}
                <button class="btn btn-primary btn-sm" data-act="new">+ Новый человек</button></span></div>
            ${S.filter === 'archive' ? '<p class="text-sm mb-3">Архив: данные сохранены. Заселится у нас снова — вернётся в список сам. Приехал, но живёт не у нас — нажмите «Вернуть в список» и впишите «Въезд и билет».</p>' : ''}
            ${rows.length ? (S.sort === 'stage' ? groupsHtml(rows) : `<div class="vz-list">${rows.map(rowHtml).join('')}</div>`) : '<div class="bg-base-100 rounded-lg p-6">Никого не нашли.</div>'}`;
    }

    function groupsHtml(rows) {
        const force = !!(S.search || S.filter), order = Object.keys(STAGES).filter(k => S.kind !== 'tour' || !['nostamp', 'tour'].includes(k));
        const head = (k, n) => `<h2 class="vz-group vz-${STAGES[k][1]}"><span class="vz-dot"></span>${stageName(k)}<span class="opacity-60 font-normal">${n}</span></h2>`;
        const list = l => `<div class="vz-list">${l.map(rowHtml).join('')}</div>`, by = k => rows.filter(x => x.stage === k);
        const fold = (k, c, text, body) => { const on = force || !!S.fold[k];
            return `<button class="vz-fold vz-${c} ${on ? 'vz-open' : ''}" data-act="fold" data-to="${k}" aria-expanded="${on}"><span class="vz-chev">${ico(CHEVRON)}</span><span>${text}</span></button>${on ? body : ''}`; };
        const part = k => {
            const l = by(k);
            if (!l.length) return '';
            if (k !== 'soon') return head(k, l.length) + list(l);
            const near = l.reduce((a, b) => a.limit <= b.limit ? a : b);
            return fold('soon', 'amber', `<b>Скоро срок: ${plural(l.length, 'человек', 'человека', 'человек')}.</b> Ближайший ${e(near.name)}, ${days(left(near.limit))}`, list(l));
        };
        const block = ([g, title]) => {
            const l = rows.filter(x => ['nostamp', 'tour'].includes(x.stage) && (x.r?.grp || 'team') === g), no = l.filter(x => x.stage === 'nostamp'), ok = l.filter(x => x.stage === 'tour');
            return l.length ? fold(g, 'violet', `<b>${title}: ${l.length}</b>${no.length ? `, без штампа ${no.length}` : ''}`, (no.length ? head('nostamp', no.length) + list(no) : '') + (ok.length ? head('tour', ok.length) + list(ok) : '')) : '';
        };
        return S.kind === 'tour' ? part('urgent') + part('soon') + Object.entries(GROUPS).map(block).join('') + part('none') : order.map(part).join('');
    }

    // Регистрация выдана: своя дата или, если не внесена, конец визы — обычно выдают на срок визы (ВГ 23.12)
    function grantedTo(p, a) {
        if (a.valid_until) return { on: a.valid_until };
        const v = a.kind === 'registration' && !a.ext_no && (S.exts[p.id]?.visa_end || val(p, 'visa_expiry'));
        return /^\d{4}-/.test(v || '') ? { on: v, byVisa: 1 } : null;
    }
    const pill = (c, text) => `<span class="vz-pill vz-${c}">${e(text)}</span>`;
    // Статус вкладки — крупно и цветом, вторая заявка — строкой ниже
    function statusHtml(x) {
        if (S.kind === 'tour' && x.tour) {
            if (!x.r) return '<span class="vz-status vz-gray">Сейчас не в ШРСК</span>';
            const r = x.r, [c, text] = r.away_since ? [r.return_on ? 'violet' : 'gray', r.return_on ? 'Визаран' : `Улетел ${day(r.away_since)}`] : r.entry_on > today() ? ['gray', `Приедет ${day(r.entry_on)}`]
                : r.entry_exact ? ['violet', `Въезд ${day(r.entry_on)}`] : ['amber', 'Нет штампа'];
            return `<span class="vz-status vz-${c}">${text}</span>
                <span class="block text-xs opacity-70 mt-0.5">${[r.entry_src === 'told' && r.entry_on <= today() && `со слов ${day(r.entry_on)}`, r.return_on ? `вылет ${day(r.away_since || r.flight_on)}, прилёт ${day(r.return_on)}` : r.away_since ? '' : r.flight_on ? `билет ${day(r.flight_on)}` : r.has_ticket ? 'билет есть' : 'обратного билета нет', x.vis?.status === 'granted' && 'наша виза выдана'].filter(Boolean).join(' · ')}</span>`;
        }
        const type = x.type ? ` (${e(x.type)})` : '';
        const other = S.kind !== 'registration' ? x.reg : x.vis, a = x.app?.status === 'closed' && x.tour ? null : x.app;
        const renew = S.kind === 'registration' && ['soon', 'late'].includes(x.ext?.state) && x.ext;
        if (renew) return `<span class="vz-status vz-${renew.state === 'late' ? 'red' : 'blue'}">Пора продлевать${type}</span><span class="block text-xs opacity-70 mt-0.5">продление ${renew.next_no} из 4 · подать до ${day(renew.apply_by)}</span>`;
        const [ru, c] = a ? [STATUS[a.status].ru, COLOR[a.status]] : x.tour ? ['Туристическая виза', 'violet'] : x.own ? [x.p.handled_by === 'none' ? 'Не нужно' : 'Не через нас', 'gray'] : x.stage === 'coming' ? ['Ожидаем приезда', 'gray'] : S.kind === 'registration' && !x.p?.handled_by ? ['Уточнить', 'gray'] : S.kind !== 'registration' && x.hasVisa ? ['Виза есть', 'green'] : ['Нет заявки', 'gray'];
        const until = a?.status === 'granted' && grantedTo(x.p, a);
        const since = !a ? '' : a.status === 'granted' ? (until ? `${S.kind === 'registration' ? 'регистрация ' : ''}до ${day(until.on)}${until.byVisa ? ', по сроку визы' : ''}` : '⚠ срок не внесён')
            : waiting(a) ? [a.portal_id && `№ ${a.portal_id}`, a.submitted_on ? `подано ${day(a.submitted_on)}, ждём ${days(-left(a.submitted_on))}` : '⚠ дата подачи не внесена'].filter(Boolean).join(' · ')
            : S.kind === 'registration' && a.status === 'draft' && !x.tour && x.r?.entry_on ? `${x.r.entry_on > today() ? 'приедет' : 'въезд'} ${day(x.r.entry_on)} · подать до ${day(regBy(x.r))}` : `статус отметили ${dt(a.status_changed_at)}`;
        const noType = !x.type && !x.tour && x.stage !== 'coming' && x.p?.handled_by !== 'none' && (x.r || x.vis?.status === 'granted')
            ? `<span class="block text-xs font-semibold vz-text vz-red">⚠ тип визы не внесён${x.p ? ` <button class="link" data-act="open" data-id="${x.p.id}" data-sec="vf_visa_type">вписать</button>` : ''}</span>` : '';
        return `<span class="vz-status vz-${c}">${ru}${type}</span>${noType}<span class="block text-xs opacity-70 mt-0.5">${[a?.ext_no && `продление ${a.ext_no} из 4`, since && e(since), !a && x.tour && (S.kind !== 'registration' ? x.app && 'заявка не оформлена' : 'в FRRO не подаём'), !a && ru === 'Виза есть' && 'заявку вели не здесь', x.stage === 'coming' && `приедет ${day(x.r.entry_on)}${x.type ? '' : ', виза пока неизвестна'}`, other && `${S.kind !== 'registration' ? 'FRRO' : 'виза'}: ${STATUS[other.status].ru.toLowerCase()}`].filter(Boolean).join(' · ')}</span>`;
    }

    function limitHtml(x) {
        if (x.r?.away_since) return `<span class="opacity-70">${x.r.return_on ? 'новый срок после прилёта' : 'ждём новый штамп'}</span>`;
        const noVisa = x.noVisa ? `<span class="block text-xs font-semibold vz-text vz-red">⚠ срок визы не внесён <button class="link" data-act="trips" data-vid="${x.vid}">вписать</button></span>` : '';
        if (!x.limit) return noVisa || `<span class="opacity-70">${x.r ? 'срок неизвестен' : 'срок не внесён'}</span>`;
        const n = left(x.limit), plan = planOf(x.r) ? `<span class="block text-xs font-semibold">${planText(x.r)}</span>` : '';
        if (x.noStamp && !x.late) return `<span class="vz-text vz-amber font-semibold">срок неизвестен</span><span class="block text-xs opacity-70">${x.r.entry_src === 'told' ? 'со слов' : 'по заселению'} ${day(x.limit)}, неточно</span>${noVisa}${plan}`;
        if (!x.r) return `<b>${day(x.limit)}</b><span class="block text-xs opacity-70">${n < 0 ? 'прежняя виза закончилась' : 'конец визы'}, человек сейчас не в ШРСК</span>`;
        const c = x.alarm ? x.alarm.c : n < 0 ? 'red' : n <= 30 ? 'amber' : '';
        return `<b class="${c ? 'vz-text vz-' + c : ''}">${day(x.limit)}</b><span class="block text-xs ${c ? 'vz-text vz-' + c : 'opacity-70'}">${WHY[x.r.limit_why] || 'конец визы'}, ${n < 0 ? (guess(x.r) ? 'штампа нет' : `прошло ${days(-n)}`) : `осталось ${days(n)}${x.noStamp ? ', неточно' : ''}`}</span>${noVisa}${plan}`;
    }

    // Одно главное: что сделать сейчас. Остальное — в ветках
    function nextHtml(x) {
        const { p, reg, r } = x, btn = (act, text, attrs = '', cls = 'btn-outline') => `<button class="btn btn-sm ${cls}" data-act="${act}" ${attrs}>${text}</button>`;
        if (p && twin(p)) return ['Есть вторая карточка', btn('open', 'Объединить', `data-id="${p.id}"`)];
        if (p && !p.form_seen) return ['Пришла новая анкета', btn('open', 'Посмотреть', `data-id="${p.id}"`, 'btn-primary')];
        if (x.archived) return ['', btn('unarchive', 'Вернуть в список', `data-id="${p.id}"`)];
        if (p?.archived_at) return ['Вернулся: проверьте паспорт и визу', btn('unarchive', 'Проверено', `data-id="${p.id}"`)];
        const vid = `data-vid="${x.vid}"`, stamp = btn('trips', 'Штамп о въезде', vid), ticket = btn('ticket', 'Есть билет', vid), msg = r && dateLines(r).length ? btn('date-msg', 'Скопировать сообщение', vid) : '';
        if (r?.issues.includes('left_check') && askRun(r)) return ['', ''];   // спрашиваем крупно ниже
        if (r?.issues.includes('left_check')) return [`Билет был на ${day(r.flight_on)}. Улетел?`, btn('left-yes', 'Да, улетел', vid, 'btn-primary') + btn('left-no', 'Нет, не улетел', vid)];
        if (r?.away_since) return r.return_on ? ['', r.issues.includes('run_back') ? '' : btn('run', 'Изменить визаран', vid)] : ['Вернулся? Впишите новый штамп', stamp];
        const frro = S.kind === 'registration', a = S.kind === 'tour' ? null : x.app;
        if (frro && reg && pendingVisit(reg)) return ['Что на портале?', resultBtns(reg)];
        if (a?.status === 'action') return [a.remarks ? `Просят: ${a.remarks}` : 'Просят доработать', btn('open', 'К анкете', `data-id="${p.id}"`)];
        if (frro && dueCheck(reg)) return [reg.last_checked_at ? `Проверяли ${dt(reg.last_checked_at)}` : 'Ещё не проверяли', loginBtn(p) || resultBtns(reg)];
        const go = frro && awaySoon(r, x.ext);
        if (frro && x.ext && (DUE.includes(x.ext.state) || go)) return [go ? `Уезжает ${day(go)}, а продлевать визу до ${day(x.ext.apply_by)}` : x.ext.state === 'late' ? `Крайний день прошёл ${day(x.ext.apply_by)}` : x.ext.state === 'plan' ? `Готовьте продление, подать до ${day(x.ext.apply_by)}` : 'Подавайте на продление',
            x.ext.state === 'later' ? btn('trips', 'Въезд и билет', `data-vid="${x.vid}"`) : btn('ext-new', `Начать продление ${x.ext.next_no}`, `data-id="${p.id}"`, 'btn-primary')];
        if (frro && x.ext?.state === 'no_date') return ['Впишите, до какого числа продлили', btn('open', 'Вписать дату', `data-id="${p.id}" data-sec="app"`)];
        if (frro && x.ext?.state === 'new_visa') return [`Виза до ${day(x.ext.visa_end)}, продлевать больше нельзя: нужна новая`, ''];
        if (x.late && x.alarm) return ['', ''];   // всё сказано крупно ниже
        const plan = !r?.issues.some(i => ['visa_soon', 'stay_over', 'flight_over', 'no_ticket'].includes(i)) || x.stage === 'coming' ? '' : x.tour ? btn('run', r.return_on ? 'Изменить визаран' : 'Визаран', `data-vid="${x.vid}"`)
            : canPlan(r) && !r.issues.every(i => i === 'no_ticket') ? btn('plan', PLANS.extend, `data-vid="${x.vid}" data-to="extend"`) : '';
        if (x.late) return [label(r, r.issues.find(i => ISSUES[i][1])), (x.noStamp ? stamp : '') + (x.tour ? ticket : '') + plan + msg];
        if (r?.issues.includes('fly_soon') && (S.kind === 'tour' || !a)) return [r.return_on ? runText(r) : `Улетает ${day(flyOn(r))}`, msg];
        if (S.kind === 'tour' && x.noStamp) return ['', stamp + msg];
        if (a?.status === 'draft' && (refusals(a).length || (frro && x.tour))) {
            const old = refusals(a)[0], why = [old ? `Отказ: ${old.remarks || 'причина не внесена'}` : 'Въезд по туристической визе', a.needs].filter(Boolean).join('. '), trips = btn('trips', 'Въезд и билет', `data-vid="${x.vid}"`);
            if (frro && x.tour) return a.wait_until && a.wait_until <= today() ? ['Уже вернулся? Впишите новый въезд', trips]
                : [`${why}. ${a.wait_until ? `Выезд ${day(a.wait_until)}` : 'Подавать рано'}`, trips];
            if (a.wait_until > today() && !(r?.entry_exact && r.entry_on > DateUtils.toISO(new Date(a.created_at)))) return [`${why}. Подавать с ${day(a.wait_until)}`, btn('open', 'К анкете', `data-id="${p.id}" data-sec="form"`)];
            if (old) return ['Можно подавать заново', btn('open', 'К анкете', `data-id="${p.id}" data-sec="${frro ? 'form' : 'visa'}"`, 'btn-primary')];
        }
        if (a?.status === 'draft' && owed(p).length) return [owedText(p), btn('files-msg', 'Скопировать сообщение', `data-id="${p.id}"`)];
        if (a?.status === 'draft') {
            const n = frro ? missing(p).length : VISA_NEED.filter(k => !val(p, k)).length;
            return [n ? `Не заполнено: ${n}` : 'Можно подавать', btn('open', 'К анкете', `data-id="${p.id}" data-sec="${frro ? 'form' : 'visa'}"`)];
        }
        if (p?.handled_by === 'self' && !a) {
            const gaps = [x.limit ? '' : 'срока визы', hasScan(p) ? '' : 'скана'].filter(Boolean);
            if (gaps.length) return [`Нет ${gaps.join(' и ')}`, btn('open', 'Добавить', `data-id="${p.id}" data-sec="docs"`)];
        }
        if (p?.handled_by === 'none') return ['Вид на жительство, подавать не нужно', ''];
        if (frro && !p?.handled_by && !reg && !x.tour) return ['Кто оформляет?', handledSelect(p, x.vid)];
        if (r) {
            const i = r.issues.find(k => !planOf(r) || !['stay_over', 'flight_over', 'no_ticket'].includes(k));
            if (i) return [label(r, i), x.tour && !x.noStamp && ['stay_over', 'no_ticket'].includes(i) ? ticket + (plan || msg) : plan || msg];
        }
        return ['', ''];
    }
    const loginBtn = p => p?.portal_login && p.portal_password_id ? `<button class="btn btn-sm btn-primary" data-act="login" data-id="${p.id}">Войти на портал</button>` : '';
    const resultBtns = a => `<span class="flex gap-1"><button class="btn btn-sm btn-outline" data-act="same" data-app="${a.id}">Без изменений</button>
        <button class="btn btn-sm btn-outline" data-act="changed" data-id="${a.person_id}">Изменился</button></span>`;

    function rowHtml(x) {
        const on = S.open.has(x.key), [text, button] = nextHtml(x);
        const sub = [underName(x.vid, x.p, x.name), x.r?.category, x.archived ? 'в архиве' : ''].filter(Boolean).join(' · ');
        const ini = x.name.split(/\s+/).filter(w => /^[A-ZА-ЯЁ]/i.test(w) && !/^(д|дд|дас|даси|деви)$/i.test(w)).slice(0, 2).map(w => w[0].toUpperCase()).join('');
        return `<section class="vz-row vz-${x.alarm ? `${x.alarm.c} vz-sosrow` : STAGES[x.stage][1]} ${on ? 'vz-open' : ''}">
            <div class="vz-head" data-act="toggle" data-key="${x.key}">
                <button class="vz-chev" aria-expanded="${on}" aria-label="${e(x.name)}: ${on ? 'свернуть' : 'подробнее'}">${ico(CHEVRON)}</button>
                <span class="vz-ava">${e(ini)}</span>
                <div class="vz-who"><div class="font-semibold">${e(x.name)}</div><div class="text-xs opacity-70">${e(sub)}</div></div>
                <div class="vz-apps">${statusHtml(x)}</div>
                <div class="vz-limit text-sm">${limitHtml(x)}</div>
                <div class="vz-next"><span class="text-sm">${e(text)}</span>${button}</div>
            </div>${x.alarm ? alarmHtml(x) : ''}${askRun(x.r) ? askRunHtml(x) : ''}${on ? treeHtml(x) : ''}</section>`;
    }

    // ---------- Ветки ----------
    const leaf = (c, title, text, actions = '') => `<li class="vz-${c}"><span class="vz-dot"></span><div class="flex-1 min-w-0"><div class="font-medium">${title}</div>
        ${text ? `<div class="text-sm opacity-80">${text}</div>` : ''}${actions ? `<div class="flex flex-wrap gap-1 mt-1.5">${actions}</div>` : ''}</div></li>`;
    const small = (act, text, attrs = '') => `<button class="btn btn-xs btn-outline" data-act="${act}" ${attrs}>${text}</button>`;
    const branch = (title, state, leaves) => `<div class="vz-branch"><h3>${title}${state}</h3><ul>${leaves.join('')}</ul></div>`;

    function treeHtml(x) {
        const reg = branch('Регистрация FRRO', x.reg ? pill(COLOR[x.reg.status], STATUS[x.reg.status].ru) : '', regLeaves(x));
        const vis = branch('Подача на визу', x.vis ? pill(COLOR[x.vis.status], STATUS[x.vis.status].ru) : '', visaLeaves(x));
        const stay = branch('Пребывание в Индии', '', stayLeaves(x));
        return `<div class="vz-tree">${S.kind === 'tour' ? stay + vis + reg : (S.kind === 'visa' ? vis + reg : reg + vis) + stay}</div>`;
    }

    function formLeaf(x, kind) {
        const p = x.p, at = p && (kind === 'visa' ? p.visa_form_at : p.frro_form_at), sec = kind === 'visa' ? 'visa' : 'form';
        const need = p ? (kind === 'visa' ? VISA_NEED : FRRO_NEED).filter(k => !val(p, k)) : [];
        const bad = p && kind !== 'visa' ? cyrillic(p).length : 0;
        if (!at && !(p && need.length < 15)) return leaf('gray', 'Анкета', 'не приходила', small('form-msg', 'Скопировать приглашение', `data-kind="${kind}"`)
            + (p ? small('open', 'Открыть', `data-id="${p.id}" data-sec="${sec}"`) : ''));
        const notes = [at ? `пришла ${dt(at)}` : 'внесена вручную', need.length ? `не заполнено: ${need.length}` : '', bad ? `по-русски: ${bad}` : ''].filter(Boolean);
        const sent = ['submitted', 'granted'].includes((kind === 'visa' ? x.vis : x.reg)?.status);   // уже подали — пробелы не тревожат
        return leaf(!need.length && !bad ? 'green' : sent ? 'gray' : 'amber', 'Анкета', notes.join(' · '), small('open', 'Открыть анкету', `data-id="${p.id}" data-sec="${sec}"`));
    }

    const statusSelect = a => `<select class="select select-bordered select-xs" data-app-status="${a.id}" aria-label="Статус">${Object.entries(STATUS).map(([k, s]) => `<option value="${k}" ${k === a.status ? 'selected' : ''}>${s.ru}</option>`).join('')}</select>`;
    const WHAT = { visit: () => 'заходили на портал', same: () => 'без изменений', status: c => `статус: ${STATUS[c.to_status]?.ru.toLowerCase()}` };

    // Отказ остаётся в истории: когда, почему, что нужно
    const refusedLeaves = a => refusals(a).map(o => leaf('red', `Отказ ${dt(o.status_changed_at)}`, [o.remarks ? e(o.remarks) : 'причина не внесена', o.portal_id ? `номер ${e(o.portal_id)}` : '', a.needs ? `нужно: ${e(a.needs)}` : '', a.wait_until ? `подавать не раньше ${day(a.wait_until)}` : ''].filter(Boolean).join(' · '),
        o.portal_id ? '' : `<input class="input input-bordered input-xs w-full max-w-[220px]" placeholder="Номер той заявки" aria-label="Номер отклонённой заявки" data-old-app="${o.id}">`));

    const stepText = a => [STATUS[a.status].ru.toLowerCase(), a.portal_id ? `номер ${e(a.portal_id)}` : '', a.valid_until ? `действует до ${day(a.valid_until)}` : ''].filter(Boolean).join(' · ');
    // Когда продлевать, сколько продлений осталось и не уезжает ли человек раньше
    function renewLeaf(x) {
        const n = x.ext, go = awayAt(x.r, n);
        if (!n?.state || n.state === 'open') return null;
        const tail = n.final_on ? `всего 5 лет, до ${day(n.final_on)}` : 'дата выдачи визы не внесена, 5 лет не посчитать';
        if (n.state === 'no_date') return leaf('amber', 'До какого числа продлили?', 'дата не внесена, следующий срок не посчитать', small('open', 'Вписать дату', `data-id="${x.p.id}" data-sec="app"`));
        if (n.state === 'over') return leaf('gray', 'Срок визы прошёл', `виза была до ${day(n.visa_end)}. Если продлили, внесите продление`, small('ext-new', `Внести продление ${n.next_no}`, `data-id="${x.p.id}"`));
        if (n.state === 'new_visa' || n.next_no > 4 || n.visa_end >= n.final_on) return leaf(n.state === 'new_visa' ? 'red' : 'gray', 'Дальше — новая виза', `продлевать больше нельзя, виза до ${day(n.visa_end)} · ${tail}`);
        return leaf(n.state === 'late' ? 'red' : n.state === 'later' && !go ? 'gray' : 'amber', `Продлить визу: подать до ${day(n.apply_by)}`, [`продление ${n.next_no} из 4`, tail, go ? `<b>уезжает ${day(go)}, а подавать нужно в Индии: вернуться до ${day(n.apply_by)}</b>` : ''].filter(Boolean).join(' · '),
            small('ext-new', `Начать продление ${n.next_no}`, `data-id="${x.p.id}"`));
    }

    function regLeaves(x) {
        const { p, reg } = x;
        const who = leaf('gray', 'Кто оформляет', '', handledSelect(p, x.vid));
        if (!reg && x.own) return [who, ...(p.handled_by === 'none' ? [] : [leaf(hasScan(p) ? 'green' : 'amber', 'Скан паспорта и визы', hasScan(p) ? 'загружен' : 'нет файла', small('open', 'К документам', `data-id="${p.id}" data-sec="docs"`)),
            leaf(x.limit ? 'green' : 'amber', 'Срок визы', x.limit ? `до ${day(x.limit)}` : 'не внесён', small('open', 'Открыть карточку', `data-id="${p.id}" data-sec="vf_visa_expiry"`))])];
        if (!reg && x.tour) return [who, leaf('violet', 'Регистрация не нужна', 'приехал по туристической визе, в FRRO подаём только E2 и X2'
            + (S.f3[x.vid]?.passport_number ? '. На каждый заезд — Form III' : ''), p ? small('open', 'Открыть карточку', `data-id="${p.id}"`) : small('card-new', 'Завести карточку', `data-vid="${x.vid}"`))];
        const out = [who, formLeaf(x, 'registration')];
        if (p) { const no = noDocs(p); const sent = ['submitted', 'granted'].includes(reg?.status);
            out.push(leaf(!no.length ? 'green' : sent || !reg ? 'gray' : 'amber', 'Документы', !no.length ? 'все на месте' : sent || !reg ? `не загружено: ${no.length}` : `нет: ${no.map(d => e(d.ru)).join('; ')}`, small('open', 'К документам', `data-id="${p.id}" data-sec="docs"`))); }
        const renew = renewLeaf(x), steps = p ? stepsOf(p.id) : [];
        if (renew) out.unshift(renew);
        if (!reg) return [...out, leaf('gray', 'Заявка', 'мы не оформляли', p ? small('app-new', 'Начать регистрацию', `data-id="${p.id}" data-kind="registration"`) : small('card-new', 'Завести карточку', `data-vid="${x.vid}"`))];
        out.push(leaf(COLOR[reg.status], reg.ext_no ? `${appName(reg)} из 4` : 'Заявка', [STATUS[reg.status].ru.toLowerCase(), reg.portal_id ? `номер ${e(reg.portal_id)}` : 'номер не внесён', reg.submitted_on ? `подана ${day(reg.submitted_on)}${waiting(reg) ? `, ждём ${days(-left(reg.submitted_on))}` : ''}` : waiting(reg) ? '⚠ дата подачи не внесена' : '',
            reg.status === 'granted' ? (g => g ? `действует до ${day(g.on)}${g.byVisa ? ', считаем по сроку визы' : ''}` : '⚠ срок не внесён, срок визы тоже')(grantedTo(p, reg)) : '', reg.remarks ? e(reg.remarks) : ''].filter(Boolean).join(' · '),
            statusSelect(reg) + (waiting(reg) && !reg.submitted_on ? small('submitted-on', 'Дата подачи', `data-app="${reg.id}"`) : '') + small('open', 'Номер и даты', `data-id="${p.id}" data-sec="app"`)));
        out.push(...refusedLeaves(reg));
        out.push(...steps.slice(1).map(a => leaf(COLOR[a.status], appName(a), stepText(a), small('open', 'Открыть', `data-id="${p.id}" data-sec="app" data-app="${a.id}"`))));
        if (waiting(reg) || checksOf(reg).length) out.push(leaf(pendingVisit(reg) || dueCheck(reg) ? 'amber' : 'green', 'Проверки портала',
            checksOf(reg).slice(0, 4).map(c => `<div>${time(c.created_at)} — ${WHAT[c.kind](c)}</div>`).join('') || 'ещё не проверяли',
            waiting(reg) ? (loginBtn(p).replace('btn-sm', 'btn-xs') || '<span class="text-sm">логин или пароль не сохранён</span>') + small('same', 'Без изменений', `data-app="${reg.id}"`) : ''));
        return out;
    }

    function visaLeaves(x) {
        const { p, vis } = x, out = [formLeaf(x, 'visa')];
        if (vis) out.push(leaf(COLOR[vis.status], 'Заявка', vis.status === 'granted' ? (vis.valid_until ? `действует до ${day(vis.valid_until)}` : 'срок не внесён') : `статус отметили ${dt(vis.status_changed_at)}`, statusSelect(vis)));
        if (vis) out.push(...refusedLeaves(vis));
        else if (p) out.push(leaf('gray', 'Заявка', x.hasVisa ? 'виза есть, заявку вели не здесь' : 'мы не оформляли', small('app-new', 'Начать', `data-id="${p.id}" data-kind="visa"`)));
        const f = S.f3[x.vid] || {}, type = f.visa_type || p?.data.visa_type, sub = f.visa_type ? f.visa_subtype : p?.data.visa_subtype, num = f.visa_number || p?.data.visa_number, to = x.r?.visa_expiry || x.limit;
        out.push(leaf(!to ? 'gray' : left(to) < 0 ? (x.r ? 'red' : 'gray') : left(to) <= 30 ? 'amber' : 'green', 'Виза в паспорте',
            [type ? e(`${type} ${sub || ''}`.trim()) : 'тип неизвестен', num ? `номер ${e(num)}` : '', to ? `до ${day(to)}` : 'срок неизвестен'].filter(Boolean).join(' · ')));
        if (p && isWork(p)) { const no = noOwn(p); out.push(leaf(no.length ? 'amber' : 'green', 'Приглашение и контракт', no.length ? `нет: ${no.map(d => d.ru.toLowerCase()).join(', ')}` : 'загружены', small('open', 'К документам', `data-id="${p.id}" data-sec="visadocs"`))); }
        return out;
    }

    function stayLeaves(x) {
        const { p, r, vid } = x, out = [], form = S.entries.find(f => f.vaishnava_id === vid);   // последняя Form III
        if (r) {
            const n = r.limit_on ? left(r.limit_on) : null, lateC = n === null ? 'gray' : n < 0 ? (guess(r) ? 'amber' : 'red') : n <= 30 ? 'amber' : 'green';
            out.push(leaf(lateC, `Крайний день ${n === null ? 'неизвестен' : day(r.limit_on)}`, n === null ? (r.away_since ? (r.return_on ? 'на визаране, новый срок после прилёта' : `улетел ${day(r.away_since)}, ждём новый штамп`) : 'внесите срок визы') : `${WHY[r.limit_why]}${guess(r) ? ` ${fromWhat(r).toLowerCase()}, неточно: нужен штамп` : ''}, ${n >= 0 ? `осталось ${days(n)}` : `прошло ${days(-n)}`}${planOf(r) ? `. ${planText(r)}` : ''}`,
                planOf(r) ? small('plan', 'Снять отметку', `data-vid="${vid}"`) : !x.tour && canPlan(r) ? small('plan', PLANS.extend, `data-vid="${vid}" data-to="extend"`) : ''));
            if (!r.away_since && (x.tour || r.entry_exact)) out.push(leaf(r.entry_exact ? 'green' : 'amber', r.entry_exact ? `Въезд в Индию ${day(r.entry_on)}${x.tour ? ', по штампу' : ''}` : 'Нет штампа о въезде в Индию',
                [r.entry_exact ? (x.tour && !/tourist|e-?tv/i.test(`${S.f3[vid]?.visa_type || ''} ${S.f3[vid]?.visa_subtype || ''}`) ? 'по туристической визе, не по той, что в Form III' : '') : `${r.entry_src === 'told' ? 'со слов въезд' : 'заселение к нам'} ${day(r.entry_on)}`, !r.entry_exact && form?.arrived_from ? `в Form III: ${day(form.arrival_date)}, откуда ${e(form.arrived_from)}` : '',
                    x.tour ? `в этом году ${r.year_days} из 180 дней` : ''].filter(Boolean).join(' · '), x.tour ? small('trips', 'Штамп о въезде', `data-vid="${vid}"`) : ''));
            const over = r.issues.some(i => ['stay_over', 'flight_over'].includes(i));
            out.push(leaf(over ? 'red' : r.issues.includes('no_ticket') ? 'amber' : r.has_ticket || r.return_on ? 'green' : 'gray', r.return_on ? runText(r) : r.flight_on ? `Билет из Индии ${day(r.flight_on)}` : r.has_ticket ? 'Билет из Индии есть' : 'Билета из Индии пока нет',
                [r.check_out ? `из ШРСК выезжает ${day(r.check_out)}, по шахматке` : 'живёт не у нас', over ? 'позже крайнего дня' : '', r.limit_why === '90' && r.flight_on === r.limit_on ? 'это 90-й день, лучше на 89-й' : '', r.return_on ? 'на эти дни прасад не готовим, место в шахматке остаётся' : ''].filter(Boolean).join(' · '),
                (r.return_on || (r.entry_on && r.entry_on <= today()) ? small('run', r.return_on ? 'Изменить визаран' : 'Визаран', `data-vid="${vid}"`) : '') +
                (r.return_on ? '' : x.tour && r.entry_on && r.entry_on <= today() ? small('ticket', 'Есть билет', `data-vid="${vid}"`) : small('trips', 'Въезд и билет', `data-vid="${vid}"`)) + (dateLines(r).length ? small('date-msg', 'Скопировать сообщение', `data-vid="${vid}"`) : '')));
        } else out.push(leaf('gray', 'Сейчас не в ШРСК', x.archived ? `в архиве с ${dt(p.archived_at)}` : waiting(x.reg) || waiting(x.vis) ? 'в архив можно убрать, когда по заявке придёт ответ' : 'живёт не у нас, но в Индии? Впишите въезд, и начнём считать срок',
            x.archived ? small('unarchive', 'Вернуть в список', `data-id="${p.id}"`) : (vid ? small('trips', 'Въезд и билет', `data-vid="${vid}"`) : '') + (waiting(x.reg) || waiting(x.vis) ? '' : small('archive', 'В архив', `data-id="${p.id}"`))));
        const pass = r?.passport_expiry || (p && val(p, 'passport_expiry')), pn = /^\d{4}-/.test(pass || '') ? left(pass) : null;
        out.push(leaf(pn === null ? 'gray' : pn < 0 ? 'red' : pn < 365 ? 'amber' : 'green', 'Паспорт', pn === null ? 'срок неизвестен' : `до ${day(pass)}${pn >= 0 && pn < 365 ? ' · пора менять' : ''}`));
        if (!vid) return [...out, leaf('amber', 'Form III', 'не связан с контактом ШРСК', small('open', 'Найти контакт', `data-id="${p.id}"`))];
        const f = S.f3[vid] || {}, gaps = p ? toForm3(p) : {}, n = Object.keys(gaps).length, diff = p ? form3Diff(p) : [];
        const has = f.passport_number || f.visa_number;
        // Въехал заново (виза-ран) после последней Form III — нужна новая
        const again = r?.entry_exact && form?.arrival_date && r.entry_on > form.arrival_date;
        out.push(leaf(again || diff.length || n ? 'amber' : has ? 'green' : 'gray', 'Form III', [again ? `новый въезд ${day(r.entry_on)} — нужна новая Form III` : form ? `последняя: заезд ${day(form.arrival_date)}${form.submitted_at || form.form3_id ? ', подана' : ', не подана'}` : 'ещё не подавали', diff.length ? `не совпадает: ${diff.map(k => F3_NAME[k] || FIELD[k][1]).join(', ')}` : '',
            n ? `не хватает: ${Object.keys(gaps).map(k => F3_NAME[k]).join(', ')}` : '', !diff.length && !n ? (has ? 'данные совпадают' : 'паспорт и виза не внесены') : ''].filter(Boolean).join(' · '),
            (n ? small('form3-put', 'Дополнить Form III', `data-id="${p.id}"`) : '') + `<a class="btn btn-xs btn-ghost" href="../reception/form3.html">Раздел Form III</a><a class="btn btn-xs btn-ghost" href="../vaishnavas/person.html?id=${vid}">Контакт</a>`));
        return out;
    }

    // ==================== КАРТОЧКА ====================
    const copyBtn = (k, title) => `<button class="btn btn-ghost btn-xs" data-act="copy" data-key="${k}" title="${title || 'Скопировать'}" aria-label="Скопировать">
        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.7" stroke="currentColor" class="w-4 h-4"><path stroke-linecap="round" stroke-linejoin="round" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"/></svg></button>`;

    function fieldHtml(p, [k, label, hint, o], hide) {
        const v = p.data[k] || '';
        const f3 = S.f3[p.vaishnava_id]?.[k] || '', def = f3 || S.defaults[k] || '';
        const badDate = o.date && v && !/^\d{4}-\d{2}-\d{2}$/.test(v);
        const cls = o.req && !v && !def ? 'input-error' : '';
        const attrs = `data-field="${k}" id="vf_${k}" placeholder="${e(def)}"`;
        const input = o.long
            ? `<textarea ${attrs} rows="2" class="textarea textarea-bordered textarea-sm w-full">${e(v)}</textarea>`
            : `<input ${attrs} type="${o.date && !badDate ? 'date' : 'text'}" value="${e(v)}" class="input input-bordered input-sm w-full ${cls}">`;
        const notes = [hint, !v && def ? (f3 ? `из Form III: ${shown(k, f3)}` : 'стандартно') : ''].filter(Boolean).join(' · ');
        return `<div class="${o.long ? 'sm:col-span-2 lg:col-span-3' : ''} ${hide ? 'vz-ok' : ''}">
            <label class="text-sm font-medium" for="vf_${k}">${e(label)}${o.req ? ' <span class="text-error">*</span>' : ''}</label>
            <div class="flex items-center gap-1">${input}${copyBtn(k)}</div>
            <div class="text-xs opacity-70">${e(notes)}${badDate ? ' <span class="text-error">⚠ дата не распознана: ДД.ММ.ГГГГ</span>' : ''}${/[а-яё]/i.test(v) && k !== 'spiritual_name' ? ' <span class="text-error">⚠ кириллица — портал принимает только латиницу</span>' : ''}</div>
        </div>`;
    }

    // Карточка коротко (ВГ 23.12): раскрыты только разделы, где чего-то не хватает, и в них — только пустое. Остальное — по кнопке
    const badField = (p, [k, , , o]) => { const v = p.data[k] || ''; return !!v && ((o.date && !/^\d{4}-\d{2}-\d{2}$/.test(v)) || (/[а-яё]/i.test(v) && k !== 'spiritual_name')); };
    const gapsOf = (p, s) => s.fields.filter(f => (f[3].req && !val(p, f[0])) || badField(p, f));
    const editing = a => ['draft', 'action'].includes(a?.status);
    const secId = s => s === VISA ? 'visa' : s === STEPS[0] ? 'form' : s === EXTRA ? 'extra' : 'step' + (STEPS.indexOf(s) + 1);
    const active = (p, s) => s === VISA ? editing(visaOf(p.id)) : s !== EXTRA && editing(appOf(p.id));
    const isOpen = (id, def) => S.secs[id] ?? def;
    const stepHtml = (p, s) => {
        const id = secId(s), gaps = gapsOf(p, s), now = active(p, s) && gaps.length > 0, brief = now && !S.all.has(id);
        return `<details class="bg-base-100 rounded-lg ${brief ? 'vz-brief' : ''}" id="sec-${id}" ${isOpen(id, now) ? 'open' : ''}>
            <summary class="p-4 cursor-pointer font-semibold">${e(s.title)} <span class="font-normal opacity-70">— ${e(s.ru)}</span>${gaps.length ? ` <span class="${now ? 'text-error' : 'opacity-70'} text-sm font-normal">${now ? '⚠ ' : ''}не заполнено: ${gaps.length}</span>` : ''}</summary>
            <div class="p-4 pt-0 grid sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-3">${s.fields.map(f => fieldHtml(p, f, brief && !gaps.includes(f))).join('')}</div>
            <div class="vz-more px-4 pb-4"><button class="btn btn-sm btn-ghost" data-act="sec-all" data-to="${id}">Показать все поля раздела: ${s.fields.length}</button></div>
        </details>`;
    };
    function navHtml(p) {
        const chip = (id, text, n) => `<button class="${n ? 'vz-red' : ''}" data-act="sec" data-to="${id}">${text}${n ? `: ${n}` : ''}</button>`, reg = appOf(p.id);
        const noDocs = editing(reg) ? DOCS.filter(d => !d.optional && !filesOf(p, d).length).length : 0;
        return `<nav class="vz-nav" aria-label="Разделы карточки">${chip('app', 'Заявка')}${STEPS.map(s => chip(secId(s), `${s.title.split(' ')[0]} ${e(s.ru)}`, active(p, s) ? gapsOf(p, s).length : 0)).join('')}
            ${chip('docs', '7. Документы', noDocs)}${chip('visa', 'Подача на визу', active(p, VISA) ? gapsOf(p, VISA).length : 0)}${chip('visadocs', 'Документы для визы')}${chip('notes', 'Заметки')}</nav>`;
    }

    const fileHtml = f => `<div class="flex flex-wrap items-center gap-2 text-sm">
        <button class="link text-left break-all" data-act="file-open" data-file="${f.id}">${e(f.file_name)}</button>
        <span class="${f.size_bytes > LIMIT ? 'text-error' : 'opacity-70'}">${kb(f.size_bytes)}</span>
        <button class="btn btn-ghost btn-xs" data-act="file-save" data-file="${f.id}">Скачать</button>
        <label class="btn btn-ghost btn-xs">Заменить<input type="file" class="hidden" data-replace="${f.id}" ${f.doc_type === 'photo' ? '' : 'multiple'} accept="${f.doc_type === 'photo' ? 'image/*' : 'image/*,application/pdf'}"></label>
        <button class="btn btn-ghost btn-xs text-error" data-act="file-del" data-file="${f.id}">Удалить</button></div>`;
    const uploadBtn = d => `<label class="btn btn-xs btn-outline">Загрузить<input type="file" class="hidden" data-upload="${d.type}" data-common="${d.common ? 1 : ''}" ${d.type === 'photo' ? '' : 'multiple'} accept="${d.type === 'photo' ? 'image/*' : 'image/*,application/pdf'}"></label>`;

    function docsHtml(p) {
        const no = DOCS.filter(d => !d.optional && !filesOf(p, d).length).length, now = editing(appOf(p.id)) && no > 0;
        return `<details id="sec-docs" class="bg-base-100 rounded-lg" ${isOpen('docs', now) ? 'open' : ''}>
            <summary class="p-4 cursor-pointer font-semibold">7. Upload Documents <span class="font-normal opacity-70">— документы в порядке портала</span>${no ? ` <span class="${now ? 'text-error' : 'opacity-70'} text-sm font-normal">${now ? '⚠ ' : ''}нет файлов: ${no}</span>` : ''}</summary>
            ${owed(p).length ? `<div class="mx-4 mb-2 flex flex-wrap items-center gap-2 text-sm text-error">⚠ ${e(owedText(p))}<button class="btn btn-xs btn-outline" data-act="files-msg" data-id="${p.id}">Скопировать сообщение</button></div>` : ''}
            <div class="px-4 pb-4 divide-y divide-base-200">${DOCS.map(d => {
                const list = filesOf(p, d);
                return `<div class="py-2 grid sm:grid-cols-[260px_minmax(0,1fr)_auto] gap-2 items-start">
                    <div><div class="font-medium text-sm">${d.n}. ${e(d.name)}</div><div class="text-xs opacity-70">${e(d.ru)}${d.common ? ' · общий для всех' : ''}</div></div>
                    <div>${list.map(fileHtml).join('') || (d.optional ? '' : '<span class="text-sm text-error">⚠ нет файла</span>')}</div>
                    ${d.common ? '<button class="btn btn-xs btn-ghost" data-act="tab" data-to="common">Данные ШРСК</button>' : uploadBtn(d)}</div>`;
            }).join('')}</div></details>`;
    }

    const visaDocsHtml = p => `<div id="sec-visadocs" class="bg-base-100 rounded-lg p-4"><div class="font-semibold">Документы для визы</div>${VISA_DOCS.map(d =>
        `<div class="py-2 grid sm:grid-cols-[260px_minmax(0,1fr)_auto] gap-2"><div class="text-sm">${d.ru}</div><div>${filesOf(p, d).map(fileHtml).join('') || `<span class="text-sm ${d.own && isWork(p) ? 'text-error' : 'opacity-70'}">${d.own && isWork(p) ? '⚠ ' : ''}нет файла</span>`}</div>${uploadBtn(d)}</div>`).join('')}</div>`;

    function appHtml(p) {
        const steps = stepsOf(p.id), a = steps.find(x => x.id === S.app) || steps[0], next = extOf(p);
        if (!a) return `<div id="sec-app" class="bg-base-100 rounded-lg p-4 flex flex-wrap items-center gap-3"><span>Регистрацию FRRO мы не оформляли.</span>
            <button class="btn btn-sm btn-primary" data-act="app-new" data-kind="registration">Начать регистрацию</button>
            ${next && [...DUE, 'later', 'over'].includes(next.state) ? `<button class="btn btn-sm btn-outline" data-act="ext-new">Начать продление ${next.next_no}</button>` : ''}</div>`;
        const opt = (list, cur) => list.map(([v, t]) => `<option value="${e(v)}" ${v === cur ? 'selected' : ''}>${e(t)}</option>`).join('');
        const canStart = next && [...DUE, 'later', 'over'].includes(next.state) && next.next_no <= 4;
        const papers = a.ext_no ? S.files.filter(f => f.application_id === a.id) : [];
        return `<div id="sec-app" class="bg-base-100 rounded-lg p-4" data-app-id="${a.id}">
            <div class="flex flex-wrap items-start gap-2 mb-3"><div class="vz-kinds vz-steps" role="tablist" aria-label="Регистрация и продления">${steps.map(x => `<button role="tab" class="${x === a ? 'vz-on' : ''}" aria-selected="${x === a}" data-act="step" data-app="${x.id}"><span class="block">${appName(x)}</span><span class="block text-xs font-normal">${STATUS[x.status].ru}</span></button>`).join('')}</div>
                ${canStart ? `<button class="btn btn-sm ${next.state === 'later' ? 'btn-ghost' : 'btn-primary'}" data-act="ext-new">+ Продление ${next.next_no}</button>` : ''}</div>
            <div class="flex flex-wrap items-center gap-3 mb-3"><h2 class="font-semibold">${a.ext_no ? `${appName(a)} из 4` : 'Регистрация FRRO'}</h2>
                <span class="badge ${STATUS[a.status].cls}">${STATUS[a.status].ru}</span>
                <span class="text-sm opacity-70">статус изменён ${dt(a.status_changed_at)} · портал проверяли ${dt(a.last_checked_at)}</span>
                ${waiting(a) ? `<button class="btn btn-xs btn-outline" data-act="same" data-app="${a.id}">Без изменений</button>` : ''}</div>
            <div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 text-sm">
                <label>Услуга<select class="select select-bordered select-sm w-full" data-app-field="service">${opt(SERVICES.map(s => [s, s]), a.service)}</select></label>
                <label>Статус<select class="select select-bordered select-sm w-full" data-app-field="status">${opt(Object.entries(STATUS).map(([k, s]) => [k, s.ru]), a.status)}</select></label>
                <label>Номер заявки<input class="input input-bordered input-sm w-full" data-app-field="portal_id" value="${e(a.portal_id)}"></label>
                <label>Подано<input type="date" class="input input-bordered input-sm w-full" data-app-field="submitted_on" value="${e(a.submitted_on)}"></label>
                <label>${a.ext_no ? 'Виза продлена до' : 'Выдано, действует до'}<input type="date" class="input input-bordered input-sm w-full" data-app-field="valid_until" value="${e(a.valid_until)}"></label>
                <label>Что просит портал<input class="input input-bordered input-sm w-full" data-app-field="remarks" value="${e(a.remarks)}"></label>
            </div>
            ${a.ext_no ? `<div class="mt-4 text-sm"><div class="flex flex-wrap items-center gap-2 mb-1"><b>Бумаги к продлению ${a.ext_no}</b><label class="btn btn-xs btn-outline">Загрузить<input type="file" class="hidden" data-upload="extension" data-for-app="${a.id}" multiple accept="image/*,application/pdf"></label></div>
                <p class="opacity-70 mb-1">Старая виза, прошлая регистрация и всё, что попросит портал. Паспорт, фото и бумаги ШРСК — ниже, они общие.</p>${papers.map(fileHtml).join('') || 'Пока ничего не загружено'}</div>` : ''}</div>`;
    }

    // Form III — главный источник паспорта и визы: пустое в анкете берём оттуда, недостающее там дополняем отсюда
    function fromForm3(vid) {
        const d = S.docs[vid] || {}, v = S.contacts[vid];
        if (!v) return {};
        return {
            surname: d.passport_surname, given_name: d.passport_given_name, passport_number: d.passport_number,
            passport_expiry: d.passport_expiry, visa_number: d.visa_number, visa_type: d.portal_visa_type, visa_subtype: d.portal_visa_subtype,
            visa_expiry: v.visa_expiry, birth_date: v.birth_date, email: v.email, in_mobile: v.indian_phone,
            gender: { male: 'Male', female: 'Female' }[v.gender]
        };
    }
    const F3_NAME = { surname: 'фамилия', given_name: 'имя', passport_number: 'номер паспорта', passport_expiry: 'срок паспорта', visa_number: 'номер визы', visa_expiry: 'срок визы', birth_date: 'дата рождения' };
    const F3_COL = { surname: 'passport_surname', given_name: 'passport_given_name', passport_number: 'passport_number', passport_expiry: 'passport_expiry', visa_number: 'visa_number' };
    // Чего нет в Form III, а здесь есть и записано правильно
    function toForm3(p) {
        const f = S.f3[p.vaishnava_id], out = {};
        if (!f) return out;
        Object.keys(F3_NAME).forEach(k => {
            const v = (p.data[k] || '').trim().toUpperCase(), clean = /number/.test(k) ? norm(v) : v;
            const ok = FIELD[k][3].date ? /^\d{4}-\d{2}-\d{2}$/.test(v) : /number/.test(k) ? /^[A-Z0-9]{8,10}$/.test(clean) : /^[A-Z][A-Z' -]*$/.test(v);
            if (v && !f[k] && ok) out[k] = clean;
        });
        return out;
    }
    async function putForm3(p) {
        const gaps = toForm3(p), doc = {}, man = {};
        Object.keys(gaps).forEach(k => { if (F3_COL[k]) doc[F3_COL[k]] = gaps[k]; else man[k] = gaps[k]; });
        const db = Layout.db, vid = p.vaishnava_id;
        for (const q of [Object.keys(doc).length && (() => db.from('vaishnava_documents').upsert({ vaishnava_id: vid, ...doc, updated_at: new Date().toISOString(), updated_by: window.currentUser?.vaishnava_id || null })),
            Object.keys(man).length && (() => db.from('vaishnavas').update(man).eq('id', vid))]) {
            const res = q && await q();
            if (res?.error) { Layout.handleError(res.error, 'Form III'); break; }
        }
        await load(); render();
    }
    const form3Diff = p => { const f = S.f3[p.vaishnava_id] || {}; return Object.keys(f).filter(k => f[k] && p.data[k] && norm(f[k]) !== norm(p.data[k]) && !['email', 'in_mobile', 'visa_type', 'visa_subtype'].includes(k)); };
    const norm = s => (s || '').toUpperCase().replace(/[\s-]/g, '');

    function contactHtml(p) {
        const v = S.contacts[p.vaishnava_id];
        if (!v) return `<div class="text-sm"><span class="text-error">⚠ Не связан с контактом</span> — паспорт и виза из Form III не подтянутся.
            <div class="flex flex-wrap gap-2 mt-1"><input id="visaContact" class="input input-bordered input-sm" placeholder="Имя контакта"><button class="btn btn-sm" data-act="contact-find">Найти</button></div>
            <div id="visaContactList" class="mt-1 flex flex-wrap gap-1"></div></div>`;
        const f = S.f3[p.vaishnava_id], gaps = Object.keys(toForm3(p));
        return `<div class="text-sm">Контакт: <a class="link" href="../vaishnavas/person.html?id=${v.id}">${e(Layout.getPersonName(v))}</a>
            <button class="btn btn-ghost btn-xs" data-act="contact-off">Отвязать</button>
            ${gaps.length ? `<div class="mt-1"><button class="btn btn-xs btn-outline h-auto py-1 text-left" data-act="form3-put">Дополнить Form III: ${gaps.map(k => F3_NAME[k]).join(', ')}</button></div>` : ''}
            ${form3Diff(p).map(k => `<div class="text-error mt-1">⚠ ${e(FIELD[k][1])}: здесь ${e(shown(k, p.data[k]))}, в Form III ${e(shown(k, f[k]))}</div>`).join('')}</div>`;
    }

    function cardHtml(p) {
        const t = twin(p);
        return `<button class="btn btn-ghost btn-sm mb-2" data-act="back">← К списку</button>
            ${t ? `<div class="alert alert-warning mb-4 text-sm"><span>⚠ Похоже, этот человек уже есть: <b>${e(latin(t))}</b>, добавлен ${dt(t.created_at)}.</span><button class="btn btn-sm" data-act="merge" data-into="${t.id}">Объединить</button></div>` : ''}
            <div class="bg-base-100 rounded-lg p-4 mb-4 grid md:grid-cols-2 gap-4">
                <div><h2 class="text-xl font-bold">${e(nameOf(p))}</h2><div class="opacity-70 mb-2">${nameOf(p) === latin(p) ? '' : e(latin(p))}</div>${p.form_at ? `<div class="text-sm mb-1">Анкета «${p.form_kind === 'visa' ? 'Виза' : 'FRRO'}» пришла ${dt(p.form_at)}</div>` : ''}${contactHtml(p)}</div>
                <div><div class="font-semibold mb-2">Вход в e-FRRO</div>
                    <div class="grid sm:grid-cols-2 gap-2 text-sm">
                        <label>Логин<span class="flex items-center gap-1"><input class="input input-bordered input-sm w-full" data-person-field="portal_login" value="${e(p.portal_login)}" autocomplete="off">${copyBtn('@login')}</span></label>
                        <label>Пароль<span class="flex items-center gap-1"><input type="password" class="input input-bordered input-sm w-full" id="visaPassword" placeholder="${p.portal_password_id ? 'сохранён' : 'не сохранён'}" autocomplete="new-password">${p.portal_password_id ? copyBtn('@password') : ''}</span></label>
                        <label>Почта для кодов<input class="input input-bordered input-sm w-full" data-person-field="portal_email" value="${e(p.portal_email)}"></label>
                        <label>Телефон для кодов<input class="input input-bordered input-sm w-full" data-person-field="portal_phone" value="${e(p.portal_phone)}"></label>
                    </div>
                    <button class="btn btn-sm btn-primary mt-3" data-act="login" data-id="${p.id}" ${p.portal_login && p.portal_password_id ? '' : 'disabled'}>Войти на портал</button>
                    <button class="btn btn-sm btn-outline mt-3" data-act="fill" data-id="${p.id}">Заполнить заявку</button></div>
            </div>
            ${navHtml(p)}<div class="space-y-4">${appHtml(p)}${STEPS.map(s => stepHtml(p, s)).join('')}${docsHtml(p)}${stepHtml(p, EXTRA)}${stepHtml(p, VISA)}${visaDocsHtml(p)}
                <div id="sec-notes" class="bg-base-100 rounded-lg p-4"><label class="font-semibold" for="visaNotes">Заметки</label>
                    <textarea id="visaNotes" class="textarea textarea-bordered w-full mt-1" rows="3" data-person-field="notes">${e(p.notes)}</textarea></div>
                <button class="btn btn-ghost btn-sm text-error" data-act="person-del">Удалить человека из раздела</button></div>`;
    }

    // ==================== СРОКИ (952) ====================
    const day = v => v ? v.split('-').reverse().join('.') : '—';
    const left = v => Math.round((DateUtils.parseDate(v) - DateUtils.parseDate(today())) / 86400000);
    const WHY = { visa: 'конец визы', 90: '90-й день', 180: '180 дней за год' };
    const dayBefore = v => { const x = DateUtils.parseDate(v); x.setDate(x.getDate() - 1); return DateUtils.toISO(x); };
    // Въезд не записан — считаем от заезда к нам, настоящий предел может быть только раньше
    const guess = r => r.tourist && !r.entry_exact && r.limit_why !== 'visa';

    const fromWhat = r => r.entry_src === 'told' ? `Со слов (въезд ${day(r.entry_on)})` : `По заселению ${day(r.entry_on)}`;
    const flyOn = r => r.flight_on || r.check_out;
    // Уже сказал, что поедет на визаран или продлит: тревога за 14 дней, а не за 30 (968). Срок сменился — отметка погасла
    const PLANS = { run: 'Будет делать визаран', extend: 'Будет продлевать визу' };
    const planOf = r => { const w = r?.limit_on && S.plans[r.vaishnava_id]; return w && Math.abs(DateUtils.parseDate(r.limit_on) - DateUtils.parseDate(w.limit_on)) / 86400000 < 45 ? w.kind : null; };
    const remindOn = r => { const x = DateUtils.parseDate(r.limit_on); x.setDate(x.getDate() - 14); return DateUtils.toISO(x); };
    const planText = r => `${PLANS[planOf(r)]}${left(r.limit_on) > 14 && !r.issues.includes('no_entry') ? `, напомним ${day(remindOn(r))}` : ''}`;
    const runText = r => `Визаран: вылет ${day(r.away_since || r.flight_on)}, прилёт ${day(r.return_on)}`;
    const canPlan = r => r?.limit_on && left(r.limit_on) > 14 && !planOf(r);
    const label = (r, i) => i === 'away' && r.return_on ? runText(r) : i === 'visa_soon' ? (left(r.limit_on) <= 14 ? 'Осталось 2 недели или меньше' : 'Осталось меньше месяца') : ISSUES[i][0];

    function dateLines(r) {
        const has = i => r.issues.includes(i), lines = [], tour = r.limit_why !== 'visa';
        if (has('visa_over') && guess(r)) lines.push(`• по туристической визе можно быть в Индии до 90 дней подряд. Живёте у нас с ${day(r.entry_on)}, это уже больше. Напишите мне, пожалуйста, сегодня, выезжали ли вы из Индии`);
        else if (has('visa_over')) lines.push(`• ${tour ? 'срок пребывания по туристической визе' : 'срок вашей визы'} закончился ${day(r.limit_on)}. Напишите мне, пожалуйста, сегодня`);
        else if (['visa_soon', 'stay_over', 'flight_over'].some(has)) {
            lines.push(!tour ? `• ваша виза действует до ${day(r.limit_on)}`
                : guess(r) ? `• по туристической визе можно быть в Индии до 90 дней подряд, считая от штампа о въезде. Если считать от приезда к нам, последний день — ${day(r.limit_on)}, но точный срок покажет только штамп`
                : r.limit_why === '90' ? `• по туристической визе можно быть в Индии до 90 дней подряд. Ваш 90-й день — ${day(r.limit_on)}, выезжать лучше не позже ${day(dayBefore(r.limit_on))}`
                : `• по туристической визе можно быть в Индии до 180 дней за календарный год. Ваш последний день — ${day(r.limit_on)}`);
        }
        if (has('stay_over')) lines.push(`• выезд у нас записан на ${day(r.check_out)}, это позже`);
        if (has('flight_over')) lines.push(`• билет записан на ${day(r.flight_on || r.check_out)}, это позже`);
        if (has('no_ticket')) lines.push('• обратного билета у нас не записано. Пришлите, пожалуйста, дату и рейс');
        if (has('no_entry')) lines.push('• пришлите, пожалуйста, фото страницы паспорта с последним штампом о въезде в Индию. Лучше как файл: так дата читается');
        if (has('fly_soon')) lines.push(`• напоминаем: ваш вылет ${day(flyOn(r))}. Проверьте, пожалуйста, билет и документы`);
        if (has('run_back')) lines.push('• как только вернётесь с визарана, пришлите, пожалуйста, фото страницы паспорта с новым штампом о въезде в Индию: на Form III у нас всего 24 часа');
        else if (r.return_on) lines.push(`• визаран: вылет ${day(r.away_since || r.flight_on)}, прилёт ${day(r.return_on)}. Сразу после прилёта пришлите, пожалуйста, фото нового штампа о въезде: на Form III у нас всего 24 часа. Если даты изменятся, напишите мне`);
        if (has('passport_over')) lines.push(`• загранпаспорт закончился ${day(r.passport_expiry)}`);
        if (has('passport_year')) lines.push(`• загранпаспорт действует до ${day(r.passport_expiry)}, осталось меньше года. Его пора менять`);
        const photo = [has('no_passport') && 'загранпаспорта', (has('no_visa') || has('no_type')) && 'визы'].filter(Boolean);
        if (photo.length) lines.push(`• пришлите, пожалуйста, фото ${photo.join(' и ')}${has('no_visa') ? ': нужно видеть, до какого числа действует виза' : ''}`);
        return lines;
    }

    function dateMessage(r) {
        const plan = !r.issues.includes('visa_over') && r.issues.some(i => ['visa_soon', 'stay_over', 'flight_over'].includes(i));
        return `Харе Кришна! Примите, пожалуйста, мои поклоны.\n\n🛂 Сроки документов\n${dateLines(r).join('\n')}${plan ? '\n\nНапишите, пожалуйста, что вы планируете.' : ''}`;
    }

    // Въезды в Индию и обратный билет (953)
    // Отказ: причина и что нужно → старая заявка в истории, новая сама в «Ещё не подано» (ВГ 23.12)
    function openReject(id) {
        const a = S.apps.find(x => x.id === id), d = $('visaReject'), err = $('visaRejectErr');
        $('visaRejectWho').textContent = nameOf(person(a.person_id));
        ['Reason', 'Needs', 'Wait'].forEach(k => { $('visaReject' + k).value = ''; });
        err.textContent = '';
        d.onclose = () => render();   // закрыли без записи — выпадашка вернётся к прежнему статусу
        $('visaRejectSave').onclick = async () => {
            const reason = $('visaRejectReason').value.trim(), btn = $('visaRejectSave');
            if (!reason) { err.textContent = 'Напишите причину отказа.'; $('visaRejectReason').focus(); return; }
            btn.disabled = true;
            const { error } = await Layout.db.rpc('visa_reject', { p_app: id, p_reason: reason, p_needs: $('visaRejectNeeds').value, p_wait: $('visaRejectWait').value || null });
            btn.disabled = false;
            if (error) { Layout.handleError(error, 'Отказ'); return; }
            await load(); d.close();
            Layout.showNotification('Отказ в истории, человек в «Ещё не подано»', 'success');
        };
        d.showModal();
    }

    // Когда подали: портал показывает дату в заявке. Номер обычно начинается с неё же, поэтому подсказываем (ВГ 23.12)
    function askSubmitted(a) {
        const d = $('visaSubmitted'), inp = $('visaSubmittedOn'), err = $('visaSubmittedErr'), m = (a.portal_id || '').match(/^(\d\d)(\d\d)(\d\d)/);
        const iso = m ? isoDate(`${m[1]}.${m[2]}.20${m[3]}`) : '', hint = /^\d{4}-/.test(iso) && iso <= today() ? iso : '';
        $('visaSubmittedWho').textContent = nameOf(person(a.person_id));
        inp.value = hint; inp.max = today(); err.textContent = '';
        $('visaSubmittedHint').textContent = hint ? `Дата взята из номера заявки ${a.portal_id}. Сверьте с порталом.` : 'Дата есть в заявке на портале.';
        $('visaSubmittedSave').onclick = async () => {
            if (!inp.value || inp.value > today()) { err.textContent = 'Укажите дату подачи, не позже сегодняшней.'; return; }
            if (await save('visa_applications', a.id, { submitted_on: inp.value })) { d.close(); render(); Layout.showNotification('Дата подачи записана', 'success'); }
        };
        d.showModal();
    }
    const needSubmitted = id => { const a = S.apps.find(x => x.id === id); if (waiting(a) && !a.submitted_on) askSubmitted(a); };

    async function openTrips(vid) {
        const r = S.dates.find(x => x.vaishnava_id === vid);
        const { data, error } = await Layout.db.from('visa_trips').select('*').eq('vaishnava_id', vid).order('entered_on');
        if (error) { Layout.handleError(error, 'Въезды'); return; }
        const f3 = S.f3[vid] || {}, mainVisa = `${f3.visa_type || ''} ${f3.visa_subtype || ''}`.trim();
        const d = $('visaTrips'), cell = (t, k, label) => `<label class="form-control"><span class="label-text text-sm mb-1">${label}</span>
            <input type="date" class="input input-bordered input-sm w-full" data-trip="${k}" value="${t[k] || ''}"></label>`;
        $('visaTripsVisa').value = r?.visa_expiry || f3.visa_expiry || S.people.find(x => x.vaishnava_id === vid)?.data.visa_expiry || '';
        $('visaTripsVisaReq').hidden = !r?.tourist;
        $('visaTripsWho').textContent = whoFull(vid, r?.who || nameOf(S.people.find(x => x.vaishnava_id === vid)));
        $('visaTripsRows').innerHTML = [...data, {}].map((t, i) => `<div class="border border-base-300 rounded-lg p-3" data-trip-id="${t.id || ''}" data-src="${t.entry_src || ''}" data-was="${t.entered_on || ''}" data-run="${t.return_on ? t.ticket_on : ''}">
            ${t.entry_src === 'guess' ? '<div class="text-sm text-warning mb-2">⚠ Дата взята по заселению. Впишите дату со штампа.</div>' : ''}
            ${t.id ? '' : `<div class="text-sm font-medium mb-2">${i ? 'Новый въезд' : 'Последний въезд'}</div>`}
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">${cell(t, 'entered_on', 'Въехал в Индию')}${t.return_on ? `<div class="text-sm self-center">Визаран: вылет ${day(t.ticket_on)}, прилёт ${day(t.return_on)}. Менять кнопкой «Визаран»</div>` : cell(t, 'ticket_on', 'Билет из Индии на')}${cell(t, 'left_on', 'Уже выехал из Индии')}${/tourist|e-?tv/i.test(mainVisa) ? '' : `<label class="form-control sm:col-span-3"><span class="label-text text-sm mb-1">По какой визе поставили штамп</span>
                <select class="select select-bordered select-sm w-full" data-trip="visa_kind"><option value="">по визе из Form III${mainVisa ? ` (${e(mainVisa)})` : ''}</option><option value="tourist" ${t.visa_kind === 'tourist' ? 'selected' : ''}>по туристической</option></select></label>`}
                <label class="flex items-center gap-2 text-sm sm:col-span-3 cursor-pointer"><input type="checkbox" class="checkbox checkbox-sm" data-trip-stamp ${t.entry_src === 'stamp' ? 'checked' : ''}>Дата прочитана со штампа в паспорте. Без галочки — со слов, срок останется неточным</label></div>
            ${t.id ? `<button type="button" class="btn btn-xs btn-ghost text-error mt-2" data-trip-del>Удалить въезд</button>` : ''}</div>`).join('');
        $('visaTripsErr').textContent = '';
        $('visaTripsRows').onclick = ev => {
            const box = ev.target.closest('[data-trip-del]')?.closest('[data-trip-id]');
            if (box) { box.dataset.del = '1'; box.hidden = true; }
        };
        $('visaTripsSave').onclick = () => saveTrips(vid);
        d.showModal();
    }

    // Билет можно записать и без штампа: въезд тогда — по заселению, до штампа срок неточный (968)
    async function openTicket(vid) {
        const r = S.dates.find(x => x.vaishnava_id === vid), d = $('visaTicket'), inp = $('visaTicketOn'), err = $('visaTicketErr');
        $('visaTicketWho').textContent = whoFull(r.vaishnava_id, r.who);
        inp.value = r.flight_on || ''; inp.min = today(); err.textContent = '';
        const hint = () => { $('visaTicketHint').textContent = inp.value > r.limit_on ? `Это позже крайнего дня ${day(r.limit_on)}: человек останется в «Срочно», когда подойдёт срок.` : r.issues.includes('no_entry') ? 'Штампа ещё нет, поэтому человек пока останется с отметкой «нет штампа».' : ''; };
        inp.oninput = hint; hint();
        $('visaTicketSave').onclick = async () => {
            if (!inp.value || inp.value < today()) { err.textContent = 'Укажите дату вылета, не раньше сегодняшней.'; return; }
            if (await setTicket(r, inp.value)) { d.close(); await load(); render(); Layout.showNotification(`Билет записан. Напомним за 3 дня до ${day(inp.value)}`, 'success'); }
        };
        d.showModal();
    }
    // Визаран (993): вылет и прилёт одним окном; прасад на эти дни снимает база. Билетов ещё нет — остаётся только отметка
    async function openRun(vid) {
        const r = S.dates.find(x => x.vaishnava_id === vid), d = $('visaRun'), out = $('visaRunOut'), back = $('visaRunBack'), err = $('visaRunErr'), was = r.away_since || r.flight_on, db = Layout.db;
        const bf = $('visaRunBreakfast'), lu = $('visaRunLunch'), del = $('visaRunDel');
        out.value = was || ''; back.value = r.return_on || ''; err.textContent = ''; bf.checked = lu.checked = true;
        $('visaRunWho').textContent = whoFull(r.vaishnava_id, r.who);
        del.hidden = !r.return_on;
        if (r.return_on) {   // прежний выбор приёмов в дни вылета и прилёта
            const { data, error } = await db.from('resident_meal_skips').select('d, breakfast, lunch, residents!inner(vaishnava_id)').eq('residents.vaishnava_id', vid).in('d', [was, r.return_on]);
            if (error) { Layout.handleError(error, 'Визаран'); return; }
            bf.checked = !data.some(x => x.d === was && x.breakfast); lu.checked = !data.some(x => x.d === r.return_on && x.lunch);
        }
        const hint = () => {
            const w = [];
            if (r.limit_on && !r.away_since && out.value > r.limit_on) w.push(guess(r) ? `Вылет позже ${day(r.limit_on)}, это 90-й день по заселению. Срочно проверьте штамп о въезде.` : `Вылет позже крайнего дня ${day(r.limit_on)}: будет просрочка.`);
            else if (out.value && guess(r) && !r.away_since) w.push('Штампа о въезде нет: настоящий крайний день может быть раньше, проверьте.');
            if (back.value && r.visa_expiry && back.value > r.visa_expiry) w.push(`Виза закончится ${day(r.visa_expiry)}, до прилёта: для въезда нужна новая.`);
            else if (back.value && !r.visa_expiry) w.push('Срок визы не внесён: убедитесь, что по ней можно въехать ещё раз.');
            if (back.value && r.check_out && back.value > r.check_out) w.push(`По шахматке выезжает ${day(r.check_out)}, это раньше прилёта.`);
            $('visaRunHint').innerHTML = w.map(t => `<span class="block">⚠ ${e(t)}</span>`).join('');
        };
        out.oninput = () => { back.min = out.value; hint(); }; back.oninput = hint; back.min = out.value; hint();
        const save = async drop => {
            err.textContent = '';
            const o = out.value, b = back.value, btns = [$('visaRunSave'), del];
            if (!drop && !!o !== !!b) { err.textContent = 'Укажите обе даты: вылет и прилёт. Если билетов ещё нет, оставьте обе пустыми.'; return; }
            if (!drop && !o && r.return_on) { err.textContent = 'Чтобы убрать даты, нажмите «Визарана не будет».'; return; }
            if (o && b < o) { err.textContent = 'Прилёт раньше вылета.'; return; }
            btns.forEach(x => { x.disabled = true; });
            let res;
            if (drop || o) res = await db.rpc('visa_run_set', { p_vaishnava_id: vid, p_out: drop ? null : o, p_back: drop ? null : b, p_breakfast: bf.checked, p_lunch: lu.checked });
            else if (!r.limit_on) res = { error: { message: 'Крайний день неизвестен: впишите въезд или срок визы' } };
            else { res = await db.from('visa_plans').delete().eq('vaishnava_id', vid); if (!res.error) res = await db.from('visa_plans').insert({ vaishnava_id: vid, kind: 'run', limit_on: r.limit_on }); }
            btns.forEach(x => { x.disabled = false; });
            if (res.error) { err.textContent = res.error.message; return; }
            d.close(); await load(); render();
            Layout.showNotification(drop ? 'Визаран убран, питание на эти дни вернулось' : !o ? 'Отмечено: будет делать визаран. Появятся билеты — впишите даты'
                : res.data ? 'Визаран записан, прасад на эти дни снят' : 'Визаран записан. Прасад не снимали: проживания у нас на эти дни нет', 'success');
        };
        $('visaRunSave').onclick = () => save(false);
        del.onclick = () => save(true);
        d.showModal();
    }
    const openTrip = async vid => { const { data, error } = await Layout.db.from('visa_trips').select('*').eq('vaishnava_id', vid).order('entered_on', { ascending: false }); if (error) throw error; return data.find(t => !t.left_on || t.left_on >= today()); };
    async function setTicket(r, on) {
        try {
            const t = await openTrip(r.vaishnava_id), db = Layout.db.from('visa_trips');
            const { error } = t ? await db.update({ ticket_on: on }).eq('id', t.id) : await db.insert({ vaishnava_id: r.vaishnava_id, entered_on: r.entry_on, entry_src: r.entry_src, ticket_on: on });
            if (error) throw error;
            return true;
        } catch (error) { Layout.handleError(error, 'Билет'); return false; }
    }
    // После даты билета: улетел — въезд закрыт, ждём новый штамп; не улетел — билета нет, срок считается дальше
    async function flown(vid, yes) {
        try {
            const t = await openTrip(vid);
            const { error } = await Layout.db.from('visa_trips').update(yes ? { left_on: t.ticket_on } : { ticket_on: null }).eq('id', t.id);
            if (error) throw error;
            if (yes) { const del = await Layout.db.from('visa_plans').delete().eq('vaishnava_id', vid); if (del.error) throw del.error; }
        } catch (error) { Layout.handleError(error, 'Вылет'); return; }
        await load(); render(); Layout.showNotification(yes ? 'Записано: улетел. Вернётся — впишите новый штамп' : 'Билет снят, срок считаем дальше', 'success');
    }

    async function saveTrips(vid) {
        const err = m => { $('visaTripsErr').textContent = m; }, del = [], rows = [], runs = new Map(), r = S.dates.find(x => x.vaishnava_id === vid), visa = $('visaTripsVisa').value;
        for (const box of $('visaTripsRows').querySelectorAll('[data-trip-id]')) {
            if (box.dataset.del) { del.push(box.dataset.tripId); continue; }
            const t = { vaishnava_id: vid };
            box.querySelectorAll('[data-trip]').forEach(i => { t[i.dataset.trip] = i.value || null; });
            t.entry_src = box.querySelector('[data-trip-stamp]').checked ? 'stamp' : box.dataset.src === 'guess' && box.dataset.was === t.entered_on ? 'guess' : 'told';
            if (box.dataset.tripId) t.id = box.dataset.tripId;
            else if (!t.entered_on && !t.left_on && !t.ticket_on) continue;
            if (!t.entered_on) return err('Укажите дату въезда в Индию.');
            if (t.entered_on > today()) return err('Дата въезда ещё не наступила.');
            if (t.left_on && t.left_on < t.entered_on) return err('Выезд раньше въезда.');
            if (t.ticket_on && t.ticket_on < t.entered_on) return err('Билет раньше въезда.');
            rows.push(t);
            if (box.dataset.run) runs.set(t, box.dataset.run);
        }
        rows.sort((a, b) => a.entered_on.localeCompare(b.entered_on));
        rows.forEach((t, i) => { if (rows[i + 1] && !t.left_on && runs.get(t) <= rows[i + 1].entered_on) t.left_on = runs.get(t); });   // вернулся с визарана
        if (rows.some((t, i) => i && (t.entered_on === rows[i - 1].entered_on || !rows[i - 1].left_on || rows[i - 1].left_on > t.entered_on)))
            return err('Въезды пересекаются: у прежнего въезда укажите, когда человек выехал.');
        // Срок визы у туриста обязателен: виза может закончиться раньше 90 дней (ВГ 23.12)
        if (r?.tourist && !visa) { $('visaTripsVisa').focus(); return err('Укажите, до какого числа действует виза.'); }
        if (visa && rows.some(t => t.entered_on > visa && !t.visa_kind)) return err('Виза закончилась раньше въезда: проверьте даты.');
        const db = Layout.db, btn = $('visaTripsSave'); btn.disabled = true;
        const res = [], p = S.people.find(x => x.vaishnava_id === vid);
        if (visa && visa !== (r?.visa_expiry || S.f3[vid]?.visa_expiry || p?.data.visa_expiry)) {
            res.push(await db.from('vaishnavas').update({ visa_expiry: visa }).eq('id', vid));
            if (p?.data.visa_expiry) res.push(await db.from('visa_people').update({ data: { ...p.data, visa_expiry: visa } }).eq('id', p.id));
        }
        if (del.length) res.push(await db.from('visa_trips').delete().in('id', del));
        for (const { id, ...t } of rows) res.push(id ? await db.from('visa_trips').update(t).eq('id', id) : await db.from('visa_trips').insert(t));
        btn.disabled = false;
        const bad = res.find(x => x.error);
        if (bad) { Layout.handleError(bad.error, 'Въезды'); return; }
        $('visaTrips').close(); await load(); render(); Layout.showNotification('Сохранено', 'success');
    }

    // ==================== АНКЕТЫ ПО ССЫЛКЕ (951) ====================
    const formUrl = kind => `${location.origin}/visa-form.html?f=${kind === 'visa' ? 'visa' : 'frro'}#${S.defaults.form_code}`;
    const formMessage = kind => kind === 'visa' ? `Харе Кришна! Примите, пожалуйста, мои поклоны.

📝 ${FORMS.visa.title}
Заполните, пожалуйста, анкету по ссылке и нажмите «Отправить»:
${formUrl(kind)}

📎 Подготовьте заранее
• загранпаспорт и внутренний паспорт
• квадратное фото на белом фоне, не старше месяца
• диплом, приглашение и контракт, если они уже есть

Пишите латинскими буквами, как в загранпаспорте.` : `Харе Кришна! Примите, пожалуйста, мои поклоны.

Чтобы зарегистрировать вас в FRRO по вашей визе, нам нужна ваша помощь. На подачу без штрафа даётся всего 14 дней со дня въезда в Индию, поэтому не откладывайте, пожалуйста.

1️⃣ Передайте паспорт в первый же день по приезде
Как только приедете, первым делом принесите Ванамали Гопалу загранпаспорт с визой и штампом въезда. Он нужен, чтобы оформить форму C и подать вас на регистрацию.

2️⃣ Зарегистрируйтесь на сайте e-FRRO
${REGISTER}
• впишите свою почту, индийский номер не обязателен
• введите код, который пришлёт сайт
• придумайте пароль и запишите его. Логин придумывать не нужно, это ваша почта
Если вы уже регистрировались там раньше, этот шаг не нужен.

3️⃣ Заполните нашу анкету и нажмите «Отправить»
${formUrl(kind)}
• пишите латинскими буквами, как в загранпаспорте
• в конце впишите логин (вашу почту) и пароль от e-FRRO
• приложите фото анфас на светлом фоне, если не присылали его с анкетой на визу

Саму заявку на сайте e-FRRO заполнять не нужно, это сделаем мы.`;

    // Пришедшие анкеты, новые сверху (ВГ 23.12: не видел, куда они попадают)
    function receivedHtml() {
        const list = S.people.filter(p => p.form_at).sort((a, b) => b.form_at.localeCompare(a.form_at));
        return `<h2 class="font-semibold mt-6 mb-2">Пришли анкеты <span class="opacity-60">${list.length}</span></h2>
            <div class="bg-base-100 rounded-lg divide-y divide-base-200 max-w-3xl">${list.map(p => `<button class="w-full text-left p-3 flex flex-wrap items-center gap-x-4 gap-y-1 hover:bg-base-200" data-act="open" data-id="${p.id}">
                <span class="flex-1 min-w-[200px] font-medium">${e(nameOf(p))} <span class="font-normal text-sm opacity-70">${nameOf(p) === latin(p) ? '' : e(latin(p))}</span>${p.form_seen ? '' : ' <span class="badge badge-primary badge-sm">новая анкета</span>'}</span>
                <span class="text-sm">${p.form_kind === 'visa' ? 'Виза' : 'FRRO'}</span><span class="text-sm opacity-80">${dt(p.form_at)}</span></button>`).join('')
            || '<div class="p-4 text-sm">Пока никто не отправил анкету.</div>'}</div>`;
    }

    function formsHtml() {
        return linksHtml() + receivedHtml();
    }

    function linksHtml() {
        if (!S.defaults.form_code) return `<div class="bg-base-100 rounded-lg p-4 max-w-3xl"><p class="mb-3">Приём анкет закрыт: ссылок ещё нет.</p>
            <button class="btn btn-primary btn-sm" data-act="form-code">Создать ссылки</button></div>`;
        return `<div class="space-y-4 max-w-3xl">${['visa', 'registration'].map((kind, i) => `<div class="bg-base-100 rounded-lg p-4">
                <h2 class="font-semibold mb-2">${i + 1}. ${e(FORMS[kind].title)}</h2>
                <input class="input input-bordered input-sm w-full mb-2" readonly value="${e(formUrl(kind))}" aria-label="Ссылка">
                <div class="flex flex-wrap gap-2"><button class="btn btn-primary btn-sm" data-act="form-link" data-kind="${kind}">Скопировать ссылку</button>
                    <button class="btn btn-sm" data-act="form-msg" data-kind="${kind}">Скопировать сообщение</button>
                    <a class="btn btn-sm btn-ghost" href="${e(formUrl(kind))}" target="_blank" rel="noopener">Посмотреть</a></div></div>`).join('')}
            <div class="text-sm opacity-80">Ссылка одна для всех. Человек заполняет и отправляет, анкета появляется в списке ниже и в «Людях» с пометкой «новая анкета». Чужие данные по ссылке не видны.
                <button class="btn btn-xs btn-ghost" data-act="form-code">Заменить ссылки</button></div></div>`;
    }

    // ==================== ДАННЫЕ ШРСК ====================
    function commonHtml() {
        const keys = ALL.filter(f => f[0] in S.defaults);
        return `<div class="bg-base-100 rounded-lg p-4 mb-4"><h2 class="font-semibold">Общие документы</h2>
                <p class="text-sm opacity-70 mb-2">Загружаются один раз, видны в карточке каждого. Файл больше 1 МБ сожмётся сам.</p>
                <div class="divide-y divide-base-200">${COMMON.map(d => `<div class="py-2 grid sm:grid-cols-[260px_minmax(0,1fr)_auto] gap-2">
                    <div class="text-sm"><div class="font-medium">${e(d.ru)}</div><div class="text-xs opacity-70">${DOCS.filter(x => x.type === d.type).map(x => e(x.name)).join(', ')}</div></div>
                    <div>${S.files.filter(f => !f.person_id && f.doc_type === d.type).map(fileHtml).join('') || '<span class="text-sm text-error">⚠ нет файла</span>'}</div>${uploadBtn(d)}</div>`).join('')}</div></div>
            <div class="bg-base-100 rounded-lg p-4 mb-4"><h2 class="font-semibold">Стандартные ответы</h2>
                <p class="text-sm opacity-70 mb-3">Подставляются всем, у кого поле пустое. Исправление здесь сразу действует для всех. Названия — как на портале, снизу перевод.</p>
                ${Object.entries({ 'Адрес и телефон ШРСК': k => /^(in_|frro_)/.test(k), 'Организация': k => /^org_/.test(k), 'Ответы на вопросы портала': k => !/^(in_|frro_|org_)/.test(k) }).map(([t, test]) => `<h3 class="font-medium mt-4 mb-2">${t}</h3>
                <div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-3">${keys.filter(f => test(f[0])).map(([k, label, ru]) => `<div>
                    <label class="text-sm font-medium" for="vd_${k}">${e(label)}</label>
                    <div class="flex items-center gap-1"><input id="vd_${k}" data-default="${k}" class="input input-bordered input-sm w-full" value="${e(S.defaults[k])}">${copyBtn('=' + k)}</div>
                    ${ru ? `<div class="text-xs opacity-70">${e(ru)}</div>` : ''}</div>`).join('')}</div>`).join('')}</div>
            <div class="bg-base-100 rounded-lg p-4 flex flex-wrap items-center gap-2"><h2 class="font-semibold w-full">Нужно редко</h2>
                <button class="btn btn-sm btn-outline" data-tab="bookmark">Закладка для входа на портал</button><button class="btn btn-sm btn-outline" data-tab="import">Импорт из Google-таблицы</button></div>`;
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
        let added = 0, linked = 0, failed = 0, logins = 0;
        const setPassword = async (id, pw) => { const res = pw && await db.rpc('visa_set_password', { p_person: id, p_password: pw }); if (res?.error) { failed++; console.error('Импорт визы, пароль:', res.error.message); } };
        const skipped = [];
        for (const r of S.imp.rows) {
            const data = rowData(r);
            const byPass = docs.filter(d => d.passport_number && norm(d.passport_number) === norm(data.passport_number));
            const byName = docs.filter(d => norm(d.passport_surname) === norm(data.surname) && norm(d.passport_given_name) === norm(data.given_name));
            const hit = byPass.length === 1 ? byPass[0] : byName.length === 1 ? byName[0] : null;
            const vid = hit && !taken.has(hit.vaishnava_id) ? hit.vaishnava_id : null;
            const cell = k => k in map ? (r[map[k]] || '').trim() || null : null;
            if (have.has(key(data))) {   // уже есть: дополняем только пустые логин и пароль
                const old = S.people.find(p => key(p.data) === key(data));
                if (old && cell('login') && (!old.portal_login || !old.portal_password_id)) {
                    const up = await db.from('visa_people').update({ portal_login: old.portal_login || cell('login'), portal_phone: old.portal_phone || cell('phone') }).eq('id', old.id);
                    if (up.error) { failed++; continue; }
                    await setPassword(old.id, cell('password')); logins++;
                } else skipped.push(`${data.surname} ${data.given_name}`);
                continue;
            }
            const ins = await db.from('visa_people').insert({ data, vaishnava_id: vid, portal_login: cell('login'),
                portal_phone: cell('phone'), portal_email: data.email || null, notes: cell('notes') }).select('id').single();
            if (ins.error) { failed++; console.error('Импорт визы:', ins.error.message); continue; }
            have.add(key(data)); added++;
            if (vid) { taken.add(vid); linked++; }
            await setPassword(ins.data.id, cell('password'));
        }
        S.imp = null; S.tab = 'list';
        await load(); render();
        Layout.showNotification(`Новых: ${added}, дополнено логинов: ${logins}` + (skipped.length ? `, уже были: ${skipped.join(', ')}` : '') + (failed ? `, ошибок: ${failed}` : ''), failed ? 'error' : 'success');
    }

    // ==================== ВХОД НА ПОРТАЛ ====================
    // Сама закладка — в visas-portal.js. Кнопки кладут в буфер вход и данные анкеты (одна закладка на всё, ВГ 23.12)
    // Стандартные ответы про трудовую визу людям с другой визой не подставляем
    function portalPack(p) {
        const a = stepsOf(p.id).find(x => x.id === S.app) || appOf(p.id), data = {};
        STEPS.forEach(s => s.fields.forEach(([k]) => { const v = val(p, k); if (v) data[k] = v; }));
        const work = /EMPLOY/i.test(data.visa_type || '');
        ['purpose', 'visa_endorsement', 'q1'].forEach(k => { if (!work && !(p.data[k] || '').trim()) delete data[k]; });
        if (a?.ext_no) { delete data.q1; if (!p.data.reg_current) delete data.reg_current; }
        data.accompany = data.accompanying ? 'Yes' : p.frro_form_at ? 'No' : '';
        return { srsk_efrro: 1, who: nameOf(p), service: a?.service || 'Registration', data };
    }

    async function fillPortal(p) {
        const pack = portalPack(p), miss = STEPS.reduce((n, s) => n + s.fields.filter(f => f[3].req && !pack.data[f[0]]).length, 0);
        await copy(JSON.stringify(pack), `Анкета скопирована${miss ? `, не хватает полей: ${miss}` : ''}. Откройте заявку на портале и нажмите закладку «ШРСК → e-FRRO»`);
    }

    function bookmarkHtml() {
        return `<div class="bg-base-100 rounded-lg p-4 max-w-3xl space-y-3"><h2 class="font-semibold">Закладка для портала</h2>
            <a class="btn btn-primary" href="${e(VisaPortal.href())}" title="Перетащите на панель закладок">ШРСК → e-FRRO</a>
            <p class="text-sm">Один раз перетащите эту кнопку на панель закладок. Старую «ШРСК → вход e-FRRO» удалите: новая умеет и вход, и заявку.</p>
            <h3 class="font-semibold">Вход</h3>
            <ol class="list-decimal ml-5 text-sm space-y-1"><li>У человека нажмите «Войти на портал» — откроется портал.</li>
                <li>На портале нажмите закладку. Если браузер спросит про вставку, разрешите.</li>
                <li>Логин и пароль впишутся сами. Капчу или код введите и войдите.</li>
                <li>Посмотрели статус — в ШРСК нажмите «Без изменений» или выберите новый статус.</li></ol>
            <h3 class="font-semibold">Заполнить заявку</h3>
            <ol class="list-decimal ml-5 text-sm space-y-1"><li>Вошли кнопкой «Войти на портал» — анкета уже с вами. Вошли сами — в карточке человека нажмите «Заполнить заявку».</li>
                <li>На портале откройте новую заявку или черновик и нажмите закладку: заполнится открытый шаг.</li>
                <li>Справа появится список: что сделать самим и чего ждёт портал. Сверьте и нажмите «Save &amp; Continue».</li>
                <li>На следующем шаге нажмите закладку ещё раз. Документы, оплата и отправка — вы.</li></ol>
            <p class="text-sm opacity-70">Под другим человеком входите после выхода из предыдущего кабинета.</p></div>`;
    }

    async function addCheck(app, kind) {
        const { error } = await Layout.db.from('visa_checks').insert({ application_id: app, kind });
        if (error) Layout.handleError(error, 'Проверка портала');
        return !error;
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

    // Сначала буфер, потом портал: пока впереди новая вкладка, копировать отсюда браузер не даёт (ВГ 23.12)
    async function login(p) {
        const pw = await getPassword(p);
        if (!pw) { Layout.showNotification('Пароль не сохранён', 'error'); return; }
        if (!await copy(JSON.stringify({ ...portalPack(p), login: p.portal_login, password: pw }), 'На портале нажмите закладку «ШРСК → e-FRRO»')) return;
        const w = window.open(PORTAL, '_blank');
        if (!w) { Layout.showNotification('Браузер не открыл портал: разрешите всплывающие окна для in.rupaseva.com', 'error'); return; }
        w.opener = null;
        const a = appOf(p.id);
        if (waiting(a) && await addCheck(a.id, 'visit')) { await load(); render(); }
    }

    // ==================== ФАЙЛЫ ====================
    function freeName(p, type, ext, n = 1) {
        const data = p && Object.fromEntries(['surname', 'given_name'].map(k => [k, val(p, k)]));
        while (S.files.some(f => f.file_name === fileName(data, type, ext, n))) n++;
        return fileName(data, type, ext, n);
    }
    async function store(personId, blob, ext) {
        const path = `${personId || 'common'}/${crypto.randomUUID()}.${ext}`;
        const { error } = await Layout.db.storage.from('visa-files').upload(path, blob, { contentType: ext === 'jpg' ? 'image/jpeg' : 'application/pdf' });
        if (error) throw error;
        return path;
    }

    async function upload(input, id) {
        const files = [...input.files], type = input.dataset.upload;
        const p = input.dataset.common ? null : person(id);
        if (!files.length) return;
        Layout.showNotification('Готовлю файл…', 'info');
        try {
            const out = await prepare(files, type);
            for (const [i, blob] of out.entries()) {
                const ext = type === 'photo' ? 'jpg' : 'pdf';
                // второй файл того же вида за день — с номером
                const name = freeName(p, type, ext, i + 1), path = await store(p?.id, blob, ext);
                const ins = await Layout.db.from('visa_files').insert({ person_id: p?.id || null, doc_type: type, application_id: input.dataset.forApp || null,
                    file_name: name, storage_path: path, size_bytes: blob.size });
                if (ins.error) { await Layout.db.storage.from('visa-files').remove([path]); throw ins.error; }
            }
            Layout.showNotification(`Загружено: ${out.map(b => kb(b.size)).join(', ')}`, 'success');
        } catch (err) { Layout.showNotification(err.message || 'Файл не загрузился', 'error'); }
        await load(); render();
    }

    // Старый файл стираем последним: сорвётся загрузка — он останется на месте
    async function replaceFile(f, files) {
        Layout.showNotification('Готовлю файл…', 'info');
        try {
            const out = await prepare(files, f.doc_type), bucket = Layout.db.storage.from('visa-files');
            if (out.length > 1) throw new Error('Для замены выберите один PDF или фотографии одного документа');
            const ext = f.doc_type === 'photo' ? 'jpg' : 'pdf', path = await store(f.person_id, out[0], ext);
            // вид берём из прежнего имени: паспорт остаётся passport, виза — visa
            const kind = f.file_name.match(/_([a-z][a-z0-9_]*?)_\d{4}-\d\d-\d\d/)?.[1] || f.doc_type;
            const { data, error } = await Layout.db.from('visa_files').update({ file_name: freeName(f.person_id && person(f.person_id), kind, ext),
                storage_path: path, size_bytes: out[0].size }).eq('id', f.id).select('id');
            if (error || !data.length) { await bucket.remove([path]); throw error || new Error('Этот файл уже удалён, загрузите новый кнопкой «Загрузить»'); }
            const del = await bucket.remove([f.storage_path]);
            if (del.error) console.warn('Старый файл уберёт ночная уборка', del.error);
            Layout.showNotification(`Файл заменён: ${kb(out[0].size)}`, 'success');
        } catch (err) { Layout.showNotification(`${err.message || 'Файл не загрузился'}. Прежний файл не изменён`, 'error'); }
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
    const open = (id, sec) => {
        const p = id && person(id);
        if (p && !p.form_seen) save('visa_people', id, { form_seen: true });
        if (S.id !== id) { S.secs = {}; S.all = new Set(); }
        S.id = id; history.replaceState(null, '', id ? '?id=' + id : location.pathname); render(); scrollTo(0, 0);
        goTo(sec);
    };
    function goTo(sec) {
        const to = sec && ($('sec-' + sec) || $(sec));
        if (!to) return;
        const box = to.closest('details'), go = () => to.scrollIntoView({ block: to.matches('input') ? 'center' : 'start' });
        if (box) { box.open = true; if (to.closest('.vz-ok')) showAll(box); }
        go(); setTimeout(go, 150);   // второй раз — когда Tailwind досчитал стили и высота изменилась
    }
    const showAll = box => { box.classList.remove('vz-brief'); S.all.add(box.id.slice(4)); };
    async function newFormCode() {
        const code = crypto.randomUUID().replace(/-/g, '');
        const { error } = await Layout.db.from('visa_defaults').upsert({ key: 'form_code', value: code });
        if (error) { Layout.handleError(error, 'Ссылка'); return; }
        S.defaults.form_code = code; render();
    }

    async function findContacts(text) {
        const words = text.replace(/[,()%]/g, ' ').trim().split(/\s+/).filter(Boolean);
        if (words.join('').length < 2) return null;
        let q = Layout.db.from('vaishnavas').select('id, spiritual_name, first_name, last_name').eq('is_deleted', false);
        words.forEach(w => { q = q.or(`spiritual_name.ilike.%${w}%,first_name.ilike.%${w}%,last_name.ilike.%${w}%`); });
        const { data, error } = await q.order('spiritual_name').limit(12);
        if (error) { Layout.handleError(error, 'Поиск'); return null; }
        return data;
    }
    async function addPerson(row) {
        const { data, error } = await Layout.db.from('visa_people').insert(row).select().single();
        if (error) { Layout.handleError(error, 'Новый человек'); return false; }
        await load(); open(data.id); return true;
    }
    // Запись появляется, только когда выбрали человека (ВГ 23.12): случайное нажатие пустых карточек не плодит
    function openNew() {
        const d = $('visaNew'), inp = $('visaNewFind'), list = $('visaNewList'), err = $('visaNewErr'), save = $('visaNewSave');
        inp.value = $('visaNewSur').value = $('visaNewGiven').value = ''; list.innerHTML = ''; err.textContent = ''; $('visaNewOwn').open = false; save.disabled = false;
        inp.oninput = Layout.debounce(async () => {
            const text = inp.value, data = await findContacts(text);
            if (text !== inp.value) return;
            list.innerHTML = !data ? '' : data.map(v => { const has = S.people.find(x => x.vaishnava_id === v.id);
                return `<button class="btn btn-sm btn-outline justify-between h-auto py-2 text-left" data-new-vid="${v.id}"><span>${e([v.spiritual_name, v.first_name, v.last_name].filter(Boolean).join(' '))}</span>${has ? `<span class="text-xs font-normal">${has.archived_at ? 'в архиве, открыть' : 'уже здесь, открыть'}</span>` : ''}</button>`; }).join('')
                || '<p class="text-sm">Никого не нашли. Проверьте написание или добавьте ниже, «Нет в справочнике».</p>';
        }, 300);
        list.onclick = async ev => {
            const b = ev.target.closest('[data-new-vid]'), has = b && S.people.find(x => x.vaishnava_id === b.dataset.newVid);
            if (!b) return;
            if (has) { d.close(); open(has.id); return; }
            list.querySelectorAll('button').forEach(x => { x.disabled = true; });
            if (await addPerson({ vaishnava_id: b.dataset.newVid })) d.close(); else list.querySelectorAll('button').forEach(x => { x.disabled = false; });
        };
        save.onclick = async () => {
            const [surname, given_name] = ['visaNewSur', 'visaNewGiven'].map(k => $(k).value.trim().toUpperCase());
            if (![surname, given_name].every(v => /^[A-Z][A-Z' -]*$/.test(v))) { err.textContent = 'Впишите фамилию и имя латиницей, как в паспорте.'; return; }
            save.disabled = true;
            if (await addPerson({ data: { surname, given_name } })) d.close(); else save.disabled = false;
        };
        d.showModal();
    }

    async function onClick(ev) {
        const tab = ev.target.closest('[data-tab]');
        if (tab) { S.tab = tab.dataset.tab; open(null); return; }
        const b = ev.target.closest('[data-act]');
        if (!b) return;
        const p = person(b.dataset.id || S.id);
        const f = S.files.find(x => x.id === b.dataset.file);
        switch (b.dataset.act) {
            case 'open': S.app = b.dataset.app || null; open(b.dataset.id, b.dataset.sec); break;
            case 'toggle': { const k = b.dataset.key; if (!S.open.delete(k)) S.open.add(k); render(); break; }
            case 'fold': S.fold[b.dataset.to] = !S.fold[b.dataset.to]; localStorage.setItem('visaFold', JSON.stringify(S.fold)); render(); break;
            case 'ticket': openTicket(b.dataset.vid); break;
            case 'run': openRun(b.dataset.vid); break;
            case 'left-yes': case 'left-no': await flown(b.dataset.vid, b.dataset.act === 'left-yes'); break;
            case 'plan': {
                const vid = b.dataset.vid, r = S.dates.find(x => x.vaishnava_id === vid), t = Layout.db.from('visa_plans');
                const { error } = b.dataset.to ? await t.insert({ vaishnava_id: vid, kind: b.dataset.to, limit_on: r.limit_on }) : await t.delete().eq('vaishnava_id', vid);
                if (error) { Layout.handleError(error, 'Отметка'); break; }
                await load(); render();
                Layout.showNotification(b.dataset.to ? `Напомним ${day(remindOn(r))}, за 14 дней до срока` : 'Отметка снята, напомним за 30 дней до срока', 'success'); break;
            }
            case 'archive': case 'unarchive': {
                const on = b.dataset.act === 'archive', due = on && S.exts[b.dataset.id];
                // Действующая виза через нас: в архиве о продлении не напомним (ВГ 23.12)
                if (due && due.visa_end >= today()) {
                    const row = person(b.dataset.id);
                    ask('Убрать в архив?', `${nameOf(row)}: виза до ${day(due.visa_end)}, подать на продление до ${day(due.apply_by)}. В архиве напоминать не будем. Убирайте, только если человек больше не вернётся.`, async () => {
                        if (await save('visa_people', row.id, { archived_at: new Date().toISOString() })) { await load(); render(); Layout.showNotification('Убрано в архив, данные сохранены', 'success'); }
                    });
                    break;
                }
                if (await save('visa_people', b.dataset.id, { archived_at: on ? new Date().toISOString() : null })) { await load(); render(); Layout.showNotification(on ? 'Убрано в архив, данные сохранены' : 'Человек в общем списке', 'success'); }
                break;
            }
            case 'kind': S.kind = b.dataset.to; S.filter = ''; if (S.sort === 'check') S.sort = 'stage'; localStorage.setItem('visaKind', S.kind); render(); break;
            case 'filter': S.filter = S.filter === b.dataset.to ? '' : b.dataset.to; render(); break;
            case 'back': open(null); break;
            case 'tab': S.tab = b.dataset.to; open(null); break;
            case 'new': openNew(); break;
            case 'sec': goTo(b.dataset.to); break;
            case 'sec-all': showAll(b.closest('details')); break;
            case 'app-new': {
                const { data, error } = await Layout.db.from('visa_applications').insert({ person_id: p.id, kind: b.dataset.kind, service: b.dataset.kind === 'visa' ? 'Visa' : 'Registration' }).select().single();
                if (error) { Layout.handleError(error, 'Заявка'); return; }
                S.apps.unshift(data); render(); break;
            }
            case 'step': S.app = b.dataset.app; render(); break;
            case 'ext-new': {
                const next = extOf(p);
                if (!next || next.next_no > 4) break;
                const { data, error } = await Layout.db.from('visa_applications').insert({ person_id: p.id, kind: 'registration', service: 'Stay Visa Extension', ext_no: next.next_no }).select().single();
                if (error) { Layout.handleError(error, 'Продление'); break; }
                await load(); S.app = data.id; open(p.id, 'app');
                break;
            }
            case 'card-new': await addPerson({ vaishnava_id: b.dataset.vid }); break;
            case 'same': if (await addCheck(b.dataset.app, 'same')) { await load(); render(); Layout.showNotification('Проверка записана', 'success'); needSubmitted(b.dataset.app); } break;
            case 'submitted-on': askSubmitted(S.apps.find(x => x.id === b.dataset.app)); break;
            case 'changed': {
                const x = items().find(i => i.p?.id === b.dataset.id);
                S.open.add(x.key); render();
                document.querySelector(`[data-app-status="${x.reg.id}"]`)?.focus();
                Layout.showNotification('Выберите новый статус в ветке «Регистрация FRRO»', 'info'); break;
            }
            case 'login': login(p); break;
            case 'fill': fillPortal(p); break;
            case 'copy': {
                const k = b.dataset.key;
                const text = k === '@login' ? p.portal_login : k === '@password' ? await getPassword(p)
                    : k[0] === '=' ? S.defaults[k.slice(1)] : shown(k, val(p, k));
                if (text) copy(text); else Layout.showNotification('Поле пустое', 'error');
                break;
            }
            case 'contact-find': {
                const data = await findContacts($('visaContact').value);
                if (!data) return;
                $('visaContactList').innerHTML = data.map(v => `<button class="btn btn-xs" data-act="contact-set" data-vid="${v.id}">${e([v.spiritual_name, v.first_name, v.last_name].filter(Boolean).join(' '))}</button>`).join('') || 'Никого не нашли';
                break;
            }
            case 'contact-set': if (await save('visa_people', p.id, { vaishnava_id: b.dataset.vid })) { await load(); render(); } break;
            case 'contact-off': if (await save('visa_people', p.id, { vaishnava_id: null })) render(); break;
            case 'form3-put': await putForm3(p); break;
            case 'file-open': openFile(f); break;
            case 'file-save': openFile(f, true); break;
            case 'file-del': ask('Удалить файл?', `${f.file_name}\nВосстановить его будет нельзя.`, async () => { if (await removeFiles([f])) { await load(); render(); } }); break;
            case 'person-del': ask('Удалить человека?', `${latin(p)}: анкета, логин, пароль, заявка и файлы удалятся без восстановления. Контакт в ШРСК останется.`, async () => {
                if (!await removeFiles(S.files.filter(x => x.person_id === p.id))) return;
                const { error } = await Layout.db.from('visa_people').delete().eq('id', p.id);
                if (error) { Layout.handleError(error, 'Удаление'); return; }
                await load(); open(null);
            }); break;
            case 'date-msg': copy(dateMessage(S.dates.find(r => r.vaishnava_id === b.dataset.vid))); break;
            case 'trips': openTrips(b.dataset.vid); break;
            case 'files-msg': copy(filesMessage(p)); break;
            case 'form-link': copy(formUrl(b.dataset.kind)); break;
            case 'form-msg': copy(formMessage(b.dataset.kind)); break;
            case 'form-code':
                if (S.defaults.form_code) ask('Заменить ссылки?', 'Старые ссылки сразу перестанут работать. Кто не успел отправить анкету, не сможет.', newFormCode);
                else newFormCode();
                break;
            case 'merge': {
                const into = person(b.dataset.into);
                ask('Объединить карточки?', `Новые ответы и файлы перейдут в карточку «${latin(into)}», совпадающие поля заменятся новыми. Разделить обратно будет нельзя.`, async () => {
                    const { error } = await Layout.db.rpc('visa_merge_people', { p_from: p.id, p_into: into.id });
                    if (error) { Layout.handleError(error, 'Объединение'); return; }
                    await load(); open(into.id);
                }); break;
            }
            case 'imp-run': runImport(b); break;
        }
    }

    // Сохраняем строго по очереди: анкета лежит одним полем, параллельные записи затирали бы друг друга
    let queue = Promise.resolve();
    const onChange = ev => { const t = ev.target, id = S.id; queue = queue.then(() => saveInput(t, id)).catch(err => Layout.handleError(err, 'Сохранение')); };

    const appIdOf = t => t.closest('[data-app-id]').dataset.appId;
    async function saveInput(t, id) {
        const p = person(id), v = (t.value || '').trim();
        if (t.dataset.upload) { await upload(t, id); return; }
        if (t.dataset.replace) {
            const f = S.files.find(x => x.id === t.dataset.replace), files = [...t.files];
            t.value = '';
            if (f && files.length) ask('Заменить файл?', `Вместо ${f.file_name}\nбудет ${files.map(x => x.name).join(', ')}\nПрежний файл удалится, восстановить его будет нельзя.`, () => replaceFile(f, files));
            return;
        }
        if (t.dataset.default) {
            const { error } = await Layout.db.from('visa_defaults').update({ value: v }).eq('key', t.dataset.default);
            if (error) { Layout.handleError(error, 'Стандартные ответы'); return; }
            S.defaults[t.dataset.default] = v; Layout.showNotification('Сохранено', 'success'); return;
        }
        if (t.dataset.handled !== undefined) {
            const value = t.value || null, pid = t.dataset.handled;
            const res = pid ? { data: await save('visa_people', pid, { handled_by: value }) } : await Layout.db.from('visa_people').insert({ vaishnava_id: t.dataset.vid, handled_by: value }).select().single();
            if (res.error) { Layout.handleError(res.error, 'Кто оформляет'); return; }
            if (!res.data) return;
            if (!pid && S.open.delete('v' + t.dataset.vid)) S.open.add(res.data.id);
            await load(); render(); Layout.showNotification('Сохранено', 'success'); return;
        }
        if (t.dataset.oldApp) { if (v && await save('visa_applications', t.dataset.oldApp, { portal_id: v })) { render(); Layout.showNotification('Номер сохранён', 'success'); } return; }
        if (v === 'rejected' && (t.dataset.appStatus || t.dataset.appField === 'status')) { openReject(t.dataset.appStatus || appIdOf(t)); return; }
        if (t.dataset.appStatus) {
            if (await save('visa_applications', t.dataset.appStatus, { status: v, last_checked_at: new Date().toISOString() })) { await load(); render(); Layout.showNotification('Статус изменён', 'success'); needSubmitted(t.dataset.appStatus); }
            return;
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
            ok = await save('visa_applications', appIdOf(t), patch);
            if (ok && ['status', 'valid_until'].includes(t.dataset.appField)) { await load(); render(); }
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
        // что раскрыли руками, остаётся раскрытым после сохранения
        main.addEventListener('toggle', ev => { if (S.id && ev.target.id?.startsWith('sec-')) S.secs[ev.target.id.slice(4)] = ev.target.open; }, true);
        main.addEventListener('change', ev => { if (ev.target.id === 'visaSort') { S.sort = ev.target.value; render(); } else onChange(ev); });
        main.addEventListener('input', ev => {
            if (ev.target.id === 'visaPaste') { if (ev.target.value) readPaste(ev.target.value); }
            if (ev.target.id === 'visaSearch') {
                S.search = ev.target.value; render();
                const s = $('visaSearch'); s.focus(); s.setSelectionRange(s.value.length, s.value.length);
            }
        });
        if (!await load()) return;
        const q = new URLSearchParams(location.search);
        S.id = q.get('id');
        S.filter = { dates: 'urgent', check: 'check', again: 'draft', renew: 'renew', fly: 'fly', stamp: 'nostamp', visa: 'novisa' }[q.get('tab')] || '';
        if (S.filter === 'nostamp') S.kind = 'tour';
        if (['check', 'draft', 'renew'].includes(S.filter)) S.kind = 'registration';
        render();
        if (S.dates.some(r => r.vaishnava_id === q.get('run'))) openRun(q.get('run'));   // из «Выписки»: «Да, визаран»
    }

    return { init };
})();
