// ==================== ФИНАНСЫ: ГОСТИ БЕЗ СОБЫТИЯ ====================
// Начисление гостям, приехавшим не на ретрит (ВГ, 28.09.2026). Всё считается
// по визиту — записи шахматки: ночи из дат, цена номера по вместимости делится
// на койки (семья, занявшая номер, — на живущих), питание — по той же формуле, что у кухни (eating_detail). Долг
// ведётся в служебном контейнере «Гости без события» (fin_get_no_event_retreat),
// приём оплаты — обычная карточка участника.
(function() {
'use strict';

const e = str => Layout.escapeHtml(str);
const tr = (k, fb) => { const v = Layout.t(k); return v && v !== k ? v : fb; };
const round2 = v => Math.round(v * 100) / 100;
const inr = v => FinUtils.fmtMoney(v, 'INR');
const дата = s => DateUtils.formatShort(DateUtils.parseDate(s));
const днейМежду = (a, b) => Math.round((DateUtils.parseDate(b) - DateUtils.parseDate(a)) / 864e5);

// FinUtils.rpc отдаёт {ok, result, error}; здесь — результат или null с сообщением
async function call(name, payload) {
    const res = await FinUtils.rpc(name, payload);
    if (!res?.ok) { Layout.showNotification(res?.error?.message || 'Ошибка', 'error'); return null; }
    return res.result;
}

let tariffs = [];          // все тарифы, новые первыми
let tariff = null;        // действующий тариф: питание, доп. кровать
let rooms = [];           // цены номеров по услугам CRM (здание × вместимость)
let visits = [];          // визиты периода из шахматки
let selected = new Set(); // resident_id выбранных визитов
let forms = {};           // resident_id → состояние расчёта
let pickerOpen = true;    // список визитов развёрнут; после выбора сворачивается
// «Номер целиком платит один» (ВГ 30.11): номер+даты → resident_id плательщика. По умолчанию
// пусто — каждый платит свою долю; опция, а не правило, в базе не хранится
let roomPayer = {};
const ключНомера = v => v.room_id ? `${v.room_id}|${v.check_in}|${v.check_out || ''}` : null;
// Соседи по номеру с теми же датами среди отмеченных (вместе с самим визитом)
// (по forms, а не selected: при сохранении визиты снимаются с отметки по одному)
const соседиВОкне = v => { const k = ключНомера(v); return k ? Object.values(forms).filter(f => !f.payOnly && ключНомера(f.v) === k) : []; };
// Кто платит за номер этого визита: resident_id или null (каждый за себя)
function плательщикНомера(v) {
    const p = roomPayer[ключНомера(v)];
    return p && forms[p] && соседиВОкне(v).length > 1 ? p : null;
}

// ==================== ТАРИФЫ ====================
async function loadTariff() {
    const { data, error } = await Layout.db.rpc('fin_get_stay_tariffs', { p_on: DateUtils.toISO(new Date()) });
    if (error) { Layout.handleError(error, tr('fin_stay_tariffs', 'Тарифы')); return null; }
    tariff = data?.current || null;
    tariffs = data?.history || [];
    rooms = data?.rooms || [];
    return data;
}

// Тип номера для места — как в прайсе ретритов (crm_calc_participation): номера этого здания
// вместимостью не больше комнаты; сначала шаблон номера, потом точная вместимость, потом
// ближайшая меньшая. Меньшая вместимость = доп. кровать (3-местный = 2-местный + доп. кровать).
// Возвращает {name, price|null, capacity} или null — у здания нет номеров в тарифах
function типНомера(place, список = rooms) {
    const cap = Number(place.capacity) || 2;
    const подходит = r => !r.pattern || new RegExp('^' + r.pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.') + '$', 'i').test(String(place.room || ''));
    const кандидаты = список.filter(r => r.building_id === place.building_id && Number(r.capacity) <= cap && подходит(r))
        .sort((a, b) => (!!b.pattern - !!a.pattern) || ((Number(b.capacity) === cap) - (Number(a.capacity) === cap)) || (Number(b.capacity) - Number(a.capacity)));
    return кандидаты[0] || null;
}

// Действующие тарифы — строкой в шапке режима, менять — в «Управление → Тарифы» (ВГ, 29.12)
async function showTariffLine() {
    const el = document.getElementById('noEventTariffLine');
    if (!el) return;
    await loadTariff();
    el.innerHTML = tariff
        ? `Тарифы: ${rooms.filter(r => r.price != null).map(r => `${e(r.name)} <b>${inr(r.price)}</b>`).join(' · ') || 'цены номеров не заданы'} · завтрак <b>${inr(tariff.breakfast_price)}</b> · обед <b>${inr(tariff.lunch_price)}</b> · доп. кровать <b>${tariff.extra_bed_price != null ? inr(tariff.extra_bed_price) : '—'}</b> <span class="opacity-60">за сутки</span>`
        : '<span class="text-warning">Тарифы не заведены: «Управление → Тарифы»</span>';
}

// ==================== СПИСОК ВИЗИТОВ ЗА ПЕРИОД ====================
// Визиты из шахматки за месяц / квартал / год: начислено ли и итог по гостю.
// Должники из любых периодов — в таблице над списком (fin-participants.js), ВГ 28.09
const gv = { step: 'month', from: null, to: null, filter: 'all', list: [], группы: new Map(), запрос: 0 };

function границы(step, iso) {
    const d = DateUtils.parseDate(iso);
    const y = d.getFullYear();
    if (step === 'year') return [`${y}-01-01`, `${y}-12-31`];
    const m = step === 'quarter' ? Math.floor(d.getMonth() / 3) * 3 : d.getMonth();
    const n = step === 'quarter' ? 3 : 1;
    return [DateUtils.toISO(new Date(y, m, 1)), DateUtils.toISO(new Date(y, m + n, 0))];
}

function setStep(step, iso) {
    gv.step = step;
    [gv.from, gv.to] = границы(step, iso || gv.from || DateUtils.toISO(new Date()));
    try { localStorage.setItem('fin_guests_step', step); } catch { /* нет хранилища */ }
    document.querySelectorAll('[data-gv-step]').forEach(b => b.classList.toggle('btn-active', b.dataset.gvStep === step));
    const sel = document.getElementById('gvPeriod');
    const опции = [];
    // визиты гостей без события ведутся с 2026 года
    for (let y = new Date().getFullYear() + 1; y >= 2026; y--) {
        if (step === 'year') { опции.push([`${y}-01-01`, String(y)]); continue; }
        const n = step === 'quarter' ? 4 : 12;
        for (let i = n - 1; i >= 0; i--) {
            const m = step === 'quarter' ? i * 3 : i;
            const имя = step === 'quarter' ? `${i + 1} кв. ${y}`
                : (l => l.charAt(0).toUpperCase() + l.slice(1))(new Date(y, m, 1).toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' }).replace(' г.', ''));
            опции.push([DateUtils.toISO(new Date(y, m, 1)), имя]);
        }
    }
    sel.innerHTML = опции.map(([v, l]) => `<option value="${v}" ${v === gv.from ? 'selected' : ''}>${e(l)}</option>`).join('');
}

async function loadVisitList() {
    const body = document.getElementById('gvBody');
    if (!body) return;
    if (!gv.from) {
        let step = 'month';
        try { step = localStorage.getItem('fin_guests_step') || 'month'; } catch { /* нет хранилища */ }
        setStep(['month', 'quarter', 'year'].includes(step) ? step : 'month');
    }
    const n = ++gv.запрос;
    loadUpkeep(n);
    if (!gv.list.length) body.innerHTML = '<div class="text-center py-6"><span class="loading loading-spinner loading-sm"></span></div>';
    const [{ data, error }, метки] = await Promise.all([
        Layout.db.rpc('fin_list_no_event_visits', { p_from: gv.from, p_to: gv.to }), Layout.db.rpc('fin_pay_group_marks')]);
    if (n !== gv.запрос) return;   // период успели сменить
    if (error) { Layout.handleError(error, 'Визиты'); return; }
    await FinUtils.loadPlainNames([...(data || []).map(v => v.vaishnava_id), ...FinParticipants.list().map(p => p.participant_id)]);
    if (n !== gv.запрос) return;
    gv.list = пронумеровать(data || []);
    gv.группы = new Map((метки.data || []).flatMap(g => (g.stays || []).map(rid => [rid, g])));   // «G1» — как в шахматке (1006)
    renderVisitList();
}

// «Поддержание ШРСК» — тот же шаблон, что в отчёте ретрита (ВГ 22.12): свет и ремонт за номера этих гостей.
// Строки расходов, не проводка; считает fin_upkeep_month, видят суперпользователи
const upkeepMonths = {};
async function loadUpkeep(n) {
    const box = document.getElementById('gvUpkeep');
    if (!box || !window.currentUser?.is_superuser) return;
    const сегодня = DateUtils.toISO(new Date());
    const месяцы = [];
    for (let d = DateUtils.parseDate(gv.from); DateUtils.toISO(d) <= gv.to; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
        const m = DateUtils.toISO(d);
        if (m >= '2026-08-01' && m <= сегодня) месяцы.push(m);   // учёт света — с августа 2026
    }
    if (!месяцы.length) { box.innerHTML = ''; return; }
    const ответы = await Promise.all(месяцы.map(async m => {
        if (upkeepMonths[m]) return upkeepMonths[m];
        const { data, error } = await Layout.db.rpc('fin_upkeep_month', { p_month: m });
        if (error) { console.error('fin_upkeep_month', error); return null; }
        return (upkeepMonths[m] = data);
    }));
    if (n !== gv.запрос) return;   // период успели сменить
    if (ответы.includes(null)) { box.innerHTML = '<div class="text-sm text-error">Не удалось загрузить расходы на поддержание.</div>'; return; }
    const имя = m => DateUtils.parseDate(m).toLocaleDateString('ru-RU', { month: 'long' });
    const гости = часть => (часть?.retreats || []).find(r => r.no_event);
    const сумма = f => ответы.reduce((s, u) => s + (Number(f(u)) || 0), 0);
    const свет = сумма(u => { const g = гости(u.electricity); return g && Number(g.direct) + Number(g.base_paid); });
    const ремонт = сумма(u => гости(u.service)?.paid);
    const ночи = сумма(u => гости(u.service)?.room_nights);
    const безСчёта = месяцы.filter((m, i) => !ответы[i].electricity?.has_bill);
    const сРемонтом = ответы.filter(u => u.service?.has_data && u.service.synced_at);
    const ставка = new Set(сРемонтом.map(u => u.service.rate?.year)).size === 1 ? сРемонтом[0].service.rate?.rate : null;
    const итоговая = сРемонтом.every(u => u.service.rate?.final);
    const строка = (назв, v, прим) => `<tr><td class="text-sm">${назв}<div class="text-xs opacity-60">${прим}</div></td>
        <td class="text-right font-mono whitespace-nowrap">${v == null ? '<span class="font-sans text-sm opacity-60">нет данных</span>' : inr(Math.round(v))}</td></tr>`;
    const раскрыт = box.querySelector('details')?.open;
    box.innerHTML = `<details class="bg-base-100 rounded-2xl shadow-sm px-4 py-3" ${раскрыт ? 'open' : ''}>
        <summary class="cursor-pointer font-medium">Поддержание ШРСК: расходы на гостей без события, ${inr(Math.round(свет) + Math.round(ремонт))}${безСчёта.length ? ' <span class="text-warning">⚠ не полностью</span>' : ''}</summary>
        <div class="text-sm text-gray-600 my-2">Считается так же, как у ретритов: за занятые ночи. Это расчёт, а не проводка; гостю не начисляется. Входят только те, кто платил за себя. <a href="maintenance.html#help" class="link">Как считается</a></div>
        ${безСчёта.length ? `<div class="text-xs text-warning mb-1">⚠ Нет счёта за свет: ${безСчёта.map(имя).join(', ')} — электричество за это время не посчитано (это не ноль)</div>` : ''}
        <table class="table table-sm"><tbody>
            ${строка('Электричество', безСчёта.length === месяцы.length ? null : свет, 'свет за их номера и дни')}
            ${строка('Обслуживание', сРемонтом.length ? ремонт : null, !сРемонтом.length ? 'считается с 27.11.2026'
                : `${ставка ? `${inr(round2(Number(ставка)))} за номер в сутки × ${round2(ночи)} ноч.; ` : ''}${итоговая ? 'сумма окончательная' : 'доля корректируется до 31 декабря'}`)}
            <tr class="font-semibold border-t-2 border-base-300"><td>Всего за период</td><td class="text-right font-mono whitespace-nowrap">${inr(Math.round(свет) + Math.round(ремонт))}</td></tr>
        </tbody></table></details>`;
}

// Состояние визита: не начислено (приехал, а денег не спросили) / предстоит / долг / аванс / оплачено.
// Долг и аванс — по гостю в целом, не по визиту: платежи не привязаны к визиту
function состояние(v) {
    if (v.no_charge_reason && !(Number(v.charged) > 0)) return 'free';
    if (!(Number(v.charged) > 0)) return v.check_in > DateUtils.toISO(new Date()) ? 'upcoming' : 'uncharged';
    if (недоначислено(v)) return 'uncharged';
    const net = Number(v.balance?.net) || 0;
    return net > 0.005 ? 'debt' : net < -0.005 ? 'advance' : 'paid';
}

// Начислено за промежуток (737): съеденные дни после «начислено по» ещё не начислены
function недоначислено(v) {
    if (!v.charged_to || !v.check_out) return false;
    const сегодня = DateUtils.toISO(new Date());
    return v.charged_to < (v.check_out < сегодня ? v.check_out : сегодня);
}

const меткаКатегории = v => v.category === 'visiting_volunteer'
    ? ' <span class="badge badge-info badge-outline badge-xs" title="Живёт не у нас, за прасад платит сам">приходящий волонтёр</span>' : '';

// Кружок в цвет категории, как в шахматке: номер по порядку, у одного гостя — инициалы (ВГ 30.12.2026)
let порядок = new Map();   // resident_id → номер в списке окна
let категории = null;
async function загрузитьКатегории() {
    if (категории) return;
    const { data } = await Layout.db.from('resident_categories').select('slug, name_ru, color');
    if (data) категории = new Map(data.map(c => [c.slug, c]));
}
// Бронь на одного, имён остальных ещё нет (ВГ 30.12.2026): имя брони остаётся, у мест без карточки — «гость 2», «гость 3».
// У самого человека карточка есть — он первый и без номера
function пронумеровать(list) {
    const по = new Map();
    for (const v of list) { const k = [v.name, v.check_in, v.check_out].join('|'); по.set(k, [...(по.get(k) || []), v]); }
    for (const vv of по.values()) if (vv.length > 1) {
        let n = vv.filter(v => v.vaishnava_id).length;
        vv.filter(v => !v.vaishnava_id).sort((a, b) => (parseInt(a.room) || 0) - (parseInt(b.room) || 0) || a.resident_id.localeCompare(b.resident_id))
            .forEach(v => { v.гость = ++n; });
    }
    return list;
}
const имяГостя = v => `${v.name || ''}${v.гость ? `, гость ${v.гость}` : ''}`;
function кружок(v) {
    const к = категории?.get(v.category), имя = String(v.name || '').trim().split(/\s+/).slice(0, 2).map(x => x.match(/\p{L}/u)?.[0] || '').join('').toUpperCase();
    return `<span class="w-8 h-8 text-sm sm:w-10 sm:h-10 sm:text-base rounded-full shrink-0 inline-flex items-center justify-center font-semibold text-white" style="background:${Utils.isValidColor(к?.color) ? к.color : '#6b7280'}" title="${e(к?.name_ru || '')}" aria-hidden="true">${порядок.size > 1 && порядок.get(v.resident_id) || e(имя || '?')}</span>`;
}

// Одна строка — один визит; должники и авансы без визита в этом периоде — тоже строкой,
// чтобы долг прошлых месяцев не потерялся. Сверху — кому не начислено, потом долги (ВГ 28.12)
const ПОРЯДОК = { uncharged: 0, debt: 1, advance: 2, upcoming: 3, paid: 4, free: 5 };
// Не рассчитались, а время вышло или выходит: уезжают сегодня → уже уехали → уезжают завтра (ВГ 29.12.2026)
const СРОКИ = ['Уезжают сегодня, не рассчитались', 'Уже уехали, не рассчитались', 'Уезжают завтра, не рассчитались', 'Остальные'];
function срок(x) {
    const до = x.v?.check_out, сегодня = DateUtils.toISO(new Date());
    if (!до || (x.st !== 'uncharged' && x.st !== 'debt')) return 3;
    return до === сегодня ? 0 : до < сегодня ? 1 : до === сдвиг(сегодня, 1) ? 2 : 3;
}
function строкиСписка() {
    const все = gv.list.map(v => ({ v, id: v.vaishnava_id, name: имяГостя(v), st: состояние(v), net: Number(v.balance?.net) || 0, cur: v.balance?.currency || 'INR', g: gv.группы.get(v.resident_id) }));
    const есть = new Set(gv.list.map(v => v.vaishnava_id));
    const прежние = FinParticipants.list().filter(p => !есть.has(p.participant_id) && Math.abs(Number(p.balance?.net) || 0) > 0.005)
        .map(p => ({ v: null, id: p.participant_id, name: p.name, st: Number(p.balance.net) > 0 ? 'debt' : 'advance', net: Number(p.balance.net), cur: p.balance.currency || 'INR' }));
    return [...все, ...прежние];
}
function renderVisitList() {
    const body = document.getElementById('gvBody');
    const q = (document.getElementById('gvSearch')?.value || '').trim().toLowerCase();
    const все = строкиСписка(), админ = window.hasPermission?.('fin_admin');
    const людей = st => new Set(все.filter(x => x.st === st).map(x => x.id)).size;
    const пропущено = все.filter(x => x.st === 'uncharged').length, должников = людей('debt'), авансов = людей('advance');
    const чип = (k, текст) => `<button type="button" class="btn btn-sm h-10 ${gv.filter === k ? 'btn-neutral' : 'btn-ghost'}" aria-pressed="${gv.filter === k}" data-gv-filter="${k}">${текст}</button>`;
    document.getElementById('gvSummary').innerHTML = чип('all', `Все ${все.length}`) + чип('uncharged', `${пропущено ? '⚠ ' : ''}Не начислено ${пропущено}`)
        + чип('debt', `Должны ${должников}`) + (авансов ? чип('advance', `Предоплата и лишнее ${авансов}`) : '') + чип('paid', 'Оплачено');
    // общие суммы — по людям: у одного гостя может быть несколько визитов
    const люди = [...new Map(все.filter(x => x.id && Math.abs(x.net) > 0.005).map(x => [x.id, x])).values()];
    const итого = знак => { const m = {}; люди.filter(x => x.net * знак > 0).forEach(x => { m[x.cur] = round2((m[x.cur] || 0) + Math.abs(x.net)); });
        return Object.entries(m).map(([c, v]) => FinUtils.fmtMoney(v, c)).join(' + '); };
    document.getElementById('gvTotals').innerHTML = `<span>Долги: <b>${итого(1) || 'нет'}</b></span>${итого(-1) ? `<span>Предоплата и лишнее: <b>${итого(-1)}</b></span>` : ''}`;
    const список = все.filter(x => (gv.filter === 'all' || x.st === gv.filter || (gv.filter === 'paid' && x.st === 'free'))
        && (!q || `${x.name || ''} ${FinUtils.plainName(x.id, x.name)} ${x.g?.name || ''}`.toLowerCase().includes(q) || String(x.v?.room || '').toLowerCase() === q));
    // люди одной группы рядом: место группы — по самому срочному из неё, главный первым
    const место = new Map();
    список.forEach(x => { const k = x.g?.group_id || x, м = место.get(k), п = ПОРЯДОК[x.st], d = x.v?.check_in || '', с = срок(x);
        место.set(k, м ? { с: Math.min(м.с, с), п: Math.min(м.п, п), d: м.d > d ? м.d : d } : { с, п, d }); });
    const раздел = x => место.get(x.g?.group_id || x).с;
    const главный = x => !!x.g?.members.find(m => (m.participant_id || m.resident_id) === ключЧеловека(x.v))?.is_payer;
    список.sort((a, b) => { const ka = a.g?.group_id || a, kb = b.g?.group_id || b, ма = место.get(ka), мб = место.get(kb);
        return ма.с - мб.с || ма.п - мб.п || мб.d.localeCompare(ма.d) || (ka === kb ? главный(b) - главный(a) : (a.g?.group_id || '').localeCompare(b.g?.group_id || ''))
            || (a.name || '').localeCompare(b.name || '', 'ru'); });
    const итог = x => {
        const v = x.v, сумма = FinUtils.fmtMoney(Math.abs(x.net), x.cur);
        const знак = (cls, текст, title = '') => `<span class="font-medium ${cls}" title="${e(title)}">${текст}</span>`;
        if (x.st === 'uncharged') return знак('text-amber-800', `⚠ ${Number(v.charged) > 0 ? `Начислено по ${дата(v.charged_to)}` : 'Не начислено'}`);
        if (x.st === 'upcoming') return знак('text-gray-600', 'Предстоит');
        if (x.st === 'free') return знак('text-gray-600', `Без оплаты · ${e(v.no_charge_reason)}`);
        if (x.st === 'debt') return знак('text-error', `Долг ${сумма}`, 'По гостю за все визиты');
        if (x.st === 'advance') return знак('text-green-800', `${FinParticipants.balanceWord(FinParticipants.list().find(p => p.participant_id === x.id)?.balance || (v && { general_charged: v.charged }))} ${сумма}`, 'По гостю за все визиты');
        return знак('text-green-800', `${FinUtils.ICONS.check} Оплачено`);
    };
    const группой = x => {
        if (!x.g) return '';
        const платит = x.g.members.find(m => m.is_payer);
        return `<div class="text-sm text-gray-600"><b>${e(x.g.label)}</b>${x.g.name ? ` ${e(x.g.name)}` : ''}: ${главный(x) ? `главный, платит за ${x.g.members.length} чел.` : `платит ${e(платит?.name || '—')}`}</div>`;
    };
    // заголовки — только когда есть срочные; считаем тех, кто сам не рассчитался, а не всю их группу
    const срочные = [0, 1, 2].map(i => список.filter(x => срок(x) === i).length), естьСрочные = срочные.some(Boolean);
    const заголовок = (x, i) => !естьСрочные || (i && раздел(список[i - 1]) === раздел(x)) ? '' : (с => `<h3 class="px-4 py-2 font-semibold ${с === 3 ? 'bg-base-200' : 'bg-amber-50 text-amber-900'}">${с === 3 ? '' : '⚠ '}${СРОКИ[с]}${с === 3 ? '' : `: ${срочные[с]}`}</h3>`)(раздел(x));
    body.innerHTML = список.map((x, i) => {
        const v = x.v, rid = v?.resident_id || '', ночей = v?.check_out ? днейМежду(v.check_in, v.check_out) : null;
        const обыч = (н => н ? ` <span class="text-base font-normal text-gray-600">(${e(н)})</span>` : '')(FinUtils.plainName(x.id, x.name));
        const начислить = x.st === 'uncharged' || x.st === 'upcoming', дело = админ && (начислить || x.st === 'debt');
        const кнопка = !админ && !x.id ? '' : `<button type="button" class="btn btn-sm h-10 w-full ${!дело ? 'btn-ghost' : x.st === 'upcoming' ? 'btn-outline bg-base-100' : 'btn-primary'}" data-gv-go="${rid}" data-pid="${x.id || ''}" data-st="${x.st}">${
            !дело ? 'Открыть' : начислить ? 'Начислить' : 'Принять оплату'}</button>`;
        return `${заголовок(x, i)}<div class="grid sm:grid-cols-2 lg:grid-cols-[15rem_1fr_13rem_11rem] items-center gap-x-4 gap-y-2 px-4 py-3">
            <div class="min-w-0">${x.id ? `<button type="button" class="font-semibold text-lg leading-tight text-left hover:underline" data-gv-card="${x.id}" data-rid="${rid}" title="Счёт и платежи">${e(x.name)}${обыч}</button>` : `<span class="font-semibold text-lg leading-tight">${e(x.name)}</span>`}
                ${v ? меткаКатегории(v) : ''}${v && !x.id ? ' <span class="badge badge-ghost badge-sm" title="В шахматке только имя — карточку привяжем при начислении">без карточки</span>' : ''}${группой(x)}</div>
            <div>${v ? `${v.room ? `<b>№${e(String(v.room))}</b> · ` : ''}${период(v)}
                <div class="text-sm text-gray-600">${[v.room ? e(v.building || '') : 'Самостоятельно', ночей !== null ? ночи(ночей) : ''].filter(Boolean).join(', ')}</div>` : '<span class="text-gray-600">Не из этого периода</span>'}</div>
            <div>${итог(x)}${Number(v?.charged) > 0 ? `<div class="text-sm text-gray-600">начислено ${FinUtils.fmtMoney(v.charged, v.charge_currency || 'INR')}</div>` : ''}</div>
            ${кнопка}</div>`;
    }).join('') || `<div class="text-center py-8">${gv.list.length ? 'Никого не нашли' : 'Гостей без события за период нет'}</div>`;
}

// «26 дек — 29 дек 2026»: год один раз, если он общий
const период = v => `${v.check_out?.slice(0, 4) === v.check_in.slice(0, 4) ? дата(v.check_in).replace(/\s*\d{4}$/, '') : дата(v.check_in)} — ${v.check_out ? дата(v.check_out) : '…'}`;
const сдвиг = (iso, n) => { const d = DateUtils.parseDate(iso); d.setDate(d.getDate() + n); return DateUtils.toISO(d); };
const пересекаются = (a, b) => a.check_in <= (b.check_out || b.check_in) && (a.check_out || a.check_in) >= b.check_in;

// Визиты остальных из группы «платят вместе» на те же дни
async function визитыГруппы(v) {
    const { data: люди } = await Layout.db.rpc('fin_pay_group_get', { p_ids: [v.vaishnava_id], p_residents: [] });
    if (!люди?.length) return [];
    const { data } = await Layout.db.rpc('fin_list_no_event_visits', { p_from: v.check_in, p_to: v.check_out || v.check_in });
    return (data || []).filter(x => x.resident_id !== v.resident_id && люди.some(m => (m.participant_id || m.resident_id) === ключЧеловека(x)));
}

// Счёт гостя — в новом окне; без прав администратора финансов — прежняя карточка, только посмотреть
const счётГостя = pid => window.hasPermission?.('fin_admin') ? FinPay.open([pid], { счёт: true }) : FinParticipants.openCardById(pid);

// Визит: не начислено — окно начисления, долг — окно оплаты, оплачено — карточка гостя
async function openVisit(rid, known, extra = {}) {
    let v = known || gv.list.find(x => x.resident_id === rid);
    if (!v) {
        const { data } = await Layout.db.from('residents').select('check_in, check_out').eq('id', rid).maybeSingle();
        if (!data) { Layout.showNotification('Визит не найден', 'error'); return; }
        const { data: список } = await Layout.db.rpc('fin_list_no_event_visits',
            { p_from: data.check_in, p_to: data.check_out || data.check_in });
        v = (список || []).find(x => x.resident_id === rid);
        if (!v) { Layout.showNotification('Это не гость без события — оплата через его ретрит', 'warning'); return; }
    }
    // уже начислено и прав на начисление нет — сразу карточка (приём оплаты)
    if (!window.hasPermission?.('fin_admin')) {
        if (Number(v.charged) > 0 && v.vaishnava_id) { FinParticipants.openCardById(v.vaishnava_id); return; }
        Layout.showNotification('Начисляет администратор финансов', 'warning'); return;
    }
    // Сразу нужное окно (ВГ 28.12): не начислено — начисление, долг — оплата, оплачено — карточка.
    // Человек из группы открывает всю группу; кому-то в ней не начислено — сначала начисление
    const st = состояние(v);
    if (!extra.edit && v.vaishnava_id && st !== 'uncharged' && st !== 'upcoming' && st !== 'free') {
        const группаДолжна = (await визитыГруппы(v)).map(состояние);
        if (!группаДолжна.includes('uncharged')) {
            if (st === 'debt' || группаДолжна.includes('debt')) await FinPay.open([v.vaishnava_id]);
            else await FinPay.open([v.vaishnava_id], { счёт: true });
            return;
        }
    }
    await open({ rid: v.resident_id, from: v.check_in, to: v.check_out || v.check_in, ...extra });
}

// ==================== ОКНО НАЧИСЛЕНИЯ ====================
// «Платят вместе» (1005): посчитали нескольких, гость ушёл и вернулся — открываем любого,
// и вся группа снова отмечена. Сумм и начислений связка не меняет
let группа = [];          // кто уже сохранён вместе с отмеченными
let вместе = true;        // false — «каждый платит отдельно»
const ключЧеловека = v => v.vaishnava_id || v.resident_id;
const изГруппы = v => группа.find(m => (m.participant_id || m.resident_id) === ключЧеловека(v));
async function отметитьГруппу(v, шире) {
    if (послеЗаписи || изГруппы(v)) return;
    const { data, error } = await Layout.db.rpc('fin_pay_group_get',
        { p_ids: v.vaishnava_id ? [v.vaishnava_id] : [], p_residents: [v.resident_id] });
    if (error) { Layout.handleError(error, 'Кто платит вместе'); return; }
    if (!data?.length) return;
    группа = [...группа, ...data];
    const нет = () => data.filter(m => !visits.some(x => изГруппы(x) === m));
    // у остальных могут быть другие даты — расширяем период, чтобы никто не потерялся
    if (шире && нет().length) {
        document.getElementById('gcFrom').value = сдвиг(v.check_in, -14);
        document.getElementById('gcTo').value = сдвиг(v.check_out || v.check_in, 14);
        await loadVisits();
    }
    const было = selected.size;
    for (const m of data) {
        const его = visits.filter(x => изГруппы(x) === m);
        if (!его.length || ключЧеловека(v) === (m.participant_id || m.resident_id)) continue;
        const рядом = его.filter(x => пересекаются(x, v));
        for (const x of рядом.length ? рядом : его.slice(0, 1)) if (!selected.has(x.resident_id)) await отметить(x.resident_id, true);
    }
    группа.forEach(m => { m.отмечен = m.отмечен || visits.some(x => selected.has(x.resident_id) && изГруппы(x) === m); });
    const мимо = нет();
    if (selected.size > было) Layout.showNotification('Отмечены все, кто платит вместе', 'info');
    if (мимо.length) Layout.showNotification(`Из этой группы нет в списке на эти даты: ${мимо.map(m => m.name || 'без имени').join(', ')}`, 'warning');
}
async function сохранитьГруппу(доп = {}) {
    const люди = [...selected].map(rid => visits.find(v => v.resident_id === rid) || forms[rid].v);
    const есть = new Set(люди.map(ключЧеловека));
    const остались = группа.filter(m => !есть.has(m.participant_id || m.resident_id));
    if (люди.length < 2 && !группа.length) return true;
    let убрать = [];
    const сняты = остались.filter(m => m.отмечен);
    if (!доп.split && сняты.length) {
        const имена = сняты.map(m => m.name || 'без имени').join(', ');
        if (confirm(`Вывести из группы: ${имена}? Дальше платит отдельно.\nОтмена — останется в группе, просто сейчас не считаем`)) убрать = сняты;
    }
    const дальше = остались.filter(m => !убрать.includes(m));
    const res = await FinUtils.rpc('fin_pay_group_save', {
        members: [...new Set([...люди.map(v => v.vaishnava_id), ...дальше.map(m => m.participant_id)].filter(Boolean))],
        residents: [...new Set([...люди.filter(v => !v.vaishnava_id).map(v => v.resident_id), ...дальше.map(m => m.resident_id)].filter(Boolean))],
        remove: убрать.map(m => m.participant_id || m.resident_id),
        payer_id: (m => m ? m.participant_id || m.resident_id : ключЧеловека(люди[0]))(группа.find(m => m.is_payer && !убрать.includes(m))), ...доп });
    if (!res?.ok) { FinUtils.handleResult(res); return false; }
    const платит = группа.find(m => m.is_payer && !убрать.includes(m));
    группа = доп.split ? [] : [...люди.map(v => изГруппы(v) || { participant_id: v.vaishnava_id, resident_id: v.vaishnava_id ? null : v.resident_id, name: v.name }), ...дальше];
    if (!доп.split && !платит && группа[0]) группа[0].is_payer = true;
    группа.forEach(m => { m.отмечен = есть.has(m.participant_id || m.resident_id); });
    return true;
}
// Отметили нескольких — кто платит, спрашиваем отдельно: соседи могут платить каждый за себя (ВГ 29.12.2026).
// Пока не ответили, в базу ничего не пишем
const новыеВРасчёте = () => { const l = [...selected].map(rid => forms[rid]?.v).filter(v => v && !изГруппы(v)); return [...new Map(l.map(v => [ключЧеловека(v), v])).values()]; };
const спросить = () => вместе && !послеЗаписи && !pickerOpen && !!новыеВРасчёте().length && new Set([...selected].map(rid => ключЧеловека(forms[rid]?.v || {}))).size > 1;
function ктоПлатитHtml() {
    if (!спросить()) return '';
    const кн = (v, т, осн) => `<button type="button" class="btn btn-sm h-10 ${осн ? 'btn-primary' : 'bg-base-100 border-gray-300'}" data-gc-who="${v}">${т}</button>`;
    return `<div class="rounded-xl bg-amber-50 border border-amber-300 px-3 py-3 mb-3" id="gcWho"><div class="font-medium">${группа.length ? `Платят вместе с группой: ${новыеВРасчёте().map(v => e(v.name || 'без имени')).join(', ')}?` : 'Как платят?'}</div>
        <div class="flex flex-wrap gap-2 mt-2">${кн('together', 'Платят вместе', true)}${группа.length ? кн('out', 'Нет, начислю отдельно') : кн('each', 'Каждый за себя', true)}</div></div>`;
}
async function ктоПлатит(как) {
    if (как === 'together') { await платятВместе(true); return; }
    if (как === 'each') вместе = false;
    else for (const v of новыеВРасчёте()) for (const rid of [...selected].filter(x => ключЧеловека(forms[x].v) === ключЧеловека(v))) { selected.delete(rid); delete forms[rid]; }
    await загрузитьПитание();
    renderVisits();
    renderForms();
}
// «Готово — к расчёту»
async function готово() {
    await загрузитьПитание();
    collapsePicker();
    renderForms();
}
async function платятВместе(да) {
    if (!да && !confirm('Разбить группу? Каждый будет платить отдельно. Начисления и уже внесённые деньги не изменятся')) return;
    if (!await сохранитьГруппу(да ? {} : { split: true })) return;
    вместе = да;
    await загрузитьПитание();
    renderForms();
}

// Главный — кто платит за группу; откроют любого, а оплата будет его
const ктоГлавный = () => { const m = группа.find(x => x.is_payer) || группа[0]; return m && (m.participant_id || m.resident_id); };
async function назначитьГлавного(id) {
    if (!await сохранитьГруппу({ payer_id: id })) { renderForms(); return; }
    группа.forEach(m => { m.is_payer = (m.participant_id || m.resident_id) === id; });
    await загрузитьПитание();
    renderForms();
}
// × у гостя: из этого расчёта уходит и дальше платит отдельно
async function убратьГостя(rid) {
    const id = ключЧеловека(forms[rid].v);
    if (изГруппы(forms[rid].v) && вместе && !послеЗаписи) { await вывестиИзГруппы(id); return; }
    selected.delete(rid);
    delete forms[rid];
    renderVisits();
    renderForms();
}
async function вывестиИзГруппы(id) {
    const имя = группа.find(m => (m.participant_id || m.resident_id) === id)?.name || 'Гость';
    const было = группа;
    группа = группа.filter(m => (m.participant_id || m.resident_id) !== id);
    const места = [...selected].filter(rid => ключЧеловека(forms[rid].v) === id);
    места.forEach(rid => selected.delete(rid));
    if (!await сохранитьГруппу({ remove: [id] })) { группа = было; места.forEach(rid => selected.add(rid)); return; }
    if (группа.length < 2) группа = [];
    места.forEach(rid => { delete forms[rid]; });
    await загрузитьПитание();
    Layout.showNotification(`${имя} платит отдельно. Начисленное и внесённое раньше не изменилось`, 'info');
    renderVisits();
    renderForms();
}
const группаHtml = () => {
    const люди = new Map([...группа.map(m => [m.participant_id || m.resident_id, m.name]), ...[...selected].map(rid => [ключЧеловека(forms[rid]?.v || {}), forms[rid] && имяГостя(forms[rid].v)])]);
    if (послеЗаписи || люди.size < 2 || pickerOpen || спросить()) return '';
    if (!вместе) return `<div class="rounded-xl bg-base-200 px-3 py-2 mb-2 flex flex-wrap items-center gap-2"><span>Каждый платит отдельно</span><button type="button" class="btn btn-ghost btn-sm" data-gc-together="1">Платят вместе</button></div>`;
    const вСписке = new Set([...selected].map(rid => ключЧеловека(forms[rid].v))), главный = ктоГлавный();
    const ещё = [...люди].filter(([id]) => !вСписке.has(id));
    return `<div class="rounded-xl bg-base-200 px-3 py-2 mb-2">
        <div class="flex flex-wrap items-center gap-2">
            <label class="contents sm:flex sm:flex-wrap sm:items-center sm:gap-2"><span class="w-full sm:w-auto">Платят вместе (${люди.size}), деньги даёт</span> <select class="select select-bordered select-sm max-w-[220px]" data-gc-lead="1">${[...люди].map(([id, n]) => `<option value="${id}" ${id === главный ? 'selected' : ''}>${e(n || 'без имени')}</option>`).join('')}</select></label>
            <button type="button" class="btn btn-ghost btn-sm" data-gc-together="0">Разбить группу</button></div>
        ${ещё.length ? `<div class="flex flex-wrap items-center gap-2 text-amber-800 mt-1">⚠ В группе, но сейчас не считаем: ${ещё.map(([id, n]) => `<button type="button" class="btn btn-sm bg-base-100" data-gc-out="${id}" title="Вывести: платит отдельно" aria-label="Вывести из группы: ${e(n || 'без имени')}">${e(n || 'без имени')} ${svg(ЗНАК.крест, 'w-4 h-4')}</button>`).join('')}</div>` : ''}</div>`;
};

// Соседи по номеру, которым ещё не начислено: предлагаем, сами не отмечаются (ВГ 01.12, 28.12)
const соседиБезНачисления = () => послеЗаписи ? [] : visits.filter(x => x.room_id && !selected.has(x.resident_id) && !(Number(x.charged) > 0) && !x.no_charge_reason
    && [...selected].some(rid => forms[rid] && !forms[rid].payOnly && forms[rid].v.room_id === x.room_id && пересекаются(x, forms[rid].v)))
    .sort((a, b) => (a.гость || 0) - (b.гость || 0));
function соседиHtml() {
    const l = соседиБезНачисления();
    if (!l.length) return '';
    const сколько = l.length === 1 ? 'один гость' : ({ 2: 'двое', 3: 'трое', 4: 'четверо' }[l.length] || `${l.length} чел.`);
    return `<div class="rounded-xl bg-amber-50 border border-amber-300 px-3 py-3 mb-3"><div class="font-medium">${new Set(l.map(x => x.room_id)).size > 1 ? 'В этих номерах' : 'В этом номере'} ещё ${сколько}. Начислить ${l.length === 1 ? 'и ему' : 'им'} тоже?</div>
        <div class="flex flex-wrap gap-2 mt-2">${l.map(x => `<button type="button" class="btn btn-sm bg-base-100 border-gray-300 h-auto min-h-8 py-1" data-gc-plus="${x.resident_id}">+ ${e(имяГостя(x))}</button>`).join('')}
        ${l.length > 1 ? '<button type="button" class="btn btn-sm btn-primary" data-gc-plus="all">Отметить всех</button>' : ''}</div></div>`;
}
async function добавитьСоседей(кого) {
    for (const rid of кого === 'all' ? соседиБезНачисления().map(x => x.resident_id) : [кого]) await toggleVisit(rid);
    await загрузитьПитание();
    renderForms();
}

let послеЗаписи = null;   // из окна оплаты: записали — вернуться туда, а не в карточку
async function open(opts = {}) {
    if (!await loadTariff()) return;
    if (!tariff) { Layout.showNotification('Сначала заведите тарифы: «Управление → Тарифы»', 'warning'); return; }
    selected = new Set();
    forms = {};
    roomPayer = {};
    clearTimeout(ui.timer);
    ui = новыйВид();
    pickerOpen = true;
    послеЗаписи = opts.onDone || null;
    группа = [];
    питГр = null;
    вместе = true;
    const сегодня = new Date();
    const с = new Date(сегодня); с.setDate(с.getDate() - 21);
    const по = new Date(сегодня); по.setDate(по.getDate() + 7);
    document.getElementById('gcFrom').value = opts.from || DateUtils.toISO(с);
    document.getElementById('gcTo').value = opts.to || DateUtils.toISO(по);
    document.getElementById('gcForms').innerHTML = '';
    // фильтры прошлого раза не переносим — список всех гостей периода
    for (const id of ['gcBuilding', 'gcRoom', 'gcSearch']) document.getElementById(id).value = '';
    renderTotal();
    document.getElementById('guestChargeModal').showModal();
    await loadVisits();
    // Из карточки гостя — сразу его визиты без начислений
    if (opts.pid) {
        const свои = visits.filter(v => v.vaishnava_id === opts.pid);
        const новые = свои.filter(v => Number(v.charged) === 0);
        for (const v of (новые.length ? новые : свои.slice(0, 1))) await отметить(v.resident_id, true);
        if (свои.length) await отметитьГруппу(новые[0] || свои[0], true);
    }
    // Из списка визитов или шахматки — этот визит
    if (opts.rid && visits.some(v => v.resident_id === opts.rid)) {
        await отметить(opts.rid, true);
        if (!opts.edit) await отметитьГруппу(visits.find(v => v.resident_id === opts.rid), true);
    }
    if (opts.rids) for (const rid of opts.rids) if (visits.some(v => v.resident_id === rid)) await отметить(rid, true);
    if (selected.size) await загрузитьПитание();
    // гость известен — сразу расчёт (ВГ 28.12); других добавляют подсказкой о соседях или списком
    if (selected.size) { collapsePicker(); renderForms(); }
    // карандаш у начисления — сразу правка визита, а не «уже начислено → к оплате»
    if (opts.edit && forms[opts.rid]) { forms[opts.rid].payOnly = false; collapsePicker(); renderForms(); }
    // «Исправить начисление» из оплаты: один гость или все сразу, каждый — «было → стало»
    if (opts.rids) {
        [...selected].forEach(rid => { forms[rid].payOnly = false; });
        if (selected.size) { collapsePicker(); renderForms(); }
    }
}

async function loadVisits() {
    const body = document.getElementById('gcVisits');
    body.innerHTML = `<tr><td colspan="6" class="text-center py-4"><span class="loading loading-spinner loading-sm"></span></td></tr>`;
    const { data, error } = await Layout.db.rpc('fin_list_no_event_visits', {
        p_from: document.getElementById('gcFrom').value, p_to: document.getElementById('gcTo').value });
    if (error) { Layout.handleError(error, 'Визиты'); return; }
    visits = пронумеровать(data || []);
    // Корпуса из визитов периода; «Гостевой дом» первым — гости без события живут в основном там
    const sel = document.getElementById('gcBuilding');
    const был = sel.value;
    const корпуса = [...new Map(visits.filter(v => v.building_id).map(v => [v.building_id, v.building])).entries()]
        .sort((a, b) => (b[1] === 'Гостевой дом') - (a[1] === 'Гостевой дом') || (a[1] || '').localeCompare(b[1] || '', 'ru'));
    sel.innerHTML = `<option value="">Все корпуса</option>` + корпуса.map(([id, n]) => `<option value="${id}">${e(n || '—')}</option>`).join('');
    sel.value = корпуса.some(([id]) => id === был) ? был : '';
    renderVisits();
}

function renderPicker() {
    // список с галочками — отдельный шаг: пока он открыт, расчёта и «Начислить» нет
    const выбор = pickerOpen || !selected.size;
    const скрыть = (id, да) => document.getElementById(id).classList.toggle('hidden', да);
    скрыть('gcPicker', !выбор);
    скрыть('gcForms', выбор);
    скрыть('gcSave', выбор);
    скрыть('gcPickerDone', !выбор || !selected.size);
    if (выбор) скрыть('gcOnly', true);
    // списку нужна ширина, расчёту — нет
    const окно = document.querySelector('#guestChargeModal .modal-box');
    окно.classList.toggle('max-w-5xl', выбор);
    окно.classList.toggle('max-w-3xl', !выбор);
}

function collapsePicker() { pickerOpen = false; renderPicker(); renderTotal(); }
function expandPicker() { pickerOpen = true; renderPicker(); renderTotal(); }

function renderVisits() {
    renderPicker();
    const body = document.getElementById('gcVisits');
    const q = (document.getElementById('gcSearch').value || '').trim().toLowerCase();
    const корпус = document.getElementById('gcBuilding').value;
    const комн = (document.getElementById('gcRoom').value || '').trim().toLowerCase();
    // отмеченные видны всегда, даже если не подходят под фильтр
    const list = visits.filter(v => selected.has(v.resident_id) || (
        (!q || (v.name || '').toLowerCase().includes(q))
        && (!корпус || v.building_id === корпус)
        && (!комн || String(v.room || '').toLowerCase() === комн)))
        .sort((a, b) => (b.building === 'Гостевой дом') - (a.building === 'Гостевой дом')
            || (a.building || '').localeCompare(b.building || '', 'ru')
            || (parseInt(a.room) || 0) - (parseInt(b.room) || 0)
            || b.check_in.localeCompare(a.check_in));
    body.innerHTML = list.map(v => {
        const ночей = v.check_out ? днейМежду(v.check_in, v.check_out) : '—';
        const начислено = Number(v.charged) > 0
            ? `<span class="badge badge-ghost badge-sm whitespace-nowrap" title="Уже есть начисления по этому визиту">начислено ${FinUtils.fmtMoney(v.charged, v.charge_currency || 'INR')}${v.charged_to ? ` по ${дата(v.charged_to)}` : ''}</span>`
            : v.no_charge_reason ? `<span class="badge badge-ghost badge-sm whitespace-nowrap" title="${e(v.no_charge_reason)}">без оплаты</span>` : '';
        return `<tr class="cursor-pointer hover:bg-base-200 ${selected.has(v.resident_id) ? 'bg-primary/5' : ''}" data-gc-visit="${v.resident_id}">
            <td><input type="checkbox" class="checkbox checkbox-sm" ${selected.has(v.resident_id) ? 'checked' : ''} tabindex="-1"></td>
            <td class="font-medium">${e(имяГостя(v))}${меткаКатегории(v)}${v.vaishnava_id ? '' : !v.guest_name && v.booking_name
                ? ' <span class="badge badge-info badge-xs" title="Место из брони группы — имя человека впишете при начислении">место брони</span>'
                : ' <span class="badge badge-warning badge-xs" title="В шахматке только имя — при начислении привяжем к карточке">без карточки</span>'}</td>
            <td class="whitespace-nowrap">${v.room ? `${e(v.building || '')} №${e(String(v.room))}` : '<span class="opacity-50">без номера</span>'}</td>
            <td class="whitespace-nowrap">${дата(v.check_in)} — ${v.check_out ? дата(v.check_out) : '…'}</td>
            <td class="text-right">${ночей}</td>
            <td class="text-right">${начислено}</td>
        </tr>`;
    }).join('') || `<tr><td colspan="6" class="text-center py-4 opacity-60">Гостей без события за период нет</td></tr>`;
}

// Выбор визита. Соседи по номеру сами не отмечаются (ВГ 01.12: «начисляю одному, а выдаёт
// двоих») — их видно в списке того же номера, отмечают вручную
async function toggleVisit(rid) {
    await отметить(rid);
    const v = selected.has(rid) && visits.find(x => x.resident_id === rid);
    if (v && вместе) await отметитьГруппу(v);
}
async function отметить(rid, on) {
    const v = visits.find(x => x.resident_id === rid);
    if (!v) return;
    if (on === undefined) on = !selected.has(rid);
    if (!on) {
        selected.delete(rid);
        delete forms[rid];
    } else {
        selected.add(rid);
        await initForm(v);
    }
    renderVisits();
    renderForms();
}


async function initForm(v) {
    if (forms[v.resident_id]) return;
    const тип = типНомера(v);
    const f = {
        v,
        // самостоятельное проживание (без номера) — за жильё не начисляем, только питание
        nights: !v.room_id ? 0 : v.check_out ? Math.max(днейМежду(v.check_in, v.check_out), 0) : 1,
        // цена номера — по зданию и вместимости, как в прайсе ретритов; не задана — вписать вручную
        roomType: тип,
        roomPrice: Number(тип?.price) || 0,
        extraBed: false,
        extraBedPrice: Number(tariff.extra_bed_price) || 0,
        // по умолчанию — койко-место: цена номера ÷ койки, к одиночкам можно подселить (ВГ, 01.10);
        // семья заняла номер целиком — ÷ число жильцов, подсказка рядом с делителем.
        // В шахматке «номер целиком» (724) — сразу ÷ жильцов своей брони: один платит весь номер
        people: v.whole_room ? Math.max(Number(v.booking_roommates) || 1, 1)
            : Math.max(Number(тип?.capacity) || Number(v.capacity) || 1, 1),
        bPrice: Number(tariff.breakfast_price),
        lPrice: Number(tariff.lunch_price),
        bPriceCalc: Number(tariff.breakfast_price),
        lPriceCalc: Number(tariff.lunch_price),
        meals: [],
        extraAmt: 0, extraDesc: '', comment: '',
        // «Без оплаты» (гость ашрама, за счёт ашрама, пожертвование) — визит не висит «не начислено»
        freeOn: !!v.no_charge_reason, freeReason: v.no_charge_reason || '',
        person: v.vaishnava_id ? { mode: 'linked', id: v.vaishnava_id } : { mode: 'new', candidates: null,
            np: { spiritual_name: v.guest_name || '', first_name: '', last_name: '', phone: v.guest_phone || '', email: v.guest_email || '' } }
    };
    // уже начислено полностью — только в оплату; «добавить начисление» раскроет расчёт
    f.payOnly = Number(v.charged) > 0 && !!v.vaishnava_id && !недоначислено(v);
    forms[v.resident_id] = f;
    // действующие начисления визита — для перерасчёта (даты/питание поменялись, ВГ 01.12)
    if (Number(v.charged) > 0) {
        const { data } = await Layout.db.from('fin_v_charges').select('id, kind, net_amount, currency_code, created_at, is_cancelled')
            .eq('resident_id', v.resident_id);
        f.old = (data || []).filter(x => !x.is_cancelled);
        // Правка начисленного — по цене питания, которая действовала тогда: новая общая цена
        // записанное не меняет (ВГ 29.12.2026). Отменённые тоже смотрим: каждая правка — отмена и новая запись
        const еда = (data || []).filter(x => x.kind === 'meals').map(x => x.created_at).sort()[0];
        const т = еда && tariffs.find(x => new Date(x.created_at) <= new Date(еда));   // список — от новых к старым
        if (т) {
            f.bPriceCalc = Number(т.breakfast_price);
            f.lPriceCalc = Number(т.lunch_price);
        }
    }
    // Договорённости места (731) и время выезда из шахматки — для доплаты за поздний выезд
    const [ag, { data: место }] = await Promise.all([FinAgreement.load([v.resident_id]),
        Layout.db.from('residents').select('departure_time, arrival_time, keep_arrival_meal, moved_from, move_keep_price').eq('id', v.resident_id).maybeSingle(), загрузитьКатегории()]);
    f.ag = ag[v.resident_id] || {};
    // Переезд «цена как в прежнем номере» (849): расчёт — по прежнему номеру; его договорённости уже перенесены
    if (место?.moved_from && место.move_keep_price && v.room_id) {
        const { data: пр } = await Layout.db.from('residents')
            .select('check_out, whole_room, rooms(number, capacity, building_id, buildings(name_ru))').eq('id', место.moved_from).maybeSingle();
        if (пр?.rooms) {
            const тип0 = типНомера({ capacity: пр.rooms.capacity, room: пр.rooms.number, building_id: пр.rooms.building_id });
            if (тип0) {
                f.roomType = тип0;
                f.roomPrice = Number(тип0.price) || 0;
                if (!v.whole_room) f.people = Math.max(Number(тип0.capacity) || Number(пр.rooms.capacity) || 1, 1);
            }
            f.movedNote = `Цена как в прежнем номере: ${пр.rooms.buildings?.name_ru || ''} №${пр.rooms.number} (переезд ${дата(пр.check_out)})`;
        }
    }
    f.peopleCalc = f.people;
    f.roomPriceCalc = f.roomPrice;
    применитьДоговорённости(f);
    f.depTime = место?.departure_time ? место.departure_time.slice(0, 5) : '';
    f.depTimeSaved = f.depTime;
    f.arrTime = место?.arrival_time ? место.arrival_time.slice(0, 5) : '';
    f.arrTimeSaved = f.arrTime;
    f.keepSaved = !!место?.keep_arrival_meal;
    await питаниеИзШахматки(f);
    if (!v.vaishnava_id) {
        const { data } = await Layout.db.rpc('fin_guest_person_candidates',
            { p_name: v.guest_name || '', p_phone: v.guest_phone || null, p_email: v.guest_email || null });
        f.person.candidates = data || [];
    }
}

// Питание — ровно то, что считает кухня: день заезда, выезда, ранний/поздний
async function питаниеИзШахматки(f) {
    const v = f.v;
    f.meals = []; f.base = []; f.mealsAll = []; f.baseAll = []; f.period = null; f.mealsOn = false;
    if (v.has_meals !== false && v.check_out) {
        // фильтр на сервере: за месяц у всех гостей больше 1000 строк — без него строки гостя обрезались
        const { data } = await Layout.db.rpc('eating_detail', { p_from: v.check_in, p_to: v.check_out })
            .eq('ref_id', v.resident_id);
        const дни = (data || []).sort((a, b) => a.d.localeCompare(b.d));
        f.meals = дни.map(r => ({ d: r.d, b: !!r.breakfast, l: !!r.lunch, ref: v.resident_id }));
        f.base = await базаПитания(f.meals);
        f.mealsAll = f.meals.map(m => ({ ...m }));
        f.baseAll = f.base.map(m => ({ ...m }));
        // Живёт не у нас (приходящий волонтёр, гость вне ашрама) — прасад начисляется
        // за промежуток (ВГ, 22.10): с дня после «начислено по» до сегодня, визит кончился — до выезда
        if (!v.room_id && f.meals.length) {
            const сегодня = DateUtils.toISO(new Date());
            const с = v.charged_to && v.charged_to >= v.check_in ? DateUtils.toISO(new Date(DateUtils.parseDate(v.charged_to).getTime() + 864e5)) : v.check_in;
            const по = с <= сегодня && сегодня < v.check_out ? сегодня : v.check_out;
            периодПитания(f, с > v.check_out ? v.check_in : с, по);
        }
    }
}

// ==================== ПИТАНИЕ ГРУППЫ: ПО ЛЮДЯМ / ПО ЗАЯВКЕ / САМИ (1007) ====================
// Режим отдельно не хранится: у группы есть заявка на эти даты — «по заявке», питание у всех
// выключено — «сами». Заявка целиком идёт в счёт главного плательщика
let питГр = null;   // { group_id, payer, заявки: [{ id, name, start_date, end_date, days }], выбор, свободные }
const датыОкна = () => {
    const vv = [...selected].map(rid => forms[rid]?.v).filter(Boolean);
    return { from: vv.map(v => v.check_in).sort()[0], to: vv.map(v => v.check_out || v.check_in).sort().pop() };
};
async function загрузитьПитание(выбор) {
    питГр = null;
    const vv = [...selected].map(rid => forms[rid]?.v).filter(Boolean);
    if (vv.length && вместе) {
        const { data: люди } = await Layout.db.rpc('fin_pay_group_get',
            { p_ids: vv.map(v => v.vaishnava_id).filter(Boolean), p_residents: vv.filter(v => !v.vaishnava_id).map(v => v.resident_id) });
        const свой = (люди || []).find(m => (m.participant_id || m.resident_id) === ключЧеловека(vv[0]));
        if (свой) {
            const п = датыОкна(), главный = люди.find(m => m.group_id === свой.group_id && m.is_payer) || свой;
            const { data, error } = await Layout.db.from('meal_groups').select('id, name, start_date, end_date, people_count, pay_group_id')
                .is('retreat_id', null).lte('start_date', п.to).gte('end_date', п.from).order('start_date');
            if (error) { Layout.handleError(error, 'Заявки на питание'); return; }
            const заявки = (data || []).filter(z => z.pay_group_id === свой.group_id);
            for (const z of заявки) {
                const { data: дни, error: ош } = await Layout.db.rpc('eating_detail', { p_from: z.start_date, p_to: z.end_date }).eq('ref_id', z.id);
                if (ош) { Layout.handleError(ош, 'Заявка на питание'); return; }
                const по = new Map();
                for (const x of дни || []) {
                    const m = по.get(x.d) || { d: x.d, b: 0, l: 0 };
                    if (x.breakfast) m.b += Number(x.people);
                    if (x.lunch) m.l += Number(x.people);
                    по.set(x.d, m);
                }
                z.days = [...по.values()].sort((a, b) => a.d.localeCompare(b.d));
            }
            питГр = { group_id: свой.group_id, payer: главный.participant_id || главный.resident_id, name: главный.name, заявки,
                выбор: выбор === 'request' && !заявки.length ? 'request' : null, свободные: (data || []).filter(z => !z.pay_group_id) };
        }
    }
    применитьЗаявки();
}
// Счёт заявки — у первого визита главного; начислено раньше, а числа поменялись — предложим начислить изменения
function применитьЗаявки() {
    Object.values(forms).forEach(f => { f.заявки = null; });
    if (!питГр?.заявки.length) return;
    const f = формаГлавного();
    if (!f) return;
    f.заявки = питГр.заявки;
    if (f.payOnly && f.old?.length && изменения(f).some(x => x.меняется)) f.payOnly = false;
}
const формаГлавного = () => [...selected].map(rid => forms[rid]).find(f => f && питГр && ключЧеловека(f.v) === питГр.payer);
const режимПитания = () => {
    if (питГр?.выбор || питГр?.заявки.length) return 'request';
    const ff = [...selected].map(rid => forms[rid]).filter(Boolean);
    return ff.length && ff.every(f => f.v.has_meals === false && !f.mealsOn) ? 'self' : 'people';
};
const едятВШахматке = () => [...selected].map(rid => forms[rid]).filter(f => f && f.v.has_meals !== false);
// Включить или выключить питание у всех отмеченных в шахматке: кухня считает по нему же
async function питаниеВШахматке(on) {
    const ff = [...selected].map(rid => forms[rid]).filter(f => f && (f.v.has_meals !== false) !== on);
    if (!ff.length) return true;
    const { error } = await Layout.db.from('residents').update({ has_meals: on }).in('id', ff.map(f => f.v.resident_id)).select('id');
    if (error) { Layout.handleError(error, 'Питание в шахматке'); return false; }
    for (const f of ff) {
        f.v.has_meals = on;
        const v = visits.find(x => x.resident_id === f.v.resident_id);
        if (v) v.has_meals = on;
        await питаниеИзШахматки(f);
        if (f.payOnly && f.old?.length && изменения(f).some(x => x.меняется)) f.payOnly = false;
    }
    return true;
}
async function привязатьЗаявку(id, group_id) {
    const { error } = await Layout.db.from('meal_groups').update({ pay_group_id: group_id }).eq('id', id).select('id');
    if (error) Layout.handleError(error, 'Заявка на питание');
    return !error;
}
async function сменитьПитание(новый) {
    const был = режимПитания(), едят = едятВШахматке().length;
    if (новый === был || !питГр) return;
    if (новый === 'request') { питГр.выбор = 'request'; renderForms(); return; }
    const заявки = питГр.заявки;
    const хвост = заявки.length ? `\n\nЗаявка ${заявки.map(z => `«${z.name}»`).join(', ')} из счёта группы уйдёт, но у кухни останется. Не нужна — удалите её в «Питании по заявке».` : '';
    if (новый === 'self' && !confirm(`Группа будет питаться сама: питание не начислится${едят ? `, и кухня перестанет считать этих людей (${едят} чел.)` : ''}.${хвост}\n\nПродолжить?`)) return;
    if (новый === 'people' && (заявки.length || был === 'self') && !confirm(`Питание включится в шахматке у всех отмеченных: кухня будет считать каждого.${хвост}\n\nПродолжить?`)) return;
    for (const z of заявки) if (!await привязатьЗаявку(z.id, null)) return;
    if ((новый === 'self' || заявки.length || был === 'self') && !await питаниеВШахматке(новый === 'people')) return;
    await загрузитьПитание();
    renderForms();
}
async function взятьЗаявку(id) {
    const едят = едятВШахматке().length;
    if (!await привязатьЗаявку(id, питГр.group_id)) return;
    if (едят && confirm(`В шахматке питание стоит ещё у ${едят} чел. Кухня посчитает их дважды: поимённо и по заявке.\n\nСнять у них питание в шахматке?`)) await питаниеВШахматке(false);
    await загрузитьПитание();
    renderForms();
}
// Числа новой заявки — сколько едят сейчас по шахматке, дальше их правят в самой заявке
function новаяЗаявка() {
    const п = датыОкна(), дни = [], ff = [...selected].map(rid => forms[rid]).filter(Boolean);
    for (let d = п.from; d <= п.to; d = сдвиг(d, 1)) {
        const есть = ff.filter(f => f.v.check_in <= d && (f.v.check_out || f.v.check_in) >= d);
        const едят = есть.some(f => f.meals.length);
        дни.push({ d, b: есть.filter(f => едят ? f.meals.find(m => m.d === d)?.b : d !== f.v.check_in).length,
            l: есть.filter(f => едят ? f.meals.find(m => m.d === d)?.l : d !== f.v.check_out).length });
    }
    MealGroupEditor.open(null, { byDay: true, noEvent: true, days: дни, onSaved: взятьЗаявку,
        defaults: { name: `Группа: ${питГр.name || ''}`, start_date: п.from, end_date: п.to, people_count: ff.length } });
}
async function правитьЗаявку(id) {
    const { data, error } = await Layout.db.from('meal_groups').select('*').eq('id', id).maybeSingle();
    if (error || !data) { Layout.handleError(error || new Error('Заявка не найдена'), 'Заявка на питание'); return; }
    MealGroupEditor.open(data, { onSaved: async () => { await загрузитьПитание(); renderForms(); } });
}
function питаниеГруппыHtml() {
    if (!питГр || послеЗаписи || pickerOpen || !вместе || (selected.size < 2 && !питГр.заявки.length)) return '';
    const режим = режимПитания(), едят = едятВШахматке().length;
    const кн = (k, т) => `<button type="button" class="btn btn-sm h-10 ${режим === k ? 'btn-neutral' : 'bg-base-100'}" data-gc-food="${k}" aria-pressed="${режим === k}">${т}</button>`;
    const жёлтый = (заг, т, кнопки) => `<div class="rounded-xl bg-amber-50 text-amber-900 p-3 mt-2" ><div class="font-medium">⚠ ${заг}</div><div class="text-sm">${т}</div><div class="flex flex-wrap gap-2 mt-2">${кнопки}</div></div>`;
    // свёрнуто — строка с карандашом, как цены; раскрыто само, если с заявкой что-то не так (ВГ 30.12.2026)
    const надо = режим === 'request' && (!питГр.заявки.length || едят > 0);
    if (!надо && !ui.food) return `<div class="rounded-xl bg-base-200 pl-3 pr-2 py-1.5 mb-2 flex items-center justify-between gap-3" id="gcFood">
        <div class="${СЕРЫЙ}">Питание группы: ${{ people: 'по людям', self: 'питаются сами', request: `по заявке${питГр.name ? `, в счёт главного: ${e(питГр.name)}` : ''}` }[режим]}</div>
        <button type="button" class="btn btn-outline btn-square btn-sm bg-base-100 border-gray-300" data-gc-food-pen="1" aria-label="Изменить питание группы" title="Изменить питание группы">${svg(ЗНАК.карандаш, 'w-4 h-4')}</button></div>`;
    return `<div class="rounded-xl bg-base-200 px-3 py-3 mb-2" id="gcFood"><div class="flex items-center justify-between gap-3 mb-2"><span class="font-medium">Питание группы</span>
        ${надо ? '' : '<button type="button" class="btn btn-ghost btn-sm" data-gc-food-pen="1">Свернуть</button>'}</div>
        <div class="flex flex-wrap gap-2" role="group" aria-label="Питание группы">${кн('people', 'По людям')}${кн('request', 'По заявке')}${кн('self', 'Питаются сами')}</div>
        ${режим === 'self' ? `<div class="${СЕРЫЙ} mt-2">Питание не начисляем, кухня этих людей не считает.</div>` : ''}
        ${режим !== 'request' ? '' : питГр.заявки.length ? `<div class="${СЕРЫЙ} mt-2">Завтраки и обеды по заявке идут в счёт главного${питГр.name ? `: ${e(питГр.name)}` : ''}.</div>
            ${едят ? жёлтый('Кухня считает людей дважды', `В шахматке питание стоит ещё у ${едят} чел.: кухня готовит и на них, и по заявке.`, '<button type="button" class="btn btn-sm bg-base-100" data-gc-food-off="1">Снять питание в шахматке</button>') : ''}`
            : жёлтый('Заявка не выбрана', питГр.свободные.length ? 'Выберите заявку на эти даты или создайте новую.' : 'Заявок на эти даты нет. Создайте новую, числа по дням увидит и кухня.',
                `${питГр.свободные.map(z => `<button type="button" class="btn btn-sm bg-base-100 h-auto min-h-10 py-2 max-w-full whitespace-normal shrink" data-gc-food-take="${z.id}">${e(z.name)}, ${дата(z.start_date)} — ${дата(z.end_date)}, до ${z.people_count} чел.</button>`).join('')}
                <button type="button" class="btn btn-sm btn-primary h-10" data-gc-food-new="1">Создать заявку</button>`)}</div>`;
}

// ==================== ЛЕНТА ПИТАНИЯ ====================
// Прасад за приём (ВГ, 02.10): снятый в окне приём, который кухня считала, — пропуск для
// кухни (resident_meal_skips, учтён в eating_detail). База — что кухня считает без прежних
// пропусков этих мест (они тоже отсюда). meals: [{d, b, l, ref}] — ref = место (resident)
async function базаПитания(meals) {
    const ids = [...new Set(meals.map(m => m.ref).filter(Boolean))];
    const { data } = ids.length
        ? await Layout.db.from('resident_meal_skips').select('resident_id, d, breakfast, lunch').in('resident_id', ids)
        : { data: [] };
    return meals.map(m => {
        const sk = (data || []).find(x => x.resident_id === m.ref && x.d === m.d);
        return { d: m.d, ref: m.ref, b: m.b || !!sk?.breakfast, l: m.l || !!sk?.lunch };
    });
}

const пропускиЛенты = (meals, base) => meals.map(m => {
    const x = base.find(y => y.d === m.d && y.ref === m.ref);
    return { d: m.d, ref: m.ref, b: !!x?.b && !m.b, l: !!x?.l && !m.l };
}).filter(s => s.b || s.l);

// Пропуски → кухня, по каждому месту в пределах его дней ленты.
// places: resident_id → {check_in, check_out} — ранний заезд / поздний выезд, если в
// день заезда поставлен завтрак (в день выезда — обед), которого кухня не считала
function пропускиДляЗаписи(meals, base, places = {}) {
    const пр = пропускиЛенты(meals, base);
    return [...new Set(meals.map(m => m.ref).filter(Boolean))].map(ref => {
        const дни = meals.filter(m => m.ref === ref);
        const p = places[ref];
        const добавлен = (d, k) => { const m = дни.find(x => x.d === d); const x = base.find(y => y.d === d && y.ref === ref); return !!m?.[k] && !x?.[k]; };
        const payload = { resident_id: ref, from: дни[0].d, to: дни[дни.length - 1].d,
            skips: пр.filter(s => s.ref === ref).map(({ d, b, l }) => ({ d, b, l })) };
        if (p && добавлен(p.check_in, 'b')) payload.early_checkin = true;
        if (p?.check_out && добавлен(p.check_out, 'l')) payload.late_checkout = true;
        return payload;
    });
}
async function сохранитьПропуски(meals, base, places) {
    for (const payload of пропускиДляЗаписи(meals, base, places)) if (!await call('fin_set_meal_skips', payload)) return false;
    return true;
}

// Описание строки начисления: «Завтраки 30.09–05.10, без 02.10». Не было приёма в день
// заезда/выезда (утренний завтрак, обед после отъезда) — это не пропуск, в «без» не пишем
function описаниеПриёмов(назв, meals, k) {
    const есть = meals.filter(m => m[k]);
    if (!есть.length) return назв;
    const d = s => `${s.slice(8, 10)}.${s.slice(5, 7)}`;
    const a = есть[0].d, b = есть[есть.length - 1].d;
    const без = meals.filter(m => !m[k] && m.d > a && m.d < b).map(m => d(m.d));
    return `${назв} ${a === b ? d(a) : `${d(a)}–${d(b)}`}${без.length ? `, без ${без.join(', ')}` : ''}`;
}

function расчёт(f) {
    if (f.freeOn || f.payOnly) return { заНочь: 0, завтраков: 0, обедов: 0, проживание: 0, питание: 0, доп: 0, итого: 0 };
    // на доп. кровати — цена доп. кровати за ночь, иначе номер ÷ жильцов
    // номер целиком оплачивает один из соседей: ему вся цена номера, остальным за номер 0
    const платит = f.extraBed ? null : плательщикНомера(f.v);
    const заНочь = f.extraBed ? round2(f.extraBedPrice)
        : платит ? (платит === f.v.resident_id ? round2(f.roomPrice) : 0)
        : f.people > 0 ? round2(f.roomPrice / f.people) : 0;
    const поЗаявке = k => (f.заявки || []).reduce((a, z) => a + z.days.reduce((s, m) => s + m[k], 0), 0);
    const завтраков = f.meals.filter(m => m.b).length + поЗаявке('b');
    const обедов = f.meals.filter(m => m.l).length + поЗаявке('l');
    const проживание = round2(f.nights * заНочь);
    const питание = round2(завтраков * f.bPrice + обедов * f.lPrice);
    const доп = round2(Number(f.extraAmt) || 0);
    // поздний выезд (731): доля суток по времени выезда × цена ночи; договорённость — своя сумма
    const поздний = f.nights > 0 && f.v.check_out && !f.leaveOut ? FinAgreement.lateFactor(f.depTime) : 0;
    const доплатаРасчёт = round2(поздний * заНочь);
    const доплата = f.ag?.late_fee ? round2(Number(f.ag.late_fee.value)) : доплатаРасчёт;
    return { заНочь, завтраков, обедов, проживание, питание, доп, поздний, доплатаРасчёт, доплата,
        итого: round2(проживание + доплата + питание + доп) };
}

// Уже начислено по визиту (ВГ 19.12): заново начисляем только изменившиеся блоки.
// Проживание и питание сверяются с шахматкой: совпало — не трогаем; стало больше или
// меньше (продлил, уехал раньше) — прежние строки блока отменяются с записью «было → стало»,
// начисляются новые; блока не было — доначисляется. «Дополнительно» — всегда добавкой.
// Промежуток (живёт не у нас, 737) — по-старому: начисляется только новый отрезок
const БЛОКИ = { accommodation: 'Проживание', meals: 'Питание' };
const режимИзменений = f => !f.recalc && !f.period && Number(f.v.charged) > 0 && !!f.old?.length;
function изменения(f) {
    const cur = f.old?.[0]?.currency_code || 'INR';
    const rate = cur === 'INR' ? 1 : Number(FinParticipants.rates()[cur]) || 0;
    const r = расчёт({ ...f, payOnly: false });
    const станет = { accommodation: round2(r.проживание + r.доплата), meals: r.питание };
    const допуск = cur === 'INR' ? 0.5 : 0.1;
    return Object.keys(БЛОКИ).map(kind => {
        const old = (f.old || []).filter(c => c.kind === kind);
        const было = round2(old.reduce((a, c) => a + Number(c.net_amount || 0), 0));
        const новое = rate ? round2(станет[kind] / rate) : станет[kind];
        return { kind, old, было, станет: новое, cur, меняется: Math.abs(новое - было) > допуск };
    });
}
const сводкаИзменений = сп => сп.filter(x => x.old.length || x.меняется).map(x => {
    const fm = v => FinUtils.fmtMoney(v, x.cur);
    return `<div>${БЛОКИ[x.kind]}: ${!x.меняется ? `${fm(x.было)}, без изменений`
        : `${fm(x.было)} → <b>${fm(x.станет)}</b> (${x.станет > x.было ? '+' : '−'}${fm(Math.abs(x.станет - x.было))})`}</div>`;
}).join('');
const разницаИзменений = сп => round2(сп.filter(x => x.меняется).reduce((a, x) => a + x.станет - x.было, 0));

// Время выезда поменяли в окне — приёмы дня выезда как у кухни: после 9:00 позавтракал, после 14:00 пообедал
function питаниеДняВыезда(f) {
    const d = f.v.check_out;
    if (!d || f.v.late_checkout) return;
    const h = f.depTime ? parseInt(f.depTime, 10) : null;
    const b = h === null ? true : h >= ArrivalTime.BH, l = h !== null && h >= ArrivalTime.LH;
    // питание в окне сняли целиком — время выезда галочки не возвращает (ВГ 24.12)
    const снято = f.base?.some(m => m.b || m.l) && !f.meals.some(m => m.b || m.l);
    for (const list of снято ? [f.base, f.mealsAll, f.baseAll] : [f.meals, f.base, f.mealsAll, f.baseAll]) {
        const m = (list || []).find(x => x.d === d);
        if (m) { m.b = b; m.l = l; }
    }
}

// То же для дня заезда: до 9:00 успел на завтрак, до 14:00 — на обед
function питаниеДняЗаезда(f) {
    const d = f.v.check_in;
    if (f.v.early_checkin) return;
    const h = f.arrTime ? parseInt(f.arrTime, 10) : null;
    const b = h !== null && h < ArrivalTime.BH, l = h === null || h < ArrivalTime.LH;
    const снято = f.base?.some(m => m.b || m.l) && !f.meals.some(m => m.b || m.l);
    for (const list of снято ? [f.base, f.mealsAll, f.baseAll] : [f.meals, f.base, f.mealsAll, f.baseAll]) {
        const m = (list || []).find(x => x.d === d);
        if (m) { m.b = b; m.l = l; }
    }
}

// ==================== ДОГОВОРЁННОСТЬ (731) ====================
// Делитель, цена номера и доплата за поздний выезд: своё значение вместо расчётного —
// только через карандаш у блока; хранится по месту, переживает новые окна
const ПОЛЯ = {
    people: { field: 'people', what: 'Делитель номера', fmt: x => `÷ ${x}`, calc: f => f.peopleCalc },
    roomPrice: { field: 'room_price', what: 'Цена номера за сутки', fmt: x => inr(x), calc: f => f.roomPriceCalc },
    lateFee: { field: 'late_fee', what: 'Доплата за поздний выезд', fmt: x => inr(x), calc: f => расчёт(f).доплатаРасчёт },
    // 737: цена приёма пищи — по договорённости (приходящий волонтёр, свои условия у гостя)
    bPrice: { field: 'breakfast_price', what: 'Цена завтрака', fmt: x => inr(x), calc: f => f.bPriceCalc },
    lPrice: { field: 'lunch_price', what: 'Цена обеда', fmt: x => inr(x), calc: f => f.lPriceCalc }
};

function применитьДоговорённости(f) {
    f.people = f.ag.people ? Number(f.ag.people.value) : f.peopleCalc;
    // цены нет в Тарифах — вписанная вручную не договорённость, её не трогаем
    if (f.ag.room_price) f.roomPrice = Number(f.ag.room_price.value);
    else if (f.roomPriceCalc) f.roomPrice = f.roomPriceCalc;
    f.bPrice = f.ag.breakfast_price ? Number(f.ag.breakfast_price.value) : f.bPriceCalc;
    f.lPrice = f.ag.lunch_price ? Number(f.ag.lunch_price.value) : f.lPriceCalc;
}

// ==================== ВИД ОКНА (ВГ 28.12) ====================
// Номер, заезд, ночи и выезд — крупно сверху; «Проживание» и «Питание» — свои цветные блоки.
// Окно показывают гостю: своя цена, договорённость и тариф видны только под карандашом,
// снаружи — просто сумма. Карандаш + «Готово» — подтверждение вместо отдельного окна
let ui = {};
const новыйВид = () => ({ pen: null, food: false, prices: null, cal: null, calAll: false, month: '', from: '', to: '', b: true, l: true, dates: null, extra: new Set(), comment: new Set(), open: {}, split: null });

const svg = (d, cls = 'w-5 h-5') => `<svg xmlns="http://www.w3.org/2000/svg" class="${cls} inline-block shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="${d}"/></svg>`;
const ЗНАК = {
    дом: 'M2.25 12l8.954-8.955a1.126 1.126 0 011.591 0L21.75 12M4.5 9.75v10.125c0 .621.504 1.125 1.125 1.125H9.75v-4.875c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21h4.125c.621 0 1.125-.504 1.125-1.125V9.75',
    еда: 'M7 3v18M4.5 3v5a2.5 2.5 0 005 0V3M17 21v-7m0 0V3c-2 1-3 3.5-3 6.5 0 2.5 1 4.5 3 4.5z',
    плюс: 'M12 4.5v15m7.5-7.5h-15',
    карандаш: 'M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L6.832 19.82a4.5 4.5 0 01-1.897 1.13l-2.685.8.8-2.685a4.5 4.5 0 011.13-1.897L16.863 4.487z',
    человек: 'M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z',
    календарь: 'M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 012.25-2.25h13.5A2.25 2.25 0 0121 7.5v11.25m-18 0A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75m-18 0v-7.5A2.25 2.25 0 015.25 9h13.5A2.25 2.25 0 0121 11.25v7.5',
    вниз: 'M19.5 8.25l-7.5 7.5-7.5-7.5', вверх: 'M4.5 15.75l7.5-7.5 7.5 7.5',
    крест: 'M6 6l12 12M18 6L6 18'
};
const МЕСЯЦЫ = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const ДНИ = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
const деньМесяц = s => DateUtils.parseDate(s).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
const ночи = n => Utils.pluralize(n, { ru: ['ночь', 'ночи', 'ночей'] }, 'ru');
const СЕРЫЙ = 'text-sm text-gray-600';
const ПОЛЕ = 'input input-bordered input-sm bg-base-100';

// Живые расчёты окна (без «уже начислено» и «без оплаты»)
const вРасчёте = () => [...selected].map(rid => forms[rid]).filter(f => f && !f.payOnly && !f.freeOn);
const вНомере = f => f.v.room_id ? вРасчёте().filter(x => x.v.room_id === f.v.room_id) : [f];
const свойНомер = ff => ff.filter(f => !f.extraBed);                       // на доп. кровати цена своя
const сВыездом = ff => ff.filter(f => f.v.check_out && !f.leaveOut);
const сПитанием = ff => ff.filter(f => f.meals.length);
// Общее значение; у людей разное — null
const общее = (ff, get) => ff.length && ff.every(f => get(f) === get(ff[0])) ? get(ff[0]) : null;

// Сохранить каждому: своё значение — договорённость, совпало с расчётом — договорённость снимается
async function поставитьВсем(ff, k, value, comment) {
    const п = ПОЛЯ[k];
    for (const f of ff) {
        const calc = п.calc(f);
        if (k === 'roomPrice' && !f.roomPriceCalc) f.roomPrice = value;   // цены нет в Тарифах — не договорённость
        const снять = value === null || value === calc || (k === 'roomPrice' && !f.roomPriceCalc);
        const было = f.ag[п.field];
        if (снять ? !было : было && Number(было.value) === value && (было.comment || '') === (comment || '')) continue;
        const ag = await FinAgreement.save(f.v.resident_id, п.field, снять ? null : calc, снять ? null : value, comment);
        if (!ag) return false;
        f.ag = ag;
        применитьДоговорённости(f);
    }
    return true;
}

// Цены номера нет ни в Тарифах, ни вписанной: без решения начислилось бы одно питание (ВГ 29.12.2026).
// «Не берём» — договорённость с нулём и без расчётной цены: помнится и в следующий раз
const безЦены = f => !f.freeOn && !f.payOnly && !!f.v.room_id && f.nights > 0 && !f.extraBed && !(f.roomPrice > 0) && !f.ag?.room_price && !заНомерПлатитДругой(f);
async function неБратьЗаНомер(ff, comment) {
    for (const f of ff) {
        const ag = await FinAgreement.save(f.v.resident_id, 'room_price', null, 0, comment || 'Проживание не берём');
        if (!ag) return false;
        f.ag = ag;
        применитьДоговорённости(f);
    }
    return true;
}

// ---------- карандаш: правка с «Готово» ----------
const БЛОК_ПОЛЯ = { stay: ['room_price', 'people', 'late_fee'], food: ['breakfast_price', 'lunch_price'] };
const изменено = p => !!p && JSON.stringify(p.d) !== p.d0;

// Поздний выезд — часть проживания (ВГ 30.12.2026): null — по правилам (по времени выезда),
// '0' | '0.5' | '1' — столько суток, 'own' — своя сумма
const доляВыезда = (сумма, заНочь) => !сумма ? 0 : заНочь > 0 ? [1, 0.5].find(k => round2(k * заНочь) === сумма) : undefined;
const выборВыезда = (f, r) => !f.ag?.late_fee ? null : String(доляВыезда(r.доплата, r.заНочь) ?? 'own');

function открытьПравку(rid, k) {
    ui.prices = null; ui.dates = null;
    if (ui.pen?.rid === rid && ui.pen.k === k) { ui.pen = null; return; }
    const f = forms[rid], r = расчёт(f);
    const c = БЛОК_ПОЛЯ[k].map(x => f.ag?.[x]?.comment).find(Boolean) || '';
    const d = k === 'stay' ? { nights: f.nights, roomPrice: f.roomPrice, people: f.people, extraBed: f.extraBed, extraBedPrice: f.extraBedPrice,
            late: выборВыезда(f, r), lateFee: r.доплата, c, all: false }
        : { bPrice: f.bPrice, lPrice: f.lPrice, c, all: false };
    ui.pen = { rid, k, d, d0: JSON.stringify(d) };
}

// как: 'ok' — введённое, 'free' — не начислять, 'tariff' — как в тарифах / по расчёту
async function закрытьПравку(как) {
    const { rid, k, d } = ui.pen, f = forms[rid];
    const число = x => как === 'ok' ? (d[x] === '' || !(Number(d[x]) >= 0) ? NaN : Number(d[x])) : как === 'free' ? 0 : null;
    const c = как === 'tariff' ? '' : (d.c || '').trim();
    const нет = () => { Layout.showNotification('Впишите цифры: пустых и отрицательных быть не может', 'warning'); };
    if (k === 'food') {
        const b = число('bPrice'), l = число('lPrice');
        if (Number.isNaN(b) || Number.isNaN(l)) return нет();
        const ff = d.all ? сПитанием(вРасчёте()) : [f];
        if (!await поставитьВсем(ff, 'bPrice', b, c) || !await поставитьВсем(ff, 'lPrice', l, c)) return;
    } else {
        const людей = как === 'tariff' ? null : Number(d.people);
        if (как === 'ok' && ([число('nights'), число('roomPrice'), число('extraBedPrice'), d.late === 'own' ? число('lateFee') : 0].some(Number.isNaN) || !(людей >= 1))) return нет();
        if (как === 'ok') {
            f.nights = Number(d.nights);
            f.extraBed = !!d.extraBed;
        }
        if (f.extraBed) f.extraBedPrice = как === 'tariff' ? Number(tariff.extra_bed_price) || 0 : число('extraBedPrice');
        const люди = d.all ? вНомере(f) : [f];
        // на доп. кровати цена своя — соседям уходит только поздний выезд
        const все = f.extraBed ? [] : свойНомер(люди), нуль = как === 'free' ? все.filter(x => !x.roomPriceCalc) : [];
        if (!await неБратьЗаНомер(нуль, c)) return;
        const ff = все.filter(x => !нуль.includes(x));
        if (!await поставитьВсем(ff, 'roomPrice', как === 'tariff' ? f.roomPriceCalc : число('roomPrice'), c)) return;
        if (как !== 'free' && !await поставитьВсем(ff, 'people', людей, c)) return;
        // после цены: доля суток считается от новой цены ночи
        for (const x of сВыездом(люди)) {
            const сумма = как === 'free' ? 0 : как === 'tariff' || d.late === null ? null
                : d.late === 'own' ? Number(d.lateFee) : round2(Number(d.late) * расчёт(x).заНочь);
            if (!await поставитьВсем([x], 'lateFee', сумма, c)) return;
        }
    }
    ui.pen = null;
    renderForms();
}

const карандаш = (rid, f, k, что) => {
    const своё = БЛОК_ПОЛЯ[k].some(x => f.ag?.[x]);
    return `<button type="button" class="btn btn-outline btn-square btn-sm bg-base-100 border-gray-300 ${своё ? 'text-primary' : ''}" data-gc-pen="${rid}" data-k="${k}"
        aria-label="${что}: изменить" aria-expanded="${ui.pen?.rid === rid && ui.pen.k === k}">${svg(ЗНАК.карандаш, 'w-4 h-4')}</button>`;
};

// Кнопки доплаты за поздний выезд; по правилам доплаты нет и своей не ставили — не показываем
function выездHtml(f, d) {
    const поПравилам = f.v.check_out && !f.leaveOut && !заНомерПлатитДругой(f) ? FinAgreement.lateFactor(f.depTime) : 0;
    if (!поПравилам && (d.late === null || !сВыездом([f]).length)) return '<div id="gcLate" class="hidden"></div>';
    const выбор = d.late ?? String(поПравилам);
    const кн = (x, текст) => `<button type="button" class="btn btn-sm ${выбор === x ? 'btn-primary' : 'btn-outline'}" aria-pressed="${выбор === x}" data-gc-late="${x}">${текст}</button>`;
    return `<div id="gcLate"><div class="text-sm mb-1">Поздний выезд${f.depTime ? ` в ${e(f.depTime)}` : ''}, сверх ночей <span class="text-gray-600">(по правилам: ${{ 0: 'без доплаты', 0.5: 'полсуток', 1: 'сутки' }[поПравилам]})</span></div>
        <div class="flex flex-wrap items-center gap-2" role="group" aria-label="Доплата за поздний выезд">${кн('0', 'Не брать')}${кн('0.5', 'Полсуток')}${кн('1', 'Сутки')}${кн('own', 'Своя сумма')}
        ${выбор === 'own' ? `<label class="flex items-center gap-2 text-sm">${f.people > 1 ? 'с человека ₹' : '₹'} <input type="number" min="0" step="any" class="${ПОЛЕ} w-24" data-gc-d="lateFee" value="${e(String(d.lateFee))}"></label>` : ''}</div></div>`;
}

function правкаHtml(rid, f, k) {
    if (ui.pen?.rid !== rid || ui.pen.k !== k) return '';
    const d = ui.pen.d, v = f.v;
    const поле = (x, назв, attrs = 'min="0" step="any"') => `<label class="flex items-center gap-2 text-sm">${назв}
        <input type="number" ${attrs} class="${ПОЛЕ} w-24" data-gc-d="${x}" value="${e(String(d[x]))}"></label>`;
    let поля = '', сколько = 1;
    if (k === 'food') {
        поля = поле('bPrice', 'Завтрак ₹') + поле('lPrice', 'Обед ₹');
        сколько = сПитанием(вРасчёте()).length;
    } else {
        const платит = плательщикНомера(v);
        const койки = Math.max(Number(f.roomType?.capacity) || Number(v.capacity) || 1, 1);
        const жильцов = Math.max(Number(v.whole_room ? v.booking_roommates : v.roommates) || 1, 1);
        const кн = (n, текст) => `<button type="button" class="btn btn-xs ${Number(d.people) === n ? 'btn-primary' : 'btn-outline'}" aria-pressed="${Number(d.people) === n}" data-gc-people="${n}">${текст}</button>`;
        // ночи — из дат шахматки («Изменить даты»); вписать можно, только пока выезд не указан
        поля = (v.check_out ? '' : поле('nights', 'Ночей', 'min="0" step="1"'))
            + (d.extraBed ? поле('extraBedPrice', 'Доп. кровать за ночь ₹') : поле('roomPrice', 'Номер за сутки ₹')
                + (платит ? '' : поле('people', 'Делим на человек', 'min="1" step="1"')
                    + (койки !== жильцов ? `<span class="flex flex-wrap gap-1">${кн(койки, `Койко-место ÷ ${койки}`)}${кн(жильцов, `${v.whole_room ? 'Номер целиком' : 'Семья, весь номер'} ÷ ${жильцов}`)}</span>` : '')))
            + (f.roomType && Number(v.capacity) > Number(f.roomType.capacity) ? `<label class="flex items-center gap-2 text-sm cursor-pointer">
                <input type="checkbox" class="checkbox checkbox-sm" data-gc-d="extraBed" ${d.extraBed ? 'checked' : ''}> на доп. кровати
                <span class="text-gray-600">(${v.capacity}-местный = ${f.roomType.capacity}-местный + доп. кровать)</span></label>` : '');
        сколько = d.extraBed ? сВыездом(вНомере(f)).length : вНомере(f).length;
    }
    const сделка = БЛОК_ПОЛЯ[k].map(x => f.ag?.[x]).filter(Boolean)[0];
    const расч = k === 'stay' ? (f.roomPriceCalc ? `номер ${inr(f.roomPriceCalc)} ÷ ${f.peopleCalc}` : '') : `завтрак ${inr(f.bPriceCalc)}, обед ${inr(f.lPriceCalc)}`;
    return `<div class="bg-base-100 rounded-lg p-3 mt-2 flex flex-col gap-3">
        <div class="flex flex-wrap items-center gap-x-4 gap-y-2">${поля}</div>
        ${k === 'stay' ? выездHtml(f, d) : ''}
        <input type="text" class="${ПОЛЕ} w-full" data-gc-d="c" aria-label="Комментарий для себя" placeholder="Комментарий для себя, если цена другая" value="${e(d.c)}">
        ${сколько > 1 ? `<label class="flex items-center gap-2 text-sm cursor-pointer"><input type="checkbox" class="checkbox checkbox-sm" data-gc-d="all" ${d.all ? 'checked' : ''}>
            ${k === 'food' ? `Цены — всем выбранным (${сколько})` : `${d.extraBed ? 'Поздний выезд' : 'Цена, деление и поздний выезд'} — всем в номере (${сколько})`}</label>` : ''}
        <div class="${СЕРЫЙ}">${расч ? `В тарифах: ${расч}` : ''}${сделка ? `${расч ? ' · ' : ''}изменено ${сделка.at ? DateUtils.formatShort(new Date(сделка.at)) : ''}${сделка.by ? `, ${e(сделка.by)}` : ''}` : ''}</div>
        <div class="flex flex-wrap gap-2">
            <button type="button" class="btn btn-outline btn-sm" data-gc-pen-done="free">Не начислять</button>
            <button type="button" class="btn btn-outline btn-sm" data-gc-pen-done="tariff">Как в тарифах</button>
            <button type="button" class="btn btn-primary btn-sm ml-auto" data-gc-pen-done="ok">Готово</button>
        </div>
    </div>`;
}

// ---------- цены сразу для всех (ВГ 30.12.2026) ----------
// Плашка над людьми: цена номера и питания для всех отмеченных. Номеров несколько — одна цена
// на все или своя у каждого («По номерам»). Пустое поле — цены у людей разные, остаются как есть
const едят = () => вРасчёте().filter(f => f.meals.length || f.заявки);
function номераОкна() {
    const по = new Map();
    for (const f of свойНомер(вРасчёте())) if (f.v.room_id) по.set(f.v.room_id, [...(по.get(f.v.room_id) || []), f]);
    const зданий = new Set([...по.values()].map(ff => ff[0].v.building_id)).size;
    return [...по].map(([id, ff]) => {
        const v = ff[0].v, мест = Number(ff[0].roomType?.capacity) || Number(v.capacity) || 0;
        return { id, ff, номер: v.room, мест, тип: `${v.building_id}|${мест}`, здание: зданий > 1 ? v.building || '' : '',
            цена: общее(ff, f => f.roomPrice), тариф: общее(ff, f => f.roomPriceCalc) };
    }).sort((a, b) => a.тип.localeCompare(b.тип, 'ru', { numeric: true }) || String(a.номер).localeCompare(String(b.номер), 'ru', { numeric: true }));
}
const поТипам = нн => [...нн.reduce((m, н) => m.set(н.тип, [...(m.get(н.тип) || []), н]), new Map()).values()];
const ценыСейчас = () => ({ rooms: Object.fromEntries(номераОкна().map(н => [н.id, н.цена || (н.цена === 0 ? '0' : '')])),
    b: общее(едят(), f => f.bPrice) ?? '', l: общее(едят(), f => f.lPrice) ?? '' });

function ценыHtml() {
    const нн = номераОкна(), ее = едят();
    if (вРасчёте().length < 2 || !(нн.length || ее.length)) { ui.prices = null; return ''; }
    // состав изменился — правка начинается заново
    const состав = вРасчёте().map(f => f.v.resident_id).sort().join();
    if (ui.prices && ui.prices.состав !== состав) ui.prices = null;
    const цена = x => x === null ? 'разная' : x > 0 ? inr(x) : 'нет';
    const тип = гр => `${гр[0].мест}-местны${гр.length > 1 ? 'е' : 'й'}${гр[0].здание ? `, ${e(гр[0].здание)}` : ''}`;
    // свёрнуто — мелкая строка для сведения, правка — под карандашом (ВГ 30.12.2026)
    const номера = гр => гр.map(н => `№${e(String(н.номер))}`).join(', ');
    const кусок = x => `<span class="whitespace-nowrap">${x}</span>`;
    if (!ui.prices) return `<div class="rounded-xl bg-base-200 pl-3 pr-2 py-1.5 mb-2 flex items-center justify-between gap-3" id="gcPrices">
        <div class="flex flex-wrap gap-x-4 gap-y-0.5 ${СЕРЫЙ}">${нн.length === 1 ? кусок(`Номер за сутки: ${цена(нн[0].цена)}`)
            : поТипам(нн).map(гр => { const ц = общее(гр, н => н.цена);
                return ц !== null ? `<span>${тип(гр)} за сутки: ${цена(ц)} (${номера(гр)})</span>`
                    : `<span>${тип(гр)} за сутки: ${гр.map(н => кусок(`№${e(String(н.номер))} ${цена(н.цена)}`)).join(', ')}</span>`; }).join('')}
            ${ее.length ? кусок(`Завтрак: ${цена(общее(ее, f => f.bPrice))}`) + кусок(`Обед: ${цена(общее(ее, f => f.lPrice))}`) : ''}</div>
        <button type="button" class="btn btn-outline btn-square btn-sm bg-base-100 border-gray-300" data-gc-prices="open" aria-label="Изменить цены для всех" title="Изменить цены для всех">${svg(ЗНАК.карандаш, 'w-4 h-4')}</button></div>`;
    const d = ui.prices.d;
    const поле = (attrs, назв, знач) => `<label class="flex items-center gap-2 text-sm">${назв} <input type="number" min="0" step="any" class="${ПОЛЕ} w-28" ${attrs} value="${e(String(знач))}" placeholder="${знач === '' ? 'разная' : ''}"></label>`;
    // одна цена на все номера; «По номерам» — столбик, у каждого своя (ВГ 30.12.2026)
    const строка = (назв, attrs, знач) => `<label class="flex items-center justify-between gap-3 text-sm sm:w-80"><span>${назв}</span>
        <input type="number" min="0" step="any" class="${ПОЛЕ} w-28 shrink-0" ${attrs} value="${e(String(знач))}" placeholder="${знач === '' ? 'разная' : ''}"></label>`;
    const разные = [...нн.filter(н => н.цена === null).map(н => `№${e(String(н.номер))}: ${н.ff.map(f => `${e(имяГостя(f.v))} ${inr(f.roomPrice)}`).join(', ')}`),
        ...[['Завтрак', 'bPrice'], ['Обед', 'lPrice']].filter(([, k]) => ее.length && общее(ее, f => f[k]) === null).map(([н, k]) => `${н}: ${ее.map(f => `${e(имяГостя(f.v))} ${inr(f[k])}`).join(', ')}`)];
    return `<div class="rounded-xl bg-base-200 px-3 py-3 mb-2" id="gcPrices"><div class="font-medium mb-2">Цены для всех (${вРасчёте().length})</div>
        <div class="bg-base-100 rounded-lg p-3 flex flex-col gap-3">
            ${нн.length === 1 ? поле(`data-gc-price="${нн[0].id}"`, 'Номер за сутки ₹', d.rooms[нн[0].id]) : нн.length ? `<div class="flex flex-wrap items-center gap-x-4 gap-y-2">
                ${поле('data-gc-price-all', 'Все номера, за сутки ₹', общее(нн, н => String(d.rooms[н.id])) ?? '')}
                <button type="button" class="btn btn-outline btn-sm" data-gc-prices="rooms" aria-expanded="${ui.prices.rooms}">По номерам ${svg(ui.prices.rooms ? ЗНАК.вверх : ЗНАК.вниз, 'w-4 h-4')}</button></div>
            <div class="text-sm text-amber-800 empty:hidden" id="gcPriceHint">${e(одинаковаяЦена())}</div>
            ${ui.prices.rooms ? `<div class="flex flex-col gap-2">${нн.map(н => строка(`№${e(String(н.номер))}, ${тип([н])}`, `data-gc-price="${н.id}"`, d.rooms[н.id])).join('')}</div>` : ''}` : ''}
            ${ее.length ? `<div class="flex flex-wrap items-center gap-x-4 gap-y-2">${поле('data-gc-price="b"', 'Завтрак ₹', d.b)}${поле('data-gc-price="l"', 'Обед ₹', d.l)}</div>` : ''}
            ${разные.length ? `<div class="${СЕРЫЙ}">Сейчас цены разные. ${разные.join('; ')}. Пустое поле оставит как есть.</div>` : ''}
            <div class="flex flex-wrap gap-2"><button type="button" class="btn btn-outline btn-sm" data-gc-prices="close">Отмена</button>
                <button type="button" class="btn btn-outline btn-sm" data-gc-prices="tariff">Как в тарифах</button>
                <button type="button" class="btn btn-primary btn-sm ml-auto" data-gc-prices="save">Сохранить</button></div>
        </div></div>`;
}

// Одна цена встаёт и в 2-, и в 4-местные: показываем, куда именно и сколько там сейчас
function одинаковаяЦена() {
    const нн = номераОкна(), гр = поТипам(нн), ц = общее(нн, н => String(ui.prices.d.rooms[н.id]));
    if (гр.length < 2 || !ц || нн.every(н => String(н.цена) === ц)) return '';
    return `Цена встанет во все номера: ${гр.map(г => `${г[0].мест}-местн${г.length > 1 ? 'ые' : 'ый'} ${г.map(н => `№${н.номер}`).join(', ')}${
        (с => с > 0 ? ` (сейчас ${inr(с)})` : '')(общее(г, н => н.цена))}`).join('; ')}`;
}
function править(как) {
    if (как === 'open') {
        const d = ценыСейчас();
        ui.pen = null; ui.dates = null;
        ui.prices = { d, d0: JSON.stringify(d), rooms: false, состав: вРасчёте().map(f => f.v.resident_id).sort().join() };
    } else if (как === 'close') ui.prices = null;
    else if (как === 'rooms') ui.prices.rooms = !ui.prices.rooms;
    else {
        const d = ui.prices.d;
        номераОкна().forEach(н => { if (н.тариф) d.rooms[н.id] = н.тариф; });
        d.b = общее(едят(), f => f.bPriceCalc) ?? d.b;
        d.l = общее(едят(), f => f.lPriceCalc) ?? d.l;
    }
    renderForms();
}

// Пишем только то, что поменяли. Комментарий человека к его цене остаётся
async function сохранитьЦены() {
    const { d, d0 } = ui.prices, было = JSON.parse(d0), нн = номераОкна();
    const новое = (x, y) => String(x) !== String(y);
    const плохо = (x, y) => новое(x, y) && (x === '' || !(Number(x) >= 0));
    if (плохо(d.b, было.b) || плохо(d.l, было.l) || нн.some(н => плохо(d.rooms[н.id], было.rooms[н.id]))) {
        Layout.showNotification('Впишите цифры: пустых и отрицательных быть не может', 'warning'); return;
    }
    for (const н of нн) if (новое(d.rooms[н.id], было.rooms[н.id])) for (const f of н.ff) {
        const выезд = выборВыезда(f, расчёт(f));
        if (!await поставитьВсем([f], 'roomPrice', Number(d.rooms[н.id]), f.ag?.room_price?.comment)) return;
        // выезд, выбранный вручную долей суток, считаем от новой цены; своя сумма остаётся
        if ((выезд === '0.5' || выезд === '1')
            && !await поставитьВсем([f], 'lateFee', round2(Number(выезд) * расчёт(f).заНочь), f.ag?.late_fee?.comment)) return;
    }
    for (const [k, поле, имя] of [['b', 'bPrice', 'breakfast_price'], ['l', 'lPrice', 'lunch_price']]) if (новое(d[k], было[k]))
        for (const f of едят()) if (!await поставитьВсем([f], поле, Number(d[k]), f.ag?.[имя]?.comment)) return;
    ui.prices = null;
    renderForms();
}

// ---------- время заезда и выезда ----------
// Ночной приезд (до 6:00) — это другая дата заезда (730): её двигают в шахматке
function сменитьВремя(ff, k, value) {
    ff = ff.filter(f => (f[k] || '') !== (value || ''));
    if (k === 'arrTime' && ff.some(f => ArrivalTime.isNight(value) || ArrivalTime.isNight(f.arrTime))) {
        Layout.showNotification('Приезд ночью (до 6:00) меняет дату заезда — поставьте это время в шахматке', 'warning');
        return false;
    }
    for (const f of ff) { f[k] = value || ''; (k === 'arrTime' ? питаниеДняЗаезда : питаниеДняВыезда)(f); }
    return true;
}

function подсказкаЗаезда(t) {
    if (!t) return 'время не указано';
    const h = parseInt(t, 10);
    return h < ArrivalTime.NIGHT ? 'ночью, на следующий день' : h < ArrivalTime.BH ? 'успевает на завтрак' : h < ArrivalTime.LH ? 'успевает на обед' : 'в этот день не ест';
}

// Заезд, ночи, выезд. ff — люди одного номера с одними датами
function плиткиHtml(ff) {
    const f = ff[0], v = f.v, key = v.resident_id;
    const вв = сВыездом(ff);
    const приезд = общее(ff, x => x.arrTime), выезд = общее(вв, x => x.depTime);
    const ушли = общее(ff, x => x.leaveOut || '');
    const n = общее(ff, x => x.nights);
    const плитка = (назв, крупно, низ, cls = '') => `<div class="bg-base-200 rounded-xl p-3 ${cls}"><div class="${СЕРЫЙ}">${назв}</div><div class="text-lg font-semibold leading-snug">${крупно}</div>${низ}</div>`;
    const время = (k, val, назв) => `<input type="time" step="900" class="${ПОЛЕ} w-28 mt-1" data-gc-time="${key}" data-k="${k}" aria-label="${назв}" value="${e(val || '')}">`;
    // поздний выезд — сразу с тем, что за него в расчёте: «сутки» без доплаты читались как взятые (ВГ 30.12.2026)
    const доплаты = вв.map(x => расчёт(x).доплата), всего = round2(доплаты.reduce((a, x) => a + x, 0));
    const доплатаТекст = всего > 0 ? `+ ${доплаты.every(x => x === доплаты[0]) ? `${inr(доплаты[0])}${вв.length > 1 ? ' с человека' : ''}` : `${inr(всего)} на всех`}`
        : вв.some(безЦены) ? '' : 'без доплаты';
    const поздний = всего > 0 || (выезд && FinAgreement.lateFactor(выезд) > 0) ? ['поздний', доплатаТекст].filter(Boolean).join(', ') : '';
    return `<div class="grid grid-cols-2 sm:grid-cols-3 gap-2 mb-3">
        ${плитка('Заезд', деньМесяц(v.check_in), v.room_id ? `${время('arrTime', приезд, 'Время заезда')}<div class="${СЕРЫЙ}">${приезд === null ? 'время у всех разное' : подсказкаЗаезда(приезд)}</div>` : '')}
        ${плитка('Живёт', !v.check_out ? '…' : v.room_id ? (n === null ? 'по-разному' : ночи(n)) : ночи(днейМежду(v.check_in, v.check_out)),
            `<button type="button" class="btn btn-outline btn-xs h-auto min-h-7 py-1 sm:mt-2 bg-base-100" data-gc-dates="${key}" aria-expanded="${ui.dates?.key === key}">Изменить даты</button>`, 'order-last col-span-2 sm:order-none sm:col-span-1 flex items-center justify-between gap-3 sm:block')}
        ${плитка('Выезд', v.check_out ? (ушли === null ? 'по-разному' : деньМесяц(ушли || v.check_out)) : 'не указан',
            v.room_id && вв.length ? `${время('depTime', выезд, 'Время выезда')}<div class="${СЕРЫЙ}">${выезд === null ? `время у всех разное${всего > 0 ? `, доплата ${inr(всего)}` : ''}` : поздний || (выезд ? 'вовремя' : 'время не указано')}</div>`
                : ушли ? `<div class="${СЕРЫЙ}">раньше: было ${дата(v.check_out)}</div>` : '')}
    </div>${ui.dates?.key === key ? датыHtml(ff) : ''}`;
}

// ---------- даты заезда и выезда (ВГ 30.12.2026) ----------
// Пишутся сразу в шахматку, расчёт собирается заново. Выехал из номера раньше, но живёт сам и
// питается с нами — оформляется вместе с начислением (fin_charge_set_stay)
const теЖеДаты = f => вРасчёте().filter(x => x.v.check_in === f.v.check_in && x.v.check_out === f.v.check_out);
const соседиПоДатам = f => f.v.room_id ? теЖеДаты(f).filter(x => x.v.room_id === f.v.room_id) : [f];
const комуДаты = () => { const { key, d } = ui.dates, f = forms[key];
    return d.who === 'all' ? теЖеДаты(f) : d.who ? [forms[d.who]] : соседиПоДатам(f); };
const выездРаньше = () => { const { d } = ui.dates, v = forms[ui.dates.key].v;
    return !!v.room_id && !!v.check_out && d.out > d.in && d.out < v.check_out; };
function открытьДаты(key) {
    if (ui.dates?.key === key) { ui.dates = null; return; }
    const f = forms[key], d = { who: '', in: f.v.check_in, out: f.leaveOut || f.v.check_out || '', mode: f.leaveOut ? 'self' : 'gone', until: f.selfUntil || f.v.check_out || '' };
    ui.pen = null; ui.prices = null;
    ui.dates = { key, d, d0: JSON.stringify(d) };
}
// Выбран один из номера — у него может быть и своё время: общее меняется в плитках
const одному = () => { const { who } = ui.dates.d; return who && who !== 'all' ? forms[who] : null; };
function времяОдного(d) {
    const f = d.who && d.who !== 'all' ? forms[d.who] : null;
    return !f || (сменитьВремя([f], 'arrTime', d.arr) && (f.leaveOut || сменитьВремя([f], 'depTime', d.dep)));
}
function датыHtml(ff) {
    const { key, d } = ui.dates, f = forms[key], в = соседиПоДатам(f), все = теЖеДаты(f);
    const дата_ = (k, назв) => `<label class="flex items-center gap-2">${назв} <input type="date" class="${ПОЛЕ}" data-gc-dt="${k}" value="${d[k]}"></label>`;
    const время_ = (k, назв) => `<label class="flex items-center gap-2">${назв} <input type="time" step="900" class="${ПОЛЕ} w-28" data-gc-dt="${k}" value="${e(d[k] || '')}"></label>`;
    const режим = (k, назв) => `<label class="flex items-center gap-2 cursor-pointer"><input type="radio" class="radio radio-sm" name="gcDtMode" data-gc-dt="mode" value="${k}" ${d.mode === k ? 'checked' : ''}> ${назв}</label>`;
    return `<div class="bg-base-200 rounded-lg p-3 mb-3 flex flex-col gap-3 text-sm" id="gcDates">
        <div class="flex flex-wrap items-center gap-x-4 gap-y-2">${дата_('in', 'Заезд')}${дата_('out', 'Выезд')}
            ${все.length > 1 ? `<label class="flex items-center gap-2">Кому <select class="select select-bordered select-sm" data-gc-dt="who">
                ${[...(в.length > 1 || все.length === в.length ? [['', `всем в номере (${в.length})`]] : [['', e(имяГостя(f.v))]]),
                    ...(все.length > в.length ? [['all', `всей группе (${все.length})`]] : []),
                    ...(в.length > 1 ? в.map(x => [x.v.resident_id, e(имяГостя(x.v))]) : [])]
                    .map(([k, т]) => `<option value="${k}" ${d.who === k ? 'selected' : ''}>${т}</option>`).join('')}</select></label>` : ''}</div>
        ${одному() ? `<div class="flex flex-wrap items-center gap-x-4 gap-y-2">${время_('arr', 'Приезд в')}${одному().leaveOut ? '' : время_('dep', 'Выезд в')}</div>` : ''}
        <div class="flex flex-wrap items-center gap-x-4 gap-y-2 ${выездРаньше() ? '' : 'hidden'}" id="gcDtEarly">
            ${режим('gone', 'уезжает совсем')}${режим('self', 'живёт сам и питается с нами до')}
            <input type="date" class="${ПОЛЕ}" aria-label="Питается с нами до" data-gc-dt="until" value="${d.until}"></div>
        <div class="text-gray-600" id="gcDtHint">${текстДат()}</div>
        <div class="flex flex-wrap gap-2"><button type="button" class="btn btn-outline btn-sm" data-gc-dates-done="close">Отмена</button>
            <button type="button" class="btn btn-primary btn-sm ml-auto" data-gc-dates-done="save">Сохранить</button></div>
    </div>`;
}
function текстДат() {
    const { d } = ui.dates;
    if (!d.in || !d.out) return 'Укажите обе даты';
    if (d.out <= d.in) return 'Выезд должен быть позже заезда';
    return `${ночи(днейМежду(d.in, d.out))}. ${выездРаньше() && d.mode === 'self' ? 'Номер закроется этой датой после начисления, прасад дальше — отдельным визитом'
        : 'Даты сразу изменятся в шахматке и на кухне'}`;
}
// без перерисовки: браузер шлёт событие на каждую цифру даты
function подсказкаДат() {
    document.getElementById('gcDtHint').textContent = текстДат();
    document.getElementById('gcDtEarly').classList.toggle('hidden', !выездРаньше());
}

// Пребывание из двух частей (844) или переезд (849): общий день частей двигают вместе — только в шахматке
async function стыкиЦелы(кто, d) {
    const ids = кто.map(f => f.v.resident_id);
    const { data: свои, error } = await Layout.db.from('residents').select('id, continues_from, moved_from').in('id', ids);
    if (error) { Layout.handleError(error, 'Даты'); return false; }
    const прежние = свои.flatMap(x => [x.continues_from, x.moved_from]).filter(Boolean), список = ids.join();
    const { data: части, error: ош } = await Layout.db.from('residents').select('id, check_in, check_out, continues_from, moved_from').neq('status', 'cancelled')
        .or(`continues_from.in.(${список}),moved_from.in.(${список})${прежние.length ? `,id.in.(${прежние.join()})` : ''}`);
    if (ош) { Layout.handleError(ош, 'Даты'); return false; }
    const рвётся = кто.find(({ v }) => {
        const я = свои.find(x => x.id === v.resident_id);
        return (d.in !== v.check_in && части.some(x => [я?.continues_from, я?.moved_from].includes(x.id) && x.check_out === v.check_in))
            || (d.out !== v.check_out && части.some(x => [x.continues_from, x.moved_from].includes(v.resident_id) && x.check_in === v.check_out));
    });
    if (рвётся) Layout.showNotification(`${рвётся.v.name}: пребывание из двух частей (переезд или мероприятие). Эту дату меняйте в шахматке, чтобы части не разошлись`, 'warning');
    return !рвётся;
}

async function сохранитьДаты() {
    const { key, d, d0 } = ui.dates, было = JSON.parse(d0), сам = выездРаньше() && d.mode === 'self';
    if (!d.in || !d.out || d.out <= d.in) { Layout.showNotification(текстДат(), 'warning'); return; }
    if (d.in === было.in && d.out === было.out && d.mode === было.mode && d.until === было.until) { if (времяОдного(d)) { ui.dates = null; renderForms(); } return; }
    if (сам && !(d.until > d.out)) { Layout.showNotification('«Питается с нами до» — дата должна быть позже выезда из номера', 'warning'); return; }
    if (днейМежду(d.in, d.out) > 60 && !confirm(`Получается ${ночи(днейМежду(d.in, d.out))}: ${дата(d.in)} — ${дата(d.out)}. Даты верны?`)) return;
    const кто = комуДаты(), ids = кто.map(f => f.v.resident_id);
    const конец = f => сам ? f.v.check_out : d.out;
    if (!await стыкиЦелы(кто, d)) return;
    const меняем = кто.filter(f => f.v.check_in !== d.in || f.v.check_out !== конец(f));
    if (меняем.length) {
        const места = меняем.filter(f => f.v.room_id).map(f => ({ room_id: f.v.room_id, check_in: d.in, check_out: конец(f), retreat_id: null }));
        if (места.length && !await HouseGuard.confirmSave(места)) return;
        // время и приёмы дня заезда/выезда функция пишет вместе с датой — передаём прежние
        const { data: сейчас, error: ош } = await Layout.db.from('residents')
            .select('id, arrival_time, keep_arrival_meal, early_checkin, departure_time, late_checkout').in('id', меняем.map(f => f.v.resident_id));
        if (ош) { Layout.handleError(ош, 'Даты'); return; }
        const { error } = await Layout.db.rpc('residents_set_dates', { p_items: сейчас.map(x => {
            const f = forms[x.id];
            return { id: x.id,
                ...(f.v.check_in !== d.in ? { check_in: d.in, arrival_time: x.arrival_time, keep_arrival_meal: x.keep_arrival_meal, early_checkin: x.early_checkin } : {}),
                ...(f.v.check_out !== конец(f) ? { check_out: конец(f), departure_time: x.departure_time, late_checkout: x.late_checkout } : {}) };
        }) });
        if (error) { Layout.showNotification(error.message, 'error'); return; }
        if (!await перечитать(меняем.map(f => f.v.resident_id), d)) return;
    }
    for (const rid of ids) {
        const f = forms[rid];
        выездИзНомера(f, сам ? d.out : null);
        f.leaveMode = сам ? 'self' : 'gone';
        f.selfUntil = сам ? d.until : null;
    }
    времяОдного(d);
    ui.dates = null;
    renderForms();
    if (меняем.length) Layout.showNotification(меняем.length > 1 ? `Даты изменены у ${меняем.length} человек` : 'Даты изменены', 'success');
}

// Даты в шахматке поменялись — визиты и расчёт заново; вписанное руками (кроме дней питания) остаётся
async function перечитать(ids, d) {
    const с = document.getElementById('gcFrom'), по = document.getElementById('gcTo');
    if (d.in < с.value) с.value = d.in;
    if (d.out > по.value) по.value = d.out;
    await loadVisits();
    for (const rid of ids) {
        const v = visits.find(x => x.resident_id === rid), б = forms[rid];
        if (!v) { Layout.showNotification('Даты изменены, но визит не нашёлся в списке. Откройте окно заново', 'warning'); return false; }
        delete forms[rid];
        await initForm(v);
        const f = forms[rid];
        for (const k of ['extraAmt', 'extraDesc', 'comment', 'freeOn', 'freeReason', 'person', 'extraBed', 'extraBedPrice', 'recalc', 'recalcReason']) if (k in б) f[k] = б[k];
        f.payOnly = false;
        сменитьВремя([f], 'arrTime', б.arrTime);
        сменитьВремя([f], 'depTime', б.depTime);
    }
    await загрузитьПитание(питГр?.выбор);
    return true;
}

// ---------- кто платит за номер ----------
function плательщикHtml(ff) {
    // те же даты и тот же номер, кто-то на доп. кровати — он платит за себя
    const в = ff.filter(f => !f.extraBed && !f.freeOn);
    if (!в[0]?.v.room_id || в.length < 2) return '';
    const платит = плательщикНомера(в[0].v);
    const имя = (f, i) => в.some(x => x !== f && имяГостя(x.v) === имяГостя(f.v)) ? `${f.v.name} (${i + 1})` : имяГостя(f.v);
    const кн = (вкл, attrs, текст) => `<button type="button" class="btn btn-sm h-auto min-h-8 py-1 ${вкл ? 'btn-primary' : 'btn-outline bg-base-100'}" aria-pressed="${вкл}" ${attrs}>${текст}</button>`;
    const ключ = ключНомера(в[0].v), цена = общее(в, f => f.roomPrice), делим = общее(в, f => f.people), раскрыт = ui.split === ключ;
    const что = платит ? `За весь номер ${e(String(в[0].v.room))} платит <b>${e(имяГостя(forms[платит].v))}</b>`
        : цена && делим ? `Цена номера ${inr(цена)} делится поровну${делим > 1 ? ` на ${делим}` : ''}` : 'За номер каждый платит за себя';
    return `<div class="mt-3 mb-2"><div class="flex flex-wrap items-center gap-2"><span>${что}</span>
            <button type="button" class="link font-medium" data-gc-split="${e(ключ)}" aria-expanded="${раскрыт}">Кто платит за номер</button></div>
        ${раскрыт ? `<div class="flex flex-wrap gap-2 mt-2">${кн(!платит, `data-gc-payer="" data-key="${e(ключ)}"`, 'Поровну')}
            ${в.map((f, i) => кн(платит === f.v.resident_id, `data-gc-payer="${f.v.resident_id}"`, `Весь номер: ${e(имя(f, i))}`)).join('')}</div>` : ''}</div>`;
}

// ---------- блоки «Проживание» и «Питание» ----------
const блок = (цвет, знак, назв, сумма, тело) => `<section class="rounded-xl border-l-4 px-3 sm:px-4 py-3 mt-2 ${цвет}">
    <div class="flex flex-wrap items-center justify-between gap-3"><h4 class="text-lg font-semibold flex items-center gap-2">${svg(знак)} ${назв}</h4>
    <span class="text-lg font-semibold whitespace-nowrap">${сумма}</span></div><div class="text-base-content">${тело}</div></section>`;
const строка = (слева, справа) => `<div class="flex items-center justify-between gap-3 mt-1 ${СЕРЫЙ}"><div>${слева}</div><div class="flex items-center gap-2 whitespace-nowrap">${справа}</div></div>`;
const суток = n => Number.isInteger(n) ? Utils.pluralize(n, { ru: ['сутки', 'суток', 'суток'] }, 'ru') : `${String(n).replace('.', ',')} суток`;
const суммаИли = x => x > 0 ? inr(x) : '—';

function проживаниеHtml(rid, f) {
    const v = f.v, r = расчёт(f);
    if (!v.room_id) return '';
    const платит = плательщикНомера(v), сосед = платит && платит !== rid && !f.extraBed;
    const целиком = v.whole_room || платит === rid;
    const есть = r.заНочь > 0;
    // выезд — в той же строке: «5 суток × ₹ 1 000», ниже — из чего они сложились
    const поздно = r.доплатаРасчёт > 0 || f.ag?.late_fee, доля = есть ? доляВыезда(r.доплата, r.заНочь) : 0;
    const выезд = `выезд${f.depTime ? ` в ${f.depTime}` : ''}`;
    const изЧего = !поздно ? '' : доля ? `${ночи(f.nights)} + ${доля === 1 ? 'сутки' : 'полсуток'} за ${выезд}`
        : r.доплата > 0 ? `+ ${inr(r.доплата)} за поздний ${выезд}` : `${выезд} — без доплаты`;
    const как = сосед ? `за номер платит ${e(имяГостя(forms[платит].v))}`
        : `${доля ? суток(f.nights + доля) : ночи(f.nights)}${есть ? ` × ${inr(r.заНочь)}` : ''}${есть && !f.extraBed && !платит && f.people > 1 ? ` <span class="whitespace-nowrap">(номер ${inr(f.roomPrice)} ÷ ${f.people})</span>` : ''}`;
    return блок('bg-violet-50 border-violet-500 text-violet-900', ЗНАК.дом, 'Проживание', суммаИли(round2(r.проживание + r.доплата)),
        строка(`<span title="${e(есть ? FinAgreement.formula({ nights: f.nights, roomPrice: f.roomPrice, people: f.people, nightPrice: r.заНочь, extraBed: f.extraBed,
            late: r.поздний, depTime: f.depTime, lateFee: r.доплата, total: round2(r.проживание + r.доплата) }) : '')}">${как}</span>
            ${FinAgreement.chips({ extraBed: f.extraBed, whole: целиком, people: целиком && !платит ? f.people : 0, night: ArrivalTime.isNight(f.arrTime) })}
            ${изЧего ? `<div>${изЧего}</div>` : ''}`, карандаш(rid, f, 'stay', 'Проживание'))
        + правкаHtml(rid, f, 'stay')
        + (f.movedNote ? `<div class="${СЕРЫЙ} mt-1">${e(f.movedNote)}</div>` : '')
        + (безЦены(f) && ui.pen?.rid !== rid ? `<div class="rounded-lg bg-amber-50 border border-amber-300 text-amber-900 p-3 mt-2" data-gc-zero="${rid}"><div class="font-medium">⚠ У номера нет цены, проживание не посчитано</div>
            <div class="flex flex-wrap gap-2 mt-2"><button type="button" class="btn btn-sm bg-base-100 border-gray-300" data-gc-pen="${rid}" data-k="stay">Вписать цену</button>
            <button type="button" class="btn btn-sm bg-base-100 border-gray-300" data-gc-nostay="${rid}">Проживание не берём</button></div></div>` : '')
        + (f.ag?.room_price && !f.roomPriceCalc && !(f.roomPrice > 0) && !f.extraBed && !сосед ? `<div class="${СЕРЫЙ} mt-1">Проживание не берём</div>` : ''));
}

// «Не ест: 24.12, 25.12 без обеда» — чтобы не открывать календарь. Край без приёма — не пропуск
function кратко(f) {
    const д = f.meals, d = s => `${s.slice(8, 10)}.${s.slice(5, 7)}`;
    if (!д.some(m => m.b || m.l)) return 'не питается';
    const край = (m, k) => (m.d === f.v.check_in && k === 'b') || (m.d === (f.leaveOut || f.v.check_out) && k === 'l');
    const нет = д.map(m => {
        const b = !m.b && !край(m, 'b'), l = !m.l && !край(m, 'l');
        return b && l || (b && край(m, 'l')) || (l && край(m, 'b')) ? d(m.d) : b ? `${d(m.d)} без завтрака` : l ? `${d(m.d)} без обеда` : '';
    }).filter(Boolean);
    return !нет.length ? 'ест каждый день' : нет.length > 8 ? `не ест: дней ${нет.length}` : `не ест: ${нет.join(', ')}`;
}

function питаниеHtml(rid, f) {
    const v = f.v, r = расчёт(f), цвет = 'bg-orange-50 border-orange-500 text-orange-900';
    // питание группы по заявке: у главного — числа по дням, у остальных — в чьём оно счёте
    if (f.заявки) return блок(цвет, ЗНАК.еда, 'Питание по заявке', суммаИли(r.питание),
        строка(`Завтраки ${r.завтраков}${f.bPrice > 0 ? ` × ${inr(f.bPrice)}` : ''}<br>Обеды ${r.обедов}${f.lPrice > 0 ? ` × ${inr(f.lPrice)}` : ''}`, карандаш(rid, f, 'food', 'Питание'))
        + правкаHtml(rid, f, 'food')
        + f.заявки.map(z => `<div class="flex flex-wrap items-center gap-2 mt-2"><span class="font-medium">${e(z.name)}</span><button type="button" class="btn btn-outline btn-sm bg-base-100" data-gc-food-edit="${z.id}">Изменить числа, их увидит и кухня</button></div>
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-2">${z.days.map(m => `<div class="rounded-lg bg-base-100 border border-base-300 px-2 py-1 text-sm"><div class="font-medium">${дата(m.d).replace(/\s*\d{4}$/, '')}</div><div>Завтрак ${m.b || 'нет'}</div><div>Обед ${m.l || 'нет'}</div></div>`).join('')}</div>`).join('')
        + (f.meals.some(m => m.b || m.l) ? `<div class="text-amber-800 mt-2">⚠ Кроме заявки посчитано и питание из шахматки: снимите его выше, в «Питании группы»</div>` : ''));
    if (v.has_meals === false && !f.mealsOn && питГр?.заявки.length) return блок(цвет, ЗНАК.еда, 'Питание', '—', `<div class="${СЕРЫЙ} mt-1">По заявке группы, в счёте у главного${питГр.name ? `: ${e(питГр.name)}` : ''}</div>`);
    if (v.has_meals === false && !f.mealsOn) return блок(цвет, ЗНАК.еда, 'Питание', '—', строка('В шахматке питание выключено',
        `<button type="button" class="btn btn-outline btn-sm bg-base-100" data-gc-meals-on="${rid}" title="Включится и в шахматке, кухня посчитает его">Включить питание</button>`));
    const раскрыт = ui.cal === rid;
    return блок(цвет, ЗНАК.еда, 'Питание', суммаИли(r.питание),
        (f.period ? `<div class="flex flex-wrap items-center gap-2 mt-1 text-sm">Начислить за
            <input type="date" class="${ПОЛЕ}" aria-label="Начислить с" data-gc-period="${rid}" data-k="from" value="${f.period.from}" min="${v.check_in}" max="${v.check_out}"> —
            <input type="date" class="${ПОЛЕ}" aria-label="Начислить по" data-gc-period="${rid}" data-k="to" value="${f.period.to}" min="${v.check_in}" max="${v.check_out}">
            ${v.charged_to ? `<span class="text-gray-600">уже начислено по ${дата(v.charged_to)}</span>` : ''}</div>` : '')
        + строка(`Завтраки ${r.завтраков}${f.bPrice > 0 ? ` × ${inr(f.bPrice)}` : ''}<br>Обеды ${r.обедов}${f.lPrice > 0 ? ` × ${inr(f.lPrice)}` : ''}`, карандаш(rid, f, 'food', 'Питание'))
        + правкаHtml(rid, f, 'food')
        + (f.meals.length ? `<div class="flex flex-wrap items-center gap-x-3 gap-y-1 mt-2">
            <button type="button" class="btn btn-outline btn-sm bg-base-100" data-gc-cal="${rid}" aria-expanded="${раскрыт}">${svg(ЗНАК.календарь, 'w-4 h-4')} ${раскрыт ? 'Свернуть дни' : 'Дни питания'} ${svg(раскрыт ? ЗНАК.вверх : ЗНАК.вниз, 'w-4 h-4')}</button>
            <span class="${СЕРЫЙ}">${кратко(f)}</span></div>${раскрыт ? календарьHtml(rid, f) : ''}` : `<div class="${СЕРЫЙ} mt-1">Дней питания нет</div>`));
}

// ---------- дни питания: календарь месяца, один человек или все сразу ----------
const когоКормим = () => ui.calAll ? сПитанием(вРасчёте()) : [forms[ui.cal]].filter(Boolean);
const приёмыДня = (ff, d) => ff.map(f => f.meals.find(m => m.d === d)).filter(Boolean);

function календарьHtml(rid, f) {
    const всех = сПитанием(вРасчёте()).length;
    if (всех < 2) ui.calAll = false;
    const ff = когоКормим();
    const дни = [...new Set(ff.flatMap(x => x.meals.map(m => m.d)))].sort();
    const месяцы = [...new Set(дни.map(d => d.slice(0, 7)))];
    if (!месяцы.includes(ui.month)) ui.month = месяцы[0];
    if (!дни.includes(ui.from)) ui.from = дни[0];
    if (!дни.includes(ui.to) || ui.to < ui.from) ui.to = ui.from;
    const мес = дни.filter(d => d.startsWith(ui.month));
    const кн = (вкл, attrs, текст) => `<button type="button" class="btn btn-sm ${вкл ? 'btn-primary' : 'btn-outline bg-base-100'}" aria-pressed="${вкл}" ${attrs}>${текст}</button>`;
    const клетка = (d, k, назв) => {
        const мм = приёмыДня(ff, d), n = мм.filter(m => m[k]).length;
        const вид = n === мм.length ? 'bg-green-100 text-green-800' : n ? 'bg-amber-100 text-amber-900' : 'bg-red-100 text-red-800 line-through';
        return `<button type="button" class="block w-full rounded py-1 mt-1 text-xs ${вид}" data-gc-day="${d}" data-m="${k}"
            aria-label="${деньМесяц(d)}, ${назв}: ${n === мм.length ? 'ест' : n ? `едят ${n} из ${мм.length}` : 'не ест'}">${назв}${n && n < мм.length ? ` ${n}/${мм.length}` : ''}</button>`;
    };
    // пропуск до первого дня недели — чтобы числа стояли под своими днями
    const отступ = i => i ? 0 : (DateUtils.parseDate(мес[0]).getDay() + 6) % 7;
    return `<div class="mt-3">
        ${всех > 1 ? `<div class="flex flex-wrap items-center gap-2 mb-2 text-sm">Кому меняем ${кн(!ui.calAll, 'data-gc-cal-who=""', e(имяГостя(f.v)))}${кн(ui.calAll, 'data-gc-cal-who="1"', `Всем сразу (${всех})`)}</div>` : ''}
        <div class="bg-base-100 rounded-lg p-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <label class="flex items-center gap-2">С <input type="date" class="${ПОЛЕ}" data-gc-range="from" value="${ui.from}" min="${дни[0]}" max="${дни[дни.length - 1]}"></label>
            <label class="flex items-center gap-2">по <input type="date" class="${ПОЛЕ}" data-gc-range="to" value="${ui.to}" min="${дни[0]}" max="${дни[дни.length - 1]}"></label>
            <button type="button" class="btn btn-outline btn-sm" data-gc-range-all>Все дни</button>
            <label class="flex items-center gap-2 cursor-pointer"><input type="checkbox" class="checkbox checkbox-sm" data-gc-range="b" ${ui.b ? 'checked' : ''}> завтрак</label>
            <label class="flex items-center gap-2 cursor-pointer"><input type="checkbox" class="checkbox checkbox-sm" data-gc-range="l" ${ui.l ? 'checked' : ''}> обед</label>
            <span class="flex items-center gap-2 whitespace-nowrap">отметить
                <button type="button" class="btn btn-outline btn-sm text-red-700" data-gc-range-set="0">Не ест</button>
                <button type="button" class="btn btn-outline btn-sm text-green-800" data-gc-range-set="1">Ест</button></span>
        </div>
        ${месяцы.length > 1 ? `<div class="flex flex-wrap gap-2 mt-2">${месяцы.map(m => кн(m === ui.month, `data-gc-month="${m}"`, МЕСЯЦЫ[Number(m.slice(5)) - 1])).join('')}</div>` : ''}
        <div class="grid grid-cols-4 sm:grid-cols-7 gap-1 mt-2">
            ${['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'].map(x => `<div class="hidden sm:block text-center text-xs text-gray-600">${x}</div>`).join('')}
            ${'<div class="hidden sm:block"></div>'.repeat(отступ(0))}
            ${мес.map(d => `<div class="bg-base-100 border border-base-300 rounded-lg p-1 text-center">
                <div class="text-xs font-semibold text-base-content">${Number(d.slice(8))}<span class="sm:hidden font-normal text-gray-600"> ${ДНИ[DateUtils.parseDate(d).getDay()]}</span></div>
                ${клетка(d, 'b', 'завтрак')}${клетка(d, 'l', 'обед')}</div>`).join('')}
        </div>
        <div class="${СЕРЫЙ} mt-2">Нажмите на приём, чтобы снять или вернуть. Кухня увидит изменения после «Начислить»</div>
    </div>`;
}

// Диапазоном «Ест»: завтрак заезда и обед выезда — только если их считает кухня; нажатием — любой
function отметитьДни(on) {
    if (!ui.from || !ui.to || ui.from > ui.to || !(ui.b || ui.l)) { Layout.showNotification('Проверьте даты и отметьте завтрак или обед', 'warning'); return; }
    for (const f of когоКормим()) f.meals.forEach((m, i) => {
        if (m.d < ui.from || m.d > ui.to) return;
        const кухня = f.base?.find(x => x.d === m.d);
        if (ui.b) m.b = on && !(m.d === f.v.check_in && !кухня?.b);
        if (ui.l) m.l = on && !(m.d === (f.leaveOut || f.v.check_out) && !кухня?.l);
    });
    ui.month = ui.from.slice(0, 7);
    renderForms();
}

// ---------- карточка человека ----------
// Правка начисленного: на сколько изменится, в валюте начисления
function правка(f, r = расчёт(f)) {
    const сп = изменения(f), cur = сп[0].cur, курс = cur === 'INR' ? 1 : Number(FinParticipants.rates()[cur]) || 1;
    return { cur, d: round2(разницаИзменений(сп) + r.доп / курс), есть: сп.some(x => x.меняется) || r.доп > 0 };
}
const соЗнаком = (d, cur) => `${d < 0 ? '−' : '+'}${FinUtils.fmtMoney(Math.abs(d), cur)}`;
const суммаФормы = (f, r) => {
    if (!режимИзменений(f)) return inr(r.итого);
    const п = правка(f, r);
    return п.есть ? соЗнаком(п.d, п.cur) : '<span class="text-sm font-normal text-gray-600">без изменений</span>';
};

function ужеHtml(rid, f, r) {
    const v = f.v, было = FinUtils.fmtMoney(v.charged, v.charge_currency || 'INR');
    if (Number(v.charged) <= 0) return '';
    if (f.recalc) return `<div class="bg-base-200 rounded-lg px-3 py-3 text-sm mt-2 flex flex-col gap-2">
        <div><b>Перерасчёт: было ${было} → станет ${inr(r.итого)}.</b> Прежние начисления визита отменятся с записью «было → стало»; переплата — сдача гостю, недоплата — долг.</div>
        <div class="flex flex-wrap items-center gap-2">
            <input type="text" class="${ПОЛЕ} flex-1 min-w-48" placeholder="Причина перерасчёта * (например: уезжает на день раньше)" data-gc-f="${rid}" data-k="recalcReason" value="${e(f.recalcReason || '')}">
            <button type="button" class="link" data-gc-recalc="${rid}" data-on="0">не пересчитывать — добавить к начисленному</button>
        </div></div>`;
    if (режимИзменений(f)) return `<div class="bg-base-200 rounded-lg px-3 py-3 text-sm mt-2 flex flex-col gap-1">
        <div class="font-medium">Уже начислено ${было}</div>
        ${сводкаИзменений(изменения(f))}
        ${r.доп > 0 ? `<div>Дополнительно: добавится ${inr(r.доп)}</div>` : ''}</div>`;
    return `<div class="bg-amber-50 border border-amber-300 text-amber-900 rounded-lg px-3 py-3 text-sm mt-2">По этому визиту уже начислено ${было}. Новое начисление добавится к нему.
        <button type="button" class="link font-semibold" data-gc-recalc="${rid}" data-on="1">Пересчитать вместо добавления</button></div>`;
}

function толькоОплатаHtml(rid, f) {
    const v = f.v, net = Number(v.balance?.net) || 0, cur = v.balance?.currency || 'INR';
    const сп = f.old?.length ? изменения(f).filter(x => x.меняется) : [];
    return `<div class="border border-base-300 rounded-xl bg-base-100 pl-3 pr-2 py-3 mt-2 flex flex-wrap items-center gap-2" data-gc-form="${rid}">
        <div class="w-full flex items-center gap-3">${кружок(v)}<div class="flex-1 min-w-0"><span class="font-semibold text-lg">${e(имяГостя(v))}</span>
            <span class="block ${СЕРЫЙ}">${v.room ? `№${e(String(v.room))}` : 'Самостоятельно'} · ${период(v)}</span></div>
            ${selected.size > 1 ? `<button type="button" class="btn btn-ghost btn-square btn-sm" data-gc-rm="${rid}" aria-label="Убрать, платит отдельно: ${e(имяГостя(v))}" title="Убрать: платит отдельно">${svg(ЗНАК.крест)}</button>` : ''}</div>
        <span class="text-sm">уже начислено ${FinUtils.fmtMoney(v.charged, v.charge_currency || 'INR')}${net > 0.005 ? ` · <span class="text-error">долг ${FinUtils.fmtMoney(net, cur)}</span>` : net < -0.005 ? ` · <span class="text-success">аванс ${FinUtils.fmtMoney(-net, cur)}</span>` : ' · оплачено'} — войдёт в оплату</span>
        <button type="button" class="btn btn-ghost btn-sm ml-auto text-primary" data-gc-recalc="${rid}" data-on="1" title="Даты или питание поменялись — прежние начисления отменятся, новое по шахматке; переплату выдадите сдачей">пересчитать</button>
        <button type="button" class="btn btn-ghost btn-sm ${сп.length ? 'text-warning font-semibold' : ''}" data-gc-addcharge="${rid}">${сп.length ? 'начислить изменения' : 'изменить / добавить'}</button>
        ${сп.length ? `<div class="w-full text-sm text-warning">По шахматке изменилось: ${сп.map(x => `${БЛОКИ[x.kind]} ${FinUtils.fmtMoney(x.было, x.cur)} → ${FinUtils.fmtMoney(x.станет, x.cur)}`).join(', ')}</div>` : ''}
    </div>`;
}

// Свёрнут — одна строка: кто, где, когда и сколько; раскрыт — блоки и действия.
// Не хватает карточки человека — раскрыт сам: без неё не записать
// (таких несколько — только первый, остальные напомнят строкой)
const нужнаКарточка = f => !f.payOnly && !f.freeOn && f.person.mode !== 'linked' && !карточкаНеНужна(f);
const раскрытЛи = (rid, f) => ui.open[rid] ?? (selected.size === 1 || f.recalc || [...selected].find(x => forms[x] && нужнаКарточка(forms[x])) === rid);
function человекHtml(rid, f, плитки) {
    const v = f.v, r = расчёт(f), id = f.person.mode === 'new' ? null : f.person.id, открыт = раскрытЛи(rid, f), несколько = selected.size > 1;
    const доп = ui.extra.has(rid) || f.extraAmt > 0, коммент = ui.comment.has(rid) || f.comment;
    const где = v.room ? `№${e(String(v.room))} · ` : '';
    const строкой = f.freeOn ? 'без оплаты' : [r.проживание + r.доплата > 0 && `<span class="whitespace-nowrap">Проживание ${inr(round2(r.проживание + r.доплата))}</span>`, r.питание > 0 && `<span class="whitespace-nowrap">Питание ${inr(r.питание)}</span>`, r.доп > 0 && `<span class="whitespace-nowrap">Дополнительно ${inr(r.доп)}</span>`].filter(Boolean).join(' · ');
    const кн = (attrs, текст, cls = 'btn-outline bg-base-100') => `<button type="button" class="btn btn-sm font-normal ${cls}" ${attrs}>${текст}</button>`;
    return `<div class="rounded-xl border border-base-300 bg-base-100 mt-2" data-gc-form="${rid}"><div class="flex items-center gap-1 pr-2">
            <button type="button" class="flex flex-1 items-center gap-3 px-3 py-3 min-w-0 text-left" data-gc-open="${rid}" aria-expanded="${открыт}">
                ${кружок(v)}<span class="flex-1 min-w-0"><span class="font-semibold text-lg">${e(имяГостя(v))}</span>${несколько && вместе && !послеЗаписи && !спросить() && ключЧеловека(v) === ктоГлавный() ? ' <span class="badge badge-neutral">главный</span>' : ''}
                    <span class="block ${СЕРЫЙ}">${где}${период(v)}</span>${строкой && !открыт ? `<span class="block ${СЕРЫЙ}">${строкой}</span>` : ''}${!открыт && нужнаКарточка(f) && f.person.mode === 'new' && !имяНовой(f) ? '<span class="block text-sm text-amber-800">Впишите имя или выберите карточку</span>' : ''}</span>
                ${f.freeOn ? '' : `<b class="text-lg whitespace-nowrap">${суммаФормы(f, r)}</b>`}${svg(открыт ? ЗНАК.вверх : ЗНАК.вниз)}</button>
            ${несколько ? `<button type="button" class="btn btn-ghost btn-square btn-sm" data-gc-rm="${rid}" aria-label="Убрать, платит отдельно: ${e(имяГостя(v))}" title="Убрать: платит отдельно">${svg(ЗНАК.крест)}</button>` : ''}</div>
        ${!открыт ? '' : `<div class="px-3 pb-3">${f.freeOn ? `<div class="bg-base-200 rounded-lg p-3 text-sm">
            <label class="flex flex-wrap items-center gap-2"><b>Без оплаты.</b> Причина *
                <input type="text" list="gcFreeReasons" class="${ПОЛЕ} flex-1 min-w-48" data-gc-f="${rid}" data-k="freeReason" value="${e(f.freeReason)}"></label>
            <datalist id="gcFreeReasons"><option value="Гость ШРСК"><option value="За счёт ШРСК"><option value="Пожертвование"></datalist>
            <div class="text-gray-600 mt-2">Начисления не будет, напоминание исчезнет.
                <button type="button" class="link link-primary" data-gc-free="${rid}">Начислять как обычно</button></div></div>` : `${плитки}
        ${ужеHtml(rid, f, r)}
        ${f.person.mode === 'linked' ? '' : personHtml(rid, f)}
        ${проживаниеHtml(rid, f)}
        ${питаниеHtml(rid, f)}
        ${доп ? блок('bg-base-200 border-gray-400', ЗНАК.плюс, 'Дополнительно', суммаИли(r.доп), `<div class="flex flex-wrap items-center gap-2 mt-2">
                <input type="number" min="0" step="any" class="${ПОЛЕ} w-28" aria-label="Сумма, ₹" placeholder="₹" data-gc-f="${rid}" data-k="extraAmt" value="${f.extraAmt || ''}">
                <input type="text" class="${ПОЛЕ} flex-1 min-w-40" aria-label="За что" placeholder="За что (такси, стирка…)" data-gc-f="${rid}" data-k="extraDesc" value="${e(f.extraDesc)}"></div>`) : ''}
        ${коммент ? `<input type="text" class="${ПОЛЕ} w-full mt-2" aria-label="Комментарий к начислению" placeholder="Комментарий к начислению" data-gc-f="${rid}" data-k="comment" value="${e(f.comment)}">` : ''}`}
        <div class="flex flex-wrap gap-2 mt-3">
            ${!f.freeOn && !доп ? кн(`data-gc-extra="${rid}"`, '+ Дополнительно: такси, стирка') : ''}
            ${!f.freeOn && !коммент ? кн(`data-gc-comment="${rid}"`, 'Комментарий', 'btn-ghost') : ''}
            ${f.freeOn ? '' : кн(`data-gc-free="${rid}"`, 'Без оплаты', 'btn-ghost')}
            ${Number(v.charged) > 0 && !f.recalc && !f.freeOn ? кн(`data-gc-recalc="${rid}" data-on="1"`, 'Пересчитать заново', 'btn-ghost') : ''}
            ${v.vaishnava_id ? кн(`data-gc-card="${v.vaishnava_id}"`, 'Счёт и платежи', 'btn-ghost') : ''}
            ${id ? `<a class="btn btn-ghost btn-sm font-normal" href="../vaishnavas/person.html?id=${encodeURIComponent(id)}" target="_blank">Карточка человека</a>` : ''}
        </div></div>`}</div>`;
}

function renderForms() {
    const wrap = document.getElementById('gcForms');
    // люди одного номера с одними датами — рядом
    const группы = new Map();
    const главный = ктоГлавный();
    if (главный) selected = new Set([...selected].sort((a, b) => (ключЧеловека(forms[b]?.v || {}) === главный) - (ключЧеловека(forms[a]?.v || {}) === главный)));
    for (const rid of selected) {
        const f = forms[rid];
        if (!f) continue;
        const k = f.payOnly ? rid : ключНомера(f.v) || rid;
        группы.set(k, [...(группы.get(k) || []), f]);
    }
    порядок = new Map([...группы.values()].flat().map((f, i) => [f.v.resident_id, i + 1]));
    // один номер — заезд и выезд общие, сверху; разные — внутри каждого
    const общий = группы.size === 1;
    const еда = питаниеГруппыHtml(), цены = ценыHtml();
    wrap.innerHTML = соседиHtml() + ктоПлатитHtml() + [...группы.values()].map((ff, i) => {
        const f = ff[0];
        if (f.payOnly) return (i ? '' : цены + группаHtml() + еда) + толькоОплатаHtml(f.v.resident_id, f);
        const живые = ff.filter(x => !x.freeOn), плитки = живые.length ? плиткиHtml(живые) : '';
        // раньше других раскрытый в номере показывает заезд и выезд — они у соседей те же
        const первый = живые.find(x => раскрытЛи(x.v.resident_id, x));
        return (общий ? плитки : '') + (i ? '' : цены + группаHtml() + еда) + ff.map(x => человекHtml(x.v.resident_id, x, !общий && x === первый ? плитки : '')).join('') + плательщикHtml(живые);
    }).join('') + (послеЗаписи ? '' : `<button type="button" class="btn btn-outline bg-base-100 mt-3" onclick="FinGuests.expandPicker()">+ Добавить гостей из других номеров</button>`);
    renderTotal();
}

// «Счёт и платежи» открываются поверх; начислили или отменили там — расчёт здесь собираем заново
async function открытьСчёт(pid) {
    await FinPay.open([pid], { счёт: true, внутри: true });
    const окно = document.getElementById('payWin');
    if (!окно?.open) return;
    окно.addEventListener('close', async () => {
        if (!document.getElementById('guestChargeModal').open) return;
        const было = Object.fromEntries([...selected].map(rid => [rid, forms[rid]?.v]));
        await loadVisits();
        for (const [rid, v0] of Object.entries(было)) {
            const v = visits.find(x => x.resident_id === rid);
            if (!v || !v0) continue;
            if (Number(v.charged) === Number(v0.charged)) { v0.balance = v.balance; continue; }
            delete forms[rid];
            await initForm(v);
            Layout.showNotification(`${v.name}: начисления изменились — расчёт обновлён`, 'info');
        }
        renderForms();
    }, { once: true });
}

function personHtml(rid, f) {
    // за номер платит сосед, своего начислять нечего — визит закроется без карточки
    if (карточкаНеНужна(f)) {
        return `<div class="text-xs opacity-70 mb-2">Карточка не нужна — за номер платит ${e(forms[плательщикНомера(f.v)].v.name)}</div>`;
    }
    const cands = f.person.candidates || [];
    const событ = c => (c.events || []).slice(0, 4).map(x => `${e(x.name)} ${x.from ? DateUtils.formatShort(DateUtils.parseDate(x.from)) : ''}`).join(', ');
    return `<div class="border border-warning/40 bg-warning/5 rounded-lg p-2 mb-2">
        <div class="text-xs font-semibold mb-1">Кто это? В шахматке только имя — выберите карточку или заведите новую</div>
        ${cands.map(c => `<label class="flex items-start gap-2 text-xs py-0.5 cursor-pointer">
            <input type="radio" class="radio radio-xs mt-0.5" name="gcp_${rid}" value="${c.id}" data-gc-person="${rid}" ${f.person.mode === 'existing' && f.person.id === c.id ? 'checked' : ''}>
            <span><b>${e(c.name)}</b>${c.phone ? ' · ' + e(c.phone) : ''}${c.email ? ' · ' + e(c.email) : ''}
                ${c.events?.length ? `<br><span class="opacity-60">Был: ${событ(c)}</span>` : '<br><span class="opacity-60">Приездов в базе нет</span>'}</span>
        </label>`).join('')}
        <label class="flex items-center gap-2 text-xs py-0.5 cursor-pointer">
            <input type="radio" class="radio radio-xs" name="gcp_${rid}" value="new" data-gc-person="${rid}" ${f.person.mode === 'new' ? 'checked' : ''}>
            <span><b>Новая карточка</b>${cands.length ? ' — это другой человек' : ''}</span>
        </label>
        <div class="grid grid-cols-2 md:grid-cols-5 gap-1 mt-1 ${f.person.mode === 'new' ? '' : 'hidden'}">
            ${[['spiritual_name', 'Духовное имя'], ['first_name', 'Имя'], ['last_name', 'Фамилия'], ['phone', 'Телефон'], ['email', 'Почта']]
                .map(([k, ph]) => `<input type="${k === 'email' ? 'email' : 'text'}" class="input input-bordered input-xs" placeholder="${ph}"
                    data-gc-np="${rid}" data-k="${k}" value="${e(f.person.np?.[k] || '')}">`).join('')}
            <div class="col-span-2 md:col-span-5 text-[11px] opacity-60">Телефон и почта — если есть. Без них заведётся черновая карточка, как в шахматке</div>
        </div>
    </div>`;
}

// Выезд из номера раньше, чем в шахматке (ВГ, 03.10): ночи — по новую дату, питание этого
// визита — тоже (в день выезда без обеда). Уехал совсем — кухня перестаёт кормить; живёт сам —
// с этой даты «Самостоятельное проживание» с питанием, его прасад — отдельным визитом
function выездИзНомера(f, iso) {
    const v = f.v;
    if (!iso || iso >= v.check_out || iso <= v.check_in) iso = null;
    f.leaveOut = iso;
    const до = iso || v.check_out;
    f.nights = Math.max(днейМежду(v.check_in, до), 0);
    const обрезать = list => (list || []).filter(m => m.d <= до).map(m => m.d === до && iso ? { ...m, l: false } : { ...m });
    if (f.mealsAll) { f.meals = обрезать(f.mealsAll); f.base = обрезать(f.baseAll); }
}

// Начисление за промежуток: в ленте только дни с from по to
function периодПитания(f, from, to) {
    if (!from || !to || from > to) return;
    f.period = { from, to };
    const в = list => (list || []).filter(m => m.d >= from && m.d <= to).map(m => ({ ...m }));
    f.meals = в(f.mealsAll);
    f.base = в(f.baseAll);
}

const заСколько = n => ({ 1: 'одного гостя', 2: 'двоих', 3: 'троих', 4: 'четверых' }[n] || Utils.pluralize(n, { ru: ['гостя', 'гостей', 'гостей'] }, 'ru'));
function renderTitle() {
    const vv = [...selected].map(rid => forms[rid]?.v).filter(Boolean), выбор = pickerOpen || !vv.length;
    const номера = [...new Set(vv.filter(v => v.room).map(v => String(v.room)))];
    document.getElementById('gcTitle').textContent = выбор ? 'Кому начисляем' : послеЗаписи ? 'Исправить начисление' : 'Начислить';
    document.getElementById('gcHint').textContent = выбор ? 'Отметьте гостей из шахматки. Ночи, цена номера и питание подставятся сами'
        : !номера.length ? 'Живёт самостоятельно, начисляется питание'
        : номера.length === 1 ? (v => `${v.building || ''}, номер ${v.room}, ${(т => Number(т?.capacity) < Number(v.capacity) ? `${т.capacity}-местный + доп. кровать` : `${v.capacity}-местный`)([...selected].map(rid => forms[rid]).find(x => x?.v === v)?.roomType)}`)(vv.find(v => v.room)) : `Номера ${номера.join(', ')}`;
}
let безОплаты = false;
function renderTotal() {
    renderTitle();
    const ff = [...selected].map(rid => forms[rid]).filter(Boolean), rr = ff.map(расчёт), выбор = pickerOpen || !selected.size;
    const сумма = k => round2(rr.reduce((a, r) => a + r[k], 0));
    // часть уже начислена — это сумма по расчёту, а не то, что осталось заплатить
    const частью = ff.some(f => f.payOnly || f.recalc || режимИзменений(f));
    const толькоОплата = ff.length && ff.every(f => f.payOnly);
    // только правка уже начисленного (остальные — сразу в оплату): внизу само изменение, а не вся сумма (ВГ 30.12.2026)
    const пр = !послеЗаписи && !выбор && !толькоОплата && ff.every(f => f.payOnly || (!f.freeOn && режимИзменений(f)))
        ? (пп => пп.every(x => x.cur === пп[0].cur) ? { cur: пп[0].cur, d: round2(пп.reduce((a, x) => a + x.d, 0)), есть: пп.some(x => x.есть) } : null)(ff.filter(f => !f.payOnly).map(f => правка(f))) : null;
    const итогСтрокой = (назв, сумма) => `<div class="flex items-baseline justify-between gap-3 sm:block"><div class="text-gray-600">${назв}</div><div class="text-2xl font-bold whitespace-nowrap">${сумма}</div></div>`;
    document.getElementById('gcTotal').innerHTML = выбор ? (selected.size ? `Отмечено: ${selected.size}` : 'Отметьте гостей в списке')
        : толькоОплата ? '<div class="text-gray-600">Уже начислено, осталось принять оплату</div>'
        : пр ? (пр.есть ? итогСтрокой('Изменение', соЗнаком(пр.d, пр.cur)) : '<div class="text-gray-600">Уже начислено, изменений нет</div>')
        : `${итогСтрокой(`${частью ? 'По расчёту' : 'Итого'} за ${заСколько(selected.size)}`, inr(сумма('итого')))}${ff.some(безЦены) ? '<div class="text-sm text-amber-800">⚠ Без проживания: у номера нет цены</div>' : ''}`;
    const платные = ff.some(f => !f.freeOn), пересчёт = ff.some(f => f.recalc);
    const кнопка = document.getElementById('gcSave'), только = document.getElementById('gcOnly');
    кнопка.disabled = !selected.size || (!!пр && !пр.есть);
    безОплаты = !!пр && пр.d <= 0;   // стало меньше — платить нечего, переплату выдаст окно сдачи
    // «Начислить и принять оплату» — главный путь; «Только начислить» — платить будут позже
    const вОплату = платные && вместе && !послеЗаписи;
    кнопка.textContent = толькоОплата ? 'Принять оплату' : послеЗаписи ? 'Сохранить и вернуться к оплате' : !платные ? 'Сохранить'
        : безОплаты ? 'Сохранить изменения' : пр ? 'Сохранить и принять оплату'
        : !вместе && ff.length > 1 ? 'Начислить каждому' : `${пересчёт ? 'Пересчитать' : 'Начислить'} и принять оплату`;
    только.textContent = пр ? 'Только сохранить' : пересчёт ? 'Только пересчитать' : 'Только начислить';
    только.disabled = кнопка.disabled;
    только.classList.toggle('hidden', выбор || !вОплату || !!толькоОплата || безОплаты);
}

// ==================== СОХРАНЕНИЕ ====================
const карточкаНеНужна = f => !f.recalc && !режимИзменений(f) && заНомерПлатитДругой(f) && расчёт(f).итого <= 0;

// Вписанное имя — против дублей: то же имя у двоих в окне или похожая карточка в справочнике.
// Похожих показываем один раз; осталась «Новая карточка» и нажали ещё раз — значит, другой человек
const имяНовой = f => ['spiritual_name', 'first_name', 'last_name'].map(k => (f.person.np[k] || '').trim()).filter(Boolean).join(' ');
async function новаяНеДубль(f) {
    const имя = имяНовой(f);
    const тёзка = [...selected].map(rid => forms[rid]).find(x => x !== f && !x.payOnly && !x.freeOn && x.person.mode === 'new'
        && !карточкаНеНужна(x) && имяНовой(x).toLowerCase() === имя.toLowerCase());
    if (тёзка) {
        Layout.showNotification(`«${имя}» вписан у двоих — впишите разные имена или выберите «Весь номер: имя» под «Изменить»`, 'warning');
        return false;
    }
    if (f.person.asked === имя) return true;
    const { data, error } = await Layout.db.rpc('fin_guest_person_candidates',
        { p_name: имя, p_phone: f.person.np.phone || null, p_email: f.person.np.email || null });
    if (error) { Layout.handleError(error, 'Справочник'); return false; }
    const новые = (data || []).filter(c => !(f.person.candidates || []).some(x => x.id === c.id));
    f.person.asked = имя;
    if (!новые.length) return true;
    f.person.candidates = data;
    renderForms();
    document.querySelector(`[data-gc-form="${f.v.resident_id}"]`)?.scrollIntoView({ block: 'start' });
    Layout.showNotification(`«${имя}» уже есть в справочнике — выберите карточку. Если это другой человек, нажмите «Начислить» ещё раз`, 'warning');
    return false;
}

const заНомерПлатитДругой = f => { const p = !f.extraBed && плательщикНомера(f.v); return !!p && p !== f.v.resident_id; };

// Приём дня заезда, на который по времени опоздал, но его поставили, — «оставить» (670)
function оставитьПриём(f) {
    const m = f.meals[0], опоздал = ArrivalTime.missedOnArrival(f.arrTime);
    if (f.v.early_checkin || !m || m.d !== f.v.check_in) return f.keepSaved;
    return опоздал ? (опоздал === 'lunch' ? m.l : m.b) : false;
}
async function сохранитьВремя(rid, f) {
    if (f.depTime !== f.depTimeSaved && !await call('fin_set_departure_time', { resident_id: rid, departure_time: f.depTime || null })) return false;
    const keep = оставитьПриём(f);
    return (f.arrTime === f.arrTimeSaved && keep === f.keepSaved)
        || !!await call('fin_set_arrival_time', { resident_id: rid, arrival_time: f.arrTime || null, keep_arrival_meal: keep });
}

// Ошибка у свёрнутого гостя — раскрыть его и показать
function стоп(f, текст) {
    ui.open[f.v.resident_id] = true;
    renderForms();
    document.querySelector(`[data-gc-form="${f.v.resident_id}"]`)?.scrollIntoView({ block: 'nearest' });
    Layout.showNotification(`${имяГостя(f.v)}: ${текст}`, 'warning');
}

// принять: true — следом открыть оплату, false — «Только начислить»
async function save(принять = true) {
    if (ui.время) { ui.время(); Layout.showNotification('Время изменилось — проверьте сумму и нажмите ещё раз', 'info'); return; }
    if (спросить()) {
        Layout.showNotification(группа.length ? 'Ответьте, платят ли новые гости вместе с группой' : 'Выберите: платят вместе или каждый за себя', 'warning');
        document.getElementById('gcWho')?.scrollIntoView({ block: 'center' });
        return;
    }
    if (изменено(ui.prices)) { Layout.showNotification('Вы меняли цены для всех — нажмите «Сохранить» в этой плашке', 'warning'); return; }
    if (изменено(ui.dates)) { Layout.showNotification('Вы меняли даты — нажмите «Сохранить» под ними', 'warning'); return; }
    if (изменено(ui.pen)) { Layout.showNotification('Вы меняли цену — нажмите «Готово» под карандашом', 'warning'); return; }
    // питание по заявке — в счёт главного: заявки нет или главного нет в расчёте — еда потерялась бы молча
    if (питГр && режимПитания() === 'request') {
        const f = формаГлавного(), мимо = !питГр.заявки.length ? 'Питание по заявке, а заявка не выбрана. Выберите её или создайте новую'
            : !послеЗаписи && (!f || f.freeOn) ? 'Питание по заявке идёт в счёт главного, а его сейчас не считаем. Добавьте его или выберите другого главного' : '';
        if (мимо) { Layout.showNotification(мимо, 'warning'); document.getElementById('gcFood')?.scrollIntoView({ block: 'center' }); return; }
    }
    const retreatId = await FinParticipants.noEventRetreatId();
    // исправляли не всех: у кого ничего не поменялось — начисление остаётся как есть
    if (послеЗаписи) for (const rid of selected) {
        const f = forms[rid];
        if (!f.freeOn && !f.leaveOut && режимИзменений(f) && !изменения(f).some(x => x.меняется) && !(расчёт(f).доп > 0)) f.payOnly = true;
    }
    // проверка до первой записи: всё или ничего по понятным ошибкам
    for (const rid of selected) {
        const f = forms[rid];
        if (f.payOnly) continue;
        if (безЦены(f)) {
            стоп(f, 'у номера нет цены. Впишите её или нажмите «Проживание не берём»');
            document.querySelector(`[data-gc-zero="${rid}"]`)?.scrollIntoView({ block: 'center' });
            return;
        }
        if (f.freeOn) {
            if (!f.freeReason.trim()) { стоп(f, `укажите причину «без оплаты»`); return; }
            continue;
        }
        if (карточкаНеНужна(f)) continue;
        if (f.person.mode === 'existing' && !f.person.id) { стоп(f, `выберите карточку`); return; }
        if (f.person.mode === 'new') {
            const np = f.person.np;
            if (!(np.spiritual_name || np.first_name).trim()) { стоп(f, `нужно имя`); return; }
            if (!await новаяНеДубль(f)) return;
        }
        if (f.recalc) {
            if (!(f.recalcReason || '').trim()) { стоп(f, `укажите причину перерасчёта`); return; }
            if (f.old?.some(c => (c.currency_code || 'INR') !== (f.old[0].currency_code || 'INR'))) {
                стоп(f, `начисления в разных валютах — перерасчёт через карточку участника`); return;
            }
            continue;   // перерасчёт в ноль — допустим: всё прежнее отменится
        }
        if (режимИзменений(f)) {
            if (f.old.some(c => (c.currency_code || 'INR') !== (f.old[0].currency_code || 'INR'))) {
                стоп(f, `начисления в разных валютах — перерасчёт через карточку участника`); return;
            }
            if (!изменения(f).some(x => x.меняется) && !(расчёт(f).доп > 0)) {
                стоп(f, `по шахматке ничего не изменилось — начислять нечего`); return;
            }
            continue;
        }
        if (расчёт(f).итого <= 0 && !заНомерПлатитДругой(f)) { стоп(f, `нечего начислять. Не платит ни за что — нажмите «Без оплаты»`); return; }
    }
    // выезд из номера раньше — что изменится в шахматке, с подтверждением
    const выезды = [];
    for (const rid of selected) {
        const f = forms[rid];
        if (f.freeOn || !f.leaveOut) continue;
        const payload = { resident_id: rid, check_in: f.v.check_in, check_out: f.leaveOut,
            stays_self: f.leaveMode === 'self', self_until: f.leaveMode === 'self' ? (f.selfUntil || f.v.check_out) : null };
        let план = await call('fin_charge_set_stay', { ...payload, dry_run: true });
        if (план?.ask_booking) {
            payload.whole_booking = confirm(`${f.v.name}: в той же брони ещё ${план.ask_booking} чел. на тех же датах.
OK — изменить даты всей брони, Отмена — только у этого гостя`);
            план = await call('fin_charge_set_stay', { ...payload, dry_run: true });
        }
        if (!план) return;
        выезды.push({ rid, payload, шаги: (план.plan || []).map(x =>
            `• ${f.v.name}, ${x.what}: ${x.old_in ? `${дата(x.old_in)} — ${дата(x.old_out)}` : 'нет'} → ${дата(x.new_in)} — ${дата(x.new_out)}`) });
    }
    if (выезды.length && !confirm(`Изменятся даты в шахматке:\n${выезды.flatMap(x => x.шаги).join('\n')}\n\nКухня пересчитает питание сама. Продолжить?`)) return;
    const повтор = [...selected].filter(rid => !forms[rid].freeOn && !forms[rid].payOnly && !forms[rid].recalc && !режимИзменений(forms[rid])
        && !(forms[rid].period && forms[rid].v.charged_to && forms[rid].period.from > forms[rid].v.charged_to))
        .map(rid => forms[rid].v).filter(v => Number(v.charged) > 0);
    if (повтор.length && !confirm(`Уже есть начисления: ${повтор.map(v => v.name).join(', ')}. Добавить ещё?`)) return;

    let первый = null;
    const остальные = [];
    const пересчитаны = [];
    const толькоОплата = [...selected].every(rid => forms[rid].payOnly);   // начислили нескольким — оплату принимаем сразу за всех
    for (const rid of [...selected]) {
        const f = forms[rid];
        const v = f.v;
        // уже начислено — без нового начисления, только в оплату
        if (f.payOnly) {
            selected.delete(rid);
            if (!первый) первый = v.vaishnava_id;
            else if (v.vaishnava_id !== первый && !остальные.includes(v.vaishnava_id)) остальные.push(v.vaishnava_id);
            continue;
        }
        if (f.freeOn) {
            if (!await call('fin_guest_set_no_charge', { resident_id: rid, reason: f.freeReason.trim() })) return;
            selected.delete(rid);
            continue;
        }
        // за номер платит сосед, а начислять больше нечего — визит закрываем «без оплаты» с его именем
        if (!f.recalc && расчёт(f).итого <= 0 && заНомерПлатитДругой(f)) {
            if (!await call('fin_guest_set_no_charge', { resident_id: rid,
                reason: `Номер оплачивает ${forms[плательщикНомера(v)].v.name}` })) return;
            // время выезда и снятое питание — в шахматку и на кухню, как у плательщика
            if (!await сохранитьВремя(rid, f)) return;
            if (f.base && f.meals.length && !await сохранитьПропуски(f.meals, f.base)) return;
            selected.delete(rid);
            continue;
        }
        // отметку «без оплаты» сняли — убрать её до начисления
        if (v.no_charge_reason && !await call('fin_guest_set_no_charge', { resident_id: rid, reason: null })) return;
        const payload = { resident_id: rid };
        if (f.person.mode === 'linked' || f.person.mode === 'existing') payload.vaishnava_id = f.person.id;
        else payload.new_person = Object.fromEntries(Object.entries(f.person.np).map(([k, x]) => [k, (x || '').trim()]));
        if (f.mealsOn) payload.has_meals = true;
        // время заезда и выезда из окна → место в шахматке (731, 1003): кухня считает по нему же
        if (!await сохранитьВремя(rid, f)) return;
        // края питания → шахматка, чтобы цифра кухни совпала с начислением
        // (промежуток не с заезда / не до выезда — край не трогаем)
        if (f.meals.length) {
            // завтрак в день заезда уже следует из времени приезда — галочка «ранний заезд» не нужна
            const час = f.arrTime && !ArrivalTime.isNight(f.arrTime) ? parseInt(f.arrTime, 10) : null;
            const ранний = f.meals[0].b && (!!v.early_checkin || час === null || час >= ArrivalTime.LH), поздний = f.meals[f.meals.length - 1].l;
            if (f.meals[0].d === v.check_in && ранний !== !!v.early_checkin) payload.early_checkin = ранний;
            if (f.meals[f.meals.length - 1].d === v.check_out && поздний !== !!v.late_checkout) payload.late_checkout = поздний;
        }
        const prep = await call('fin_guest_prepare_visit', payload);
        if (!prep) return;
        const pid = prep.vaishnava_id;
        f.person = { mode: 'linked', id: pid };
        v.vaishnava_id = pid;

        // Начисление — в валюте расчёта гостя: если ему уже выбрали не ₹,
        // тариф переводится по общему курсу и дальше не пересчитывается
        const { data: bal } = await Layout.db.rpc('fin_get_participant_balance', { p_participant: pid, p_retreat: retreatId });
        const cur = bal?.currency || 'INR';
        const rate = cur === 'INR' ? 1 : Number(FinParticipants.rates()[cur]);
        if (!rate) { Layout.showNotification(`Нет общего курса ${cur}`, 'error'); return; }
        const вВалюту = x => round2(x / rate);

        const r = расчёт(f);
        const где = v.room ? ` · ${v.building || ''} №${v.room}` : '';
        const хвост = f.comment.trim() ? ` · ${f.comment.trim()}` : '';
        const base = { retreat_id: retreatId, participant_id: pid, resident_id: rid, occurred_on: f.period?.from || v.check_in };
        const rows = [];
        const приёмыСтрокой = (назв, k) => [f.meals.some(m => m[k]) && описаниеПриёмов(назв, f.meals, k),
            ...(f.заявки || []).filter(z => z.days.some(m => m[k])).map(z => `${описаниеПриёмов(назв, z.days.filter(m => m[k]), k)}, по заявке «${z.name}»`)].filter(Boolean).join('; ');
        if (f.nights > 0 && r.заНочь > 0) rows.push({ ...base, id: crypto.randomUUID(), kind: 'accommodation',
            description: `${f.extraBed ? 'Доп. кровать' : 'Проживание'} ${дата(v.check_in)}–${v.check_out ? дата(v.check_out) : '…'}${где}${плательщикНомера(v) === rid ? ` (номер целиком за ${соседиВОкне(v).filter(x => !x.extraBed).map(x => x.v.name).join(', ')})`
                : !f.extraBed && f.people > 1 ? ` (номер ${inr(f.roomPrice)} ÷ ${f.people})` : ''}${хвост}`,
            quantity: f.nights, unit_price: вВалюту(r.заНочь) });
        if (r.завтраков && f.bPrice > 0) rows.push({ ...base, id: crypto.randomUUID(), kind: 'meals',
            description: приёмыСтрокой('Завтраки', 'b'), quantity: r.завтраков, unit_price: вВалюту(f.bPrice) });
        if (r.обедов && f.lPrice > 0) rows.push({ ...base, id: crypto.randomUUID(), kind: 'meals',
            description: приёмыСтрокой('Обеды', 'l'), quantity: r.обедов, unit_price: вВалюту(f.lPrice) });
        if (r.доплата > 0) rows.push({ ...base, id: crypto.randomUUID(), kind: 'accommodation',
            description: `Поздний выезд ${дата(v.check_out)} ~${f.depTime} (${FinAgreement.lateLabel(r.поздний)})${f.ag?.late_fee ? ' — договорённость' : ''}${где}`,
            quantity: 1, unit_price: вВалюту(r.доплата) });
        if (r.доп > 0) rows.push({ ...base, id: crypto.randomUUID(), kind: 'extra',
            description: f.extraDesc.trim() || 'Дополнительно', quantity: 1, unit_price: вВалюту(r.доп) });
        // Перерасчёт — видимая запись «было → стало», как в карточке участника
        const былоТекст = FinUtils.fmtMoney(v.charged, v.charge_currency || 'INR');
        if (f.recalc) rows.forEach(x => { x.creation_reason = `Перерасчёт: ${f.recalcReason.trim()} (было ${былоТекст})`; });
        // уже начислено: изменившиеся блоки — заново (прежние отменим ниже), прочие не трогаем
        const сп = режимИзменений(f) ? изменения(f) : null;
        if (сп) {
            const блок = Object.fromEntries(сп.map(x => [x.kind, x]));
            for (let i = rows.length - 1; i >= 0; i--) {
                const x = блок[rows[i].kind];
                if (!x) continue;   // «Дополнительно» — добавкой
                if (!x.меняется) rows.splice(i, 1);
                else if (x.old.length) rows[i].creation_reason = `Изменение по шахматке: ${БЛОКИ[x.kind].toLowerCase()} было ${FinUtils.fmtMoney(x.было, x.cur)} → стало ${FinUtils.fmtMoney(x.станет, x.cur)}`;
            }
        }
        if (rows.length) {
            if (!await call('fin_create_charge', { rows })) return;
            // какие дни визита начислены (737) — следующее начисление начнётся с дня после
            if (!await call('fin_visit_charge_period_set', { resident_id: rid, charge_ids: rows.map(x => x.id),
                d_from: f.period?.from || v.check_in, d_to: f.period?.to || f.leaveOut || v.check_out || v.check_in })) return;
        }
        if (f.recalc) {
            const сталоТекст = FinUtils.fmtMoney(rows.reduce((a, x) => a + x.quantity * x.unit_price, 0), cur);
            for (const c of f.old || []) {
                if (!await call('fin_cancel_charge', { charge_id: c.id,
                    reason: `Перерасчёт: было ${былоТекст} → стало ${сталоТекст}. ${f.recalcReason.trim()}` })) return;
            }
            пересчитаны.push(pid);
        }
        if (сп) {
            for (const x of сп.filter(y => y.меняется)) for (const c of x.old) {
                if (!await call('fin_cancel_charge', { charge_id: c.id,
                    reason: `Изменение по шахматке: ${БЛОКИ[x.kind].toLowerCase()} было ${FinUtils.fmtMoney(x.было, x.cur)} → стало ${FinUtils.fmtMoney(x.станет, x.cur)}` })) return;
            }
            // стало меньше (уехал раньше) — может быть переплата: сразу окно сдачи
            if (разницаИзменений(сп) < 0) пересчитаны.push(pid);
        }
        // снятые дни в середине → кухня (края уже ушли флагами раннего заезда / позднего выезда)
        if (f.base && f.meals.length && !await сохранитьПропуски(f.meals, f.base)) return;
        // выезд из номера раньше → шахматка; отмена начисления проживания вернёт даты
        const выезд = выезды.find(x => x.rid === rid);
        if (выезд && rows.length) {
            const привязка = rows.find(x => x.kind === 'accommodation') || rows[0];
            if (!await call('fin_charge_set_stay', { ...выезд.payload, charge_id: привязка.id })) return;
        }
        selected.delete(rid);
        if (!первый) первый = pid;
        else if (!остальные.includes(pid) && pid !== первый) остальные.push(pid);
    }
    document.getElementById('guestChargeModal').close();
    if (!толькоОплата) Layout.showNotification(пересчитаны.length ? 'Пересчитано' : первый ? 'Начислено' : 'Сохранено', 'success');
    await FinParticipants.refresh();
    if (послеЗаписи) { const назад = послеЗаписи; послеЗаписи = null; await назад(); return; }
    if (!первый) return;
    // перерасчёт одного гостя дал переплату — сразу окно выдачи сдачи (возврат аванса с кассы)
    const net = Number(FinParticipants.list().find(p => p.participant_id === первый)?.balance?.net) || 0;
    if (!остальные.length && пересчитаны.includes(первый) && net < -0.005) {
        await FinParticipants.refundFor(первый);
        return;
    }
    // оплата сразу за всех, кому начислили; платят отдельно — каждого открывают из списка
    if (принять && вместе) await FinPay.open([первый, ...остальные]);
}

// ==================== СОБЫТИЯ ====================
function init() {
    // кнопка вне формы — блокировка от двойного нажатия вручную
    for (const [id, принять] of [['gcSave', true], ['gcOnly', false]]) {
        document.getElementById(id)?.addEventListener('click', async () => {
            const кнопки = [document.getElementById('gcSave'), document.getElementById('gcOnly')];
            if (кнопки.some(b => b.disabled)) return;
            кнопки.forEach(b => { b.disabled = true; });
            try { await save(принять && !безОплаты); } finally { кнопки.forEach(b => { b.disabled = false; }); renderTotal(); }
        });
    }
    document.getElementById('gcReload')?.addEventListener('click', loadVisits);
    // список визитов за период
    document.querySelectorAll('[data-gv-step]').forEach(b => b.addEventListener('click', () => { setStep(b.dataset.gvStep); loadVisitList(); }));
    document.getElementById('gvPeriod')?.addEventListener('change', ev => { setStep(gv.step, ev.target.value); loadVisitList(); });
    document.getElementById('gvSearch')?.addEventListener('input', Layout.debounce(renderVisitList, 200));
    document.querySelector('main')?.addEventListener('click', async ev => {
        const f = ev.target.closest('[data-gv-filter]');
        if (f) { gv.filter = f.dataset.gvFilter; renderVisitList(); return; }
        const имя = ev.target.closest('[data-gv-card]');
        if (имя) {
            const есть = FinParticipants.list().some(p => p.participant_id === имя.dataset.gvCard);
            if (есть) счётГостя(имя.dataset.gvCard); else openVisit(имя.dataset.rid);
            return;
        }
        const кн = ev.target.closest('[data-gv-go]');
        if (!кн || кн.disabled) return;
        кн.disabled = true;   // пока окно открывается — от двойного нажатия
        try {
            const { gvGo, pid, st } = кн.dataset;
            if (gvGo) await openVisit(gvGo);
            else if (st === 'debt' && window.hasPermission?.('fin_admin')) await FinPay.open([pid]);
            else await счётГостя(pid);
        } finally { кн.disabled = false; }
    });
    document.getElementById('gcSearch')?.addEventListener('input', Layout.debounce(renderVisits, 200));
    document.getElementById('gcRoom')?.addEventListener('input', Layout.debounce(renderVisits, 200));
    document.getElementById('gcBuilding')?.addEventListener('change', renderVisits);
    document.getElementById('gcVisits')?.addEventListener('click', ev => {
        const row = ev.target.closest('[data-gc-visit]');
        if (row) toggleVisit(row.dataset.gcVisit);
    });
    const forms_ = document.getElementById('gcForms');
    forms_?.addEventListener('click', ev => {
        const гр = ev.target.closest('[data-gc-together]');
        if (гр) { платятВместе(гр.dataset.gcTogether === '1'); return; }
        const еда = ev.target.closest('[data-gc-food], [data-gc-food-take], [data-gc-food-new], [data-gc-food-off], [data-gc-food-edit]');
        if (еда) {
            const z = еда.dataset;
            if (z.gcFoodNew) { новаяЗаявка(); return; }
            еда.disabled = true;   // от двойного нажатия
            (z.gcFood ? сменитьПитание(z.gcFood) : z.gcFoodTake ? взятьЗаявку(z.gcFoodTake) : z.gcFoodEdit ? правитьЗаявку(z.gcFoodEdit)
                : питаниеВШахматке(false).then(renderForms)).finally(() => {
                еда.disabled = false;
                if (z.gcFood) { ui.food = false; renderForms(); }   // выбрали — снова строкой
            });
            return;
        }
        const кто = ev.target.closest('[data-gc-who]');
        if (кто) { кто.disabled = true; ктоПлатит(кто.dataset.gcWho).finally(() => { кто.disabled = false; }); return; }
        const вон = ev.target.closest('[data-gc-out]');
        if (вон) { вывестиИзГруппы(вон.dataset.gcOut); return; }
        // питание было выключено в шахматке по ошибке — включаем по датам визита,
        // при сохранении включится и в шахматке (ВГ, 28.09)
        const вкл = ev.target.closest('[data-gc-meals-on]');
        if (вкл) {
            const f = forms[вкл.dataset.gcMealsOn];
            f.mealsOn = true;
            f.meals = [];
            for (let d = DateUtils.parseDate(f.v.check_in); f.v.check_out && d <= DateUtils.parseDate(f.v.check_out); d.setDate(d.getDate() + 1)) {
                const iso = DateUtils.toISO(d);
                f.meals.push({ d: iso, ref: f.v.resident_id, b: iso !== f.v.check_in || !!f.v.early_checkin, l: iso !== f.v.check_out || !!f.v.late_checkout });
            }
            // база — дни по датам визита: снятое потом в середине уйдёт кухне пропуском
            f.base = f.meals.map(m => ({ ...m }));
            renderForms();
            return;
        }
        const доб = ev.target.closest('[data-gc-addcharge]');
        if (доб) { forms[доб.dataset.gcAddcharge].payOnly = false; renderForms(); return; }
        const пер = ev.target.closest('[data-gc-recalc]');
        if (пер) {
            const f = forms[пер.dataset.gcRecalc];
            f.recalc = пер.dataset.on === '1';
            if (f.recalc) f.payOnly = false;
            renderForms();
            if (f.recalc) document.querySelector(`[data-gc-f="${пер.dataset.gcRecalc}"][data-k="recalcReason"]`)?.focus();
            return;
        }
        const пл = ev.target.closest('[data-gc-payer]');
        if (пл) {
            if (пл.dataset.gcPayer) roomPayer[ключНомера(forms[пл.dataset.gcPayer].v)] = пл.dataset.gcPayer;
            else delete roomPayer[пл.dataset.key];
            renderForms();
            return;
        }
        const есть = a => ev.target.closest(`[data-gc-${a}]`)?.dataset;
        let x;
        if (есть('food-pen')) { ui.food = !ui.food; renderForms(); return; }
        if ((x = есть('pen'))) { открытьПравку(x.gcPen, x.k); renderForms(); return; }
        if ((x = есть('pen-done'))) {
            const кн = ev.target.closest('[data-gc-pen-done]');
            кн.disabled = true;   // от двойного нажатия; окно перерисуется после записи
            закрытьПравку(x.gcPenDone).finally(() => { кн.disabled = false; });
            return;
        }
        if ((x = есть('nostay'))) {
            const кн = ev.target.closest('[data-gc-nostay]');
            кн.disabled = true;
            неБратьЗаНомер(вНомере(forms[x.gcNostay]).filter(безЦены)).finally(renderForms);
            return;
        }
        if ((x = есть('prices'))) {
            if (x.gcPrices !== 'save') { править(x.gcPrices); return; }
            const кн = ev.target.closest('[data-gc-prices]');
            кн.disabled = true;   // от двойного нажатия
            сохранитьЦены().finally(() => { кн.disabled = false; });
            return;
        }
        if ((x = есть('late'))) { ui.pen.d.late = x.gcLate; renderForms(); return; }
        if ((x = есть('people'))) { ui.pen.d.people = x.gcPeople; renderForms(); return; }
        if ((x = есть('plus'))) { ev.target.closest('button').disabled = true; добавитьСоседей(x.gcPlus); return; }
        if ((x = есть('rm'))) { ev.target.closest('button').disabled = true; убратьГостя(x.gcRm); return; }
        if ((x = есть('open'))) { ui.open[x.gcOpen] = !раскрытЛи(x.gcOpen, forms[x.gcOpen]); renderForms(); return; }
        if ((x = есть('split'))) { ui.split = ui.split === x.gcSplit ? null : x.gcSplit; renderForms(); return; }
        if ((x = есть('comment'))) { ui.comment.add(x.gcComment); renderForms(); document.querySelector(`[data-gc-f="${x.gcComment}"][data-k="comment"]`)?.focus(); return; }
        if ((x = есть('free'))) {
            const f = forms[x.gcFree];
            f.freeOn = !f.freeOn; ui.pen = null; ui.open[x.gcFree] = true;
            renderForms();
            if (f.freeOn) document.querySelector(`[data-gc-f="${x.gcFree}"][data-k="freeReason"]`)?.focus();
            return;
        }
        if ((x = есть('card'))) { открытьСчёт(x.gcCard); return; }
        if ((x = есть('dates'))) { открытьДаты(x.gcDates); renderForms(); return; }
        if ((x = есть('dates-done'))) {
            if (x.gcDatesDone === 'close') { ui.dates = null; renderForms(); return; }
            const кн = ev.target.closest('[data-gc-dates-done]');
            кн.disabled = true;   // от двойного нажатия
            сохранитьДаты().finally(() => { кн.disabled = false; });
            return;
        }
        if ((x = есть('extra'))) { ui.extra.add(x.gcExtra); renderForms(); document.querySelector(`[data-gc-f="${x.gcExtra}"][data-k="extraAmt"]`)?.focus(); return; }
        if ((x = есть('cal'))) { ui.cal = ui.cal === x.gcCal ? null : x.gcCal; ui.calAll = false; renderForms(); return; }
        if ((x = есть('cal-who'))) { ui.calAll = !!x.gcCalWho; renderForms(); return; }
        if ((x = есть('month'))) { ui.month = x.gcMonth; renderForms(); return; }
        if (есть('range-all')) {
            const дни = когоКормим().flatMap(f => f.meals.map(m => m.d)).sort();
            ui.from = дни[0]; ui.to = дни[дни.length - 1];
            renderForms();
            return;
        }
        if ((x = есть('range-set'))) { отметитьДни(x.gcRangeSet === '1'); return; }
        if ((x = есть('day'))) {
            // едят не все — первое нажатие ставит всем, второе снимает
            const мм = приёмыДня(когоКормим(), x.gcDay), on = !мм.every(m => m[x.m]);
            мм.forEach(m => { m[x.m] = on; });
            renderForms();
        }
    });
    forms_?.addEventListener('change', ev => {
        if (ev.target.dataset.gcLead) { назначитьГлавного(ev.target.value); return; }
        const el = ev.target;
        const люди = key => вРасчёте().filter(f => f.v.resident_id === key || (f.v.room_id && ключНомера(f.v) === ключНомера(forms[key].v)));
        if (el.dataset.gcD) {
            ui.pen.d[el.dataset.gcD] = el.type === 'checkbox' ? el.checked : el.value;
            if (el.dataset.gcD === 'extraBed') renderForms();
        } else if (el.dataset.gcTime) {
            // браузер шлёт change на каждую цифру («1» → 01:00) — ждём, пока допишут
            clearTimeout(ui.timer);
            const { gcTime, k } = el.dataset;
            ui.время = () => {
                clearTimeout(ui.timer);
                ui.время = null;
                const ff = люди(gcTime);
                сменитьВремя(k === 'depTime' ? сВыездом(ff) : ff, k, el.value);
                renderForms();
                document.querySelector(`[data-gc-time="${gcTime}"][data-k="${k}"]`)?.focus();
            };
            ui.timer = setTimeout(ui.время, 800);
        } else if (el.dataset.gcRange) {
            ui[el.dataset.gcRange] = el.type === 'checkbox' ? el.checked : el.value;
        } else if (el.dataset.gcPeriod) {
            const f = forms[el.dataset.gcPeriod];
            const p = { ...f.period, [el.dataset.k]: el.value };
            if (p.from && p.to && p.from <= p.to) периодПитания(f, p.from, p.to);
            else Layout.showNotification('Начало промежутка позже конца', 'warning');
            renderForms();
        } else if (el.dataset.gcPerson) {
            const f = forms[el.dataset.gcPerson];
            f.person = el.value === 'new'
                ? { ...f.person, mode: 'new' }
                : { ...f.person, mode: 'existing', id: el.value };
            renderForms();
        } else if (el.dataset.gcF) {
            const f = forms[el.dataset.gcF];
            const k = el.dataset.k;
            f[k] = k === 'extraAmt' ? Number(el.value) || 0 : el.value;
            renderForms();
        }
    });
    // текстовые поля карточки — без перерисовки, чтобы не терять курсор
    forms_?.addEventListener('input', ev => {
        const el = ev.target;
        if (el.dataset.gcNp) forms[el.dataset.gcNp].person.np[el.dataset.k] = el.value;
        if (el.dataset.gcD && el.type !== 'checkbox') ui.pen.d[el.dataset.gcD] = el.value;
        if (el.dataset.gcDt) {
            ui.dates.d[el.dataset.gcDt] = el.value;
            if (el.dataset.gcDt === 'who') {
                const f = одному();
                Object.assign(ui.dates.d, { arr: f?.arrTime || '', dep: f?.depTime || '' });
                renderForms();
            } else подсказкаДат();
        }
        const { gcPrice } = el.dataset;
        if (gcPrice === 'b' || gcPrice === 'l') ui.prices.d[gcPrice] = el.value;
        else if (gcPrice) {
            ui.prices.d.rooms[gcPrice] = el.value;
            const все = document.querySelector('[data-gc-price-all]');
            if (все) все.value = общее(номераОкна(), н => String(ui.prices.d.rooms[н.id])) ?? '';
        // общая цена сразу встаёт во все номера, дальше любой можно поправить отдельно
        } else if ('gcPriceAll' in el.dataset) номераОкна().forEach(н => {
            ui.prices.d.rooms[н.id] = el.value;
            const окошко = document.querySelector(`[data-gc-price="${н.id}"]`);
            if (окошко) окошко.value = el.value;
        });
        const оЦене = document.getElementById('gcPriceHint');
        if (оЦене && (gcPrice || 'gcPriceAll' in el.dataset)) оЦене.textContent = одинаковаяЦена();
    });
}

window.FinGuests = { open, showTariffLine, collapsePicker: готово, expandPicker, типНомера, loadVisitList, openVisit, стыкиЦелы, подсказкаЗаезда,
    базаПитания, сохранитьПропуски, пропускиДляЗаписи, описаниеПриёмов };
init();
})();
