// «График смены белья» — группы с волнами (ВГ 30.12, мигр. 1015). Часть страницы «Уборка»: данные и помощники из cleaning.js.
// Группа — мероприятие или бронь от 3 наших номеров. Дни считает база (linen_due); здесь те же правила для показа до сохранения.

const ГРУППА_НОМЕРОВ = 3, ГРУППЫ_ВПЕРЁД = 90, МНОГО_ЗА_ДЕНЬ = 15;
let linenPlans = new Map();              // group_id → { every_days, waves } из базы
let drafts = new Map(), openGroup = null, actWave = 0, stayOpen = false;

const STAFF = ['team', 'volunteer', 'shrsk_volunteer'];
const isStaff = s => STAFF.includes(s.resident_categories?.slug);
const groupKey = s => s.retreat_id || s.booking_id;
const nights = n => Layout.pluralize(n, { ru: ['ночь', 'ночи', 'ночей'], en: ['night', 'nights'], hi: 'रातें' });
const daysWord = n => Layout.pluralize(n, { ru: ['день', 'дня', 'дней'], en: ['day', 'days'], hi: 'दिन' });
const afterNights = n => Layout.pluralize(n, { ru: ['ночи', 'ночей', 'ночей'], en: ['night', 'nights'], hi: 'रातों' });
// Шкала ВГ 30.12, та же в linen_step(): до 7 ночей не меняем, 8–10 — через 5, 11–12 — через 6, дольше — через 7
const offerStep = n => n <= 7 ? null : n <= 10 ? 5 : n <= 12 ? 6 : 7;
const mostly = list => [...list.reduce((m, x) => m.set(x, (m.get(x) || 0) + 1), new Map())].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
// Начало проживания: продлили в том же номере — считаем от первой части
function sinceOf(s) {
    const prev = s.continues_from && stays(s.room_id).find(x => x.id === s.continues_from && x.check_out === s.check_in);
    return prev ? sinceOf(prev) : s.check_in;
}

// Группы, которые живут сейчас или приедут за три месяца. scattered — заезжают в разные дни, общей смены нет
function linenGroups() {
    const map = new Map();
    rooms.forEach(r => stays(r.id).forEach(s => {
        const key = groupKey(s);
        if (!key || s.status === 'checked_out' || !s.check_out || s.check_out <= today) return;
        const g = map.get(key) || map.set(key, { key, people: [], name: (s.retreat_id && Layout.getName(s.retreats || {})) || s.bookings?.name || s.bookings?.contact_name || tf('cln_booking', 'Бронь') }).get(key);
        g.people.push({ room: r, i: sinceOf(s), from: s.check_in, o: s.check_out });
    }));
    return [...map.values()].map(g => {
        const list = [...new Set(g.people.map(p => p.room))].map(room => {
            const own = g.people.filter(p => p.room === room);
            return { room, own, i: own.map(p => p.i).sort()[0], o: own.map(p => p.o).sort().pop() };
        });
        const i = mostly(list.map(x => x.i)), o = mostly(list.map(x => x.o));
        return { ...g, rooms: list, i, o, n: diff(i, o), scattered: list.filter(x => Math.abs(diff(i, x.i)) <= 3).length * 2 < list.length };
    }).filter(g => g.rooms.length >= ГРУППА_НОМЕРОВ && g.o > today && diff(today, g.i) <= ГРУППЫ_ВПЕРЁД)
        .sort((a, b) => a.i.localeCompare(b.i) || a.name.localeCompare(b.name));
}
// Кому пора назначить: приедут в ближайшие две недели или уже живут
const groupsToPlan = () => linenGroups().filter(g => !g.scattered && !linenPlans.has(g.key) && offerStep(g.n) && diff(today, g.i) <= 14
    && diff(today, g.o) > 2);

function draftOf(g) {
    if (!drafts.has(g.key)) {
        const p = linenPlans.get(g.key), step = p ? p.every_days : offerStep(g.n);
        drafts.set(g.key, { step, waves: p?.waves?.length ? p.waves.map(w => ({ date: w.date, rooms: new Set(w.rooms) })) : [{ date: plus(g.i, step || 5), rooms: new Set() }] });
    }
    const d = drafts.get(g.key);
    // номер, которого нет ни в одной волне (добавили в группу позже), идёт с первой — как в базе
    g.rooms.forEach(x => { if (!d.waves.some(w => w.rooms.has(x.room.id))) d.waves[0].rooms.add(x.room.id); });
    return d;
}
const setStep = (g, d, step) => { d.step = step; d.saved = false; d.waves.forEach((w, k) => { w.date = plus(g.i, step + k); }); };

// Дни смены в номере группы — те же правила, что в linen_due()
function groupDays(x, d) {
    if (!d.step) return [];
    const first = d.waves.find(w => w.rooms.has(x.room.id)).date, days = [];
    if (diff(x.i, first) > 10) { const s = offerStep(diff(x.i, first)); for (let c = plus(x.i, s); c <= plus(first, -3); c = plus(c, s)) days.push(c); }
    for (let c = first; c < x.o; c = plus(c, d.step)) days.push(c);
    return days.filter(c => x.own.some(p => p.from <= c && diff(p.i, c) >= 3 && diff(c, p.o) > 2));
}

const planState = g => {
    const p = linenPlans.get(g.key);
    return p ? (p.every_days ? ['ok', tf('cln_g_set', 'Смена назначена')] : ['no', tf('cln_g_never', 'Не меняем')])
        : offerStep(g.n) ? ['wait', tf('cln_g_unset', 'Смена не назначена')] : ['no', tf('cln_g_noneed', 'Смена не нужна')];
};

function groupsHtml() {
    const all = linenGroups(), list = all.filter(g => !g.scattered), loose = all.filter(g => g.scattered);
    if (!list.some(g => g.key === openGroup)) openGroup = (list.find(g => planState(g)[0] === 'wait') || list[0])?.key || null;
    const g = list.find(x => x.key === openGroup);
    return `<h3 class="cln-h3">${e(tf('cln_g_title', 'Группы'))}</h3>
        ${list.length ? `<div class="cln-groups">${list.map(x => { const [c, text] = planState(x); return `<button class="cln-g ${x === g ? 'on' : ''}" data-lg="${x.key}" aria-pressed="${x === g}"><b>${e(x.name)}</b>
            <span>${e(hum(x.i))} — ${e(hum(x.o))}</span><span>${e(nights(x.n))}, ${e(roomsWord(x.rooms.length))}</span><em class="cln-g-${c}">${e(text)}</em></button>`; }).join('')}</div>`
            : `<p>${e(tf('cln_g_empty', 'В ближайшие три месяца групп от 3 номеров нет'))}</p>`}
        ${g ? groupHtml(g) : ''}
        ${loose.length ? `<p class="cln-hint">${e(fill(tf('cln_g_loose', 'Заезжают в разные дни: {n}. Общего дня нет, поэтому каждому номеру смена назначается от его заезда'), { n: loose.map(x => x.name).join(', ') }))}</p>` : ''}`;
}

function groupHtml(g) {
    const d = draftOf(g), offer = offerStep(g.n), manage = canManage();
    const save = d.saved ? `<b class="cln-g-ok">${e(tf('cln_g_saved', 'Сохранено, дела стоят в «Плане»'))}</b>` : '';
    const box = inner => `<div class="cln-box"><h3>${e(g.name)}: ${e(tf('cln_g_step', 'через сколько дней менять'))}</h3>${inner}</div>`;
    if (!d.step) return box(`<p>${e(fill(linenPlans.has(g.key) || offer ? tf('cln_g_off', 'Живут {n}. Этой группе бельё не меняем') : tf('cln_g_short', 'Живут {n}, смена не нужна'), { n: nights(g.n) }))}</p>
        <div class="cln-row"><button class="cln-btn" data-lg-on>${e(tf('cln_g_on', 'Всё же назначить'))}</button>${offer && !d.saved ? `<button class="cln-pri" data-lg-save>${e(tf('save', 'Сохранить'))}</button>` : ''}${save}</div>`);

    // полоска: ночи — смена — ночи
    let bar = '', at = g.i;
    const main = { i: g.i, o: g.o, room: g.rooms.find(x => d.waves[0].rooms.has(x.room.id))?.room || g.rooms[0].room, own: [{ i: g.i, from: g.i, o: g.o }] };
    const days = groupDays({ ...main }, d.waves.some(w => w.rooms.has(main.room.id)) ? d : { ...d, waves: [{ ...d.waves[0], rooms: new Set([main.room.id]) }] });
    days.forEach(c => { bar += `<i>${e(nights(diff(at, c)))}</i><u>${e(fill(tf('cln_g_change', 'смена {d}'), { d: hum(c) }))}</u>`; at = c; });
    bar += `<i>${e(nights(diff(at, g.o)))}</i>`;

    const byDay = new Map(), color = k => WAVE_COLORS[k % WAVE_COLORS.length];
    const first = new Map(g.rooms.map(x => { const c = groupDays(x, d); c.forEach(y => byDay.set(y, [...(byDay.get(y) || []), x.room])); return [x.room.id, c]; }));
    const early = g.rooms.filter(x => x.i < g.i), late = g.rooms.filter(x => x.o > g.o), info = new Map(g.rooms.map(x => [x.room.id, x]));
    const max = Math.max(0, ...[...byDay.values()].map(x => x.length));
    const floors = new Set(g.rooms.map(x => x.room.building_id + ':' + x.room.floor));
    const tile = r => {
        const k = d.waves.findIndex(w => w.rooms.has(r.id)), c = first.get(r.id), dt = c[0] && DateUtils.parseDate(c[0]);
        const text = dt ? `${dt.getDate()}.${String(dt.getMonth() + 1).padStart(2, '0')}${c.length > 1 ? ` +${c.length - 1}` : ''}` : tf('cln_g_tile_no', 'без смены');
        return `<button class="cln-tile ${info.get(r.id).i < g.i ? 'cln-early' : ''}" style="background:${color(k)}" data-lg-room="${r.id}" aria-label="${e(roomName(r))}, ${e(tf('cln_wave', 'Волна'))} ${k + 1}, ${e(text)}">${e(r.number)}<small>${e(text)}</small></button>`;
    };
    return box(`<p>${e(offer ? fill(tf('cln_g_advice', 'Живут {n}. Советуем менять через {k}'), { n: nights(g.n), k: daysWord(offer) }) : fill(tf('cln_g_short', 'Живут {n}, смена не нужна'), { n: nights(g.n) }))}</p>
        <div class="cln-row"><span class="cln-step"><button data-lg-step="-1" aria-label="${e(tf('cln_g_less', 'Меньше'))}" ${d.step <= 3 ? 'disabled' : ''}>−</button><b>${d.step}</b><button data-lg-step="1" aria-label="${e(tf('cln_g_more', 'Больше'))}" ${d.step >= 30 ? 'disabled' : ''}>+</button></span><span>${e(daysWord(d.step).replace(/^\d+\s*/, ''))}</span>
            ${offer && d.step !== offer ? `<button class="cln-link" data-lg-offer>${e(fill(tf('cln_g_back', 'Вернуть совет: {k}'), { k: offer }))}</button>` : ''}
            <button class="cln-link" data-lg-off>${e(tf('cln_g_dont', 'Не менять этой группе'))}</button></div>
        <div class="cln-strip">${bar}</div>`) + `
        <h3 class="cln-h3">${e(tf('cln_g_waves', 'Волны'))}</h3>
        <p>${e(tf('cln_g_waves_hint', 'В одной волне бельё меняют в один день. Чтобы перенести номер, выберите волну и нажмите на номер'))}</p>
        ${max > МНОГО_ЗА_ДЕНЬ && d.waves.length === 1 && floors.size > 1 ? `<div class="cln-warn" style="margin:0"><span>${e(fill(tf('cln_g_many', 'В один день: {n}. Можно разделить по дням'), { n: roomsWord(max) }))}</span><button class="cln-btn" data-lg-split>${e(tf('cln_g_split', 'Разделить по этажам'))}</button></div>` : ''}
        <div class="cln-waves">${d.waves.map((w, k) => `<div class="cln-wave ${k === actWave ? 'on' : ''}">
            <button class="cln-wave-pick" data-lg-wave="${k}" aria-pressed="${k === actWave}"><i style="background:${color(k)}">${k + 1}</i><span>${e(tf('cln_wave', 'Волна'))} ${k + 1}<small>${e(roomsWord([...w.rooms].filter(id => info.has(id)).length))}</small></span></button>
            <label>${e(tf('cln_g_first', 'первая смена'))} <input type="date" data-lg-date="${k}" value="${w.date}" min="${plus(g.i, 1)}" max="${plus(g.o, -1)}"></label>
            <span class="cln-hint" style="margin:0">${e(wd(w.date))}, ${e(fill(tf('cln_g_after', 'после {n}'), { n: afterNights(diff(g.i, w.date)) }))}</span>
            ${k ? `<button class="cln-link" data-lg-del="${k}">${e(tf('cln_wave_del', 'Удалить волну'))}</button>` : ''}</div>`).join('')}
            <button class="cln-btn" data-lg-add>${e(tf('cln_wave_add', 'Добавить волну'))}</button></div>
        ${byHouse(tile, false, g.rooms.map(x => x.room))}
        <p class="cln-hint">${e(tf('cln_g_tile_hint', 'На номере день первой смены. «+1» значит, что потом будет ещё одна'))}
            ${early.length ? `<br><b>${e(tf('cln_g_early', 'Пунктир: приехали раньше группы.'))}</b> ${e(tf('cln_g_early2', 'Меняем вместе со всеми'))}: ${e(early.map(x => `${x.room.number} (${hum(x.i)})`).join(', '))}` : ''}
            ${late.length ? `<br><b>${e(tf('cln_g_late', 'Уезжают позже группы'))}:</b> ${e(late.map(x => `${x.room.number} (${hum(x.o)})`).join(', '))}` : ''}</p>
        <h3 class="cln-h3">${e(tf('cln_g_bydays', 'Что получится по дням'))}</h3>
        <div class="cln-gdays">${[...byDay.keys()].sort().map(c => `<div><b>${e(hum(c))}, ${e(wd(c))}: ${e(roomsWord(byDay.get(c).length))}</b>${e(roomsByHouse(byDay.get(c)))}</div>`).join('') || `<p>${e(tf('cln_g_nobody', 'В эти дни менять некому: проверьте срок'))}</p>`}</div>
        ${manage ? `<div class="cln-row"><button class="cln-pri" data-lg-save ${d.saved ? 'disabled' : ''}>${e(linenPlans.has(g.key) ? tf('cln_g_save', 'Сохранить изменения') : tf('cln_g_go', 'Запустить график'))}</button>${save}</div>` : ''}`;
}

async function saveGroup() {
    const g = linenGroups().find(x => x.key === openGroup), d = draftOf(g);
    if (d.step && d.waves.some(w => w.rooms.size && (!w.date || w.date <= g.i || w.date >= g.o))) {
        alert(tf('cln_g_bad', 'Первая смена должна быть между заездом и выездом группы'));
        return;
    }
    const waves = d.step ? d.waves.filter((w, k) => !k || w.rooms.size).map(w => ({ date: w.date, rooms: [...w.rooms] })) : [];
    if (!await guard(Layout.db.rpc('set_linen_group', { p_group: g.key, p_every: d.step, p_waves: waves }), tf('cln_waves', 'График смены белья'))) return;
    drafts.delete(g.key);
    actWave = 0;
    await reload();
    draftOf(g).saved = true;
    renderWaves();
}

// Нажатия в окне групп. true — обработано
function linenClick(d) {
    if (!Object.keys(d).some(k => k === 'lg' || (k.startsWith('lg') && k !== 'lgSave'))) return false;
    if (d.lg) { openGroup = d.lg; actWave = 0; renderWaves(); return true; }
    const g = linenGroups().find(x => x.key === openGroup), p = draftOf(g);
    p.saved = false;
    if (d.lgStep) setStep(g, p, p.step + Number(d.lgStep));
    else if ('lgOffer' in d) setStep(g, p, offerStep(g.n));
    else if ('lgOff' in d) p.step = null;
    else if ('lgOn' in d) setStep(g, p, offerStep(g.n) || Math.max(3, Math.ceil(g.n / 2)));
    else if (d.lgWave) actWave = Number(d.lgWave);
    else if ('lgAdd' in d) { p.waves.push({ date: plus(p.waves[p.waves.length - 1].date, 1), rooms: new Set() }); actWave = p.waves.length - 1; }
    else if (d.lgDel) { p.waves[d.lgDel].rooms.forEach(id => p.waves[0].rooms.add(id)); p.waves.splice(Number(d.lgDel), 1); actWave = 0; }
    else if (d.lgRoom) { p.waves.forEach(w => w.rooms.delete(d.lgRoom)); p.waves[actWave].rooms.add(d.lgRoom); }
    else if ('lgSplit' in d) {
        // этажи по порядку домов: два дня, во второй — вторые этажи
        const date = p.waves[0].date, low = Math.min(...g.rooms.map(x => x.room.floor || 0)), top = g.rooms.filter(x => (x.room.floor || 0) > low);
        const half = top.length && top.length < g.rooms.length ? top : g.rooms.slice(Math.ceil(g.rooms.length / 2));
        p.waves = [{ date, rooms: new Set(g.rooms.filter(x => !half.includes(x)).map(x => x.room.id)) }, { date: plus(date, 1), rooms: new Set(half.map(x => x.room.id)) }];
        actWave = 0;
    }
    renderWaves();
    return true;
}

function linenChange(d, v) {
    if (!d.lgDate) return false;
    if (v) { const p = draftOf(linenGroups().find(x => x.key === openGroup)); p.waves[d.lgDate].date = v; p.saved = false; renderWaves(); }
    return true;
}
