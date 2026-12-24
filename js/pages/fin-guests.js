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

async function openTariffs() {
    const data = await loadTariff();
    if (!data) return;
    const c = data.current || {};
    document.getElementById('trfDate').value = DateUtils.toISO(new Date());
    document.getElementById('trfBreakfast').value = c.breakfast_price ?? '';
    document.getElementById('trfLunch').value = c.lunch_price ?? '';
    document.getElementById('trfExtraBed').value = c.extra_bed_price ?? '';
    let здание = null;
    document.getElementById('trfRooms').innerHTML = rooms.map(r => {
        const шапка = r.building !== здание ? `<tr class="bg-base-200"><td colspan="3" class="font-semibold">${e(r.building)}</td></tr>` : '';
        здание = r.building;
        return шапка + `<tr>
            <td class="pl-4">${e(r.name)} <span class="opacity-50">· ${r.capacity}-мест.</span></td>
            <td><input type="number" min="0" step="50" class="input input-bordered input-xs w-28 text-right" data-trf-room="${r.service_id}" value="${r.price ?? ''}" placeholder="не задана"></td>
            <td class="text-right text-xs opacity-60">${r.from && r.price != null ? дата(r.from) : ''}</td>
        </tr>`;
    }).join('');
    document.getElementById('trfHistory').innerHTML = (data.history || []).map(h => `<tr>
        <td>${дата(h.effective_date)}</td>
        <td class="text-right font-mono">${inr(h.breakfast_price)}</td>
        <td class="text-right font-mono">${inr(h.lunch_price)}</td>
        <td class="text-right font-mono">${h.extra_bed_price != null ? inr(h.extra_bed_price) : '—'}</td>
    </tr>`).join('');
    document.getElementById('tariffsModal').showModal();
}

async function submitTariffs(ev) {
    ev.preventDefault();
    const res = await call('fin_set_stay_tariffs', {
        effective_date: document.getElementById('trfDate').value,
        breakfast_price: Number(document.getElementById('trfBreakfast').value),
        lunch_price: Number(document.getElementById('trfLunch').value),
        extra_bed_price: Number(document.getElementById('trfExtraBed').value) || null,
        room_prices: [...document.querySelectorAll('[data-trf-room]')].map(el => ({
            service_id: el.dataset.trfRoom, price: el.value === '' ? null : Number(el.value) }))
    });
    if (!res) return;
    Layout.showNotification(tr('fin_saved', 'Сохранено'), 'success');
    document.getElementById('tariffsModal').close();
    await showTariffLine();
}

// Действующие тарифы — строкой в шапке режима, менять — кнопкой «Тарифы» (ВГ, 28.09)
async function showTariffLine() {
    const el = document.getElementById('noEventTariffLine');
    if (!el) return;
    await loadTariff();
    el.innerHTML = tariff
        ? `Тарифы: ${rooms.filter(r => r.price != null).map(r => `${e(r.name)} <b>${inr(r.price)}</b>`).join(' · ') || 'цены номеров не заданы'} · завтрак <b>${inr(tariff.breakfast_price)}</b> · обед <b>${inr(tariff.lunch_price)}</b> · доп. кровать <b>${tariff.extra_bed_price != null ? inr(tariff.extra_bed_price) : '—'}</b> <span class="opacity-60">за сутки</span>`
        : '<span class="text-warning">Тарифы не заведены — нажмите «Тарифы»</span>';
}

// ==================== СПИСОК ВИЗИТОВ ЗА ПЕРИОД ====================
// Визиты из шахматки за месяц / квартал / год: начислено ли и итог по гостю.
// Должники из любых периодов — в таблице над списком (fin-participants.js), ВГ 28.09
const gv = { step: 'month', from: null, to: null, filter: 'all', list: [], запрос: 0 };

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
    if (!gv.list.length) body.innerHTML = `<tr><td colspan="6" class="text-center py-6"><span class="loading loading-spinner loading-sm"></span></td></tr>`;
    const { data, error } = await Layout.db.rpc('fin_list_no_event_visits', { p_from: gv.from, p_to: gv.to });
    if (n !== gv.запрос) return;   // период успели сменить
    if (error) { Layout.handleError(error, 'Визиты'); return; }
    gv.list = data || [];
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
    box.innerHTML = `<div class="bg-base-100 rounded-xl shadow-sm p-4">
        <div class="flex items-center gap-2 font-semibold">Поддержание ШРСК — расходы на гостей без события
            <a href="maintenance.html#help" class="btn btn-ghost btn-xs btn-circle" title="Как считается">?</a></div>
        <div class="text-xs opacity-60 mb-1">Считается так же, как у ретритов: за занятые ночи. Это расчёт, а не проводка; гостю не начисляется. Входят только те, кто платил за себя</div>
        ${безСчёта.length ? `<div class="text-xs text-warning mb-1">⚠ Нет счёта за свет: ${безСчёта.map(имя).join(', ')} — электричество за это время не посчитано (это не ноль)</div>` : ''}
        <table class="table table-sm"><tbody>
            ${строка('Электричество', безСчёта.length === месяцы.length ? null : свет, 'свет за их номера и дни')}
            ${строка('Обслуживание', сРемонтом.length ? ремонт : null, !сРемонтом.length ? 'считается с 27.11.2026'
                : `${ставка ? `${inr(round2(Number(ставка)))} за номер в сутки × ${round2(ночи)} ноч.; ` : ''}${итоговая ? 'сумма окончательная' : 'доля корректируется до 31 декабря'}`)}
            <tr class="font-semibold border-t-2 border-base-300"><td>Всего за период</td><td class="text-right font-mono whitespace-nowrap">${inr(Math.round(свет) + Math.round(ремонт))}</td></tr>
        </tbody></table></div>`;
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

function renderVisitList() {
    const body = document.getElementById('gvBody');
    const q = (document.getElementById('gvSearch')?.value || '').trim().toLowerCase();
    const все = gv.list.map(v => ({ v, st: состояние(v) }));
    const пропущено = все.filter(x => x.st === 'uncharged').length;
    const должников = new Set(все.filter(x => x.st === 'debt').map(x => x.v.vaishnava_id)).size;
    // О каждом пропуске — предупреждение сверху, клик ведёт к списку (ВГ)
    document.getElementById('gvSummary').innerHTML = [
        `визитов: ${все.length}`,
        пропущено ? `<button type="button" class="link text-warning font-medium" data-gv-filter="uncharged">⚠ не начислено: ${пропущено}</button>` : '',
        должников ? `<button type="button" class="link text-error" data-gv-filter="debt">с долгом: ${должников}</button>` : ''
    ].filter(Boolean).join(' · ');
    document.querySelectorAll('.join [data-gv-filter]').forEach(b => b.classList.toggle('btn-active', b.dataset.gvFilter === gv.filter));
    const list = все.filter(({ v, st }) => (gv.filter === 'all' || st === gv.filter || (gv.filter === 'paid' && (st === 'advance' || st === 'free')))
        && (!q || (v.name || '').toLowerCase().includes(q)))
        .sort((a, b) => b.v.check_in.localeCompare(a.v.check_in) || (a.v.name || '').localeCompare(b.v.name || '', 'ru'));
    const итог = ({ v, st }) => {
        const cur = v.balance?.currency || 'INR';
        const net = Math.abs(Number(v.balance?.net) || 0);
        if (st === 'uncharged') return `<span class="badge badge-warning badge-sm whitespace-nowrap">⚠ ${Number(v.charged) > 0 ? `начислено по ${дата(v.charged_to)}` : 'не начислено'}</span>`;
        if (st === 'upcoming') return `<span class="badge badge-ghost badge-sm">предстоит</span>`;
        if (st === 'free') return `<span class="badge badge-ghost badge-sm whitespace-nowrap" title="${e(v.no_charge_reason)}">без оплаты · ${e(v.no_charge_reason)}</span>`;
        if (st === 'debt') return `<span class="badge badge-error badge-outline whitespace-nowrap font-mono">Долг ${FinUtils.fmtMoney(net, cur)}</span>`;
        if (st === 'advance') return `<span class="badge badge-success badge-outline whitespace-nowrap font-mono">Аванс ${FinUtils.fmtMoney(net, cur)}</span>`;
        return `<span class="badge badge-success badge-outline whitespace-nowrap gap-1">${FinUtils.ICONS.check} Оплачено</span>`;
    };
    body.innerHTML = list.map(x => {
        const v = x.v;
        return `<tr class="cursor-pointer hover:bg-base-200" data-gv-visit="${v.resident_id}" tabindex="0">
            <td class="font-medium">${e(v.name)}${меткаКатегории(v)}${v.vaishnava_id ? '' : ' <span class="badge badge-ghost badge-xs" title="В шахматке только имя — карточку привяжем при начислении">без карточки</span>'}</td>
            <td class="whitespace-nowrap">${v.room ? `${e(v.building || '')} №${e(String(v.room))}` : '<span class="opacity-50">без номера</span>'}</td>
            <td class="whitespace-nowrap">${дата(v.check_in)} — ${v.check_out ? дата(v.check_out) : '…'}</td>
            <td class="text-right">${v.check_out ? днейМежду(v.check_in, v.check_out) : '—'}</td>
            <td class="text-right font-mono">${Number(v.charged) > 0 ? FinUtils.fmtMoney(v.charged, v.charge_currency || 'INR') : '<span class="opacity-40">—</span>'}</td>
            <td class="text-right">${итог(x)}</td>
        </tr>`;
    }).join('') || `<tr><td colspan="6" class="text-center py-6 opacity-60">${gv.list.length ? 'Ничего не найдено' : 'Гостей без события за период нет'}</td></tr>`;
}

// Визит: уже начислено — карточка гостя (приём оплаты), иначе — окно начисления с этим визитом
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
    // Всегда через список с галочками (ВГ 01.12): отмечают, за кого платят — одного или
    // нескольких; кому не начислено — начисление, потом оплата сразу за всех отмеченных
    open({ rid: v.resident_id, from: v.check_in, to: v.check_out || v.check_in, ...extra });
}

// ==================== ОКНО НАЧИСЛЕНИЯ ====================
async function open(opts = {}) {
    if (!await loadTariff()) return;
    if (!tariff) { Layout.showNotification('Сначала заведите тарифы', 'warning'); openTariffs(); return; }
    selected = new Set();
    forms = {};
    roomPayer = {};
    pickerOpen = true;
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
        for (const v of (новые.length ? новые : свои.slice(0, 1))) await toggleVisit(v.resident_id, true);
    }
    // Из списка визитов или шахматки — этот визит
    if (opts.rid && visits.some(v => v.resident_id === opts.rid)) await toggleVisit(opts.rid, true);
    // карандаш у начисления — сразу правка визита, а не «уже начислено → к оплате»
    if (opts.edit && forms[opts.rid]) { forms[opts.rid].payOnly = false; collapsePicker(); renderForms(); }
    // Выбор не пропускаем (ВГ 01.12): список всех гостей на эти даты остаётся открытым,
    // он отмечен — отметили одного, платит один; отметили других (сосед, группа) — за всех
    const отмечен = [...selected][0];
    if (отмечен) document.querySelector(`#gcVisits [data-gc-visit="${отмечен}"]`)?.scrollIntoView({ block: 'center' });
}

async function loadVisits() {
    const body = document.getElementById('gcVisits');
    body.innerHTML = `<tr><td colspan="6" class="text-center py-4"><span class="loading loading-spinner loading-sm"></span></td></tr>`;
    const { data, error } = await Layout.db.rpc('fin_list_no_event_visits', {
        p_from: document.getElementById('gcFrom').value, p_to: document.getElementById('gcTo').value });
    if (error) { Layout.handleError(error, 'Визиты'); return; }
    visits = data || [];
    // Корпуса из визитов периода; «Гостевой дом» первым — гости без события живут в основном там
    const sel = document.getElementById('gcBuilding');
    const был = sel.value;
    const корпуса = [...new Map(visits.filter(v => v.building_id).map(v => [v.building_id, v.building])).entries()]
        .sort((a, b) => (b[1] === 'Гостевой дом') - (a[1] === 'Гостевой дом') || (a[1] || '').localeCompare(b[1] || '', 'ru'));
    sel.innerHTML = `<option value="">Все корпуса</option>` + корпуса.map(([id, n]) => `<option value="${id}">${e(n || '—')}</option>`).join('');
    sel.value = корпуса.some(([id]) => id === был) ? был : '';
    renderVisits();
}

// Свёрнутый выбор: кто отмечен + «изменить»
function renderPicker() {
    const picked = document.getElementById('gcPicked');
    const свернуть = !pickerOpen && selected.size > 0;
    document.getElementById('gcPicker').classList.toggle('hidden', свернуть);
    document.getElementById('gcPickerDone').classList.toggle('hidden', !selected.size);
    picked.classList.toggle('hidden', !свернуть);
    // два шага (ВГ 01.12): пока открыт список — только галочки, расчёт и «Начислить»
    // появляются после «Готово — к расчёту»
    const выбор = pickerOpen || !selected.size;
    document.getElementById('gcForms').classList.toggle('hidden', выбор);
    document.getElementById('gcSave').classList.toggle('hidden', выбор);
    if (свернуть) {
        const имена = [...selected].map(rid => forms[rid]?.v).filter(Boolean)
            .map(v => `<span class="badge badge-ghost">${e(v.name)} · №${e(String(v.room || '—'))}</span>`).join(' ');
        picked.innerHTML = `<span class="opacity-60">Выбрано:</span> ${имена}
            <button type="button" class="btn btn-ghost btn-xs" onclick="FinGuests.expandPicker()">изменить / добавить</button>`;
    }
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
            <td class="font-medium">${e(v.name)}${меткаКатегории(v)}${v.vaishnava_id ? '' : !v.guest_name && v.booking_name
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
async function toggleVisit(rid, on) {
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
        const { data } = await Layout.db.from('fin_v_charges').select('id, kind, net_amount, currency_code')
            .eq('resident_id', v.resident_id).eq('is_cancelled', false);
        f.old = data || [];
    }
    // Договорённости места (731) и время выезда из шахматки — для доплаты за поздний выезд
    const [ag, { data: место }] = await Promise.all([FinAgreement.load([v.resident_id]),
        Layout.db.from('residents').select('departure_time, arrival_time, moved_from, move_keep_price').eq('id', v.resident_id).maybeSingle()]);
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
    // Питание — ровно то, что считает кухня: день заезда, выезда, ранний/поздний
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
    if (!v.vaishnava_id) {
        const { data } = await Layout.db.rpc('fin_guest_person_candidates',
            { p_name: v.guest_name || '', p_phone: v.guest_phone || null, p_email: v.guest_email || null });
        f.person.candidates = data || [];
    }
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
async function сохранитьПропуски(meals, base, places = {}) {
    const пр = пропускиЛенты(meals, base);
    for (const ref of new Set(meals.map(m => m.ref).filter(Boolean))) {
        const дни = meals.filter(m => m.ref === ref);
        const p = places[ref];
        const добавлен = (d, k) => { const m = дни.find(x => x.d === d); const x = base.find(y => y.d === d && y.ref === ref); return !!m?.[k] && !x?.[k]; };
        const payload = { resident_id: ref, from: дни[0].d, to: дни[дни.length - 1].d,
            skips: пр.filter(s => s.ref === ref).map(({ d, b, l }) => ({ d, b, l })) };
        if (p && добавлен(p.check_in, 'b')) payload.early_checkin = true;
        if (p?.check_out && добавлен(p.check_out, 'l')) payload.late_checkout = true;
        if (!await call('fin_set_meal_skips', payload)) return false;
    }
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
    const завтраков = f.meals.filter(m => m.b).length;
    const обедов = f.meals.filter(m => m.l).length;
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
const сводкаИзменений = (f, сп) => сп.map(x => {
    const fm = v => FinUtils.fmtMoney(v, x.cur);
    const что = !x.меняется ? '<span class="opacity-60">без изменений</span>'
        : !x.old.length ? `доначислится <b>${fm(x.станет)}</b>`
        : `прежнее отменится, начислится заново (<b>${x.станет > x.было ? '+' : '−'}${fm(Math.abs(x.станет - x.было))}</b>)`;
    return `<div>• ${БЛОКИ[x.kind]}: ${fm(x.было)} → ${fm(x.станет)} — ${что}</div>`;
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

// ==================== ДОГОВОРЁННОСТЬ (731) ====================
// Делитель, цена номера и доплата за поздний выезд: своё значение вместо расчётного —
// только через окно «Персональная договорённость»; хранится по месту, переживает новые окна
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

const ктоВизит = v => `${v.name}${v.room ? ` · ${v.building || ''} №${v.room}` : ''} · ${дата(v.check_in)} — ${v.check_out ? дата(v.check_out) : '…'}`;

async function договорённость(rid, k, value) {
    const f = forms[rid];
    const п = ПОЛЯ[k];
    const calc = п.calc(f);
    const who = ктоВизит(f.v);
    if (value === calc || (k === 'roomPrice' && !f.roomPriceCalc)) {
        if (k === 'roomPrice' && !f.roomPriceCalc) f.roomPrice = value;
        if (f.ag[п.field]) { const r = await FinAgreement.clear(rid, п.field, { who, what: п.what, calcText: п.fmt(calc) }); if (r) f.ag = r; }
    } else {
        const c = await FinAgreement.ask({ who, what: п.what, calcText: п.fmt(calc), valueText: п.fmt(value) });
        if (c !== null) { const r = await FinAgreement.save(rid, п.field, calc, value, c); if (r) f.ag = r; }
    }
    применитьДоговорённости(f);
    renderForms();
}

const отметка = (rid, f, k) => {
    const п = ПОЛЯ[k];
    return FinAgreement.badge(f.ag?.[п.field], п.fmt(п.calc(f)), `data-gc-agr="${rid}" data-k="${k}"`);
};

// ==================== ДЛЯ ВСЕХ В НОМЕРЕ СРАЗУ (ВГ 24.12) ====================
// Отмечено двое и больше из одного номера — цена, делитель и поздний выезд ставятся всем
// одним действием и одним подтверждением; хранится, как и раньше, договорённостью у каждого
function группыНомеров() {
    const m = new Map();
    for (const rid of selected) {
        const f = forms[rid];
        if (!f || f.payOnly || f.freeOn || !f.v.room_id) continue;
        if (!m.has(f.v.room_id)) m.set(f.v.room_id, []);
        m.get(f.v.room_id).push(f);
    }
    return [...m.entries()].filter(([, ff]) => ff.length > 1);
}
const группаНомера = room => группыНомеров().find(([id]) => id === room)?.[1] || [];
const свойНомер = ff => ff.filter(f => !f.extraBed);                       // на доп. кровати цена своя
const сВыездом = ff => ff.filter(f => f.v.check_out && !f.leaveOut);
const ктоНомер = ff => `${ff[0].v.building || ''} №${ff[0].v.room}: ${ff.map(f => f.v.name).join(', ')}`;
// Общее значение; у людей разное — null
const общее = (ff, get) => ff.length && ff.every(f => get(f) === get(ff[0])) ? get(ff[0]) : null;

// Общее питание: только дни, которые есть в ленте у всех (даты разные — остальное у каждого ниже)
const сПитанием = ff => ff.filter(f => f.meals.length);
const общиеДни = ff => ff.length > 1 ? ff[0].meals.map(m => m.d).filter(d => ff.every(f => f.meals.some(m => m.d === d))) : [];
const приём = (f, d) => f.meals.find(m => m.d === d);

function питаниеВсемHtml(все) {
    const ff = сПитанием(все), дни = общиеДни(ff);
    if (!дни.length) return '';
    const безПитания = все.filter(f => !f.meals.length).map(f => f.v.name);
    const естьДругие = ff.some(f => f.meals.length > дни.length);
    const галка = (d, k, назв) => {
        const сколько = ff.filter(f => приём(f, d)[k]).length;
        return `<label class="flex items-center gap-1 cursor-pointer">
            <input type="checkbox" class="checkbox checkbox-xs" data-gc-room-meal="${d}" data-m="${k}" ${сколько === ff.length ? 'checked' : ''} ${сколько && сколько < ff.length ? 'data-part' : ''}> ${назв}${сколько && сколько < ff.length ? ` <span class="opacity-70">${сколько} из ${ff.length}</span>` : ''}</label>`;
    };
    const кнопки = (k, назв) => `<span>${назв}:
        <button type="button" class="link link-primary" data-gc-room-meals="${k}" data-on="1">всем</button> ·
        <button type="button" class="link link-primary" data-gc-room-meals="${k}" data-on="0">никому</button></span>`;
    return `<div class="mt-3">
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs mb-1"><span class="font-semibold uppercase opacity-60">Питание</span>
            ${кнопки('b', 'завтраки')} ${кнопки('l', 'обеды')}</div>
        <div class="flex flex-wrap gap-1">${дни.map(d => `<div class="border border-base-300 bg-base-100 rounded-lg px-2 py-1 text-xs">
            <div class="font-medium">${дата(d)}</div>${галка(d, 'b', 'завтрак')}${галка(d, 'l', 'обед')}</div>`).join('')}</div>
        ${естьДругие ? '<div class="text-xs opacity-70 mt-1">Даты у людей разные: здесь только общие дни, остальные — у каждого ниже</div>' : ''}
        ${безПитания.length ? `<div class="text-xs opacity-70 mt-1">Без питания, не затронет: ${e(безПитания.join(', '))}</div>` : ''}
    </div>`;
}

function приёмыВсем(room, дни, k, on) {
    const ff = сПитанием(группаНомера(room));
    for (const d of дни || общиеДни(ff)) for (const f of ff) { const m = приём(f, d); if (m) m[k] = on; }
    renderForms();
}

// Кто платит за номер — прямо в общем блоке; только если у всех одни даты (иначе доли разные)
function плательщикHtml(ff) {
    const key = ключНомера(ff[0].v);
    if (ff.some(f => f.extraBed || ключНомера(f.v) !== key)) return '';
    const платит = плательщикНомера(ff[0].v);
    // один человек в номере может быть с карточкой, остальные — места брони без имён
    const имя = (f, i) => ff.some(x => x !== f && x.v.name === f.v.name) ? `${f.v.name} (${i + 1})` : f.v.name;
    const кн = (вкл, attrs, текст) => `<button type="button" class="btn btn-xs ${вкл ? 'btn-primary' : 'btn-outline'}" aria-pressed="${вкл}" ${attrs}>${текст}</button>`;
    return `<div class="flex flex-wrap items-center gap-1 mt-2">За номер платит:
        ${кн(!платит, `data-gc-payer="" data-key="${e(key)}"`, 'каждый за себя')}
        ${ff.map((f, i) => кн(платит === f.v.resident_id, `data-gc-payer="${f.v.resident_id}"`, e(имя(f, i)))).join('')}
    </div>`;
}

function группыHtml() {
    return группыНомеров().map(([room, ff]) => {
        const св = свойНомер(ff), вв = сВыездом(ff);
        const цена = общее(св, f => f.roomPrice), чел = общее(св, f => f.people), время = общее(вв, f => f.depTime);
        const доплата = round2(вв.reduce((a, f) => a + расчёт(f).доплата, 0));
        const снята = вв.some(f => f.ag?.late_fee && Number(f.ag.late_fee.value) === 0);
        return `<div class="border border-primary/40 bg-primary/5 rounded-xl p-3 mb-3 text-sm" data-gc-room="${room}">
            <div class="font-semibold mb-2">Для всех в номере сразу <span class="font-normal opacity-70">· ${e(ff[0].v.building || '')} №${e(String(ff[0].v.room))} · ${ff.length} чел.</span></div>
            ${св.length > 1 ? `<div class="flex flex-wrap items-center gap-1 mb-2">
                Номер за сутки <input type="number" min="0" step="50" class="input input-bordered input-xs w-24" data-gc-room-k="price" aria-label="Цена номера за сутки для всех" value="${цена ?? ''}" placeholder="разная">
                ÷ <input type="number" min="1" step="1" class="input input-bordered input-xs w-20" data-gc-room-k="people" aria-label="На сколько человек делить для всех" value="${чел ?? ''}" placeholder="разное"> чел.
                <button type="button" class="btn btn-primary btn-xs ml-1" data-gc-room-act="price">Поставить всем</button>
            </div>` : ''}
            ${вв.length ? `<div class="flex flex-wrap items-center gap-1">
                Уезжают в ~ <input type="time" step="900" class="input input-bordered input-xs w-24" data-gc-room-k="time" aria-label="Время выезда для всех" value="${e(время || '')}">
                ${время === null ? '<span class="text-xs opacity-70">сейчас у всех разное</span>' : ''}
                · поздний выезд: <b>${доплата > 0 ? inr(доплата) : 'без доплаты'}</b>${доплата > 0 ? ' за всех' : ''}
                ${доплата > 0 ? `<button type="button" class="btn btn-outline btn-xs ml-1" data-gc-room-act="nolate">Убрать доплату всем</button>` : ''}
                ${снята ? `<button type="button" class="link link-primary text-xs ml-1" data-gc-room-act="late">вернуть доплату по расчёту</button>` : ''}
            </div>` : ''}
            ${плательщикHtml(ff)}
            ${питаниеВсемHtml(ff)}
        </div>`;
    }).join('');
}

// Сохранить каждому: своё значение — договорённость, совпало с расчётом — договорённость снимается
async function поставитьВсем(ff, k, value, comment) {
    const п = ПОЛЯ[k];
    for (const f of ff) {
        const calc = п.calc(f);
        if (k === 'roomPrice' && !f.roomPriceCalc) f.roomPrice = value;   // цены нет в Тарифах — не договорённость
        const снять = value === null || value === calc || (k === 'roomPrice' && !f.roomPriceCalc);
        if (снять ? !f.ag[п.field] : f.ag[п.field] && Number(f.ag[п.field].value) === value) continue;
        const ag = await FinAgreement.save(f.v.resident_id, п.field, снять ? null : calc, снять ? null : value, comment);
        if (!ag) return false;
        f.ag = ag;
        применитьДоговорённости(f);
    }
    return true;
}

async function ценаВсем(room, цена, чел) {
    const ff = свойНомер(группаНомера(room));
    if (!(цена > 0) || !(чел >= 1)) { Layout.showNotification('Впишите цену номера и на сколько человек делить', 'warning'); return; }
    // подтверждение — только если хоть у кого-то отличается от расчёта
    const своё = ff.filter(f => чел !== f.peopleCalc || (f.roomPriceCalc && цена !== f.roomPriceCalc));
    let c = '';
    if (своё.length) {
        c = await FinAgreement.ask({ who: ктоНомер(ff), what: 'Номер за сутки, всем',
            calcText: [...new Set(своё.map(f => `${inr(f.roomPriceCalc)} ÷ ${f.peopleCalc}`))].join('; '), valueText: `${inr(цена)} ÷ ${чел}` });
        if (c === null) return;
    }
    if (await поставитьВсем(ff, 'roomPrice', цена, c)) await поставитьВсем(ff, 'people', чел, c);
    renderForms();
}

async function доплатаВсем(room, убрать) {
    let ff = сВыездом(группаНомера(room));
    let c = '';
    if (убрать) {
        ff = ff.filter(f => расчёт(f).доплата > 0);
        c = await FinAgreement.ask({ who: ктоНомер(ff), what: 'Доплата за поздний выезд, всем',
            calcText: inr(round2(ff.reduce((a, f) => a + расчёт(f).доплатаРасчёт, 0))), valueText: 'без доплаты' });
        if (c === null) return;
    }
    await поставитьВсем(ff, 'lateFee', убрать ? 0 : null, c);
    renderForms();
}

function personHtml(rid, f) {
    if (f.person.mode === 'linked') {
        return `<div class="text-xs opacity-70 mb-2">Карточка: <b>${e(f.v.name)}</b></div>`;
    }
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

function renderForms() {
    const wrap = document.getElementById('gcForms');
    wrap.innerHTML = группыHtml() + [...selected].map(rid => {
        const f = forms[rid];
        if (!f) return '';
        const r = расчёт(f);
        const v = f.v;
        const было = FinUtils.fmtMoney(v.charged, v.charge_currency || 'INR');
        const уже = Number(v.charged) <= 0 ? '' : f.recalc
            ? `<div class="alert alert-info py-2 px-2 text-xs mb-2 flex-col items-stretch gap-1">
                <div><b>Перерасчёт: было ${было} → станет ${inr(r.итого)}.</b> Прежние начисления визита отменятся с записью «было → стало»; переплата — сдача гостю, недоплата — долг.</div>
                <div class="flex flex-wrap items-center gap-2">
                    <input type="text" class="input input-bordered input-xs flex-1 min-w-48" placeholder="Причина перерасчёта * (например: уезжает на день раньше)" data-gc-f="${rid}" data-k="recalcReason" value="${e(f.recalcReason || '')}">
                    <button type="button" class="link text-xs" data-gc-recalc="${rid}" data-on="0">не пересчитывать — добавить к начисленному</button>
                </div>
            </div>`
            : режимИзменений(f) ? `<div class="alert alert-info py-2 px-2 text-xs mb-2 flex-col items-stretch gap-0.5">
                <div><b>По визиту уже начислено ${было}.</b> Начислится только то, что изменилось по шахматке:</div>
                ${сводкаИзменений(f, изменения(f))}
                <div class="opacity-70">Снимите дни питания или поменяйте цену — сумма блока обновится, без удвоения. «Дополнительно» добавится к начисленному.
                    <button type="button" class="link" data-gc-recalc="${rid}" data-on="1">Пересчитать всё заново с причиной</button></div>
            </div>`
            : `<div class="alert alert-warning py-1 px-2 text-xs mb-2">По этому визиту уже начислено ${было}. Новое начисление добавится к нему.
                <button type="button" class="link font-semibold" data-gc-recalc="${rid}" data-on="1">Пересчитать вместо добавления</button></div>`;
        const последний = f.meals.length - 1;
        if (f.payOnly) {
            const net = Number(v.balance?.net) || 0, cur = v.balance?.currency || 'INR';
            const сп = f.old?.length ? изменения(f).filter(x => x.меняется) : [];
            return `<div class="border border-base-300 rounded-xl p-3 mb-3 flex flex-wrap items-center gap-2" data-gc-form="${rid}">
                <div class="font-semibold">${e(v.name)} <span class="font-normal text-sm opacity-60">· ${v.room ? `${e(v.building || '')} №${e(String(v.room))}` : 'самостоятельное проживание'} · ${дата(v.check_in)} — ${v.check_out ? дата(v.check_out) : '…'}</span></div>
                <span class="text-sm">уже начислено ${FinUtils.fmtMoney(v.charged, v.charge_currency || 'INR')}${net > 0.005 ? ` · <span class="text-error">долг ${FinUtils.fmtMoney(net, cur)}</span>` : net < -0.005 ? ` · <span class="text-success">аванс ${FinUtils.fmtMoney(-net, cur)}</span>` : ' · оплачено'} — войдёт в оплату</span>
                <button type="button" class="btn btn-ghost btn-xs ml-auto text-primary" data-gc-recalc="${rid}" data-on="1" title="Даты или питание поменялись — прежние начисления отменятся, новое по шахматке; переплату выдадите сдачей">пересчитать</button>
                <button type="button" class="btn btn-ghost btn-xs ${сп.length ? 'text-warning font-semibold' : ''}" data-gc-addcharge="${rid}">${сп.length ? 'начислить изменения' : 'изменить / добавить'}</button>
                ${сп.length ? `<div class="w-full text-xs text-warning">По шахматке изменилось: ${сп.map(x => `${БЛОКИ[x.kind]} ${FinUtils.fmtMoney(x.было, x.cur)} → ${FinUtils.fmtMoney(x.станет, x.cur)}`).join(', ')}</div>` : ''}
            </div>`;
        }
        return `<div class="border border-base-300 rounded-xl p-3 mb-3" data-gc-form="${rid}">
            <div class="flex flex-wrap justify-between gap-2 mb-2">
                <div class="font-semibold">${e(v.name)} <span class="font-normal text-sm opacity-60">· ${v.room ? `${e(v.building || '')} №${e(String(v.room))} (${v.capacity}-мест.)` : 'самостоятельное проживание'} · ${дата(v.check_in)} — ${v.check_out ? дата(v.check_out) : '…'}</span></div>
                <div class="font-mono font-semibold">${режимИзменений(f) && !f.freeOn
                    ? (() => { const сп = изменения(f), d = round2(разницаИзменений(сп) + r.доп / ((сп[0].cur === 'INR' ? 1 : Number(FinParticipants.rates()[сп[0].cur])) || 1));
                        return `${d < 0 ? '−' : '+'}${FinUtils.fmtMoney(Math.abs(d), сп[0].cur)}`; })()
                    : inr(r.итого)}</div>
            </div>
            ${уже}
            <label class="flex flex-wrap items-center gap-2 text-sm mb-2 cursor-pointer">
                <input type="checkbox" class="toggle toggle-sm" data-gc-f="${rid}" data-k="freeOn" ${f.freeOn ? 'checked' : ''}>
                Без оплаты
                ${f.freeOn ? `<input type="text" list="gcFreeReasons" class="input input-bordered input-xs flex-1 min-w-48" placeholder="Причина *" data-gc-f="${rid}" data-k="freeReason" value="${e(f.freeReason)}">` : '<span class="text-xs opacity-60">гость ашрама, за счёт ашрама, пожертвование</span>'}
            </label>
            ${f.freeOn ? `<datalist id="gcFreeReasons"><option value="Гость ашрама"><option value="За счёт ашрама"><option value="Пожертвование"></datalist>
            <div class="text-xs opacity-60">Начисления не будет, визит перестанет висеть «не начислено», серый $ в шахматке уйдёт. Частичная оплата — обычное начисление со скидкой.</div>` : `
            ${personHtml(rid, f)}
            ${!v.room_id ? `<div class="text-xs opacity-60 mb-3">Живёт самостоятельно — за жильё не начисляется</div>` : `
            <div class="text-xs font-semibold uppercase opacity-60 mb-1">Проживание</div>
            ${f.movedNote ? `<div class="text-xs opacity-70 mb-1">${e(f.movedNote)}</div>` : ''}
            <div class="flex flex-wrap items-center gap-1 text-sm mb-3">
                <input type="number" min="0" step="1" class="input input-bordered input-xs w-16" data-gc-f="${rid}" data-k="nights" value="${f.nights}"> ноч. ×
                (<input type="number" min="0" step="50" class="input input-bordered input-xs w-24" data-gc-f="${rid}" data-k="roomPrice" value="${f.roomPrice}" title="Цена номера за сутки">
                ${!f.extraBed && плательщикНомера(v) ? (плательщикНомера(v) === rid ? 'номер целиком' : '× 0 — платит сосед')
                    : `÷ <input type="number" min="1" step="1" class="input input-bordered input-xs w-14" data-gc-f="${rid}" data-k="people" value="${f.people}" title="Сколько человек делят номер"> чел.`}
                = <span class="font-mono">${inr(r.заНочь)}</span>)
                = <b class="font-mono" title="${e(FinAgreement.formula({ nights: f.nights, roomPrice: f.roomPrice, people: f.people,
                    nightPrice: r.заНочь, extraBed: f.extraBed, late: r.поздний, depTime: f.depTime, lateFee: r.доплата,
                    total: round2(r.проживание + r.доплата) }))}">${inr(r.проживание)}</b>
                ${отметка(rid, f, 'roomPrice')} ${отметка(rid, f, 'people')}
                <div class="w-full">${FinAgreement.chips({ extraBed: f.extraBed, whole: v.whole_room || плательщикНомера(v) === rid,
                    people: плательщикНомера(v) && !f.extraBed ? (плательщикНомера(v) === rid ? 1 : 0) : f.people, late: r.поздний,
                    night: ArrivalTime.isNight(f.arrTime), agreed: Object.keys(f.ag || {}).map(k => ({ people: 'делитель', late_fee: 'доплата', room_price: 'цена номера', breakfast_price: 'цена завтрака', lunch_price: 'цена обеда' })[k] || k) })}</div>
            </div>
            ${v.check_out && !f.leaveOut ? `<div class="flex flex-wrap items-center gap-1 text-sm -mt-2 mb-3">
                Уезжает ${дата(v.check_out)} в ~ <input type="time" step="900" class="input input-bordered input-xs w-24" data-gc-f="${rid}" data-k="depTime" value="${e(f.depTime)}">
                · поздний выезд: <span class="opacity-70">${f.depTime ? FinAgreement.lateLabel(r.поздний) : 'время не указано'}</span>
                ${r.доплатаРасчёт > 0 || f.ag?.late_fee ? `= <input type="number" min="0" step="50" class="input input-bordered input-xs w-24" data-gc-f="${rid}" data-k="lateFee" value="${r.доплата}"> ${r.доплата > 0 ? `<button type="button" class="link link-primary text-xs" data-gc-nolate="${rid}">убрать доплату</button>` : ''} ${отметка(rid, f, 'lateFee')}` : ''}
                <div class="w-full text-xs opacity-60">До 14:00 — без доплаты, 14:00–19:00 — ½ суток, после 19:00 — сутки (цена ночи этого человека)</div>
            </div>` : ''}
            ${v.check_out ? `<div class="flex flex-wrap items-center gap-1 text-xs -mt-2 mb-3">
                Выезд из номера <input type="date" class="input input-bordered input-xs" data-gc-f="${rid}" data-k="leaveOut" value="${f.leaveOut || v.check_out}" min="${v.check_in}" max="${v.check_out}">
                ${f.leaveOut && f.leaveOut < v.check_out ? `
                    <label class="flex items-center gap-1 cursor-pointer ml-2"><input type="radio" class="radio radio-xs" name="gcLeave_${rid}" data-gc-f="${rid}" data-k="leaveMode" value="gone" ${f.leaveMode !== 'self' ? 'checked' : ''}> уехал совсем</label>
                    <label class="flex items-center gap-1 cursor-pointer ml-2"><input type="radio" class="radio radio-xs" name="gcLeave_${rid}" data-gc-f="${rid}" data-k="leaveMode" value="self" ${f.leaveMode === 'self' ? 'checked' : ''}> живёт сам и питается с нами до</label>
                    <input type="date" class="input input-bordered input-xs" data-gc-f="${rid}" data-k="selfUntil" value="${f.selfUntil || v.check_out}" min="${f.leaveOut}">
                    <div class="w-full opacity-60">${f.leaveMode === 'self'
                        ? 'Номер закроется этой датой, в шахматке откроется «Самостоятельное проживание» с питанием — его прасад начисляется отдельным визитом'
                        : 'Шахматка и кухня — по новой дате выезда'}</div>` : ''}
            </div>` : ''}
            ${(() => {
                // соседи отмечены вместе — можно записать весь номер на одного
                const соседи = соседиВОкне(v);
                if (f.extraBed || соседи.length < 2) return '';
                const платит = плательщикНомера(v);
                const имя = платит ? forms[платит].v.name : '';
                return `<div class="flex flex-wrap items-center gap-2 text-xs -mt-2 mb-2">
                    <span class="opacity-60">Номер на ${соседи.length}:</span>
                    ${платит === rid ? `<b>этот гость платит за весь номер</b>`
                        : платит ? `<b>за номер платит ${e(имя)}</b> — здесь только питание`
                        : `каждый платит свою долю`}
                    ${платит !== rid ? `<button type="button" class="link link-primary" data-gc-payer="${rid}">${платит ? 'Платит этот гость' : 'Весь номер платит этот гость'}</button>` : ''}
                    ${платит ? `<button type="button" class="link" data-gc-payer="" data-key="${e(ключНомера(v))}">Каждый за себя</button>` : ''}
                </div>`;
            })()}
            ${плательщикНомера(v) ? '' : (() => {
                const койки = Math.max(Number(f.roomType?.capacity) || Number(v.capacity) || 1, 1);
                const жильцов = Math.max(Number(v.roommates) || 1, 1);
                if (v.whole_room) return `<div class="text-xs -mt-2 mb-2"><b>Номер целиком (без подселения)</b> — цена номера ÷ ${Math.max(Number(v.booking_roommates) || 1, 1)} (жильцы этой брони)</div>`;
                if (f.extraBed || койки === жильцов) return '';
                return f.people === койки
                    ? `<div class="text-xs -mt-2 mb-2 opacity-70">÷ ${койки} — койко-место. Семья заняла номер целиком? <button type="button" class="link link-primary" data-gc-people="${rid}" data-n="${жильцов}">÷ ${жильцов} жильцов</button></div>`
                    : f.people === жильцов
                    ? `<div class="text-xs -mt-2 mb-2 opacity-70">÷ ${жильцов} — номер на семью. <button type="button" class="link link-primary" data-gc-people="${rid}" data-n="${койки}">Койко-место: ÷ ${койки}</button></div>`
                    : '';
            })()}
            ${f.roomType?.price == null ? `<div class="text-xs text-warning -mt-2 mb-2">Цена номера ${f.roomType ? `«${e(f.roomType.name)}»` : `в здании «${e(v.building || '')}»`} не задана в Тарифах — впишите вручную</div>` : ''}
            ${f.roomType && Number(v.capacity) > Number(f.roomType.capacity) ? `<label class="flex flex-wrap items-center gap-1 text-sm mb-3 -mt-2 cursor-pointer">
                <input type="checkbox" class="checkbox checkbox-xs" data-gc-f="${rid}" data-k="extraBed" ${f.extraBed ? 'checked' : ''}>
                на доп. кровати <span class="opacity-60">(${v.capacity}-местный = ${f.roomType?.capacity}-местный + доп. кровать)</span>
                ${f.extraBed ? `— <input type="number" min="0" step="50" class="input input-bordered input-xs w-20" data-gc-f="${rid}" data-k="extraBedPrice" value="${f.extraBedPrice}"> за ночь` : ''}
            </label>` : ''}
            `}
            ${v.has_meals === false && !f.mealsOn ? `<div class="text-xs mb-3"><span class="opacity-60">Питание в шахматке выключено</span>
                <button type="button" class="btn btn-ghost btn-xs text-primary" data-gc-meals-on="${rid}" title="Если выключено по ошибке — включится и в шахматке, кухня посчитает его">включить питание</button></div>` : `
            <div class="text-xs font-semibold uppercase opacity-60 mb-1 flex items-center gap-2">Питание
                <button type="button" class="btn btn-ghost btn-xs normal-case font-normal" data-gc-all="${rid}" data-on="1">все</button>
                <button type="button" class="btn btn-ghost btn-xs normal-case font-normal" data-gc-all="${rid}" data-on="0">ничего</button>
            </div>
            ${f.period ? `<div class="flex flex-wrap items-center gap-1 text-sm mb-2">
                Начислить за
                <input type="date" class="input input-bordered input-xs" data-gc-period="${rid}" data-k="from" value="${f.period.from}" min="${v.check_in}" max="${v.check_out}">
                —
                <input type="date" class="input input-bordered input-xs" data-gc-period="${rid}" data-k="to" value="${f.period.to}" min="${v.check_in}" max="${v.check_out}">
                ${v.charged_to ? `<span class="text-xs opacity-70">уже начислено по ${дата(v.charged_to)}</span>` : ''}
            </div>` : ''}
            <div class="flex flex-wrap gap-1 mb-1">
                ${f.meals.map((m, i) => `<div class="border border-base-300 rounded-lg px-2 py-1 text-xs">
                    <div class="font-medium">${дата(m.d)}</div>
                    <label class="flex items-center gap-1 cursor-pointer" ${i === 0 ? 'title="Завтрак в день заезда = ранний заезд в шахматке"' : ''}>
                        <input type="checkbox" class="checkbox checkbox-xs" data-gc-meal="${rid}" data-i="${i}" data-m="b" ${m.b ? 'checked' : ''}> завтрак</label>
                    <label class="flex items-center gap-1 cursor-pointer" ${i === последний ? 'title="Обед в день выезда = поздний выезд в шахматке"' : ''}>
                        <input type="checkbox" class="checkbox checkbox-xs" data-gc-meal="${rid}" data-i="${i}" data-m="l" ${m.l ? 'checked' : ''}> обед</label>
                </div>`).join('') || '<span class="text-xs opacity-60">Дней питания нет</span>'}
            </div>
            <div class="flex flex-wrap items-center gap-1 text-sm mb-1">
                ${r.завтраков} × <input type="number" min="0" step="10" class="input input-bordered input-xs w-20" data-gc-f="${rid}" data-k="bPrice" value="${f.bPrice}"> завтрак
                + ${r.обедов} × <input type="number" min="0" step="10" class="input input-bordered input-xs w-20" data-gc-f="${rid}" data-k="lPrice" value="${f.lPrice}"> обед
                = <b class="font-mono">${inr(r.питание)}</b>
                ${отметка(rid, f, 'bPrice')} ${отметка(rid, f, 'lPrice')}
            </div>
            <div class="text-[11px] opacity-60 mb-3">Завтрак в день заезда и обед в день выезда уходят в шахматку (ранний заезд / поздний выезд), снятые дни в середине — кухне как пропуск</div>`}
            <div class="text-xs font-semibold uppercase opacity-60 mb-1">Дополнительно</div>
            <div class="flex flex-wrap items-center gap-1 mb-2">
                <input type="number" min="0" step="10" class="input input-bordered input-xs w-24" placeholder="₹" data-gc-f="${rid}" data-k="extraAmt" value="${f.extraAmt || ''}">
                <input type="text" class="input input-bordered input-xs flex-1 min-w-40" placeholder="За что (такси, стирка…)" data-gc-f="${rid}" data-k="extraDesc" value="${e(f.extraDesc)}">
            </div>
            <input type="text" class="input input-bordered input-xs w-full" placeholder="Комментарий (необязательно)" data-gc-f="${rid}" data-k="comment" value="${e(f.comment)}">`}
        </div>`;
    }).join('');
    wrap.querySelectorAll('[data-part]').forEach(x => { x.indeterminate = true; });   // ест часть семьи
    renderTotal();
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

function renderTotal() {
    const сумма = [...selected].reduce((a, rid) => a + (forms[rid] ? расчёт(forms[rid]).итого : 0), 0);
    document.getElementById('gcTotal').innerHTML = pickerOpen && selected.size ? `Отмечено: ${selected.size}`
        : selected.size
        ? `Итого: <b class="font-mono">${inr(сумма)}</b> · гостей: ${selected.size}` : 'Отметьте гостей в списке';
    document.getElementById('gcSave').disabled = !selected.size;
    // все отмеченные уже начислены — кнопка ведёт сразу к оплате
    const толькоОплата = selected.size && [...selected].every(rid => forms[rid]?.payOnly);
    document.getElementById('gcSave').textContent = толькоОплата ? 'К оплате'
        : [...selected].some(rid => forms[rid]?.recalc) ? 'Пересчитать' : 'Начислить';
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
        Layout.showNotification(`«${имя}» вписан у двоих — впишите разные имена или нажмите «Весь номер платит этот гость»`, 'warning');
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

async function save() {
    const retreatId = await FinParticipants.noEventRetreatId();
    // проверка до первой записи: всё или ничего по понятным ошибкам
    for (const rid of selected) {
        const f = forms[rid];
        if (f.payOnly) continue;
        if (f.freeOn) {
            if (!f.freeReason.trim()) { Layout.showNotification(`${f.v.name}: укажите причину «без оплаты»`, 'warning'); return; }
            continue;
        }
        if (карточкаНеНужна(f)) continue;
        if (f.person.mode === 'existing' && !f.person.id) { Layout.showNotification(`${f.v.name}: выберите карточку`, 'warning'); return; }
        if (f.person.mode === 'new') {
            const np = f.person.np;
            if (!(np.spiritual_name || np.first_name).trim()) { Layout.showNotification(`${f.v.name}: нужно имя`, 'warning'); return; }
            if (!await новаяНеДубль(f)) return;
        }
        if (f.recalc) {
            if (!(f.recalcReason || '').trim()) { Layout.showNotification(`${f.v.name}: укажите причину перерасчёта`, 'warning'); return; }
            if (f.old?.some(c => (c.currency_code || 'INR') !== (f.old[0].currency_code || 'INR'))) {
                Layout.showNotification(`${f.v.name}: начисления в разных валютах — перерасчёт через карточку участника`, 'warning'); return;
            }
            continue;   // перерасчёт в ноль — допустим: всё прежнее отменится
        }
        if (режимИзменений(f)) {
            if (f.old.some(c => (c.currency_code || 'INR') !== (f.old[0].currency_code || 'INR'))) {
                Layout.showNotification(`${f.v.name}: начисления в разных валютах — перерасчёт через карточку участника`, 'warning'); return;
            }
            if (!изменения(f).some(x => x.меняется) && !(расчёт(f).доп > 0)) {
                Layout.showNotification(`${f.v.name}: по шахматке ничего не изменилось — начислять нечего`, 'warning'); return;
            }
            continue;
        }
        if (расчёт(f).итого <= 0 && !заНомерПлатитДругой(f)) { Layout.showNotification(`${f.v.name}: нечего начислять`, 'warning'); return; }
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
            if (f.depTime !== f.depTimeSaved && !await call('fin_set_departure_time', { resident_id: rid, departure_time: f.depTime || null })) return;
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
        // «Уезжает в ~» из окна → место в шахматке (731): кухня считает по нему же
        if (f.depTime !== f.depTimeSaved && !await call('fin_set_departure_time', { resident_id: rid, departure_time: f.depTime || null })) return;
        // края питания → шахматка, чтобы цифра кухни совпала с начислением
        // (промежуток не с заезда / не до выезда — край не трогаем)
        if (f.meals.length) {
            const ранний = f.meals[0].b, поздний = f.meals[f.meals.length - 1].l;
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
        if (f.nights > 0 && r.заНочь > 0) rows.push({ ...base, id: crypto.randomUUID(), kind: 'accommodation',
            description: `${f.extraBed ? 'Доп. кровать' : 'Проживание'} ${дата(v.check_in)}–${v.check_out ? дата(v.check_out) : '…'}${где}${плательщикНомера(v) === rid ? ` (номер целиком за ${соседиВОкне(v).filter(x => !x.extraBed).map(x => x.v.name).join(', ')})`
                : !f.extraBed && f.people > 1 ? ` (номер ${inr(f.roomPrice)} ÷ ${f.people})` : ''}${хвост}`,
            quantity: f.nights, unit_price: вВалюту(r.заНочь) });
        if (r.завтраков && f.bPrice > 0) rows.push({ ...base, id: crypto.randomUUID(), kind: 'meals',
            description: описаниеПриёмов('Завтраки', f.meals, 'b'), quantity: r.завтраков, unit_price: вВалюту(f.bPrice) });
        if (r.обедов && f.lPrice > 0) rows.push({ ...base, id: crypto.randomUUID(), kind: 'meals',
            description: описаниеПриёмов('Обеды', f.meals, 'l'), quantity: r.обедов, unit_price: вВалюту(f.lPrice) });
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
    if (!толькоОплата) Layout.showNotification(пересчитаны.length ? 'Пересчитано' : первый ? 'Начислено — можно принимать оплату' : 'Сохранено', 'success');
    await FinParticipants.reload();
    if (первый) {
        await FinParticipants.openCardById(первый);
        // форма оплаты сразу со всеми, кому начислили: кто не платит — строку можно убрать
        if (остальные.length) await FinParticipants.openPaymentFor(остальные);
        // перерасчёт одного гостя дал переплату — сразу окно выдачи сдачи (возврат аванса с кассы)
        else if (пересчитаны.includes(первый)) FinParticipants.openRefundAdvance();
    }
}

// ==================== СОБЫТИЯ ====================
function init() {
    document.getElementById('tariffsForm')?.addEventListener('submit', FinUtils.lockedSubmit(submitTariffs));
    // кнопка вне формы — блокировка от двойного нажатия вручную
    const saveBtn = document.getElementById('gcSave');
    saveBtn?.addEventListener('click', async () => {
        if (saveBtn.disabled) return;
        saveBtn.disabled = true;
        try { await save(); } finally { saveBtn.disabled = !selected.size; }
    });
    document.getElementById('gcReload')?.addEventListener('click', loadVisits);
    // список визитов за период
    document.querySelectorAll('[data-gv-step]').forEach(b => b.addEventListener('click', () => { setStep(b.dataset.gvStep); loadVisitList(); }));
    document.getElementById('gvPeriod')?.addEventListener('change', ev => { setStep(gv.step, ev.target.value); loadVisitList(); });
    document.getElementById('gvSearch')?.addEventListener('input', Layout.debounce(renderVisitList, 200));
    document.querySelector('main')?.addEventListener('click', ev => {
        const f = ev.target.closest('[data-gv-filter]');
        if (f) { gv.filter = gv.filter === f.dataset.gvFilter && !f.closest('.join') ? 'all' : f.dataset.gvFilter; renderVisitList(); return; }
        const row = ev.target.closest('[data-gv-visit]');
        if (row) openVisit(row.dataset.gvVisit);
    });
    document.getElementById('gvBody')?.addEventListener('keydown', ev => {
        const row = ev.target.closest('[data-gv-visit]');
        if (row && ev.key === 'Enter') openVisit(row.dataset.gvVisit);
    });
    document.getElementById('gcSearch')?.addEventListener('input', Layout.debounce(renderVisits, 200));
    document.getElementById('gcRoom')?.addEventListener('input', Layout.debounce(renderVisits, 200));
    document.getElementById('gcBuilding')?.addEventListener('change', renderVisits);
    document.getElementById('gcVisits')?.addEventListener('click', ev => {
        const row = ev.target.closest('[data-gc-visit]');
        if (row) toggleVisit(row.dataset.gcVisit);
    });
    const forms_ = document.getElementById('gcForms');
    // «все / ничего» по питанию — для долгих проживаний
    forms_?.addEventListener('click', ev => {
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
        const всем = ev.target.closest('[data-gc-room-act]');
        if (всем) {
            const блок = всем.closest('[data-gc-room]'), room = блок.dataset.gcRoom;
            const поле = k => Number(блок.querySelector(`[data-gc-room-k="${k}"]`).value) || 0;
            всем.disabled = true;   // от двойного нажатия; окно перерисуется после записи
            (всем.dataset.gcRoomAct === 'price' ? ценаВсем(room, поле('price'), поле('people'))
                : доплатаВсем(room, всем.dataset.gcRoomAct === 'nolate')).finally(() => { всем.disabled = false; });
            return;
        }
        const приёмы = ev.target.closest('[data-gc-room-meals]');
        if (приёмы) { приёмыВсем(приёмы.closest('[data-gc-room]').dataset.gcRoom, null, приёмы.dataset.gcRoomMeals, приёмы.dataset.on === '1'); return; }
        const безДоплаты = ev.target.closest('[data-gc-nolate]');
        if (безДоплаты) { договорённость(безДоплаты.dataset.gcNolate, 'lateFee', 0); return; }
        const дел = ev.target.closest('[data-gc-people]');
        if (дел) { договорённость(дел.dataset.gcPeople, 'people', Number(дел.dataset.n)); return; }
        const агр = ev.target.closest('[data-gc-agr]');
        if (агр) { договорённость(агр.dataset.gcAgr, агр.dataset.k, ПОЛЯ[агр.dataset.k].calc(forms[агр.dataset.gcAgr])); return; }
        const btn = ev.target.closest('[data-gc-all]');
        if (!btn) return;
        const on = btn.dataset.on === '1';
        forms[btn.dataset.gcAll].meals.forEach(m => { m.b = on; m.l = on; });
        renderForms();
    });
    forms_?.addEventListener('change', ev => {
        const el = ev.target;
        if (el.dataset.gcRoomMeal) {
            приёмыВсем(el.closest('[data-gc-room]').dataset.gcRoom, [el.dataset.gcRoomMeal], el.dataset.m, el.checked);
        } else if (el.dataset.gcRoomK) {
            if (el.dataset.gcRoomK !== 'time') return;   // цена и делитель — по кнопке «Поставить всем»
            for (const f of сВыездом(группаНомера(el.closest('[data-gc-room]').dataset.gcRoom))) { f.depTime = el.value; питаниеДняВыезда(f); }
            renderForms();
        } else if (el.dataset.gcMeal) {
            const f = forms[el.dataset.gcMeal];
            f.meals[Number(el.dataset.i)][el.dataset.m] = el.checked;
            renderForms();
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
            if (k === 'leaveOut') { выездИзНомера(f, el.value); renderForms(); return; }
            if (ПОЛЯ[k]) { const x = Number(el.value) || 0; договорённость(el.dataset.gcF, k, k === 'people' ? Math.max(x, 1) : x); return; }
            if (k === 'depTime') { f.depTime = el.value; питаниеДняВыезда(f); renderForms(); return; }
            f[k] = ['extraBed', 'freeOn'].includes(k) ? el.checked
                : ['extraDesc', 'comment', 'freeReason', 'leaveMode', 'selfUntil', 'recalcReason'].includes(k) ? el.value : Number(el.value) || 0;
            renderForms();
        }
    });
    // текстовые поля карточки — без перерисовки, чтобы не терять курсор
    forms_?.addEventListener('input', ev => {
        const el = ev.target;
        if (el.dataset.gcNp) forms[el.dataset.gcNp].person.np[el.dataset.k] = el.value;
    });
}

window.FinGuests = { open, openTariffs, showTariffLine, collapsePicker, expandPicker, типНомера, loadVisitList, openVisit,
    базаПитания, сохранитьПропуски, описаниеПриёмов };
init();
})();
