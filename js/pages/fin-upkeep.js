// ==================== ФИНАНСЫ: ПОДДЕРЖАНИЕ ШРСК ====================
// Корневая страница (ВГ 21.12.2026, мигр. 935–941). Устроена как счёт департамента:
// сверху итог месяца и «Из чего сложилось», вкладки Электричество / Обслуживание / Наёмные рабочие,
// в каждой — Сводка / По месяцам / Графики; любая сумма раскрывается до операций.
// Свет и обслуживание раскладываются на ретриты (расчёт, не проводка); долг Стройке проводится сам:
// перевод «Стройка (₹)» → «Касса (₹)» + расход по статье. Наёмные рабочие — только показ листов проходной.
// Вкладка «Обслуживание» ниже сводки показывает задачи мастеров (fin-maintenance.js) за выбранный месяц.
// Видят суперпользователи; остальным финансистам — только задачи мастеров.
window.FinUpkeep = (function() {
'use strict';

const e = str => Layout.escapeHtml(str == null ? '' : String(str));
const $ = id => document.getElementById(id);
// суммы полностью, с ₹ (ВГ 26.11)
const inr = v => v == null || Number.isNaN(Number(v)) ? '—' : Math.round(Number(v)).toLocaleString('ru-RU') + ' ₹';
const inr2 = v => Number(v).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ₹';
const num = v => String(Math.round(Number(v) * 10) / 10).replace('.', ',');
const pctOf = (a, b) => b ? Math.round(Number(a) / Number(b) * 100) : 0;
const FIRST_MONTH = '2026-08-01';
const SERVICE_SINCE = '2026-11-27';
const MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const mLabel = iso => { const d = DateUtils.parseDate(iso); return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`; };
const mCap = iso => { const s = mLabel(iso); return s.charAt(0).toUpperCase() + s.slice(1); };
const mShort = iso => { const d = DateUtils.parseDate(iso); return `${MONTHS_SHORT[d.getMonth()]} ${String(d.getFullYear()).slice(2)}`; };
const dShort = iso => { const d = DateUtils.parseDate(iso); return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}`; };
const curMonth = () => { const n = new Date(); return DateUtils.toISO(new Date(n.getFullYear(), n.getMonth(), 1)); };
const monthEnd = iso => { const d = DateUtils.parseDate(iso); return DateUtils.toISO(new Date(d.getFullYear(), d.getMonth() + 1, 0)); };
const PAL = ['#8b5cf6', '#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#06b6d4', '#ec4899', '#84cc16', '#a16207', '#6366f1'];
const C_CONSTR = '#9ca3af', C_COVER = '#10b981', C_IDLE = '#f59e0b';
const CHART_JS = 'https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js';

const st = { retreatDates: new Map(), roomDays: {}, months: [], data: {}, month: null, tab: 'electricity', view: 'summary', open: new Set(), isSuper: false, bills: {}, feed: null };
const charts = [];

// ---------- данные ----------
async function loadMonth(m) {
    if (st.data[m] !== undefined) return st.data[m];
    const { data, error } = await Layout.db.rpc('fin_upkeep_month', { p_month: m });
    if (error) { console.error('fin_upkeep_month', m, error); st.data[m] = null; return null; }
    return (st.data[m] = data);
}
const elOk = u => !!u?.electricity?.has_bill;
// счета приходят сами раз в сутки (987): ссылка на PDF и что не загрузилось
async function loadBills() {
    const [b, f] = await Promise.all([
        Layout.db.from('fin_electricity_bills').select('month, file_url'),
        Layout.db.from('fin_electricity_feed').select('synced_at, problems')
    ]);
    if (b.error || f.error) { console.error('fin_electricity_bills', b.error || f.error); return; }
    (b.data || []).forEach(x => { st.bills[x.month] = x.file_url; });
    st.feed = f.data?.[0] || null;
}
const billLink = m => /^https:\/\//.test(st.bills[m] || '') ? ` <a class="link" href="${e(st.bills[m])}" target="_blank" rel="noopener noreferrer">Открыть счёт</a>` : '';
const feedNote = m => {
    const bad = (st.feed?.problems || []).filter(p => p.month === m.slice(0, 7));
    return bad.length ? `<div class="alert alert-warning text-sm mb-3">⚠ ${bad.map(p => e(p.text)).join('; ')}</div>` : '';
};
const svOk = u => !!(u?.service?.has_data && u.service.synced_at);
const hiredTotal = u => (u?.hired || []).reduce((s, h) => s + Number(h.amount), 0);
const hasAny = u => elOk(u) || svOk(u) || hiredTotal(u) > 0;
// цвет ретрита — постоянный на всей странице
const colorOf = (() => { const map = new Map(); return id => { if (!map.has(id)) map.set(id, PAL[map.size % PAL.length]); return map.get(id); }; })();
const guestName = r => r.no_event ? 'Гости без события → Гест-хаус' : r.name;
// Сева-ретрит: хвосты после ретрита не разрезаны — дни начислены и оплачены как участие в нём (ВГ 21.12)
const SEVA_RETREAT_ID = '8837f0e0-a428-4ae2-bb12-a870b3a5a6d7';
const SEVA_TAIL_NOTE = 'Дополнительные дни проживания после ретрита оплачены как участие в Сева-ретрите и входят в его стоимость.';
// название с датами ретрита: виден «хвостик» из соседнего месяца (ВГ 21.12)
const retreatTitle = r => { const d = st.retreatDates.get(r.retreat_id);
    return e(guestName(r)) + (!r.no_event && d ? ` <span class="opacity-60 font-normal">(${dShort(d.start_date)}–${dShort(d.end_date)}${d.start_date.slice(0, 4) !== d.end_date.slice(0, 4) ? '.' + d.end_date.slice(2, 4) : ''})</span>` : ''); };
const dot = id => `<span class="inline-block w-2 h-2 rounded-full mr-1" style="background:${colorOf(id)}"></span>`;

// ---------- общие куски ----------
const arrow = on => `<span class="opacity-50 w-3 inline-block">${on ? '▾' : '▸'}</span>`;
const sentence = html => `<div class="bg-base-100 rounded-xl shadow-sm p-4 mb-3 text-[15px] leading-relaxed">${html}</div>`;
const card = (title, inner, note) => `<div class="bg-base-100 rounded-xl shadow-sm p-3 mb-3">
    ${title ? `<div class="text-xs uppercase tracking-wide opacity-60 px-2 mb-1">${title}</div>` : ''}${inner}
    ${note ? `<div class="text-xs opacity-60 px-2 mt-1">${note}</div>` : ''}</div>`;
const noData = text => `<div class="bg-base-100 rounded-xl shadow-sm p-6 text-center"><div class="text-lg opacity-70">Нет данных</div><div class="text-sm opacity-60 mt-1">${text}</div></div>`;

// светлый оттенок цвета — заливка полос и плиток, текст поверх остаётся тёмным
const tint = (c, p = 55) => `color-mix(in srgb, ${c} ${p}%, white)`;
// строка «полоса с подписью внутри» (ВГ 22.12, вариант 3): название | полоса «что · %» | сумма; key — раскрытие
function barRow({ key, label, sub, amount, total, color, detail, note, children, pctOfWhat, inside }) {
    const on = key && st.open.has(key);
    const share = total ? Number(amount) / total : 0;
    const txt = inside != null ? inside : `${Math.round(share * 100)} %${pctOfWhat ? ' ' + pctOfWhat : ''}`;
    return `<div class="px-2 py-1.5 rounded-lg ${key ? 'cursor-pointer hover:bg-base-200' : ''} ${on ? 'bg-base-200' : ''}" ${key ? `data-upk-open="${e(key)}"` : ''}>
        <div class="grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_7.5rem] gap-x-3 gap-y-1 items-center text-sm">
            <span class="min-w-0 flex items-baseline gap-1">${key ? arrow(on) : '<span class="w-3 inline-block"></span>'}<span class="min-w-0 ${on ? 'font-semibold' : ''}">${label}${sub ? ` <span class="opacity-60 text-xs font-normal">${sub}</span>` : ''}</span></span>
            <span class="font-mono whitespace-nowrap font-semibold text-right sm:order-last">${inr(amount)}</span>
            <div class="col-span-2 sm:col-span-1 relative h-6 rounded-md bg-base-200 overflow-hidden ml-4 sm:ml-0">
                <div class="absolute inset-y-0 left-0 rounded-md" style="width:${Math.min(Math.max(share * 100, 0.8), 100).toFixed(1)}%;background:${tint(color)}"></div>
                <span class="relative h-full flex items-center px-2 text-xs whitespace-nowrap text-gray-800">${txt}</span>
            </div>
        </div>
        ${note ? `<div class="text-xs opacity-70 ml-4 mt-1 leading-relaxed">${note}</div>` : ''}
    </div>${on && detail ? `<div class="ml-7 mb-2">${detail}</div>` : ''}${children ? `<div class="ml-6 pl-2 border-l-2 border-base-200 mb-1">${children}</div>` : ''}`;
}
// дерево строками (ВГ 22.12, вариант 2): у каждой части полоса стоит на своём месте в общем счёте (start — с какого % начинается),
// уровень — отступ с линией; проценты всегда от общего итога, раскрытие — прямо под строкой
// части внутри одной полосы (ВГ 22.12: труд / расходники оттенками серого), граница — белая черта
const partsBar = (parts, total) => `<div class="absolute inset-0 flex">${parts.filter(x => Number(x.amount) > 0).map((x, i) => {
    const w = total ? Number(x.amount) / total * 100 : 0;
    return `<div class="flex items-center px-2 text-xs whitespace-nowrap overflow-hidden text-gray-800 ${i ? 'border-l-2 border-white' : ''}" style="width:${w.toFixed(2)}%;background:${x.color}" title="${e(x.label)}: ${inr(x.amount)}">${w >= 12 ? e(x.label) + ' ' : ''}${Math.round(w)} %</div>`;
}).join('')}</div>`;
function treeRow({ key, level = 0, label, amount, total, start = 0, color, note, detail, strong, last, parentLast = true, parts }) {
    const on = key && st.open.has(key);
    const w = total ? Number(amount) / total * 100 : 0;
    // ветки ├─ └─ (ВГ 22.12, вид Б): last — последний у родителя; у внуков │ продолжает ветку родителя, если он не последний
    // ветки рисуем линиями (не символами ├─ └─: шрифт их изгибает — ВГ 22.12): вертикаль на всю высоту у ├, до середины у └
    const ln = 'position:absolute;background:currentColor';
    const stub = full => `<span class="relative inline-block w-5 self-stretch opacity-30"><span style="${ln};left:0.35rem;top:0;width:1px;${full ? 'bottom:0' : 'height:50%'}"></span></span>`;
    const elbow = `<span class="relative inline-block w-5 self-stretch opacity-30 shrink-0"><span style="${ln};left:0.35rem;top:0;width:1px;${last ? 'height:50%' : 'bottom:0'}"></span><span style="${ln};left:0.35rem;top:50%;height:1px;right:0.15rem"></span></span>`;
    const branch = !level ? '' : (level > 1 ? (parentLast ? '<span class="inline-block w-5 shrink-0"></span>' : stub(true)) : '') + elbow;
    return `<div class="py-1.5 pr-2 rounded-lg ${key ? 'cursor-pointer hover:bg-base-200' : ''} ${on ? 'bg-base-200' : ''}" ${key ? `data-upk-open="${e(key)}"` : ''}>
        <div class="grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,19rem)_minmax(0,1fr)_7.5rem] gap-x-3 gap-y-1 items-center text-sm">
            <span class="min-w-0 flex items-center gap-1 pl-2 self-stretch">${branch}${key ? arrow(on) : ''}<span class="min-w-0 ${strong || on ? 'font-semibold' : ''}">${label}</span></span>
            <span class="font-mono whitespace-nowrap text-right sm:order-last ${strong ? 'font-bold' : 'font-semibold'}">${inr(amount)}</span>
            <div class="col-span-2 sm:col-span-1 relative h-8 rounded-md bg-base-200 overflow-hidden ml-2 sm:ml-0">
                ${parts ? partsBar(parts, total) : `<div class="absolute inset-y-0 rounded-md" style="left:${Math.min(start, 100).toFixed(2)}%;width:${Math.min(Math.max(w, 0.8), 100 - Math.min(start, 99)).toFixed(2)}%;background:${tint(color)}"></div>
                <span class="absolute inset-y-0 flex items-center px-2 text-xs whitespace-nowrap text-gray-800" style="left:${Math.min(start, 85).toFixed(2)}%">${Math.round(w)} %</span>`}
            </div>
        </div>
        ${note ? `<div class="text-xs opacity-70 mt-1 leading-relaxed pl-6" ${level ? `style="padding-left:${level * 1.4 + 1.1}rem"` : ''}>${note}</div>` : ''}
    </div>${on && detail ? `<div class="mb-2" style="margin-left:${level * 1.4 + 1.5}rem">${detail}</div>` : ''}`;
}

// формула сверху вкладки: заголовок с итогом и строки «= слагаемые»
const formula = (title, amount, lines, aside, foot) => `<div class="bg-base-100 rounded-xl shadow-sm p-4 mb-3">
    <div class="flex flex-wrap items-start justify-between gap-2"><div class="text-lg font-semibold">${title} — <span class="font-mono">${inr(amount)}</span></div>${aside || ''}</div>
    ${lines.filter(Boolean).map(l => `<div class="text-[15px] mt-1">${l}</div>`).join('')}${foot || ''}</div>`;
// «Как считается ?» — подсказка при наведении (и при нажатии на телефоне)
const hint = (label, html) => `<span class="relative z-30 group text-sm cursor-help outline-none" tabindex="0"><span class="opacity-80">${label}</span>
    <span class="inline-flex items-center justify-center w-5 h-5 rounded-full border border-base-300 text-xs ml-1">?</span>
    <span class="hidden group-hover:block group-focus:block absolute right-0 top-6 w-[min(28rem,85vw)] bg-base-100 shadow-xl rounded-lg border border-base-300 p-3 text-sm font-normal leading-relaxed">${html}</span></span>`;
const statChip = (label, value) => `<div class="rounded-lg bg-base-200 px-3 py-1.5"><div class="text-xs opacity-60">${label}</div><div class="font-semibold">${value}</div></div>`;
const plural = (n, one, few, many) => { if (Number(n) % 1) return few; const a = Math.abs(Math.round(n)) % 100, b = a % 10;
    return a > 10 && a < 20 ? many : b === 1 ? one : b >= 2 && b <= 4 ? few : many; };
const nightsTxt = n => `${num(n)} ${plural(n, 'ночь', 'ночи', 'ночей')} в номерах`;

// номера ретрита по дням (мигр. 942): грузится при первом раскрытии
function loadRoomDays(m, kind) {
    const k = m + ':' + kind;
    if (st.roomDays[k] !== undefined) return;
    st.roomDays[k] = 'loading';
    Layout.db.rpc('fin_upkeep_room_days', { p_month: m, p_kind: kind }).then(({ data, error }) => {
        if (error) console.error('fin_upkeep_room_days', error);
        st.roomDays[k] = error ? null : (data || []);
        render();
    });
}
const roomsWord = n => `${num(n)} ${plural(n, 'номер', 'номера', 'номеров')}`;
// раскрытие ретрита: мини-шахматка — номера × дни месяца, при наведении имена (ВГ 21.12, мигр. 943)
function retreatRoomsHtml(m, kind, rid) {
    const all = st.roomDays[m + ':' + kind];
    if (all === 'loading' || all === undefined) return '<div class="text-sm opacity-60 py-1">Загружаю номера…</div>';
    if (!all) return '<div class="text-sm text-error py-1">Не удалось загрузить номера.</div>';
    const rows = all.filter(r => r.retreat_id === rid);
    if (!rows.length) return '<div class="text-sm opacity-60 py-1">Номеров нет.</div>';
    const names = new Map(((st.data[m] || {})[kind]?.retreats || []).map(x => [x.retreat_id, x.name]));
    const color = colorOf(rid);
    // ночи до начала и после конца ретрита — бледнее: «хвост», числится за ретритом (ВГ 21.12)
    const rd = st.retreatDates.get(rid);
    const outside = d => rd ? (d < rd.start_date ? 'до ретрита' : d >= rd.end_date ? 'после ретрита' : '') : '';
    const start = DateUtils.parseDate(m), last = DateUtils.parseDate(monthEnd(m)).getDate();
    const days = Array.from({ length: last }, (_, i) => DateUtils.toISO(new Date(start.getFullYear(), start.getMonth(), i + 1)));
    // номера: по корпусу и номеру (ВГ 21.12 — № 16 между 15 и 17)
    const byRoom = new Map();
    rows.forEach(r => (byRoom.get(r.room) || byRoom.set(r.room, new Map()).get(r.room)).set(r.d, r));
    const rooms = [...byRoom.keys()].sort((x, y) => x.localeCompare(y, 'ru', { numeric: true }));
    const others = (room, d) => all.filter(o => o.room === room && o.d === d && o.retreat_id !== rid);
    const cell = (room, d) => {
        const r = byRoom.get(room).get(d);
        if (!r) return '<td class="p-0"><div class="min-w-4 w-full h-5 border-r border-base-200"></div></td>';
        const half = Number(r.share) < 1;
        const oth = half ? others(room, d) : [];
        const tip = `${room}, ${dShort(d)}\n${(r.who || []).join(', ') || '—'} (${names.get(rid) || ''})`
            + oth.map(o => `\nвместе с: ${(o.who || []).join(', ') || '—'} (${names.get(o.retreat_id) || 'другая группа'})`).join('')
            + (half ? `\nНомер делили — сюда идёт ${num(Number(r.share) * 100)} % ночи` : '')
            + (outside(d) ? `\n${outside(d)} (${dShort(rd.start_date)}–${dShort(rd.end_date)}) — ${rid === SEVA_RETREAT_ID ? 'оплачено как участие в Сева-ретрите' : 'ночь числится за ретритом'}` : '');
        const bg = half ? `linear-gradient(135deg, ${color} 50%, transparent 50%)` : color;
        return `<td class="p-0"><div class="min-w-4 w-full h-5 border-r border-base-100 cursor-help ${outside(d) ? 'opacity-35' : ''}" style="background:${bg}" title="${e(tip)}"></div></td>`;
    };
    const perDay = days.map(d => rows.filter(r => r.d === d).reduce((t, r) => t + Number(r.share), 0));
    const nightsOf = room => [...byRoom.get(room).values()].reduce((t, r) => t + Number(r.share), 0);
    const total = perDay.reduce((t, n) => t + n, 0);
    const half = rows.some(r => Number(r.share) < 1);
    return `<div class="overflow-x-auto mt-1"><table class="text-xs border-collapse">
        <thead><tr><th class="sticky left-0 bg-base-100 text-left font-normal opacity-60 pr-2">Номер</th>
            ${days.map((d, i) => `<th class="font-normal opacity-60 w-4 text-center">${i + 1}</th>`).join('')}
            <th class="font-normal opacity-60 pl-2 text-right">ночей</th></tr></thead>
        <tbody>${rooms.map(room => `<tr class="border-b border-base-200 hover:bg-base-200">
            <td class="sticky left-0 bg-base-100 whitespace-nowrap pr-2">${e(room)}</td>${days.map(d => cell(room, d)).join('')}
            <td class="pl-2 text-right font-mono">${num(nightsOf(room))}</td></tr>`).join('')}
        <tr class="font-semibold"><td class="sticky left-0 bg-base-100 pr-2 pt-1">номеров в день</td>
            ${perDay.map(n => `<td class="text-center pt-1 font-mono text-[10px]">${n ? num(n) : ''}</td>`).join('')}
            <td class="pl-2 text-right font-mono pt-1">${num(total)}</td></tr></tbody></table></div>
        <div class="text-xs opacity-60 mt-1">${rooms.length} ${plural(rooms.length, 'номер', 'номера', 'номеров')}, ${nightsTxt(total)}. Наведите на клетку — кто жил.${rows.some(r => outside(r.d)) ? ` Бледные клетки — ночи до или после ретрита (${dShort(rd.start_date)}–${dShort(rd.end_date)})${rid === SEVA_RETREAT_ID ? ': оплачены как участие в Сева-ретрите.' : ': человек жил дольше, ночь числится за ретритом.'}` : ''}${half ? ' Клетка наполовину — номер делили с другой группой, ночь делится по числу людей.' : ''}</div>`;
}
// строка ретрита в «За счёт ретритов и гостей»: в полосе ночи и доля, раскрывается до номеров
function retreatRow(u, kind, r, amount, total) {
    const key = `rd:${kind}:${r.retreat_id}`;
    if (st.open.has(key)) loadRoomDays(u.month, kind);
    const days = kind === 'electricity' ? (u.electricity.by_day || []).filter(d => Number(d.parts?.[r.retreat_id]) > 0).length : 0;
    const notes = [days ? `жили ${days} дн.` : '', r.retreat_id === SEVA_RETREAT_ID ? SEVA_TAIL_NOTE : '',
        r.no_event ? 'Только те, кто платил за себя. Почётные и приглашённые гости, брони без имён — ' + (kind === 'service' ? 'в занятые ночи не входят.' : 'за счёт ШРСК.') : ''].filter(Boolean);
    return barRow({ key, label: dot(r.retreat_id) + retreatTitle(r), amount, total, color: colorOf(r.retreat_id),
        inside: `${num(r.room_nights)} ${plural(r.room_nights, 'ночь', 'ночи', 'ночей')} · ${pctOf(amount, total)} %`,
        note: notes.join('<br>'), detail: retreatRoomsHtml(u.month, kind, r.retreat_id) });
}

// операции долга Стройке (и сторно) — раскрытие суммы
function opsHtml(u, kind) {
    const ops = (u.ops || []).filter(o => o.kind === kind);
    if (!ops.length) return '<div class="text-sm opacity-60 py-1">Долг ШРСК Стройке за этот месяц ещё не проведён.</div>';
    const typeRu = { transfer: 'Перевод', expense: 'Расход', reversal: 'Сторно' };
    return `<div class="text-sm">${ops.map(o => {
        const lines = o.lines || [];
        const out = lines.find(l => l.direction === 'out'), inn = lines.find(l => l.direction === 'in');
        const what = o.type === 'transfer' ? `${e(out?.account)} → ${e(inn?.account)}`
            : o.type === 'expense' ? `${e(out?.account)} · статья «${e(out?.category)}»`
            : e([...new Set(lines.map(l => l.account))].join(', '));
        const amt = (out || inn || lines[0])?.amount;
        const dead = o.is_reversed || o.type === 'reversal';
        return `<div class="flex gap-2 py-1 border-b border-base-200 last:border-0 ${dead ? 'opacity-50' : ''}">
            <span class="whitespace-nowrap text-xs opacity-70 w-12">${dShort(o.occurred_on)}</span>
            <span class="flex-1 min-w-0"><b class="font-medium">${typeRu[o.type] || e(o.type)}</b> · ${what}
                <div class="text-xs opacity-70">${e(o.comment || '')}${o.is_reversed ? ' · отменена сторно' : ''}</div></span>
            <span class="font-mono whitespace-nowrap ${dead ? 'line-through' : ''}">${inr2(amt)}</span>
        </div>`;
    }).join('')}</div>
    <div class="text-xs opacity-60 mt-1">Проведено само, дата — последний день месяца. Гасится вручную переводом «Касса (₹)» → «Стройка (₹)».</div>`;
}

// ---------- период: крупно месяц + полоса месяцев (ВГ 21.12) ----------
function monthGaps(m) {
    const u = st.data[m];
    if (!st.isSuper) return [];
    if (!u) return ['не загрузился'];
    return [elOk(u) ? '' : 'нет счёта за свет',
        svOk(u) || monthEnd(m) < SERVICE_SINCE ? '' : 'нет отчёта задач Дины Харидаса'].filter(Boolean);
}
// шапка: крупно месяц и статус; выбор — «Год» и «Месяц» (ВГ 21.12: полоса месяцев за год разрастётся)
function periodHtml() {
    const m = st.month, going = m === curMonth();
    return `<div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <div class="text-2xl font-bold">${e(mCap(m))}</div>
            <div class="text-sm opacity-70">${going ? `месяц идёт, данные по ${dShort(DateUtils.toISO(new Date()))} — цифры ещё будут меняться` : `${dShort(m)}–${dShort(monthEnd(m))}, месяц закрыт`}</div>
        </div>`;
}
// выпадающие «Год» и «Месяц»: месяцы вне учёта (до начала и ещё не наступившие) — недоступны
function fillPeriodSelects() {
    const y = DateUtils.parseDate(st.month).getFullYear();
    const years = [...new Set(st.months.map(m => DateUtils.parseDate(m).getFullYear()))];
    $('upkYear').innerHTML = years.map(v => `<option value="${v}" ${v === y ? 'selected' : ''}>${v}</option>`).join('');
    $('upkMon').innerHTML = MONTHS.map((name, i) => {
        const iso = DateUtils.toISO(new Date(y, i, 1));
        const has = st.months.includes(iso);
        const gaps = has ? monthGaps(iso) : [];
        const mark = !has ? '' : iso === curMonth() ? ' — идёт' : st.isSuper ? (gaps.length ? ' — ⚠ ' + gaps.join(', ') : ' — ✓') : '';
        return `<option value="${iso}" ${iso === st.month ? 'selected' : ''} ${has ? '' : 'disabled'}>${name.charAt(0).toUpperCase() + name.slice(1)}${mark}</option>`;
    }).join('');
}

// ---------- итог месяца ----------
function totalHtml(u) {
    const el = u.electricity || {}, sv = u.service || {};
    const elAmt = elOk(u) ? Number(el.shrsk) : null;
    const svAmt = svOk(u) ? Number(sv.spent) : null;
    const hired = hiredTotal(u);
    const total = (elAmt || 0) + (svAmt || 0);
    const svBefore = monthEnd(u.month) < SERVICE_SINCE;   // до 27.11 обслуживание не считалось — это не пропуск
    const missing = [elAmt == null ? 'нет счёта за свет' : '', svAmt == null && !svBefore ? 'отчёт задач Дины Харидаса не загружен' : ''].filter(Boolean);
    const part = (tab, label, v, note) => `<button type="button" class="text-left rounded-lg bg-base-200 hover:bg-base-300 p-3 ${st.tab === tab ? 'ring-2 ring-primary/40' : ''}" data-upk-tab="${tab}">
        <div class="text-sm opacity-70">${label}</div>
        <div class="text-lg font-semibold font-mono">${v == null ? '<span class="text-base font-normal opacity-60">нет данных</span>' : inr(v)}</div>
        ${note ? `<div class="text-xs opacity-60">${note}</div>` : ''}</button>`;
    return `<div class="bg-base-100 rounded-xl shadow-sm p-5 mb-4 border-l-4 border-red-500">
        <div class="text-xs uppercase tracking-wide opacity-60">Поддержание ШРСК за ${e(mLabel(u.month))} — сколько ШРСК должна Стройке</div>
        <div class="text-3xl font-bold mt-1 text-red-600">${elAmt == null && svAmt == null ? '<span class="opacity-60 text-2xl">нет данных</span>' : inr(total)}</div>
        ${missing.length ? `<div class="text-xs text-warning mt-1">⚠ Не всё посчитано: ${missing.join(', ')} — это не ноль</div>` : ''}
        <div class="text-xs uppercase tracking-wide opacity-60 mt-4 mb-1">Из чего сложилось</div>
        <div class="grid sm:grid-cols-3 gap-2">
            ${part('electricity', 'Электричество', elAmt, elAmt == null ? 'счёта за месяц ещё нет' : `из счёта ${inr(el.bill.amount)}`)}
            ${part('service', 'Обслуживание', svAmt, svBefore ? 'считается с 27.11.2026' : sv.has_data && !sv.complete ? 'месяц идёт — проводится 1-го числа' : '')}
            ${part('hired', 'в т.ч. наёмные рабочие', hired || null, 'уже в департаментах — в итог не входят')}
        </div>
    </div>`;
}

// ==================== ЭЛЕКТРИЧЕСТВО ====================
function elSummary(u) {
    const el = u.electricity || {};
    if (!el.has_bill) return feedNote(u.month) + noData(u.month < FIRST_MONTH ? 'Учёт света — с августа 2026.'
        : `Счёта DVVNL за ${e(mLabel(u.month))} ещё нет. Как только он появится в системе Дины Харидаса, доля посчитается и долг ШРСК Стройке проведётся сам.${st.feed ? ` Последняя проверка — ${new Date(st.feed.synced_at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}.` : ''}`);
    const bill = Number(el.bill.amount), cov = Number(el.guest) + Number(el.base_paid);
    const fAvg = Number(el.guest) / (0.4 * bill);
    const rets = el.retreats || [];
    const shrsk = Number(el.shrsk), idle = Number(el.idle), base = Number(el.base), guest = Number(el.guest), basePaid = Number(el.base_paid);
    const gPct = pctOf(guest, bill);
    const daysAll = el.by_day || [], daysNo = daysAll.filter(d => !Number(d.n)).length;
    const monIn = MONTHS[DateUtils.parseDate(u.month).getMonth()].replace(/ь$/, 'е').replace(/й$/, 'е').replace(/т$/, 'те');
    // текст ВГ 22.12: не «свет в номерах» — электричество всей территории; гости берут на себя свои дни и номера
    const idleWhy = `Часть счёта за электричество ШРСК, которую не покрыли ретриты и гости. Ретриты и гости берут на себя те дни и те номера, которые они занимают.
        В ${monIn} в среднем пустовало ${roomsWord(30 - fAvg * 30)} из 30 — эти дни за счёт ШРСК.`;
    const how = `<div class="font-semibold mb-1">Считаем по дням</div>
        <div>Каждый день:</div>
        <div class="ml-3">• Стройка и Завод — 70 % минус счёт гостей</div>
        <div class="ml-3">• ШРСК — 30 % плюс счёт гостей</div>
        <div class="mt-2">Счёт гостей — до 40 %, зависит от того, сколько гостевых номеров занято:</div>
        <div class="grid grid-cols-[1fr_auto_auto] gap-x-4 gap-y-1 mt-2 rounded-lg bg-base-200 p-2">
            <span></span><span class="text-xs opacity-60 text-right">Стройка и Завод</span><span class="text-xs opacity-60 text-right">ШРСК</span>
            <span>Нет гостей</span><span class="text-right font-semibold">70 %</span><span class="text-right font-semibold">30 %</span>
            <span>Заняты все 30 номеров</span><span class="text-right font-semibold">30 %</span><span class="text-right font-semibold">70 %</span>
        </div>
        <div class="text-xs opacity-70 mt-1">Между ними — по числу занятых номеров.</div>
        <div class="font-semibold mt-3 mb-1">Почему часть — за счёт ШРСК</div>
        <div>${idleWhy}</div>
        <div class="font-semibold mt-3 mb-1">Почему «ШРСК должна Стройке»</div>
        <div>Счёт DVVNL оплачивает Стройка и выставляет ШРСК его долю — ШРСК её возмещает.</div>`;
    // дерево строками (ВГ 22.12): счёт → Стройка и Завод / ШРСК → за счёт ретритов и гостей / за счёт ШРСК
    const cs = Number(el.construction);
    const top = `<div class="bg-base-100 rounded-xl shadow-sm p-4 mb-3">
        <div class="flex flex-wrap items-start justify-between gap-2 mb-2">
            <div class="text-sm opacity-70 pt-1">Электричество, ${e(mLabel(u.month))} · проценты — от всего счёта, строки нажимаются</div>
            ${hint('Как делится счёт', how)}</div>
        ${treeRow({ label: 'Счёт за электричество', amount: bill, total: bill, color: C_CONSTR, strong: true,
            note: `Пени ${inr2(el.bill.penalty)} — на Стройке, не делятся. Период счёта ${dShort(el.bill.period_from)}–${dShort(el.bill.period_to)}, ${el.days} дн., в день ${inr2(el.daily)}.${billLink(u.month)}` })}
        ${treeRow({ level: 1, label: 'Стройка и Завод', amount: cs, last: false, total: bill, color: C_CONSTR, note: `= 70 % − счёт гостей ${gPct} %` })}
        ${treeRow({ level: 1, key: 'el-ops', label: 'ШРСК — должна Стройке', amount: shrsk, last: true, total: bill, start: cs / bill * 100, color: '#ef4444', strong: true,
            note: `= 30 % (${inr(base)}) + счёт гостей ${gPct} % (${inr(guest)})`,
            detail: opsHtml(u, 'electricity') })}
        ${treeRow({ level: 2, key: 'el-cov', label: 'За счёт ретритов и гостей', amount: cov, last: false, total: bill, start: cs / bill * 100, color: C_COVER,
            note: 'Берут на себя те дни и те номера, которые они занимают.',
            detail: rets.map(r => retreatRow(u, 'electricity', r, Number(r.direct) + Number(r.base_paid), cov)).join('')
                + '<div class="text-xs opacity-60 px-2 mt-1">Здесь доли — от суммы ретритов и гостей. «Ночь» — один номер занят одну ночь. Нажмите ретрит — номера по дням.</div>' })}
        ${treeRow({ level: 2, key: 'el-idle', label: 'За счёт ШРСК', amount: idle, last: true, total: bill, start: (cs + cov) / bill * 100, color: C_IDLE,
            note: 'Часть счёта за электричество ШРСК, которую не покрыли ретриты и гости.', detail: emptyRoomsHtml(el) })}
        <div class="flex flex-wrap gap-2 mt-3">
            ${statChip(`Дней в ${monIn} без гостей`, `${daysNo} дн.`)}
            ${statChip('С гостями', `${daysAll.length - daysNo} дн.`)}
            ${statChip('Занято за месяц в среднем', `${roomsWord(fAvg * 30)} из 30 → счёт гостей ${gPct} % от общего счёта`)}
        </div>
    </div>`;
    const split = '';
    const who = rets.length ? card('Кто из гостей сколько', `<div class="overflow-x-auto"><table class="table table-sm">
        <thead><tr>${th('Ретрит / гости', 'name')}${th('Ночей в номерах', 'room_nights', true)}${th('За счёт ретрита / гостей', 'total', true)}</tr></thead>
        <tbody>${sorted(rets.map(r => ({ ...r, name: guestName(r), total: Number(r.direct) + Number(r.base_paid) }))).map(r => `<tr class="${r.no_event ? '' : 'hover cursor-pointer'}" ${r.no_event ? '' : `data-upk-retreat="${e(r.retreat_id)}"`}>
            <td>${dot(r.retreat_id)}${e(r.name)}${r.no_event ? '' : ' <span class="opacity-40 text-xs">→ отчёт</span>'}</td>
            <td class="text-right font-mono">${num(r.room_nights)}</td>
            <td class="text-right font-mono font-semibold" title="${num(r.room_nights)} ${plural(r.room_nights, 'ночь', 'ночи', 'ночей')} × ${Number(r.room_nights) ? inr2(r.total / r.room_nights) : '—'} за ночь в номере">${inr(r.total)}</td></tr>`).join('')}</tbody>
        </table></div>`, 'Нажмите заголовок — сортировка; ретрит — его отчёт с этой долей.') : '';
    return feedNote(u.month) + top + split + calendarHtml(el) + who;
}

// «За счёт ШРСК» по свету: сколько гостевых номеров стояло пустыми каждый день
function emptyRoomsHtml(el) {
    const days = el.by_day || [];
    const empty = days.map(d => Math.max(0, 30 - Number(d.n)));
    const cols = days.map((d, i) => `<div class="flex-1 flex flex-col justify-end h-full" title="${dShort(d.d)}: пусто ${num(empty[i])} из 30">
        <div style="height:${(empty[i] / 30 * 100).toFixed(1)}%;background:${tint(C_IDLE)}"></div></div>`).join('');
    return `<div class="relative mx-2 mt-3 border-b border-base-300" style="height:90px"><div class="flex items-end gap-px h-full">${cols}</div></div>
        <div class="flex justify-between text-xs opacity-60 px-2 mt-1"><span>${days.length ? dShort(days[0].d) : ''}</span><span>пустых номеров по дням</span><span>${days.length ? dShort(days.at(-1).d) : ''}</span></div>`;
}

// календарь заполненности: день = столбик, разделённый цветами ретритов; линия «заняты все 30 гостевых номеров»
function calendarHtml(el) {
    const days = el.by_day || [];
    if (!days.length) return '';
    const names = new Map((el.retreats || []).map(r => [r.retreat_id, guestName(r)]));
    const maxN = Math.max(30, ...days.map(d => Number(d.n)));
    const cols = days.map(d => {
        const parts = Object.entries(d.parts || {}).sort((a, b) => b[1] - a[1]);
        const tip = `${dShort(d.d)}: ${num(d.n)} гостевых номеров из 30` + (parts.length ? '\n' + parts.map(([id, n]) => `${names.get(id) || '—'}: ${num(n)}`).join('\n') : '');
        return `<div class="flex-1 flex flex-col-reverse h-full hover:opacity-80" title="${e(tip)}">
            ${parts.map(([id, n]) => `<div style="height:${(n / maxN * 100).toFixed(2)}%;background:${colorOf(id)}"></div>`).join('')}
        </div>`;
    }).join('');
    const line = (30 / maxN * 100).toFixed(2);
    const legend = (el.retreats || []).map(r => `<span class="inline-flex items-center gap-1 mr-3">${dot(r.retreat_id)}${e(guestName(r))}</span>`).join('');
    return card('Заполненность по дням', `
        <div class="relative mx-2 mt-5 border-b border-base-300" style="height:140px">
            <div class="absolute left-0 right-0 border-t-2 border-dashed border-red-400 z-10" style="bottom:${line}%"></div>
            <div class="flex items-end gap-px h-full">${cols}</div>
        </div>
        <div class="flex justify-between text-xs opacity-60 px-2 mt-1"><span>${dShort(days[0].d)}</span><span>${dShort(days[Math.floor(days.length / 2)].d)}</span><span>${dShort(days.at(-1).d)}</span></div>
        <div class="text-xs px-2 mt-2">${legend}<span class="inline-flex items-center gap-1 text-red-500"><span class="w-4 border-t-2 border-dashed border-red-400"></span>заняты все 30 гостевых номеров</span></div>`,
        'Каждый столбик — день, цвет — чьи гости в номерах. До красной линии доля ШРСК растёт с каждым номером; выше — уже 70 %, больше не бывает. Наведите на день — подробности.');
}

// сортировка таблицы «Кто из гостей сколько»
let sortKey = 'total', sortDir = -1;
const th = (label, key, right) => `<th class="${right ? 'text-right' : ''} cursor-pointer select-none" data-upk-sort="${key}">${label}${sortKey === key ? (sortDir < 0 ? ' ↓' : ' ↑') : ''}</th>`;
const sorted = list => [...list].sort((a, b) => {
    const x = a[sortKey], y = b[sortKey];
    return (typeof x === 'string' ? String(x).localeCompare(String(y), 'ru') : Number(x) - Number(y)) * sortDir;
});

// ==================== ОБСЛУЖИВАНИЕ ====================
function svSummary(u) {
    const sv = u.service || {};
    if (!sv.has_data) return noData('Обслуживание считается с 27.11.2026 — с запуска системы задач Дины Харидаса.');
    if (!sv.synced_at) return noData('Отчёт задач Дины Харидаса ещё ни разу не загружен в учёт. Обслуживание посчитается само, как только отчёт подключится.');
    const r = sv.rate || {};
    const spent = Number(sv.spent) || 0, cov = Number(sv.covered) || 0, idle = spent - cov;
    const rets = sv.retreats || [];
    const rateTxt = r.rate == null ? '—' : inr2(r.rate);
    const otherMonths = 'Ставка одна на весь год, а ремонты идут неровно: в одном месяце их больше, в другом меньше. За год сумма сходится, на ШРСК не остаётся ничего.';
    const how = `<div class="font-semibold mb-1">Ставка — одна на год</div>
        <div>Поломка не привязана к ретриту: раковина забивается за полгода, а чинят её в один день. Поэтому все ремонты года на всей территории
        складываем в одну сумму и делим на все ночи, когда в номерах жили ретриты и гости.</div>
        ${r.start_rate == null
            ? `<div class="mt-2">Ставка = все ремонты года ÷ занятые ночи${r.rate == null ? '' : ` = ${inr(r.spent)} ÷ ${num(r.nights)} = <b>${rateTxt}</b> за номер в сутки`}.</div>`
            : `<div class="mt-2">Год начали со средней ставки прошлого года — <b>${inr2(r.start_rate)}</b>. ${r.final ? 'За год вышло' : 'Сегодня'} — <b>${rateTxt}</b> за номер в сутки.</div>
        <div class="mt-1">${r.final ? `Все ремонты года ${inr(r.spent)} ÷ ${num(r.nights)} занятых ночей.`
            : `(ремонты с начала года ${inr(r.spent)} + ожидаем до конца года ${inr(r.plan_spent_left)}) ÷ (занято ночей ${num(r.nights)} + ожидаем ${inr(r.plan_nights_left).replace(' ₹', '')}).`}</div>`}
        <div class="mt-2">Каждый ретрит и гость берёт на себя ставку × свои ночи — когда бы ни случилась поломка. Пустые ночи не считаем. Больше занятых ночей — ставка ниже, больше ремонтов — выше.</div>
        <div class="font-semibold mt-3 mb-1">Почему в месяце не сходится ровно</div>
        <div>${otherMonths}</div>
        <div class="font-semibold mt-3 mb-1">Почему «ШРСК должна Стройке»</div>
        <div>Работы делают мастера Стройки, Стройка выставляет их ШРСК — ШРСК возмещает все работы месяца.</div>
        <div class="text-xs opacity-70 mt-2">${r.final ? `Ставка окончательная за ${r.year} год.` : `Посчитано по ${dShort(r.asof)}. Ставка и доли ретритов корректируются до 31 декабря, потом становятся окончательными.`}</div>`;
    const over = idle < 0;
    const tot = Math.max(spent, cov);
    // дерево строками (ВГ 22.12): работы → ШРСК должна Стройке → за счёт ретритов и гостей / другие месяцы года (ВГ 22.12, мигр. 946)
    const top = `<div class="bg-base-100 rounded-xl shadow-sm p-4 mb-3">
        <div class="flex flex-wrap items-start justify-between gap-2 mb-2">
            <div class="text-sm opacity-70 pt-1">Обслуживание, ${e(mLabel(u.month))} · проценты — от всех работ, строки нажимаются</div>
            ${hint('Как делятся работы', how)}</div>
        ${treeRow({ label: 'Работы мастеров', amount: spent, total: tot, color: C_CONSTR, strong: true,
            parts: [{ label: 'Труд', amount: sv.labor, color: '#b4b2a9' }, { label: 'Расходники', amount: sv.mat, color: '#d3d1c7' }], note: `= труд ${inr(sv.labor)} + расходники ${inr(sv.mat)}. Список работ — на вкладке «Где чинили».` })}
        ${treeRow({ level: 1, key: 'sv-ops', label: 'ШРСК — должна Стройке', amount: spent, last: true, total: tot, color: '#ef4444', strong: true,
            note: sv.complete ? '' : 'Проведётся 1-го числа следующего месяца.',
            detail: opsHtml(u, 'service') })}
        ${treeRow({ level: 2, key: 'sv-cov', label: 'За счёт ретритов и гостей', amount: cov, last: false, total: tot, color: C_COVER,
            note: r.rate == null ? 'Занятых ночей в этом году ещё не было — ремонты ждут первых гостей.' : `= ${rateTxt} за номер в сутки × ${num(sv.room_nights)} ${plural(sv.room_nights, 'ночь', 'ночи', 'ночей')}. ${r.final ? `Ставка окончательная за ${r.year} год.` : 'Ставка корректируется до 31 декабря, доли ретритов — вместе с ней.'}`,
            detail: rets.map(x => retreatRow(u, 'service', x, x.paid, cov)).join('')
                + '<div class="text-xs opacity-60 px-2 mt-1">Здесь доли — от суммы ретритов и гостей.</div>' })}
        ${over ? treeRow({ level: 2, label: 'Излишек месяца', amount: -idle, last: true, total: tot, start: spent / tot * 100, color: C_IDLE,
                note: 'Ночей в этом месяце было много, а ремонтов меньше: излишек закрывает другие месяцы года.' })
            : treeRow({ level: 2, label: 'Закроют другие месяцы', amount: idle, total: tot, last: true, start: cov / tot * 100, color: C_IDLE, note: 'Ремонтов в этом месяце было больше обычного: остаток покроют ретриты и гости других месяцев года.' })}
    </div>`;
    const split = '';
    return top + split;
}

// ==================== НАЁМНЫЕ РАБОЧИЕ ====================
function hiredSummary(u) {
    const list = u.hired || [];
    if (!list.length) return noData(`Листа проходной за ${e(mLabel(u.month))} нет.`);
    const total = hiredTotal(u);
    const people = u.hired_rows || [];
    const top = formula(`Наёмные рабочие (${e(mLabel(u.month))})`, total, [
        `= ${list.map(h => `${e(h.department)} <b>${inr(h.amount)}</b>`).join(' + ')}`,
        `${people.length} чел. по листам проходной. Рабочим заплатила Стройка, расход записан на департаменты; в долг за свет и обслуживание эта сумма не входит.`]) + sentence(`
        <div class="text-sm opacity-70">Здесь только показ: деньги уже в расходах своих департаментов (кухня — в цене порции, уборка — в цене проживания), второй раз в «Поддержание» не складываются. Проводка — на странице <a class="link" href="gate.html">«Оплаты с проходной»</a>.</div>`);
    const rows = list.map((h, i) => barRow({ key: 'h:' + h.department, label: e(h.department) + (h.posted ? '' : ' <span class="badge badge-warning badge-sm">не проведён</span>'),
        amount: h.amount, total, color: PAL[i % PAL.length], inside: `${h.people} чел. · ${pctOf(h.amount, total)} %`,
        detail: `<div class="text-sm">${people.filter(p => p.department === h.department).map(p => `<div class="flex gap-2 py-0.5 border-b border-base-200 last:border-0">
            <span class="flex-1">${e(p.name)}</span><span class="opacity-60 text-xs whitespace-nowrap">${p.days ? num(p.days) + ' дн.' : ''}${p.hours ? ' · ' + num(p.hours) + ' ч' : ''}${Number(p.advance) ? ' · аванс ' + inr(p.advance) : ''}</span>
            <span class="font-mono whitespace-nowrap">${inr(p.amount)}</span></div>`).join('')}</div>` })).join('');
    return top + card('По департаментам', rows, 'Нажмите департамент — люди, дни и суммы.');
}

// ==================== ПО МЕСЯЦАМ ====================
function monthsTable(rows) {
    const ms = st.months;
    const head = `<tr><th class="sticky left-0 bg-base-100"></th>${ms.map(m => `<th class="text-right whitespace-nowrap cursor-pointer hover:text-primary ${m === st.month ? 'text-primary' : ''}" data-upk-month="${m}">${mShort(m)}</th>`).join('')}<th class="text-right">Всего</th></tr>`;
    const body = rows.map(r => {
        if (r.section) return `<tr class="bg-base-200/60"><td colspan="${ms.length + 2}" class="text-xs uppercase tracking-wide opacity-60">${r.section}</td></tr>`;
        const vals = ms.map(m => r.v(st.data[m]));
        const tot = r.noTotal ? null : vals.reduce((s, v) => s + (v == null ? 0 : Number(v)), 0);
        return `<tr class="${r.cls || ''}"><td class="sticky left-0 bg-base-100 whitespace-nowrap">${r.label}</td>
            ${vals.map((v, i) => `<td class="text-right font-mono whitespace-nowrap cursor-pointer hover:bg-base-200" data-upk-month="${ms[i]}">${v == null ? '<span class="opacity-40">—</span>' : (r.fmt || inr)(v)}</td>`).join('')}
            <td class="text-right font-mono whitespace-nowrap font-semibold">${tot == null ? '' : inr(tot)}</td></tr>`;
    }).join('');
    return `<div class="bg-base-100 rounded-xl shadow-sm p-3 overflow-x-auto"><table class="table table-sm"><thead>${head}</thead><tbody>${body}</tbody></table></div>
        <div class="text-xs opacity-60 mt-2">«—» — нет данных (счёта ещё нет или до начала учёта), это не ноль. Нажмите месяц — откроется его сводка.</div>`;
}
const elV = f => u => elOk(u) ? f(u.electricity) : null;
const svV = f => u => svOk(u) ? f(u.service) : null;
function elMonths() {
    return monthsTable([
        { label: '<b>Счёт DVVNL</b>', v: elV(el => el.bill.amount), cls: 'font-semibold' },
        { label: 'Стройка и Завод', v: elV(el => el.construction) },
        { label: '<b>Доля ШРСК</b> = ШРСК должна Стройке', v: elV(el => el.shrsk), cls: 'font-semibold text-red-600' },
        { label: 'за счёт ретритов и гостей', v: elV(el => Number(el.guest) + Number(el.base_paid)) },
        { label: 'за счёт ШРСК (из накоплений)', v: elV(el => el.idle) },
        { label: 'Занятость гостевых номеров', v: elV(el => Number(el.guest) / (0.4 * Number(el.bill.amount))), fmt: v => Math.round(v * 100) + '%', noTotal: true },
        { label: 'Пени (на Стройке)', v: elV(el => el.bill.penalty) }
    ]);
}
function svMonths() {
    return monthsTable([
        { label: '<b>Потрачено</b> = ШРСК должна Стройке', v: svV(sv => sv.spent), cls: 'font-semibold text-red-600' },
        { label: 'труд', v: svV(sv => sv.labor) },
        { label: 'расходники', v: svV(sv => sv.mat) },
        { label: 'за счёт ретритов и гостей', v: svV(sv => sv.covered) },
        { label: 'закроют другие месяцы (минус — излишек)', v: svV(sv => Number(sv.spent) - Number(sv.covered)) },
        { label: 'Ставка года за номер в сутки', v: svV(sv => sv.rate?.rate), fmt: inr2, noTotal: true }
    ]);
}
const deptsAll = () => [...new Set(st.months.flatMap(m => (st.data[m]?.hired || []).map(h => h.department)))];
const deptAmt = d => u => { const h = (u?.hired || []).find(x => x.department === d); return h ? h.amount : null; };
function hiredMonths() {
    return monthsTable([
        { label: '<b>Всего</b>', v: u => hiredTotal(u) || null, cls: 'font-semibold' },
        { section: 'По департаментам' },
        ...deptsAll().map(d => ({ label: e(d), v: deptAmt(d) }))
    ]);
}

// ==================== ГРАФИКИ ====================
function loadChartLib() {
    if (window.Chart) return Promise.resolve(window.Chart);
    return new Promise((res, rej) => {
        const sc = document.createElement('script');
        sc.src = CHART_JS; sc.onload = () => res(window.Chart); sc.onerror = rej;
        document.head.appendChild(sc);
    });
}
const chartBox = (id, title, note) => `<div class="bg-base-100 rounded-xl shadow-sm p-3">
    <div class="text-xs uppercase tracking-wide opacity-60 mb-2">${title}</div>
    <div style="height:280px"><canvas id="${id}"></canvas></div>${note ? `<div class="text-xs opacity-60 mt-1">${note}</div>` : ''}</div>`;
function chartsHtml() {
    if (st.tab === 'electricity') return `<div class="grid xl:grid-cols-2 gap-3">
        ${chartBox('upkCh1', 'Счёт по месяцам: кто платит', 'Серое — Стройка и Завод, зелёное — покрыто гостями, жёлтое — простой ШРСК.')}
        ${chartBox('upkCh2', 'Доля ретритов и гостей', 'Сколько света несёт каждый ретрит (прямой расход + оплаченная база).')}</div>`;
    if (st.tab === 'service') return `<div class="grid xl:grid-cols-2 gap-3">
        ${chartBox('upkCh1', 'Потрачено: чем покрыто')}${chartBox('upkCh2', 'Труд и расходники')}</div>`;
    return `<div class="grid gap-3">${chartBox('upkCh1', 'Наёмные рабочие по департаментам')}</div>`;
}
async function drawCharts() {
    let Chart;
    try { Chart = await loadChartLib(); } catch { $('upkCh1')?.replaceWith(Object.assign(document.createElement('div'), { className: 'text-sm text-error', textContent: 'Не удалось загрузить графики' })); return; }
    if (!$('upkCh1')) return;
    charts.splice(0).forEach(c => c.destroy());
    const ms = st.months, labels = ms.map(mShort);
    const opts = { responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
        plugins: { legend: { position: 'bottom', labels: { boxWidth: 12 } }, tooltip: { callbacks: { label: c => c.raw ? `${c.dataset.label}: ${inr(c.raw)}` : null } } },
        scales: { x: { stacked: true }, y: { stacked: true, beginAtZero: true, ticks: { callback: v => Number(v).toLocaleString('ru-RU') } } } };
    const ds = (label, color, f) => ({ label, backgroundColor: color, data: ms.map(m => { const v = f(st.data[m]); return v == null ? null : Math.round(v); }) });
    const byRetreat = (key, val) => {
        const ids = new Map();
        ms.forEach(m => (st.data[m]?.[key]?.retreats || []).forEach(r => ids.set(r.retreat_id, guestName(r))));
        return [...ids].map(([id, name]) => ({ label: name, backgroundColor: colorOf(id),
            data: ms.map(m => { const r = (st.data[m]?.[key]?.retreats || []).find(x => x.retreat_id === id); return r ? Math.round(val(r)) : null; }) }));
    };
    if (st.tab === 'electricity') {
        charts.push(new Chart($('upkCh1'), { type: 'bar', options: opts, data: { labels, datasets: [
            ds('Стройка и Завод', C_CONSTR, elV(el => el.construction)),
            ds('За счёт ретритов и гостей', C_COVER, elV(el => Number(el.guest) + Number(el.base_paid))),
            ds('За счёт ШРСК', C_IDLE, elV(el => el.idle))] } }));
        charts.push(new Chart($('upkCh2'), { type: 'bar', options: opts, data: { labels, datasets: byRetreat('electricity', r => Number(r.direct) + Number(r.base_paid)) } }));
    } else if (st.tab === 'service') {
        charts.push(new Chart($('upkCh1'), { type: 'bar', options: opts, data: { labels, datasets: [
            ds('За счёт ретритов и гостей', C_COVER, svV(sv => Math.min(Number(sv.covered), Number(sv.spent)))),
            ds('Закроют другие месяцы', C_IDLE, svV(sv => Math.max(Number(sv.spent) - Number(sv.covered), 0)))] } }));
        charts.push(new Chart($('upkCh2'), { type: 'bar', options: opts, data: { labels, datasets: [
            ds('Труд', '#3b82f6', svV(sv => sv.labor)), ds('Расходники', '#f59e0b', svV(sv => sv.mat))] } }));
    } else {
        charts.push(new Chart($('upkCh1'), { type: 'bar', options: opts, data: { labels,
            datasets: deptsAll().map((d, i) => ds(d, PAL[i % PAL.length], deptAmt(d))) } }));
    }
}

// ==================== ОТРИСОВКА ====================
function render() {
    document.querySelectorAll('#upkTabs [data-upk-tab]').forEach(a => a.classList.toggle('tab-active', a.dataset.upkTab === st.tab));
    // «Где чинили» (ВГ 22.12) — только у Обслуживания
    if (st.view === 'where' && st.tab !== 'service') st.view = 'summary';
    document.querySelectorAll('[data-upk-view="where"]').forEach(a => { a.hidden = st.tab !== 'service'; });
    document.querySelectorAll('[data-upk-view]').forEach(a => a.classList.toggle('tab-active', a.dataset.upkView === st.view));
    ['electricity', 'service', 'hired'].forEach(k => { $('upk-' + k).hidden = k !== st.tab; });
    $('upkPeriod').innerHTML = periodHtml();
    fillPeriodSelects();
    // задачи мастеров — за выбранный месяц
    window.FinMaintenance?.setPeriod(st.month, monthEnd(st.month));
    $('upkTasks').hidden = st.isSuper && st.view !== 'where';
    $('upkServiceSummary').hidden = st.view === 'where';
    if (!st.isSuper) return;
    const u = st.data[st.month];
    if (!u) { $('upkTotal').innerHTML = noData('Не удалось загрузить месяц.'); return; }
    $('upkTotal').innerHTML = totalHtml(u);
    const box = { electricity: 'upkElectricity', service: 'upkServiceSummary', hired: 'upkHired' }[st.tab];
    if (st.view === 'where') return;   // задачи по местам рисует fin-maintenance.js
    if (st.view === 'summary') $(box).innerHTML = ({ electricity: elSummary, service: svSummary, hired: hiredSummary })[st.tab](u);
    else if (st.view === 'months') $(box).innerHTML = ({ electricity: elMonths, service: svMonths, hired: hiredMonths })[st.tab]();
    else { $(box).innerHTML = chartsHtml(); drawCharts(); }
}

function onClick(ev) {
    const el = ev.target.closest('[data-upk-tab],[data-upk-view],[data-upk-open],[data-upk-month],[data-upk-sort],[data-upk-retreat],[data-upk-help]');
    if (!el) return;
    if (el.dataset.upkHelp !== undefined) { ev.preventDefault(); $('upkHelp').showModal(); return; }
    if (el.dataset.upkTab) { st.tab = el.dataset.upkTab; st.open.clear(); }
    else if (el.dataset.upkView) st.view = el.dataset.upkView;
    else if (el.dataset.upkOpen) { const k = el.dataset.upkOpen; st.open.has(k) ? st.open.delete(k) : st.open.add(k); }
    else if (el.dataset.upkMonth) { st.month = el.dataset.upkMonth; st.view = 'summary'; st.open.clear(); }
    else if (el.dataset.upkSort) { const k = el.dataset.upkSort; sortDir = sortKey === k ? -sortDir : (k === 'name' ? 1 : -1); sortKey = k; }
    else if (el.dataset.upkRetreat) { location.href = `retreat-report.html?id=${encodeURIComponent(el.dataset.upkRetreat)}`; return; }
    render();
}

async function init() {
    st.isSuper = !!window.currentUser?.is_superuser;
    for (let d = DateUtils.parseDate(FIRST_MONTH); DateUtils.toISO(d) <= curMonth(); d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) st.months.push(DateUtils.toISO(d));
    if (!st.isSuper) {
        // финансистам без суперправ — только задачи мастеров (с 27.11)
        st.tab = 'service';
        st.months = st.months.filter(m => monthEnd(m) >= SERVICE_SINCE);
        document.querySelectorAll('[data-upk-super]').forEach(x => x.classList.add('hidden'));
    } else {
        await Promise.all([...st.months.map(loadMonth), loadBills()]);
        // даты ретритов — для подписи «Сева-ретрит (01.09–29.09)»
        const ids = [...new Set(st.months.flatMap(m => [...(st.data[m]?.electricity?.retreats || []), ...(st.data[m]?.service?.retreats || [])]
            .filter(r => !r.no_event).map(r => r.retreat_id)))];
        if (ids.length) {
            const { data, error } = await Layout.db.from('retreats').select('id, start_date, end_date').in('id', ids);
            if (error) console.error('retreats', error);
            (data || []).filter(r => r.start_date && r.end_date).forEach(r => st.retreatDates.set(r.id, r));
        }
    }
    // по умолчанию — последний месяц, где что-то посчитано (не пустой «0 ₹»)
    const withData = st.months.filter(m => hasAny(st.data[m]));
    st.month = withData.at(-1) || st.months.at(-1);
    if (st.isSuper && !elOk(st.data[st.month])) st.tab = svOk(st.data[st.month]) ? 'service' : hiredTotal(st.data[st.month]) ? 'hired' : 'electricity';
    $('upkYear').addEventListener('change', ev => {
        // другой год: тот же месяц, если он есть, иначе последний доступный месяц года
        const y = Number(ev.target.value), mi = DateUtils.parseDate(st.month).getMonth();
        const inYear = st.months.filter(m => DateUtils.parseDate(m).getFullYear() === y);
        const same = DateUtils.toISO(new Date(y, mi, 1));
        st.month = inYear.includes(same) ? same : inYear.at(-1); st.open.clear(); render();
    });
    $('upkMon').addEventListener('change', ev => { st.month = ev.target.value; st.open.clear(); render(); });
    document.addEventListener('click', onClick);
    if (location.hash === '#help') $('upkHelp').showModal();
    render();
}

return { init };
})();
