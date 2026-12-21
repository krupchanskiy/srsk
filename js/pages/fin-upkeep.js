// ==================== ФИНАНСЫ: ПОДДЕРЖАНИЕ ШРСК ====================
// Корневая страница (ВГ 21.12.2026, мигр. 935–936): вкладки Электричество / Обслуживание / Наёмные рабочие.
// Итог месяца сверху. Электричество и обслуживание раскладываются на ретриты (расчёт, не проводка);
// долг Стройке проводится сам: перевод «Стройка (₹)» → «Касса (₹)» + расход по статье.
// Наёмные рабочие — только показ листов проходной (расходы уже в департаментах).
// Вкладка «Обслуживание» ниже своей сводки показывает живой отчёт задач Дины (fin-maintenance.js).
// Видят суперпользователи; остальным финансистам — только отчёт задач.
window.FinUpkeep = (function() {
'use strict';

const e = str => Layout.escapeHtml(str == null ? '' : String(str));
const $ = id => document.getElementById(id);
// суммы полностью, с ₹ (ВГ 26.11)
const inr = v => v == null || Number.isNaN(Number(v)) ? '—' : Math.round(Number(v)).toLocaleString('ru-RU') + ' ₹';
const inr2 = v => Number(v).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ₹';
const pct = v => (Math.round(Number(v) * 1000) / 10).toString().replace('.', ',') + ' %';
const FIRST_MONTH = '2026-08-01';
const MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const mLabel = iso => { const d = DateUtils.parseDate(iso); return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`; };
const mCap = iso => { const s = mLabel(iso); return s.charAt(0).toUpperCase() + s.slice(1); };
const dShort = iso => { const d = DateUtils.parseDate(iso); return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}`; };
const curMonth = () => { const n = new Date(); return DateUtils.toISO(new Date(n.getFullYear(), n.getMonth(), 1)); };

let month = null;
let tab = 'electricity';
const cache = {};
let isSuper = false;

async function loadMonth(m) {
    if (cache[m] !== undefined) return cache[m];
    const { data, error } = await Layout.db.rpc('fin_upkeep_month', { p_month: m });
    if (error) { Layout.handleError(error, 'Поддержание ШРСК'); cache[m] = null; return null; }
    return (cache[m] = data);
}

// ---------- итог месяца ----------
function totalHtml(u) {
    const el = u.electricity || {}, sv = u.service || {};
    const hired = (u.hired || []).reduce((s, h) => s + Number(h.amount), 0);
    const elAmt = el.has_bill ? Number(el.shrsk) : null;
    const svAmt = sv.has_data && sv.synced_at ? Number(sv.spent) : null;
    const total = (elAmt || 0) + (svAmt || 0);
    const part = (label, v, note) => `<div class="rounded-lg bg-base-200 p-3">
        <div class="text-sm opacity-70">${label}</div>
        <div class="text-lg font-semibold font-mono">${v == null ? '<span class="text-base font-normal opacity-60">нет данных</span>' : inr(v)}</div>
        ${note ? `<div class="text-xs opacity-60">${note}</div>` : ''}</div>`;
    return `<div class="card bg-base-100 shadow-sm mb-4"><div class="card-body p-4">
        <div class="text-sm opacity-70">Поддержание ШРСК за ${e(mLabel(u.month))} — доля ШРСК, долг Стройке</div>
        <div class="text-3xl font-bold font-mono">${inr(total)}</div>
        ${elAmt == null || svAmt == null ? `<div class="text-xs text-warning">⚠ Не все данные: ${[elAmt == null ? 'нет счёта за свет' : '', svAmt == null ? (sv.has_data ? 'отчёт задач Дины не загружен' : 'обслуживание считается с 27.11.2026') : ''].filter(Boolean).join(', ')} — это не ноль</div>` : ''}
        <div class="text-sm opacity-70 mt-3 mb-1">Из чего сложилось</div>
        <div class="grid sm:grid-cols-3 gap-2">
            ${part('Электричество', elAmt, el.has_bill ? `из счёта ${inr(el.bill.amount)}` : 'счёта за месяц ещё нет')}
            ${part('Обслуживание', svAmt, sv.has_data && !sv.complete ? 'месяц идёт — проводится 1-го числа' : '')}
            ${part('в т.ч. наёмные рабочие', hired || null, 'уже в департаментах — в итог не входят')}
        </div>
    </div></div>`;
}

// ---------- проведено ----------
function postingsHtml(u, kind) {
    const list = (u.postings || []).filter(p => p.kind === kind);
    const act = list.find(p => p.is_active);
    const label = kind === 'electricity' ? 'Электричество' : 'Обслуживание';
    const hist = list.filter(p => p.prev_amount != null).map(p =>
        `<li>${new Date(p.created_at).toLocaleDateString('ru-RU')}: было ${inr2(p.prev_amount)} → стало ${inr2(p.amount)}</li>`).join('');
    if (!act) return `<div class="text-sm opacity-70 mt-3">Долг Стройке за месяц ещё не проведён.</div>`;
    return `<div class="alert mt-3 text-sm items-start"><div>
        <div><b>Проведено само:</b> перевод «Стройка (₹)» → «Касса (₹)» и расход «${label}» на ${inr2(act.amount)} (дата — последний день месяца).
        Гасится вручную переводом «Касса (₹)» → «Стройка (₹)».</div>
        ${hist ? `<div class="mt-1 opacity-80">Пересчёты:</div><ul class="list-disc ml-5 opacity-80">${hist}</ul>` : ''}
    </div></div>`;
}

// ---------- электричество ----------
function retreatTable(rows, cols) {
    if (!rows.length) return '<div class="text-sm opacity-60 py-2">Гостевых номеров не было</div>';
    return `<div class="overflow-x-auto"><table class="table table-sm">
        <thead><tr><th>Ретрит / гости</th><th class="text-right">Номеро-ночи</th>${cols.map(c => `<th class="text-right">${c.h}</th>`).join('')}</tr></thead>
        <tbody>${rows.map(r => `<tr>
            <td>${r.no_event ? 'Гости без события <span class="opacity-60 text-xs">→ Гест-хаус</span>' : e(r.name)}</td>
            <td class="text-right font-mono">${String(Number(r.room_nights)).replace('.', ',')}</td>
            ${cols.map(c => `<td class="text-right font-mono ${c.bold ? 'font-semibold' : ''}">${inr(c.v(r))}</td>`).join('')}
        </tr>`).join('')}</tbody></table></div>`;
}

function dayBars(days) {
    const max = 30;
    return `<div class="flex items-end gap-px h-24 mt-2" aria-label="Гостевые номера по дням">
        ${days.map(d => {
            const h = Math.max(2, Math.round(Math.min(Number(d.n), max) / max * 100));
            return `<div class="flex-1 rounded-t ${Number(d.n) >= max ? 'bg-primary' : 'bg-primary/50'}" style="height:${h}%"
                title="${dShort(d.d)}: ${String(d.n).replace('.', ',')} гостевых номеров, f = ${pct(d.f)}"></div>`;
        }).join('')}
    </div>
    <div class="flex justify-between text-xs opacity-60"><span>${dShort(days[0].d)}</span><span>полный дом = 30 номеров</span><span>${dShort(days.at(-1).d)}</span></div>`;
}

function electricityHtml(u) {
    const el = u.electricity || {};
    if (!el.has_bill) {
        return `<div class="alert alert-warning text-sm"><div>Счёта DVVNL за ${e(mLabel(u.month))} ещё нет — <b>нет данных</b> (это не ноль).
            ${u.month < FIRST_MONTH ? 'Учёт света — с августа 2026.' : 'Как только счёт будет внесён, доля посчитается и долг Стройке проведётся сам.'}</div></div>`;
    }
    const b = el.bill;
    const fAvg = Number(el.guest) / (0.4 * Number(el.bill.amount));
    const row = (label, v, note, cls = '') => `<tr class="${cls}"><td>${label}${note ? `<div class="text-xs opacity-60">${note}</div>` : ''}</td><td class="text-right font-mono">${inr(v)}</td><td class="text-right text-xs opacity-60">${pct(Number(v) / Number(b.amount))}</td></tr>`;
    return `
        <div class="grid sm:grid-cols-4 gap-2 mb-3 text-sm">
            <div class="rounded-lg bg-base-200 p-2"><div class="opacity-70">Начислено за месяц</div><div class="font-mono font-semibold">${inr2(b.amount)}</div></div>
            <div class="rounded-lg bg-base-200 p-2"><div class="opacity-70">Пени</div><div class="font-mono">${inr2(b.penalty)}</div><div class="text-xs opacity-60">на Стройке, не делятся</div></div>
            <div class="rounded-lg bg-base-200 p-2"><div class="opacity-70">Дней · в день</div><div class="font-mono">${el.days} · ${inr2(el.daily)}</div></div>
            <div class="rounded-lg bg-base-200 p-2"><div class="opacity-70">Средняя заполненность</div><div class="font-mono">${pct(fAvg)}</div><div class="text-xs opacity-60">гостевые номера ÷ 30</div></div>
        </div>
        <div class="overflow-x-auto"><table class="table table-sm">
            <tbody>
                ${row('Стройка и Завод', el.construction, '70 % − 40 % × f — свою часть платит сама')}
                ${row('База ШРСК — всегда 30 %', el.base, 'кухня, храм, команда, волонтёры')}
                ${row('&nbsp;&nbsp;из неё оплачено ретритами и гостями', el.base_paid, '30 % ÷ 30 за каждый гостевой номер', 'opacity-80')}
                ${row('&nbsp;&nbsp;простой — из накоплений', el.idle, 'за пустые номера', 'opacity-80')}
                ${row('Гости — 40 % × f', el.guest, 'прямой расход ретритов и гостей')}
                <tr class="font-semibold border-t-2 border-base-300"><td>Доля ШРСК = долг Стройке<div class="text-xs font-normal opacity-60">база + гости</div></td><td class="text-right font-mono">${inr2(el.shrsk)}</td><td class="text-right text-xs opacity-60">${pct(Number(el.shrsk) / Number(b.amount))}</td></tr>
            </tbody>
        </table></div>
        ${postingsHtml(u, 'electricity')}
        <h3 class="font-semibold mt-5">Кто из гостей сколько</h3>
        ${retreatTable(el.retreats || [], [
            { h: 'Прямой расход (40 %)', v: r => r.direct },
            { h: 'База, оплачено (30 %)', v: r => r.base_paid },
            { h: 'Всего', v: r => Number(r.direct) + Number(r.base_paid), bold: true }
        ])}
        <details class="mt-4"><summary class="cursor-pointer font-semibold">Гостевые номера по дням</summary>${dayBars(el.by_day || [])}</details>
        <div class="text-xs opacity-60 mt-3">${b.bill_no ? 'Счёт ' + e(b.bill_no) + ' · ' : ''}Период ${dShort(b.period_from)}–${dShort(b.period_to)} · ${b.source === 'dina' ? 'из системы Дины' : 'внесён вручную'}</div>`;
}

// ---------- обслуживание (сводка; ниже — отчёт задач) ----------
function serviceHtml(u) {
    const sv = u.service || {};
    if (!sv.has_data) {
        return `<div class="alert text-sm"><div>Обслуживание считается с 27.11.2026 (запуск системы Дины Харидаса) — за ${e(mLabel(u.month))} <b>нет данных</b>.</div></div>`;
    }
    if (!sv.synced_at) {
        return `<div class="alert alert-warning text-sm"><div>Отчёт задач Дины ещё ни разу не загружен в учёт — <b>нет данных</b> (это не ноль).
            Обслуживание посчитается само, как только отчёт подключится.</div></div>`;
    }
    const r = sv.rate || {};
    const spent = Number(sv.spent) || 0, cov = Number(sv.covered) || 0;
    return `
        <div class="grid sm:grid-cols-4 gap-2 mb-3 text-sm">
            <div class="rounded-lg bg-base-200 p-2"><div class="opacity-70">Потрачено за месяц</div><div class="font-mono font-semibold">${inr(spent)}</div>
                <div class="text-xs opacity-60">труд ${inr(sv.labor)} · расходники ${inr(sv.mat)}</div></div>
            <div class="rounded-lg bg-base-200 p-2"><div class="opacity-70">Ставка за номер в сутки</div><div class="font-mono font-semibold">${r.rate == null ? '—' : inr2(r.rate)}</div>
                <div class="text-xs opacity-60">${r.final ? 'окончательная за ' + r.year : `предварительная: ${inr(r.spent)} ÷ (30 × ${r.days || 0} дн.) по ${r.asof ? dShort(r.asof) : '—'}`}</div></div>
            <div class="rounded-lg bg-base-200 p-2"><div class="opacity-70">Покрыто ретритами и гостями</div><div class="font-mono">${inr(cov)}</div>
                <div class="text-xs opacity-60">${String(Number(sv.room_nights)).replace('.', ',')} номеро-ночей</div></div>
            <div class="rounded-lg bg-base-200 p-2"><div class="opacity-70">Из накоплений (простой)</div><div class="font-mono">${inr(spent - cov)}</div></div>
        </div>
        ${!sv.complete ? '<div class="text-sm opacity-70">Месяц ещё идёт — долг Стройке за обслуживание проведётся сам 1-го числа следующего месяца.</div>' : postingsHtml(u, 'service')}
        <h3 class="font-semibold mt-5">Кто из гостей сколько</h3>
        ${retreatTable(sv.retreats || [], [{ h: 'Оплачено ретритом', v: x => x.paid, bold: true }])}
        <div class="divider">Задачи мастеров (отчёт Дины Харидаса)</div>`;
}

// ---------- наёмные рабочие ----------
function hiredHtml(u) {
    const list = u.hired || [];
    if (!list.length) return `<div class="alert text-sm">Листа проходной за ${e(mLabel(u.month))} нет.</div>`;
    const total = list.reduce((s, h) => s + Number(h.amount), 0);
    return `<p class="text-sm opacity-70 mb-2">Приходящие рабочие по листам проходной — по департаментам. Здесь только показ:
        проводка — на странице «Оплаты с проходной», расходы уже в своих департаментах (кухня — в цене порции, уборка — в цене проживания).
        На ретриты отдельно не раскладываются.</p>
        <div class="overflow-x-auto"><table class="table table-sm">
            <thead><tr><th>Департамент</th><th class="text-right">Строк</th><th class="text-right">Сумма</th></tr></thead>
            <tbody>${list.map(h => `<tr><td>${e(h.department)}${h.posted ? '' : ' <span class="badge badge-warning badge-sm">не проведён</span>'}</td>
                <td class="text-right">${h.people}</td><td class="text-right font-mono">${inr(h.amount)}</td></tr>`).join('')}
                <tr class="font-semibold border-t-2 border-base-300"><td>Всего</td><td></td><td class="text-right font-mono">${inr(total)}</td></tr>
            </tbody></table></div>
        <a class="link link-primary text-sm" href="gate.html">Оплаты с проходной →</a>`;
}

// ---------- отрисовка ----------
async function render() {
    document.querySelectorAll('[data-upk-tab]').forEach(a => a.classList.toggle('tab-active', a.dataset.upkTab === tab));
    ['electricity', 'service', 'hired'].forEach(k => { $('upk-' + k).hidden = k !== tab; });
    if (!isSuper) return;
    const m = month;
    $('upkTotal').innerHTML = '<div class="text-center py-6"><span class="loading loading-spinner"></span></div>';
    const u = await loadMonth(m);
    if (m !== month) return;
    if (!u) { $('upkTotal').innerHTML = ''; return; }
    $('upkTotal').innerHTML = totalHtml(u);
    $('upkElectricity').innerHTML = electricityHtml(u);
    $('upkServiceSummary').innerHTML = serviceHtml(u);
    $('upkHired').innerHTML = hiredHtml(u);
}

function openHelp() { $('upkHelp').showModal(); }

async function init() {
    isSuper = !!window.currentUser?.is_superuser;
    if (!isSuper) {
        // финансистам без суперправ — только отчёт задач мастеров
        tab = 'service';
        document.querySelectorAll('[data-upk-super]').forEach(x => x.classList.add('hidden'));
    }
    const months = [];
    for (let d = DateUtils.parseDate(FIRST_MONTH); DateUtils.toISO(d) <= curMonth(); d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) months.push(DateUtils.toISO(d));
    // по умолчанию — прошлый, законченный месяц
    month = months.length > 1 ? months.at(-2) : months.at(-1);
    const sel = $('upkMonth');
    sel.innerHTML = months.slice().reverse().map(m => `<option value="${m}" ${m === month ? 'selected' : ''}>${mCap(m)}${m === curMonth() ? ' (идёт)' : ''}</option>`).join('');
    sel.addEventListener('change', () => { month = sel.value; render(); });
    document.querySelectorAll('[data-upk-tab]').forEach(a => a.addEventListener('click', () => { tab = a.dataset.upkTab; render(); }));
    document.querySelectorAll('[data-upk-help]').forEach(a => a.addEventListener('click', ev => { ev.preventDefault(); openHelp(); }));
    if (location.hash === '#help') openHelp();
    render();
}

return { init };
})();
