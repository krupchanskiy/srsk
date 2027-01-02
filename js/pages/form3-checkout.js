// Form III — выписка иностранцев на портале FRRO (Mark Checkout). Вкладка «Выписка» в reception/form3.html.
// Решения ВГ 17.11.2026:
//   • очередь строится из шахматки: каждый иностранец, чьё проживание закончилось (выселили кнопкой, ночной
//     автоматикой или просто прошла дата выезда — тогда пометка «в шахматке не выселен»);
//     переезд в другую комнату без перерыва — не выезд (Form3.mergeStays);
//   • время отъезда — residents.departure_time, «куда едет» — residents.next_destination (мигр. 788),
//     вписывает ресепшен при выселении; без них закладка человека не берёт;
//   • срок — сутки от выезда; меньше 4 часов или просрочено — красная плашка сверху;
//   • закладка «ШРСК → выписка» на портале открывает это окно, обмен через postMessage (без буфера обмена):
//     портал присылает список PENDING FOR CHECKOUT → здесь сверка (связать анкеты без номера, убрать уже
//     выписанных — само, ВГ 27.11) → заполненные сразу уходят на портал → «Выписать этих N чел.» — портал выписывает подряд,
//     на любом расхождении останавливается и шлёт сюда результат по каждому → form3_entries.checkout_marked_at.
// ВГ 12.12: правду говорит портал. Уехал, номера анкеты нет и среди невыписанных на портале не нашёлся — выписывать
//   нечего, при сверке уходит из очереди сам. Нашёлся по имени/паспорту — только с «Да, это он(а)», сам не связываем.
//   «Не подаём» (галочка в шахматке или кнопка на «Подать») = и не выписываем; «Не выписывать» — только галочка в шахматке (ВГ 15.12: кнопку из очереди убрали —
//   живёт дольше → продлить в шахматке, иначе ошибка прячется).
// Выписать можно только после фактического отъезда: портал не даёт поставить будущее время.

const Form3Checkout = (() => {
    const MANUAL_TIP = 'Сверка делает это сама. Нажимать, только если список с портала прочитался не целиком.';
    const e = s => Layout.escapeHtml(s == null ? '' : String(s));
    const PORTAL = 'https://indianfrro.gov.in';
    const HOUR = 3600 * 1000, DAY = 24 * HOUR;
    const LOOKBACK_DAYS = 30;   // выезды за последний месяц; раньше — выписаны по учётной книге (17.11)
    const BY_NAME_FROM = '2026-11-27'; // брони «на имя» — с этого выезда (ВГ 27.11); прежние выписаны по книге

    let items = [];     // все заезды иностранцев, пересекающие [сегодня − 30 дней, сегодня]
    let staysByV = new Map();   // vaishnava_id → все заезды из шахматки (для подсказки даты прошлого приезда)
    let askRuns = [];   // есть билет, даты возвращения нет, а живёт дальше: «Это визаран?» (ВГ 02.01)
    let outside = [];   // анкеты людей, которые живут не у нас, а регистрацию держим мы (ВГ 16.12)
    const DATA_START = '2026-01-01';   // с этой даты в ШРСК шахматка; заезд «с 01.01.2026» = приехал раньше
    let query = '';
    let portal = null;  // { source, rows, total, at } — список PENDING FOR CHECKOUT с портала
    let links = [], stale = [], notFound = [];
    const rejected = new Set();   // «Нет, не он(а)» в сверке: «анкета|человек» — больше не предлагать
    const keyOf = it => it.v.id || it.last.id;
    // Карточки по данным портала (ВГ 30.11): нашли по имени → карточка неполная → берём данные анкеты с портала
    const cardJobs = new Map();   // form3_id → { resId, guest } — ждём данные анкеты от закладки
    let dupes = [];               // { form3_id, job, data, candidates } — похожие карточки, решает человек
    let log = [];
    let coAck = false;   // портал ответил на «Выписка уехавших на портале» (новая закладка «ШРСК ↔ FRRO»)
    let loaded = null;
    let lastCheck;      // последняя строка form3_portal_checks (undefined — ещё не загружена, null — сверок не было)

    // ==================== ЗАГРУЗКА ====================
    async function load() {
        const today = DateUtils.toISO(new Date());
        const from = DateUtils.toISO(new Date(Date.now() - LOOKBACK_DAYS * DAY));
        const cols = 'id, vaishnava_id, check_in, check_out, arrival_time, departure_time, next_destination, arrived_at, arrived_auto, has_housing, status, form3_skip_arrival, form3_skip_checkout, rooms(number, buildings(name_ru, name_en, name_hi))';

        const { data: res, error } = await Layout.db.from('residents').select('id, vaishnava_id')
            .not('vaishnava_id', 'is', null).neq('status', 'cancelled')
            .lte('check_in', today).gte('check_out', from);
        if (error) { Layout.handleError(error, 'Выписка'); return; }
        // Дети «+1» у родителя (resident_children, без своего места) — анкета у них своя, выезд — с родителем (ВГ 16.12, Варвара Орехова)
        const { data: kidRows, error: kErr } = await Layout.db.from('resident_children').select('resident_id, vaishnava_id').not('vaishnava_id', 'is', null);
        if (kErr) { Layout.handleError(kErr, 'Выписка'); return; }
        const resIds = new Set((res || []).map(r => r.id));
        const kids = (kidRows || []).filter(k => resIds.has(k.resident_id));
        // Анкета ребёнка привязана к проживанию родителя, а «+1» ещё не поставлен (нет даты рождения — кухня
        // посчитала бы взрослым): живёт с родителем и выписывается с ним (ВГ 16.12, Варвара Орехова)
        const { data: onParent, error: opErr } = await Layout.db.from('form3_entries').select('resident_id, vaishnava_id')
            .not('vaishnava_id', 'is', null).not('resident_id', 'is', null).is('checkout_marked_at', null);
        if (opErr) { Layout.handleError(opErr, 'Выписка'); return; }
        for (const en of onParent || []) {
            const pr = (res || []).find(r => r.id === en.resident_id);
            if (pr && pr.vaishnava_id !== en.vaishnava_id && !kids.some(k => k.vaishnava_id === en.vaishnava_id)) kids.push(en);
        }
        const ids = [...new Set([...(res || []).map(r => r.vaishnava_id), ...kids.map(k => k.vaishnava_id)])];

        // Брони «на имя» (без карточки): гражданства нет, ищем на портале по имени из брони
        const nameFrom = from > BY_NAME_FROM ? from : BY_NAME_FROM;
        const { data: byName, error: bnErr } = await Layout.db.from('residents').select(cols + ', guest_name')
            .is('vaishnava_id', null).not('guest_name', 'is', null).neq('status', 'cancelled')
            .lte('check_in', today).gte('check_out', nameFrom);
        if (bnErr) { Layout.handleError(bnErr, 'Выписка'); return; }
        // + брони «на имя» с уже найденной анкетой — при любой дате выезда (30.11: Saulius, выезд передвинули на 26.11)
        const { data: openEn, error: oeErr } = await Layout.db.from('form3_entries').select('resident_id')
            .is('vaishnava_id', null).is('checkout_marked_at', null).not('resident_id', 'is', null);
        if (oeErr) { Layout.handleError(oeErr, 'Выписка'); return; }
        const extraIds = (openEn || []).map(x => x.resident_id).filter(id => !(byName || []).some(r => r.id === id));
        let extra = [];
        if (extraIds.length) {
            const { data, error: exErr } = await Layout.db.from('residents').select(cols + ', guest_name')
                .in('id', extraIds).is('vaishnava_id', null).neq('status', 'cancelled').lte('check_in', today).gte('check_out', from);
            if (exErr) { Layout.handleError(exErr, 'Выписка'); return; }
            extra = data || [];
        }
        const bnRows = [...(byName || []), ...extra].filter(r => r.has_housing !== false);
        let bnEntries = [];
        if (bnRows.length) {
            const { data, error: enErr } = await Layout.db.from('form3_entries').select('*').in('resident_id', bnRows.map(r => r.id));
            if (enErr) { Layout.handleError(enErr, 'Выписка'); return; }
            bnEntries = data || [];
        }

        // Вид на жительство (общая отметка с «Визами»): анкету не подаём — и выписывать нечего (ВГ 23.12)
        const { data: own, error: owErr } = await Layout.db.from('visa_people').select('vaishnava_id').eq('handled_by', 'none');
        if (owErr) { Layout.handleError(owErr, 'Выписка'); return; }
        const permit = new Set((own || []).map(x => x.vaishnava_id));

        const none = { data: [], error: null };
        const [vs, allRes, docs, entries, runs, trips] = !ids.length ? [none, none, none, none, { data: new Map(), error: null }, none] : await Promise.all([
            Layout.db.from('vaishnavas').select('id, spiritual_name, first_name, last_name, citizenship, form3_photo_path, is_draft').in('id', ids)
                .or('citizenship.is.null,citizenship.neq.IND'),   // без гражданства — только для сверки с порталом
            Layout.db.from('residents').select(cols).in('vaishnava_id', ids).neq('status', 'cancelled').order('check_in'),
            Layout.db.from('vaishnava_documents').select('vaishnava_id, passport_number, passport_surname, passport_given_name').in('vaishnava_id', ids),
            Layout.db.from('form3_entries').select('*').in('vaishnava_id', ids),
            Form3.loadRuns(ids),   // визаран: выписка в день вылета (993)
            Layout.db.from('visa_trips').select('vaishnava_id, entered_on, ticket_on, left_on, return_on').in('vaishnava_id', ids).order('entered_on')
        ]);
        for (const r of [vs, allRes, docs, entries, runs, trips]) if (r.error) { Layout.handleError(r.error, 'Выписка'); return; }

        const docByV = new Map(docs.data.map(d => [d.vaishnava_id, d]));
        // строки проживания родителя — как проживание ребёнка
        for (const k of kids) {
            const pr = allRes.data.find(r => r.id === k.resident_id);
            if (pr && pr.vaishnava_id !== k.vaishnava_id) allRes.data.push({ ...pr, vaishnava_id: k.vaishnava_id });
        }
        const resByV = new Map();
        // «Самостоятельное проживание» — только если анкету этого приезда подавали мы (ВГ 02.12: Зябловы живут
        // за территорией за наш счёт), иначе в очередь попадут все, кого регистрирует чужой отель
        const ourSelf = r => entries.data.some(en => en.vaishnava_id === r.vaishnava_id &&
            (en.resident_id === r.id || (en.arrival_date && en.arrival_date >= r.check_in && en.arrival_date <= r.check_out)));
        allRes.data.filter(r => r.has_housing !== false || ourSelf(r)).forEach(r => {
            if (!resByV.has(r.vaishnava_id)) resByV.set(r.vaishnava_id, []);
            resByV.get(r.vaishnava_id).push(r);
        });

        staysByV = new Map(vs.data.map(v => [v.id, Form3.splitRuns(Form3.mergeStays(resByV.get(v.id) || []), runs.data.get(v.id))]));
        // Вылет не дальше 3 дней вперёд, в шахматке живёт ещё 2 дня и больше; новый въезд или анкета после вылета — уже вернулся
        const soon = DateUtils.toISO(new Date(Date.now() + 3 * DAY)), lastTrip = new Map(trips.data.map(t => [t.vaishnava_id, t]));
        askRuns = vs.data.map(v => {
            const t = lastTrip.get(v.id), out = t && !t.return_on && (t.left_on || t.ticket_on);
            if (!out || out < from || out > soon || permit.has(v.id)) return null;
            const stay = staysByV.get(v.id).find(s => s.check_in <= out && DateUtils.parseDate(s.check_out) - DateUtils.parseDate(out) > 1.5 * DAY);
            if (!stay || stay.rows.some(r => r.form3_skip_checkout)) return null;
            const back = entries.data.some(en => en.vaishnava_id === v.id && ((en.india_entry_on || '') > out || (en.arrival_date || '') > out));
            return back ? null : { v, out, until: stay.check_out, left: !!t.left_on };
        }).filter(Boolean);
        items = [];
        for (const v of vs.data) {
            for (const stay of staysByV.get(v.id)) {
                if (stay.check_in > today || stay.check_out < from) continue;
                const last = [...stay.rows].sort((a, b) => a.check_out.localeCompare(b.check_out)).pop();
                const entry = entries.data.find(en => en.vaishnava_id === v.id && Form3.entryFits(en, stay)) ||
                    bnEntries.find(en => stay.rows.some(r => r.id === en.resident_id)) || null;
                // «Не выписывать в Form III» у проживания (849) — не висит в очереди, если ещё не выписан;
                // «Не подавать прибытие» — тоже, если анкету всё-таки не подали (ВГ 12.12)
                if (!entry?.checkout_marked_at && stay.rows.some(r => r.form3_skip_checkout ||
                    (r.form3_skip_arrival && !entry?.form3_id))) continue;
                if (permit.has(v.id) && !entry?.form3_id) continue;
                // на визаран время и «куда» — в анкете: в шахматке стоит окончательный отъезд
                const run = stay.runOut, outAt = run && entry?.checkout_at?.length >= 16 ? entry.checkout_at : null;
                const time = run ? (outAt ? outAt.slice(11, 16) : null) : last.departure_time ? last.departure_time.slice(0, 5) : null;
                const moment = time ? new Date(`${stay.check_out}T${time}`) : DateUtils.parseDate(stay.check_out);
                items.push({
                    known: !!v.citizenship, v, doc: docByV.get(v.id) || null, entry, stay, last,
                    date: stay.check_out, time, dest: (run ? outAt && entry.next_destination : last.next_destination) || null, run,
                    ended: stay.check_out <= today, notOut: !run && last.status !== 'checked_out',
                    moment, deadline: new Date(moment.getTime() + DAY)
                });
            }
        }
        for (const r of bnRows) {
            const bnEn = bnEntries.find(en => en.resident_id === r.id);
            if ((r.form3_skip_checkout || (r.form3_skip_arrival && !bnEn?.form3_id)) && !bnEn?.checkout_marked_at) continue;
            const time = r.departure_time ? r.departure_time.slice(0, 5) : null;
            const moment = time ? new Date(`${r.check_out}T${time}`) : DateUtils.parseDate(r.check_out);
            items.push({
                known: false, byName: true, v: { id: null, spiritual_name: (r.guest_name || '').trim() || 'бронь без имени', citizenship: null },
                doc: null, entry: bnEntries.find(en => en.resident_id === r.id) || null,
                stay: { check_in: r.check_in, check_out: r.check_out, rows: [r] }, last: r,
                date: r.check_out, time, dest: r.next_destination || null,
                ended: r.check_out <= today, notOut: r.status !== 'checked_out',
                moment, deadline: new Date(moment.getTime() + DAY)
            });
        }
        items.sort((a, b) => a.moment - b.moment || nameOf(a.v).localeCompare(nameOf(b.v)));
        const { data: lc, error: lcErr } = await Layout.db.from('form3_portal_checks').select('*')
            .order('checked_at', { ascending: false }).limit(1);
        if (lcErr) console.error('form3_portal_checks:', lcErr); else lastCheck = lc[0] || null;
        // Портал не подключён — показываем сверку из базы (ВГ 02.12): список не пропадает при обновлении страницы
        if ((!portal || portal.offline) && lastCheck?.rows?.length) {
            const at = Date.parse(lastCheck.checked_at);
            if (!portal || portal.at !== at || !portal.known)
                portal = { source: null, offline: true, rows: lastCheck.rows, total: lastCheck.rows.length, at, saved: at };
            await loadKnown();
        }
        await loadOutside();
        if (portal) analyze();
        render();
    }

    // ==================== ЖИВУТ НЕ У НАС: СРОК 180 ДНЕЙ (ВГ 16.12) ====================
    // Анкета висит на портале невыписанной, пока человек живёт на стороне («живёт не у нас», 891) или проживание
    // помечено «Не выписывать в Form III» (849). Срок — 180 дней от регистрации (submitted_at, иначе arrival_date;
    // после «Продлить» — от outside_since). За 7 дней до конца — вопрос «что делаем?» во вкладке «Выписка».
    const OUTSIDE_DAYS = 180, OUTSIDE_WARN = 7;
    const EN_COLS = 'id, form3_id, vaishnava_id, resident_id, arrival_date, submitted_at, checkout_at, next_destination, notes, lives_outside, outside_since, outside_remind_on';
    async function loadOutside() {
        const { data: skip, error: sErr } = await Layout.db.from('residents').select('id, vaishnava_id, check_in, check_out')
            .eq('form3_skip_checkout', true).neq('status', 'cancelled');
        if (sErr) { Layout.handleError(sErr, 'Живут не у нас'); return; }
        const sIds = (skip || []).map(r => r.id), sV = [...new Set((skip || []).map(r => r.vaishnava_id).filter(Boolean))];
        const or = ['lives_outside.eq.true'];
        if (sIds.length) or.push(`resident_id.in.(${sIds.join(',')})`);
        if (sV.length) or.push(`vaishnava_id.in.(${sV.join(',')})`);
        const { data: ens, error } = await Layout.db.from('form3_entries').select(EN_COLS)
            .is('checkout_marked_at', null).not('form3_id', 'is', null).or(or.join(','));
        if (error) { Layout.handleError(error, 'Живут не у нас'); return; }
        // привязана к проживанию — смотрим только его (после «Живёт у нас» старое проживание с «не выписывать» не в счёт)
        const list = (ens || []).filter(en => en.lives_outside || (skip || []).some(r => en.resident_id ? r.id === en.resident_id :
            (r.vaishnava_id === en.vaishnava_id && en.arrival_date && en.arrival_date >= r.check_in && en.arrival_date <= r.check_out)));
        const vIds = [...new Set(list.map(en => en.vaishnava_id).filter(Boolean))];
        const today = DateUtils.toISO(new Date());
        const [vs, rs] = !vIds.length ? [{ data: [] }, { data: [] }] : await Promise.all([
            Layout.db.from('vaishnavas').select('id, spiritual_name, first_name, last_name').in('id', vIds),
            // для «Живёт у нас»: его проживания в шахматке, которые ещё не кончились
            Layout.db.from('residents').select('id, vaishnava_id, check_in, check_out, form3_skip_checkout, rooms(number, buildings(name_ru, name_en, name_hi))')
                .in('vaishnava_id', vIds).neq('status', 'cancelled').gte('check_out', today).order('check_in')
        ]);
        for (const r of [vs, rs]) if (r.error) { Layout.handleError(r.error, 'Живут не у нас'); return; }
        outside = list.map(en => {
            const base = en.outside_since || (en.submitted_at ? DateUtils.toISO(new Date(en.submitted_at)) : en.arrival_date);
            const end = base ? DateUtils.toISO(new Date(DateUtils.parseDate(base).getTime() + OUTSIDE_DAYS * DAY + 2 * HOUR)) : null;
            const passed = base ? Math.round((DateUtils.parseDate(today) - DateUtils.parseDate(base)) / DAY) : null;
            const left = base ? OUTSIDE_DAYS - passed : null;
            const out = !!(en.checkout_at && en.checkout_at.length >= 16 && en.next_destination);   // выезд вписан — ждёт портала
            const snoozed = en.outside_remind_on && en.outside_remind_on > today;
            return {
                en, base, end, passed, left, out, snoozed,
                v: vs.data.find(v => v.id === en.vaishnava_id) || { spiritual_name: '(человек не привязан)' },
                stays: rs.data.filter(r => r.vaishnava_id === en.vaishnava_id && !r.form3_skip_checkout && r.id !== en.resident_id),
                due: !out && !snoozed && (left == null || left <= OUTSIDE_WARN)
            };
        }).sort((a, b) => (a.left ?? -1e9) - (b.left ?? -1e9));
    }

    const plusDays = n => DateUtils.toISO(new Date(Date.now() + n * DAY));
    function outsideActions(x) {
        const id = e(x.en.id);
        const today = DateUtils.toISO(new Date());
        const stayOpt = r => `<option value="${e(r.id)}">${e([r.rooms?.buildings ? Layout.getName(r.rooms.buildings) : '', r.rooms?.number ? '№' + r.rooms.number : ''].filter(Boolean).join(', '))} · ${fmtDate(r.check_in)}→${fmtDate(r.check_out)}</option>`;
        return `<div class="ml-4 mt-1 space-y-1 text-sm">
            <div class="flex flex-wrap items-center gap-1"><span class="w-40">Выписать — выезд был:</span>
                <input type="date" class="input input-bordered input-xs" data-out-date="${id}" min="${e(x.en.arrival_date || '')}" max="${today}">
                <input type="time" step="300" class="input input-bordered input-xs w-24" data-out-time="${id}">
                <input type="text" class="input input-bordered input-xs w-36" data-out-dest="${id}" placeholder="куда едет">
                <button class="btn btn-xs btn-primary" data-co="out-checkout" data-id="${id}">Выписать</button></div>
            <div class="flex flex-wrap items-center gap-1"><span class="w-40">Оставить ещё — напомнить:</span>
                <input type="date" class="input input-bordered input-xs" data-out-remind="${id}" value="${plusDays(7)}" min="${plusDays(1)}">
                <button class="btn btn-xs" data-co="out-remind" data-id="${id}">Оставить</button></div>
            <div class="flex flex-wrap items-center gap-1"><span class="w-40">Продлить — новая регистрация:</span>
                <input type="date" class="input input-bordered input-xs" data-out-since="${id}" value="${today}" max="${today}">
                <button class="btn btn-xs" data-co="out-extend" data-id="${id}">Продлить</button>
                <span class="text-xs opacity-70">180 дней считаются от этой даты</span></div>
            <div class="flex flex-wrap items-center gap-1"><span class="w-40">Живёт у нас:</span>
                ${x.v.id && x.stays.length ? `<select class="select select-bordered select-xs" data-out-stay="${id}">${x.stays.map(stayOpt).join('')}</select>
                <button class="btn btn-xs" data-co="out-here" data-id="${id}">Привязать к проживанию</button>
                <span class="text-xs opacity-70">выпишется при выезде, как все</span>`
                : '<span class="text-xs opacity-70">сначала поставьте его в шахматку — здесь появится выбор проживания</span>'}</div>
        </div>`;
    }
    function outsideLine(x) {
        const term = x.base ? `зарегистрирован ${fmtDate(x.base)}${x.en.outside_since ? ' (продлено)' : ''} на ${OUTSIDE_DAYS} дн. — прошло <b>${x.passed}</b>, ${x.left >= 0 ? `осталось <b>${x.left}</b> (до ${fmtDate(x.end)})` : `<span class="text-error">срок вышел ${fmtDate(x.end)}</span>`}`
            : '<span class="text-warning">дата регистрации неизвестна</span>';
        const state = x.out ? ` <span class="badge badge-success badge-sm">выезд вписан ${fmtDate(x.en.checkout_at.slice(0, 10))} — уйдёт на портал при сверке</span>`
            : x.snoozed ? ` <span class="badge badge-ghost badge-sm">оставили, напомнить ${fmtDate(x.en.outside_remind_on)}</span>` : '';
        return `<b>${e(labelOf(x.v))}</b> <span class="font-mono text-xs opacity-70">${e(x.en.form3_id)}</span>${x.en.lives_outside ? '' : ' <span class="text-xs opacity-70">«не выписывать» в шахматке</span>'} — ${term}${state}`;
    }
    function askRunPanel() {
        if (!askRuns.length) return '';
        const today = DateUtils.toISO(new Date());
        return `<div class="rounded-lg p-3 mb-3 border-2 border-warning bg-warning/10">
            <div class="font-semibold">⚠ Это визаран? (${askRuns.length})</div>
            <div class="text-sm">Билет из Индии есть, а в шахматке человек живёт дальше. Пока не ответите, в очередь на выписку он не попадёт.</div>
            ${askRuns.map(x => `<div class="mt-2 text-sm flex flex-wrap items-center gap-2"><span><b>${e(labelOf(x.v))}</b>: ${x.left ? 'улетел(а)' : x.out < today ? 'билет был на' : 'улетает'} ${fmtDate(x.out)}, живёт у нас до ${fmtDate(x.until)}</span>
                ${x.left ? '' : `<a class="btn btn-xs btn-primary" href="../settings/visas.html?run=${e(x.v.id)}">Да, визаран</a>`}
                <a class="btn btn-xs" href="../placement/timeline.html">${x.left ? 'Исправить выезд в шахматке' : 'Нет, исправить выезд в шахматке'}</a></div>`).join('')}</div>`;
    }
    function outsidePanel() {
        if (!outside.length) return '';
        const due = outside.filter(x => x.due), rest = outside.filter(x => !x.due);
        return `${due.length ? `<div class="rounded-lg p-3 mb-3 border-2 border-warning bg-warning/10">
            <div class="font-semibold">⚠ Срок Form III подходит к концу — что делаем? (${due.length})</div>
            <div class="text-xs opacity-70">Регистрация на портале действует ${OUTSIDE_DAYS} дней. Выберите одно: выписать, оставить ещё, продлить или привязать к проживанию у нас.</div>
            ${due.map(x => `<div class="mt-2 text-sm"><b>${e(labelOf(x.v))}</b> живёт не у нас — срок его анкеты Form III
                ${x.left == null ? 'неизвестен (нет даты регистрации)' : x.left >= 0 ? `подходит к концу: осталось <b>${x.left}</b> дн. (до ${fmtDate(x.end)})` : `<span class="text-error">закончился ${fmtDate(x.end)}</span>`}
                <div class="text-xs opacity-70">${outsideLine(x)}</div>${outsideActions(x)}</div>`).join('')}
        </div>` : ''}
        ${rest.length ? `<details class="mb-3 text-sm"><summary class="cursor-pointer opacity-80">Живут не у нас, Form III держим мы: ${rest.length} — сколько прошло из ${OUTSIDE_DAYS} дней</summary>
            <div class="space-y-1 mt-1 ml-2">${rest.map(x => `<div>${outsideLine(x)}
                ${x.out ? '' : `<details class="inline"><summary class="cursor-pointer link text-xs inline">что делаем?</summary>${outsideActions(x)}</details>`}</div>`).join('')}</div>
        </details>` : ''}`;
    }
    async function outsideSave(id, patch, msg) {
        const x = outside.find(o => o.en.id === id);
        if (!x) return;
        const note = `${msg} — ${new Date().toLocaleString('ru-RU')}`;
        const { error } = await Layout.db.from('form3_entries')
            .update({ ...patch, notes: [x.en.notes, note].filter(Boolean).join('\n'), updated_at: new Date().toISOString() }).eq('id', id);
        if (error) { Layout.handleError(error, 'Анкета ' + x.en.form3_id); return; }
        Layout.showNotification(`${nameOf(x.v)}: ${msg.toLowerCase()}`, 'success');
        if (portal) await loadKnown();   // «выезд вписан» — анкета уйдёт на портал вместе с остальными
        await load();
        if (portal?.source && !portal.offline) sendQueue(true);
    }
    function outsideAct(kind, id) {
        const q = a => document.querySelector(`[data-${a}="${id}"]`)?.value || '';
        const today = DateUtils.toISO(new Date());
        const x = outside.find(o => o.en.id === id);
        if (!x) return;
        if (kind === 'out-checkout') {
            const date = q('out-date'), time = q('out-time'), dest = q('out-dest').trim();
            if (!date || !time || !dest) { Layout.showNotification('Нужны дата, время и «куда едет»', 'error'); return; }
            if (x.en.arrival_date && date < x.en.arrival_date) { Layout.showNotification(`Выезд раньше заезда по анкете (${fmtDate(x.en.arrival_date)})`, 'error'); return; }
            if (date > today) { Layout.showNotification('Выезд в будущем — портал такой не примет', 'error'); return; }
            outsideSave(id, { checkout_at: `${date}T${time}`, next_destination: dest }, `Выезд вписан (живёт не у нас): ${fmtDate(date)} ${time}, ${dest}`);
        } else if (kind === 'out-remind') {
            const d = q('out-remind');
            if (!d || d <= today) { Layout.showNotification('Выберите дату позже сегодняшней', 'error'); return; }
            outsideSave(id, { outside_remind_on: d }, `Оставили, напомнить ${fmtDate(d)}`);
        } else if (kind === 'out-extend') {
            const d = q('out-since');
            if (!d || d > today) { Layout.showNotification('Дата новой регистрации — сегодня или раньше', 'error'); return; }
            outsideSave(id, { outside_since: d, outside_remind_on: null }, `Продлено: новая регистрация ${fmtDate(d)}, ${OUTSIDE_DAYS} дней от неё`);
        } else if (kind === 'out-here') {
            const rid = q('out-stay');
            if (!rid) return;
            if (!confirm(`${nameOf(x.v)}: теперь живёт у нас — анкета ${x.en.form3_id} привяжется к выбранному проживанию и выпишется при выезде, как у всех. Привязать?`)) return;
            outsideSave(id, { resident_id: rid, lives_outside: false, outside_remind_on: null }, 'Живёт у нас — анкета привязана к проживанию');
        }
    }

    // ==================== ПРАВИЛА ====================
    const nameOf = v => v.spiritual_name || `${v.first_name || ''} ${v.last_name || ''}`.trim() || '—';
    // «Духовное (Имя Фамилия)» — по одному духовному имени человека не узнать (ВГ 30.11)
    const labelOf = v => {
        const civil = `${v.first_name || ''} ${v.last_name || ''}`.trim();
        return v.spiritual_name && civil && !v.spiritual_name.includes(civil) ? `${v.spiritual_name} (${civil})` : nameOf(v);
    };
    const latinOf = it => [it.doc?.passport_given_name, it.doc?.passport_surname].filter(Boolean).join(' ');
    const marked = it => !!it.entry?.checkout_marked_at;
    // В очереди — иностранцы (гражданство не IND) и все, у кого есть анкета; без гражданства и анкеты — только сверка
    // Брони «на имя» — тоже в очереди: гражданство неизвестно, сверка с порталом по имени из брони
    // + нашлись на портале по имени (гражданство в ШРСК не указано — Вриндарани, 30.11)
    const inQueue = it => it.ended && !marked(it) && (it.known || it.byName || !!it.entry?.form3_id || links.some(l => l.it === it));
    // Минуты на циферблате портала — шаг 5, округляем вниз (не позже фактического отъезда)
    const portalTime = t => { const [h, m] = t.split(':').map(Number); return `${String(h).padStart(2, '0')}:${String(m - m % 5).padStart(2, '0')}`; };

    function issuesOf(it) {
        const out = [];
        if (!it.time) out.push('впишите время отъезда');
        if (!it.dest) out.push('впишите, куда едет');
        if (!it.entry?.form3_id) {
            const l = links.find(x => x.it === it);
            out.push(l ? `на портале нашлась ${l.row.id} (${l.row.name}) — подтвердите «Да, это он(а)»` : 'нет номера анкеты — сверит закладка');
        }
        return out;
    }
    const ready = it => inQueue(it) && !issuesOf(it).length && it.moment.getTime() <= Date.now();
    const urgent = it => inQueue(it) && it.deadline.getTime() - Date.now() < 4 * HOUR;

    function placeOf(it) {
        const r = it.last;
        const b = r.rooms?.buildings ? Layout.getName(r.rooms.buildings) : '';
        return [b, r.rooms?.number].filter(Boolean).join(', ');
    }

    function fmtDate(iso) {
        if (!iso) return '—';
        return DateUtils.parseDate(iso).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
    }
    const fmtDay = iso => DateUtils.parseDate(iso).toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'long' });
    const fmtAt = d => d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

    function deadlineBadge(it) {
        if (marked(it)) return it.entry.form3_id
            ? `<span class="badge badge-success whitespace-nowrap">выписан ${fmtAt(new Date(it.entry.checkout_marked_at))}</span>`
            : `<span class="badge badge-ghost whitespace-nowrap" title="${e(it.entry.notes || '')}">не было на портале — нечего выписывать</span>`;
        if (it.moment.getTime() > Date.now()) return `<span class="badge badge-ghost whitespace-nowrap" title="Портал не даёт отметить выезд заранее">выписать после ${it.time || 'отъезда'}</span>`;
        const left = it.deadline.getTime() - Date.now();
        const h = Math.max(0, Math.round(Math.abs(left) / HOUR));
        const approx = it.time ? '' : ' (время отъезда неизвестно, считаю от начала дня)';
        const title = `Выписать до ${fmtAt(it.deadline)}${approx}`;
        if (left < 0) return `<span class="badge badge-error whitespace-nowrap" title="${e(title)}">просрочено на ${h} ч</span>`;
        return `<span class="badge ${left < 4 * HOUR ? 'badge-error' : 'badge-ghost'} whitespace-nowrap" title="${e(title)}">до ${fmtAt(it.deadline)}</span>`;
    }

    // ==================== ПОИСК ====================
    function matches(it) {
        if (!query) return true;
        const hay = [nameOf(it.v), it.v.first_name, it.v.last_name, latinOf(it), it.v.citizenship,
            placeOf(it), it.entry?.form3_id, it.dest].filter(Boolean).join(' ').toLowerCase();
        return query.split(/\s+/).every(w => hay.includes(w));
    }

    // ==================== РЕНДЕР ====================
    function render() {
        const box = document.getElementById('checkout-tab');
        if (!box) return;
        const queue = items.filter(inQueue);
        // + строки «выезд из учётной книги» (ВГ 16.12: считать и их)
        const urg = queue.filter(urgent).map(it => ({ name: nameOf(it.v), deadline: it.deadline }))
            .concat(pastReady().map(x => ({ name: x.r.name, deadline: pastDue(x.k) })).filter(x => x.deadline.getTime() - Date.now() < 4 * HOUR));
        const nReady = queue.filter(ready).length + pastReady().length;
        const coBadge = document.getElementById('f3CoReady');
        if (coBadge) coBadge.textContent = nReady;

        // счётчик на вкладке
        const tab = document.querySelector('[data-tab="checkout"]');
        let cnt = document.getElementById('cntCheckout');
        if (tab && !cnt) { cnt = document.createElement('span'); cnt.id = 'cntCheckout'; cnt.className = 'ml-1'; tab.appendChild(cnt); }
        const nTab = queue.length + pastReady().length;
        if (cnt) cnt.textContent = nTab ? `(${nTab})` : '';

        // красная плашка над вкладками — видна на любой вкладке
        let alertBox = document.getElementById('f3CheckoutAlert');
        if (!alertBox) {
            alertBox = document.createElement('div');
            alertBox.id = 'f3CheckoutAlert';
            document.getElementById('f3Summary')?.before(alertBox);
        }
        let askBox = document.getElementById('f3AskBox');
        if (!askBox) {
            askBox = document.createElement('div');
            askBox.id = 'f3AskBox';
            alertBox.before(askBox);
        }
        askBox.innerHTML = askPanel();
        alertBox.innerHTML = checkAlert() + (urg.length ? `<div class="alert alert-error mb-3"><div>
            <b>⚠ Выписка FRRO: ${urg.length} чел. — срок меньше 4 часов или просрочен.</b>
            <div class="text-sm">${urg.map(x => `${e(x.name)} — ${x.deadline < new Date() ? 'просрочено' : 'до ' + fmtAt(x.deadline)}`).join('; ')}</div>
            <a class="link text-sm" data-co="goto">Открыть «Выписку»</a></div></div>` : '');

        const shown = items.filter(it => inQueue(it) && matches(it));
        // Разобранные в сверке (выезд вписан из учётной книги) — тоже в очереди, в свой день выезда (ВГ 16.12)
        const past = pastReady();
        const pastShown = past.filter(x => !query || query.split(/\s+/).every(w => `${x.r.name} ${x.r.id} ${x.k.next_destination || ''}`.toLowerCase().includes(w)));
        const nQueue = queue.length + past.length;
        // Выписанные — по порядку выписки на портале, последние сверху (ВГ 06.12)
        const done = items.filter(it => marked(it) && matches(it))
            .sort((a, b) => b.entry.checkout_marked_at.localeCompare(a.entry.checkout_marked_at));

        // по дням выезда
        const days = new Map();
        const put = (d, html) => { if (!days.has(d)) days.set(d, []); days.get(d).push(html); };
        shown.forEach(it => put(it.date, row(it)));
        pastShown.forEach(x => put(x.k.checkout_at.slice(0, 10), pastRow(x)));
        const body = [...days.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([d, list]) => `
            <tr class="bg-base-200"><td colspan="5" class="font-semibold">${e(fmtDay(d))} <span class="opacity-60 font-normal">· ${list.length} чел.</span></td></tr>
            ${list.join('')}`).join('');

        // ВГ 16.12: напоминание о 180 днях — плашкой во вкладке «Выписка», без Телеграма и других мест
        box.innerHTML = `
            ${askRunPanel()}
            ${outsidePanel()}
            ${portalPanel(nReady)}
            <div class="flex flex-wrap items-center gap-2 mb-3">
                <span class="text-sm opacity-80">В очереди: <b>${nQueue}</b>, готовы к выписке: <b>${nReady}</b>.
                    ${lastCheck ? `Последняя сверка с порталом: ${fmtAt(new Date(lastCheck.checked_at))} — ${mismatchNow() ? `<span class="text-warning">не сходится ${mismatchNow()}</span>` : '<span class="text-success">всё сходится</span>'}.` : lastCheck === null ? 'Сверки с порталом ещё не было.' : ''}</span>
            </div>
            ${nQueue ? (shown.length || pastShown.length ? `<div class="overflow-x-auto bg-base-100 rounded-lg"><table class="table table-sm">
                <thead><tr><th>Человек</th><th>Заезд → выезд</th><th>Время и куда едет</th><th>Срок</th><th>Что не хватает</th></tr></thead>
                <tbody>${body}</tbody></table></div>` : '<div class="opacity-60 p-4">По поиску никого не нашлось.</div>')
                : '<div class="opacity-60 p-4">Выписывать некого: все уехавшие иностранцы выписаны.</div>'}
            ${done.length ? `<details class="mt-4"><summary class="cursor-pointer text-sm opacity-70">Выписаны за последний месяц (${done.length})</summary>
                <div class="overflow-x-auto bg-base-100 rounded-lg mt-2"><table class="table table-sm"><tbody>
                ${done.map(it => `<tr><td>${e(nameOf(it.v))} <span class="text-xs opacity-60">${e(latinOf(it))}</span></td>
                    <td class="font-mono text-xs">${e(it.entry.form3_id || '—')}</td>
                    <td class="whitespace-nowrap">${fmtDate(it.date)} ${e(it.time || '')}</td><td>${e(it.entry.next_destination || it.dest || '')}</td>
                    <td>${deadlineBadge(it)}</td></tr>`).join('')}
                </tbody></table></div></details>` : ''}`;
    }

    // Напоминание о сверке (ВГ 02.12): уехал иностранец после последней сверки и прошло больше суток —
    // красная плашка; при последней сверке что-то не сошлось — жёлтая
    function checkAlert() {
        if (lastCheck === undefined) return '';
        const at = lastCheck ? new Date(lastCheck.checked_at) : null;
        const since = at ? DateUtils.toISO(at) : '0000-00-00';
        const leftSince = items.filter(it => it.ended && it.date >= since).length;
        const old = !at || Date.now() - at.getTime() > DAY;
        const how = 'на портале нажмите закладку «ШРСК ↔ FRRO» и в окне ШРСК «Сверить и выписать на портале» — ШРСК сверит каждую невыписанную анкету';
        if (old && leftSince) return `<div class="alert alert-error mb-3"><div>
            <b>⚠ Сверки с порталом FRRO ${at ? 'не было с ' + fmtAt(at) : 'ещё не было'}</b>, а уехали ${leftSince} чел.
            <div class="text-sm">Без сверки не видно, кто на портале остался невыписанным: ${how}.</div></div></div>`;
        if (lastCheck && mismatchNow()) return `<div class="alert alert-warning mb-3"><div>
            <b>Сверка с порталом (${fmtAt(at)}): не сходится ${mismatchNow()}</b> из ${lastCheck.pending} невыписанных на портале.
            <div class="text-sm">Разберите список в «Выписке» и сверьтесь ещё раз: ${how}.</div>
            <a class="link text-sm" data-co="goto">Открыть «Выписку»</a></div></div>`;
        return '';
    }

    function row(it) {
        const i = items.indexOf(it);
        const iss = issuesOf(it);
        if (it.notOut) iss.push('в шахматке не выселен');
        return `<tr>
            <td>${it.byName ? `<span class="font-medium">${e(nameOf(it.v))}</span>`
                : `<a class="link font-medium" href="../vaishnavas/person.html?id=${e(it.v.id)}" target="_blank">${e(labelOf(it.v))}</a>`}
                <div class="text-xs opacity-70">${it.byName ? 'бронь на имя, без карточки' : `${e(latinOf(it))}${latinOf(it) ? ' · ' : ''}${e(it.v.citizenship)}`} · ${e(placeOf(it))}</div>
                ${it.entry?.form3_id ? `<div class="text-xs font-mono opacity-70">${e(it.entry.form3_id)}</div>` : ''}</td>
            <td class="whitespace-nowrap">${fmtDate(it.stay.check_in)} → ${fmtDate(it.date)}${it.run ? '<div class="text-xs font-semibold">визаран, вернётся</div>' : ''}</td>
            <td><div class="flex flex-wrap items-center gap-1">
                <input type="time" step="300" class="input input-bordered input-xs w-24 ${it.time ? '' : 'input-warning'}" data-co-time="${i}" value="${e(it.time || '')}">
                <input type="text" class="input input-bordered input-xs w-36 ${it.dest ? '' : 'input-warning'}" data-co-dest="${i}" value="${e(it.dest || '')}" placeholder="куда едет">
                <button class="btn btn-xs" data-co="save" data-i="${i}">Сохранить</button></div></td>
            <td>${deadlineBadge(it)}</td>
            <td>${iss.length ? `<span class="text-warning">⚠</span> <span class="text-xs">${e(iss.join('; '))}</span>` : '<span class="badge badge-success badge-sm">готов</span>'}
                <div><button class="btn btn-ghost btn-xs mt-1" data-co="manual" data-i="${i}" title="Выписан на портале вручную — убрать из очереди">Выписан вручную</button>${Form3.q('Выезд отметили на портале сами. Если на портале он не выписан — сверка вернёт его в очередь. Человек ещё живёт — не эта кнопка: продлите его в шахматке.')}</div></td>
        </tr>`;
    }

    // Анкета, разобранная в сверке: выезд вписан из учётной книги (прошлый приезд, уехал давно, живёт не у нас)
    function pastRow(x) {
        return `<tr>
            <td><span class="font-medium">${e(x.r.name)}</span>
                <div class="text-xs opacity-70">${e(x.r.nationality || '')} · выезд из учётной книги, в шахматке этого проживания нет</div>
                <div class="text-xs font-mono opacity-70">${e(x.k.form3_id)}</div></td>
            <td class="whitespace-nowrap">${fmtDate(x.r.arrival)} → ${fmtDate(x.k.checkout_at.slice(0, 10))}</td>
            <td>${pastFields(x, true)}</td>
            <td>${pastDeadline(x.k)}</td>
            <td><span class="badge badge-success badge-sm">готов</span></td>
        </tr>`;
    }
    // Срок выписки — сутки от выезда, как у строк из шахматки (ВГ 16.12: очередь выглядит одинаково)
    const pastDue = k => new Date(new Date(k.checkout_at.slice(0, 16)).getTime() + DAY);
    function pastDeadline(k) {
        const deadline = pastDue(k);
        const left = deadline.getTime() - Date.now();
        const h = Math.max(0, Math.round(Math.abs(left) / HOUR));
        const title = `Выписать до ${fmtAt(deadline)}`;
        if (left < 0) return `<span class="badge badge-error whitespace-nowrap" title="${e(title)}">просрочено на ${h} ч</span>`;
        return `<span class="badge ${left < 4 * HOUR ? 'badge-error' : 'badge-ghost'} whitespace-nowrap" title="${e(title)}">до ${fmtAt(deadline)}</span>`;
    }
    // Расхождения сверки сейчас (список с портала в памяти), иначе — записанные при последней сверке
    const mismatchNow = () => portal?.known ? badOf(recon()) : (lastCheck?.mismatch || 0);

    // ==================== СВЯЗЬ С ПОРТАЛОМ ====================
    function portalPanel(nReady) {
        const wait = '<div class="alert mb-3 text-sm"><span class="loading loading-spinner loading-sm"></span> Жду список PENDING FOR CHECKOUT с портала…</div>';
        if (!portal) return location.hash === '#frro-checkout' ? wait : howTo(nReady);
        if (portal.offline) return (location.hash === '#frro-checkout' ? wait : howTo(nReady)) + portalBody(nReady);
        return portalBody(nReady);
    }

    // До закладки кнопки выписки нет — показываем, как до неё дойти (и при сверке из базы — 02.12 инструкция пропадала)
    function howTo(nReady) {
        // Как на «Подать» (ВГ 10.12: одинаковый вид): портал на связи — строка и кнопка; нет — большая «Открыть портал FRRO»
        if (Form3.portalWin()) return `<div class="alert alert-info mb-3 text-sm flex flex-wrap items-center gap-3">
                <button class="btn btn-sm btn-primary" data-co="portal-co">Сверить и выписать на портале</button>
                <span>Портал на связи${nReady ? ` · готовы к выписке: <b>${nReady}</b>` : ''}. Портал перейдёт на список невыписанных, ШРСК сверит его и пришлёт, кого выписать. Справа на портале — «Выписать этих N чел.».</span></div>`;
        return `<div class="flex flex-wrap items-center gap-3 mb-3">
            <button class="btn btn-primary btn-lg" data-co="open-portal">Открыть портал FRRO</button>
            <span class="text-sm opacity-70 max-w-md">Портал откроется в новой вкладке. Войдите и нажмите закладку <b>«ШРСК ↔ FRRO»</b> — сбоку откроется маленькое окно ШРСК: в нём «Сверить и выписать на портале»${nReady ? ` (готовы: ${nReady})` : ''}.
                Закладки ещё нет — <a class="link" data-co="bookmarks">возьмите на вкладке «Закладки»</a>.</span>
            </div>
            <div class="text-xs opacity-70 mb-3">Выписали на портале руками — нажмите «Выписан вручную» у человека, он уйдёт из очереди.</div>`;
    }

    function portalBody(nReady) {
        const full = portal.total == null || portal.rows.length >= portal.total;
        const linkRows = links.map((l, k) => `<tr>
            <td><input type="checkbox" class="checkbox checkbox-sm" data-co-link="${k}" ${l.sure ? 'checked' : ''}></td>
            <td>${e(labelOf(l.it.v))}<div class="text-xs opacity-70">${e(latinOf(l.it))} · заезд ${fmtDate(l.it.stay.check_in)}</div></td>
            <td><span class="font-mono">${e(l.row.id)}</span><div class="text-xs opacity-70">${e(l.row.name)} · ${e(l.row.nationality || '')} · заезд ${fmtDate(l.row.arrival)}</div>
                ${l.it.known || l.it.byName ? '' : `<div class="text-xs">гражданство в ШРСК не указано → ${e(isoOf(l.row.nationality) || 'выбрать вручную')}</div>`}</td>
            <td class="text-xs">${e(l.why)}${l.sure ? '' : ' <span class="text-warning">⚠ проверьте</span>'}</td></tr>`).join('');
        return `<div class="bg-base-100 rounded-lg p-4 mb-4 space-y-3 border border-primary">
            ${portal.offline ? `<div class="alert text-sm">Сверка из базы — список с портала от ${fmtAt(new Date(portal.at))}. Связывать и подтверждать можно сейчас; выписать и обновить список — закладка «ШРСК ↔ FRRO» на портале, потом «Сверить и выписать на портале».</div>` : ''}
            ${reconPanel()}
            ${portal.offline ? '' : `<div class="font-semibold">Портал FRRO: невыписанных ${portal.rows.length}${portal.total != null ? ` из ${portal.total}` : ''} (список на ${fmtAt(new Date(portal.at))})</div>`}
            ${full ? '' : '<div class="alert alert-warning text-sm">⚠ С портала пришёл неполный список — «уже выписаны» не проверяю. Нажмите закладку ещё раз.</div>'}
            ${links.length ? `<div><div class="font-medium mb-1">Анкеты без номера в ШРСК — нашлись на портале по имени (подтвердить можно и на панели портала):</div>
                <div class="overflow-x-auto"><table class="table table-sm"><thead><tr><th></th><th>В ШРСК</th><th>На портале</th><th>Почему</th></tr></thead>
                <tbody>${linkRows}</tbody></table></div>
                <button class="btn btn-sm btn-primary mt-1" data-co="link">Связать отмеченные</button></div>` : ''}
            ${stale.length ? `<div><div class="font-medium mb-1">Уже не в PENDING FOR CHECKOUT — значит, выписаны на портале раньше (${stale.length}):</div>
                <div class="text-sm">${stale.map(it => `${e(nameOf(it.v))} <span class="font-mono text-xs">${e(it.entry.form3_id)}</span>`).join('; ')}</div>
                <button class="btn btn-sm mt-1" data-co="stale">Отметить выписанными</button>${Form3.q(MANUAL_TIP)}</div>` : ''}
            ${notFound.length ? `<div><div class="font-medium mb-1">Уехали, номера анкеты нет, и среди невыписанных на портале не нашлись (${notFound.length}):</div>
                <div class="text-sm">${notFound.map(it => `${e(nameOf(it.v))} (${fmtDate(it.stay.check_in)} → ${fmtDate(it.date)})`).join('; ')}</div>
                <div class="text-xs opacity-70">Скорее всего, уже выписаны по учётной книге или анкету не подавали. Проверьте на портале и уберите из очереди.</div>
                <button class="btn btn-sm mt-1" data-co="notfound">Убрать из очереди</button>${Form3.q(MANUAL_TIP)}</div>` : ''}
            ${dupes.length ? `<div><div class="font-medium mb-1">Похоже, карточка уже есть — это тот же человек?</div>
                ${dupes.map((d, k) => `<div class="text-sm border-t py-1">${e(d.job.who)} — на портале <b>${e(d.data.name)}</b> ${e(d.data.passport || '')}
                    <div class="flex flex-wrap gap-1 mt-1">${d.candidates.map(c => `<button class="btn btn-xs" data-co="dupe" data-k="${k}" data-v="${e(c.id)}">Да: ${e(c.name)}${c.civil && c.civil !== c.name ? ' (' + e(c.civil) + ')' : ''} ${e(c.citizenship || '')} ${e(c.passport || '')}</button>`).join('')}
                    <button class="btn btn-xs btn-ghost" data-co="dupe" data-k="${k}" data-v="">Нет, завести новую</button></div></div>`).join('')}</div>` : ''}
            ${portal.offline ? '' : `<div class="flex flex-wrap items-center gap-2">
                <button class="btn btn-sm" data-co="send" ${nReady ? '' : 'disabled'}>Отправить на портал ещё раз (${nReady})</button>
                <span class="text-sm opacity-70">${nReady ? `Готовые к выписке (${nReady}) уже отправлены на вкладку портала — вернитесь туда и нажмите «Выписать этих ${nReady} чел.». Выпишутся только они.` : 'Готовых к выписке нет: у каждого должны быть номер анкеты, время и «куда едет», и он уже уехал.'}</span>
            </div>`}
            ${log.length ? `<div class="text-sm space-y-0.5">${log.map(l => `<div class="${l.ok ? '' : 'text-error'}">${e(l.text)}</div>`).join('')}</div>` : ''}
        </div>`;
    }

    // Латиница для сверки имён: паспорт → иначе транслит карточки
    const TR = { а: 'A', б: 'B', в: 'V', г: 'G', д: 'D', е: 'E', ё: 'E', ж: 'ZH', з: 'Z', и: 'I', й: 'I', к: 'K', л: 'L', м: 'M', н: 'N', о: 'O', п: 'P', р: 'R', с: 'S', т: 'T', у: 'U', ф: 'F', х: 'KH', ц: 'TS', ч: 'CH', ш: 'SH', щ: 'SHCH', ъ: '', ы: 'Y', ь: '', э: 'E', ю: 'IU', я: 'IA' };
    // Служебные слова духовных имён в сравнение не идут (иначе «дас» совпадёт с половиной списка)
    const STOP = new Set(['DAS', 'DASA', 'DASI', 'DD', 'DEVI', 'PRABHU', 'PRABKHU', 'MATAJI', 'MATADZHI', 'D']);
    const tokens = s => (s || '').toLowerCase().split('').map(c => TR[c] ?? c).join('').toUpperCase()
        .split(/[^A-Z]+/).filter(t => t.length > 1 && !STOP.has(t));
    function lev(a, b) {
        const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
        for (let j = 1; j <= b.length; j++) d[0][j] = j;
        for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
            d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        return d[a.length][b.length];
    }
    const near = (a, b) => a === b || lev(a, b) <= (Math.max(a.length, b.length) >= 6 ? 2 : 1);
    // Сколько слов совпало — каждое слово с обеих сторон засчитывается один раз (ВГ 15.12: «Atanasova Atanasova»
    // дважды совпала с TARASOVA, и Анастасия Тарасова «нашлась» как прошлый приезд Ралицы)
    function hitCount(our, their) {
        const left = [...their];
        let n = 0;
        for (const t of new Set(our)) {
            const i = left.findIndex(x => near(t, x));
            if (i >= 0) { left.splice(i, 1); n++; }
        }
        return n;
    }
    // Страна портала → ISO3 (обратный словарь Form3.COUNTRY)
    const isoOf = name => Object.keys(Form3.COUNTRY).find(k => Form3.COUNTRY[k] === (name || '').trim().toUpperCase()) || null;
    const dayDiff = (a, b) => Math.abs(DateUtils.parseDate(a) - DateUtils.parseDate(b)) / DAY;

    function analyze() {
        const rows = portal.rows;
        const pendingIds = new Set(rows.map(r => r.id));
        const usedIds = new Set(items.map(it => it.entry?.form3_id).filter(Boolean));
        const full = portal.total == null || rows.length >= portal.total;

        links = [];
        for (const it of items.filter(x => !x.entry?.form3_id && !marked(x))) {
            const our = latinOf(it) ? tokens(latinOf(it))
                : tokens(it.byName ? it.v.spiritual_name : `${it.v.first_name || ''} ${it.v.last_name || ''}`);
            const pass = (it.doc?.passport_number || '').replace(/\s/g, '').toUpperCase();
            // Имя (латиницей) — при любой дате заезда: на портале дата бывает фактической, не как в шахматке (ВГ 30.11);
            // близкая дата только поднимает выше и делает связку уверенной
            const cands = rows.filter(r => !usedIds.has(r.id) && !rejected.has(r.id + '|' + keyOf(it))).map(r => {
                const their = tokens(r.name);
                const hit = hitCount(our, their);
                const passOk = !!pass && !!r.passport && r.passport.replace(/\s/g, '').toUpperCase() === pass;
                const dd = r.arrival ? dayDiff(r.arrival, it.stay.check_in) : 99;
                return { r, hit, passOk, dd, score: (passOk ? 100 : 0) + hit * 10 + (dd <= 1 ? 5 : dd <= 7 ? 2 : 0) };
            // два слова — при любой дате; одно слово (только имя или только фамилия) — если заезд ±3 дня, и всегда с вопросом
            }).filter(c => c.passOk || (our.length && c.hit >= Math.min(2, our.length)) || (c.hit >= 1 && c.dd <= 3))
              .sort((a, b) => b.score - a.score);
            if (!cands.length) continue;
            const best = cands[0];
            const tie = cands.length > 1 && cands[1].score === best.score;
            links.push({
                it, row: best.r, passOk: best.passOk && !tie,
                // ±3 дня: на портале дата заезда — по правилу FRRO, обычно на 1–2 дня позже шахматки (02.12: так повисли 25 чел. группы 12.11)
                sure: !tie && (best.passOk || best.hit >= 2) && best.dd <= 3,
                why: [best.passOk ? 'паспорт совпал' : `имя совпало (${best.hit} из ${our.length})`,
                    best.dd === 0 ? 'заезд тот же' : best.dd <= 1 ? 'заезд ±1 день' : best.dd < 99 ? `заезд отличается на ${Math.round(best.dd)} дн.` : 'дата заезда на портале не прочиталась',
                    tie ? `ещё ${cands.length - 1} похожих` : ''].filter(Boolean).join(', ')
            });
            usedIds.add(best.r.id);
        }
        const linked = new Set(links.map(l => l.it));
        stale = full && !portal.offline ? items.filter(it => inQueue(it) && it.entry?.form3_id && !pendingIds.has(it.entry.form3_id)) : [];
        notFound = full && !portal.offline ? items.filter(it => inQueue(it) && (it.known || it.byName) && !it.entry?.form3_id && !linked.has(it)) : [];
    }

    function onMessage(ev) {
        if (ev.origin !== PORTAL || !ev.data || !ev.data.srskFrro) return;
        const m = ev.data;
        if (m.type === 'pending') {
            ev.source.postMessage({ srskFrro: 1, type: 'got', at: m.at }, PORTAL);
            if (portal && portal.at === m.at) return;
            portal = { source: ev.source, rows: m.rows || [], total: m.total, at: m.at };
            log = [];
            showTab();
            Promise.resolve(loaded).then(autoSync);
        } else if (m.type === 'checkout-ack') {
            coAck = true;
        } else if (m.type === 'result') {
            onResult(m);
        } else if (m.type === 'link') {
            // подтвердили связку на панели портала
            const l = links.find(x => x.row.id === m.form3_id && labelOf(x.it.v) === m.srsk);
            if (!l) return;
            linkList([l], true).then(() => askDetails([l])).then(load).then(() => {
                log.push({ ok: true, text: `Связано на портале: ${m.srsk} → ${m.form3_id}` });
                sendQueue(true);
            });
        } else if (m.type === 'details') {
            onDetails(m);
        } else if (m.type === 'dupe') {
            const d = dupes.find(x => x.form3_id === m.form3_id);
            if (d) resolveDupe(d, m.existing || null);
        }
    }

    // ==================== СВЕРКА: КАЖДАЯ НЕВЫПИСАННАЯ АНКЕТА ПОРТАЛА ВИДНА В ШРСК ====================
    // ВГ 02.12: «чтобы была система проверки, что действительно всё проведено». Раньше сверка шла только
    // от ШРСК к порталу — анкеты, не связанные ни с кем у нас, висели на портале невидимо (60 из 89).
    async function loadKnown() {
        const ids = portal.rows.map(r => r.id);
        portal.known = new Map();
        for (let i = 0; i < ids.length; i += 200) {
            const { data, error } = await Layout.db.from('form3_entries')
                .select('id, form3_id, vaishnava_id, checkout_marked_at, checkout_at, next_destination, notes, lives_outside').in('form3_id', ids.slice(i, i + 200));
            if (error) { Layout.handleError(error, 'Сверка с порталом'); return; }
            (data || []).forEach(x => portal.known.set(x.form3_id, x));
        }
    }

    // Перепроверка (ВГ 02.12): отметка «выписан» окончательна, только если портал это подтвердил.
    // Отмечен до этого списка, а анкета всё ещё в PENDING FOR CHECKOUT — отметку снимаем, человек
    // возвращается в очередь (случай 270826U1Z2HG: «Выписан вручную» 27.11, на портале не выписан).
    async function revertHanging() {
        const listAt = new Date(portal.at).getTime();
        const out = [];
        for (const k of portal.known.values()) {
            if (!k.checkout_marked_at || new Date(k.checkout_marked_at).getTime() >= listAt) continue;
            const note = `На портале всё ещё не выписан (сверка ${new Date().toLocaleString('ru-RU')}) — отметка «выписан» от ${fmtAt(new Date(k.checkout_marked_at))} снята`;
            const { error } = await Layout.db.from('form3_entries').update({
                checkout_marked_at: null, checkout_marked_by: null,
                notes: [k.notes, note].filter(Boolean).join('\n'), updated_at: new Date().toISOString()
            }).eq('id', k.id);
            if (error) { Layout.handleError(error, 'Снять отметку ' + k.form3_id); continue; }
            k.checkout_marked_at = null;
            const it = items.find(x => x.entry?.id === k.id);
            out.push(it ? labelOf(it.v) : k.form3_id);
        }
        return out;
    }

    // Журнал сверок: по нему ШРСК видит, давно ли сверялись с порталом
    async function saveCheck(reverted) {
        if (portal.saved === portal.at) return;
        portal.saved = portal.at;
        const c = recon();
        const { data, error } = await Layout.db.from('form3_portal_checks').insert({
            pending: portal.rows.length, mismatch: badOf(c),
            reverted, checked_by: window.currentUser?.vaishnava_id || null, rows: portal.rows
        }).select().single();
        if (error) { Layout.handleError(error, 'Журнал сверок'); return; }
        lastCheck = data;
        render();
    }

    function recon() {
        const out = { live: [], queue: [], confirm: [], hanging: [], old: [], prev: [], unknown: [], outside: [], done: [] };
        const listAt = new Date(portal.at).getTime();
        for (const r of portal.rows) {
            const it = items.find(x => x.entry?.form3_id === r.id);
            const kn = portal.known?.get(r.id);
            const markedAt = it?.entry?.checkout_marked_at || kn?.checkout_marked_at;
            if (markedAt && new Date(markedAt).getTime() > listAt) continue;   // выписали после этого списка
            if (markedAt) out.hanging.push({ r, it });
            else if (it) (it.ended ? out.queue : out.live).push({ r, it });
            else if (links.some(l => l.row.id === r.id)) out.confirm.push({ r, l: links.find(l => l.row.id === r.id) });
            else {
                const it = prevVisitOf(r);
                // живёт не у нас, Form III подаём мы (891) — не расхождение, пока не вписан выезд
                // выезд уже вписан (дата, время, «куда») — разобран, стоит в очереди на выписку, не расхождение (ВГ 16.12)
                // проживание с «Не выписывать в Form III» (849) — живёт у нас, анкета висит намеренно (ВГ 18.12, Анантаджит)
                const keep = outside.some(o => o.en.form3_id === r.id && !o.en.lives_outside);
                if (pastDone(kn)) out.done.push({ r });
                else if (keep) out.live.push({ r });
                else if (it) out.prev.push({ r, it }); else if (kn?.lives_outside) out.outside.push({ r }); else if (kn) out.old.push({ r }); else out.unknown.push({ r });
            }
        }
        return out;
    }
    const badOf = c => c.confirm.length + c.hanging.length + c.old.length + c.prev.length + c.unknown.length;

    // Анкета прошлого приезда (ВГ 02.12, Акшара: 260825I2DA8A от 2025 г.): человек у нас есть и к нынешнему
    // проживанию привязана другая, более поздняя анкета — эту выписывают на портале по учётной книге
    const normPass = p => (p || '').replace(/\s/g, '').toUpperCase();
    function prevVisitOf(r) {
        if (!r.arrival) return null;
        const pass = normPass(r.passport);
        const their = tokens(r.name);
        return items.find(it => {
            if (!it.entry?.form3_id || it.entry.form3_id === r.id || r.arrival >= it.stay.check_in) return false;
            if (pass && normPass(it.doc?.passport_number) === pass) return true;
            if (pass && portal.rows.some(x => x.id === it.entry.form3_id && normPass(x.passport) === pass)) return true;
            const our = latinOf(it) ? tokens(latinOf(it)) : tokens(`${it.v.first_name || ''} ${it.v.last_name || ''}`);
            return new Set(our).size >= 2 && hitCount(our, their) >= 2;
        }) || null;
    }

    // Кого можно связать с непознанной анкетой: все без анкеты — и уехавшие, и живущие (команда живёт месяцами,
    // дата заезда в шахматке бывает совсем другой — ВГ 02.12, Гульнара Дьяконова)
    const freeItems = () => items.filter(it => !marked(it) && !it.entry?.form3_id && !links.some(l => l.it === it));

    const pr = x => `${e(x.r.name)}${x.r.nationality ? ` <span class="text-xs opacity-70">${e(x.r.nationality)}</span>` : ''} <span class="font-mono text-xs opacity-70">${e(x.r.id)}</span> <span class="text-xs opacity-70">заезд ${fmtDate(x.r.arrival)}</span>`;
    const opt = it => `<option value="${items.indexOf(it)}">${e(labelOf(it.v))} · ${fmtDate(it.stay.check_in)}→${fmtDate(it.date)}${it.ended ? '' : ' · живёт'}${it.v.is_draft ? ' · черновая' : ''}</option>`;
    // Сколько слов имени совпало: русское имя карточки переводится в латиницу, мелкие расхождения прощаются
    function nameHits(it, r) {
        const their = tokens(r.name);
        const our = [...new Set([...tokens(latinOf(it)), ...tokens(labelOf(it.v).replace(/[()]/g, ' '))])];
        return hitCount(our.filter(t => t.length > 1), their);
    }
    // Выбор человека к анкете портала: сначала похожие по имени, потом заезд рядом, потом все по алфавиту
    function pick(x) {
        const free = freeItems();
        if (!free.length) return ' <span class="text-xs opacity-60">в ШРСК все уже связаны с анкетами</span>';
        const byHits = free.map(it => ({ it, h: nameHits(it, x.r) })).filter(c => c.h > 0)
            .sort((a, b) => b.h - a.h || (x.r.arrival ? dayDiff(a.it.stay.check_in, x.r.arrival) - dayDiff(b.it.stay.check_in, x.r.arrival) : 0)).map(c => c.it);
        const close = x.r.arrival ? free.filter(it => !byHits.includes(it) && dayDiff(it.stay.check_in, x.r.arrival) <= 7)
            .sort((a, b) => dayDiff(a.stay.check_in, x.r.arrival) - dayDiff(b.stay.check_in, x.r.arrival)) : [];
        const rest = free.filter(it => !byHits.includes(it) && !close.includes(it)).sort((a, b) => labelOf(a.v).localeCompare(labelOf(b.v), 'ru'));
        return ` <select class="select select-bordered select-xs max-w-md" data-co-pick="${e(x.r.id)}"><option value="">это… (кто в ШРСК)</option>
            ${byHits.length ? `<optgroup label="Похожи по имени">${byHits.map(opt).join('')}</optgroup>` : ''}
            ${close.length ? `<optgroup label="Заезд рядом (±7 дней)">${close.map(opt).join('')}</optgroup>` : ''}
            <optgroup label="Все без анкеты — по алфавиту">${rest.map(opt).join('')}</optgroup></select>
            <button class="btn btn-xs" data-co="pick" data-id="${e(x.r.id)}">Связать</button>`;
    }
    const confirmRow = x => `${pr(x)} → это <b>${e(labelOf(x.l.it.v))}</b> <span class="text-xs opacity-70">(${fmtDate(x.l.it.stay.check_in)}→${fmtDate(x.l.it.date)}${x.l.it.ended ? '' : ', живёт'}; ${e(x.l.why)})</span>?
        <button class="btn btn-xs btn-primary" data-co="yes" data-id="${e(x.r.id)}">Да, это он(а)</button>
        <button class="btn btn-xs btn-ghost" data-co="no" data-id="${e(x.r.id)}">Нет, не он(а)</button>`;

    // ==================== ВОПРОСЫ НАВЕРХУ СТРАНИЦЫ (ВГ 15.12) ====================
    // Анкету подали на портале руками — «это он(а)?» и «чья это анкета?» видны сразу, на любой вкладке,
    // а не внизу «Выписки». Только свежие: заезд за последний месяц или номер пришёл закладкой после Submit.
    const claims = new Set();   // номера анкет, пришедшие закладкой после Submit без человека
    function askPanel() {
        if (!portal?.known) return '';
        const c = recon();
        const from = DateUtils.toISO(new Date(Date.now() - LOOKBACK_DAYS * DAY));
        const fresh = c.unknown.filter(x => claims.has(x.r.id) || (x.r.arrival && x.r.arrival >= from))
            .sort((a, b) => (claims.has(b.r.id) - claims.has(a.r.id)));
        const waiting = [...claims].filter(id => !portal.rows.some(r => r.id === id));
        if (!c.confirm.length && !fresh.length && !waiting.length) return '';
        return `<div class="rounded-lg p-3 mb-3 border-2 border-warning bg-warning/10">
            <div class="font-semibold">⚠ Анкеты с портала ждут ответа: ${c.confirm.length + fresh.length + waiting.length}</div>
            <div class="text-xs opacity-70">Ответьте здесь: после «Да» или «Связать» номер анкеты привяжется к карточке, а паспорт, виза и фото подтянутся с портала сами (портал должен быть на связи).</div>
            ${c.confirm.length ? `<div class="mt-2 text-sm space-y-1"><div class="font-medium">Это он(а)?</div>${c.confirm.map(x => `<div>${confirmRow(x)}</div>`).join('')}</div>` : ''}
            ${fresh.length ? `<div class="mt-2 text-sm space-y-1"><div class="font-medium">Чья это анкета?</div>${fresh.map(x => `<div>${pr(x)}${pick(x)}</div>`).join('')}</div>` : ''}
            ${waiting.length ? `<div class="mt-2 text-sm">Анкета ${waiting.map(e).join(', ')}: жду список с портала — нажмите «Синхронизировать с порталом».</div>` : ''}
        </div>`;
    }
    // Номер пришёл закладкой после Submit, а чей — неизвестно (анкету заполняли на портале руками)
    function claim(id) {
        claims.add(id);
        Layout.showNotification(`Анкета ${id}: читаю её с портала, затем выберите, чья она`, 'info');
        const win = Form3.portalWin();
        if (win && !win.closed) startFromPortal(win, true, true);
        else Layout.showNotification('Портал не на связи — нажмите на портале закладку «ШРСК ↔ FRRO», затем «Синхронизировать с порталом»', 'warning');
        render();
    }

    function reconPanel() {
        if (!portal?.known) return '';
        const c = recon();
        const bad = badOf(c);
        const sec = (title, list, hint, fn = pr) => list.length ? `<div class="mt-2"><div class="font-medium">⚠ ${title} (${list.length})</div>
            ${hint ? `<div class="text-xs opacity-70">${hint}</div>` : ''}
            <div class="text-sm space-y-1 mt-1">${list.map(x => `<div>${fn(x)}</div>`).join('')}</div></div>` : '';
        return `<div class="rounded-lg p-3 border ${bad ? 'border-error bg-error/5' : 'border-success bg-success/5'}">
            <div class="font-semibold">Сверка с порталом: невыписанных там ${portal.rows.length} — ${bad ? `<span class="text-error">не сходится ${bad}</span>` : '<span class="text-success">всё сходится ✓</span>'}</div>
            <div class="text-sm">Живут у нас: <b>${c.live.length}</b> · уехали, в очереди на выписку: <b>${c.queue.length}</b>${c.outside.length ? ` · живут не у нас: <b>${c.outside.length}</b>` : ''}${c.done.length ? ` · выезд вписан, в очереди на выписку: <b>${c.done.length}</b>` : ''}</div>
            ${c.outside.length ? `<details class="mt-2"><summary class="cursor-pointer text-sm">Живут не у нас, Form III подаём мы (${c.outside.length}) — не расхождение</summary>
                <div class="text-xs opacity-70 mt-1">В шахматке их нет, на кухню не идут. Уедет — впишите «выезд был» и «Сохранить»: анкета уйдёт на портал вместе с остальными.</div>
                <div class="text-sm space-y-1 mt-1">${c.outside.map(x => `<div>${pr(x)}${pastFields(x)}</div>`).join('')}</div></details>` : ''}
            ${sec('Ждут «Да, это он(а)»', c.confirm, 'Нашлись по имени, но не уверенно (дата заезда далеко или похожих несколько). Проверьте и ответьте прямо здесь.', confirmRow)}
            ${sec('В ШРСК отмечены выписанными, а на портале висят', c.hanging, 'Отметку поставили, а на портале выписка не прошла (например, «Выписан вручную» без выписки на портале). Выпишите на портале.',
                x => `${pr(x)}${x.it ? ' — ' + e(labelOf(x.it.v)) : ''}`)}
            ${sec('Анкета в ШРСК есть, а проживания за последний месяц нет', c.old, 'Уехали давно — впишите, когда был выезд (из учётной книги): строка уйдёт на портал вместе с остальными.',
                x => pr(x) + pastFields(x))}
            ${sec('Прошлый приезд — впишите, когда был выезд', c.prev,
                'Человек у нас есть, но к нынешнему проживанию привязана другая, более поздняя анкета. Эта — от прежнего приезда. Дата подставлена из шахматки (если тот приезд в ней есть) — проверьте, впишите время и «куда», «Сохранить»: строка уйдёт на портал вместе с остальными.',
                x => `${pr(x)} — у нас <b>${e(labelOf(x.it.v))}</b> <span class="text-xs opacity-70">(сейчас анкета ${e(x.it.entry.form3_id)}, заезд ${fmtDate(x.it.stay.check_in)})</span>` + pastFields(x))}
            ${sec('В ШРСК не опознаны', c.unknown, 'Анкета ни с кем у нас не связана. Выберите человека — анкета привяжется: уехал — встанет в очередь на выписку, живёт — выпишется, когда уедет. Человека в списке нет (уехал больше месяца назад) — впишите «выезд был» из учётной книги: анкета уйдёт на портал вместе с остальными.', x => pr(x) + pick(x) + pastFields(x))}
        </div>`;
    }

    // ==================== ВЫЕЗД ПРОШЛОГО ПРИЕЗДА (ВГ 02.12) ====================
    // Не ставим выезд задним числом в шахматку (начисления, прасад, загрузка) — только в анкету form3_entries.
    // Подсказка: заезд в шахматке, в который попадает дата заезда анкеты (±3 дня); заезд «с 01.01.2026» — начало
    // данных ШРСК, значит, человек приехал раньше.
    function suggestPast(r, it) {
        if (!it || !r.arrival) return null;
        const s = (staysByV.get(it.v.id) || []).find(st => st.check_out < it.stay.check_in &&
            ((st.check_in <= r.arrival || dayDiff(st.check_in, r.arrival) <= 3) && st.check_out >= r.arrival ||
             st.check_in === DATA_START && r.arrival < DATA_START));
        if (!s) return null;
        const last = [...s.rows].sort((a, b) => a.check_out.localeCompare(b.check_out)).pop();
        return { date: s.check_out, time: last.departure_time ? last.departure_time.slice(0, 5) : '', dest: last.next_destination || '',
            hint: `в шахматке ${fmtDate(s.check_in)}→${fmtDate(s.check_out)}${s.check_in === DATA_START ? ' (с 01.01.2026 — начало данных ШРСК)' : ''}` };
    }
    const pastDone = k => !!(k?.checkout_at && k.checkout_at.length >= 16 && k.next_destination && !k.checkout_marked_at);
    function pastFields(x, queueRow) {
        const k = portal.known?.get(x.r.id);
        const sg = k?.checkout_at ? null : suggestPast(x.r, x.it);
        const date = k?.checkout_at ? k.checkout_at.slice(0, 10) : sg?.date || '';
        const time = k?.checkout_at?.length >= 16 ? k.checkout_at.slice(11, 16) : sg?.time || '';
        const dest = k?.next_destination || sg?.dest || '';
        const id = e(x.r.id);
        return `<div class="flex flex-wrap items-center gap-1 ml-4 mt-0.5">
            <span class="text-xs opacity-70">выезд был:</span>
            <input type="date" class="input input-bordered input-xs ${date ? '' : 'input-warning'}" data-past-date="${id}" value="${e(date)}" min="${e(x.r.arrival || '')}" max="${DateUtils.toISO(new Date())}">
            <input type="time" step="300" class="input input-bordered input-xs w-24 ${time ? '' : 'input-warning'}" data-past-time="${id}" value="${e(time)}">
            <input type="text" class="input input-bordered input-xs w-36 ${dest ? '' : 'input-warning'}" data-past-dest="${id}" value="${e(dest)}" placeholder="куда едет">
            <button class="btn btn-xs" data-co="past" data-id="${id}">Сохранить</button>
            ${pastDone(k) ? (queueRow ? '' : '<span class="badge badge-success badge-sm">готов — уйдёт на портал</span>') : sg ? `<span class="text-xs opacity-70">дата из шахматки: ${e(sg.hint)}</span>` : ''}
        </div>`;
    }
    // Готовые к выписке анкеты прошлых приездов: всё вписано, анкета висит на портале, к нынешнему заезду не привязана
    function pastReady() {
        if (!portal?.known) return [];
        return [...portal.known.values()].filter(k => pastDone(k) && !items.some(it => it.entry?.id === k.id))
            .map(k => ({ k, r: portal.rows.find(x => x.id === k.form3_id) })).filter(x => x.r);
    }
    async function savePast(id) {
        const r = portal?.rows.find(x => x.id === id);
        if (!r) return;
        const date = document.querySelector(`[data-past-date="${id}"]`).value;
        const time = document.querySelector(`[data-past-time="${id}"]`).value;
        const dest = document.querySelector(`[data-past-dest="${id}"]`).value.trim();
        if (!date || !time || !dest) { Layout.showNotification('Нужны дата, время и «куда едет»', 'error'); return; }
        if (r.arrival && date < r.arrival) { Layout.showNotification(`Выезд раньше заезда по анкете (${fmtDate(r.arrival)})`, 'error'); return; }
        if (date > DateUtils.toISO(new Date())) { Layout.showNotification('Выезд в будущем — портал такой не примет', 'error'); return; }
        const k = portal.known.get(id);
        const it = prevVisitOf(r);
        const note = `Выезд прошлого приезда вписан в «Выписке» ${new Date().toLocaleString('ru-RU')}`;
        const row = { checkout_at: `${date}T${time}`, next_destination: dest, updated_at: new Date().toISOString() };
        const { data, error } = k
            ? await Layout.db.from('form3_entries').update({ ...row, notes: [k.notes, note].filter(Boolean).join('\n') }).eq('id', k.id).select('id, form3_id, vaishnava_id, checkout_marked_at, checkout_at, next_destination, notes, lives_outside')
            : await Layout.db.from('form3_entries').insert({ ...row, notes: note, form3_id: id, vaishnava_id: it?.v.id || null, arrival_date: r.arrival || null })
                .select('id, form3_id, vaishnava_id, checkout_marked_at, checkout_at, next_destination, notes, lives_outside');
        if (error) { Layout.handleError(error, 'Выезд ' + id); return; }
        if (data?.[0]) portal.known.set(id, data[0]);
        Layout.showNotification(`${r.name}: сохранено`, 'success');
        render();
        if (portal.source && !portal.offline) sendQueue(true);
    }

    async function confirmLink(id) {
        const l = links.find(x => x.row.id === id);
        if (!l) return;
        await linkList([l], true);
        askDetails([l]);
        await loadKnown();
        await load();
        log.push({ ok: true, text: `Подтверждено: ${labelOf(l.it.v)} → ${id}` });
        if (portal.source) sendQueue(true); else render();
    }

    async function pickLink(id, btn) {
        const sel = btn?.previousElementSibling?.matches?.('select') ? btn.previousElementSibling : document.querySelector(`[data-co-pick="${CSS.escape(id)}"]`);
        const it = items[+sel?.value];
        const r = portal.rows.find(x => x.id === id);
        if (!it || !r || sel.value === '') { Layout.showNotification('Выберите человека', 'warning'); return; }
        const l = { it, row: r, sure: true, why: 'выбрано вручную в сверке' };
        await linkList([l], true);
        askDetails([l]);
        await loadKnown();
        await load();
        claims.delete(id);
        log.push({ ok: true, text: `Связано вручную: ${labelOf(it.v)} → ${id}` });
        if (portal.source) sendQueue(true); else render();
    }

    // ==================== КАРТОЧКА ПО ДАННЫМ ПОРТАЛА ====================
    // Связали по имени → просим закладку открыть анкету (👁) и прислать имя, гражданство, паспорт, визу
    function askDetails(chosen, photoOnly) {
        if (!portal?.source || portal.source.closed) return;
        for (const l of chosen) cardJobs.set(l.row.id, {
            resId: l.it.last.id, guest: l.it.byName ? l.it.v.spiritual_name : null, who: labelOf(l.it.v),
            vid: l.it.v.id || null, photoOnly: !!photoOnly
        });
        if (chosen.length) portal.source.postMessage({ srskFrro: 1, type: 'details', ids: chosen.map(l => l.row.id) }, PORTAL);
    }

    // Имя для карточки: кириллица из брони, если её слова совпали с паспортом; иначе латиница с портала
    const cap = w => w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : '';
    function cardNames(guest, given, surname) {
        const g = (guest || '').trim();
        const inner = (g.match(/\(([^)]+)\)/) || [])[1] || '';
        const outer = inner ? g.split('(')[0].trim() : '';
        const words = (inner || g).split(/\s+/).filter(Boolean);
        const hitW = target => words.find(w => tokens(w).some(t => near(t, target)));
        const sw = hitW(surname), gw = hitW((given || '').split(/\s+/)[0] || '');
        const latin = { first: (given || '').split(/\s+/).map(cap).join(' '), last: (surname || '').split(/\s+/).map(cap).join(' ') };
        if (sw && gw && sw !== gw) return { first: gw, last: sw, spiritual: outer || null };
        // без скобок и без совпадения — в брони духовное имя (или иное), гражданское берём с портала
        return { ...latin, spiritual: inner ? (outer || null) : (g && !sw && !gw ? g : null) };
    }

    async function onDetails(m) {
        const job = cardJobs.get(m.form3_id);
        if (!job) return;
        cardJobs.delete(m.form3_id);
        // Пока портал читает анкеты, список «к выписке» он пропускает — после каждого чтения отправляем заново,
        // иначе последний «только фото» или неудачный ответ оставлял панель без списка (16.12: Тарасова не ушла)
        if (!m.ok) { log.push({ ok: false, text: `${job.who}: анкету на портале не прочитал — ${m.error}` }); render(); if (portal) sendQueue(true); return; }
        if (job.photoOnly) {
            if (await portalPhoto(job.vid, m.data, job.who)) await load();
            render();
            if (portal) sendQueue(true);
            return;
        }
        await callCard(job, m.data, {});
    }

    // Фото из анкеты портала → «фото для FRRO» (ВГ 15.12). Только если его ещё нет: загруженное вручную не заменяем
    const PHOTO_NONE = 'srsk_form3_photo_none';
    function photoNone() { try { return JSON.parse(localStorage.getItem(PHOTO_NONE) || '[]') || []; } catch (e) { return []; } }
    async function portalPhoto(vid, data, who) {
        if (!vid) return false;
        if (!data.photo) {
            localStorage.setItem(PHOTO_NONE, JSON.stringify([...photoNone(), data.id].slice(-500)));
            return false;
        }
        const { data: v, error } = await Layout.db.from('vaishnavas').select('form3_photo_path').eq('id', vid).maybeSingle();
        if (error) { log.push({ ok: false, text: `${who}: фото с портала не записалось — ${error.message}` }); return false; }
        if (v?.form3_photo_path) return false;
        try {
            const img = await new Promise((resolve, reject) => {
                const i = new Image();
                i.onload = () => resolve(i);
                i.onerror = () => reject(new Error('картинка не открылась'));
                i.src = data.photo;
            });
            const canvas = document.createElement('canvas');
            canvas.width = img.width; canvas.height = img.height;
            canvas.getContext('2d').drawImage(img, 0, 0);
            const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.9));
            await Form3.storePhoto(vid, null, blob);
            log.push({ ok: true, text: `${who} (${data.id}): фото для FRRO взято с портала` });
            return true;
        } catch (err) {
            log.push({ ok: false, text: `${who}: фото с портала не записалось — ${err.message || err}` });
            return false;
        }
    }

    async function callCard(job, data, extra) {
        const words = (data.name || '').trim().toUpperCase().split(/\s+/).filter(Boolean);
        const surname = words.length > 1 ? words[words.length - 1] : (words[0] || '');
        const given = words.slice(0, -1).join(' ');
        const n = cardNames(job.guest, given, surname);
        const { data: res, error } = await Layout.db.rpc('form3_card_from_portal', {
            p_resident_id: job.resId, p_form3_id: data.id, p_given: given, p_surname: surname,
            p_first: n.first, p_last: n.last, p_spiritual: n.spiritual,
            p_citizenship: isoOf(data.nationality), p_passport: data.passport || null,
            p_visa_number: data.visa || null, p_visa_type: data.visa_type || null,
            p_existing: extra.existing || null, p_force_new: !!extra.force
        });
        if (error) { log.push({ ok: false, text: `${job.who}: карточка не записалась — ${error.message}` }); render(); return; }
        const what = { created: 'заведена новая карточка', linked_by_passport: 'привязан к карточке с тем же паспортом',
            linked_existing: 'привязан к выбранной карточке', filled: 'в карточку дописано недостающее' }[res.action];
        if (res.action === 'possible_dupes') {
            dupes = dupes.filter(x => x.form3_id !== data.id).concat([{ form3_id: data.id, job, data, candidates: res.candidates }]);
            log.push({ ok: false, text: `${job.who}: похоже, карточка уже есть — выберите ниже (или на панели портала)` });
        } else {
            dupes = dupes.filter(x => x.form3_id !== data.id);
            log.push({ ok: true, text: `${job.who} (${data.id}): ${what}${res.diff?.length ? ' ⚠ на портале другое: ' + res.diff.join('; ') : ''}` });
            await portalPhoto(res.vaishnava_id || job.vid, data, job.who);
            await load();
        }
        render();
        if (portal) sendQueue(true);
    }

    async function resolveDupe(d, existing) {
        dupes = dupes.filter(x => x !== d);
        await callCard(d.job, d.data, existing ? { existing } : { force: true });
    }

    // Сразу после списка с портала (ВГ 27.11): уже выписанных на портале — отметить в ШРСК само,
    // уверенные связки анкет — связать само, и тут же вернуть на портал тех, кто заполнен.
    async function autoSync() {
        await loadKnown();
        const reverted = await revertHanging();
        if (reverted.length) await load();
        analyze();
        render();
        // Связки с анкетами портала — только после «Да, это он(а)» (ВГ 12.12); исключение — номер паспорта
        // в карточке совпал с анкетой точно (ВГ 15.12): это он, связываем сами и дочитываем карточку
        const sure = links.filter(l => l.passOk && l.it.v.id);
        if (sure.length) { await linkList(sure, true); askDetails(sure); }
        // Номер анкеты есть, а карточки нет или она неполная (нет гражданства/паспорта) — дочитать с портала (ВГ 30.11)
        const pendingIds = new Set(portal.rows.map(r => r.id));
        const thin = items.filter(it => !marked(it) && it.entry?.form3_id && pendingIds.has(it.entry.form3_id)
            && (it.byName || !it.known || !it.doc?.passport_number) && !sure.some(l => l.it === it));
        if (thin.length) askDetails(thin.map(it => ({ it, row: { id: it.entry.form3_id } })));
        // Карточка полная, а фото для FRRO нет — берём фото из анкеты на портале (ВГ 15.12); где на портале
        // фото не нашлось, второй раз не открываем
        const noPhoto = items.filter(it => !marked(it) && it.entry?.form3_id && pendingIds.has(it.entry.form3_id)
            && it.v.id && !it.v.form3_photo_path && !thin.includes(it) && !photoNone().includes(it.entry.form3_id));
        if (noPhoto.length) askDetails(noPhoto.map(it => ({ it, row: { id: it.entry.form3_id } })), true);
        if (stale.length) await markDone(stale, `На портале уже не в PENDING FOR CHECKOUT — выписан (сверка ${new Date().toLocaleDateString('ru-RU')})`, true);
        // Уехал, номера анкеты нет и на портале среди невыписанных не нашёлся — выписывать нечего (ВГ 12.12)
        const gone = [...notFound];
        if (gone.length) await markDone(gone, `Нет среди невыписанных на портале (сверка ${new Date().toLocaleString('ru-RU')}) — выписывать нечего, убран из очереди`, true);
        if (sure.length || stale.length || gone.length) await load();
        if (sure.length) log.push({ ok: true, text: `Связано с анкетами портала: ${sure.map(l => nameOf(l.it.v)).join(', ')}` });
        if (stale.length) log.push({ ok: true, text: `Уже выписаны на портале — отмечено в ШРСК: ${stale.map(it => nameOf(it.v)).join(', ')}` });
        if (gone.length) log.push({ ok: true, text: `Нет на портале — выписывать нечего, убраны из очереди: ${gone.map(it => nameOf(it.v)).join(', ')}` });
        if (reverted.length) log.push({ ok: false, text: `⚠ Были отмечены выписанными, а на портале висят — отметка снята, снова в очереди: ${reverted.join(', ')}` });
        await saveCheck(reverted.length);
        sendQueue(true);
    }

    function sendQueue(auto) {
        if (!portal?.source || portal.source.closed) {
            Layout.showNotification('Вкладка портала закрыта — нажмите закладку «ШРСК ↔ FRRO» на портале ещё раз', 'error');
            return;
        }
        const list = items.filter(ready).map(it => ({
            form3_id: it.entry.form3_id, who: latinOf(it) || nameOf(it.v), srsk_name: nameOf(it.v),
            arrival: it.stay.check_in, date: it.date, time: portalTime(it.time), dest: it.dest
        })).concat(pastReady().map(({ k, r }) => ({
            form3_id: k.form3_id, who: r.name, srsk_name: r.name + ' (прошлый приезд)',
            arrival: r.arrival, date: k.checkout_at.slice(0, 10), time: portalTime(k.checkout_at.slice(11, 16)), dest: k.next_destination
        })));
        const waiting = items.filter(it => inQueue(it) && !ready(it)).length;
        // неуверенные связки по имени — подтвердить можно прямо на панели портала
        const ask = links.filter(l => !l.sure).map(l => ({
            form3_id: l.row.id, srsk: labelOf(l.it.v), srsk_in: l.it.stay.check_in,
            name: l.row.name, nationality: l.row.nationality || '', arrival: l.row.arrival, why: l.why
        }));
        if (!list.length && !ask.length && !dupes.length && !auto) return;
        const dup = dupes.map(d => ({ form3_id: d.form3_id, who: d.job.who, portal_name: d.data.name, passport: d.data.passport || '',
            candidates: d.candidates.map(c => ({ id: c.id, name: c.name, civil: c.civil, citizenship: c.citizenship || '', passport: c.passport || '' })) }));
        const c = portal.known ? recon() : null;
        const bad = c ? badOf(c) : 0;
        const notice = bad ? `⚠ Сверка: из ${portal.rows.length} невыписанных на портале не сходится ${bad}` +
            ` (${[c.unknown.length && `не опознаны в ШРСК — ${c.unknown.length}`, c.confirm.length && `ждут «Да, это он(а)» — ${c.confirm.length}`,
                c.hanging.length && `отмечены выписанными, но висят — ${c.hanging.length}`, c.old.length && `уехали давно — ${c.old.length}`,
                c.prev.length && `прошлые приезды — выписать по книге — ${c.prev.length}`].filter(Boolean).join(', ')}).` +
            ' Разберите в окне ШРСК, вкладка «Выписка» → «Сверка с порталом».' : '';
        portal.source.postMessage({ srskFrro: 1, type: 'queue', items: list, waiting, ask, dupes: dup, notice }, PORTAL);
        log.push({ ok: true, text: list.length
            ? `На портал отправлено к выписке: ${list.length} чел. Вернитесь на вкладку портала и нажмите «Выписать этих ${list.length} чел.».`
            : 'Выписывать на портале пока некого: ни у кого в очереди не заполнено всё нужное.' });
        render();
    }

    async function onResult(m) {
        const it = items.find(x => x.entry?.form3_id === m.form3_id);
        if (!m.ok) {
            log.push({ ok: false, text: `✗ ${it ? nameOf(it.v) : m.form3_id}: ${m.error}` });
            render();
            return;
        }
        const k = !it && portal?.known?.get(m.form3_id);
        if (k) {   // прошлый приезд — анкета без нынешнего заезда
            const at = new Date().toISOString();
            const { error } = await Layout.db.from('form3_entries').update({
                checkout_marked_at: at, checkout_marked_by: window.currentUser?.vaishnava_id || null,
                checkout_at: `${m.date}T${m.time}`, next_destination: m.dest, updated_at: at
            }).eq('id', k.id);
            if (error) { log.push({ ok: false, text: `✓ ${m.form3_id} выписан на портале, но в ШРСК не записалось: ${error.message}` }); render(); return; }
            k.checkout_marked_at = at;
            log.push({ ok: true, text: `✓ ${m.form3_id} (прошлый приезд), ${fmtDate(m.date)} ${m.time}, ${m.dest}` });
            render();
            return;
        }
        if (!it) { log.push({ ok: false, text: `✓ ${m.form3_id} выписан на портале, но в ШРСК его нет в очереди — отметьте вручную` }); render(); return; }
        const { error } = await Layout.db.from('form3_entries').update({
            checkout_marked_at: new Date().toISOString(), checkout_marked_by: window.currentUser?.vaishnava_id || null,
            checkout_at: `${m.date}T${m.time}`, next_destination: m.dest, updated_at: new Date().toISOString()
        }).eq('id', it.entry.id);
        if (error) { log.push({ ok: false, text: `✓ ${nameOf(it.v)} выписан на портале, но в ШРСК не записалось: ${error.message}` }); render(); return; }
        it.entry.checkout_marked_at = new Date().toISOString();
        it.entry.next_destination = m.dest;
        log.push({ ok: true, text: `✓ ${nameOf(it.v)} — ${m.form3_id}, ${fmtDate(m.date)} ${m.time}, ${m.dest}` });
        render();
    }

    // ==================== ЗАПИСЬ ====================
    async function saveRow(i) {
        const it = items[i];
        const time = document.querySelector(`[data-co-time="${i}"]`).value || null;
        const dest = document.querySelector(`[data-co-dest="${i}"]`).value.trim() || null;
        if (it.run && !(time && dest)) { Layout.showNotification('Визаран: впишите и время, и куда летит', 'error'); return; }
        const upd = { checkout_at: `${it.date}T${time}`, next_destination: dest, updated_at: new Date().toISOString() };
        const { error } = !it.run ? await Layout.db.from('residents').update({ departure_time: time, next_destination: dest }).eq('id', it.last.id)
            : it.entry ? await Layout.db.from('form3_entries').update(upd).eq('id', it.entry.id)
            : await Layout.db.from('form3_entries').insert({ ...upd, vaishnava_id: it.v.id, resident_id: it.stay.rows[0].id, arrival_date: it.stay.check_in, expected_checkout: it.date });
        if (error) { Layout.handleError(error, 'Выписка'); return; }
        Layout.showNotification(`${nameOf(it.v)}: сохранено`, 'success');
        await load();
        if (portal) sendQueue(true);   // дописали время/куда — человек сразу уходит в список на портале
    }

    // Отметить «выписан» без закладки (вручную / уже выписан / убрать из очереди)
    async function markDone(list, note, quiet) {
        for (const it of list) {
            const row = {
                checkout_marked_at: new Date().toISOString(), checkout_marked_by: window.currentUser?.vaishnava_id || null,
                checkout_at: it.time ? `${it.date}T${it.time}` : null, next_destination: it.dest,
                notes: [it.entry?.notes, note].filter(Boolean).join('\n'), updated_at: new Date().toISOString()
            };
            const { error } = it.entry
                ? await Layout.db.from('form3_entries').update(row).eq('id', it.entry.id)
                : await Layout.db.from('form3_entries').insert({ ...row, vaishnava_id: it.v.id, resident_id: it.stay.rows[0].id,
                    arrival_date: it.stay.check_in, expected_checkout: it.stay.check_out });
            if (error) { Layout.handleError(error, nameOf(it.v)); return; }
        }
        if (quiet) return;
        Layout.showNotification(`Отмечено: ${list.length}`, 'success');
        await load();
    }

    async function linkChosen() {
        const chosen = links.filter((l, k) => document.querySelector(`[data-co-link="${k}"]`)?.checked);
        if (!chosen.length) return;
        await linkList(chosen);
        askDetails(chosen);
        await load();
        if (portal?.source) sendQueue(true);   // новые связанные могут быть готовы — обновить список на портале
    }

    async function linkList(chosen, quiet) {
        const stamp = new Date().toLocaleDateString('ru-RU');
        for (const l of chosen) {
            const it = l.it;
            const row = {
                form3_id: l.row.id,
                submitted_at: l.row.submitted ? `${l.row.submitted}T12:00:00` : new Date().toISOString(),
                notes: [it.entry?.notes, `Связано с анкетой портала закладкой выписки ${stamp} (${l.why})`].filter(Boolean).join('\n'),
                updated_at: new Date().toISOString()
            };
            const { error } = it.entry
                ? await Layout.db.from('form3_entries').update(row).eq('id', it.entry.id)
                : await Layout.db.from('form3_entries').insert({ ...row, vaishnava_id: it.v.id, resident_id: it.stay.rows[0].id,
                    arrival_date: it.stay.check_in, expected_checkout: it.stay.check_out });
            if (error) { Layout.handleError(error, nameOf(it.v)); return; }
            // гражданство не было указано — берём с портала
            const iso = !it.known && it.v.id && isoOf(l.row.nationality);
            if (iso) {
                const { error: cErr } = await Layout.db.from('vaishnavas').update({ citizenship: iso }).eq('id', it.v.id).is('citizenship', null);
                if (cErr) Layout.handleError(cErr, nameOf(it.v));
            }
        }
        if (!quiet) Layout.showNotification(`Связано анкет: ${chosen.length}`, 'success');
        Form3.reload();
    }

    // ==================== ЗАКЛАДКА (исполняется на indianfrro.gov.in) ====================
    // Техника заполнения — docs/form-iii.md, «Как выписывать скриптом». eval на портале запрещён CSP.
    function bmCheckout(winArg) {
        (async () => {
            const SRSK = '__SRSK_ORIGIN__';
            const sleep = ms => new Promise(r => setTimeout(r, ms));
            const norm = s => (s || '').replace(/\s+/g, ' ').trim().toUpperCase();
            const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
            const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
            const RE_ID = /\b\d{6}(?=[A-Z0-9]{0,5}[A-Z])[A-Z0-9]{6}\b/;
            if (window.__srskCo && window.__srskCo.busy) { alert('Выписка уже идёт — дождитесь конца.'); return; }
            // Окно ШРСК — маленькое отдельное сбоку, портал остаётся перед глазами (ВГ 02.12: вкладка перебрасывала).
            // Уже открыто — берём то же окно без перезагрузки; новое (about:blank) — ведём на ШРСК
            const feat = 'popup,width=560,height=760,left=' + Math.max(0, screen.availWidth - 580) + ',top=40';
            // Запуск из окна ШРСК (кнопка «Выписка уехавших на портале») — окно уже есть, берём его
            const w = winArg || window.open('', 'srsk_frro', feat);
            let fresh = false;
            if (w && !winArg) {
                try { fresh = w.location.href === 'about:blank'; } catch (e) { fresh = false; }   // чужой origin — это уже ШРСК
                if (fresh) w.location.href = SRSK + '/reception/form3.html#frro-checkout';
                try { window.focus(); } catch (e) {}
            }
            if (!w) { alert('Браузер не дал открыть ШРСК — разрешите всплывающие окна для портала и нажмите закладку ещё раз.'); return; }
            const st = window.__srskCo = { busy: false, w: w };

            // Панель поверх портала
            let panel = document.getElementById('srskCoPanel');
            if (!panel) {
                panel = document.createElement('div');
                panel.id = 'srskCoPanel';
                panel.style.cssText = 'position:fixed;top:12px;right:12px;z-index:2147483000;width:480px;max-height:85vh;overflow:auto;background:#fff;color:#000;border:2px solid #8b5cf6;border-radius:10px;padding:12px;font:13px/1.45 Arial,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.25)';
                document.body.appendChild(panel);
            }
            const say = html => {
                panel.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px"><b>ШРСК → выписка</b>' +
                    '<button id="srskCoX" style="border:0;background:none;font-size:18px;cursor:pointer">×</button></div>' + html;
                panel.querySelector('#srskCoX').onclick = () => { if (!st.busy) panel.remove(); };
            };
            const btnStyle = 'padding:6px 12px;border-radius:6px;border:1px solid #8b5cf6;cursor:pointer;margin-right:6px';

            const body = () => document.querySelector('.mat-tab-body-active') || document;
            const extend = () => {
                const b = Array.from(document.querySelectorAll('button')).find(x => norm(x.textContent).indexOf('EXTEND SESSION') >= 0);
                if (b) b.click();
                document.querySelectorAll('.swal2-container.swal2-backdrop-hide').forEach(x => x.remove());
            };
            const waitFor = async (fn, ms) => { for (let t = 0; t < (ms || 10000); t += 250) { const r = fn(); if (r) return r; await sleep(250); } return null; };
            const setVal = (x, v) => {
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(x, v);
                x.dispatchEvent(new Event('input', { bubbles: true }));
                x.dispatchEvent(new Event('change', { bubbles: true }));
            };
            const enter = x => ['keydown', 'keypress', 'keyup'].forEach(t =>
                x.dispatchEvent(new KeyboardEvent(t, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true })));
            const fire = (x, y) => {
                const t = document.elementFromPoint(x, y);
                if (!t) return;
                ['mousedown', 'mouseup', 'click'].forEach(type =>
                    t.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, view: window })));
            };
            const visible = x => { const r = x.getBoundingClientRect(); return r.width > 0 && r.height > 0; };

            async function openPending() {
                extend();
                const findTab = () => Array.from(document.querySelectorAll('.mat-tab-label, [role="tab"]')).find(x => norm(x.textContent).indexOf('PENDING FOR CHECKOUT') >= 0);
                let lbl = findTab();
                if (!lbl) {
                    // Закладку нажали не на Form III Details (например, на Home) — переходим сами через меню слева
                    const items = Array.from(document.querySelectorAll('a, li, span, div, mat-list-item')).filter(x => norm(x.textContent) === 'FORM III DETAILS');
                    const link = items.length ? items[items.length - 1] : null;
                    if (link) {
                        say('Открываю Form III Details…');
                        (link.closest('a, [routerlink], mat-list-item, li') || link).click();
                        lbl = await waitFor(findTab, 15000);
                        await sleep(1000);
                    }
                }
                if (!lbl) throw new Error('не вижу вкладку PENDING FOR CHECKOUT — откройте слева Form III Details и нажмите закладку ещё раз');
                if (lbl.getAttribute('aria-selected') !== 'true') { lbl.click(); await sleep(1500); }
            }
            const searchBox = () => body().querySelector('input[placeholder*="earch"], input[matinput], input');

            // ---- Список PENDING FOR CHECKOUT целиком ----
            async function readPending() {
                await openPending();
                const s = searchBox();
                if (s && s.value) { setVal(s, ''); enter(s); await sleep(1500); }
                const ps = body().querySelector('mat-paginator mat-select');
                if (ps && norm(ps.textContent) !== '15') {
                    (ps.querySelector('.mat-select-trigger') || ps).click(); await sleep(500);
                    const o = Array.from(document.querySelectorAll('mat-option')).find(x => norm(x.textContent) === '15');
                    if (o) { o.click(); await sleep(1500); }
                }
                const first = body().querySelector('button.mat-paginator-navigation-first');
                if (first && !first.disabled) { first.click(); await sleep(1500); }
                const heads = Array.from(body().querySelectorAll('thead th')).map(th => norm(th.textContent));
                const col = re => heads.findIndex(h => re.test(h));
                const ci = { name: col(/NAME/), nat: col(/NATIONALITY/), pass: col(/PASSPORT/), arr: col(/ARRIVAL/), sub: col(/SUBMISSION/) };
                const iso = s => { const m = (s || '').match(/(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})/); return m ? m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0') : null; };
                const rows = [], seen = {};
                for (let page = 0; page < 300; page++) {
                    const trs = Array.from(body().querySelectorAll('tbody tr'));
                    trs.forEach(tr => {
                        const td = Array.from(tr.querySelectorAll('td')).map(x => x.innerText.trim());
                        const m = tr.innerText.match(RE_ID);
                        if (!m || seen[m[0]]) return;
                        seen[m[0]] = 1;
                        rows.push({ id: m[0], name: ci.name >= 0 ? td[ci.name] : '', nationality: ci.nat >= 0 ? td[ci.nat] : '', passport: ci.pass >= 0 ? td[ci.pass] : '',
                            arrival: ci.arr >= 0 ? iso(td[ci.arr]) : null, submitted: ci.sub >= 0 ? iso(td[ci.sub]) : null });
                    });
                    say('Читаю список невыписанных на портале… ' + rows.length);
                    const next = body().querySelector('button.mat-paginator-navigation-next');
                    if (!next || next.disabled) break;
                    const firstId = (trs[0] && (trs[0].innerText.match(RE_ID) || [])[0]) || '';
                    next.click();
                    await waitFor(() => { const r = body().querySelector('tbody tr'); return r && (r.innerText.match(RE_ID) || [])[0] !== firstId; }, 10000);
                    await sleep(300);
                }
                const lab = body().querySelector('.mat-paginator-range-label');
                const tm = lab && lab.textContent.match(/of\s+(\d+)/i);
                return { rows: rows, total: tm ? +tm[1] : null };
            }

            // ---- Выписка одного ----
            async function setDate(dlg, iso) {
                const p = iso.split('-').map(Number), y = p[0], m = p[1], d = p[2];
                const inp = dlg.querySelector('[formcontrolname="date_of_departure"]');
                // пока окно раскрывается, нажатие на календарь теряется (проверено 17.11) — пауза и повтор
                let cal = null;
                for (let k = 0; k < 3 && !cal; k++) {
                    await sleep(800);
                    (dlg.querySelector('mat-datepicker-toggle button') || inp).click();
                    cal = await waitFor(() => document.querySelector('mat-calendar'), 2000);
                }
                if (!cal) throw new Error('не открылся календарь');
                cal.querySelector('.mat-calendar-period-button').click(); await sleep(500);
                for (const label of [String(y), MONTHS[m - 1] + ' ' + y, MONTHS[m - 1] + ' ' + d + ', ' + y]) {
                    const c = document.querySelector('mat-calendar [aria-label="' + label + '"]');
                    if (!c || c.getAttribute('aria-disabled') === 'true') throw new Error('в календаре нельзя выбрать «' + label + '» (раньше заезда или в будущем?)');
                    (c.querySelector('.mat-calendar-body-cell-content') || c).click();
                    await sleep(500);
                }
                const t = (inp.value.match(/\d+|[A-Za-z]{3,}/g) || []);
                const ok = t.indexOf(String(y)) >= 0 && t.some(x => +x === d) &&
                    (t.some(x => +x === m) || t.some(x => MONTHS[m - 1].toUpperCase().indexOf(x.toUpperCase()) === 0));
                if (!ok) throw new Error('дата встала «' + inp.value + '», нужно ' + iso);
            }
            async function dial(num, isHour) {
                const els = Array.from(document.querySelectorAll('.clock-face__number')).filter(visible)
                    .filter(x => x.innerText.trim() !== '' && +x.innerText.trim() === num);
                const el = els[isHour && num === 0 ? els.length - 1 : 0];
                if (!el) throw new Error('на циферблате нет ' + num);
                const face = el.closest('.clock-face') || el.parentElement;
                const fr = face.getBoundingClientRect(), cx = fr.left + fr.width / 2, cy = fr.top + fr.height / 2;
                const r = (el.querySelector('span') || el).getBoundingClientRect();
                let x = r.left + r.width / 2, y = r.top + r.height / 2;
                if (isHour && (num === 9 || num === 21)) { // баг портала: «девять часов» по центру не ставится
                    const a = Math.atan2(y - cy, x - cx) + 0.05, R = Math.hypot(x - cx, y - cy);
                    x = cx + R * Math.cos(a); y = cy + R * Math.sin(a);
                }
                fire(x, y);
                await sleep(500);
                return { cx, cy, a: Math.atan2(y - cy, x - cx), half: fr.width / 2 };
            }
            const ctrl = k => document.querySelectorAll('.timepicker-dial__control')[k];
            const ctrlVal = k => { const c = ctrl(k); return c ? +((c.value != null && c.value !== '' ? c.value : c.textContent) || '').trim() : NaN; };
            async function setTime(dlg, hhmm) {
                const H = +hhmm.slice(0, 2), M = +hhmm.slice(3, 5);
                const inp = dlg.querySelector('[formcontrolname="time_of_departure"]');
                inp.click();
                if (!(await waitFor(() => ctrl(0), 5000))) throw new Error('не открылись часы');
                await sleep(500);
                ctrl(0).dispatchEvent(new FocusEvent('focus')); await sleep(400);
                const hourOk = () => ctrlVal(0) === H || (H === 0 && ctrlVal(0) === 24);
                const g = await dial(H, true);
                // По центру цифры внешний круг (1–12) порой ловится как внутренний (13–00) — 30.11 час 1 встал 13.
                // Повтор по тому же углу на другом расстоянии от центра: внешний — дальше, внутренний — ближе.
                const outer = H >= 1 && H <= 12;
                for (const f of (outer ? [0.69, 0.75, 0.62] : [0.45, 0.4, 0.5])) {
                    if (hourOk()) break;
                    ctrl(0).dispatchEvent(new FocusEvent('focus')); await sleep(400);
                    fire(g.cx + g.half * f * Math.cos(g.a), g.cy + g.half * f * Math.sin(g.a));
                    await sleep(500);
                }
                if (!hourOk()) throw new Error('час встал ' + ctrlVal(0) + ', нужно ' + H);
                ctrl(1).dispatchEvent(new FocusEvent('focus')); await sleep(400);
                await dial(M, false);
                if (ctrlVal(1) !== M) throw new Error('минуты встали ' + ctrlVal(1) + ', нужно ' + M);
                const ok = Array.from(document.querySelectorAll('button')).filter(visible).find(b => norm(b.textContent) === 'OK');
                if (!ok) throw new Error('нет кнопки OK у часов');
                ok.click();
                await sleep(1300);
                const t = (inp.value.match(/\d+|AM|PM/gi) || []);
                let h = +t[0];
                const pm = t.some(x => /PM/i.test(x)), am = t.some(x => /AM/i.test(x));
                if (pm && h < 12) h += 12;
                if (am && h === 12) h = 0;
                if (h !== H || +t[1] !== M) throw new Error('время встало «' + inp.value + '», нужно ' + hhmm);
            }
            async function markOne(it) {
                extend();
                await openPending();
                const s = searchBox();
                if (!s) throw new Error('нет поля поиска');
                let row = null;
                for (let k = 0; k < 2 && !row; k++) {
                    setVal(s, it.form3_id); enter(s);
                    row = await waitFor(() => {
                        const trs = Array.from(body().querySelectorAll('tbody tr'));
                        return trs.length === 1 && trs[0].innerText.indexOf(it.form3_id) >= 0 ? trs[0] : null;
                    }, 8000);
                }
                if (!row) throw new Error('анкеты нет в PENDING FOR CHECKOUT (уже выписан?)');
                const b = row.querySelector('[mattooltip="Mark Checkout"], [ng-reflect-message="Mark Checkout"]');
                if (!b) throw new Error('нет кнопки Mark Checkout');
                b.click();
                const dlg = await waitFor(() => { const d = document.querySelector('mat-dialog-container'); return d && d.querySelector('[formcontrolname="date_of_departure"]') ? d : null; }, 8000);
                if (!dlg) throw new Error('не открылось окно Checkout Entry');
                if (dlg.innerText.indexOf(it.form3_id) < 0) throw new Error('в окне выписки другой номер анкеты');
                await setDate(dlg, it.date);
                await setTime(dlg, it.time);
                const nd = dlg.querySelector('[formcontrolname="next_destination"]');
                setVal(nd, it.dest); nd.dispatchEvent(new Event('blur', { bubbles: true }));
                await sleep(300);
                if (norm(nd.value) !== norm(it.dest)) throw new Error('«куда едет» встало «' + nd.value + '»');
                const form = dlg.querySelector('form');
                if (form && form.classList.contains('ng-invalid')) throw new Error('портал считает форму незаполненной');
                const sub = Array.from(dlg.querySelectorAll('button')).find(x => norm(x.textContent) === 'SUBMIT');
                if (!sub || sub.disabled) throw new Error('кнопка Submit недоступна');
                sub.click();
                const pop = await waitFor(() => { const p = document.querySelector('.swal2-popup'); return p && visible(p) ? p : null; }, 15000);
                if (!pop) throw new Error('после Submit нет ответа портала — проверьте вручную во вкладке CHECKED OUT');
                const txt = norm(pop.innerText);
                const conf = pop.querySelector('.swal2-confirm');
                if (txt.indexOf('SUCCESS') < 0) throw new Error('портал ответил: ' + pop.innerText.trim());
                if (conf) conf.click();
                await sleep(1500);
            }

            // ---- Обмен с окном ШРСК ----
            if (st.onMsg) window.removeEventListener('message', st.onMsg);
            let got = false;
            st.onMsg = ev => {
                if (ev.origin !== SRSK || !ev.data || !ev.data.srskFrro) return;
                if (ev.data.type === 'got') got = true;
                if (ev.data.type === 'queue') showQueue(ev.data.items || [], ev.source, ev.data.waiting || 0, ev.data.ask || [], ev.data.dupes || [], ev.data.notice || '');
                if (ev.data.type === 'details') readDetails(ev.data.ids || [], ev.source);
            };
            window.addEventListener('message', st.onMsg);

            // Данные анкеты для карточки ШРСК: окно просмотра (👁) в PENDING FOR CHECKOUT (ВГ 30.11)
            st.detailQ = st.detailQ || Promise.resolve();
            function readDetails(ids, src) {
                st.detailQ = st.detailQ.then(async () => {
                    for (const id of ids) {
                        while (st.busy) await sleep(1000);
                        st.busy = true;
                        try {
                            await openPending();
                            const s = searchBox();
                            setVal(s, id); enter(s);
                            const row = await waitFor(() => { const trs = Array.from(body().querySelectorAll('tbody tr')); return trs.length === 1 && trs[0].innerText.indexOf(id) >= 0 ? trs[0] : null; }, 8000);
                            if (!row) throw new Error('анкеты нет в PENDING FOR CHECKOUT');
                            const v = row.querySelector('[mattooltip="View"], [ng-reflect-message="View"]');
                            if (!v) throw new Error('нет кнопки просмотра');
                            v.click();
                            const dlg = await waitFor(() => { const d = document.querySelector('mat-dialog-container'); return d && d.innerText.indexOf(id) >= 0 && /Passport Number/i.test(d.innerText) ? d : null; }, 8000);
                            if (!dlg) throw new Error('не открылась анкета');
                            const lines = dlg.innerText.split('\n');
                            const get = re => { const l = lines.find(x => re.test(x)); if (!l) return ''; const v = l.indexOf('\t') >= 0 ? l.split('\t').slice(1).join(' ') : l.replace(re, '').replace(/^[\s:]+/, ''); const t = v.trim(); return t === '-' ? '' : t; };
                            const data = { id: id, name: get(/Name of foreign visitor/i), nationality: get(/^\s*ii\)\s*Nationality/i),
                                passport: get(/Passport Number/i), visa: get(/Visa Number/i), visa_type: get(/^\s*v\)\s*Type/i) };
                            const im = Array.from(dlg.querySelectorAll('img')).filter(i => /^data:image\//.test(i.src || '')).sort((p, q) => q.naturalWidth * q.naturalHeight - p.naturalWidth * p.naturalHeight)[0];
                            data.photo = im ? im.src : '';
                            const x = Array.from(dlg.querySelectorAll('button')).find(b => norm(b.textContent) === 'X' || norm(b.textContent) === 'CLOSE');
                            if (x) x.click();
                            await sleep(800);
                            if (!data.name) throw new Error('в анкете не нашёл имя');
                            src.postMessage({ srskFrro: 1, type: 'details', ok: true, form3_id: id, data: data }, SRSK);
                        } catch (err) {
                            src.postMessage({ srskFrro: 1, type: 'details', ok: false, form3_id: id, error: (err && err.message) || String(err) }, SRSK);
                        } finally { st.busy = false; }
                    }
                });
            }

            function showQueue(list, src, waiting, ask, dupes, notice) {
                if (st.busy) return;
                st.listed = true;
                // общее сообщение из ШРСК (сверка) — текст приходит оттуда, закладку перетаскивать не нужно
                const top = notice ? '<div style="margin-bottom:8px;padding:6px 8px;border:2px solid #dc2626;border-radius:6px;background:#fef2f2;color:#991b1b">' + esc(notice) + '</div>' : '';
                const fd = s => s ? s.split('-').reverse().join('.') : '—';
                const askHtml = ask.length ? '<div style="margin-top:10px;padding-top:8px;border-top:2px solid #8b5cf6"><b>Нашлись только по имени — это они?</b>' +
                    '<div style="font-size:12px;color:#555">Подтвердите — номер анкеты запишется в ШРСК, и человек встанет в список к выписке.</div>' +
                    ask.map((a, k) => '<div style="border-top:1px solid #ddd;padding:5px 0">ШРСК: <b>' + esc(a.srsk) + '</b>, заезд ' + esc(fd(a.srsk_in)) +
                        '<br>Портал: <b>' + esc(a.name) + '</b> ' + esc(a.nationality) + ', ' + esc(a.form3_id) + ', заезд ' + esc(fd(a.arrival)) +
                        '<div style="font-size:11px;color:#555">' + esc(a.why) + '</div>' +
                        '<button data-srsk-ask="' + k + '" style="' + btnStyle + ';margin-top:3px">Да, это он(а)</button></div>').join('') + '</div>' : '';
                const rest = waiting ? '<div style="margin-top:6px;color:#555">Ещё ' + waiting + ' чел. в очереди ШРСК без времени, «куда едет» или номера анкеты — их не трогаю. Допишите в ШРСК, нажмите там «Сохранить» — список здесь обновится сам.</div>' : '';
                const dupHtml = dupes.length ? '<div style="margin-top:10px;padding-top:8px;border-top:2px solid #8b5cf6"><b>Похоже, карточка в ШРСК уже есть — это тот же человек?</b>' +
                    dupes.map((d, k) => '<div style="border-top:1px solid #ddd;padding:5px 0">' + esc(d.who) + ' — на портале <b>' + esc(d.portal_name) + '</b> ' + esc(d.passport) +
                        d.candidates.map(c => '<br><button data-srsk-dupe="' + k + '" data-v="' + esc(c.id) + '" style="' + btnStyle + ';margin-top:3px">Да: ' + esc(c.name) + (c.civil && c.civil !== c.name ? ' (' + esc(c.civil) + ')' : '') + ' ' + esc(c.citizenship) + ' ' + esc(c.passport) + '</button>').join('') +
                        '<br><button data-srsk-dupe="' + k + '" data-v="" style="' + btnStyle + ';margin-top:3px;background:#fff">Нет, завести новую карточку</button></div>').join('') + '</div>' : '';
                const bindAsk = () => {
                    panel.querySelectorAll('[data-srsk-ask]').forEach(b => b.onclick = () => {
                        const a = ask[+b.dataset.srskAsk];
                        b.disabled = true; b.textContent = 'Связываю…';
                        src.postMessage({ srskFrro: 1, type: 'link', form3_id: a.form3_id, srsk: a.srsk }, SRSK);
                    });
                    panel.querySelectorAll('[data-srsk-dupe]').forEach(b => b.onclick = () => {
                        const d = dupes[+b.dataset.srskDupe];
                        b.disabled = true; b.textContent = 'Записываю…';
                        src.postMessage({ srskFrro: 1, type: 'dupe', form3_id: d.form3_id, existing: b.dataset.v || null }, SRSK);
                    });
                };
                if (!list.length) {
                    say(top + '<div>Выписывать пока некого: в ШРСК ни у кого не заполнено всё нужное.</div>' + rest + askHtml + dupHtml);
                    bindAsk();
                    return;
                }
                const today = new Date();
                const bad = list.filter(x => !x.form3_id || !x.time || !x.dest || new Date(x.date + 'T' + x.time) > today);
                say(top + '<div>К выписке из ШРСК (' + list.length + ' чел.) — выпишу только их:</div>' +
                    '<table style="width:100%;border-collapse:collapse;margin:6px 0">' + list.map(x =>
                        '<tr style="border-top:1px solid #ddd"><td style="padding:3px 4px">' + esc(x.who) + '<div style="font-size:11px;color:#555">' + esc(x.form3_id) + '</div></td>' +
                        '<td style="padding:3px 4px;white-space:nowrap">' + esc(x.date.split('-').reverse().join('.')) + ' ' + esc(x.time) + '</td>' +
                        '<td style="padding:3px 4px">' + esc(x.dest) + '</td></tr>').join('') + '</table>' +
                    (bad.length ? '<div style="color:#b91c1c">⚠ Есть строки без данных или с будущим временем — не выписываю.</div>'
                        : '<div style="margin:6px 0">Проверьте список. Submit необратим. Остановлюсь на первом расхождении.</div>' +
                          '<button id="srskCoGo" style="' + btnStyle + ';background:#8b5cf6;color:#fff">Выписать этих ' + list.length + ' чел.</button>') +
                    '<button id="srskCoNo" style="' + btnStyle + ';background:#fff">Отмена</button>' + rest + askHtml + dupHtml);
                bindAsk();
                panel.querySelector('#srskCoNo').onclick = () => panel.remove();
                const go = panel.querySelector('#srskCoGo');
                if (go) go.onclick = () => runQueue(list, src);
            }

            async function runQueue(list, src) {
                if (st.detailQ) await st.detailQ;   // сначала дочитать анкеты для карточек
                st.busy = true;
                const lines = [];
                const show = cur => say(lines.join('') + (cur ? '<div>… ' + esc(cur) + '</div>' : ''));
                let stop = null;
                for (const x of list) {
                    show(x.who);
                    try {
                        await markOne(x);
                        lines.push('<div>✓ ' + esc(x.who) + '</div>');
                        src.postMessage({ srskFrro: 1, type: 'result', ok: true, form3_id: x.form3_id, date: x.date, time: x.time, dest: x.dest }, SRSK);
                    } catch (err) {
                        stop = (err && err.message) || String(err);
                        lines.push('<div style="color:#b91c1c">✗ ' + esc(x.who) + ': ' + esc(stop) + '</div>');
                        src.postMessage({ srskFrro: 1, type: 'result', ok: false, form3_id: x.form3_id, error: stop }, SRSK);
                        break;
                    }
                }
                st.busy = false;
                say(lines.join('') + (stop
                    ? '<div style="margin-top:6px;color:#b91c1c"><b>Остановился.</b> Окно выписки оставлено как есть — проверьте и закройте (X), не Submit.</div>'
                    : '<div style="margin-top:6px"><b>Готово.</b> В ШРСК отмечено автоматически.</div>'));
            }

            try {
                say('Читаю список невыписанных на портале…');
                const p = await readPending();
                say('На портале невыписанных: ' + p.rows.length + (p.total != null ? ' из ' + p.total : '') + '. Отправляю в ШРСК…');
                const at = Date.now();
                for (let k = 0; k < 90 && !got; k++) {
                    if (w.closed) { say('Окно ШРСК закрыто — нажмите закладку ещё раз.'); return; }
                    w.postMessage({ srskFrro: 1, type: 'pending', rows: p.rows, total: p.total, at: at }, SRSK);
                    // окно ШРСК открыто на другой странице и молчит — переводим на «Выписку»
                    if (k === 4 && !fresh) try { w.location.href = SRSK + '/reception/form3.html#frro-checkout'; } catch (e) {}
                    await sleep(1000);
                }
                if (!got) say('ШРСК не ответил за 90 секунд. Войдите в ШРСК в открывшемся окне и нажмите закладку ещё раз.');
                else if (!st.listed) say('Список у ШРСК. Жду от ШРСК, кого выписывать…');
            } catch (err) {
                say('<div style="color:#b91c1c">✗ ' + esc((err && err.message) || err) + '</div>');
            }
        })();
    }

    // ==================== ВЫПИСКА ИЗ ОКНА СБОКУ (ВГ 10.12) ====================
    // Подали анкету — и тут же из того же маленького окна выписать уехавших, без второй закладки.
    // Код на портале ставит одна закладка «ШРСК ↔ FRRO»: она слушает «checkout-start» и запускает выписку.
    // sync — кнопка «Синхронизировать с порталом» (ВГ 15.12): вписали номер анкеты вручную → паспорт, виза и фото
    // подтягиваются с портала сразу. Это та же сверка; выписывает на портале только «Выписать этих N чел.»
    function startFromPortal(win, sync, noAsk) {
        if (!win || win.closed) {
            Layout.showNotification('Портал не на связи: откройте портал FRRO, войдите и нажмите закладку «ШРСК ↔ FRRO», затем — эту кнопку ещё раз', 'warning');
            return;
        }
        if (!noAsk && !confirm('Портал перейдёт на список невыписанных (Pending for checkout).\nАнкету, которую сейчас заполняете, сначала отправьте (Submit) или сохраните (Next).\n\nПродолжить?')) return;
        coAck = false;
        log = [{ ok: true, text: sync ? 'Синхронизация: портал читает список невыписанных, ШРСК дочитает паспорт, визу и фото по вписанным номерам…'
            : 'Запускаю выписку на портале: портал читает список невыписанных…' }];
        win.postMessage({ srskFrro: 1, type: 'checkout-start' }, PORTAL);
        showTab();
        render();
        setTimeout(() => {
            if (coAck) return;
            log = [{ ok: false, text: 'Портал не ответил: на портале старая закладка. Перетащите «ШРСК ↔ FRRO» с вкладки «Закладки» и нажмите её на портале (или старую «ШРСК → выписка»).' }];
            render();
        }, 6000);
    }

    // Одна закладка: на анкете/поиске — заполнить, после Submit — номер анкеты, по кнопке из окна ШРСК — выписка.
    // Собирается из трёх закладок как есть (bmFill, bmTakeId — form3.js; bmCheckout — здесь).
    function bmDispatch(SRSK, F, C, T) {
        const st = window.__srskAll || (window.__srskAll = {});
        st.C = C;
        if (!st.on) {
            st.on = true;
            window.addEventListener('message', ev => {
                if (ev.origin !== SRSK || !ev.data || !ev.data.srskFrro || ev.data.type !== 'checkout-start') return;
                try { ev.source.postMessage({ srskFrro: 1, type: 'checkout-ack' }, SRSK); } catch (e) { /* */ }
                try { if (window.__srskF3 && window.__srskF3.note) window.__srskF3.note.remove(); } catch (e) { /* */ }
                window.__srskAll.C(ev.source);
            });
        }
        const RE = /\b\d{6}(?=[A-Z0-9]{0,5}[A-Z])[A-Z0-9]{6}\b/;
        const onForm = !!document.querySelector('[formcontrolname="getPptnotosearch"], [formcontrolname="given_name"], [formcontrolname="passnum"], [formcontrolname="arrivedFromPlace"], #imageUpload');
        if (!onForm) {
            // после Submit: сообщение с номером анкеты или строка того, кого заполняли, в списке — берём номер
            const sw = Array.from(document.querySelectorAll('.swal2-popup')).find(x => x.offsetParent !== null);
            const swt = sw ? sw.innerText : '';
            let last = null, done = [];
            try { last = JSON.parse(localStorage.getItem('srsk_form3_last') || 'null'); done = JSON.parse(localStorage.getItem('srsk_form3_done') || '[]') || []; } catch (e) { /* */ }
            const fresh = last && last.vid && Date.now() - last.at < 6 * 3600 * 1000 && done.indexOf(last.vid) < 0;
            const inList = fresh && last.passport && Array.from(document.querySelectorAll('tr, mat-row, .mat-row, .mat-mdc-row'))
                .some(r => r.innerText.indexOf(last.passport) >= 0 && RE.test(r.innerText));
            if ((swt && RE.test(swt) && !/CHECKOUT/i.test(swt)) || inList) { T(); return; }
        }
        F();
    }

    function comboHref() {
        const src = fn => fn.toString().split('__SRSK_ORIGIN__').join(location.origin);
        const code = '(function(){var F=' + src(Form3.bmFill) + ';var C=' + src(bmCheckout) + ';var T=' + src(Form3.bmTakeId) +
            ';(' + bmDispatch.toString() + ')(' + JSON.stringify(location.origin) + ',F,C,T);})()';
        // без отступов и строк-комментариев: закладка вдвое короче (Zen/Firefox — длинные закладки)
        const slim = code.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('//')).join('\n');
        // Кодируем только то, что ломает адрес: % # и переводы строк (браузер их выкинул бы). Пробелы, скобки, кавычки —
        // как есть: так закладка короче лимита Firefox/Zen в 65 536 символов (ВГ 10.12: с encodeURIComponent не сохранялась)
        return 'javascript:' + slim.replace(/%/g, '%25').replace(/#/g, '%23').replace(/\t/g, '%09').replace(/\r?\n/g, '%0A');
    }

    function bookmarkHref() {
        return 'javascript:' + encodeURIComponent('(' + bmCheckout.toString().replace('__SRSK_ORIGIN__', location.origin) + ')()');
    }

    function renderBookmark() {
        const pane = document.getElementById('bookmarksPane');
        if (!pane || document.getElementById('f3CoBookmark')) return;
        const div = document.createElement('div');
        div.id = 'f3CoBookmark';
        div.className = 'bg-base-100 rounded-lg p-4 space-y-3 max-w-3xl mt-4';
        div.innerHTML = `
            <div class="font-semibold">Выписка (Mark Checkout)</div>
            <div><a class="btn btn-primary f3-bm" href="${bookmarkHref()}" title="Перетащите на панель закладок">ШРСК → выписка</a></div>
            <ol class="list-decimal ml-5 text-sm space-y-1">
                <li>На портале войдите (страница любая — закладка сама откроет Form III Details).</li>
                <li>Нажмите закладку <b>«ШРСК → выписка»</b>. Она откроет окно ШРСК и передаст туда список невыписанных с портала.</li>
                <li>ШРСК сам отметит тех, кто уже выписан на портале, и вернёт на портал список тех, у кого заполнены номер анкеты, время и «куда едет».</li>
                <li>Вернитесь на вкладку портала: справа сверху список «кто / дата / время / куда». Проверьте и нажмите <b>«Выписать этих N чел.»</b> — выпишутся только они, по очереди; на первом расхождении остановится. В ШРСК отметится само.</li>
            </ol>
            <div class="text-sm opacity-70">Выписать можно только после отъезда: портал не даёт поставить будущее время. Без времени отъезда и «куда едет» человек в очередь на портал не попадает.</div>
            <div class="alert text-sm">Закладку обновили 30.11 (ищет по имени и по одному слову, спрашивает «это он(а)?» на портале, по найденным по имени заводит или дополняет карточку). Старую удалите и перетащите эту заново — в закладке браузера хранится её старый текст.</div>`;
        pane.appendChild(div);
        // Главная — одна закладка на всё (ВГ 10.12); прежние ниже — запасные
        if (Form3.bmFill && !document.getElementById('f3AllBookmark')) {
            const top = document.createElement('div');
            top.id = 'f3AllBookmark';
            top.className = 'bg-base-100 rounded-lg p-4 space-y-3 max-w-3xl mb-4 border-2 border-primary';
            const href = comboHref();
            top.innerHTML = `
                <div class="font-semibold">Одна закладка на всё: подать, номер анкеты, выписка</div>
                <div><a class="btn btn-primary btn-lg f3-bm" href="${e(href)}" title="Перетащите на панель закладок">ШРСК ↔ FRRO</a>
                    <span class="text-xs opacity-60 ml-2">${Math.round(new URL(href).href.length / 1024)} КБ из 64</span></div>
                <ol class="list-decimal ml-5 text-sm space-y-1">
                    <li>Перетащите кнопку на панель закладок (один раз). Старые «ШРСК → Form III», «ШРСК ← номер анкеты», «ШРСК → выписка» можно убрать — или оставить про запас.</li>
                    <li>На портале нажмите закладку: сбоку откроется маленькое окно ШРСК (уже открыто — возьмёт его).</li>
                    <li><b>Подать:</b> в окне «Заполнить на портале» у человека. После Next — закладка ещё раз (следующий шаг, фото). После Submit — закладка ещё раз: возьмёт номер анкеты и отметит человека.</li>
                    <li><b>Выписать:</b> в том же окне кнопка «Выписка уехавших на портале» (или вкладка «Выписка» → «Сверить и выписать на портале»). Портал перейдёт на список невыписанных, справа появится «Выписать этих N чел.» — Submit необратим, проверьте список.</li>
                </ol>
                <div class="text-sm opacity-70">Закладка большая. Если браузер не сохранил её или по нажатию ничего не происходит — пользуйтесь запасными ниже и скажите Claude.</div>`;
            pane.prepend(top);
        }
    }

    // ==================== СОБЫТИЯ ====================
    function showTab() { document.querySelector('[data-tab="checkout"]')?.click(); }

    function bind() {
        document.addEventListener('click', ev => {
            const b = ev.target.closest('[data-co]');
            if (!b || b.disabled) return;
            const i = +b.dataset.i;
            switch (b.dataset.co) {
                case 'goto': showTab(); break;
                case 'bookmarks': document.querySelector('[data-tab="bookmarks"]')?.click(); break;
                case 'save': saveRow(i); break;
                case 'past': savePast(b.dataset.id); break;
                case 'out-checkout': case 'out-remind': case 'out-extend': case 'out-here': outsideAct(b.dataset.co, b.dataset.id); break;
                case 'portal-co': startFromPortal(Form3.portalWin()); break;
                case 'sync': startFromPortal(Form3.portalWin(), true); break;
                case 'open-portal': Form3.openPortal(); break;
                case 'manual':
                    if (confirm(`${nameOf(items[i].v)}: выезд уже отмечен на портале вручную? Человек уйдёт из очереди.\n\nПри следующей сверке ШРСК проверит: если на портале он всё ещё не выписан — отметка снимется и он вернётся в очередь.`))
                        markDone([items[i]], `Выписан на портале вручную — отмечено ${new Date().toLocaleString('ru-RU')}`);
                    break;
                case 'link': linkChosen(); break;
                case 'pick': pickLink(b.dataset.id, b); break;
                case 'yes': confirmLink(b.dataset.id); break;
                case 'no': {
                    const l = links.find(x => x.row.id === b.dataset.id);
                    if (l) { rejected.add(l.row.id + '|' + keyOf(l.it)); analyze(); render(); }
                    break;
                }
                case 'stale':
                    if (confirm(`Отметить выписанными ${stale.length} чел.? На портале их уже нет среди невыписанных.`))
                        markDone(stale, `На портале уже не в PENDING FOR CHECKOUT — выписан раньше (сверка ${new Date().toLocaleDateString('ru-RU')})`);
                    break;
                case 'notfound':
                    if (confirm(`Убрать из очереди ${notFound.length} чел.? Их нет среди невыписанных на портале.`))
                        markDone(notFound, `Нет среди невыписанных на портале (сверка ${new Date().toLocaleDateString('ru-RU')}) — убран из очереди`);
                    break;
                case 'send': log = []; sendQueue(); break;
                case 'dupe': { const d = dupes[+b.dataset.k]; if (d) resolveDupe(d, b.dataset.v || null); break; }
            }
        });
    }

    function init() {
        bind();
        renderBookmark();
        window.addEventListener('message', onMessage);
        document.getElementById('f3Search')?.addEventListener('input', Layout.debounce(ev => {
            query = ev.target.value.trim().toLowerCase();
            render();
        }, 200));
        const onHash = () => { if (location.hash === '#frro-checkout') { showTab(); render(); } };
        window.addEventListener('hashchange', onHash);
        onHash();
        loaded = load();
        setInterval(render, 5 * 60 * 1000); // сроки и «уже уехал» обновляются сами
    }

    return { init, reload: load, render, claim, readyCount: () => items.filter(ready).length + pastReady().length };
})();
