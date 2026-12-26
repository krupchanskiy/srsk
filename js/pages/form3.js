// Form III (FRRO) — регистрация иностранцев. Только суперпользователи.
// Решения ВГ 16.11.2026: иностранец = гражданство не IND; переезд без перерыва = один заезд;
// время приезда неизвестно → спросить; срок подачи — 24 часа с приезда;
// туристическая виза → цель Tourism, иначе спрашивать поименно.
// Номера паспорта/визы — в vaishnava_documents (видят только суперпользователи).
// Портал заполняет закладка, которую нажимает человек; фото и Submit — человек.

const Form3 = (() => {
    const e = s => Layout.escapeHtml(s == null ? '' : String(s));
    const HOUR = 3600 * 1000;
    const PORTAL = 'https://indianfrro.gov.in';
    // Окно портала, где нажали закладку «ШРСК → Form III» (ВГ 09.12: одно маленькое окно ШРСК сбоку, без буфера и новых вкладок)
    let portalWin = null;
    const portalOn = () => !!(portalWin && !portalWin.closed);
    // «?» — подсказка при наведении (ВГ 15.12); показывает общий плавающий блок, чтобы таблица его не обрезала
    const SKIP_TIP = 'Этого человека в Form III не регистрируем (например, гражданин Индии). Не встанет ни в подачу, ни в выписку. Вернуть — вкладка «Не подавать».';
    const PERMIT_TIP = 'Документы оформляет сам. Не подаём ни Form III, ни FRRO, в «Визах» не напоминаем. Действует и на следующие приезды. Вернуть — вкладка «Не подавать».';
    const ALREADY_TIP = 'Анкету этого приезда подавали раньше не через ШРСК. Номер впишите, если знаете.';
    const COPY_TIP = 'Запасной путь, если «Заполнить на портале» не работает: скопировать, потом на портале нажать закладку.';
    const q = text => `<span class="f3-q" data-q="${e(text)}">?</span>`;
    // Это маленькое окно ШРСК сбоку (его открывают «Открыть портал FRRO» и закладки — одно имя на всех)
    const inSideWindow = () => window.name === 'srsk_frro';

    // Цели визита — как в списке портала (docs/form-iii.md)
    const PURPOSES = ['Accompanying Parents', 'Accompanying Patient', 'Accompanying Spouse', 'Business', 'Diplomatic',
        'Education', 'Employment', 'Internship', 'Joining spouse', 'Journalism', 'Medical Treatment of self',
        'Meeting friends/relatives', 'Minor child', 'Official', 'Others', 'Seminar/conference in India', 'Studies',
        'Surrogacy', 'Tourism'];

    const VISA_TYPES = { tourist: 'Туристическая', business: 'Бизнес', volunteer: 'Волонтёрская', religious: 'Религиозная', other: 'Другая' };

    // ISO3 → название страны на портале (проверяется закладкой по тексту списка; неизвестное — вручную)
    const COUNTRY = {
        RUS: 'RUSSIAN FEDERATION', UKR: 'UKRAINE', BLR: 'BELARUS', KAZ: 'KAZAKHSTAN', LTU: 'LITHUANIA', LVA: 'LATVIA',
        EST: 'ESTONIA', DEU: 'GERMANY', USA: 'UNITED STATES OF AMERICA', GBR: 'UNITED KINGDOM', ISR: 'ISRAEL',
        POL: 'POLAND', NLD: 'NETHERLANDS', CHE: 'SWITZERLAND', SWE: 'SWEDEN', DNK: 'DENMARK', ITA: 'ITALY',
        FRA: 'FRANCE', ESP: 'SPAIN', SVK: 'SLOVAKIA', CZE: 'CZECH REPUBLIC', ARE: 'UNITED ARAB EMIRATES',
        UZB: 'UZBEKISTAN', KGZ: 'KYRGYZSTAN', GEO: 'GEORGIA', ARM: 'ARMENIA', AZE: 'AZERBAIJAN', MDA: 'MOLDOVA',
        CAN: 'CANADA', AUS: 'AUSTRALIA', NZL: 'NEW ZEALAND', NPL: 'NEPAL', BGD: 'BANGLADESH', LKA: 'SRI LANKA', ZAF: 'SOUTH AFRICA',
        // 08.12: Болгарии не было — закладка не выбирала страну; добавлены и другие частые
        BGR: 'BULGARIA', ROU: 'ROMANIA', HUN: 'HUNGARY', SRB: 'SERBIA', HRV: 'CROATIA', SVN: 'SLOVENIA',
        AUT: 'AUSTRIA', BEL: 'BELGIUM', FIN: 'FINLAND', NOR: 'NORWAY', IRL: 'IRELAND', PRT: 'PORTUGAL',
        GRC: 'GREECE', CYP: 'CYPRUS', LUX: 'LUXEMBOURG', ISL: 'ICELAND', TJK: 'TAJIKISTAN', TKM: 'TURKMENISTAN',
        MNG: 'MONGOLIA', JPN: 'JAPAN', SGP: 'SINGAPORE', MYS: 'MALAYSIA', THA: 'THAILAND', MUS: 'MAURITIUS',
        BRA: 'BRAZIL', ARG: 'ARGENTINA', MEX: 'MEXICO'
    };

    let people = [];      // [{ v, doc, entry, stay, issues, deadline, ... }]
    let unknown = [];
    let submitted = [];
    let selfStay = [];    // живут сами по шахматке, место у нас не указано (ВГ 26.11)
    let skipped = [];     // «Не подаём» / галочка «Не подавать прибытие» — вкладка «Не подавать» (ВГ 18.12)
    let buildings = [];   // здания с номерами — для «где живёт у нас»

    // ==================== ЗАГРУЗКА ====================
    async function load() {
        const today = DateUtils.toISO(new Date());
        const weekAgo = DateUtils.toISO(new Date(Date.now() - 7 * 24 * HOUR));

        const { data: res, error } = await Layout.db.from('residents')
            .select('id, vaishnava_id, check_in, check_out, arrival_time, departure_time, arrived_at, arrived_auto, has_housing, status, form3_skip_arrival, rooms(number, buildings(name_ru, name_en, name_hi)), retreats(name_ru, name_en, name_hi)')
            .not('vaishnava_id', 'is', null)
            .neq('status', 'cancelled')
            .lte('check_in', today)
            .gte('check_out', weekAgo)
            .order('check_in');
        if (error) { Layout.handleError(error, 'Проживающие'); return; }

        // «Самостоятельное проживание» (has_housing=false) тоже берём: Form III может подавать ШРСК (ВГ 26.11)
        const rows = res || [];
        const ids = [...new Set(rows.map(r => r.vaishnava_id))];
        if (!ids.length) { people = []; unknown = []; submitted = []; selfStay = []; skipped = []; render(); return; }

        // Все строки этих людей — чтобы склеить заезд, начавшийся раньше недели назад или продолжающийся дальше
        const [allRes, vs, docs, entries, blds, own, runs] = await Promise.all([
            Layout.db.from('residents')
                .select('id, vaishnava_id, check_in, check_out, arrival_time, departure_time, arrived_at, arrived_auto, has_housing, status, form3_skip_arrival, form3_skip_checkout, category_id, resident_categories(name_ru, name_en, name_hi), rooms(number, buildings(name_ru, name_en, name_hi)), retreats(name_ru, name_en, name_hi, is_internal)')
                .in('vaishnava_id', ids).neq('status', 'cancelled').order('check_in'),
            Layout.db.from('vaishnavas')
                .select('id, spiritual_name, first_name, last_name, citizenship, birth_date, gender, visa_type, visa_expiry, indian_phone, phone, email, photo_url, form3_photo_path')
                .in('id', ids),
            Layout.db.from('vaishnava_documents').select('*').in('vaishnava_id', ids),
            Layout.db.from('form3_entries').select('*, rooms(number), buildings(name_ru, name_en, name_hi)').in('vaishnava_id', ids),
            Layout.db.from('buildings').select('id, name_ru, name_en, name_hi, rooms(id, number)').eq('is_active', true).order('name_ru'),
            Layout.db.from('visa_people').select('vaishnava_id').eq('handled_by', 'none').in('vaishnava_id', ids),
            loadRuns(ids)
        ]);
        for (const r of [allRes, vs, docs, entries, blds, own, runs]) if (r.error) { Layout.handleError(r.error, 'Form III'); return; }
        buildings = blds.data;
        await signFrroPhotos(vs.data);

        const byV = new Map(vs.data.map(v => [v.id, v]));
        const docByV = new Map(docs.data.map(d => [d.vaishnava_id, d]));
        const permit = new Set(own.data.map(x => x.vaishnava_id));   // «Вид на жительство» — та же отметка, что в «Визах» (ВГ 23.12)
        const resByV = new Map(), selfByV = new Map();
        // «Самостоятельное», но анкету этого приезда подали мы и ещё не выписали: переехал к нам — тот же заезд, новая не нужна (ВГ 26.12, Зябловы)
        const ourSelf = r => entries.data.some(en => en.vaishnava_id === r.vaishnava_id && en.submitted_at && !en.checkout_marked_at &&
            (en.resident_id === r.id || (en.arrival_date && en.arrival_date >= r.check_in && en.arrival_date < r.check_out)));
        allRes.data.forEach(r => {
            const m = r.has_housing === false && !ourSelf(r) ? selfByV : resByV;
            if (!m.has(r.vaishnava_id)) m.set(r.vaishnava_id, []);
            m.get(r.vaishnava_id).push(r);
        });

        people = []; unknown = []; submitted = []; selfStay = []; skipped = [];
        for (const vid of ids) {
            const v = byV.get(vid);
            if (!v) continue;
            const stays = [...mergeStays(resByV.get(vid) || []), ...mergeStays(selfByV.get(vid) || [])]
                .map(st => ({ ...st, self: st.rows.every(r => r.has_housing === false) }));
            for (const stay of splitRuns(stays, runs.data.get(vid))) {
                // берём только заезды, которые уже начались и не закончились больше недели назад
                if (stay.check_in > today || stay.check_out < weekAgo) continue;
                const entry = entries.data.find(en => en.vaishnava_id === vid && entryFits(en, stay)) || null;
                const p = { v, doc: docByV.get(vid) || null, entry, stay, permit: permit.has(vid) };
                if (v.citizenship === 'IND') continue;
                // «Не подавать прибытие в Form III» у проживания (849) — не в «Подать», а во вкладке «Не подавать», пока живёт (ВГ 18.12)
                if (!entry?.submitted_at && (p.permit || stay.rows.some(r => r.form3_skip_arrival))) { if (stay.check_out >= today) skipped.push(p); continue; }
                // Без гражданства — только кто уже приехал: заезд сегодня без «Заселить» ещё не в списке (ВГ 16.12)
                if (!v.citizenship) { if (stay.self ? stay.check_out >= today : stay.check_in < today || stay.rows.some(r => r.arrived_at)) unknown.push(p); continue; }
                p.arrival = arrivalOf(p);
                p.issues = issuesOf(p);
                if (entry?.submitted_at) submitted.push(p);
                else if (stay.self && !entry?.building_id) selfStay.push(p);
                else people.push(p);
            }
        }
        people.sort((a, b) => a.arrival.at - b.arrival.at);
        submitted.sort((a, b) => (b.entry.submitted_at || '').localeCompare(a.entry.submitted_at || ''));
        unknown.sort((a, b) => nameOf(a.v).localeCompare(nameOf(b.v)));
        selfStay.sort((a, b) => nameOf(a.v).localeCompare(nameOf(b.v)));
        skipped.sort((a, b) => nameOf(a.v).localeCompare(nameOf(b.v)));
        render();
    }

    // Фото для FRRO (мигр. 877) — закрытое хранилище form3-photos, подписанные ссылки на сутки
    async function signFrroPhotos(list) {
        const paths = list.map(v => v.form3_photo_path).filter(Boolean);
        if (!paths.length) return;
        const { data, error } = await Layout.db.storage.from('form3-photos').createSignedUrls(paths, 24 * 3600);
        if (error) { Layout.handleError(error, 'Фото FRRO'); return; }
        const url = new Map((data || []).filter(x => x.signedUrl).map(x => [x.path, x.signedUrl]));
        list.forEach(v => { v.frro_photo = url.get(v.form3_photo_path) || null; });
    }

    // Фото для портала: паспортное (FRRO), нет его — личное
    function photoOf(v) { return v.frro_photo || v.photo_url || null; }

    // Переезд в другую комнату без перерыва = один заезд (ВГ 16.11)
    function mergeStays(rows) {
        const sorted = [...rows].sort((a, b) => a.check_in.localeCompare(b.check_in));
        const stays = [];
        for (const r of sorted) {
            const last = stays[stays.length - 1];
            if (last && r.check_in <= last.check_out) {
                last.rows.push(r);
                if (r.check_out > last.check_out) { last.check_out = r.check_out; last.departure_time = r.departure_time; }
            } else {
                stays.push({ check_in: r.check_in, check_out: r.check_out, arrival_time: r.arrival_time,
                    departure_time: r.departure_time, arrived_at: r.arrived_auto ? null : r.arrived_at, rows: [r] });
            }
        }
        return stays;
    }

    // Визаран (993): проживание в шахматке одно, а для FRRO это два заезда — выписка в день вылета, новая анкета с прилёта (ВГ 26.12).
    // runs — уже начавшиеся поездки человека [{ ticket_on, return_on }]
    function splitRuns(stays, runs) {
        for (const w of [...(runs || [])].sort((a, b) => a.ticket_on.localeCompare(b.ticket_on))) {
            const i = stays.findIndex(s => s.check_in <= w.ticket_on && w.ticket_on < s.check_out);
            if (i < 0) continue;
            const s = stays[i], parts = [{ ...s, check_out: w.ticket_on, departure_time: null, before: w.return_on, runOut: true }];
            if (w.return_on <= s.check_out) parts.push({ ...s, check_in: w.return_on, arrival_time: null, arrived_at: null, since: w.return_on, runBack: true });
            stays = [...stays.slice(0, i), ...parts, ...stays.slice(i + 1)];
        }
        return stays;
    }
    // Анкета этого заезда; после визарана анкеты до и после поездки не путаем
    function entryFits(en, stay) {
        return (stay.rows.some(r => r.id === en.resident_id) || (en.arrival_date && en.arrival_date >= stay.check_in && en.arrival_date <= stay.check_out))
            && (!stay.since || en.arrival_date >= stay.since) && (!stay.before || !(en.arrival_date >= stay.before));
    }
    async function loadRuns(ids) {
        const { data, error } = await Layout.db.from('visa_trips').select('vaishnava_id, ticket_on, return_on').in('vaishnava_id', ids)
            .not('return_on', 'is', null).lte('ticket_on', DateUtils.toISO(new Date()));
        return { data: (data || []).reduce((m, x) => m.set(x.vaishnava_id, [...(m.get(x.vaishnava_id) || []), x]), new Map()), error };
    }

    // Момент приезда: анкета → отметка «заехал» (не автоматическая) → время в шахматке → начало дня (время неизвестно)
    function arrivalOf(p) {
        const date = p.entry?.arrival_date || p.stay.check_in;
        const time = p.entry?.arrival_time || p.stay.arrival_time;
        if (time) return { date, time: time.slice(0, 5), at: new Date(`${date}T${time.slice(0, 5)}`), known: true };
        if (p.stay.arrived_at && !p.entry?.arrival_date) {
            const at = new Date(p.stay.arrived_at);
            return { date: DateUtils.toISO(at), time: at.toTimeString().slice(0, 5), at, known: true, fromMark: true };
        }
        return { date, time: null, at: DateUtils.parseDate(date), known: false };
    }

    // Под именем — как в паспорте (ВГ 26.12): латиницей, пока паспорт не внесён — обычные имя и фамилия
    function passLine(p) {
        const pass = [p.doc?.passport_surname, p.doc?.passport_given_name].filter(Boolean).join(' ');
        const civil = [p.v.first_name, p.v.last_name].map(x => (x || '').trim()).filter(Boolean).join(' ');
        return pass || [civil && civil !== nameOf(p.v) ? civil : '', '⚠ имя по паспорту не внесено'].filter(Boolean).join(' · ');
    }
    function nameOf(v) {
        return v.spiritual_name || `${v.first_name || ''} ${v.last_name || ''}`.trim() || '—';
    }

    function expectedCheckout(p) { return p.entry?.expected_checkout || p.stay.check_out; }

    function purposeOf(p) {
        if (p.entry?.purpose) return p.entry.purpose;
        return p.v.visa_type === 'tourist' ? 'Tourism' : null;
    }

    // Каждое сомнение — ⚠ с причиной (ВГ). Пока есть — «Готово к подаче» нет.
    function issuesOf(p) {
        const { v, doc, entry } = p;
        const out = [];
        const need = (val, text) => { if (val == null || val === '') out.push(text); };
        need(doc?.passport_number, 'нет номера паспорта');
        need(doc?.passport_surname, 'нет фамилии латиницей');
        need(doc?.passport_given_name, 'нет имени латиницей');
        need(v.birth_date, 'нет даты рождения');
        need(v.gender, 'не указан пол');
        if (v.citizenship && !COUNTRY[v.citizenship]) out.push(`страна ${v.citizenship} — выбрать на портале вручную`);
        need(doc?.visa_number, 'нет номера визы / ETA / OCI');
        need(doc?.portal_visa_type, 'нет типа визы для портала');
        need(doc?.portal_visa_subtype, 'нет подтипа визы для портала');
        // У карты OCI срока нет (бессрочная) — не требуем
        if (doc?.portal_visa_type !== 'OCI') need(v.visa_expiry, 'нет срока визы');
        need(v.indian_phone || v.phone, 'нет телефона (ни индийского, ни из анкеты)');
        need(v.email, 'нет почты');
        need(v.form3_photo_path || v.photo_url, 'нет фото');
        if (p.stay.self && !entry?.building_id) out.push('в шахматке живёт сам — укажите, где живёт у нас');
        const co = expectedCheckout(p);
        if (v.visa_expiry && v.visa_expiry < co) out.push(`виза до ${fmtDate(v.visa_expiry)} — раньше выезда ${fmtDate(co)}`);
        if (doc?.passport_expiry && doc.passport_expiry < co) out.push(`паспорт до ${fmtDate(doc.passport_expiry)} — раньше выезда`);
        if (!p.arrival.known) out.push('время приезда неизвестно — спросить');
        if (!purposeOf(p)) out.push('цель визита — спросить (виза не туристическая)');
        need(entry?.arrived_from, 'откуда прибыл — спросить');
        need(entry?.previous_place, 'где жил до этого — спросить');
        return out;
    }

    // ==================== ФОРМАТ ====================
    function fmtDate(iso) {
        if (!iso) return '—';
        const d = DateUtils.parseDate(iso);
        return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
    }

    function deadlineBadge(p) {
        const left = p.arrival.at.getTime() + 24 * HOUR - Date.now();
        const h = Math.round(Math.abs(left) / HOUR);
        const approx = p.arrival.known ? '' : ' (время приезда неизвестно, считаю от начала дня)';
        if (left < 0) return `<span class="badge badge-error whitespace-nowrap" title="Срок — 24 ч с приезда${e(approx)}">просрочено на ${h} ч</span>`;
        const cls = left < 6 * HOUR ? 'badge-warning' : 'badge-ghost';
        return `<span class="badge ${cls} whitespace-nowrap" title="Срок — 24 ч с приезда${e(approx)}">осталось ${h} ч</span>`;
    }

    // Место: из анкеты (если в шахматке «живёт сам», а Form III подаём мы) → из шахматки
    function placeOf(p) {
        if (p.entry?.building_id) return [Layout.getName(p.entry.buildings), p.entry.rooms?.number].filter(Boolean).join(', ');
        if (p.stay.self) return 'живёт сам';
        const r = p.stay.rows[p.stay.rows.length - 1];
        const b = r.rooms?.buildings ? Layout.getName(r.rooms.buildings) : '';
        return [b, r.rooms?.number].filter(Boolean).join(', ');
    }

    // ==================== ПОИСК ====================
    // По имени (духовное, в карточке, латиница паспорта), гражданству, зданию/комнате, номеру анкеты
    let query = '';
    function matches(p) {
        if (!query) return true;
        const hay = [nameOf(p.v), p.v.spiritual_name, p.v.first_name, p.v.last_name,
            p.doc?.passport_surname, p.doc?.passport_given_name, p.v.citizenship,
            placeOf(p), p.entry?.form3_id].filter(Boolean).join(' ').toLowerCase();
        return query.split(/\s+/).every(w => hay.includes(w));
    }
    const nothingFound = '<div class="opacity-60 p-4">По поиску никого не нашлось.</div>';

    // ==================== РЕНДЕР ====================
    function render() {
        document.getElementById('cntSubmit').textContent = people.length ? `(${people.length})` : '';
        document.getElementById('cntUnknown').textContent = unknown.length ? `(${unknown.length})` : '';
        document.getElementById('cntSubmitted').textContent = submitted.some(p => !isGone(p)) ? `(${submitted.filter(p => !isGone(p)).length})` : '';
        document.getElementById('cntSelf').textContent = selfStay.length ? `(${selfStay.length})` : '';
        document.getElementById('cntSkip').textContent = skipped.length ? `(${skipped.length})` : '';

        const overdue = people.filter(p => p.arrival.at.getTime() + 24 * HOUR < Date.now()).length;
        const parts = [];
        if (people.length) parts.push(`не подано анкет: <b>${people.length}</b>${overdue ? `, из них просрочено: <b>${overdue}</b>` : ''}`);
        if (unknown.length) parts.push(`гражданство не указано: <b>${unknown.length}</b> — <a class="link" data-goto="unknown">указать</a>`);
        document.getElementById('f3Summary').innerHTML = parts.length
            ? `<div class="alert ${overdue ? 'alert-error' : 'alert-warning'}"><span>⚠ ${parts.join('; ')}</span></div>`
            : `<div class="alert alert-success"><span>Все иностранцы, которые сейчас живут, поданы.</span></div>`;

        const cntQ = list => list.filter(matches).length;
        if (query) {
            document.getElementById('cntSubmit').textContent = `(${cntQ(people)} из ${people.length})`;
            document.getElementById('cntUnknown').textContent = `(${cntQ(unknown)} из ${unknown.length})`;
            document.getElementById('cntSubmitted').textContent = `(${cntQ(submitted.filter(p => !isGone(p)))} из ${submitted.filter(p => !isGone(p)).length})`;
            document.getElementById('cntSelf').textContent = `(${cntQ(selfStay)} из ${selfStay.length})`;
            document.getElementById('cntSkip').textContent = `(${cntQ(skipped)} из ${skipped.length})`;
        }
        const ready = people.filter(p => !p.issues.length).length;
        const queueBar = portalOn()
            ? `<div class="alert alert-info mb-3 text-sm"><span>Портал на связи. Нажмите <b>«Заполнить на портале»</b> у человека — анкета заполнится там. После Next и после Submit — та же закладка ещё раз (после Submit она возьмёт номер анкеты).</span></div>
              <div class="flex flex-wrap items-center gap-2 mb-3 text-sm"><button class="btn btn-sm btn-outline" data-co="portal-co">Выписка уехавших на портале</button>
              <span class="opacity-70">готовы к выписке: <b id="f3CoReady">${typeof Form3Checkout !== 'undefined' ? Form3Checkout.readyCount() : '…'}</b> — портал перейдёт на список невыписанных, ШРСК сверит его и пришлёт, кого выписать</span></div>`
            : inSideWindow()
            ? `<div class="alert mb-3 text-sm"><span>Нажмите <b>«Скопировать»</b> у человека → на портале New Entry → закладка <b>«ШРСК → Form III»</b>. После Submit — закладка «ШРСК ← номер анкеты»: человек отметится и уйдёт из этого списка.</span></div>`
            : `<div class="flex flex-wrap items-center gap-3 mb-3">
            <button class="btn btn-primary btn-lg" data-act="portal">Открыть портал FRRO</button>
            <span class="text-sm opacity-70 max-w-md">Портал откроется в новой вкладке. Войдите и нажмите закладку <b>«ШРСК ↔ FRRO»</b> — сбоку откроется маленькое окно ШРСК: в нём подать и выписать.</span>
            ${people.length ? `<button class="btn btn-sm btn-ghost" data-act="queue" ${ready ? '' : 'disabled'}>Скопировать всех готовых (${ready})</button>${q(COPY_TIP)}` : ''}
            </div>`;
        document.getElementById('listSubmit').innerHTML = queueBar + (people.length ? (cntQ(people) ? table(people, 'submit') : nothingFound)
            : '<div class="opacity-60 p-4">Нет иностранцев без анкеты.</div>');
        document.getElementById('listUnknown').innerHTML = unknown.length ? (cntQ(unknown) ? unknownTable() : nothingFound)
            : '<div class="opacity-60 p-4">У всех живущих гражданство указано.</div>';
        document.getElementById('listSubmitted').innerHTML = submitted.length ? (cntQ(submitted) ? submittedHtml() : nothingFound)
            : '<div class="opacity-60 p-4">Пока нет поданных анкет.</div>';
        document.getElementById('listSelf').innerHTML = selfStay.length ? (cntQ(selfStay) ? selfTable() : nothingFound)
            : '<div class="opacity-60 p-4">Нет иностранцев, которые по шахматке живут сами.</div>';
        document.getElementById('listSkip').innerHTML = skipped.length ? (cntQ(skipped) ? skipTable() : nothingFound)
            : '<div class="opacity-60 p-4">Сейчас нет живущих с отметкой «Не подаём».</div>';
    }

    // «Не подавать» (ВГ 18.12): кого не регистрируем — видно, и можно вернуть. Команда и волонтёры отдельно от гостей
    const TEAM_CATS = ['10c4c929', 'cdb7a43e'];   // Команда, Волонтёр
    function categoryOf(p) { return p.stay.rows[p.stay.rows.length - 1]; }
    function isTeam(p) { return TEAM_CATS.some(c => (categoryOf(p).category_id || '').startsWith(c)); }
    // Фото штампа о въезде обязательно для команды, волонтёров и внутреннего ретрита: от него «Визы» считают срок (ВГ 23.12).
    // Подачу Form III не держит — у неё свои 24 часа. У OCI срока пребывания нет.
    function stampNeeded(p) { return p.doc?.portal_visa_type !== 'OCI' && (isTeam(p) || p.stay.rows.some(r => r.retreats?.is_internal)); }
    function stampMissing(p) { return stampNeeded(p) && !p.entry?.india_entry_stamp; }
    function skipTable() {
        const block = (title, hint, list) => {
            const rows = list.filter(matches).map(p => `<tr>
                <td><a class="link" href="../vaishnavas/person.html?id=${e(p.v.id)}" target="_blank">${e(nameOf(p.v))}</a><div class="text-xs opacity-70">${e(passLine(p))}</div>
                    <div class="text-xs opacity-70">${p.permit ? '<b>вид на жительство, оформляет сам</b> · ' : ''}${e(p.v.citizenship || 'гражданство не указано')} · ${p.stay.self ? 'самостоятельное проживание' : e(placeOf(p))}</div></td>
                <td class="text-sm">${e(categoryOf(p).resident_categories ? Layout.getName(categoryOf(p).resident_categories) : '—')}</td>
                <td class="whitespace-nowrap">${fmtDate(p.stay.check_in)} → ${fmtDate(p.stay.check_out)}</td>
                <td><button class="btn btn-xs btn-outline whitespace-nowrap" data-unskip="${skipped.indexOf(p)}" title="Снять галочки «Не подавать прибытие» и «Не выписывать» — человек уйдёт в «Подать»">Вернуть в подачу</button></td>
            </tr>`).join('');
            return `<h3 class="font-semibold mt-4 mb-1">${title} <span class="opacity-60 font-normal">(${list.filter(matches).length})</span></h3>
                <p class="text-sm opacity-70 mb-2">${hint}</p>
                ${rows ? `<div class="overflow-x-auto bg-base-100 rounded-lg"><table class="table table-sm">
                <thead><tr><th>Человек</th><th>Категория</th><th>По шахматке</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
                    : '<div class="opacity-60 px-4 py-2 text-sm">Никого.</div>'}`;
        };
        return `<p class="text-sm opacity-70">У этих людей в шахматке «Не подавать прибытие» (или нажали «Не подаём») — в Form III их не регистрируем и не выписываем. Если всё же нужно подать (например, вернулся из поездки) — «Вернуть в подачу».</p>`
            + block('Команда и волонтёры', 'Живут подолгу; часто регистрируются в FRRO сами (RC/RP).', skipped.filter(isTeam))
            + block('Гости', 'Приезжают разово — проверьте, точно ли не подаём.', skipped.filter(p => !isTeam(p)));
    }

    async function unskipArrival(p) {
        if (!p || !confirm(`${nameOf(p.v)}: вернуть в подачу Form III?\n\n${p.permit ? 'Снимется отметка «Вид на жительство» — и здесь, и в «Визах». ' : ''}Снимутся галочки «Не подавать прибытие» и «Не выписывать» в проживании — человек появится в «Подать». Даты в шахматке не меняются.`)) return;
        if (p.permit) {
            const res = await Layout.db.from('visa_people').update({ handled_by: null }).eq('vaishnava_id', p.v.id).eq('handled_by', 'none');
            if (res.error) { Layout.handleError(res.error, 'Вид на жительство'); return; }
        }
        const { error } = await Layout.db.from('residents').update({ form3_skip_arrival: false, form3_skip_checkout: false })
            .in('id', p.stay.rows.map(r => r.id));
        if (error) { Layout.handleError(error, 'Вернуть в подачу'); return; }
        Layout.showNotification(`${nameOf(p.v)}: возвращён в «Подать»`, 'success');
        await load();
        if (typeof Form3Checkout !== 'undefined') Form3Checkout.reload();
    }

    // Иностранцы с «Самостоятельным проживанием» в шахматке. Если на деле живут у нас — указать где, и они перейдут в «Подать»
    function selfTable() {
        const rows = selfStay.map((p, i) => !matches(p) ? '' : `<tr class="f3-row" data-open="self:${i}">
            <td><div class="font-medium">${e(nameOf(p.v))}</div><div class="text-xs opacity-70">${e(passLine(p))}${p.v.citizenship ? ' · ' : ''}${e(p.v.citizenship || '')}</div></td>
            <td class="whitespace-nowrap">${fmtDate(p.stay.check_in)} → ${fmtDate(p.stay.check_out)}</td>
            <td><button class="btn btn-xs btn-outline whitespace-nowrap">Живёт у нас…</button></td></tr>`).join('');
        return `<p class="text-sm opacity-70 mb-2">В шахматке у них «Самостоятельное проживание» — Form III подаёт хозяин жилья. Если Form III подаём мы (живут у нас, но в шахматке не в номере) — откройте и укажите, где живёт; шахматка не меняется.</p>
            <div class="overflow-x-auto bg-base-100 rounded-lg"><table class="table table-sm">
            <thead><tr><th>Человек</th><th>По шахматке</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`;
    }

    function placeSelect(p) {
        const cur = p.entry?.room_id ? 'r:' + p.entry.room_id : p.entry?.building_id ? 'b:' + p.entry.building_id : '';
        const opt = (v, t) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${e(t)}</option>`;
        return `<select id="fPlace" class="select select-bordered select-sm w-full"><option value="">— живёт сам, не у нас —</option>
            ${buildings.map(b => `<optgroup label="${e(Layout.getName(b))}">${opt('b:' + b.id, Layout.getName(b) + ' — номер не важен')}
                ${(b.rooms || []).sort((x, y) => String(x.number).localeCompare(String(y.number), undefined, { numeric: true }))
                    .map(r => opt('r:' + r.id, Layout.getName(b) + ', ' + r.number)).join('')}</optgroup>`).join('')}</select>`;
    }

    // Уехал: дата выезда прошла или выписан. Такие ещё неделю видны отдельным блоком (ВГ 23.12)
    function isGone(p) { return p.stay.check_out < DateUtils.toISO(new Date()) || p.stay.rows[p.stay.rows.length - 1].status === 'checked_out'; }
    function submittedHtml() {
        const here = submitted.filter(p => !isGone(p) && matches(p)).length, gone = submitted.filter(p => isGone(p) && matches(p)).length;
        return (here ? table(submitted, 'submitted', p => !isGone(p)) : '<div class="opacity-60 p-4">Среди живущих сейчас поданных анкет нет.</div>')
            + (gone ? `<h3 class="font-semibold mt-6 mb-2">Уехали за последнюю неделю <span class="opacity-60 font-normal">(${gone})</span></h3>${table(submitted, 'submitted', isGone)}` : '');
    }

    function table(list, kind, only) {
        const rows = list.map((p, i) => {
            if (!matches(p) || (only && !only(p))) return '';
            const issues = p.issues;
            const status = kind === 'submit'
                ? (issues.length
                    ? `<span class="text-warning font-medium">⚠ ${issues.length}</span> <span class="text-xs opacity-80">${e(issues.slice(0, 3).join('; '))}${issues.length > 3 ? '…' : ''}</span>`
                    : `<div class="flex items-center gap-2"><span class="badge badge-success whitespace-nowrap">Готово к подаче</span>
                        <button class="btn btn-xs btn-primary whitespace-nowrap" data-copy="${i}" title="Скопировать данные для закладки «ШРСК → Form III» на портале">Скопировать для портала</button>${q(COPY_TIP)}</div>`)
                : `<span class="font-mono">${e(p.entry.form3_id || '—')}</span> <span class="text-xs opacity-70">${fmtDate(DateUtils.toISO(new Date(p.entry.submitted_at)))}</span>`;
            return `<tr class="f3-row" data-open="${kind}:${i}">
                <td><div class="font-medium">${e(nameOf(p.v))}</div><div class="text-xs opacity-70">${e(passLine(p))}${p.v.citizenship ? ' · ' : ''}${e(p.v.citizenship || '')} · ${e(placeOf(p))}</div>
                    ${p.stay.runBack ? '<div class="text-xs font-semibold">Вернулся с визарана: новая анкета</div>' : ''}
                    ${stampMissing(p) ? '<div class="text-xs text-error font-semibold">⚠ Нет даты штампа о въезде</div>' : ''}
                    ${kind !== 'submit' || issues.length ? ''
                        : portalOn() ? `<button class="btn btn-sm btn-primary mt-1 whitespace-nowrap" data-fill="${i}" title="Заполнить анкету этого человека на портале">Заполнить на портале</button>${q('Анкета заполнится на портале сама. Проверьте дату и время заезда → Next → закладка ещё раз (фото) → Next → Submit → сразу закладка ещё раз (номер уйдёт в ШРСК).')}`
                        : inSideWindow() ? `<button class="btn btn-sm btn-primary mt-1 whitespace-nowrap" data-copy="${i}" title="Скопировать данные — потом на портале закладка «ШРСК → Form III»">Скопировать</button>` : ''}</td>
                <td class="whitespace-nowrap">${fmtDate(p.arrival.date)}${p.arrival.time ? ' ' + e(p.arrival.time) : ''} → ${fmtDate(expectedCheckout(p))}</td>
                <td>${kind === 'submit' ? deadlineBadge(p) : ''}</td>
                ${kind === 'submit' ? `<td><button class="btn btn-xs btn-ghost whitespace-nowrap" data-already="${i}" title="Анкета уже подана на портале раньше — убрать из списка">Уже подана</button>${q(ALREADY_TIP)}
                    <button class="btn btn-xs btn-ghost whitespace-nowrap" data-skip="people:${i}" title="Этого человека в Form III не регистрируем (как галочка «Не подавать прибытие» в шахматке) — не встанет и в выписку">Не подаём</button>${q(SKIP_TIP)}</td>` : '<td></td>'}
                <td>${status}</td>
            </tr>`;
        }).join('');
        return `<div class="overflow-x-auto bg-base-100 rounded-lg"><table class="table table-sm">
            <thead><tr><th>Человек</th><th>Заезд → выезд</th><th>${kind === 'submit' ? 'Срок' : ''}</th><th>${kind === 'submit' ? 'Что не хватает' : 'Анкета'}</th><th></th></tr></thead>
            <tbody>${rows}</tbody></table></div>`;
    }

    function unknownTable() {
        const rows = unknown.map((p, i) => !matches(p) ? '' : `<tr>
            <td><a class="link" href="../vaishnavas/person.html?id=${e(p.v.id)}" target="_blank">${e(nameOf(p.v))}</a><div class="text-xs opacity-70">${e(passLine(p))}</div>
                <div class="text-xs opacity-70">${p.stay.self ? 'Самостоятельное проживание' : e(placeOf(p))}</div></td>
            <td class="whitespace-nowrap">${fmtDate(p.stay.check_in)} → ${fmtDate(p.stay.check_out)}</td>
            <td class="whitespace-nowrap">
                <button class="btn btn-xs" data-cit="${i}:IND">Индия</button>
                <button class="btn btn-xs btn-outline" data-cit="${i}:ask">Иностранец…</button>
                <button class="btn btn-xs btn-ghost" data-skip="unknown:${i}" title="Этого человека в Form III не регистрируем — не встанет и в выписку">Не подаём</button>${q(SKIP_TIP)}
                <button class="btn btn-xs btn-ghost" data-permit="${i}">Вид на жительство</button>${q(PERMIT_TIP)}
            </td></tr>`).join('');
        return `<p class="text-sm opacity-70 mb-2">Иностранец — каждый, у кого нет индийского паспорта. Укажите гражданство; у иностранцев оно потом уточнится по паспорту.</p>
            <div class="overflow-x-auto bg-base-100 rounded-lg"><table class="table table-sm">
            <thead><tr><th>Человек</th><th>Заезд → выезд</th><th>Гражданство</th></tr></thead><tbody>${rows}</tbody></table></div>`;
    }

    // ==================== КАРТОЧКА ====================
    let current = null;

    function openPerson(p) {
        current = p;
        const { v, doc } = p;
        const en = p.entry || {};
        const inp = (id, val, type = 'text', extra = '') =>
            `<input id="${id}" type="${type}" class="input input-bordered input-sm w-full" value="${e(val ?? '')}" ${extra}>`;
        const field = (label, html) => `<div><div class="f3-label">${label}</div>${html}</div>`;
        const issues = p.issues;
        const purpose = purposeOf(p);

        document.getElementById('personModalBody').innerHTML = `
            <div class="flex items-start gap-4 mb-3">
                <div id="f3PhotoDrop" data-act="upload" class="w-20 h-24 rounded cursor-pointer border-2 border-dashed border-transparent hover:border-primary" title="Нажмите или перетащите файл, чтобы загрузить фото">
                ${photoOf(v) ? `<img src="${e(photoOf(v))}" class="w-20 h-24 object-cover rounded" alt="">` : '<div class="w-full h-full bg-base-200 rounded flex items-center justify-center text-xs text-center opacity-60">нет фото —<br>перетащите</div>'}
                <div class="text-[10px] text-center mt-1 leading-tight">${v.form3_photo_path ? 'фото для FRRO' : v.photo_url ? 'личное фото — загрузите паспортное' : ''}</div>
                </div>
                <div class="flex-1">
                    <h3 class="text-lg font-bold">${e(nameOf(v))}</h3>
                    <div class="text-sm opacity-70">${e(placeOf(p))} · ${fmtDate(p.stay.check_in)} → ${fmtDate(p.stay.check_out)}</div>
                    <a class="link text-sm" href="../vaishnavas/person.html?id=${e(v.id)}" target="_blank">Карточка контакта</a>
                    ${p.entry?.submitted_at ? `<div class="mt-1 text-sm">Подана: <b class="font-mono">${e(en.form3_id || '')}</b>, ${fmtDate(DateUtils.toISO(new Date(en.submitted_at)))}</div>` : `<div class="mt-1">${deadlineBadge(p)}</div>`}
                </div>
            </div>
            ${issues.length ? `<div class="alert alert-warning mb-3 text-sm"><div><b>⚠ ${issues.length}:</b><ul class="list-disc ml-5">${issues.map(i => `<li>${e(i)}</li>`).join('')}</ul></div></div>` : '<div class="alert alert-success mb-3 text-sm">Всё заполнено — готово к подаче.</div>'}
            ${stampMissing(p) ? `<div class="alert alert-error mb-3 text-sm"><div><b>⚠ Нет даты штампа о въезде в Индию.</b> Попросите фото страницы паспорта со штампом, впишите дату ниже и отметьте «сверено с фото». Подать Form III можно и без этого.</div></div>`
                : en.india_entry_stamp || stampNeeded(p) || doc?.portal_visa_type === 'OCI' ? '' : '<p class="text-sm mb-3">Попросите и фото штампа о въезде в Индию: для гостей желательно, но не обязательно.</p>'}

            <h4 class="font-semibold mt-2 mb-2">Паспорт <span class="text-xs font-normal opacity-60">(видят только суперпользователи)</span></h4>
            <div class="grid grid-cols-2 md:grid-cols-3 gap-3">
                ${field('Фамилия латиницей', inp('fSurname', doc?.passport_surname, 'text', 'style="text-transform:uppercase"'))}
                ${field('Имя латиницей', inp('fGiven', doc?.passport_given_name, 'text', 'style="text-transform:uppercase"'))}
                ${field('Номер паспорта', inp('fPassport', doc?.passport_number, 'text', 'style="text-transform:uppercase"'))}
                ${field('Гражданство (ISO3)', inp('fCitizenship', v.citizenship, 'text', 'maxlength="3" style="text-transform:uppercase"'))}
                ${field('Дата рождения', inp('fBirth', v.birth_date, 'date'))}
                ${field('Пол', `<select id="fGender" class="select select-bordered select-sm w-full">
                    <option value="">—</option><option value="male" ${v.gender === 'male' ? 'selected' : ''}>Мужской</option>
                    <option value="female" ${v.gender === 'female' ? 'selected' : ''}>Женский</option></select>`)}
                ${field('Паспорт действует до', inp('fPassExp', doc?.passport_expiry, 'date'))}
            </div>

            <h4 class="font-semibold mt-4 mb-2">Виза</h4>
            <div class="grid grid-cols-2 md:grid-cols-3 gap-3">
                ${field('Номер визы / ETA / OCI', inp('fVisaNum', doc?.visa_number, 'text', 'style="text-transform:uppercase"'))}
                ${field('Вид визы', `<select id="fVisaType" class="select select-bordered select-sm w-full"><option value="">—</option>
                    ${Object.entries(VISA_TYPES).map(([k, n]) => `<option value="${k}" ${v.visa_type === k ? 'selected' : ''}>${n}</option>`).join('')}</select>`)}
                ${field('Виза до', inp('fVisaExp', v.visa_expiry, 'date'))}
                ${field('Тип на портале', inp('fPortalType', doc?.portal_visa_type, 'text', 'placeholder="e-VISA" list="dlPortalType"'))}
                ${field('Подтип на портале', inp('fPortalSub', doc?.portal_visa_subtype, 'text', 'placeholder="e-TV" list="dlPortalSub"'))}
            </div>
            <datalist id="dlPortalType"><option value="e-VISA"><option value="EMPLOYMENT VISA"><option value="MISCELLANEOUS VISA"><option value="TOURIST VISA"><option value="STUDENT VISA"><option value="FAMILY VISA"><option value="OCI"></datalist>
            <datalist id="dlPortalSub"><option value="e-TV"><option value="E2"><option value="E3"><option value="X-2"><option value="S-3"><option value="F"><option value="TOURIST VISA"></datalist>

            <h4 class="font-semibold mt-4 mb-2">Контакты</h4>
            <div class="grid grid-cols-2 md:grid-cols-3 gap-3">
                ${field('Индийский телефон', inp('fPhone', v.indian_phone, 'tel', `placeholder="${v.phone ? 'нет — пойдёт ' + e(v.phone) : '10 цифр'}"`))}
                ${field('Почта', inp('fEmail', v.email, 'email'))}
            </div>

            <h4 class="font-semibold mt-4 mb-2">Этот заезд</h4>
            <div class="grid grid-cols-2 md:grid-cols-3 gap-3">
                ${field('Дата приезда', inp('fArrDate', p.arrival.date, 'date'))}
                ${field(`Время приезда${p.arrival.fromMark ? ' <span class="opacity-60">(по отметке «заехал»)</span>' : ''}`, inp('fArrTime', p.arrival.time, 'time'))}
                ${field('Ожидаемый выезд', inp('fCheckout', expectedCheckout(p), 'date'))}
                ${field('Въезд в Индию <span class="opacity-60">(штамп в паспорте)</span>', inp('fIndia', en.india_entry_on, 'date') + `<label class="flex items-center gap-2 text-xs mt-1 cursor-pointer"><input type="checkbox" id="fStamp" class="checkbox checkbox-xs" ${en.india_entry_stamp ? 'checked' : ''}>сверено с фото штампа</label>`)}
                ${field('Откуда прибыл', inp('fFrom', en.arrived_from, 'text', 'placeholder="город"'))}
                ${field('Где жил до этого', inp('fPrev', en.previous_place, 'text'))}
                ${p.stay.self ? field('Где живёт у нас <span class="opacity-60">(в шахматке — сам)</span>', placeSelect(p)) : ''}
                ${field('Цель визита', `<select id="fPurpose" class="select select-bordered select-sm w-full"><option value="">— спросить —</option>
                    ${PURPOSES.map(x => `<option ${purpose === x ? 'selected' : ''}>${x}</option>`).join('')}</select>`)}
            </div>
            <p class="text-xs opacity-70 mt-1">Дата приезда — фактическая из шахматки. Если по правилу FRRO нужна другая — правьте сами. Въезд в Индию на портал не идёт: по нему раздел «Визы» считает 90 дней туристической визы. Вернулся после виза-рана — впишите новый.</p>

            <div class="flex flex-wrap gap-2 mt-5">
                <button class="btn btn-primary btn-sm" data-act="save">Сохранить</button>
                <button class="btn btn-sm" data-act="copy" ${issues.length ? 'disabled title="Сначала разберите все ⚠ и сохраните"' : ''}>Скопировать для портала</button>${q(COPY_TIP)}
                <button class="btn btn-sm btn-ghost" data-act="upload">Загрузить фото</button>
                ${photoOf(v) ? '<button class="btn btn-sm btn-ghost" data-act="photo">Скачать фото</button>' : ''}
                ${!p.entry?.submitted_at ? `<button class="btn btn-sm btn-success" data-act="submitted" ${issues.length ? 'disabled' : ''}>Анкета подана…</button>${q('Номер не попал в ШРСК сам — впишите номер анкеты с портала (12 знаков), потом вверху «Синхронизировать с порталом».')}
                <button class="btn btn-sm btn-outline" data-act="already" title="Подана на портале раньше, до раздела — без проверки полей">Уже подана ранее</button>${q(ALREADY_TIP)}` : ''}
            </div>`;
        document.getElementById('personModal').showModal();
    }

    const val = id => {
        const x = document.getElementById(id).value.trim();
        return x === '' ? null : x;
    };
    const up = id => val(id)?.toUpperCase().replace(/\s+/g, ' ') ?? null;

    async function save() {
        const p = current;
        const vUpd = {
            citizenship: up('fCitizenship'), birth_date: val('fBirth'), gender: val('fGender'),
            visa_type: val('fVisaType'), visa_expiry: val('fVisaExp'),
            indian_phone: val('fPhone'), email: val('fEmail')
        };
        const docRow = {
            vaishnava_id: p.v.id,
            passport_number: up('fPassport')?.replace(/\s/g, '') ?? null,
            passport_surname: up('fSurname'), passport_given_name: up('fGiven'),
            passport_expiry: val('fPassExp'), visa_number: up('fVisaNum')?.replace(/\s/g, '') ?? null,
            portal_visa_type: portalVisa(val('fPortalType'), val('fPortalSub')).type,
            portal_visa_subtype: portalVisa(val('fPortalType'), val('fPortalSub')).sub,
            updated_at: new Date().toISOString(), updated_by: window.currentUser?.vaishnava_id || null
        };
        const enRow = {
            vaishnava_id: p.v.id, resident_id: p.stay.rows[0].id,
            arrival_date: val('fArrDate'), arrival_time: val('fArrTime'),
            india_entry_on: val('fIndia'), india_entry_stamp: document.getElementById('fStamp').checked, expected_checkout: val('fCheckout'), arrived_from: val('fFrom'),
            previous_place: val('fPrev'), purpose: val('fPurpose'),
            updated_at: new Date().toISOString()
        };
        if (p.stay.self) {
            const pl = val('fPlace') || '';
            const room = pl.startsWith('r:') ? pl.slice(2) : null;
            enRow.room_id = room;
            enRow.building_id = room ? buildings.find(b => (b.rooms || []).some(r => r.id === room))?.id ?? null
                : pl.startsWith('b:') ? pl.slice(2) : null;
        }

        if (enRow.india_entry_stamp && !enRow.india_entry_on) { Layout.showNotification('Отмечено «сверено с фото штампа», а даты въезда нет', 'error'); return false; }
        if (enRow.india_entry_on && enRow.india_entry_on > (enRow.arrival_date || DateUtils.toISO(new Date()))) {
            Layout.showNotification('Въезд в Индию позже приезда к нам — проверьте дату', 'error');
            return false;
        }
        const r1 = await Layout.db.from('vaishnavas').update(vUpd).eq('id', p.v.id);
        if (r1.error) { Layout.handleError(r1.error, 'Карточка'); return false; }
        const r2 = await Layout.db.from('vaishnava_documents').upsert(docRow);
        if (r2.error) { Layout.handleError(r2.error, 'Документы'); return false; }
        const r3 = p.entry
            ? await Layout.db.from('form3_entries').update(enRow).eq('id', p.entry.id)
            : await Layout.db.from('form3_entries').insert(enRow);
        if (r3.error) { Layout.handleError(r3.error, 'Анкета'); return false; }

        Layout.showNotification('Сохранено', 'success');
        const vid = p.v.id, cin = p.stay.check_in;
        await load();
        const again = [...people, ...submitted, ...selfStay].find(x => x.v.id === vid && x.stay.check_in === cin);
        if (again) openPerson(again); else document.getElementById('personModal').close();
        return true;
    }

    // Тип/подтип визы — так, как они называются в списках портала (ВГ 08.12: «E 2» не находилось, выбирали руками).
    // Подтип точнее типа: E2 → EMPLOYMENT VISA / E2, X2 → MISCELLANEOUS VISA / X-2 (так на портале, ВГ 09.12), S3 → STUDENT VISA / S-3. Незнакомое — как есть.
    function portalVisa(type, sub) {
        const c = x => (x || '').toUpperCase().replace(/[\s\-_.\/]/g, '');
        const t = c(type), st = c(sub);
        const num = (re) => (st.match(re) || t.match(re) || [])[1];
        let n;
        if ((n = num(/^E(\d)$/)) || (/^EMPLOY/.test(t) && (n = (st.match(/^E?(\d)$/) || [])[1]))) return { type: 'EMPLOYMENT VISA', sub: 'E' + n };
        if ((n = num(/^X(\d)$/)) || (/^(ENTRY|MISC)/.test(t) && (n = (st.match(/^X?(\d)$/) || [])[1]))) return { type: 'MISCELLANEOUS VISA', sub: 'X-' + n };
        if ((n = num(/^S(\d)$/)) || (/^STUDENT/.test(t) && (n = (st.match(/^S?(\d)$/) || [])[1]))) return { type: 'STUDENT VISA', sub: 'S-' + n };
        if (/^FAMILY/.test(t) || (t === 'F' && (!st || st === 'F'))) return { type: 'FAMILY VISA', sub: 'F' };
        if (t === 'OCI' || st === 'OCI') return { type: 'OCI', sub: 'OCI' };
        if (['ETV', 'ETOURIST', 'ETOURISTVISA'].includes(st || t) || (t === 'EVISA' && !st)) return { type: 'e-VISA', sub: 'e-TV' };
        if (['T', 'TOURIST', 'TOURISTVISA'].includes(t) && (!st || ['T', 'TOURIST', 'TOURISTVISA'].includes(st))) return { type: 'TOURIST VISA', sub: 'TOURIST VISA' };
        return { type: (type || '').trim() || null, sub: (sub || '').trim() || null };
    }

    // Нет индийского телефона — телефон из анкеты, только цифры (портал принимает иностранный номер, ВГ 08.12)
    function portalPhone(v) {
        return (v.indian_phone || v.phone || '').replace(/\D/g, '') || null;
    }

    // Данные для закладки на портале
    function portalData(p) {
        const { v, doc } = p;
        const arr = p.arrival.date, co = expectedCheckout(p);
        const days = Math.round((DateUtils.parseDate(co) - DateUtils.parseDate(arr)) / (24 * HOUR));
        return {
            srsk_form3: 1,
            vid: v.id,
            who: nameOf(v),
            given_name: doc.passport_given_name, surname: doc.passport_surname,
            gender: v.gender === 'male' ? 'Male' : v.gender === 'female' ? 'Female' : '',
            nationality: COUNTRY[v.citizenship] || '', nationality_iso3: v.citizenship,
            dob: v.birth_date, phone: portalPhone(v), email: v.email, special_category: 'Others',
            passport: doc.passport_number, visa_number: doc.visa_number,
            visa_type: portalVisa(doc.portal_visa_type, doc.portal_visa_subtype).type,
            visa_subtype: portalVisa(doc.portal_visa_type, doc.portal_visa_subtype).sub,
            arrived_from: p.entry?.arrived_from, arrival_date: arr, arrival_time: p.arrival.time,
            purpose: purposeOf(p), previous_place: p.entry?.previous_place,
            duration_days: days, expected_checkout: co,
            photo_url: photoOf(v),
            room: placeOf(p)
        };
    }

    async function copyForPortal(p = current) {
        const json = JSON.stringify(portalData(p));
        try {
            await navigator.clipboard.writeText(json);
            Layout.showNotification(`${nameOf(p.v)}: скопировано. На портале New Entry → закладка «ШРСК → Form III».`, 'success');
        } catch {
            prompt('Скопируйте вручную (Cmd+C):', json);
        }
    }

    // Окно ШРСК открыто закладкой с портала: данные уходят туда напрямую (postMessage), без буфера обмена
    // Портал во вкладке с именем: уже открыт — только показать, не перезагружать (там может быть недозаполненная анкета)
    // ВГ 10.12: портал — в новой вкладке, ШРСК остаётся. Маленькое окно ШРСК сбоку открывает закладка «ШРСК ↔ FRRO»
    // (браузер даёт одно новое окно на нажатие). Вкладка с именем: уже открыт — только показать, не перезагружать
    function openPortal() {
        // Эта вкладка сама могла получить имя портала (ушли в ней назад с портала на ШРСК) — тогда портал грузился бы поверх (ВГ 10.12)
        if (window.name === 'srsk_portal') window.name = '';
        const w = window.open(PORTAL + '/formIII/', 'srsk_portal');
        if (!w) Layout.showNotification('Браузер не дал открыть портал — разрешите всплывающие окна для in.rupaseva.com', 'error');
    }

    function fillOnPortal(p) {
        if (!portalOn()) {
            portalWin = null; render();
            Layout.showNotification('Портал не на связи — на портале нажмите закладку «ШРСК → Form III»', 'warning');
            return;
        }
        portalWin.postMessage({ srskFrro: 1, type: 'fill', item: portalData(p) }, PORTAL);
        try { portalWin.focus(); } catch { /* браузер не дал переключить */ }
        Layout.showNotification(`${nameOf(p.v)}: отправлено на портал`, 'success');
    }

    function onPortalMessage(ev) {
        if (ev.origin !== PORTAL || !ev.data || !ev.data.srskFrro || ev.data.type !== 'submit-hello') return;
        ev.source.postMessage({ srskFrro: 1, type: 'submit-got' }, PORTAL);
        portalWin = ev.source;
        // Нажали закладку, когда в окне открыта «Выписка», — остаёмся на ней, там появится «Сверить и выписать на портале» (ВГ 10.12)
        if (!document.querySelector('[data-tab="checkout"]')?.classList.contains('tab-active')) showTab('submit');
        if (typeof Form3Checkout !== 'undefined') Form3Checkout.render();
        load();   // свежий список: кого-то могли подать из другого окна
    }

    // Очередь: все готовые к подаче одним копированием; на портале закладка предлагает их по одному
    async function copyQueue() {
        const items = people.filter(p => !p.issues.length).map(portalData);
        if (!items.length) return;
        const json = JSON.stringify({ srsk_form3_queue: 1, qid: String(Date.now()), items });
        try {
            await navigator.clipboard.writeText(json);
            Layout.showNotification(`Скопировано: ${items.length} чел. На портале: New Entry → поиск по паспорту → закладка «ШРСК → Form III» — она спросит, кого заполнять.`, 'success');
        } catch {
            prompt('Скопируйте вручную (Cmd+C):', json);
        }
    }

    async function downloadPhoto() {
        const p = current;
        try {
            const blob = await (await fetch(photoOf(p.v))).blob();
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = `${(p.doc?.passport_surname || nameOf(p.v)).replace(/[^\wА-Яа-яЁё-]+/g, '_')}_photo.jpg`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        } catch (err) { Layout.handleError(err, 'Фото'); }
    }

    // JPEG → закрытое form3-photos/<id>/… → vaishnavas.form3_photo_path (мигр. 877, ВГ 08.12).
    // Личное фото (photo_url) не трогаем: паспортное видят только сам человек и суперпользователи.
    async function storePhoto(vid, oldPath, blob) {
        const path = `${vid}/${Date.now()}.jpg`;
        const { error: upErr } = await Layout.db.storage.from('form3-photos')
            .upload(path, blob, { contentType: 'image/jpeg', upsert: false });
        if (upErr) throw upErr;
        const { error } = await Layout.db.from('vaishnavas').update({ form3_photo_path: path }).eq('id', vid);
        if (error) throw error;
        if (oldPath) await Layout.db.storage.from('form3-photos').remove([oldPath]);
    }

    // Убрать из личного фото то, что туда раньше ставил Form III (паспортное), — по флагу в очереди
    async function clearPublicPhoto(vid, url) {
        const { error } = await Layout.db.from('vaishnavas').update({ photo_url: null }).eq('id', vid);
        if (error) throw error;
        if (url && url.includes('/vaishnava-photos/')) {
            const oldPath = url.split('/vaishnava-photos/')[1];
            if (oldPath) await Layout.db.storage.from('vaishnava-photos').remove([oldPath]);
        }
    }

    // Очередь фото (мигр. 876, ВГ 08.12): лица из сканов кладёт Claude, страница под входом переносит их в карточки.
    // Уже стоящее фото не трогаем, если в очереди не сказано replace.
    async function takePhotoQueue() {
        if (!window.currentUser?.is_superuser) return;
        const { data: rows, error } = await Layout.db.from('form3_photo_queue')
            .select('id, vaishnava_id, image_base64, replace, clear_photo_url, vaishnavas(photo_url, form3_photo_path, spiritual_name, first_name, last_name)')
            .order('created_at');
        if (error) { Layout.handleError(error, 'Очередь фото'); return; }
        const done = [], kept = [];
        for (const r of rows || []) {
            try {
                const old = r.vaishnavas?.form3_photo_path || null;
                if (old && !r.replace) kept.push(nameOf(r.vaishnavas));
                else {
                    const bin = atob(r.image_base64.replace(/^data:image\/\w+;base64,/, ''));
                    const bytes = new Uint8Array(bin.length);
                    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                    await storePhoto(r.vaishnava_id, old, new Blob([bytes], { type: 'image/jpeg' }));
                    done.push(nameOf(r.vaishnavas));
                }
                if (r.clear_photo_url && r.vaishnavas?.photo_url) await clearPublicPhoto(r.vaishnava_id, r.vaishnavas.photo_url);
                const { error: delErr } = await Layout.db.from('form3_photo_queue').delete().eq('id', r.id);
                if (delErr) throw delErr;
            } catch (err) { Layout.handleError(err, 'Фото из очереди'); }
        }
        if (done.length) Layout.showNotification(`Фото для FRRO поставлено: ${done.join(', ')}`, 'success');
        if (kept.length) Layout.showNotification(`Фото для FRRO уже было, не заменено: ${kept.join(', ')}`, 'info');
    }

    // Фото для FRRO (паспортное) → закрытое хранилище, под входом пользователя; личное фото не трогаем.
    // Пропорции сохраняем (для портала нужен портрет), длинная сторона до 1000 px.
    async function uploadPhoto(file) {
        const p = current;
        if (!p || !file) return;
        if (!/^image\//.test(file.type)) { Layout.showNotification('Нужна картинка (JPEG, PNG, HEIC не подходит)', 'error'); return; }
        try {
            const img = await new Promise((resolve, reject) => {
                const i = new Image();
                i.onload = () => resolve(i);
                i.onerror = () => reject(new Error('Не удалось открыть картинку'));
                i.src = URL.createObjectURL(file);
            });
            const k = Math.min(1, 1000 / Math.max(img.width, img.height));
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(img.width * k);
            canvas.height = Math.round(img.height * k);
            canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
            URL.revokeObjectURL(img.src);
            const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.9));
            await storePhoto(p.v.id, p.v.form3_photo_path, blob);
            Layout.showNotification('Фото для FRRO загружено (личное фото контакта не тронуто)', 'success');
            const vid = p.v.id, cin = p.stay.check_in;
            await load();
            const again = [...people, ...submitted, ...selfStay].find(x => x.v.id === vid && x.stay.check_in === cin);
            if (again) openPerson(again);
        } catch (err) {
            Layout.handleError(err, 'Фото');
        }
    }

    function pickPhoto() {
        let input = document.getElementById('f3PhotoInput');
        if (!input) {
            input = document.createElement('input');
            input.type = 'file';
            input.accept = 'image/jpeg,image/png,image/webp';
            input.id = 'f3PhotoInput';
            input.className = 'hidden';
            input.addEventListener('change', () => { uploadPhoto(input.files[0]); input.value = ''; });
            document.body.appendChild(input);
        }
        input.click();
    }

    async function markSubmitted() {
        const id = prompt('Номер анкеты Form III с портала (например 161126HACGQH):');
        if (!id) return;
        const form3Id = id.trim().toUpperCase();
        if (!/^[0-9A-Z]{8,20}$/.test(form3Id)) { Layout.showNotification('Номер анкеты выглядит неверно', 'error'); return; }
        if (!(await save())) return;
        const p = [...people, ...submitted].find(x => x.v.id === current.v.id && x.stay.check_in === current.stay.check_in);
        if (!p?.entry) return;
        const { error } = await Layout.db.from('form3_entries').update({
            form3_id: form3Id, submitted_at: new Date().toISOString(),
            submitted_by: window.currentUser?.vaishnava_id || null, updated_at: new Date().toISOString()
        }).eq('id', p.entry.id);
        if (error) { Layout.handleError(error, 'Анкета'); return; }
        Layout.showNotification('Отмечено как поданное', 'success');
        await arriveIfNeeded(p);
        document.getElementById('personModal').close();
        await load();
    }

    // Анкета подана на портале раньше (до раздела в ШРСК): убрать из «Подать» без проверки полей.
    // Номер — по желанию (пригодится для выписки).
    async function markAlready(p) {
        const raw = prompt(`${nameOf(p.v)}: анкета уже подана на портале.\nНомер анкеты Form III, если знаете (можно оставить пустым):`, p.entry?.form3_id || '');
        if (raw == null) return;
        const form3Id = raw.trim().toUpperCase() || null;
        if (form3Id && !/^[0-9A-Z]{8,20}$/.test(form3Id)) { Layout.showNotification('Номер анкеты выглядит неверно', 'error'); return; }
        if (await setSubmitted(p, form3Id, 'Подана на портале раньше — отмечено кнопкой «Уже подана»'))
            Layout.showNotification('Отмечено: анкета уже подана', 'success');
    }

    // «Не подаём» (ВГ 12.12) — то же, что галочки в шахматке (849): не подавать прибытие и не выписывать
    async function skipArrival(p) {
        if (!p || !confirm(`${nameOf(p.v)}: в Form III не регистрируем?\n\nУйдёт из списка «Подать» во вкладку «Не подавать» и не встанет в «Выписку». Вернуть — там же, «Вернуть в подачу».`)) return;
        const { error } = await Layout.db.from('residents').update({ form3_skip_arrival: true, form3_skip_checkout: true })
            .in('id', p.stay.rows.map(r => r.id));
        if (error) { Layout.handleError(error, 'Не подаём'); return; }
        Layout.showNotification(`${nameOf(p.v)}: в Form III не подаём`, 'success');
        await load();
        if (typeof Form3Checkout !== 'undefined') Form3Checkout.reload();
    }

    // Вид на жительство (ВГ 23.12): отметка на человеке, общая с «Визами» (visa_people.handled_by = none)
    async function setPermit(p) {
        if (!p || !confirm(`${nameOf(p.v)}: вид на жительство, документы оформляет сам?\n\nНе будем подавать Form III и FRRO и не будем напоминать в «Визах», в том числе в следующие приезды. Вернуть — вкладка «Не подавать».`)) return;
        const tbl = () => Layout.db.from('visa_people');
        const old = await tbl().select('id').eq('vaishnava_id', p.v.id);
        const { error } = old.error ? old : old.data.length
            ? await tbl().update({ handled_by: 'none' }).eq('vaishnava_id', p.v.id)
            : await tbl().insert({ vaishnava_id: p.v.id, handled_by: 'none' });
        if (error) { Layout.handleError(error, 'Вид на жительство'); return; }
        Layout.showNotification(`${nameOf(p.v)}: отмечен вид на жительство`, 'success');
        await load();
        if (typeof Form3Checkout !== 'undefined') Form3Checkout.reload();
    }

    // Отметить анкету поданной (создаёт запись заезда, если её нет)
    async function setSubmitted(p, form3Id, note) {
        const row = {
            form3_id: form3Id, submitted_at: new Date().toISOString(),
            submitted_by: window.currentUser?.vaishnava_id || null,
            notes: [p.entry?.notes, note].filter(Boolean).join('\n') || null,
            updated_at: new Date().toISOString()
        };
        const { error } = p.entry
            ? await Layout.db.from('form3_entries').update(row).eq('id', p.entry.id)
            : await Layout.db.from('form3_entries').insert({
                ...row, vaishnava_id: p.v.id, resident_id: p.stay.rows[0].id,
                arrival_date: p.stay.check_in, expected_checkout: p.stay.check_out });
        if (error) { Layout.handleError(error, 'Анкета'); return false; }
        await arriveIfNeeded(p);
        document.getElementById('personModal').close();
        await load();
        return true;
    }

    // Анкета подана — человек точно приехал: в шахматке «Заселить», если ещё не заселён (ВГ 10.12).
    // Как кнопка «Заселить» в шахматке: status confirmed + arrived_at = сейчас; только заезд этого приезда, уже наступивший
    async function arriveIfNeeded(p) {
        const ids = p.stay.rows.filter(r => r.check_in === p.stay.check_in && !r.arrived_at
            && ['confirmed', 'booked'].includes(r.status) && r.check_in <= DateUtils.toISO(new Date())).map(r => r.id);
        if (!ids.length) return;
        const { data, error } = await Layout.db.from('residents')
            .update({ status: 'confirmed', arrived_at: new Date().toISOString() })
            .in('id', ids).is('arrived_at', null).select('id');
        if (error) { Layout.showNotification(`${nameOf(p.v)}: анкета отмечена, но в шахматке не заселён — ${error.message}`, 'warning'); return; }
        if (data?.length) Layout.showNotification(`${nameOf(p.v)}: заселён в шахматке`, 'success');
    }

    // Номер анкеты пришёл с портала закладкой «ШРСК ← номер анкеты»: #submitted=ID&v=<id контакта>
    async function takeSubmittedFromHash() {
        const h = new URLSearchParams(location.hash.slice(1));
        const claimId = (h.get('claim') || '').toUpperCase();
        if (claimId) {
            history.replaceState(null, '', location.pathname + location.search);
            if (!/^[0-9A-Z]{8,20}$/.test(claimId)) { Layout.showNotification('С портала пришёл странный номер анкеты: ' + claimId, 'error'); return; }
            if (typeof Form3Checkout !== 'undefined') Form3Checkout.claim(claimId);
            return;
        }
        const form3Id = (h.get('submitted') || '').toUpperCase();
        const vid = h.get('v');
        if (!form3Id) return;
        history.replaceState(null, '', location.pathname + location.search);
        if (!/^[0-9A-Z]{8,20}$/.test(form3Id)) { Layout.showNotification('С портала пришёл странный номер анкеты: ' + form3Id, 'error'); return; }
        const all = [...people, ...submitted];
        const p = vid ? (people.find(x => x.v.id === vid) || all.find(x => x.v.id === vid)) : null;
        if (!p) {
            Layout.showNotification(`Номер ${form3Id} пришёл с портала, но человек не найден среди живущих. Впишите его в карточке кнопкой «Анкета подана…».`, 'warning');
            return;
        }
        if (p.entry?.form3_id === form3Id) { Layout.showNotification(`${nameOf(p.v)}: анкета ${form3Id} уже отмечена`, 'info'); return; }
        const msg = `${nameOf(p.v)}: отметить анкету ${form3Id} как поданную?` +
            (p.entry?.form3_id ? `\n\nСейчас в ШРСК записан другой номер: ${p.entry.form3_id} — он будет заменён.` : '') +
            '\n\nОтмечайте только после Submit на портале (после Next номер уже есть, но это ещё черновик).';
        // ok=1 — уже подтвердили на портале (закладка), второй раз не спрашиваем; спросим только при замене номера
        if ((h.get('ok') !== '1' || p.entry?.form3_id) && !confirm(msg)) return;
        if (await setSubmitted(p, form3Id, null)) Layout.showNotification(`${nameOf(p.v)}: анкета ${form3Id} отмечена поданной`, 'success');
    }

    // ==================== НОВЫЙ ИНОСТРАНЕЦ ====================
    // Контакт сразу с паспортными данными; потом его заселяют в шахматке — и он появляется в «Подать».
    const titleCase = s => (s || '').toLowerCase().replace(/(^|[\s-])\S/g, m => m.toUpperCase());

    function openNew() {
        const inp = (id, label, extra = '') => `<div><div class="f3-label">${label}</div>
            <input id="${id}" class="input input-bordered input-sm w-full" ${extra}></div>`;
        document.getElementById('newModalBody').innerHTML = `
            <h3 class="text-lg font-bold mb-1">Новый иностранец</h3>
            <p class="text-sm opacity-70 mb-3">Создаёт контакт с паспортными данными. Потом заселите его в шахматке — и он появится в «Подать».</p>
            <div class="grid grid-cols-2 gap-3">
                ${inp('nSurname', 'Фамилия латиницей, как в паспорте *', 'style="text-transform:uppercase"')}
                ${inp('nGiven', 'Имя латиницей, как в паспорте *', 'style="text-transform:uppercase"')}
                ${inp('nLast', 'Фамилия в карточке', 'placeholder="как в паспорте или по-русски"')}
                ${inp('nFirst', 'Имя в карточке', 'placeholder="как в паспорте или по-русски"')}
                ${inp('nSpiritual', 'Духовное имя (если есть)')}
                ${inp('nCitizenship', 'Гражданство, код из паспорта *', 'maxlength="3" placeholder="RUS" style="text-transform:uppercase"')}
                ${inp('nBirth', 'Дата рождения', 'type="date"')}
                <div><div class="f3-label">Пол</div><select id="nGender" class="select select-bordered select-sm w-full">
                    <option value="">—</option><option value="male">Мужской</option><option value="female">Женский</option></select></div>
                ${inp('nPassport', 'Номер паспорта', 'style="text-transform:uppercase"')}
                ${inp('nPassExp', 'Паспорт действует до', 'type="date"')}
                ${inp('nPhone', 'Телефон')}
                ${inp('nEmail', 'Почта', 'type="email"')}
            </div>
            <div id="nDupes" class="mt-3"></div>
            <div class="flex gap-2 mt-4">
                <button class="btn btn-primary btn-sm" data-act="new-save">Создать контакт</button>
            </div>`;
        // имя в карточке по умолчанию — из латиницы паспорта
        ['Surname', 'Given'].forEach(k => {
            const src = document.getElementById('n' + k), dst = document.getElementById(k === 'Surname' ? 'nLast' : 'nFirst');
            src.addEventListener('input', () => { if (!dst.dataset.touched) dst.value = titleCase(src.value); });
            dst.addEventListener('input', () => { dst.dataset.touched = '1'; });
        });
        document.getElementById('newModal').showModal();
    }

    async function saveNew(force) {
        const nv = id => { const x = document.getElementById(id).value.trim(); return x === '' ? null : x; };
        const surname = nv('nSurname')?.toUpperCase(), given = nv('nGiven')?.toUpperCase();
        const cit = nv('nCitizenship')?.toUpperCase();
        const passport = nv('nPassport')?.toUpperCase().replace(/\s/g, '') || null;
        if (!surname || !given) { Layout.showNotification('Нужны фамилия и имя латиницей', 'warning'); return; }
        if (!cit || !/^[A-Z]{3}$/.test(cit)) { Layout.showNotification('Гражданство — код из трёх латинских букв (RUS, UKR…)', 'warning'); return; }
        if (cit === 'IND') { Layout.showNotification('Гражданин Индии — Form III не нужен', 'warning'); return; }
        const first = nv('nFirst') || titleCase(given), last = nv('nLast') || titleCase(surname);

        // Похожие контакты: тот же паспорт, та же латиница, то же имя в карточке
        if (!force) {
            const found = new Map();
            if (passport) {
                const { data } = await Layout.db.from('vaishnava_documents').select('vaishnava_id').eq('passport_number', passport);
                (data || []).forEach(d => found.set(d.vaishnava_id, 'тот же номер паспорта'));
            }
            const { data: byLatin } = await Layout.db.from('vaishnava_documents').select('vaishnava_id')
                .eq('passport_surname', surname).eq('passport_given_name', given);
            (byLatin || []).forEach(d => found.has(d.vaishnava_id) || found.set(d.vaishnava_id, 'та же фамилия и имя по паспорту'));
            const { data: byName } = await Layout.db.from('vaishnavas').select('id')
                .ilike('last_name', last).ilike('first_name', first).limit(10);
            (byName || []).forEach(d => found.has(d.id) || found.set(d.id, 'то же имя в карточке'));
            if (found.size) {
                const { data: vs } = await Layout.db.from('vaishnavas')
                    .select('id, spiritual_name, first_name, last_name, birth_date').in('id', [...found.keys()]);
                document.getElementById('nDupes').innerHTML = `<div class="alert alert-warning text-sm"><div>
                    <b>⚠ Похоже, такой человек уже есть:</b>
                    <ul class="list-disc ml-5">${(vs || []).map(v => `<li><a class="link" target="_blank" href="../vaishnavas/person.html?id=${e(v.id)}">${e(nameOf(v))}</a>
                        ${v.birth_date ? ', ' + fmtDate(v.birth_date) : ''} — ${e(found.get(v.id))}</li>`).join('')}</ul>
                    <div class="mt-1">Если это он — откройте его карточку и не создавайте новый контакт.</div>
                    <button class="btn btn-xs btn-outline mt-2" data-act="new-force">Это другой человек — создать</button></div></div>`;
                return;
            }
        }

        const { data: created, error } = await Layout.db.from('vaishnavas').insert({
            first_name: first, last_name: last, spiritual_name: nv('nSpiritual'),
            citizenship: cit, birth_date: nv('nBirth'), gender: nv('nGender'),
            phone: nv('nPhone'), email: nv('nEmail')
        }).select('id').single();
        if (error) { Layout.handleError(error, 'Новый контакт'); return; }
        const { error: dErr } = await Layout.db.from('vaishnava_documents').insert({
            vaishnava_id: created.id, passport_number: passport,
            passport_surname: surname, passport_given_name: given, passport_expiry: nv('nPassExp'),
            updated_by: window.currentUser?.vaishnava_id || null
        });
        if (dErr) Layout.handleError(dErr, 'Паспорт');

        document.getElementById('newModalBody').innerHTML = `
            <h3 class="text-lg font-bold mb-2">Контакт создан</h3>
            <p class="mb-3">${e(first)} ${e(last)} (${e(cit)}). Чтобы он появился в «Подать», заселите его в шахматке.</p>
            <div class="flex flex-wrap gap-2">
                <a class="btn btn-primary btn-sm" href="../placement/timeline.html" target="_blank">Открыть шахматку</a>
                <a class="btn btn-sm" href="../vaishnavas/person.html?id=${e(created.id)}" target="_blank">Карточка контакта</a>
            </div>`;
    }

    async function setCitizenship(i, code) {
        const p = unknown[i];
        if (code === 'ask') {
            code = prompt(`Гражданство ${nameOf(p.v)} — трёхбуквенный код как в паспорте (RUS, UKR, DEU…):`);
            if (!code) return;
            code = code.trim().toUpperCase();
            if (!/^[A-Z]{3}$/.test(code)) { Layout.showNotification('Нужен код из трёх латинских букв', 'error'); return; }
        }
        const { error } = await Layout.db.from('vaishnavas').update({ citizenship: code }).eq('id', p.v.id);
        if (error) { Layout.handleError(error, 'Гражданство'); return; }
        await load();
    }

    // ==================== ЗАКЛАДКИ ДЛЯ ПОРТАЛА ====================
    // Исполняются на indianfrro.gov.in по нажатию человека. Номера вписывает закладка, не Claude.
    function bmFill() {
        (async () => {
            const SRSK = '__SRSK_ORIGIN__';
            const sleep = ms => new Promise(r => setTimeout(r, ms));
            const norm = s => (s || '').replace(/\s+/g, ' ').trim().toUpperCase();
            const lsGet = k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (err) { return null; } };
            const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (err) { /* без памяти */ } };
            const onSearch = () => !!document.querySelector('[formcontrolname="getPptnotosearch"]');
            // Запасной путь — буфер («Скопировать для портала» в ШРСК). Очередь живёт на портале (localStorage)
            let txt = '';
            try { txt = await navigator.clipboard.readText(); } catch (err) { /* нет доступа к буферу */ }
            let fresh = null;
            if (txt && txt.indexOf('srsk_form3') >= 0) { try { fresh = JSON.parse(txt); } catch (err) { fresh = null; } }
            let queue = lsGet('srsk_form3_queue');
            if (queue && Date.now() - queue.at > 12 * 3600 * 1000) queue = null;
            let newQueue = false;
            if (fresh && (fresh.srsk_form3_queue || fresh.srsk_form3)) {
                const fq = fresh.srsk_form3_queue
                    ? { qid: fresh.qid, items: fresh.items }
                    : { qid: 'one-' + fresh.vid + '-' + fresh.arrival_date, items: [fresh] };
                if (!queue || queue.qid !== fq.qid) {
                    queue = { qid: fq.qid, items: fq.items, at: Date.now() };
                    lsSet('srsk_form3_queue', queue);
                    lsSet('srsk_form3_done', []);
                    lsSet('srsk_form3_current', null);
                    newQueue = true;
                }
            }
            const qDone = lsGet('srsk_form3_done') || [];
            const left = queue ? queue.items.filter(x => qDone.indexOf(x.vid) < 0) : [];
            // Новая анкета (страница поиска) или некого продолжать — человека выбирают в окне ШРСК (ВГ 09.12):
            // одно маленькое окно сбоку, то же, что у выписки; данные приходят оттуда сами, без вставки
            if (!left.length || (onSearch() && !newQueue)) { await pickInSrsk(); return; }
            let d = left[0];
            const cur = lsGet('srsk_form3_current');
            if (left.length > 1) {
                const def = Math.max(0, left.findIndex(x => x.vid === cur)) + 1;
                const ans = prompt('Кого заполнять? Осталось ' + left.length + ' из ' + queue.items.length + ':\n' +
                    left.map((x, i) => (i + 1) + '. ' + x.who + (x.vid === cur ? '  ← сейчас' : '')).join('\n') +
                    '\n\nНомер (Enter — ' + def + '):', String(def));
                if (ans == null) return;
                const n = parseInt(ans, 10);
                if (!(n >= 1 && n <= left.length)) { alert('Нет такого номера'); return; }
                d = left[n - 1];
            }
            await fill(d, left.length, queue);

            async function pickInSrsk() {
                const feat = 'popup,width=560,height=760,left=' + Math.max(0, screen.availWidth - 580) + ',top=40';
                const w = window.open('', 'srsk_frro', feat);
                if (!w) { alert('Браузер не дал открыть окно ШРСК — разрешите всплывающие окна для портала и нажмите закладку ещё раз.'); return; }
                let blank = false;
                try { blank = w.location.href === 'about:blank'; } catch (err) { blank = false; }   // чужой origin — это уже ШРСК
                if (blank) w.location.href = SRSK + '/reception/form3.html#frro-submit';
                try { w.focus(); } catch (err) { /* */ }
                const st = window.__srskF3 || (window.__srskF3 = {});
                st.got = false;
                if (!st.on) {
                    st.on = true;
                    window.addEventListener('message', ev => {
                        if (ev.origin !== SRSK || !ev.data || !ev.data.srskFrro) return;
                        if (ev.data.type === 'submit-got') st.got = true;
                        else if (ev.data.type === 'fill' && ev.data.item) st.take(ev.data.item);
                    });
                }
                st.take = async item => {
                    if (st.note) st.note.remove();
                    if (!onSearch() && !confirm('Сейчас открыта не страница поиска (New Entry), а анкета.\nЗаполнить её данными: ' + item.who + '?')) return;
                    const q = { qid: 'one-' + item.vid + '-' + item.arrival_date, items: [item], at: Date.now() };
                    lsSet('srsk_form3_queue', q); lsSet('srsk_form3_done', []); lsSet('srsk_form3_current', null);
                    await fill(item, 1, q);
                };
                if (!st.note || !document.body.contains(st.note)) {
                    st.note = document.createElement('div');
                    st.note.style.cssText = 'position:fixed;top:12px;right:12px;z-index:2147483000;max-width:380px;background:#fff;color:#000;border:2px solid #8b5cf6;border-radius:10px;padding:10px 32px 10px 12px;font:14px/1.45 Arial,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.25)';
                    document.body.appendChild(st.note);
                }
                const say = html => {
                    st.note.innerHTML = html + '<button style="position:absolute;top:4px;right:8px;border:0;background:none;font-size:18px;cursor:pointer">×</button>';
                    st.note.querySelector('button').onclick = () => st.note.remove();
                };
                say('<b>ШРСК → Form III</b><br>Открываю окно ШРСК…');
                for (let k = 0; k < 90 && !st.got; k++) {
                    if (w.closed) { say('<b>ШРСК → Form III</b><br>Окно ШРСК закрыто — нажмите закладку ещё раз.'); return; }
                    try { w.postMessage({ srskFrro: 1, type: 'submit-hello' }, SRSK); } catch (err) { /* окно ещё грузится */ }
                    // окно ШРСК открыто на другой странице и молчит — переводим на Form III
                    if (k === 4 && !blank) try { w.location.href = SRSK + '/reception/form3.html#frro-submit'; } catch (err) { /* */ }
                    await sleep(1000);
                }
                say(st.got
                    ? '<b>ШРСК → Form III</b><br>В окне ШРСК нажмите <b>«Заполнить на портале»</b> у человека — анкета заполнится здесь.'
                    : '<b>ШРСК → Form III</b><br>ШРСК не ответил. Войдите в ШРСК в открывшемся окне и нажмите закладку ещё раз.');
            }
        })();

        async function fill(d, leftN, queue) {
            const sleep = ms => new Promise(r => setTimeout(r, ms));
            const norm = s => (s || '').replace(/\s+/g, ' ').trim().toUpperCase();
            const lsGet = k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (err) { return null; } };
            const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (err) { /* без памяти */ } };
            lsSet('srsk_form3_current', d.vid);
            // кого заполняли — для закладки «ШРСК ← номер анкеты»
            lsSet('srsk_form3_last', { vid: d.vid, who: d.who, passport: d.passport, at: Date.now() });
            // для печати: комната, срок, дата рождения — по номеру паспорта
            const ppl = lsGet('srsk_form3_people') || {};
            queue.items.forEach(x => { if (x.passport) ppl[x.passport] = { room: x.room, arr: x.arrival_date, co: x.expected_checkout, dob: x.dob }; });
            lsSet('srsk_form3_people', ppl);
            const done = [], manual = [], changed = [];
            const el = n => document.querySelector('[formcontrolname="' + n + '"]');
            const ddmmyyyy = iso => iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) : '';
            const setInput = (n, v, label, check) => {
                const x = el(n);
                if (!x || v == null || v === '') return;
                if (x.tagName !== 'INPUT' && x.tagName !== 'TEXTAREA') return;
                const before = x.value;
                if (before === String(v)) { done.push(label); return; }
                const ro = x.readOnly;
                x.readOnly = false;
                const proto = x.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
                Object.getOwnPropertyDescriptor(proto, 'value').set.call(x, String(v));
                x.dispatchEvent(new Event('input', { bubbles: true }));
                x.dispatchEvent(new Event('change', { bubbles: true }));
                x.dispatchEvent(new Event('blur', { bubbles: true }));
                x.readOnly = ro;
                if (before) changed.push(label + ': было «' + before + '»');
                if (check) manual.push('проверьте ' + label + ': ' + check); else done.push(label);
            };
            const pick = async (n, wanted, label) => {
                const x = el(n);
                if (!x || !wanted) return;
                if (norm(x.textContent) === norm(wanted)) { done.push(label); return; }
                const trg = x.querySelector('.mat-select-trigger, .mat-mdc-select-trigger') || x;
                trg.click();
                await sleep(500);
                const opts = Array.from(document.querySelectorAll('mat-option, .mat-option, .mat-mdc-option'));
                let o = opts.find(op => norm(op.textContent) === norm(wanted)) ||
                        opts.find(op => norm(op.textContent).indexOf(norm(wanted)) === 0);
                if (o) { o.click(); done.push(label); await sleep(600); return; }
                document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
                const bd = document.querySelector('.cdk-overlay-backdrop');
                if (bd) bd.click();
                manual.push(label + ': выбрать «' + wanted + '»');
                await sleep(400);
            };
            // Шаг 0 — «Search Existing Form III»: паспорт и гражданство из ШРСК → Search → сразу заполняем анкету
            if (el('getPptnotosearch')) {
                if (!d.passport || !d.nationality) { alert(d.who + ': в ШРСК нет номера паспорта или гражданства — поиск заполните вручную.'); return; }
                setInput('getPptnotosearch', d.passport, 'Passport Number');
                await pick('getNationalitytosearch', d.nationality, 'Nationality');
                await pick('gender', d.gender, 'Gender');
                if (manual.length) { alert('ШРСК → Form III: ' + d.who + '\n\nНе получилось:\n• ' + manual.join('\n• ') + '\n\nВыберите вручную, нажмите Search, потом закладку ещё раз.'); return; }
                const btn = Array.from(document.querySelectorAll('button')).find(b => norm(b.textContent) === 'SEARCH');
                if (!btn) { alert('Паспорт и гражданство вписаны, кнопку Search не нашёл — нажмите её и потом закладку ещё раз.'); return; }
                btn.click();
                for (let k = 0; k < 40 && !el('given_name'); k++) await sleep(500);
                if (!el('given_name')) { alert('Search нажат, но анкета не открылась. Когда откроется — нажмите закладку ещё раз.'); return; }
                await sleep(2000); // портал подставляет данные прошлой анкеты (повторный гость)
                done.length = 0;
            }
            // Шаг 1 — личные данные и документы
            setInput('given_name', d.given_name, 'Given Name');
            if (el('surname')) { setInput('surname', d.surname, 'Surname'); await sleep(2500); }
            await pick('gender', d.gender, 'Gender');
            if (d.nationality) await pick('nationality', d.nationality, 'Nationality');
            else if (el('nationality')) manual.push('Nationality: выбрать вручную (код ' + d.nationality_iso3 + ')');
            setInput('dob', ddmmyyyy(d.dob), 'DOB', ddmmyyyy(d.dob));
            setInput('phnnuminind', d.phone, 'Phone in India');
            setInput('emailId', d.email, 'Email');
            await pick('spl_category_code', d.special_category, 'Special Category');
            setInput('passnum', d.passport, 'Passport Number');
            setInput('visanum', d.visa_number, 'Visa Number');
            if (d.visa_type) { await pick('visatype', d.visa_type, 'Visa Type'); await sleep(800); }
            await pick('visasubtype', d.visa_subtype, 'Visa Subtype');
            // Шаг 2 — приезд
            setInput('arrivedFromPlace', d.arrived_from, 'Arrived From');
            setInput('dateOfArrivalInHotel', ddmmyyyy(d.arrival_date), 'Date Of Arrival', ddmmyyyy(d.arrival_date));
            setInput('timeOfArrivalInHotel', d.arrival_time, 'Time Of Arrival', d.arrival_time);
            await pick('purposeOfVisit', d.purpose, 'Purpose Of Visit');
            setInput('previousPlaceStay', d.previous_place, 'Previous Place Of Stay');
            setInput('durationofstay', d.duration_days, 'Duration Of Stay');
            if (el('expectedCheckoutDate')) manual.push('проверьте Expected Checkout Date: ' + ddmmyyyy(d.expected_checkout));
            // Фото (шаг 3 «Photo Upload»): портал ждёт файл в input#imageUpload → обрезка (image-cropper) → Next.
            // Только JPEG, после обрезки 5 КБ – 1 МБ. Уже есть фото на портале (повторный гость) — не трогаем.
            const photoCard = document.querySelector('app-photo-upload, .photo-upload-wrap');
            const photoInput = document.querySelector('input#imageUpload');
            const hasPhoto = photoCard && photoCard.querySelector('img[src^="data:image"]');
            if (photoCard && hasPhoto) {
                done.push('Photo (уже было на портале — не менял)');
            } else if (photoCard && !photoInput) {
                manual.push('Photo: не нашёл кнопку «Upload Photo» — загрузите вручную');
            } else if (photoInput && !d.photo_url) {
                manual.push('Photo: в карточке ШРСК нет фото — загрузите вручную');
            } else if (photoInput) {
                try {
                    const res = await fetch(d.photo_url, { cache: 'no-store' });
                    if (!res.ok) throw new Error('HTTP ' + res.status);
                    const blob = await res.blob();
                    const dt = new DataTransfer();
                    dt.items.add(new File([blob], (d.surname || 'photo') + '.jpeg', { type: 'image/jpeg' }));
                    photoInput.files = dt.files;
                    photoInput.dispatchEvent(new Event('change', { bubbles: true }));
                    // ждём, пока портал покажет обрезку и превью
                    let ok = false;
                    for (let k = 0; k < 20 && !ok; k++) {
                        await sleep(300);
                        ok = !!(photoCard || document).querySelector('image-cropper img, .crop-panel img[src^="data:image"]');
                    }
                    if (ok) done.push('Photo (проверьте рамку обрезки и превью)');
                    else manual.push('Photo: портал не показал фото — загрузите вручную («Скачать фото» в ШРСК)');
                } catch (err) {
                    manual.push('Photo: не удалось взять фото из ШРСК (' + (err && err.message || err) + ') — загрузите вручную');
                }
            }
            if (!done.length && !manual.length) { alert('На этой странице нет полей анкеты Form III. Откройте New Entry.'); return; }
            alert('ШРСК → Form III: ' + d.who +
                '\n\nЗаполнено: ' + (done.join(', ') || '—') +
                (changed.length ? '\n\nБыло на портале иначе (заменено):\n• ' + changed.join('\n• ') : '') +
                (manual.length ? '\n\nПроверьте / сделайте вручную:\n• ' + manual.join('\n• ') : '') +
                (leftN > 1 ? '\n\nВ очереди ещё ' + (leftN - 1) + '.' : '') +
                '\n\nПосле «Next» нажмите закладку ещё раз — заполнит следующий шаг. Submit — вы.');
        }
    }

    // На портале после Submit (или в просмотре анкеты): находит номер анкеты и открывает ШРСК, где его отметят.
    function bmTakeId() {
        let last = null;
        try { last = JSON.parse(localStorage.getItem('srsk_form3_last') || 'null'); } catch (err) { last = null; }
        const re = /\b\d{6}(?=[A-Z0-9]{0,5}[A-Z])[A-Z0-9]{6}\b/g;
        const dlg = document.querySelector('mat-dialog-container');
        let ids = Array.from(new Set(((dlg || document.body).innerText.match(re)) || []));
        // в таблице «Pending for checkout» — строка с паспортом того, кого заполняли
        if (ids.length > 1 && last && last.passport) {
            const row = Array.from(document.querySelectorAll('tr, mat-row, .mat-row, .mat-mdc-row'))
                .find(r => r.innerText.indexOf(last.passport) >= 0 && /\b\d{6}(?=[A-Z0-9]{0,5}[A-Z])[A-Z0-9]{6}\b/.test(r.innerText));
            if (row) ids = Array.from(new Set(row.innerText.match(re) || []));
        }
        if (!ids.length) { alert('Номер анкеты на странице не найден. Откройте подтверждение после Submit или просмотр анкеты (значок глаза).'); return; }
        let id = ids[0];
        if (ids.length > 1) {
            id = (prompt('На странице несколько номеров анкет:\n' + ids.join('\n') + '\n\nКакой отметить?', ids[0]) || '').trim().toUpperCase();
            if (!id) return;
        }
        const feat = 'popup,width=560,height=760,left=' + Math.max(0, screen.availWidth - 580) + ',top=40';
        if (!last || !last.vid || Date.now() - last.at > 6 * 3600 * 1000) {
            // Анкету заполняли на портале руками (ВГ 15.12): чья — спросит ШРСК, прочитав анкету с портала
            if (!confirm('Номер анкеты: ' + id + '.\n\nАнкету заполняли не из ШРСК — в окне ШРСК выберите, чья она. Паспорт, виза и фото подтянутся с портала.\n\nТолько после Submit (после Next номер уже есть, но это ещё черновик).')) return;
            const wc = window.open('__SRSK_ORIGIN__/reception/form3.html#claim=' + encodeURIComponent(id), 'srsk_frro', feat);
            if (!wc) { alert('Браузер не дал открыть окно ШРСК — разрешите всплывающие окна для портала. Номер анкеты: ' + id); return; }
            try { wc.focus(); } catch (err) { /* */ }
            return;
        }
        if (!confirm('Отметить в ШРСК: ' + last.who + ' — анкета ' + id + '?\n\nТолько после Submit (после Next номер уже есть, но это ещё черновик).')) return;
        try {
            const qd = JSON.parse(localStorage.getItem('srsk_form3_done') || '[]');
            if (qd.indexOf(last.vid) < 0) qd.push(last.vid);
            localStorage.setItem('srsk_form3_done', JSON.stringify(qd));
            localStorage.setItem('srsk_form3_current', 'null');
        } catch (err) { /* без очереди */ }
        // То же маленькое окно ШРСК, что у «ШРСК → Form III» и выписки (ВГ 09.12: вкладки плодились). Меняется только #… — без перезагрузки
        const w = window.open('__SRSK_ORIGIN__/reception/form3.html#submitted=' + encodeURIComponent(id) + '&v=' + encodeURIComponent(last.vid) + '&ok=1', 'srsk_frro', feat);
        if (!w) { alert('Браузер не дал открыть окно ШРСК — разрешите всплывающие окна для портала. Номер анкеты: ' + id); return; }
        try { w.focus(); } catch (err) { /* */ }
    }

    function bmPrint() {
        const dlg = document.querySelector('mat-dialog-container');
        if (!dlg) { alert('Откройте просмотр анкеты (значок глаза) и нажмите закладку ещё раз.'); return; }
        // Данные ШРСК внизу: ищем человека по номеру паспорта в анкете
        let ppl = {};
        try { ppl = JSON.parse(localStorage.getItem('srsk_form3_people') || '{}') || {}; } catch (err) { ppl = {}; }
        const text = dlg.innerText;
        const key = Object.keys(ppl).find(k => k && text.indexOf(k) >= 0);
        let x = key ? ppl[key] : null;
        if (!x) {
            // запасной путь: очередь, сохранённая закладкой заполнения
            try {
                const q = JSON.parse(localStorage.getItem('srsk_form3_queue') || 'null');
                const it = q && (q.items || []).find(i => i.passport && text.indexOf(i.passport) >= 0);
                if (it) x = { room: it.room, arr: it.arrival_date, co: it.expected_checkout, dob: it.dob };
            } catch (err) { x = null; }
        }
        const dmy = iso => iso ? iso.slice(8, 10) + '.' + iso.slice(5, 7) + '.' + iso.slice(0, 4) : '—';
        const plural = (n, a, b, c) => { const m = n % 10, h = n % 100; return (m === 1 && h !== 11) ? a : (m >= 2 && m <= 4 && (h < 12 || h > 14)) ? b : c; };
        let foot = '';
        if (x) {
            const lines = [];
            if (x.room) lines.push('Комната: ' + x.room);
            if (x.arr) {
                const days = x.co ? Math.round((new Date(x.co + 'T00:00:00') - new Date(x.arr + 'T00:00:00')) / 864e5) : null;
                lines.push('Срок пребывания по анкете: ' + dmy(x.arr) + ' — ' + dmy(x.co) + (days != null ? ' (' + days + ' ' + plural(days, 'день', 'дня', 'дней') + ')' : ''));
            }
            if (x.dob) {
                const b = new Date(x.dob + 'T00:00:00'), t = new Date();
                let age = t.getFullYear() - b.getFullYear();
                if (t.getMonth() < b.getMonth() || (t.getMonth() === b.getMonth() && t.getDate() < b.getDate())) age--;
                lines.push('Возраст: ' + age + ' ' + plural(age, 'год', 'года', 'лет') + ' (дата рождения ' + dmy(x.dob) + ')');
            }
            foot = '<div style="margin-top:6mm;font-size:10px;line-height:1.5">' + lines.join('<br>') + '</div>';
        } else if (!confirm('Нет данных ШРСК для этой анкеты (комната, срок, возраст) — её заполняли не закладкой. Печатать без них?')) {
            return;
        }
        const w = window.open('', '_blank');
        if (!w) { alert('Браузер заблокировал окно — разрешите всплывающие окна для портала.'); return; }
        w.document.write('<html><head><title>Form III</title><style>' +
            'body{font-family:Arial,sans-serif;font-size:12px;color:#000;margin:12mm}' +
            'button,mat-icon,.mat-dialog-actions,.mat-mdc-dialog-actions{display:none!important}' +
            'table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:4px;color:#000}' +
            'img{max-width:35mm}*{color:#000!important;opacity:1!important}' +
            '</style></head><body>' + dlg.innerHTML + foot + '</body></html>');
        w.document.close();
        setTimeout(() => w.print(), 600);
    }

    function renderBookmarks() {
        const href = fn => 'javascript:' + encodeURIComponent('(' + fn.toString().replace('__SRSK_ORIGIN__', location.origin) + ')()');
        document.getElementById('bookmarksPane').innerHTML = `
            <div class="bg-base-100 rounded-lg p-4 space-y-4 max-w-3xl">
                <div class="font-semibold">Запасные закладки (по отдельности)</div>
                <p class="text-sm opacity-70">Нужны, только если одна закладка «ШРСК ↔ FRRO» выше не работает в вашем браузере. Печать анкеты — по-прежнему отдельной закладкой.</p>
                <div class="flex flex-wrap gap-3">
                    <a class="btn btn-primary f3-bm" href="${href(bmFill)}" title="Перетащите на панель закладок">ШРСК → Form III</a>
                    <a class="btn f3-bm" href="${href(bmTakeId)}" title="Перетащите на панель закладок">ШРСК ← номер анкеты</a>
                    <a class="btn f3-bm" href="${href(bmPrint)}" title="Перетащите на панель закладок">ШРСК → печать анкеты</a>
                </div>
                <ol class="list-decimal ml-5 text-sm space-y-1">
                    <li>На портале: Form III Details → New Entry (страница «Search Existing Form III»).</li>
                    <li>Нажмите закладку <b>«ШРСК → Form III»</b>. Сбоку откроется маленькое окно ШРСК со списком «Подать» (одно и то же окно — и для выписки; уже открыто — возьмёт его).</li>
                    <li>В этом окне у человека нажмите <b>«Заполнить на портале»</b>. Данные уйдут на портал сами, без копирования: закладка впишет паспорт, гражданство и пол, нажмёт Search и заполнит анкету, в том числе номера паспорта и визы, и покажет, что проверить вручную (даты и время — всегда).</li>
                    <li>После <b>Next</b> нажмите закладку ещё раз — заполнит следующий шаг.</li>
                    <li><b>Фото:</b> на шаге 3 «Photo Upload» нажмите закладку ещё раз — она возьмёт фото из карточки ШРСК и положит в анкету; проверьте рамку обрезки и нажмите Next. Если на портале фото уже есть (гость приезжал раньше) — закладка его не трогает. Не вышло — «Скачать фото» в карточке и загрузить вручную. Submit — вы.</li>
                    <li>После <b>Submit</b> нажмите закладку <b>«ШРСК ← номер анкеты»</b>: она найдёт номер на странице и передаст его в то же окно ШРСК (новой вкладки не будет) — подтвердите, и анкета отмечена поданной. Не нашла — впишите номер кнопкой <b>«Анкета подана…»</b>.</li>
                    <li>Для печати: на портале откройте просмотр анкеты (значок глаза) → закладка <b>«ШРСК → печать анкеты»</b> → «Сохранить как PDF» в Загрузки.</li>
                </ol>
                <div class="text-sm opacity-70">Запасной путь, если окно ШРСК не открылось: «Скопировать для портала» у человека → на портале закладка «ШРСК → Form III».</div>
                <div class="alert text-sm">Закладки «ШРСК → Form III» и «ШРСК ← номер анкеты» обновлены 09.12 (одно окно ШРСК сбоку вместо новых вкладок). Старые удалите с панели и перетащите эти заново — в закладке браузера хранится её старый текст.</div>
            </div>`;
    }

    // ==================== ИНСТРУКЦИИ (ВГ 15.12) ====================
    // Три инструкции для Нитьи — по «?» у вкладок «Подать», «Выписка» и у «Синхронизировать с порталом»
    const HELP_PORTAL = `<h4 class="font-semibold mt-1">Сначала: открыть портал</h4><ol class="list-decimal ml-5 space-y-0.5">
        <li>Ресепшен → Form III → «Открыть портал FRRO».</li>
        <li>Войти на портал: логин, пароль, капча.</li>
        <li>Нажать закладку <b>«ШРСК ↔ FRRO»</b> — сбоку откроется маленькое окно ШРСК.</li></ol>
        <p class="text-sm opacity-80">Окно не открылось — разрешить браузеру всплывающие окна и нажать закладку ещё раз.</p>`;
    const HELP = {
        submit: ['Заселение: подать анкету на приехавшего иностранца', `
        <p><b>Срок — 24 часа с приезда.</b></p>
        <h4 class="font-semibold mt-3">В ШРСК</h4><ol class="list-decimal ml-5 space-y-0.5">
        <li>Человек заселён в шахматке (номер, даты). Без этого его нет в Form III.</li>
        <li>Нет карточки — «+ Новый иностранец», потом заселить в шахматке.</li>
        <li>Попросить у человека четыре фото: паспорт, виза, лицо, штамп о въезде в Индию. Для команды, волонтёров и участников внутреннего ретрита штамп обязателен, для гостей желателен. Без штампа Form III всё равно подаём в срок.</li>
        <li>Вкладка «Подать» → нажать на человека → проверить паспорт, визу, гражданство, телефон, почту, время заезда, фото. Чего не хватает — помечено ⚠. Дописать → «Сохранить».</li></ol>
        ${HELP_PORTAL}
        <h4 class="font-semibold mt-3">На портале</h4><ol class="list-decimal ml-5 space-y-0.5">
        <li>Слева Form III Details → New Entry.</li>
        <li>В окне ШРСК у человека — «Заполнить на портале».</li>
        <li>Проверить глазами дату и время заезда.</li>
        <li>Next → закладка ещё раз.</li>
        <li>Шаг «Photo Upload» → закладка ещё раз (подставит фото) → проверить рамку → Next.</li>
        <li>Проверить сводку → <b>Submit</b> (отменить нельзя).</li>
        <li>Сразу после Submit — закладка ещё раз: номер анкеты попадёт в ШРСК, человек уйдёт в «Живут сейчас, поданы».</li></ol>
        <h4 class="font-semibold mt-3">Заполняли на портале руками, не из ШРСК</h4>
        <p>После Submit — закладка → «ОК» → в ШРСК наверху «Чья это анкета?» → выбрать человека → «Связать». Паспорт, виза и фото подтянутся сами.</p>`],
        sync: ['Синхронизация: подтянуть данные с портала', `
        <p><b>Когда:</b> номер анкеты вписали вручную, а паспорта, визы или фото в ШРСК нет.</p>
        ${HELP_PORTAL}
        <h4 class="font-semibold mt-3">Дальше</h4><ol class="list-decimal ml-5 space-y-0.5">
        <li>Вверху Form III — «Синхронизировать с порталом» → ОК.</li>
        <li>Портал сам перейдёт на список невыписанных — это нормально.</li>
        <li>Подождать: ШРСК допишет паспорт, гражданство, визу, фото. Уже заполненное не трогает.</li>
        <li>Если наверху жёлтый блок «Анкеты с портала ждут ответа» — ответить «Да, это он(а)» / «Нет» или выбрать человека и «Связать».</li>
        <li>Результат — во вкладке «Выписка», журнал сверху.</li></ol>
        <p class="mt-2">На портале ничего не выписывает, только читает.</p>`],
        checkout: ['Выписка: отметить, что гость уехал', `
        <p><b>В течение суток после отъезда и только после отъезда</b> — портал не даёт поставить будущее время.</p>
        <h4 class="font-semibold mt-3">В ШРСК, вкладка «Выписка»</h4><ol class="list-decimal ml-5 space-y-0.5">
        <li>У каждого уехавшего должны быть номер анкеты, время отъезда и «куда едет» (город).</li>
        <li>Чего нет — вписать в строке → «Сохранить». Без этих трёх полей на портал не уйдёт.</li>
        <li><b>Человек ещё живёт</b> (у нас или за территорией) — продлите его в шахматке. Из очереди уйдёт сам и встанет к новой дате.</li></ol>
        ${HELP_PORTAL}
        <h4 class="font-semibold mt-3">Дальше</h4><ol class="list-decimal ml-5 space-y-0.5">
        <li>В окне ШРСК — «Выписка уехавших на портале» → ОК.</li>
        <li>Подождать: ШРСК сверит и сам отметит тех, кто уже выписан.</li>
        <li>На портале справа сверху — список «кто / дата / время / куда». Проверить каждую строку.</li>
        <li>«Выписать этих N чел.» — портал выписывает по одному, в ШРСК отметится само. <b>Отменить нельзя.</b></li>
        <li>⚠ в блоке «Сверка с порталом» внизу «Выписки» — не разбирать, оставить ВГ.</li></ol>`]
    };

    function openHelp(key) {
        const [title, body] = HELP[key] || [];
        if (!title) return;
        let dlg = document.getElementById('f3HelpModal');
        if (!dlg) {
            dlg = document.createElement('dialog');
            dlg.id = 'f3HelpModal';
            dlg.className = 'modal';
            dlg.innerHTML = `<div class="modal-box max-w-2xl"><form method="dialog"><button class="btn btn-sm btn-circle btn-ghost absolute right-2 top-2">✕</button></form>
                <div data-help-body></div></div><form method="dialog" class="modal-backdrop"><button>close</button></form>`;
            document.body.appendChild(dlg);
        }
        dlg.querySelector('[data-help-body]').innerHTML = `<h3 class="text-lg font-bold mb-2">${e(title)}</h3><div class="space-y-1">${body}</div>`;
        dlg.showModal();
    }

    // Плавающая подсказка у «?»: внутри открытого окна (dialog) — в нём, иначе в body
    function bindTips() {
        const box = document.createElement('div');
        box.className = 'f3-tipbox';
        box.hidden = true;
        document.addEventListener('mouseover', ev => {
            const t = ev.target.closest('[data-q]');
            if (!t) { box.hidden = true; return; }
            (t.closest('dialog') || document.body).appendChild(box);
            box.textContent = t.dataset.q;
            box.hidden = false;
            const r = t.getBoundingClientRect();
            const w = box.offsetWidth, h = box.offsetHeight;
            box.style.left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 8)) + 'px';
            box.style.top = (r.top - h - 6 < 8 ? r.bottom + 6 : r.top - h - 6) + 'px';
        });
    }

    // ==================== СОБЫТИЯ ====================
    function bind() {
        document.querySelectorAll('[data-tab]').forEach(t => t.addEventListener('click', () => showTab(t.dataset.tab)));
        // «?» и инструкции — в фазе захвата, чтобы не срабатывали вкладка и строка под ними
        document.addEventListener('click', ev => {
            const h = ev.target.closest('[data-help]');
            if (h) { ev.preventDefault(); ev.stopPropagation(); openHelp(h.dataset.help); return; }
            if (ev.target.closest('[data-q]')) { ev.preventDefault(); ev.stopPropagation(); }
        }, true);
        bindTips();
        document.addEventListener('click', ev => {
            const g = ev.target.closest('[data-goto]');
            if (g) { showTab(g.dataset.goto); return; }
            const al = ev.target.closest('[data-already]');
            if (al) { markAlready(people[+al.dataset.already]); return; }
            const sk = ev.target.closest('[data-skip]');
            if (sk) { const [k, i] = sk.dataset.skip.split(':'); skipArrival((k === 'unknown' ? unknown : people)[+i]); return; }
            const pm = ev.target.closest('[data-permit]');
            if (pm) { setPermit(unknown[+pm.dataset.permit]); return; }
            const us = ev.target.closest('[data-unskip]');
            if (us) { unskipArrival(skipped[+us.dataset.unskip]); return; }
            const cp = ev.target.closest('[data-copy]');
            if (cp) { copyForPortal(people[+cp.dataset.copy]); return; }
            const fl = ev.target.closest('[data-fill]');
            if (fl) { fillOnPortal(people[+fl.dataset.fill]); return; }
            const row = ev.target.closest('[data-open]');
            if (row) {
                const [kind, i] = row.dataset.open.split(':');
                openPerson((kind === 'submit' ? people : kind === 'self' ? selfStay : submitted)[+i]);
                return;
            }
            const c = ev.target.closest('[data-cit]');
            if (c) { const [i, code] = c.dataset.cit.split(':'); setCitizenship(+i, code); return; }
            const a = ev.target.closest('[data-act]');
            if (!a || a.disabled) return;
            switch (a.dataset.act) {
                case 'save': save(); break;
                case 'copy': copyForPortal(); break;
                case 'queue': copyQueue(); break;
                case 'portal': openPortal(); break;
                case 'photo': downloadPhoto(); break;
                case 'upload': pickPhoto(); break;
                case 'submitted': markSubmitted(); break;
                case 'already': markAlready(current); break;
                case 'new': openNew(); break;
                case 'new-save': saveNew(false); break;
                case 'new-force': saveNew(true); break;
            }
        });
    }

    // Перетаскивание фото на рамку в карточке
    function bindDrop() {
        const modal = document.getElementById('personModal');
        modal.addEventListener('dragover', ev => {
            if (!ev.target.closest('#f3PhotoDrop')) return;
            ev.preventDefault();
            ev.target.closest('#f3PhotoDrop').classList.add('border-primary');
        });
        modal.addEventListener('dragleave', ev => {
            ev.target.closest('#f3PhotoDrop')?.classList.remove('border-primary');
        });
        modal.addEventListener('drop', ev => {
            const box = ev.target.closest('#f3PhotoDrop');
            if (!box) return;
            ev.preventDefault();
            box.classList.remove('border-primary');
            uploadPhoto(ev.dataTransfer.files[0]);
        });
    }

    function showTab(name) {
        document.querySelectorAll('[data-tab]').forEach(t => t.classList.toggle('tab-active', t.dataset.tab === name));
        document.querySelectorAll('[data-pane]').forEach(p => p.classList.toggle('hidden', p.dataset.pane !== name));
    }

    async function init() {
        bind();
        bindDrop();
        document.getElementById('f3Search').addEventListener('input', Layout.debounce(ev => {
            query = ev.target.value.trim().toLowerCase();
            render();
        }, 200));
        renderBookmarks();
        await takePhotoQueue();
        await load();
        await takeSubmittedFromHash();
        window.addEventListener('hashchange', takeSubmittedFromHash);
        window.addEventListener('message', onPortalMessage);
        // Окно сбоку живёт долго, а подают и отмечают из других окон — при переключении сюда список
        // перечитывается (ВГ 09.12: окно показывало уже поданную). Не чаще раза в 20 с и не поверх открытой карточки
        let loadedAt = Date.now();
        const refresh = () => {
            if (document.hidden || Date.now() - loadedAt < 20000) return;
            if (document.querySelector('dialog[open]')) return;
            loadedAt = Date.now();
            load();
        };
        window.addEventListener('focus', refresh);
        document.addEventListener('visibilitychange', refresh);
        const onHash = () => { if (location.hash === '#frro-submit') showTab('submit'); };
        window.addEventListener('hashchange', onHash);
        onHash();
    }

    // mergeStays, COUNTRY — для form3-checkout.js; portalWin, bmFill, bmTakeId — одна закладка «ШРСК ↔ FRRO» и выписка из того же окна (ВГ 10.12)
    return { q, init, reload: load, mergeStays, splitRuns, entryFits, loadRuns, COUNTRY, portalWin: () => (portalOn() ? portalWin : null), openPortal, bmFill, bmTakeId, storePhoto };
})();
