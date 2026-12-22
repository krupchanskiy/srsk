// ==================== ФИНАНСЫ: ПОДДЕРЖАНИЕ ШРСК → вкладка «Обслуживание» ====================
// Живой отчёт задач мастеров стройки (Дина Харидас, vedakala.ru) — только kind = maintenance (ВГ 05.12).
// Данные берёт edge-функция maintenance-report (ключ API — в секрете Supabase, не в коде).
// Сумма задачи = труд (расчёт системы Дины, средняя ставка) + расходники (реальные покупки).
// FACTORY — работы на Заводе: долг Завода, в итог ШРСК не входят (ВГ 05.12).
// Месяц задачи — по дате выполнения (как считает Дина — уточняем).
(function() {
'use strict';

const t = key => Layout.t(key);
const e = str => Layout.escapeHtml(str);
const tr = (key, fallback) => { const v = t(key); return v === key ? fallback : v; };
const inr = v => FinUtils.fmtMoney(Math.round(Number(v) || 0), 'INR');
const $ = id => document.getElementById(id);

const SINCE = '2026-11-27';
const CHART_JS = 'https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js';
const CHART_COLORS = ['#3b82f6', '#f59e0b', '#10b981', '#8b5cf6', '#ef4444', '#06b6d4', '#9ca3af'];
const CHART_TOP = 6;

// места в системе Дины; что неясно — код в скобках, пока Дина не расшифровал
const AREAS = {
    TEMPLE: ['Храм', 'Temple'],
    PRASADAM_HALL: ['Прасад-холл (кухня)', 'Prasadam hall (kitchen)'],
    GUEST_HOUSE: ['Гест-хаус', 'Guest house'],
    COTTAGE_1: ['Коттедж 1', 'Cottage 1'],
    COTTAGE_2: ['Коттедж 2', 'Cottage 2'],
    ASHRAM: ['Ашрам (ASHRAM)', 'Ashram'],
    STP: ['Очистные (STP)', 'Sewage plant (STP)'],
    PUMP_ROOM: ['Насосная (PUMP_ROOM)', 'Pump room'],
    COMMON: ['Общее (COMMON)', 'Common'],
    KUND_AREA: ['Кунда (KUND_AREA)', 'Kund area'],
    WORKSHOP: ['Мастерская (WORKSHOP)', 'Workshop'],
    SADHU_LAND: ['Садху-ленд', 'Sadhu land'],
    ORDERS: ['Заказы (ORDERS)', 'Orders'],
    FACTORY: ['Завод', 'Factory']
};
const areaLabel = code => {
    if (!code || code === '—') return tr('mnt_no_area', 'Без места');
    const a = AREAS[code];
    if (!a) return code;
    return DateUtils.getLang() === 'ru' ? a[0] : a[1];
};

// встроен во вкладку «Обслуживание» страницы «Поддержание ШРСК»: период задаёт месяц страницы,
// свои итоги и переключатели не показываем (они — в fin-upkeep.js)
const EMBED = !!document.getElementById('upkServiceSummary');
let tasks = [];             // все задачи с 27.11
let section = 'summary';
let range = 'month';        // «Где чинили»: выбранный месяц или весь срок с 27.11 (ВГ 22.12)
let step = 'month';
const open = new Set();     // раскрытые места / задачи / мастера
const tableOpen = new Map(); // место → номер столбца или 'all'

// дата задачи по Индии: сделано → проверено → начато → создано
const istDay = ts => ts ? new Date(ts).toLocaleDateString('sv-SE', { timeZone: 'Asia/Kolkata' }) : null;
function normalize(x) {
    const labor = Number(x.bill?.avg) || 0;
    const mat = Number(x.expensesTotal) || 0;
    return {
        id: x.id, code: x.code || '', title: x.title || '',
        area: x.area || '—', kind: x.workCategory || '—', assignee: x.assignee || '', co: x.coAssignee || '',
        workers: x.workers || 1, hours: Number(x.workHours) || 0, personHours: Number(x.personHours) || 0,
        hoursSource: x.hoursSource, status: x.status,
        day: istDay(x.doneAt || x.verifiedAt || x.startedAt || x.createdAt),
        labor, mat, total: labor + mat,
        expenses: (x.expenses || []).map(p => ({ description: p.description || '', amount: Number(p.amount) || 0 }))
    };
}

// ---------- период ----------
const todayIso = () => DateUtils.todayAshramISO();
function preset(p) {
    const now = new Date();
    let from = SINCE, to = todayIso();
    if (p === 'month') from = DateUtils.toISO(new Date(now.getFullYear(), now.getMonth(), 1));
    if (p === 'prev') {
        from = DateUtils.toISO(new Date(now.getFullYear(), now.getMonth() - 1, 1));
        to = DateUtils.toISO(new Date(now.getFullYear(), now.getMonth(), 0));
    }
    if (p === 'year') from = `${now.getFullYear()}-01-01`;
    if (from < SINCE) from = SINCE;
    $('mntFrom').value = from;
    $('mntTo').value = to;
    document.querySelectorAll('[data-mnt-preset]').forEach(b => b.classList.toggle('btn-active', b.dataset.mntPreset === p));
}

function bucketOf(day) {
    const [y, m] = day.split('-');
    if (step === 'year') return y;
    if (step === 'quarter') return `${y}-Q${Math.floor((Number(m) - 1) / 3) + 1}`;
    return `${y}-${m}`;
}
function bucketLabel(b) {
    if (step === 'year') return b;
    if (step === 'quarter') { const [y, q] = b.split('-Q'); return `${q} ${tr('cost_quarter_short', 'кв.')} ${y}`; }
    const d = DateUtils.parseDate(`${b}-01`);
    const s = d.toLocaleDateString(DateUtils.getLang(), { month: 'short', year: 'numeric' });
    return s.charAt(0).toUpperCase() + s.slice(1);
}
function bucketsBetween(from, to) {
    const out = [];
    const d = DateUtils.parseDate(from);
    d.setDate(1);
    const end = DateUtils.parseDate(to);
    for (; d <= end; d.setMonth(d.getMonth() + 1)) {
        const b = bucketOf(DateUtils.toISO(d));
        if (!out.includes(b)) out.push(b);
    }
    return out;
}

// номер комнаты — по названию задачи («в комнате 13», «в 21 номере», «room 5»): у Дины отдельного поля нет
const ROOM_AREAS = new Set(['GUEST_HOUSE', 'ASHRAM', 'COTTAGE_1', 'COTTAGE_2', 'APPARTMENTS']);
function roomOf(title) {
    const t = String(title || '').toLowerCase();
    const m = t.match(/(?:комнат[а-яё]*|номер[а-яё]*|room|№)\s*№?\s*(\d{1,3})(?![\d.,])/) || t.match(/(?:^|[^\d])(\d{1,3})\s*(?:-?[а-яё]{1,2}\s+)?(?:комнат|номер)/);
    return m ? m[1] : null;
}
// вид работы — поле workCategory у Дины (ВГ 22.12: «на что больше всего вызывают»)
const KINDS = { water: 'Водопровод и вода', electric: 'Электрика', construction: 'Строительные работы', doors_windows: 'Двери и окна',
    it: 'Интернет и связь', cleaning: 'Уборка', other: 'Другое' };
const kindLabel = k => k === '—' ? 'Вид не указан' : (KINDS[k] || k);
const roomLabel = key => { const [a, n] = key.split('|'); return `${areaLabel(a)} · № ${n}`; };

// ---------- расчёт ----------
const sum = (list, f) => list.reduce((a, x) => a + x[f], 0);
function groupBy(list, keyFn) {
    const m = new Map();
    list.forEach(x => { const k = keyFn(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); });
    return [...m.entries()].map(([key, rows]) => ({ key, rows, labor: sum(rows, 'labor'), mat: sum(rows, 'mat'), total: sum(rows, 'total') }))
        .sort((a, b) => b.total - a.total);
}
function compute() {
    const whole = EMBED && (range === 'all' || section !== 'summary');
    const from = whole ? SINCE : ($('mntFrom').value || SINCE), to = whole ? todayIso() : ($('mntTo').value || todayIso());
    const inPeriod = tasks.filter(x => x.day && x.day >= from && x.day <= to);
    const ours = inPeriod.filter(x => x.area !== 'FACTORY');
    const factory = inPeriod.filter(x => x.area === 'FACTORY');
    const buckets = bucketsBetween(from, to);
    const cells = (rows, f) => buckets.map(b => rows.filter(x => bucketOf(x.day) === b).reduce((a, x) => a + x[f], 0));
    const areas = groupBy(ours, x => x.area);
    areas.forEach(g => { g.cells = cells(g.rows, 'total'); });
    return {
        from, to, buckets, ours, factory, areas,
        labor: sum(ours, 'labor'), mat: sum(ours, 'mat'), total: sum(ours, 'total'),
        hours: sum(ours, 'personHours'),
        laborCells: cells(ours, 'labor'), matCells: cells(ours, 'mat'), totalCells: cells(ours, 'total'),
        masters: groupBy(ours, x => x.assignee || '—'),
        kinds: groupBy(ours, x => x.kind),
        rooms: groupBy(ours.filter(x => roomOf(x.title)), x => `${x.area}|${roomOf(x.title)}`),
        noRoom: ours.filter(x => ROOM_AREAS.has(x.area) && !roomOf(x.title)).length,
        months: bucketsBetween(from, to).length
    };
}

// ---------- отрисовка ----------
const arrow = on => `<span class="opacity-50 w-3 inline-block">${on ? '▾' : '▸'}</span>`;
const split = g => `<span class="opacity-60 text-xs whitespace-nowrap hidden sm:inline">${e(tr('mnt_labor_short', 'труд'))} ${inr(g.labor)} · ${e(tr('mnt_mat_short', 'расходники'))} ${inr(g.mat)}</span>`;
const fmtDay = d => d ? DateUtils.formatShort(d) : '';

function taskRow(x) {
    const on = open.has('t:' + x.id);
    const who = [x.assignee, x.co].filter(Boolean).join(' + ');
    const hrs = `${String(Math.round(x.personHours * 10) / 10).replace('.', ',')} ${tr('mnt_h', 'ч')}`;
    return `<div class="py-1 px-2 rounded cursor-pointer hover:bg-base-200" data-mnt-open="t:${e(x.id)}">
        <div class="flex items-baseline gap-2 text-sm">
            ${arrow(on)}
            <span class="opacity-60 text-xs whitespace-nowrap">${e(fmtDay(x.day))}</span>
            <span class="flex-1 min-w-0 truncate" title="${e(x.title)}"><span class="opacity-50 text-xs">${e(x.code)}</span> ${e(x.title)}</span>
            <span class="opacity-60 text-xs whitespace-nowrap hidden md:inline">${e(who)} · ${e(hrs)}</span>
            <span class="font-mono whitespace-nowrap">${inr(x.total)}</span>
        </div>
        ${on ? `<div class="ml-8 mt-1 mb-1 text-sm">
            <div class="flex gap-2 py-0.5"><span class="flex-1">${e(tr('mnt_labor', 'Труд'))} <span class="opacity-60 text-xs">· ${e(who)} · ${e(hrs)}${x.workers > 1 ? ` · ${x.workers} ${e(tr('mnt_people', 'чел.'))}` : ''}${x.hoursSource === 'computed' ? ` · ${e(tr('mnt_hours_computed', 'часы по календарю, не из приёмки'))}` : ''}</span></span><span class="font-mono">${inr(x.labor)}</span></div>
            ${x.expenses.map(p => `<div class="flex gap-2 py-0.5"><span class="flex-1">${e(p.description)}</span><span class="font-mono">${inr(p.amount)}</span></div>`).join('')}
        </div>` : ''}
    </div>`;
}
const taskList = rows => `<div class="ml-4 mb-2">${[...rows].sort((a, b) => (b.day || '').localeCompare(a.day || '')).map(taskRow).join('')}</div>`;

function render() {
    const d = compute();
    const box = $('mntContent');
    const avg = d.months > 1 ? ` · ${e(tr('mnt_avg_month', 'в среднем за месяц'))}: ${inr(d.total / d.months)}` : '';
    // Завод на странице не показываем — пока не работаем с ним (ВГ 22.12); в итог ШРСК он и так не входит
    const factoryCard = '';
    // итог — над слагаемыми, на всю ширину (правило ВГ 24.10)
    const kpis = `<div class="grid grid-cols-2 gap-3 mb-3">
        <div class="col-span-2 bg-base-100 rounded-xl shadow-sm p-5 border-l-4 border-red-500">
            <div class="text-xs uppercase tracking-wide opacity-60">${e(tr('mnt_total', 'Затраты на поддержание'))}</div>
            <div class="text-3xl font-bold mt-1 text-red-600">${inr(d.total)}</div>
            <div class="text-sm opacity-70 mt-1">${inr(d.labor)} + ${inr(d.mat)} · ${d.ours.length} ${e(tr('mnt_tasks', 'задач'))}${avg}</div>
        </div>
        ${factoryCard}
        <div class="bg-base-100 rounded-xl shadow-sm p-4">
            <div class="text-xs uppercase tracking-wide opacity-60">${e(tr('mnt_labor', 'Труд'))}</div>
            <div class="text-2xl font-bold mt-1">${inr(d.labor)}</div>
            <div class="text-xs opacity-60 mt-0.5">${String(Math.round(d.hours)).replace('.', ',')} ${e(tr('mnt_person_hours', 'человеко-часов'))}</div>
        </div>
        <div class="bg-base-100 rounded-xl shadow-sm p-4">
            <div class="text-xs uppercase tracking-wide opacity-60">${e(tr('mnt_mat', 'Расходники'))}</div>
            <div class="text-2xl font-bold mt-1">${inr(d.mat)}</div>
            <div class="text-xs opacity-60 mt-0.5">${d.total ? Math.round(d.mat / d.total * 100) : 0}% ${e(tr('mnt_of_total', 'от затрат'))}</div>
        </div>
    </div>`;

    const sections = [['summary', tr('dacc_an_sec_summary', 'Сводка')], ['table', tr('dacc_an_sec_table', 'По месяцам')], ['charts', tr('cost_section_charts', 'Графики')]];
    const stepBtn = (s, key, ru) => `<button class="btn btn-sm join-item ${step === s ? 'btn-active' : ''}" data-mnt-step="${s}">${e(tr(key, ru))}</button>`;
    let body = '';
    if (!d.ours.length) {
        body = `<div class="bg-base-100 rounded-xl shadow-sm p-6 text-center opacity-60">${e(tr('mnt_empty', 'За этот период задач поддержания нет'))}</div>`;
    } else if (section === 'summary' && EMBED) {
        const tint = c => `color-mix(in srgb, ${c} 45%, white)`;
        const plural = (n, a, b, c) => { const m = n % 100, k = n % 10; return m > 10 && m < 20 ? c : k === 1 ? a : k >= 2 && k <= 4 ? b : c; };
        const lines = (groups, prefix, label, color) => groups.map((g, i) => {
            const on = open.has(prefix + g.key);
            const share = d.total ? g.total / d.total : 0;
            const n = g.rows.length;
            return `<div class="px-2 py-1.5 rounded-lg cursor-pointer hover:bg-base-200 ${on ? 'bg-base-200' : ''}" data-mnt-open="${e(prefix + g.key)}">
                <div class="grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,17rem)_minmax(0,1fr)_7.5rem] gap-x-3 gap-y-1 items-center text-sm">
                    <span class="min-w-0 flex items-baseline gap-1">${arrow(on)}<span class="min-w-0 truncate ${on ? 'font-semibold' : ''}">${e(label(g.key))}</span></span>
                    <span class="font-mono whitespace-nowrap font-semibold text-right sm:order-last">${inr(g.total)}</span>
                    <div class="col-span-2 sm:col-span-1 relative h-8 rounded-md bg-base-200 overflow-hidden ml-4 sm:ml-0" title="${e(tr('mnt_labor_short', 'труд'))} ${inr(g.labor)} · ${e(tr('mnt_mat_short', 'расходники'))} ${inr(g.mat)}">
                        <div class="absolute inset-y-0 left-0 rounded-md" style="width:${Math.max(share * 100, 0.8).toFixed(1)}%;background:${tint(color || CHART_COLORS[i % CHART_COLORS.length])}"></div>
                        <span class="relative h-full flex items-center px-2 text-xs whitespace-nowrap text-gray-800">${n} ${plural(n, 'задача', 'задачи', 'задач')} · ${Math.round(share * 100)} %</span>
                    </div>
                </div>
            </div>${on ? taskList(g.rows) : ''}`;
        }).join('');
        const card = (title, inner, foot) => `<div class="bg-base-100 rounded-xl shadow-sm p-3">
            <div class="text-xs uppercase tracking-wide opacity-60 px-2 mb-1">${e(title)}</div>${inner}${foot ? `<div class="text-xs opacity-60 px-2 mt-1">${foot}</div>` : ''}</div>`;
        const roomsHtml = d.rooms.length ? lines(d.rooms, 'r:', roomLabel, '#f59e0b')
            : `<div class="text-sm opacity-60 px-2 py-2">${e(tr('mnt_rooms_none', 'Ни в одной задаче не назван номер'))}</div>`;
        body = `<div class="grid gap-3">
            ${card(tr('mnt_by_area', 'По местам'), lines(d.areas, 'a:', areaLabel))}
            ${card('По видам работ', lines(d.kinds, 'k:', kindLabel),
                d.kinds.some(g => g.key === '—') ? 'Вид работы ставят в системе Дины Харидаса; где не поставили — «Вид не указан».' : '')}
            ${card(tr('mnt_by_room', 'По номерам'), roomsHtml,
                `Номер берётся из названия задачи («в комнате 13», «в 21 номере»).${d.noRoom ? ` В ${d.noRoom} ${plural(d.noRoom, 'задаче', 'задачах', 'задачах')} по жилым корпусам номер не назван — они только в «По местам».` : ''}`)}
            ${card(tr('mnt_by_master', 'По мастерам'), lines(d.masters, 'm:', k => k === '—' ? tr('mnt_no_master', 'Без мастера') : k, '#9ca3af'))}
        </div>`;
    } else if (section === 'summary') {
        const lines = (groups, prefix, label) => groups.map(g => {
            const on = open.has(prefix + g.key);
            const share = d.total ? g.total / d.total : 0;
            return `<div class="px-2 py-1.5 rounded-lg cursor-pointer hover:bg-base-200 ${on ? 'bg-base-200' : ''}" data-mnt-open="${e(prefix + g.key)}">
                <div class="flex items-baseline gap-2 text-sm">
                    ${arrow(on)}
                    <span class="truncate flex-1 ${on ? 'font-semibold' : ''}">${e(label(g.key))} <span class="opacity-50 text-xs">· ${g.rows.length}</span></span>
                    ${split(g)}
                    <span class="opacity-50 text-xs">${Math.round(share * 100)}%</span>
                    <span class="font-mono whitespace-nowrap font-semibold">${inr(g.total)}</span>
                </div>
                <div class="h-1 rounded-full bg-base-200 mt-1"><div class="h-1 rounded-full bg-red-500" style="width:${Math.max(share * 100, 1).toFixed(1)}%"></div></div>
            </div>${on ? taskList(g.rows) : ''}`;
        }).join('');
        body = `<div class="grid gap-3">
            <div class="bg-base-100 rounded-xl shadow-sm p-3">
                <div class="text-xs uppercase tracking-wide opacity-60 px-2 mb-1">${e(tr('mnt_by_area', 'По местам'))}</div>
                ${lines(d.areas, 'a:', areaLabel)}</div>
            <div class="bg-base-100 rounded-xl shadow-sm p-3">
                <div class="text-xs uppercase tracking-wide opacity-60 px-2 mb-1">${e(tr('mnt_by_master', 'По мастерам'))}</div>
                ${lines(d.masters, 'm:', k => k === '—' ? tr('mnt_no_master', 'Без мастера') : k)}</div>
        </div>`;
    } else if (section === 'table') {
        const n = d.buckets.length;
        const fmt = v => v ? inr(v) : '<span class="opacity-30">—</span>';
        const totalRow = (label, cells, total, cls) => `<tr class="${cls}">
            <td class="sticky left-0 bg-base-100">${e(label)}</td>
            ${cells.map(v => `<td class="text-right font-mono whitespace-nowrap">${fmt(v)}</td>`).join('')}
            <td class="text-right font-mono whitespace-nowrap">${fmt(total)}</td>
            <td class="text-right font-mono whitespace-nowrap opacity-70">${fmt(total / n)}</td></tr>`;
        const openedRow = g => {
            const st = tableOpen.get(g.key);
            if (st === undefined) return '';
            const rows = st === 'all' ? g.rows : g.rows.filter(x => bucketOf(x.day) === d.buckets[st]);
            return `<tr class="bg-base-200/30"><td colspan="${n + 3}">${taskList(rows)}</td></tr>`;
        };
        const areaRows = d.areas.map(g => `<tr>
            <td class="sticky left-0 bg-base-100 max-w-[18rem] cursor-pointer hover:bg-base-200" data-mnt-cell="${e(g.key)}|all"><div class="truncate">${arrow(tableOpen.get(g.key) === 'all')} ${e(areaLabel(g.key))} <span class="opacity-50 text-xs">· ${g.rows.length}</span></div></td>
            ${g.cells.map((v, i) => `<td class="text-right font-mono whitespace-nowrap ${v ? 'cursor-pointer hover:underline' : ''} ${tableOpen.get(g.key) === i ? 'ring-1 ring-primary' : ''}" ${v ? `data-mnt-cell="${e(g.key)}|${i}"` : ''}>${fmt(v)}</td>`).join('')}
            <td class="text-right font-mono whitespace-nowrap font-semibold">${fmt(g.total)}</td>
            <td class="text-right font-mono whitespace-nowrap opacity-70">${fmt(g.total / n)}</td></tr>${openedRow(g)}`).join('');
        body = `<div class="bg-base-100 rounded-xl shadow-sm overflow-x-auto">
            <table class="table table-sm w-full">
                <thead><tr>
                    <th class="sticky left-0 bg-base-100"></th>
                    ${d.buckets.map(b => `<th class="text-right whitespace-nowrap">${e(bucketLabel(b))}</th>`).join('')}
                    <th class="text-right">${e(tr('cost_total', 'Всего'))}</th>
                    <th class="text-right whitespace-nowrap">${e(tr('dacc_an_avg', 'В среднем'))}</th>
                </tr></thead>
                <tbody>
                    ${totalRow(tr('mnt_total_short', 'Затраты'), d.totalCells, d.total, 'font-semibold text-red-600 bg-base-200/60')}
                    ${totalRow(tr('mnt_labor', 'Труд'), d.laborCells, d.labor, '')}
                    ${totalRow(tr('mnt_mat', 'Расходники'), d.matCells, d.mat, '')}
                    <tr class="bg-base-200/60"><td colspan="${n + 3}" class="text-xs uppercase tracking-wide opacity-60">${e(tr('mnt_by_area', 'По местам'))}</td></tr>
                    ${areaRows}
                </tbody>
            </table>
        </div>
        <div class="text-xs opacity-60 mt-2">${e(tr('mnt_table_hint', 'Нажмите место — раскроются все его задачи, сумму за месяц — задачи этого месяца'))}</div>`;
    } else {
        body = `<div class="grid xl:grid-cols-2 gap-3">
            <div class="bg-base-100 rounded-xl shadow-sm p-3">
                <div class="text-xs uppercase tracking-wide opacity-60 mb-2">${e(tr('mnt_ch_split', 'Труд и расходники'))}</div>
                <div style="height:300px"><canvas id="mntChart"></canvas></div></div>
            <div class="bg-base-100 rounded-xl shadow-sm p-3">
                <div class="text-xs uppercase tracking-wide opacity-60 mb-2">${e(tr('mnt_ch_areas', 'По местам'))}</div>
                <div style="height:300px"><canvas id="mntChart2"></canvas></div></div>
        </div>`;
    }

    if (EMBED) {
        const secs = [['summary', 'Места, виды работ, номера, мастера'], ['table', tr('dacc_an_sec_table', 'По месяцам')], ['charts', tr('cost_section_charts', 'Графики')]];
        const rangeBtn = (r, label) => `<button class="btn btn-sm join-item ${range === r ? 'btn-active' : ''}" data-mnt-range="${r}">${e(label)}</button>`;
        box.innerHTML = `<div class="flex flex-wrap items-center gap-3 mb-3">
                <div role="tablist" class="tabs tabs-boxed tabs-sm w-fit">${secs.map(([id, label]) =>
                    `<a role="tab" class="tab ${id === section ? 'tab-active' : ''}" data-mnt-section="${id}">${e(label)}</a>`).join('')}</div>
                ${section === 'summary' ? `<div class="join">${rangeBtn('month', 'За месяц')}${rangeBtn('all', 'Весь срок, с 27.11')}</div>`
                    : `<div class="join">${stepBtn('month', 'cost_step_month', 'Месяц')}${stepBtn('quarter', 'cost_step_quarter', 'Квартал')}${stepBtn('year', 'cost_step_year', 'Год')}</div>`}
            </div>
            <div class="text-sm opacity-70 mb-2">${e(fmtDay(d.from))} — ${e(fmtDay(d.to))} · ${d.ours.length} ${e(tr('mnt_tasks', 'задач'))} · ${inr(d.total)} · ${e(tr('mnt_base_hint', 'Труд — по расчёту системы Дины Харидаса (средняя ставка), расходники — реальные покупки. Месяц — по дате выполнения задачи. Считается с 27.11.2026'))}</div>${body}`;
        if (section === 'charts' && d.ours.length) drawCharts(d);
        return;
    }
    box.innerHTML = `${kpis}
        <div class="text-xs opacity-60 mb-3">${e(fmtDay(d.from))} — ${e(fmtDay(d.to))} · ${e(tr('mnt_base_hint', 'Труд — по расчёту системы Дины Харидаса (средняя ставка), расходники — реальные покупки. Месяц — по дате выполнения задачи. Считается с 27.11.2026'))}</div>
        <div class="flex flex-wrap items-center gap-3 mb-4">
            <div role="tablist" class="tabs tabs-boxed w-fit">${sections.map(([id, label]) =>
                `<a role="tab" class="tab ${id === section ? 'tab-active' : ''}" data-mnt-section="${id}">${e(label)}</a>`).join('')}</div>
            ${section !== 'summary' ? `<div class="join">${stepBtn('month', 'cost_step_month', 'Месяц')}${stepBtn('quarter', 'cost_step_quarter', 'Квартал')}${stepBtn('year', 'cost_step_year', 'Год')}</div>` : ''}
        </div>
        ${body}`;
    if (section === 'charts' && d.ours.length) drawCharts(d);
}

// ---------- графики ----------
let chartLib = null, chart1 = null, chart2 = null;
function loadChartLib() {
    if (window.Chart) return Promise.resolve(window.Chart);
    if (!chartLib) chartLib = new Promise((res, rej) => {
        const sc = document.createElement('script');
        sc.src = CHART_JS; sc.onload = () => res(window.Chart); sc.onerror = () => { chartLib = null; rej(); };
        document.head.appendChild(sc);
    });
    return chartLib;
}
async function drawCharts(d) {
    let Chart;
    try { Chart = await loadChartLib(); } catch {
        $('mntChart')?.replaceWith(Object.assign(document.createElement('div'), { className: 'text-sm text-error', textContent: tr('cost_charts_load_error', 'Не удалось загрузить графики') }));
        return;
    }
    if (!$('mntChart')) return;
    if (chart1) chart1.destroy();
    if (chart2) chart2.destroy();
    const labels = d.buckets.map(bucketLabel);
    const opts = { responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
        plugins: { legend: { position: 'bottom', labels: { boxWidth: 12 } },
            tooltip: { callbacks: { label: c => c.raw ? `${c.dataset.label}: ${inr(c.raw)}` : null } } },
        scales: { x: { stacked: true }, y: { stacked: true, beginAtZero: true, ticks: { callback: v => Number(v).toLocaleString('ru-RU') } } } };
    chart1 = new Chart($('mntChart'), { type: 'bar', data: { labels, datasets: [
        { label: tr('mnt_labor', 'Труд'), data: d.laborCells, backgroundColor: '#3b82f6' },
        { label: tr('mnt_mat', 'Расходники'), data: d.matCells, backgroundColor: '#f59e0b' }
    ] }, options: opts });
    const top = d.areas.slice(0, CHART_TOP), rest = d.areas.slice(CHART_TOP);
    const sets = top.map((g, i) => ({ label: areaLabel(g.key), data: g.cells, backgroundColor: CHART_COLORS[i] }));
    if (rest.length) sets.push({ label: tr('dacc_an_other', 'Прочее'), backgroundColor: CHART_COLORS[CHART_TOP],
        data: d.buckets.map((_, i) => rest.reduce((x, g) => x + g.cells[i], 0)) });
    chart2 = new Chart($('mntChart2'), { type: 'bar', data: { labels, datasets: sets }, options: opts });
}

// ---------- загрузка ----------
async function load() {
    const state = $('mntState');
    const { data: { session } } = await Layout.db.auth.getSession();
    if (!session) { state.textContent = t('session_expired'); return; }
    let res, body;
    try {
        res = await fetch(`${window.CONFIG.SUPABASE_URL}/functions/v1/maintenance-report`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.access_token}` },
            body: JSON.stringify({ from: SINCE, to: todayIso() })
        });
        body = await res.json();
    } catch {
        body = { error: 'network' };
    }
    if (!res?.ok || body.error) {
        const msg = {
            no_key: tr('mnt_err_no_key', 'Ключ отчёта ещё не добавлен в секреты Supabase (VEDAKALA_API_KEY)'),
            forbidden: tr('mnt_err_forbidden', 'Страницу видят только финансисты'),
            upstream: tr('mnt_err_upstream', 'Сайт отчёта задач не ответил — попробуйте позже'),
            upstream_unreachable: tr('mnt_err_upstream', 'Сайт отчёта задач не ответил — попробуйте позже')
        }[body.error] || tr('mnt_err_load', 'Не удалось загрузить отчёт');
        state.innerHTML = `<div class="alert alert-warning max-w-xl mx-auto"><span>${e(msg)}</span></div>`;
        return;
    }
    tasks = (body.tasks || []).map(normalize);
    state.classList.add('hidden');
    $('mntContent').classList.remove('hidden');
    render();
}

async function init() {
    await Layout.init({ module: 'finance', menuId: 'fin_maintenance', itemId: 'fin_maintenance' });
    window.FinUpkeep?.init();   // «Поддержание ШРСК»: вкладки и итог месяца (fin-upkeep.js)
    if (!EMBED) preset('all');
    document.querySelectorAll('[data-mnt-preset]').forEach(b => b.addEventListener('click', () => { preset(b.dataset.mntPreset); render(); }));
    ['mntFrom', 'mntTo'].forEach(id => $(id).addEventListener('change', () => {
        document.querySelectorAll('[data-mnt-preset]').forEach(b => b.classList.remove('btn-active'));
        render();
    }));
    $('mntContent').addEventListener('click', ev => {
        const el = ev.target.closest('[data-mnt-open],[data-mnt-section],[data-mnt-step],[data-mnt-cell],[data-mnt-range]');
        if (!el) return;
        ev.stopPropagation();
        if (el.dataset.mntOpen) {
            const k = el.dataset.mntOpen;
            open.has(k) ? open.delete(k) : open.add(k);
        } else if (el.dataset.mntSection) { section = el.dataset.mntSection; tableOpen.clear(); }
        else if (el.dataset.mntRange) { range = el.dataset.mntRange; open.clear(); }
        else if (el.dataset.mntStep) { step = el.dataset.mntStep; tableOpen.clear(); }
        else {
            const [k, i] = el.dataset.mntCell.split('|');
            const v = i === 'all' ? 'all' : Number(i);
            tableOpen.get(k) === v ? tableOpen.delete(k) : tableOpen.set(k, v);
        }
        render();
    });
    await load();
}

window.FinMaintenance = {
    // период от «Поддержания ШРСК»: задачи выбранного месяца
    setPeriod(from, to) {
        $('mntFrom').value = from < SINCE ? SINCE : from;
        $('mntTo').value = to;
        if (tasks.length || !$('mntContent').classList.contains('hidden')) render();
    }
};

init();
})();
