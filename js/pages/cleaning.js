// Страница «Уборка» (ВГ 25.12): одни и те же дела в трёх вкладках —
// Номера (где, по домам), Дела (что сделать сейчас), План (две недели), и график смены белья.
// Дела не хранятся отдельно: уборка после выезда — это проживание с выездом и без отметки «убрано»,
// остальное — записи room_cleanings.

const e = str => Layout.escapeHtml(str ?? '');
const tf = (key, ru) => { const v = Layout.t(key); return v === key ? ru : v; };
const fill = (s, o) => s.replace(/\{(\w+)\}/g, (m, k) => o[k] ?? m);

const СТАРОЕ_ДНЕЙ = 7;      // выезд давнее — в свёрнутый список, если скоро никто не заедет
const ДНЕЙ_В_ПЛАНЕ = 14;
const ДНЕЙ_НАЗАД = 60;      // прошедшие дни грузим на столько, глубже — когда выберут месяц
const МЕСЯЦЕВ = 12;         // выбор месяца: год назад и год вперёд
// без голубого: голубой на странице — всегда «сменить бельё»
const WAVE_COLORS = ['#ddd6fe', '#fde68a', '#bbf7d0', '#fecdd3', '#fed7aa', '#99f6e4', '#d9f99d'];

let today = DateUtils.todayAshramISO();
let rooms = [], staysByRoom = new Map(), jobsByRoom = new Map(), doneByRoom = new Map(), schedule = new Map();
let tab = ['rooms', 'do', 'plan'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'rooms';
let month = null, loadedBack = ДНЕЙ_НАЗАД;   // month: 'ГГГГ-ММ' — показываем месяц целиком
let day = 'now', planFrom = 0, multi = null, multiDate = today;
let openRoomId = null, viewDay = null, form = null, waves = null, activeWave = 0;
let justDone = [];          // отмеченное сейчас — чтобы можно было отменить
let doneHistory = null, multiNotes = '';

const $id = id => document.getElementById(id);
const plus = (iso, n) => DateUtils.toISO(DateUtils.addDays(DateUtils.parseDate(iso), n));
const diff = (a, b) => Math.round((DateUtils.parseDate(b) - DateUtils.parseDate(a)) / 86400000);
const hum = iso => {
    const d = DateUtils.parseDate(iso);
    return `${d.getDate()} ${(DateUtils.monthNames[DateUtils.getLang()] || DateUtils.monthNames.ru)[d.getMonth()]}`;
};
const wd = iso => (DateUtils.dayNamesShort[DateUtils.getLang()] || DateUtils.dayNamesShort.ru)[DateUtils.parseDate(iso).getDay()];
const roomsWord = n => Layout.pluralize(n, { ru: ['номер', 'номера', 'номеров'], en: ['room', 'rooms'], hi: 'कमरे' });
const canManage = () => window.hasPermission?.('manage_cleaning') ?? false;
const canStatus = () => window.hasPermission?.('edit_timeline') ?? false;
const roomById = id => rooms.find(r => r.id === id);
const roomName = r => `${Layout.getName(r.building)}, № ${r.number}`;
// «Гостевой дом: 21, 22; Вайрагья-ашрам: 14»
const roomsByHouse = list => {
    const houses = new Map();
    list.forEach(r => { const h = Layout.getName(r.building); houses.set(h, [...(houses.get(h) || []), r.number]); });
    return [...houses].map(([h, n]) => `${h}: ${n.join(', ')}`).join('; ');
};

// ==================== ДАННЫЕ ====================
async function load() {
    today = DateUtils.todayAshramISO();
    const [b, r, s, c, g, f, lg] = await Promise.all([
        Layout.db.from('buildings').select('id, name_ru, name_en, name_hi, sort_order, is_temporary').eq('is_active', true),
        Layout.db.from('rooms').select('id, number, floor, building_id, status, repair_until').eq('is_active', true),
        Utils.fetchAll((from, to) => Layout.db.from('residents')
            .select(`id, room_id, status, check_in, check_out, arrived_at, continues_from, cleaning_done, cleaning_skipped, needs_cleaning,
                guest_name, retreat_id, booking_id, resident_categories(slug), retreats(name_ru, name_en, name_hi),
                vaishnavas(first_name, last_name, spiritual_name), bookings(name, contact_name)`)
            .in('status', ['booked', 'confirmed', 'checked_out'])
            .not('room_id', 'is', null)
            .or(`check_out.is.null,check_out.gte.${plus(today, -loadedBack)},and(cleaning_done.not.is.true,cleaning_skipped.not.is.true)`)
            .order('check_in').order('id').range(from, to)),
        Utils.fetchAll((from, to) => Layout.db.from('room_cleanings')
            .select('id, room_id, start_date, end_date, type, notes, auto_date')
            .eq('completed', false)
            .order('start_date').order('id').range(from, to)),
        Layout.db.from('room_linen_schedule').select('room_id, start_date, every_days'),
        Utils.fetchAll((from, to) => Layout.db.from('room_cleanings')
            .select('id, room_id, start_date, type, notes, completed_at')
            .eq('completed', true).eq('skipped', false).gte('start_date', plus(today, -loadedBack))
            .order('start_date').order('id').range(from, to)),
        Layout.db.from('linen_groups').select('group_id, every_days, waves')
    ]);
    const error = b.error || r.error || s.error || c.error || g.error || f.error || lg.error;
    if (error) { Layout.handleError(error, tf('cleaning_title', 'Уборка')); return false; }

    // Внешние гостиницы убирают сами (ВГ 24.12)
    const houses = new Map(b.data.filter(x => !x.is_temporary).map(x => [x.id, x]));
    rooms = r.data.filter(x => houses.has(x.building_id)).map(x => ({ ...x, building: houses.get(x.building_id) }))
        .sort((x, y) => (x.building.sort_order || 0) - (y.building.sort_order || 0)
            || (x.floor || 0) - (y.floor || 0) || (parseInt(x.number) || 0) - (parseInt(y.number) || 0));
    const group = list => list.reduce((m, x) => { (m.get(x.room_id) || m.set(x.room_id, []).get(x.room_id)).push(x); return m; }, new Map());
    staysByRoom = group(s.data);
    jobsByRoom = group(c.data);
    doneByRoom = group(f.data);
    schedule = new Map(g.data.map(x => [x.room_id, x]));
    linenPlans = new Map(lg.data.map(x => [x.group_id, x]));
    return true;
}

const stays = roomId => staysByRoom.get(roomId) || [];
const personOf = s => s.vaishnavas ? Layout.getPersonName(s.vaishnavas)
    : s.guest_name || (s.bookings?.name || s.bookings?.contact_name ? `${tf('cln_booking', 'Бронь')}: ${s.bookings.name || s.bookings.contact_name}` : tf('cln_guest', 'Гость'));
const names = list => {
    const all = [...new Set(list.map(personOf))];
    return all.slice(0, 4).join(', ') + (all.length > 4 ? ` +${all.length - 4}` : '');
};
// Продолжение того же проживания в том же номере — не выезд и не новый заезд
const continuedHere = (roomId, s) => stays(roomId).some(x => x.continues_from === s.id);
const isContinuation = (roomId, s) => !!s.continues_from && stays(roomId).some(x => x.id === s.continues_from);
// Заехал новый человек — номер уже убран (мигр. 981)
const arrivedSince = (roomId, date, exceptId) => stays(roomId).some(x => x.id !== exceptId && x.arrived_at
    && x.check_in >= date && x.check_in <= today && !isContinuation(roomId, x));
const livingOn = (roomId, date) => stays(roomId).filter(x => (x.status === 'confirmed' || (x.status === 'booked' && date > today) || (x.status === 'checked_out' && date < today))
    && x.check_in <= date && (!x.check_out || x.check_out > date));
const nextArrival = roomId => stays(roomId).filter(x => x.status !== 'checked_out' && !x.arrived_at
    && x.check_in >= today && !isContinuation(roomId, x)).map(x => x.check_in).sort()[0] || null;

// Уборка номера: date = 'now' — всё, что ждёт к сегодняшнему дню, иначе — дела именно этого дня
function cleanJob(roomId, date) {
    const now = date === 'now';
    const people = stays(roomId).filter(s => s.check_out && !s.cleaning_done && !s.cleaning_skipped
        && (now ? s.check_out <= today && s.status !== 'booked' : s.check_out === date && (date > today || s.status !== 'booked'))
        && !continuedHere(roomId, s) && !(now && arrivedSince(roomId, s.check_out, s.id)));
    const tasks = (jobsByRoom.get(roomId) || []).filter(c => c.type !== 'linen'
        && (now ? c.start_date <= today && !arrivedSince(roomId, c.start_date) : c.start_date === date));
    if (!people.length && !tasks.length) return null;
    return { kind: 'c', roomId, people, tasks, date: [...people.map(p => p.check_out), ...tasks.map(c => c.start_date)].sort().pop() };
}

function linenJob(roomId, date) {
    const now = date === 'now';
    const living = livingOn(roomId, now ? today : date);
    const tasks = (jobsByRoom.get(roomId) || []).filter(c => c.type === 'linen' && (now
        // бельё, назначенное до заезда нынешних жильцов, уже ни к чему
        ? c.start_date <= today && ((c.start_date === today && !c.auto_date) || living.some(x => x.check_in < c.start_date))
        : c.start_date === date && (living.length || !c.auto_date)));
    if (!tasks.length) return null;
    return { kind: 'l', roomId, people: [], tasks, date: tasks[tasks.length - 1].start_date };
}

const jobsOf = (roomId, date) => [cleanJob(roomId, date), linenJob(roomId, date)].filter(Boolean);
// Что отмечено сделанным на этот день. День — когда дело было назначено или гость выехал
function doneOf(roomId, date) {
    const people = stays(roomId).filter(s => s.check_out === date && s.status === 'checked_out' && s.cleaning_done && !continuedHere(roomId, s));
    const tasks = (doneByRoom.get(roomId) || []).filter(c => c.start_date === date);
    const clean = tasks.filter(c => c.type !== 'linen'), linen = tasks.filter(c => c.type === 'linen');
    return [(people.length || clean.length) && { kind: 'c', done: true, roomId, people, tasks: clean, date },
        linen.length && { kind: 'l', done: true, roomId, people: [], tasks: linen, date }].filter(Boolean);
}
// Прошедший день: сначала то, что осталось без отметки, потом сделанное
const pastOf = (roomId, date) => { const open = jobsOf(roomId, date); return [...open, ...doneOf(roomId, date).filter(d => !open.some(j => j.kind === d.kind))]; };
const cellClass = j => j.done ? 'cln-done' : 'cln-' + j.kind;
const cellText = j => j.done ? (j.kind === 'c' ? tf('cln_t_done_c', 'убрано') : tf('cln_t_done_l', 'сменили'))
    : j.kind === 'c' ? tf('cln_t_clean', 'убрать') : tf('cln_t_linen', 'бельё');
function isOld(job) {
    if (job.kind !== 'c' || diff(job.date, today) <= СТАРОЕ_ДНЕЙ || roomById(job.roomId).status === 'dirty') return false;
    const next = nextArrival(job.roomId);
    return !next || diff(today, next) > СТАРОЕ_ДНЕЙ;
}
const jobKey = j => j.kind + ':' + j.roomId;
const jobRef = j => jobKey(j) + ':' + (j.date <= today ? 'now' : j.date);
const jobOf = ref => { const [kind, roomId, d] = ref.split(':'); return kind === 'c' ? cleanJob(roomId, d) : linenJob(roomId, d); };

function collect() {
    const all = rooms.flatMap(r => jobsOf(r.id, 'now'));
    return { now: all.filter(j => !isOld(j)), old: all.filter(isOld) };
}

// Команда и волонтёры живут ещё больше недели, а смены белья впереди нет (гостям она назначается сама, мигр. 1015)
function withoutLinen() {
    return rooms.filter(r => {
        if (schedule.has(r.id)) return false;
        const left = livingOn(r.id, today).filter(s => isStaff(s) && (!s.check_out || diff(today, s.check_out) > 7));
        return left.length && !(jobsByRoom.get(r.id) || []).some(c => c.type === 'linen' && c.start_date > today);
    });
}

// Ближайшая смена по графику (сегодня или позже)
function nextLinen(s) {
    if (s.start_date >= today) return s.start_date;
    return plus(s.start_date, Math.ceil(diff(s.start_date, today) / s.every_days) * s.every_days);
}

// ==================== ПОКАЗ ====================
const jobText = j => {
    const parts = [];
    const out = j.people.filter(p => p.status === 'checked_out'), still = j.people.filter(p => p.status !== 'checked_out');
    if (j.kind === 'l') return j.date < today ? fill(tf('cln_linen_was', 'Нужно было сменить {d}'), { d: hum(j.date) })
        : j.date === today ? tf('cln_linen_today', 'Назначено на сегодня') : fill(tf('cln_linen_on', 'Назначено на {d}'), { d: hum(j.date) });
    if (out.length) parts.push(fill(tf('cln_left', 'Выехали {d}: {n}'), { d: hum(out.map(p => p.check_out).sort().pop()), n: names(out) }));
    if (still.length) parts.push(fill(still[0].check_out > today || still[0].check_out === today
        ? tf('cln_leaving', 'Выезжают {d}: {n}') : tf('cln_not_marked_out', 'Должны были выехать {d}, но выезд в шахматке не отмечен: {n}'),
        { d: hum(still[0].check_out), n: names(still) }));
    if (!j.people.length) parts.push(fill(tf('cln_set_on', 'Уборка назначена на {d}'), { d: hum(j.date) }));
    j.tasks.forEach(c => { if (c.notes) parts.push(c.notes); });
    return parts.join('. ');
};
const okLabel = j => j.kind === 'c' ? tf('cln_done_c', 'Убрано') : tf('cln_done_l', 'Бельё сменили');

// Выехала только часть людей: остальные живут, убирать нужно место, а не весь номер
const stillLiving = j => j.kind === 'c' && j.people.length ? livingOn(j.roomId, today).filter(s => !j.people.includes(s)) : [];
const stillLive = list => `<p>${e(fill(tf('cln_still_live', 'В номере ещё живут: {n}'), { n: names(list) }))}. <b>${e(tf('cln_only_place', 'Уберите только место выехавшего'))}</b></p>`;

function jobCard(j) {
    const r = roomById(j.roomId), next = j.kind === 'c' && nextArrival(j.roomId);
    const living = stillLiving(j);
    return `<div class="cln-card">
        <button class="cln-num" data-room="${r.id}">${e(roomName(r))}</button>
        <p>${e(tf('cln_floor', 'Этаж'))} ${r.floor ?? '—'}. ${e(jobText(j))}</p>
        ${living.length ? stillLive(living) : ''}
        ${next ? `<p class="cln-next">${e(fill(tf('cln_next', 'Следующий заезд {d}'), { d: next === today ? tf('cln_today', 'сегодня') : hum(next) }))}</p>` : ''}
        ${canManage() ? `<button class="cln-ok" data-done="${jobRef(j)}">${e(okLabel(j))}</button>
            <div class="cln-row"><button class="cln-link" data-room="${r.id}">${e(tf('cln_move', 'Перенести'))}</button><button class="cln-link" data-skip="${jobRef(j)}">${e(tf('cln_skip', 'Не нужно'))}</button></div>` : ''}
    </div>`;
}

function viewDo() {
    const { now, old } = collect();
    const clean = now.filter(j => j.kind === 'c').sort((a, b) =>
        (nextArrival(a.roomId) || '9').localeCompare(nextArrival(b.roomId) || '9') || a.date.localeCompare(b.date));
    const linen = now.filter(j => j.kind === 'l').sort((a, b) => a.date.localeCompare(b.date));
    const block = (id, title, hint, list) => list.length ? `<h2 id="${id}">${e(title)}</h2><p class="cln-hint">${e(hint)}</p><div class="cln-grid">${list.map(jobCard).join('')}</div>` : '';
    return `${!now.length ? `<div class="cln-empty">${e(tf('cln_all_done', 'Всё сделано, ни один номер не ждёт'))}</div>` : ''}
        ${block('clnClean', tf('cln_after_leave', 'Убрать номер'), tf('cln_after_leave_hint', 'Сверху номера, куда гости заедут раньше всего. Нажмите на номер, чтобы открыть его карточку'), clean)}
        ${block('clnLinen', tf('cln_linen', 'Сменить бельё'), tf('cln_linen_hint', 'В этих номерах живут'), linen)}
        ${justDone.length ? `<h2>${e(tf('cln_just_done', 'Отмечено сейчас'))}</h2><div class="cln-grid">${justDone.map((d, i) => `<div class="cln-card cln-card-done">
            <b>${e(roomName(roomById(d.roomId)))}</b><p>${e(d.kind === 'c' ? tf('cln_done_c', 'Убрано') : tf('cln_done_l', 'Бельё сменили'))}</p>
            <button class="cln-link" data-undo="${i}">${e(tf('cln_undo', 'Отменить'))}</button></div>`).join('')}</div>` : ''}
        ${old.length ? `<details class="cln-more"><summary>${e(fill(tf('cln_old', 'Выехали давно, а уборка не отмечена: {n}'), { n: roomsWord(old.length) }))}</summary>
            <p class="cln-hint">${e(tf('cln_old_hint', 'Выезд был больше недели назад, и с тех пор никто не заезжал. Если заезд будет в ближайшие 7 дней, номер сам поднимется наверх'))}</p>
            ${canManage() ? `<button class="cln-btn" data-old-all>${e(tf('cln_old_all', 'Отметить все убранными'))}</button>` : ''}
            <div class="cln-grid" style="margin-top:12px">${old.sort((a, b) => b.date.localeCompare(a.date)).map(jobCard).join('')}</div></details>` : ''}
        <details class="cln-more" id="clnHistory" ${doneHistory ? 'open' : ''}><summary>${e(tf('cln_history', 'Сделано за месяц'))}</summary><div id="clnHistoryBody">${doneHistory || ''}</div></details>`;
}

const STATUS_CLASS = { maintenance: 'cln-ma', mothballed: 'cln-mo' };
const statusName = s => tf('room_status_' + s, { active: 'Готов', dirty: 'Не убран', maintenance: 'Ремонт', mothballed: 'Консервация' }[s]);

// Дома → этажи → номера
function byHouse(tile, pickAll, list = rooms) {
    const houses = [];
    list.forEach(r => {
        let h = houses[houses.length - 1];
        if (!h || h.b.id !== r.building_id) houses.push(h = { b: r.building, floors: [] });
        let f = h.floors[h.floors.length - 1];
        if (!f || f.n !== r.floor) h.floors.push(f = { n: r.floor, rooms: [] });
        f.rooms.push(r);
    });
    return houses.map(h => `<div class="cln-house"><h3>${e(Layout.getName(h.b))}${pickAll ? ` <button class="cln-link" data-house="${h.b.id}">${e(rooms.every(r => r.building_id !== h.b.id || multi.has(r.id)) ? tf('cln_pick_none', 'Снять все') : tf('cln_pick_all', 'Выбрать все'))}</button>` : ''}</h3>${h.floors.map(f =>
        `<div class="cln-floor"><span>${e(tf('cln_floor', 'Этаж'))} ${f.n ?? '—'}</span><div class="cln-tiles">${f.rooms.map(tile).join('')}</div></div>`).join('')}</div>`).join('');
}

// Дни в «Номерах» листаются неделями, как в шахматке: первая неделя всегда начинается с «Сейчас»
const weekStart = () => day === 'now' ? 0 : Math.floor(diff(today, day) / 7) * 7;
const monthOf = n => { const t = DateUtils.parseDate(today); return DateUtils.toISO(new Date(t.getFullYear(), t.getMonth() + n, 1)).slice(0, 7); };
const monthDays = m => { const [y, k] = m.split('-').map(Number); return Array.from({ length: new Date(y, k, 0).getDate() }, (_, i) => `${m}-${String(i + 1).padStart(2, '0')}`); };
const monthName = m => {
    const name = DateUtils.parseDate(m + '-01').toLocaleDateString({ hi: 'hi-IN', en: 'en-US' }[Layout.currentLang] || 'ru-RU', { month: 'long' });
    return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${m.slice(0, 4)}`;
};
// Заголовок и листание: по неделе (в «Плане» по две) или по месяцу, если месяц выбран
function pager(from, len, away) {
    const list = Array.from({ length: МЕСЯЦЕВ * 2 + 1 }, (_, i) => monthOf(i - МЕСЯЦЕВ)), at = list.indexOf(month);
    const back = month ? at > 0 : from > -56, on = month ? at < list.length - 1 : from + len < 56;
    return `<div class="cln-plan-nav"><h2>${e(month ? monthName(month) : `${hum(plus(today, from))} – ${hum(plus(today, from + len - 1))}`)}</h2><div class="cln-row">
        <button class="cln-btn" data-page="-1" ${back ? '' : 'disabled'}>${e(tf('cln_earlier', 'Раньше'))}</button>
        <button class="cln-btn" data-page="0" ${month || away ? '' : 'disabled'}>${e(tf('cln_today_w', 'Сегодня'))}</button>
        <button class="cln-btn" data-page="1" ${on ? '' : 'disabled'}>${e(tf('cln_later', 'Дальше'))}</button>
        <select data-month aria-label="${e(tf('cln_month', 'Выбрать месяц'))}"><option value="" selected disabled hidden>${e(tf('cln_month', 'Выбрать месяц'))}</option>${list.map(m =>
            `<option value="${m}">${e(monthName(m))}</option>`).join('')}</select></div></div>`;
}

// График белья рассчитан на четыре месяца: дальше пусто не потому, что дел нет
const farNote = d => d !== 'now' && diff(today, d) > 120 ? ' ' + e(tf('cln_far', 'Смена белья по графику рассчитана на четыре месяца вперёд, дальше её ещё не видно.')) : '';

// Месяц целиком; для давнего сначала догружаем прошлое
async function openMonth(m) {
    const need = diff(m + '-01', today) + 1;
    if (need > loadedBack) {
        const was = loadedBack;
        loadedBack = need;
        Layout.showLoader();
        const ok = await load();
        Layout.hideLoader();
        if (!ok) { loadedBack = was; return render(); }
    }
    month = m;
    day = m === today.slice(0, 7) ? 'now' : m + '-01';
    render();
}

// Шапка календаря: дни недели с понедельника и пустое место до первого числа
function weekHead(m) {
    const monday = plus(m + '-01', -((DateUtils.parseDate(m + '-01').getDay() + 6) % 7));
    return Array.from({ length: 7 }, (_, i) => `<span class="cln-wd">${e(wd(plus(monday, i)))}</span>`).join('')
        + '<span></span>'.repeat(diff(monday, m + '-01'));
}

function viewRooms() {
    if (month && (day === 'now' ? today : day).slice(0, 7) !== month) day = month === today.slice(0, 7) ? 'now' : month + '-01';
    const from = weekStart(), days = month ? monthDays(month).map(d => d === today ? 'now' : d)
        : Array.from({ length: 7 }, (_, i) => from + i ? plus(today, from + i) : 'now');
    const past = day !== 'now' && day < today;
    const oldKeys = new Set(collect().old.map(jobKey));
    const shown = (id, d) => d !== 'now' && d < today ? pastOf(id, d) : jobsOf(id, d).filter(j => d !== 'now' || !oldKeys.has(jobKey(j)));
    const tile = r => {
        const [j, j2] = shown(r.id, day), sel = multi?.has(r.id);
        // ремонт и консервация известны только на сейчас
        const st = past ? '' : STATUS_CLASS[r.status];
        const text = sel ? tf('cln_picked', 'выбран') : j ? cellText(j) + (j2 ? ' + ' + cellText(j2) : '') : past ? ''
            : r.status === 'maintenance' ? tf('cln_t_repair', 'ремонт') : r.status === 'mothballed' ? tf('cln_t_closed', 'консерв.') : '';
        return `<button class="cln-tile ${j ? cellClass(j) : st || ''} ${j2 && !j2.done ? 'cln-both' : ''} ${sel ? 'cln-sel' : ''}" data-room="${r.id}" ${multi ? `aria-pressed="${!!sel}"` : ''} aria-label="${e(roomName(r))}${text ? ', ' + e(text) : ''}">${e(r.number)}<small>${e(text)}</small></button>`;
    };
    return `${multi ? `<div class="cln-bar"><b>${e(fill(tf('cln_pick_rooms', 'Нажмите на номера. Выбрано: {n}'), { n: multi.size }))}</b>
            <label>${e(tf('cln_when', 'Когда'))} <input type="date" data-multi-date value="${multiDate}" min="${today}"></label>
            <label>${e(tf('notes', 'Примечание'))} <input type="text" data-multi-notes value="${e(multiNotes)}"></label>
            <button class="cln-btn" data-multi="cleaning" ${multi.size ? '' : 'disabled'}>${e(tf('cln_add_clean', 'Добавить уборку'))}</button>
            <button class="cln-btn" data-multi="linen" ${multi.size ? '' : 'disabled'}>${e(tf('cln_add_linen', 'Добавить смену белья'))}</button>
            <button class="cln-link" data-multi-off>${e(tf('cancel', 'Отмена'))}</button></div>`
        : `${pager(from, 7, day !== 'now')}<div class="cln-days ${month ? 'cln-month' : ''}">${month ? weekHead(month) : ''}${days.map(d => { const n = rooms.filter(r => shown(r.id, d).length).length;
            const date = d === 'now' ? today : d, tail = d === 'now' ? tf('cln_today', 'сегодня') : month ? '' : wd(d);
            return `<button class="${d === day ? 'on' : ''}" data-day="${d}" aria-label="${e(d === 'now' ? tf('cln_today_w', 'Сегодня') : hum(d))}, ${e(n ? roomsWord(n) : tf('cln_no_jobs', 'нет дел'))}">${DateUtils.parseDate(date).getDate()}${tail ? ` <span>${e(tail)}</span>` : ''}<small>${n ? (month ? `<b>${n}</b>${d === 'now' ? '' : ` <span>${e(roomsWord(n).replace(/^\d+\s*/, ''))}</span>`}` : e(roomsWord(n))) : month ? '' : e(tf('cln_no_jobs', 'нет дел'))}</small></button>`; }).join('')}</div>`}
        ${multi ? '' : `<h2 id="clnDay">${e(day === 'now' ? `${hum(today)}, ${tf('cln_today', 'сегодня')}` : `${hum(day)}, ${wd(day)}`)}</h2>
        <p class="cln-hint">${e(past ? tf('cln_past_hint', 'Зелёный: сделано. Красный и голубой: не отметили')
            : day === 'now' ? tf('cln_now_hint', 'Здесь дела на сегодня и незаконченные дела за прошлые дни. Нажмите на номер, чтобы открыть его карточку')
            : tf('cln_day_hint', 'Что нужно сделать в этот день. Нажмите на номер, чтобы открыть его карточку'))}${farNote(day)}</p>`}
        <div class="cln-legend"><span><i class="cln-c"></i>${e(tf('cln_after_leave', 'Убрать номер'))}</span><span><i class="cln-l"></i>${e(tf('cln_linen', 'Сменить бельё'))}</span>
            ${past ? `<span><i class="cln-done"></i>${e(tf('cln_done', 'Сделано'))}</span><span><i></i>${e(tf('cln_no_jobs_l', 'Дел нет'))}</span></div>` : `<span><i></i>${e(tf('cln_no_jobs_l', 'Дел нет'))}</span><span><i class="cln-ma"></i>${e(statusName('maintenance'))}</span><span><i class="cln-mo"></i>${e(statusName('mothballed'))}</span></div>`}
        ${!multi && !past && canManage() ? `<button class="cln-link" data-multi-on>${e(tf('cln_pick_many', 'Выбрать несколько номеров'))}</button>` : ''}
        ${byHouse(tile, !!multi)}`;
}

const svg = path => `<svg width="17" height="17" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
const ICONS = {
    c: svg('M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.3 6.9L21 12l-5.7 2.1L13 21l-2.3-6.9L5 12l5.7-2.1L13 3z'),
    l: svg('M3 18v-6a2 2 0 012-2h14a2 2 0 012 2v6M3 15h18M6 10V7a2 2 0 012-2h8a2 2 0 012 2v3'),
    in: svg('M11 16l4-4m0 0l-4-4m4 4H3m9-8h6a2 2 0 012 2v12a2 2 0 01-2 2h-6')
};
// Кто заезжает в номер в этот день (или уже заехал, если день прошёл)
const arrivalsOn = (roomId, d) => stays(roomId).filter(x => x.check_in === d && !isContinuation(roomId, x)
    && (x.status === 'booked' ? d >= today : x.status === 'confirmed' || d <= today));
const СРОЧНО_ДНЕЙ = 2;
const arrivalSoon = (roomId, d) => stays(roomId).some(x => x.status !== 'checked_out' && !x.arrived_at && !isContinuation(roomId, x)
    && x.check_in >= d && diff(d, x.check_in) <= СРОЧНО_ДНЕЙ);

// План: карточка на каждый день — что убрать, где сменить бельё, куда заедут (ВГ 25.12: шахматку не повторяем)
function viewPlan() {
    const days = month ? monthDays(month) : Array.from({ length: ДНЕЙ_В_ПЛАНЕ }, (_, i) => plus(today, planFrom + i));
    const oldKeys = new Set(collect().old.map(jobKey));
    const jobsAt = (id, d) => d < today ? pastOf(id, d) : d > today ? jobsOf(id, d)
        : [...jobsOf(id, 'now').filter(j => !oldKeys.has(jobKey(j))), ...doneOf(id, d)];
    const group = (d, kind, title, items) => {
        if (!items.length) return '';
        const houses = [];
        items.forEach(x => { const h = houses[houses.length - 1]; h && h.id === x.r.building_id ? h.items.push(x) : houses.push({ id: x.r.building_id, name: Layout.getName(x.r.building), items: [x] }); });
        const left = new Set(items.filter(x => !x.done).map(x => x.r.id)).size;
        return `<div class="cln-pg cln-pg-${kind}"><h4>${ICONS[kind]} <span>${e(title)}</span> <b>${kind === 'in' ? items.length : left || ''}</b></h4>${houses.map(h => `<small>${e(h.name)}</small><div>${h.items.map(x => {
            const who = names(x.people.length ? x.people : livingOn(x.r.id, d));
            return `<button class="${x.done ? 'cln-done' : x.hot ? 'cln-c' : ''}" data-room="${x.r.id}" data-on="${d}" title="${e(who)}" aria-label="${e(roomName(x.r))}, ${e(x.done ? tf('cln_done', 'Сделано') : title)}${who ? ', ' + e(who) : ''}">${e(x.r.number)}</button>`;
        }).join('')}</div>`).join('')}</div>`;
    };
    const card = d => {
        const jobs = rooms.flatMap(r => jobsAt(r.id, d).map(j => ({ r, done: j.done, kind: j.kind, people: j.people, hot: j.kind === 'c' && !j.done && d >= today && arrivalSoon(r.id, d) })));
        const arr = rooms.map(r => ({ r, people: arrivalsOn(r.id, d) })).filter(x => x.people.length);
        const body = group(d, 'c', tf('cln_t_clean', 'убрать'), jobs.filter(x => x.kind === 'c')) + group(d, 'l', tf('cln_t_linen', 'бельё'), jobs.filter(x => x.kind === 'l'));
        return `<section class="cln-pd ${d === today ? 'on' : ''} ${body || arr.length ? '' : 'cln-pd-empty'}">
            <h3><b>${DateUtils.parseDate(d).getDate()}</b> ${e(d === today ? tf('cln_today', 'сегодня') : wd(d))}</h3>
            ${body || arr.length ? body : `<p>${e(tf('cln_no_jobs_l', 'Дел нет'))}</p>`}
            ${group(d, 'in', tf('cln_arrive', 'заезд'), arr)}
            ${canManage() && d >= today ? `<button class="cln-link" data-add-day="${d}">${e(tf('add', 'Добавить'))}</button>` : ''}</section>`;
    };
    return `${pager(planFrom, ДНЕЙ_В_ПЛАНЕ, planFrom)}
        <p class="cln-hint">${e(tf('cln_plan_tap', 'Нажмите на номер, чтобы увидеть, кто там живёт'))}${farNote(days[days.length - 1])}</p>
        <div class="cln-legend">${days[days.length - 1] >= today ? `<span><i class="cln-c"></i>${e(tf('cln_hot', 'Убрать в первую очередь: заезд в ближайшие 2 дня'))}</span>` : ''}${days[0] <= today ? `<span><i class="cln-done"></i>${e(tf('cln_done', 'Сделано'))}</span>` : ''}</div>
        <div class="cln-pdays">${days.map(card).join('')}</div>`;
}

function render() {
    const { now } = collect();
    const count = list => new Set(list.map(j => j.roomId)).size;
    const onDays = (from, len) => Array.from({ length: len }, (_, i) => plus(today, from + i)).flatMap(d => rooms.flatMap(r => jobsOf(r.id, d)));
    const late = kind => count(now.filter(j => j.kind === kind && j.date < today));
    const sub = n => n ? `<small>${e(fill(tf('cln_late', 'просрочено {n}'), { n }))}</small>` : '';
    $id('clnStats').innerHTML = [['clean', tf('cln_after_leave', 'Убрать номер'), count(now.filter(j => j.kind === 'c')), late('c')],
        ['linen', tf('cln_linen', 'Сменить бельё'), count(now.filter(j => j.kind === 'l')), late('l')],
        ['tomorrow', tf('cln_tomorrow_w', 'Завтра'), count(onDays(1, 1))],
        ['week', tf('cln_week', '7 дней вперёд'), count(onDays(1, 7))]]
        .map(([k, label, v, was]) => `<button class="cln-stat" data-stat="${k}"><b>${v}</b>${e(label)}${sub(was)}</button>`).join('');
    $id('clnTabs').innerHTML = [['rooms', tf('cln_tab_rooms', 'Номера'), tf('cln_tab_rooms_sub', 'где, по домам и этажам'), tf('cln_tab_rooms_short', 'где')],
        ['do', tf('cln_tab_do', 'Дела'), tf('cln_tab_do_sub', 'что сделать сейчас'), tf('cln_tab_do_short', 'сейчас')],
        ['plan', tf('cln_tab_plan', 'План'), tf('cln_tab_plan_sub', 'что будет по дням'), tf('cln_tab_plan_short', 'по дням')]]
        .map(([k, a, b, short]) => `<button role="tab" aria-selected="${tab === k}" class="${tab === k ? 'on' : ''}" data-tab="${k}">${e(a)}<small class="cln-long">${e(b)}</small><small class="cln-short">${e(short)}</small></button>`).join('');
    const bare = canManage() ? withoutLinen() : [], groups = canManage() ? groupsToPlan() : [];
    $id('clnWarn').innerHTML = (groups.length ? `<div class="cln-warn"><span><b>${e(tf('cln_g_warn', 'Назначьте группам смену белья:'))}</b> ${e(groups.map(g => `${g.name} (${hum(g.i)} — ${hum(g.o)})`).join('; '))}</span>
        <button class="cln-btn" data-waves="${groups[0].key}">${e(tf('cln_waves', 'График смены белья'))}</button></div>` : '') + (bare.length ? `<div class="cln-warn"><span><b>${e(tf('cln_no_linen', 'В этих номерах живут, но следующая смена белья не назначена:'))}</b> ${e(roomsByHouse(bare))}</span>
        <button class="cln-btn" data-waves="stay">${e(tf('cln_waves', 'График смены белья'))}</button></div>` : '');
    $id('clnView').innerHTML = { do: viewDo, rooms: viewRooms, plan: viewPlan }[tab]();
    const h = $id('clnHistory');
    if (h) h.addEventListener('toggle', () => { if (h.open && !doneHistory) loadHistory(); if (!h.open) doneHistory = null; });
    if (openRoomId) renderRoom();
}

async function reload() { if (await load()) render(); }

async function loadHistory() {
    const from = plus(today, -30);
    const [a, b] = await Promise.all([
        Layout.db.from('residents').select('room_id, check_out, guest_name, vaishnavas(first_name, last_name, spiritual_name), bookings(name, contact_name)').eq('cleaning_done', true).not('room_id', 'is', null).gte('check_out', from).lte('check_out', today),
        Layout.db.from('room_cleanings').select('room_id, type, notes, completed_at').eq('completed', true).eq('skipped', false).gte('completed_at', from)
    ]);
    if (a.error || b.error) { Layout.handleError(a.error || b.error, tf('cln_history', 'Сделано за месяц')); return; }
    // день → номер и вид дела → люди или примечание
    const byDay = {};
    const put = (d, roomId, text, who) => {
        const r = roomById(roomId);
        if (!r) return;
        const row = (byDay[d] ||= new Map()), key = `${roomName(r)}, ${text}`;
        if (!row.has(key)) row.set(key, new Set());
        if (who) row.get(key).add(who);
    };
    a.data.forEach(x => put(x.check_out, x.room_id, tf('cln_h_leave', 'уборка после выезда'), personOf(x)));
    b.data.forEach(x => put(DateUtils.toISO(new Date(x.completed_at)), x.room_id, x.type === 'linen' ? tf('cln_h_linen', 'бельё') : tf('cln_h_clean', 'уборка'), x.notes));
    doneHistory = Object.keys(byDay).sort().reverse().map(d => `<h3 class="cln-day">${e(hum(d))} <small>${byDay[d].size}</small></h3><ul class="cln-list">${[...byDay[d]].map(([k, who]) =>
        `<li>${e(k)}${who.size ? ': ' + e([...who].join(', ')) : ''}</li>`).join('')}</ul>`).join('')
        || `<p>${e(tf('cln_h_empty', 'Пока ничего не отмечено'))}</p>`;
    if ($id('clnHistoryBody')) $id('clnHistoryBody').innerHTML = doneHistory;
}

// ==================== ДЕЙСТВИЯ ====================
const guard = async (query, what) => {
    const { error } = await query;
    if (error) Layout.handleError(error, what);
    return !error;
};

async function finish(jobs) {
    const people = jobs.flatMap(j => j.people), tasks = jobs.flatMap(j => j.tasks);
    if (people.length && !await guard(Layout.db.from('residents').update({ cleaning_done: true }).in('id', people.map(p => p.id)), tf('cln_done_c', 'Убрано'))) return false;
    return !tasks.length || guard(Layout.db.from('room_cleanings').update({ completed: true, completed_at: new Date().toISOString() })
        .in('id', tasks.map(c => c.id)), tf('cln_done_c', 'Убрано'));
}

// Сообщение внизу экрана. Открытая карточка номера закрывает всё под собой, поэтому сообщение кладём в неё
let toast = null, toastTimer = null;
function placeToast() { if (toast) ($id('clnRoom').open ? $id('clnRoom') : document.querySelector('main')).append(toast); }
function hideToast() { clearTimeout(toastTimer); toast?.remove(); toast = null; }
function showToast(text, canUndo) {
    hideToast();
    toast = document.createElement('div');
    toast.className = 'cln-toast';
    toast.setAttribute('role', 'status');
    // последнее отмеченное всегда первое в justDone
    toast.innerHTML = `<span>${e(text)}</span>${canUndo ? `<button data-undo="0">${e(tf('cln_undo', 'Отменить'))}</button>` : ''}`;
    placeToast();
    toastTimer = setTimeout(hideToast, 10000);
}

async function markDone(key) {
    const j = jobOf(key), ok = j && await finish([j]);
    if (ok) justDone.unshift({ ...j, wasDirty: roomById(j.roomId).status === 'dirty' });
    await reload();
    if (ok) showToast(`${roomName(roomById(j.roomId))}: ${okLabel(j).toLowerCase()}`, true);
}

async function undo(i) {
    const j = justDone[i];
    const marked = j.people.filter(p => p.needs_cleaning).map(p => p.id), rest = j.people.filter(p => !p.needs_cleaning).map(p => p.id);
    const what = tf('cln_undo', 'Отменить');
    if (marked.length && !await guard(Layout.db.from('residents').update({ cleaning_done: false, needs_cleaning: true }).in('id', marked), what)) return;
    if (rest.length && !await guard(Layout.db.from('residents').update({ cleaning_done: false }).in('id', rest), what)) return;
    if (j.tasks.length && !await guard(Layout.db.from('room_cleanings').update({ completed: false, completed_at: null }).in('id', j.tasks.map(c => c.id)), what)) return;
    // уборка уже открыта заново, поэтому вторую база не заведёт (мигр. 906)
    if (j.wasDirty && !await guard(Layout.db.from('rooms').update({ status: 'dirty' }).eq('id', j.roomId), what)) return;
    justDone.splice(i, 1);
    hideToast();
    await reload();
}

// «Не нужно»: ручное дело удаляем, дело графика помечаем — иначе график поставит его снова
async function skip(j) {
    const what = tf('cln_skip', 'Не нужно');
    if (j.people.length && !await guard(Layout.db.from('residents').update({ cleaning_skipped: true }).in('id', j.people.map(p => p.id)), what)) return false;
    const auto = j.tasks.filter(c => c.auto_date).map(c => c.id), own = j.tasks.filter(c => !c.auto_date).map(c => c.id);
    if (auto.length && !await guard(Layout.db.from('room_cleanings').update({ completed: true, skipped: true }).in('id', auto), what)) return false;
    return !own.length || guard(Layout.db.from('room_cleanings').delete().in('id', own), what);
}

async function move(j, date) {
    const what = tf('cln_move', 'Перенести');
    if (j.people.length) {
        // уборка после выезда живёт на дате выезда: на другой день заводим отдельную
        const own = j.tasks.length ? null : { room_id: j.roomId, start_date: date, end_date: date, type: 'cleaning', notes: jobText(j), created_by: window.currentUser?.id || null };
        if (own && !await guard(Layout.db.from('room_cleanings').insert(own), what)) return false;
        if (!await guard(Layout.db.from('residents').update({ cleaning_skipped: true }).in('id', j.people.map(p => p.id)), what)) return false;
    }
    return !j.tasks.length || guard(Layout.db.from('room_cleanings').update({ start_date: date, end_date: date }).in('id', j.tasks.map(c => c.id)), what);
}

const addTasks = (ids, type, date, notes) => guard(Layout.db.from('room_cleanings').insert(ids.map(room_id =>
    ({ room_id, start_date: date, end_date: date, type, notes: notes || null, created_by: window.currentUser?.id || null }))), tf('add', 'Добавить'));

const setSchedule = (ids, start, every) => guard(Layout.db.rpc('set_linen_schedule', { p_rooms: ids, p_start: start, p_every: every }),
    tf('cln_waves', 'График смены белья'));

// ==================== КАРТОЧКА НОМЕРА ====================
function openRoom(id, date) {
    openRoomId = id;
    viewDay = date && date !== today ? date : null;
    form = { kind: 'linen', date: date && date >= today ? date : today, repeat: false, every: 7, notes: '' };
    renderRoom();
}

function pastText(j) {
    const parts = [];
    if (j.people.length) parts.push(fill(tf('cln_left', 'Выехали {d}: {n}'), { d: hum(j.date), n: names(j.people) }));
    j.tasks.forEach(c => c.notes && parts.push(c.notes));
    const at = j.tasks.map(c => c.completed_at).filter(Boolean).sort().pop();
    parts.push(!j.done ? tf('cln_not_marked', 'Не отмечено') : at ? fill(tf('cln_marked', 'Сделано, отметили {d}'), { d: hum(DateUtils.toISO(new Date(at))) }) : tf('cln_done', 'Сделано'));
    return parts.join('. ');
}

function renderRoom() {
    const r = roomById(openRoomId), manage = canManage();
    const live = livingOn(r.id, today), next = nextArrival(r.id), sch = schedule.get(r.id);
    const last = live.some(s => !s.check_out) ? null : live.map(s => s.check_out).sort().pop();
    const due = jobsOf(r.id, 'now');
    const was = viewDay ? livingOn(r.id, viewDay) : [], dayPast = viewDay && viewDay < today;
    const future = [];
    const dates = new Set([...stays(r.id).map(s => s.check_out), ...(jobsByRoom.get(r.id) || []).map(c => c.start_date)].filter(d => d > today));
    [...dates].sort().slice(0, 8).forEach(d => future.push(...jobsOf(r.id, d)));
    const control = j => manage ? `<div class="cln-row"><label>${e(tf('cln_move', 'Перенести'))} <input type="date" data-move="${jobRef(j)}" value="${j.date < today ? today : j.date}" min="${today}"></label>
        <button class="cln-link" data-skip="${jobRef(j)}">${e(tf('cln_skip', 'Не нужно'))}</button></div>` : '';

    $id('clnRoom').innerHTML = `<div class="cln-dlg">
        <div class="cln-head"><div><h2>${e(roomName(r))}</h2><p>${e(tf('cln_floor', 'Этаж'))} ${r.floor ?? '—'}</p></div><button class="cln-btn" data-close>${e(tf('close', 'Закрыть'))}</button></div>
        <div><p>${live.length ? e(fill(last ? tf('cln_live_till', 'Живут до {d}: {n}') : tf('cln_live', 'Живут: {n}'), { d: last && hum(last), n: names(live) })) : e(tf('cln_nobody', 'Сейчас никто не живёт'))}</p>
            ${next ? `<p class="cln-next">${e(fill(tf('cln_next', 'Следующий заезд {d}'), { d: next === today ? tf('cln_today', 'сегодня') : hum(next) }))}</p>` : ''}</div>
        ${viewDay ? `<div class="cln-box"><h3>${e(hum(viewDay))}, ${e(wd(viewDay))}</h3>${was.length ? `<p>${e(fill(dayPast ? tf('cln_lived', 'Жили: {n}') : tf('cln_will_live', 'Будут жить: {n}'), { n: names(was) }))}</p>` : `<p>${e(dayPast ? tf('cln_was_empty', 'В номере никто не жил') : tf('cln_will_empty', 'Номер в этот день свободен'))}</p>`}
            ${(dayPast ? pastOf(r.id, viewDay) : jobsOf(r.id, viewDay)).map(j => `<p><b>${e(j.kind === 'c' ? tf('cleaning_badge', 'Уборка') : tf('cln_linen', 'Сменить бельё'))}:</b> ${e(dayPast ? pastText(j) : jobText(j))}</p>`).join('') || `<p>${e(tf('cln_no_jobs_l', 'Дел нет'))}</p>`}</div>` : ''}
        ${due.map(j => `<div class="cln-box"><h3>${e(j.kind === 'c' ? tf('cln_need_c', 'Нужно убрать') : tf('cln_need_l', 'Нужно сменить бельё'))}</h3><p>${e(jobText(j))}</p>${stillLiving(j).length ? stillLive(stillLiving(j)) : ''}
            ${manage ? `<button class="cln-ok" data-done="${jobRef(j)}">${e(okLabel(j))}</button>` : ''}${control(j)}</div>`).join('')}
        ${manage && due.length ? `<p class="cln-hint">${e(tf('cln_skip_hint', '«Перенести»: выберите другой день, и дело перейдёт на него. «Не нужно»: в этот раз не делаем, дело исчезнет из списка'))}</p>` : ''}
        ${sch ? `<div class="cln-box"><h3>${e(tf('cln_waves', 'График смены белья'))}</h3><p>${e(fill(tf('cln_sch', 'Каждые {k} дн., ближайшая по графику {d}'), { k: sch.every_days, d: hum(nextLinen(sch)) }))}</p>
            ${manage ? `<button class="cln-link" data-unschedule>${e(tf('cln_unschedule', 'Убрать номер из графика'))}</button>` : ''}</div>` : ''}
        ${future.length ? `<div class="cln-box"><h3>${e(tf('cln_ahead', 'Следующие дела'))}</h3>${future.slice(0, 5).map(j => `<details><summary>${e(hum(j.date))}, ${e(j.kind === 'c' ? tf('cln_h_clean', 'уборка') : tf('cln_h_linen', 'бельё'))}</summary>
            <p>${e(jobText(j))}</p>${j.people.length ? '' : control(j)}</details>`).join('')}</div>` : ''}
        ${manage ? `<div class="cln-box"><h3>${e(tf('cln_add', 'Добавить дело'))}</h3>
            <div class="cln-seg"><button class="${form.kind === 'linen' ? 'on' : ''}" data-kind="linen">${e(tf('cln_linen', 'Сменить бельё'))}</button><button class="${form.kind === 'cleaning' ? 'on' : ''}" data-kind="cleaning">${e(tf('cleaning_badge', 'Уборка'))}</button></div>
            <label class="cln-row">${e(tf('cln_when', 'Когда'))} <input type="date" data-form="date" value="${form.date}" min="${today}"></label>
            ${form.kind === 'linen' ? `<div class="cln-row"><label class="cln-row"><input type="checkbox" data-form="repeat" ${form.repeat ? 'checked' : ''}>${e(tf('cln_repeat', 'Менять каждые'))}</label>
                <label class="cln-row"><input type="number" data-form="every" min="1" max="60" value="${form.every}" aria-label="${e(tf('cln_days_every', 'Через сколько дней'))}"> ${e(tf('cln_while', 'дней, пока в номере живут'))}</label></div>` : ''}
            ${form.kind === 'linen' && form.repeat ? '' : `<label class="cln-row">${e(tf('notes', 'Примечание'))} <input type="text" data-form="notes" value="${e(form.notes)}"></label>`}
            <button class="cln-pri" data-save>${e(tf('add', 'Добавить'))}</button></div>` : ''}
        ${canStatus() ? `<div class="cln-box"><h3>${e(tf('cln_state', 'Состояние номера'))}</h3><div class="cln-seg">${['active', 'dirty', 'maintenance', 'mothballed'].map(s =>
            `<button class="${r.status === s ? 'on' : ''}" data-status="${s}">${e(statusName(s))}</button>`).join('')}</div><p>${e(tf('cln_state_about', '«Не убран»: появится дело «Убрать номер». Если номер на ремонте или консервации, шахматка предупредит об этом при заселении'))}</p></div>` : ''}
        <div class="cln-row">${tab !== 'rooms' ? `<button class="cln-link" data-go="rooms">${e(tf('cln_go_rooms', 'Показать в «Номерах»'))}</button>` : ''}${tab !== 'plan' ? `<button class="cln-link" data-go="plan">${e(tf('cln_go_plan', 'Показать в «Плане»'))}</button>` : ''}</div></div>`;
    if (!$id('clnRoom').open) $id('clnRoom').showModal();
    placeToast();
}

async function changeStatus(status) {
    const r = roomById(openRoomId);
    if (r.status === status && status !== 'maintenance') return;
    let repair_until = null;
    if (status === 'maintenance') {   // ремонт — со сроком (мигр. 1000)
        repair_until = await RoomRepair.ask(r);
        if (!repair_until) return;
    } else if (!confirm(fill(tf('cln_state_confirm', '{r}: поставить «{s}»?'), { r: roomName(r), s: statusName(status) })
        + (STATUS_CLASS[status] && livingOn(r.id, today).length ? '\n' + tf('cln_state_lives', 'В этом номере сейчас живут') : ''))) return;
    if (await guard(Layout.db.from('rooms').update({ status, repair_until }).eq('id', r.id), tf('cln_state', 'Состояние номера'))) await reload();
}

// ==================== ГРАФИК СМЕНЫ БЕЛЬЯ (ВОЛНЫ) ====================
function openWaves(at) {
    drafts = new Map(); actWave = 0;
    stayOpen = at === 'stay';
    openGroup = at && at !== 'stay' ? at : null;
    const map = new Map();
    schedule.forEach(s => {
        if (!roomById(s.room_id)) return;
        const date = nextLinen(s), key = date + '|' + s.every_days;
        if (!map.has(key)) map.set(key, { date, every: s.every_days, rooms: new Set() });
        map.get(key).rooms.add(s.room_id);
    });
    waves = [...map.values()].sort((a, b) => a.date.localeCompare(b.date));
    if (!waves.length) waves.push({ date: plus(today, 1), every: 7, rooms: new Set() });
    activeWave = 0;
    renderWaves();
    if (stayOpen) $id('clnStay').scrollIntoView();
}

function renderWaves() {
    const color = i => WAVE_COLORS[i % WAVE_COLORS.length];
    const free = rooms.filter(r => livingOn(r.id, today).some(isStaff) && !waves.some(w => w.rooms.has(r.id)));
    const tile = r => {
        const i = waves.findIndex(w => w.rooms.has(r.id)), lives = livingOn(r.id, today).length;
        const text = i >= 0 ? `${DateUtils.parseDate(waves[i].date).getDate()} ${wd(waves[i].date)}` : lives ? tf('cln_t_lives', 'живут') : '';
        return `<button class="cln-tile ${lives ? 'cln-occupied' : ''} ${i === activeWave ? 'cln-sel' : ''}" ${i >= 0 ? `style="background:${color(i)}"` : ''} data-wave-room="${r.id}" aria-pressed="${i === activeWave}" aria-label="${e(roomName(r))}${text ? ', ' + e(text) : ''}">${e(r.number)}<small>${e(text)}</small></button>`;
    };
    const top = $id('clnWaves').scrollTop || 0;
    $id('clnWaves').innerHTML = `<div class="cln-dlg">
        <div class="cln-head"><div><h2>${e(tf('cln_waves', 'График смены белья'))}</h2><p>${e(tf('cln_waves_hint', 'Выберите группу: её номера уже подставлены, срок программа советует сама. Гостям без группы смена назначается сама, от их заезда'))} <button class="cln-link" data-help="waves">${e(tf('cln_help', 'Как это работает'))}</button></p></div><button class="cln-btn" data-close>${e(tf('close', 'Закрыть'))}</button></div>
        ${groupsHtml()}
        <details class="cln-box" id="clnStay" ${stayOpen ? 'open' : ''}><summary>${e(tf('cln_stay', 'Живут постоянно: команда и волонтёры'))}</summary>
        <p>${e(tf('cln_stay_hint', 'Общий график: выберите волну и нажмите на номера. Укажите первый день и через сколько дней менять. Настраивается один раз'))}</p>
        <div class="cln-waves">${waves.map((w, i) => `<div class="cln-wave ${i === activeWave ? 'on' : ''}">
            <button class="cln-wave-pick" data-wave="${i}" aria-pressed="${i === activeWave}"><i style="background:${color(i)}">${i + 1}</i><span>${e(tf('cln_wave', 'Волна'))} ${i + 1}<small>${e(roomsWord(w.rooms.size))}</small></span></button>
            <label>${e(tf('cln_from', 'начиная с'))} <input type="date" data-wave-date="${i}" value="${w.date}" min="${today}"></label>
            <label>${e(tf('cln_every', 'каждые'))} <input type="number" data-wave-every="${i}" value="${w.every}" min="1" max="60"> ${e(tf('cln_days', 'дней'))}</label>
            ${waves.length > 1 ? `<button class="cln-link" data-wave-del="${i}">${e(tf('cln_wave_del', 'Удалить волну'))}</button>` : ''}</div>`).join('')}
            <button class="cln-btn" data-wave-add>${e(tf('cln_wave_add', 'Добавить волну'))}</button></div>
        <p class="cln-hint">${free.length ? e(fill(tf('cln_free', 'В этих номерах живут, но их нет в графике: {n}'), { n: roomsByHouse(free) })) : e(tf('cln_free_none', 'Все номера, где живут, есть в графике'))}</p>
        ${byHouse(tile)}
        <p class="cln-hint">${e(tf('cln_waves_note', 'Один цвет: бельё меняют в один день. Пустой номер: дел нет, пока туда не заедут. Когда в номере живёт группа со своим графиком, действуют её дни. Если смену белья уже назначали вручную, вместо неё будет график'))}</p>
        <div class="cln-row"><button class="cln-pri" data-waves-save>${e(tf('cln_waves_save', 'Сохранить общий график'))}</button></div></details></div>`;
    $id('clnStay').addEventListener('toggle', () => { stayOpen = $id('clnStay').open; });
    if (!$id('clnWaves').open) $id('clnWaves').showModal();
    $id('clnWaves').scrollTop = top;
}

async function saveWaves(btn) {
    if (waves.some(w => w.rooms.size && (!w.date || w.date < today || !(w.every >= 1 && w.every <= 60)))) {
        Layout.showNotification(tf('cln_waves_bad', 'Проверьте волны: первый день не раньше сегодняшнего, менять через 1–60 дней'), 'warning');
        return;
    }
    btn.disabled = true;
    // пишем только то, что изменилось: у остальных номеров график и отметки не трогаем
    for (const w of waves) {
        const changed = [...w.rooms].filter(id => { const s = schedule.get(id); return !s || s.every_days !== w.every || nextLinen(s) !== w.date; });
        if (changed.length && !await setSchedule(changed, w.date, w.every)) { btn.disabled = false; return; }
    }
    const gone = [...schedule.keys()].filter(id => roomById(id) && !waves.some(w => w.rooms.has(id)));
    if (gone.length && !await setSchedule(gone, null, null)) { btn.disabled = false; return; }
    $id('clnWaves').close();
    tab = 'plan';
    await reload();
    Layout.showNotification(tf('cln_waves_saved', 'График сохранён, дела стоят в «Плане»'), 'success');
}

// ==================== КАК ЭТО РАБОТАЕТ ====================
const HELP = () => [
    ['start', tf('cln_help_start_t', 'Коротко: что делать каждый день'), tf('cln_help_start', '1. Гость выехал: номер сам появится в «Делах».\n2. Убрали номер: нажмите «Убрано».\n3. Сменили бельё: нажмите «Бельё сменили».\n4. Не успели: нажмите «Перенести» и выберите другой день.\nНажали по ошибке: внизу экрана 10 секунд видна кнопка «Отменить». Потом она есть на вкладке «Дела», пока страница открыта.')],
    ['colors', tf('cln_help_colors_t', 'Что значат цвета'), ''],
    ['rooms', tf('cln_help_rooms_t', 'Вкладка «Номера»: где и в какой день'), tf('cln_help_rooms', 'Все номера по домам и этажам. Нажмите на номер, и увидите, кто там живёт, когда следующий заезд и что нужно сделать.\nСверху дни. Сегодня показаны и незаконченные дела за прошлые дни. Нажмите на другой день, чтобы увидеть его дела.\n«Раньше» и «Дальше» листают по неделе. «Выбрать месяц» показывает весь месяц.\nВ прошедших днях зелёный: сделано, красный и голубой: не отметили.')],
    ['do', tf('cln_help_do_t', 'Вкладка «Дела»: что сделать сейчас'), tf('cln_help_do', 'Список дел на сегодня и незаконченных дел за прошлые дни. Сверху номера, куда гости заедут раньше всего.\n«Выехали давно, а уборка не отмечена»: гости выехали больше недели назад, а «Убрано» никто не нажал. Если номера уже убраны, отметьте все одной кнопкой.\n«Сделано за месяц»: что сделали и в какой день.')],
    ['plan', tf('cln_help_plan_t', 'Вкладка «План»: что будет по дням'), tf('cln_help_plan', 'Каждая карточка это один день: какие номера убрать, где сменить бельё, куда заедут гости.\nКрасный номер уберите первым: туда заедут в ближайшие 2 дня.\nНажмите на номер, и увидите, кто там живёт и что нужно сделать.\n«Добавить» под днём: назначить на этот день уборку или смену белья.\n«Раньше» и «Дальше» листают по две недели. «Выбрать месяц» показывает весь месяц.')],
    ['waves', tf('cln_help_waves_t', 'График смены белья: кому и когда'), tf('cln_help_waves', 'Гость без группы: ничего настраивать не нужно. Смена назначается сама, от его заезда. До 7 ночей не меняем, 8–10 ночей: через 5 дней, 11–12: через 6, дольше: каждые 7 дней.\nГруппа (от 3 номеров): сама появляется в «Графике смены белья» за три месяца до заезда.\n1. Нажмите «График смены белья» и выберите группу.\n2. Проверьте срок. Программа советует его по длине проживания, изменить можно кнопками − и +.\n3. Если номеров много, разделите их на волны: у каждой волны свой день. Выберите волну и нажмите на номера.\n4. Нажмите «Запустить график».\nНе запустили: каждому номеру группы смена назначится от заезда, как обычному гостю.\nПриехали на 1–3 дня раньше группы: меняем вместе со всеми. Приехали намного раньше: сначала будет своя смена, потом вместе с группой.\nКоманда и волонтёры живут по общему графику: откройте «Живут постоянно», распределите номера по волнам и сохраните. Делается один раз.\nБельё не меняем, если прожили меньше 3 ночей или до выезда осталось 2 ночи и меньше.\nПопросили раньше: откройте номер, добавьте «Сменить бельё» и отметьте, когда сменили. У гостя без группы следующая смена будет считаться от этого дня.\nГость продлил или уехал раньше: дела изменятся сами в течение часа.')],
    ['count', tf('cln_help_count_t', 'Откуда берутся дела и что значат числа сверху'), tf('cln_help_count', '«Убрать номер» появляется само в день выезда по шахматке. Можно назначить и вручную.\n«Сменить бельё» назначается само или вручную.\nЕсли в номер заехал новый гость, прежняя уборка закрывается сама: значит, номер уже убрали.\nЧисла сверху считают номера, а не людей. На число можно нажать.\nВнешних гостиниц здесь нет: там убирают сами.')],
    ['add', tf('cln_help_add_t', 'Как назначить, перенести или снять дело'), tf('cln_help_add', 'Один номер: нажмите на него, затем в «Добавить дело» выберите вид и день.\nНесколько номеров: во вкладке «Номера» нажмите «Выбрать несколько номеров», отметьте номера, выберите день и вид дела.\n«Перенести»: выберите другой день, и дело перейдёт на него.\n«Не нужно»: в этот раз не делаем, дело исчезнет из списка.')],
    ['state', tf('cln_help_state_t', 'Состояние номера: ремонт и консервация'), tf('cln_help_state', 'Внизу карточки номера: Готов, Не убран, Ремонт, Консервация. Это то же состояние, что и в шахматке: поменяли здесь, изменилось и там.')]
];

function openHelp(at) {
    const sw = (c, text) => `<p class="cln-sw"><i class="${c}"></i>${e(text)}</p>`;
    const colors = sw('cln-c', tf('cln_help_c', 'Красный: убрать номер')) + sw('cln-l', tf('cln_help_l', 'Голубой: сменить бельё'))
        + sw('cln-lives', tf('cln_help_lives', 'Сиреневый в «Плане»: номера, куда заедут'))
        + sw('cln-done', tf('cln_help_done', 'Зелёный: сделано'))
        + sw('', tf('cln_help_none', 'Серый в «Номерах»: дел нет')) + sw('cln-ma', tf('cln_help_ma', 'Коричневый: ремонт')) + sw('cln-mo', tf('cln_help_mo', 'В полоску: консервация'))
        + `<p>${e(tf('cln_help_wave_colors', 'В окне «График смены белья» цвета другие: один цвет это одна волна, бельё меняют в один день.'))}</p>`;
    $id('clnHelp').innerHTML = `<div class="cln-dlg"><div class="cln-head"><h2>${e(tf('cln_help', 'Как это работает'))}</h2><button class="cln-btn" data-close>${e(tf('close', 'Закрыть'))}</button></div>
        ${HELP().map(([k, title, text]) => `<details class="cln-box" ${k === at || (k === 'start' && at !== 'waves') ? 'open' : ''}><summary>${e(title)}</summary>${k === 'colors' ? colors : text.split('\n').map(p => `<p>${e(p)}</p>`).join('')}</details>`).join('')}</div>`;
    $id('clnHelp').showModal();
    $id('clnHelp').scrollTop = 0;
}

// ==================== НАЖАТИЯ ====================
let busy = false;
async function onClick(ev) {
    const b = ev.target.closest('button');
    if (!b || busy) return;
    const d = b.dataset;
    if (d.tab) { if (d.tab === tab) month = null; tab = d.tab; multi = null; day = 'now'; planFrom = 0; history.replaceState(null, '', '#' + tab); return render(); }
    if (d.page) {
        const step = Number(d.page);
        if (!step) { month = null; day = 'now'; planFrom = 0; return render(); }
        if (month) { const [y, k] = month.split('-').map(Number); return openMonth(DateUtils.toISO(new Date(y, k - 1 + step, 1)).slice(0, 7)); }
        if (tab === 'plan') { planFrom += step * ДНЕЙ_В_ПЛАНЕ; return render(); }
        // вперёд встаём на первый день недели, назад — на последний, ближайший к сегодня
        const from = weekStart() + step * 7;
        day = !from ? 'now' : plus(today, from < 0 ? from + 6 : from);
        return render();
    }
    if (d.day) {
        day = d.day;
        render();
        if (month && !multi) $id('clnDay').scrollIntoView({ block: 'center' });
        return;
    }
    if (d.stat) {
        multi = month = null;
        if (d.stat === 'week') { tab = 'plan'; planFrom = 0; }
        else if (d.stat === 'tomorrow') { tab = 'rooms'; day = plus(today, 1); }
        else { tab = 'do'; render(); return $id(d.stat === 'clean' ? 'clnClean' : 'clnLinen')?.scrollIntoView({ block: 'center' }); }
        return render();
    }
    if (d.house) {
        const ids = rooms.filter(r => r.building_id === d.house).map(r => r.id), all = ids.every(id => multi.has(id));
        ids.forEach(id => all ? multi.delete(id) : multi.add(id));
        return render();
    }
    if (d.addDay) { tab = 'rooms'; day = d.addDay === today ? 'now' : d.addDay; multi = new Set(); multiNotes = ''; multiDate = d.addDay; history.replaceState(null, '', '#rooms'); render(); return $id('clnView').scrollIntoView(); }
    if ('close' in d) return b.closest('dialog').close();
    if (d.go) { tab = d.go; openRoomId = null; $id('clnRoom').close(); return render(); }
    if (d.kind) { form.kind = d.kind; return renderRoom(); }
    if ('waves' in d) return openWaves(d.waves);
    if ('help' in d) return openHelp(d.help || tab);
    if ('multiOn' in d) { tab = 'rooms'; multi = new Set(); multiNotes = ''; if (day < today) day = 'now'; multiDate = day === 'now' ? today : day; render(); return $id('clnView').scrollIntoView(); }
    if ('multiOff' in d) { multi = null; return render(); }
    if (d.room) {
        if (!multi) return openRoom(d.room, d.on || (tab === 'rooms' && day !== 'now' ? day : null));
        multi.has(d.room) ? multi.delete(d.room) : multi.add(d.room);
        return render();
    }
    if (linenClick(d)) return;
    if (d.wave) { activeWave = Number(d.wave); return renderWaves(); }
    if ('waveAdd' in d) {
        // «через день» продолжается само: шаг берём между двумя последними волнами
        const last = waves[waves.length - 1], prev = waves[waves.length - 2];
        const step = prev ? Math.max(1, diff(prev.date, last.date)) : 1;
        waves.push({ date: plus(last.date, step), every: last.every, rooms: new Set() });
        activeWave = waves.length - 1;
        return renderWaves();
    }
    if (d.waveDel) { waves.splice(Number(d.waveDel), 1); activeWave = Math.min(activeWave, waves.length - 1); return renderWaves(); }
    if (d.waveRoom) {
        const here = waves[activeWave].rooms.has(d.waveRoom);
        waves.forEach(w => w.rooms.delete(d.waveRoom));
        if (!here) waves[activeWave].rooms.add(d.waveRoom);
        return renderWaves();
    }

    // Дальше — запись в базу: второе нажатие, пока идёт первое, не принимаем
    busy = true;
    try {
        if (d.done) await markDone(d.done);
        else if (d.undo) await undo(Number(d.undo));
        else if ('oldAll' in d) {
            const { old } = collect();
            if (confirm(fill(tf('cln_old_confirm', 'Отметить убранными {n}?'), { n: roomsWord(old.length) }))) { await finish(old); await reload(); }
        }
        else if (d.skip) { if (confirm(tf('cln_skip_confirm', 'Убрать это дело из списка?')) && await skip(jobOf(d.skip))) await reload(); }
        else if ('unschedule' in d) { if (await setSchedule([openRoomId], null, null)) await reload(); }
        else if (d.status) await changeStatus(d.status);
        else if ('save' in d) {
            if (!form.date || form.date < today) { Layout.showNotification(tf('cln_bad_date', 'Выберите день: сегодня или позже'), 'warning'); return; }
            const ok = form.kind === 'linen' && form.repeat ? await setSchedule([openRoomId], form.date, Number(form.every) || 7)
                : await addTasks([openRoomId], form.kind, form.date, form.notes);
            if (ok) { form.notes = ''; Layout.showNotification(tf('cln_added', 'Добавлено'), 'success'); await reload(); }
        }
        else if (d.multi) {
            if (!multiDate || multiDate < today) { Layout.showNotification(tf('cln_bad_date', 'Выберите день: сегодня или позже'), 'warning'); return; }
            if (await addTasks([...multi], d.multi, multiDate, multiNotes)) {
                day = multiDate === today ? 'now' : multiDate;
                if (month && multiDate.slice(0, 7) !== month) month = null;
                multi = null; multiNotes = '';
                Layout.showNotification(tf('cln_added', 'Добавлено'), 'success');
                await reload();
            }
        }
        else if ('wavesSave' in d) await saveWaves(b);
        else if ('lgSave' in d) await saveGroup();
    } finally { busy = false; }
}

async function onChange(ev) {
    const d = ev.target.dataset, v = ev.target.value;
    if (d.form) { form[d.form] = d.form === 'repeat' ? ev.target.checked : v; if (d.form === 'repeat') renderRoom(); }
    else if ('month' in d) { if (!busy) { busy = true; try { await openMonth(v); } finally { busy = false; } } }
    else if ('multiDate' in d) multiDate = v;
    else if ('multiNotes' in d) multiNotes = v;
    else if (linenChange(d, v)) return;
    else if (d.waveDate) { waves[d.waveDate].date = v; if (v) renderWaves(); }
    else if (d.waveEvery) waves[d.waveEvery].every = Number(v);
    else if (d.move && v && v >= today && !busy) {
        busy = true;
        try {
            const j = jobOf(d.move), ok = await move(j, v);
            await reload();
            if (ok) showToast(`${roomName(roomById(j.roomId))}: ${fill(tf('cln_moved', 'перенесено на {d}'), { d: hum(v) })}`);
        } finally { busy = false; }
    }
}

window.onLanguageChange = () => { Layout.updateAllTranslations(); render(); if ($id('clnWaves').open) renderWaves(); };

async function init() {
    await Layout.init({ module: 'housing', menuId: 'reception', itemId: 'cleaning' });
    Layout.showLoader();
    Layout.updateAllTranslations();
    document.querySelector('main').addEventListener('click', onClick);
    document.querySelector('main').addEventListener('change', onChange);
    ['clnRoom', 'clnWaves', 'clnHelp'].forEach(id => {
        $id(id).addEventListener('click', ev => { if (ev.target === $id(id)) $id(id).close(); });
    });
    $id('clnRoom').addEventListener('close', () => { openRoomId = null; placeToast(); });
    await reload();
    Layout.hideLoader();
    // Вернулись к вкладке — показываем свежее (кто-то мог отметить с телефона)
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden && !openRoomId && !multi && !$id('clnWaves').open && !busy) reload();
    });
}
init();
