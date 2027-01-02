// ==================== ФИНАНСЫ: ДДС ====================
// Журнал операций (общая лента) / лента счёта с running balance.
// Формы: расход (мультистрочный), приход/пожертвование, перевод.
(function() {
'use strict';

const t = key => Layout.t(key);
const e = str => Layout.escapeHtml(str);

const OP_TYPES = ['payment', 'refund', 'transfer', 'expense', 'income', 'donation', 'opening', 'reversal', 'reconciliation_adjustment'];

// request_id живёт от открытия формы до успешного сохранения:
// повтор после сетевой ошибки уходит с тем же UUID (идемпотентность)
const requestIds = { expense: null, income: null, transfer: null, reversal: null, realloc: null };
let expenseRowSeq = 0;
let opsById = {};   // операции общей ленты (для кнопки сторно в развороте)

// Точки приёма денег кафе (fin_postings.cafe_point, мигр. 688)
const CAFE_POINTS = { self: 'Самообслуживание', cafe: 'Кафе' };

// Статья с точкой кафе, если она есть: «Касса кафе · Самообслуживание»
function categoryLabel(p) {
    return [p.category_name, CAFE_POINTS[p.cafe_point]].filter(Boolean).join(' · ');
}

// У сторно своего комментария нет — там причина, которую написал казначей
// (поле reason). Раньше колонка показывала только comment, и причина
// сторнирования пропадала из журнала (замечание ВГ 05.08.2026).
// У строки операции может быть свой комментарий (fin_postings.note, мигр. 701) — он первым
function commentOf(row) {
    const общий = row.comment || (row.reason ? `${t('fin_reason')}: ${row.reason}` : '');
    return [row.note, общий].filter(Boolean).join(' · ');
}

// ==================== ФИЛЬТРЫ ====================
const FILTER_IDS = { filterAccount: 'account', filterType: 'type', filterCategory: 'category', filterApproval: 'approval', filterFrom: 'from', filterTo: 'to', filterSearch: 'q' };

function buildFilters() {
    document.getElementById('filterAccount').innerHTML =
        `<option value="">${t('fin_filter_all_accounts')}</option>` +
        FinUtils.refs.accounts.map(a => `<option value="${a.account_id}">${e(a.name)}</option>`).join('');
    document.getElementById('filterType').innerHTML =
        `<option value="">${t('fin_filter_all_types')}</option>` +
        OP_TYPES.map(tp => `<option value="${tp}">${e(FinUtils.typeLabel(tp))}</option>`).join('');
    document.getElementById('filterCategory').innerHTML =
        `<option value="">${t('fin_filter_all_categories')}</option>` +
        FinUtils.refs.categories.filter(c => c.is_active)
            .map(c => `<option value="${c.id}">${e(c.name)}</option>` +
                // «Касса кафе» — ещё и по точкам: значение «статья|точка»
                (FinUtils.isCafeCategory(c.id) ? Object.entries(CAFE_POINTS).map(([pt, name]) =>
                    `<option value="${c.id}|${pt}">${e(c.name)} — ${e(name)}</option>`).join('') : '')).join('');
    document.getElementById('filterApproval').innerHTML =
        `<option value="">${t('fin_filter_all_statuses')}</option>` +
        ['pending', 'approved', 'disputed', 'not_required'].map(a => `<option value="${a}">${t('fin_approval_' + a)}</option>`).join('');

    // восстановление фильтров из URL (ссылки на выборку можно шарить)
    const params = new URLSearchParams(window.location.search);
    Object.entries(FILTER_IDS).forEach(([id, param]) => {
        if (params.get(param)) document.getElementById(id).value = params.get(param);
    });

    ['filterAccount', 'filterType', 'filterCategory', 'filterApproval', 'filterFrom', 'filterTo'].forEach(id =>
        document.getElementById(id).addEventListener('change', () => loadTable()));
    document.getElementById('filterSearch').addEventListener('input', Layout.debounce(() => loadTable(), 400));

    // Пресеты периода
    document.querySelectorAll('[data-preset]').forEach(btn => btn.addEventListener('click', () => {
        const today = FinUtils.todayISO();
        const from = document.getElementById('filterFrom'), to = document.getElementById('filterTo');
        const d = n => { const x = new Date(); x.setDate(x.getDate() - n); return DateUtils.toISO(x); };
        const monthStart = () => { const x = new Date(); x.setDate(1); return DateUtils.toISO(x); };
        switch (btn.dataset.preset) {
            case 'today': from.value = today; to.value = today; break;
            case 'week': from.value = d(6); to.value = today; break;
            case 'month': from.value = monthStart(); to.value = today; break;
            case 'clear': from.value = ''; to.value = ''; break;
        }
        loadTable();
    }));

    document.getElementById('ddsCsvBtn').addEventListener('click', exportCsv);
}

function filterValues() {
    const [category, cafePoint] = (document.getElementById('filterCategory').value || '').split('|');
    return {
        account: document.getElementById('filterAccount').value || null,
        type: document.getElementById('filterType').value || null,
        category: category || null,
        cafePoint: cafePoint || null,
        approval: document.getElementById('filterApproval').value || null,
        from: document.getElementById('filterFrom').value || null,
        to: document.getElementById('filterTo').value || null,
        q: document.getElementById('filterSearch').value.trim() || null,
        // объект учёта — только через URL (deep-link из аналитики ретрита), без видимого фильтра
        object: new URLSearchParams(location.search).get('object') || null
    };
}

// Экспорт текущей выборки в CSV (вся выборка, не только показанная страница)
async function exportCsv() {
    const f = filterValues();
    const amt = f.q && /^\d+(\.\d+)?$/.test(f.q) ? Number(f.q) : null;
    let rows, header;
    if (f.account || f.category || f.object) {
        let q = Layout.db.from('fin_v_account_ledger').select('*').order('ledger_seq', { ascending: false }).limit(5000);
        if (f.account) q = q.eq('account_id', f.account);
        if (f.category) q = q.eq('category_id', f.category);
        if (f.cafePoint) q = q.eq('cafe_point', f.cafePoint);
        if (f.object) q = q.eq('object_id', f.object);
        if (f.type) q = q.eq('type', f.type);
        if (f.approval) q = q.eq('approval', f.approval);
        if (f.from) q = q.gte('occurred_on', f.from);
        if (f.to) q = q.lte('occurred_on', f.to);
        if (amt !== null) q = q.or(`comment.ilike.%${f.q}%,reason.ilike.%${f.q}%,note.ilike.%${f.q}%,signed_amount.eq.${amt},signed_amount.eq.${-amt}`);
        else if (f.q) q = q.or(`comment.ilike.%${f.q}%,reason.ilike.%${f.q}%,note.ilike.%${f.q}%`);
        const { data } = await q;
        header = ['Дата', 'Тип', 'Счёт', 'Статья', 'Центр затрат', 'Объект', 'Участник', 'Комментарий', 'Сумма', 'Валюта'];
        rows = (data || []).map(p => [p.occurred_on, FinUtils.typeLabel(p.type), p.account_name, categoryLabel(p), p.cost_center_name, p.object_name, p.participant_name, commentOf(p), p.signed_amount, p.currency_code]);
    } else {
        let q = Layout.db.from('fin_v_operations').select('*').order('created_at', { ascending: false }).order('type').limit(5000);
        if (f.type) q = q.eq('type', f.type);
        if (f.approval) q = q.eq('approval', f.approval);
        if (f.from) q = q.gte('occurred_on', f.from);
        if (f.to) q = q.lte('occurred_on', f.to);
        if (f.q) q = q.or(`comment.ilike.%${f.q}%,reason.ilike.%${f.q}%,payer_name.ilike.%${f.q}%`);
        const { data } = await q;
        // Счёт и ретрит есть на экране — значит должны быть и в выгрузке,
        // иначе CSV отвечает не на те вопросы, что журнал
        header = ['Дата', 'Тип', 'Счета', 'Ретрит', 'Плательщик', 'Комментарий', 'Статус', 'Суммы'];
        rows = (data || []).map(op => [op.occurred_on, FinUtils.typeLabel(op.type), op.accounts, op.objects, op.payer_name, commentOf(op), t('fin_approval_' + op.approval), FinUtils.fmtAmountsByCurrency(op.amounts_by_currency)]);
    }
    const csv = '﻿' + [header, ...rows].map(r => r.map(c => `"${String(c ?? '').replace(/"/g, '""')}"`).join(';')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `dds-${FinUtils.todayISO()}.csv`;
    a.click();
}

function syncFiltersToUrl() {
    const url = new URL(window.location);
    Object.entries(FILTER_IDS).forEach(([id, param]) => {
        const v = document.getElementById(id).value.trim();
        if (v) url.searchParams.set(param, v); else url.searchParams.delete(param);
    });
    history.replaceState(null, '', url);
}

// ==================== ТАБЛИЦА ====================
function badges(op) {
    let html = '';
    if (op.is_reversed) html += ` <span class="badge badge-ghost badge-xs">${t('fin_reversed_badge')}</span>`;
    if (op.has_post_close || op.is_post_close) html += ` <span class="badge badge-neutral badge-xs">${t('fin_post_close_badge')}</span>`;
    if (op.is_late) html += ` <span class="badge badge-outline badge-xs" title="${t('fin_late_badge')}" aria-label="${t('fin_late_badge')}">${FinUtils.ICONS.clock}</span>`;
    if (op.has_attachments) html += ` <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="w-3 h-3 inline opacity-60"><path stroke-linecap="round" stroke-linejoin="round" d="M18.375 12.739l-7.693 7.693a4.5 4.5 0 01-6.364-6.364l10.94-10.94A3 3 0 1119.5 7.372L8.552 18.32m.009-.01l-.01.01m5.699-9.941l-7.81 7.81a1.5 1.5 0 002.112 2.13"/></svg>`;
    return html;
}

const PAGE = 200;
let listOffset = 0;      // смещение пагинации текущей выборки
let shownCount = 0;

// Плашка «Показано N» + кнопка «Показать ещё»
function renderPager(gotFullPage) {
    const el = document.getElementById('ddsPager');
    if (!el) return;
    if (!shownCount) { el.innerHTML = ''; return; }
    el.innerHTML = `<span class="opacity-70">${t('fin_shown_count')}: ${shownCount}</span>` +
        (gotFullPage ? ` <button class="btn btn-ghost btn-sm" id="ddsMoreBtn">${t('fin_load_more')}</button>` : '');
    document.getElementById('ddsMoreBtn')?.addEventListener('click', () => loadTable(true));
}

// Подсветить свежесозданную операцию (первая строка после перезагрузки)
let highlightNext = false;
function applyHighlight() {
    if (!highlightNext) return;
    highlightNext = false;
    document.querySelector('#ddsBody tr')?.classList.add('fin-new-row');
}

let totalsAcc = null;   // { INR: {inc, exp}, ... } по загруженной выборке

// Заявки из чатов по департаменту выбранного счёта — сколько ждёт и на сколько
let chatWaiting = null;   // { count, byCurrency: {INR: 250, …} } | null

async function loadChatWaiting(departmentId) {
    chatWaiting = null;
    if (!departmentId) return;
    const { data } = await Layout.db.from('fin_v_chat_drafts')
        .select('amount, currency').eq('department_id', departmentId);
    if (!data?.length) return;
    const byCurrency = {};
    for (const d of data) byCurrency[d.currency] = (byCurrency[d.currency] || 0) + Number(d.amount);
    chatWaiting = { count: data.length, byCurrency };
}

function chip(label, value, cls) {
    return `<div class="px-3 py-2 rounded-lg bg-base-100 border border-base-300">
        <div class="text-xs opacity-60">${label}</div>
        <div class="font-mono font-semibold ${cls || ''}">${value}</div>
    </div>`;
}

// Сводка по выборке. Сторно вынесено из прихода отдельной цифрой (замечание ВГ
// от 26.07.2026): сторнирование расхода создаёт проводку «в плюс», и раньше оно
// попадало в «Приход», завышая его. Из прихода/расхода исключены обе стороны —
// и отменённая операция, и сама отмена: вместе они дают ноль, и показывать их
// внутри оборота значит врать про оборот.
function renderTotals() {
    const el = document.getElementById('ddsTotals');
    if (!el) return;
    const f = filterValues();
    const acc = f.account ? FinUtils.refs.accounts.find(a => a.account_id === f.account) : null;
    const chips = [];

    if (acc) {
        chips.push(chip(
            acc.kind === 'custodial' ? t('fin_dept_on_hand') : t('fin_balance'),
            FinUtils.fmtMoney(acc.balance, acc.currency_code),
            Number(acc.balance) < 0 ? 'text-error' : ''));
    }

    for (const [c, v] of Object.entries(totalsAcc || {})) {
        chips.push(chip(t('fin_income'), FinUtils.fmtMoney(v.inc, c), 'text-success'));
        chips.push(chip(t('fin_expense'), FinUtils.fmtMoney(v.exp, c), 'text-error'));
        if (v.rev) chips.push(chip(t('fin_totals_reversed'), FinUtils.fmtMoney(v.rev, c), 'opacity-60'));
    }

    if (chatWaiting) {
        const sums = Object.entries(chatWaiting.byCurrency)
            .map(([c, s]) => FinUtils.fmtMoney(s, c)).join(' · ');
        chips.push(`<a href="inbox.html?tab=chat_drafts"
            class="px-3 py-2 rounded-lg bg-warning/10 border border-warning/40 hover:bg-warning/20">
            <div class="text-xs opacity-70">${t('fin_chat_waiting')}</div>
            <div class="font-mono font-semibold">${chatWaiting.count} · ${sums}</div>
        </a>`);
    }

    if (!chips.length) { el.innerHTML = ''; return; }
    el.innerHTML = `<div class="flex flex-wrap gap-2 items-stretch text-sm">${chips.join('')}</div>`;
}

// Перевод и трата, сделанные одним действием («выдано … и сразу потрачено»), — рядом.
// Список от новых к старым, поэтому трата со значком ↳ сверху, перевод под ней:
// снизу вверх читается «сначала передал, потом потратил» (ВГ 25.10.2026, как на странице «Счёт»).
// Пары из чата — по заявке (fin_operation_groups); пары из формы «перевод + сразу потрачено»
// связи не имеют — узнаём соседние строки с той же датой и тем же комментарием.
async function pairTransfers(list) {
    const ids = [...new Set(list.map(x => x.operation_id))];
    const { data } = ids.length ? await Layout.db.rpc('fin_operation_groups', { p_operation_ids: ids }) : { data: [] };
    const gidOf = new Map((data || []).map(g => [g.operation_id, g.group_id]));
    const norm = x => (x || '').trim();
    for (let i = 0; i + 1 < list.length; i++) {
        const a = list[i], b = list[i + 1];
        if (gidOf.has(a.operation_id) || gidOf.has(b.operation_id)) continue;
        if ([a.type, b.type].sort().join() === 'expense,transfer' && a.occurred_on === b.occurred_on && norm(a.comment) === norm(b.comment)) {
            gidOf.set(a.operation_id, `m${a.operation_id}`); gidOf.set(b.operation_id, `m${a.operation_id}`); i++;
        }
    }
    const members = new Map();
    list.forEach(x => { const g = gidOf.get(x.operation_id); if (g) (members.get(g) || members.set(g, []).get(g)).push(x); });
    const out = [], placed = new Set();
    for (const x of list) {
        const g = gidOf.get(x.operation_id);
        if (!g || members.get(g).length < 2) { out.push(x); continue; }
        if (placed.has(g)) continue;
        placed.add(g);
        const m = members.get(g).sort((a, b) => (a.type === 'transfer' ? 1 : 0) - (b.type === 'transfer' ? 1 : 0));
        m.forEach((r, i) => { r._paired = i < m.length - 1; });
        out.push(...m);
    }
    return out;
}
const pairMark = x => x._paired ? `<span class="opacity-50" title="${e(t('dacc_paired_hint'))}">↳ </span>` : '';

async function loadTable(append = false) {
    if (window.MoneyFlow?.active) return MoneyFlow.reload();   // новый вид: те же формы, свой показ
    const f = filterValues();
    syncFiltersToUrl();
    const head = document.getElementById('ddsHead');
    const body = document.getElementById('ddsBody');
    if (!append) {
        listOffset = 0;
        shownCount = 0;
        totalsAcc = {};
        // Непроведённые заявки считаем по департаменту выбранного счёта
        const selAcc = f.account ? FinUtils.refs.accounts.find(a => a.account_id === f.account) : null;
        await loadChatWaiting(selAcc?.department_id || null);
        body.innerHTML = `<tr><td colspan="8" class="text-center py-8"><span class="loading loading-spinner loading-md"></span></td></tr>`;
    }
    const amt = f.q && /^\d+(\.\d+)?$/.test(f.q) ? Number(f.q) : null;

    // Режим проводок: выбран счёт, статья ИЛИ объект (deep-link из аналитики)
    if (f.account || f.category || f.object) {
        const showRunning = !!f.account;   // running balance осмыслен только для одного счёта
        head.innerHTML = `<tr>
            <th class="fin-chev-cell"></th>
            <th>${t('fin_occurred_on')}</th>
            <th>${t('fin_kind')}</th>
            <th>${t('fin_category')}</th>
            <th>${showRunning ? t('fin_retreat_object') : t('fin_account')}</th>
            <th>${t('fin_comment')}</th>
            <th class="text-right">${t('fin_amount')}</th>
            ${showRunning ? `<th class="text-right">${t('fin_running_balance')}</th>` : ''}
            <th>${t('fin_status')}</th></tr>`;

        let q = Layout.db.from('fin_v_account_ledger').select('*')
            .order('ledger_seq', { ascending: false })
            .range(listOffset, listOffset + PAGE - 1);
        if (f.account) q = q.eq('account_id', f.account);
        if (f.category) q = q.eq('category_id', f.category);
        if (f.cafePoint) q = q.eq('cafe_point', f.cafePoint);
        if (f.object) q = q.eq('object_id', f.object);
        if (f.type) q = q.eq('type', f.type);
        if (f.approval) q = q.eq('approval', f.approval);
        if (f.from) q = q.gte('occurred_on', f.from);
        if (f.to) q = q.lte('occurred_on', f.to);
        if (amt !== null) q = q.or(`comment.ilike.%${f.q}%,reason.ilike.%${f.q}%,note.ilike.%${f.q}%,signed_amount.eq.${amt},signed_amount.eq.${-amt}`);
        else if (f.q) q = q.or(`comment.ilike.%${f.q}%,reason.ilike.%${f.q}%,note.ilike.%${f.q}%`);
        const { data: raw, error } = await q;
        if (error) { Layout.handleError(error, 'ДДС'); return; }
        if (!raw.length && !append) {
            body.innerHTML = `<tr><td colspan="8" class="text-center py-6 opacity-60">${t('fin_no_operations')}</td></tr>`;
            renderPager(false); renderTotals(); return;
        }
        const data = await pairTransfers(raw);
        for (const p of data) {
            const c = (totalsAcc[p.currency_code] = totalsAcc[p.currency_code] || { inc: 0, exp: 0, rev: 0 });
            const v = Number(p.signed_amount);
            // Отменённая операция и её сторно — обе в «Сторнировано»: в обороте
            // они дают ноль, а внутри прихода/расхода искажали бы обе цифры.
            if (p.is_reversed || p.type === 'reversal') c.rev += Math.abs(v);
            else if (v >= 0) c.inc += v;
            else c.exp += -v;
        }
        // Кэш операций нужен и здесь: без него в развороте пропадала кнопка
        // «Сторнировать» — казалось, что у старых операций истёк срок правки,
        // хотя дело было в режиме просмотра (ВГ, 03.09)
        opsById = { ...opsById, ...Object.fromEntries(data.map(p => [p.operation_id, {
            operation_id: p.operation_id, type: p.type, is_reversed: p.is_reversed,
            approval: p.approval, occurred_on: p.occurred_on, comment: p.comment,
            reason: p.reason, created_at: p.created_at, payer_name: p.participant_name
        }])) };
        // Колонок в этом режиме больше на шеврон и на «остаток после» при выбранном счёте
        const колонок = showRunning ? 9 : 8;
        // Ключ строки — проводка, а не операция: одна операция может дать по счёту
        // несколько строк, и общий id развернул бы не ту.
        const html = data.map(p => `
            <tr class="cursor-pointer hover:bg-base-200 ${p.is_reversed ? 'opacity-60' : ''}"
                data-op="${p.operation_id}" data-key="p${p.posting_id}" tabindex="0">
                <td class="fin-chev-cell"><span class="fin-chev"></span></td>
                <td class="whitespace-nowrap">${DateUtils.formatShort(DateUtils.parseDate(p.occurred_on))}</td>
                <td>${pairMark(p)}${e(FinUtils.typeLabel(p.type))}${
                    // Вторая сторона операции: в режиме одного счёта её не было
                    // видно вовсе — уходило 50 000, а куда, journal не говорил.
                    // Стрелка показывает направление относительно этого счёта.
                    p.contra_account
                        ? ` <span class="opacity-70 whitespace-nowrap">${p.direction === 'out' ? '→' : '←'} ${e(p.contra_account)}</span>`
                        : ''}${badges(p)}</td>
                <td>${e(categoryLabel(p) || '—')}</td>
                <td>${e(showRunning ? (p.object_name || '') : (p.account_name || ''))}</td>
                <td class="max-w-xs truncate opacity-70">${e(commentOf(p))}</td>
                <td class="text-right font-mono ${Number(p.signed_amount) < 0 ? 'text-error' : 'text-success'}">${FinUtils.fmtMoney(p.signed_amount, p.currency_code)}</td>
                ${showRunning ? `<td class="text-right font-mono">${FinUtils.fmtMoney(p.running_balance, p.currency_code)}</td>` : ''}
                <td>${FinUtils.approvalBadge(p.approval)}</td>
            </tr>
            <tr class="hidden fin-det" id="det-p${p.posting_id}"><td colspan="${колонок}" class="p-0"></td></tr>
        `).join('');
        if (append) body.insertAdjacentHTML('beforeend', html); else body.innerHTML = html;
        listOffset += data.length;
        shownCount += data.length;
        renderPager(data.length === PAGE);
        renderTotals();
    } else {
        // Общая лента: по created_at DESC (ledger_seq разных счетов не сравнимы), без итога (мультивалюта)
        // Колонка счетов добавлена 26.07.2026: без неё в общей ленте не видно,
        // откуда ушли деньги, — счёт открывался только разворотом строки.
        head.innerHTML = `<tr>
            <th class="fin-chev-cell"></th>
            <th>${t('fin_occurred_on')}</th>
            <th>${t('fin_kind')}</th>
            <th>${t('fin_account')}</th>
            <th>${t('fin_retreat_object')}</th>
            <th class="text-right">${t('fin_amount')}</th>
            <th>${t('fin_comment')}</th>
            <th>${t('fin_status')}</th></tr>`;

        // Сторно и новая операция, проведённые вместе, имеют одно время — сторно ставим
        // ниже (в перечне типов оно после прихода/расхода): читается «сторно, потом приход» (ВГ, 18.10)
        let q = Layout.db.from('fin_v_operations').select('*')
            .order('created_at', { ascending: false })
            .order('type')
            .range(listOffset, listOffset + PAGE - 1);
        if (f.type) q = q.eq('type', f.type);
        if (f.approval) q = q.eq('approval', f.approval);
        if (f.from) q = q.gte('occurred_on', f.from);
        if (f.to) q = q.lte('occurred_on', f.to);
        if (f.q) q = q.or(`comment.ilike.%${f.q}%,reason.ilike.%${f.q}%,payer_name.ilike.%${f.q}%`);
        const { data: raw, error } = await q;
        if (error) { Layout.handleError(error, 'ДДС'); return; }
        if (!raw.length && !append) {
            body.innerHTML = `<tr><td colspan="8" class="text-center py-6 opacity-60">${t('fin_no_operations')}</td></tr>`;
            renderPager(false); renderTotals(); return;
        }
        const data = await pairTransfers(raw);
        opsById = append ? { ...opsById, ...Object.fromEntries(data.map(op => [op.operation_id, op])) }
                         : Object.fromEntries(data.map(op => [op.operation_id, op]));
        const html = data.map(op => `
            <tr class="cursor-pointer hover:bg-base-200 ${op.is_reversed ? 'opacity-60' : ''}" data-op="${op.operation_id}" data-key="${op.operation_id}" tabindex="0">
                <td class="fin-chev-cell"><span class="fin-chev"></span></td>
                <td class="whitespace-nowrap">${DateUtils.formatShort(DateUtils.parseDate(op.occurred_on))}</td>
                <td>${pairMark(op)}${e(FinUtils.typeLabel(op.type))}${badges(op)}</td>
                <td class="whitespace-nowrap">${e(op.accounts || '—')}</td>
                <td class="whitespace-nowrap ${op.objects ? '' : 'fin-dim'}">${e(op.objects || '—')}</td>
                <td class="text-right font-mono whitespace-nowrap">${FinUtils.fmtAmountsByCurrencyColored(op.amounts_by_currency)}</td>
                <td class="max-w-xs truncate fin-dim">${e([op.payer_name, commentOf(op)].filter(Boolean).join(' · '))}</td>
                <td>${FinUtils.approvalBadge(op.approval)}</td>
            </tr>
            <tr class="hidden fin-det" id="det-${op.operation_id}"><td colspan="8" class="p-0"></td></tr>
        `).join('');
        if (append) body.insertAdjacentHTML('beforeend', html); else body.innerHTML = html;
        listOffset += data.length;
        shownCount += data.length;
        renderPager(data.length === PAGE);
        renderTotals();
        applyHighlight();
    }
}

// Разворот операции в проводки
// ключ — id строки разворота: в общей ленте это операция, в режиме счёта — проводка
async function toggleDetails(opId, ключ = opId) {
    const row = document.getElementById('det-' + ключ);
    if (!row) return;
    // Подсветка: родительская строка + панель читаются как единый блок
    const parent = document.querySelector(`tr[data-key="${ключ}"]`) || document.querySelector(`tr[data-op="${opId}"]`);
    if (!row.classList.contains('hidden')) {
        row.classList.add('hidden');
        row.classList.remove('is-open');
        parent?.classList.remove('is-open');
        return;
    }
    row.classList.remove('hidden');
    row.classList.add('is-open');
    parent?.classList.add('is-open');
    const cell = row.firstElementChild;
    cell.innerHTML = `<div class="fin-panel"><div class="p-3"><span class="loading loading-spinner loading-sm"></span></div></div>`;
    const [{ data }, { data: atts }] = await Promise.all([
        Layout.db.from('fin_v_account_ledger').select('*').eq('operation_id', opId).order('ledger_seq'),
        Layout.db.from('fin_v_attachments').select('*').eq('parent_type', 'operation').eq('parent_id', opId)
    ]);
    postingsById = { ...postingsById, ...Object.fromEntries((data || []).map(p => [p.posting_id, p])) };
    const op = opsById[opId];
    const canEdit = window.hasPermission?.('fin_admin') && op && !op.is_reversed
        && !['reversal', 'refund', 'transfer', 'opening', 'reconciliation_adjustment'].includes(op.type);
    // Проводка = счёт, метки аналитики, сумма в общей колонке справа, правка.
    // Суммы выровнены по вертикали: у перевода сразу видно, что −961 гасится +961.
    const тег = txt => `<span class="fin-tag">${e(txt)}</span>`;
    // Пояснение — первое, что нужно человеку в развороте: статья говорит «Оборудование»,
    // а что именно купили, знает только комментарий. В строке он обрезан по ширине,
    // поэтому здесь показываем целиком (ВГ, 07.08).
    const пояснение = op ? [op.payer_name, commentOf(op)].filter(Boolean).join(' · ') : '';
    cell.innerHTML = `<div class="fin-panel">`
        + (пояснение ? `<div class="fin-panel-head">${e(пояснение)}</div>` : '')
        + `<div class="fin-postings">` + (data || []).map(p => `
        <div class="fin-posting">
            <span class="fin-posting-acc">${счётВПереводе(p, op)}</span>
            <span class="fin-tags">
                ${p.category_name ? тег(p.category_name) : ''}
                ${p.cafe_point ? тег(CAFE_POINTS[p.cafe_point]) : ''}
                ${p.note ? тег(p.note) : ''}
                ${p.cost_center_name ? тег(p.cost_center_name) : ''}
                ${p.object_name ? тег(p.object_name) : ''}
                ${p.participant_name ? тег(p.participant_name) : ''}
                ${p.contractor_name ? тег(p.contractor_name) : ''}
                ${p.payment_channel ? тег(FinUtils.channelLabel(p.payment_channel)) : ''}
            </span>
            ${canEdit ? `<button class="btn btn-ghost btn-xs btn-square fin-edit" onclick="FinDds.openAnalytics('${p.posting_id}')"
                    aria-label="${t('fin_edit_analytics')}" title="${t('fin_edit_analytics')}">
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="w-3.5 h-3.5"><path stroke-linecap="round" stroke-linejoin="round" d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L6.832 19.82a4.5 4.5 0 01-1.897 1.13l-2.685.8.8-2.685a4.5 4.5 0 011.13-1.897L16.863 4.487z"/></svg>
            </button>` : '<span></span>'}
            <span class="fin-posting-sum ${Number(p.signed_amount) < 0 ? 'text-error' : 'text-success'}">${FinUtils.fmtMoney(p.signed_amount, p.currency_code)}${
                p.amount_base !== null && p.currency_code !== 'INR'
                    ? `<br><span class="fin-author">₹ ${Number(p.amount_base).toLocaleString('ru-RU')}</span>` : ''}</span>
        </div>`).join('') + `</div>`
        + (atts?.length ? `<div class="px-3 pb-2">${FinUtils.attachmentsHtml(atts)}</div>` : '')
        + `<div class="fin-panel-foot">
            <span class="fin-author" id="author-${opId}"></span>
            <span class="fin-acts">`
        + (window.hasPermission?.('fin_admin') ? `<label class="btn btn-ghost btn-xs gap-1">
            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="w-3 h-3"><path stroke-linecap="round" stroke-linejoin="round" d="M18.375 12.739l-7.693 7.693a4.5 4.5 0 01-6.364-6.364l10.94-10.94A3 3 0 1119.5 7.372L8.552 18.32m.009-.01l-.01.01m5.699-9.941l-7.81 7.81a1.5 1.5 0 002.112 2.13"/></svg>
            ${t('fin_attach_file')}<input type="file" class="hidden" accept="image/jpeg,image/png,image/webp,application/pdf" onchange="FinDds.attachFile(this, '${opId}')">
        </label>${['expense', 'income', 'donation'].includes(op?.type) && !op?.is_reversed ? `<button class="btn btn-ghost btn-xs gap-1" onclick="FinDds.repeatOperation('${opId}')">
            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="w-3 h-3"><path stroke-linecap="round" stroke-linejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99"/></svg>
            ${t('fin_repeat')}</button>` : ''}` : '')
        + laborMonthButtonHtml(op, data) + reversalButtonHtml(opId) + `</span></div></div>`;

    // автор операции (2.8) — резолвим имя по created_by
    if (op?.created_by) {
        authorName(op.created_by).then(name => {
            const el = document.getElementById('author-' + opId);
            if (el && name) el.textContent = `${t('fin_created_by')}: ${name}`;
        });
    }
}

// В развороте перевода второй счёт — ссылка на его выписку до даты перевода:
// видно, откуда пришли деньги (напр. перенос 864 700 ₹ с «Гест-хауса» 19.10) (ВГ, 21.11)
function счётВПереводе(p, op) {
    const текущий = filterValues().account;
    if (op?.type !== 'transfer' || !p.account_id || p.account_id === текущий) return e(p.account_name);
    const url = `dds.html?account=${encodeURIComponent(p.account_id)}&to=${encodeURIComponent(op.occurred_on)}`;
    // Подчёркнута сразу: с link-hover ссылку не было видно (ВГ, 21.11)
    return `<a class="link link-primary" href="${url}" title="${e(t('fin_open_ledger'))}">${e(p.account_name)}</a>`;
}

// Резолвер имени автора по auth user_id (с кэшем)
const authorCache = {};
async function authorName(userId) {
    if (!userId) return '';
    if (userId in authorCache) return authorCache[userId];
    const { data } = await Layout.db.from('vaishnavas')
        .select('spiritual_name, first_name, last_name').eq('user_id', userId).limit(1);
    const v = data?.[0];
    authorCache[userId] = v ? (v.spiritual_name || `${v.first_name || ''} ${v.last_name || ''}`.trim()) : '';
    return authorCache[userId];
}

// «Повторить» (2.4): открыть форму расхода/прихода, предзаполненную по образцу операции
async function repeatOperation(opId) {
    const op = opsById[opId];
    if (!op) return;
    const { data } = await Layout.db.from('fin_v_account_ledger').select('*').eq('operation_id', opId).order('ledger_seq');
    if (op.type === 'expense') {
        openExpense();
        document.getElementById('expComment').value = op.comment || '';
        const rows = (data || []).filter(p => Number(p.signed_amount) < 0);
        document.getElementById('expRows').innerHTML = rows.map((_, i) => expenseRowHtml(i)).join('') || expenseRowHtml(0);
        [...document.querySelectorAll('#expRows .exp-row')].forEach((row, i) => {
            const p = rows[i]; if (!p) return;
            setSel(row.querySelector('.exp-account'), p.account_id);
            row.querySelector('.exp-amount').value = Math.abs(Number(p.signed_amount));
            setSel(row.querySelector('.exp-category'), p.category_id);
            setSel(row.querySelector('.exp-cc'), p.cost_center_id || '');
            setSel(row.querySelector('.exp-object'), p.object_id || '');
            setSel(row.querySelector('.exp-contractor'), p.contractor_id || '');
            row.querySelector('.exp-channel').value = каналСчёта(p.account_id);
        });
        updateExpenseRecap();
        syncExpensePay();
        syncExpenseRefund();
    } else {
        // приход / пожертвование — одна нога прихода
        let ins = (data || []).filter(x => Number(x.signed_amount) > 0);
        // «Касса Магазин» с частью «Мурти»: мурти — в своё поле, сумма — к строке магазина того же счёта
        const shopId = categoryByCode('shop_cash')?.id, murtiId = categoryByCode('murti')?.id;
        const murtiRow = ins.some(x => x.category_id === shopId) && ins.find(x => x.category_id === murtiId);
        if (murtiRow) {
            ins = ins.filter(x => x !== murtiRow).map(x => ({ ...x }));
            const same = ins.find(x => x.account_id === murtiRow.account_id) || ins[0];
            same.signed_amount = Number(same.signed_amount) + Number(murtiRow.signed_amount);
            ins = [same, ...ins.filter(x => x !== same)];
        }
        const p = ins[0] || data?.[0];
        openIncome();
        document.getElementById('incIsDonation').checked = op.type === 'donation';
        updateIncomeCategoryList();
        document.getElementById('incComment').value = op.comment || '';
        if (p) {
            setSel(document.getElementById('incAccount'), p.account_id);
            document.getElementById('incAmount').value = Math.abs(Number(p.signed_amount));
            setSel(document.getElementById('incCategory'), p.category_id);
            FinUtils.setObjectValue(document.getElementById('incObject'), p.object_id);
            document.getElementById('incChannel').value = каналСчёта(p.account_id);
        }
        if (p && isCafeIncome()) {
            // «Касса кафе» повторяется по точкам; у старого прихода без разбивки поля пустые — делит казначей
            ins.filter(x => x.cafe_point).forEach(x => {
                const el = document.getElementById(x.cafe_point === 'self' ? 'incCafeSelf' : 'incCafeHall');
                el.value = (Number(el.value) || 0) + Math.abs(Number(x.signed_amount));
            });
            syncParticipantBlock();
        } else {
            // Приход, внесённый частями в разные кассы, повторяется со всеми частями
            ins.slice(1).forEach(x => addIncomeRow({ account_id: x.account_id, amount: Math.abs(Number(x.signed_amount)) }));
            if (murtiRow) {
                document.getElementById('incShopMurti').value = Math.abs(Number(murtiRow.signed_amount));
                document.getElementById('incShopMurtiNote').value = murtiRow.note || '';
            }
            if (isShopIncome()) document.getElementById('incShopNote').value = p?.note || '';
            syncShopBlock();
        }
        updateIncomeRecap();
    }
}

function setSel(sel, val) { if (sel && [...sel.options].some(o => o.value === val)) sel.value = val; }

// Прикрепить файл из разворота
async function attachFile(input, opId) {
    const file = input.files?.[0];
    if (!file) return;
    input.disabled = true;
    const res = await FinUtils.uploadAndAttach(file, opId);
    input.disabled = false;
    input.value = '';
    if (FinUtils.handleResult(res)) {
        if (window.MoneyFlow?.active) return MoneyFlow.reload();
        // В режиме счёта разворот привязан к проводке — ключ берём с самой строки
        const ключ = document.querySelector(`tr[data-op="${opId}"]`)?.dataset.key || opId;
        const row = document.getElementById('det-' + ключ);
        if (row) { row.classList.add('hidden'); toggleDetails(opId, ключ); }
    }
}

// ==================== ПРАВКА АНАЛИТИКИ ====================
let postingsById = {};

function openAnalytics(postingId) {
    const p = postingsById[postingId];
    if (!p) return;
    document.getElementById('anPostingId').value = postingId;
    document.getElementById('anHash').value = p.analytics_hash;
    document.getElementById('anInfo').textContent =
        `${p.account_name} · ${FinUtils.fmtMoney(p.signed_amount, p.currency_code)}`;
    document.getElementById('anCategory').innerHTML = FinUtils.categoryOptions(p.direction, p.category_id);
    document.getElementById('anCc').innerHTML = FinUtils.costCenterOptions(p.cost_center_id);
    document.getElementById('anObject').innerHTML = FinUtils.objectOptions(p.object_id);
    document.getElementById('anContractor').innerHTML = FinUtils.contractorOptions(p.contractor_id);
    document.getElementById('anReason').value = '';
    document.getElementById('analyticsModal').showModal();
}

async function submitAnalytics(ev) {
    ev.preventDefault();
    const p = postingsById[document.getElementById('anPostingId').value];
    const объект = document.getElementById('anObject');
    if (объект.value !== (p.object_id || '') && !await FinUtils.checkFutureObject([объект], p.occurred_on)) return;
    const res = await FinUtils.rpc('fin_update_posting_analytics', {
        posting_id: p.posting_id,
        expected_analytics_hash: document.getElementById('anHash').value,
        target: {
            category_id: document.getElementById('anCategory').value,
            cost_center_id: document.getElementById('anCc').value || null,
            object_id: document.getElementById('anObject').value || null,
            participant_id: p.participant_id || null,
            participant_balance_kind: p.participant_balance_kind || null,
            contractor_id: document.getElementById('anContractor').value || null
        },
        reason: document.getElementById('anReason').value || null,
        audit_request_id: FinUtils.newRequestId()
    });
    if (FinUtils.handleResult(res)) {
        document.getElementById('analyticsModal').close();
        await loadTable();
    }
}

// ==================== МЕСЯЦ РАЗОВОЙ ОПЛАТЫ ТРУДА (мигр. 834) ====================
// У расхода «Оплата труда» вне ведомости месяц — в комментарии «… — за ноябрь 2026»;
// по нему «Итоги» относят выплату к месяцу. Меняется без сторно, пишется в журнал.
const LABOR_MONTH_RE = /\s*—?\s*за\s+(январь|февраль|март|апрель|май|июнь|июль|август|сентябрь|октябрь|ноябрь|декабрь)\s+(\d{4})\s*$/i;
const RU_MONTHS = ['январь','февраль','март','апрель','май','июнь','июль','август','сентябрь','октябрь','ноябрь','декабрь'];

function laborMonthButtonHtml(op, postings) {
    if (!window.hasPermission?.('fin_admin') || !op || op.type !== 'expense' || op.is_reversed) return '';
    if (!postings?.length || !postings.every(p => p.category_name === 'Оплата труда')) return '';
    return `<button class="btn btn-ghost btn-xs gap-1" onclick="FinDds.openLaborMonth('${op.operation_id}')">
        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="w-3 h-3"><path stroke-linecap="round" stroke-linejoin="round" d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 012.25-2.25h13.5A2.25 2.25 0 0121 7.5v11.25m-18 0A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75m-18 0v-7.5A2.25 2.25 0 015.25 9h13.5A2.25 2.25 0 0121 11.25v7.5"/></svg>
        Месяц</button>`;
}

function openLaborMonth(opId) {
    const op = opsById[opId];
    if (!op) return;
    const comment = op.comment || '';
    const m = comment.match(LABOR_MONTH_RE);
    const current = m ? `${m[2]}-${String(RU_MONTHS.indexOf(m[1].toLowerCase()) + 1).padStart(2, '0')}` : op.occurred_on.slice(0, 7);
    document.getElementById('lmOpId').value = opId;
    document.getElementById('lmInfo').textContent =
        `${DateUtils.formatShort(DateUtils.parseDate(op.occurred_on))} · ${m ? 'сейчас: за ' + m[1].toLowerCase() + ' ' + m[2] : 'месяц не указан — считается по дате'}`;
    document.getElementById('lmComment').value = m ? comment.replace(LABOR_MONTH_RE, '') : comment;
    document.getElementById('lmMonth').innerHTML = monthOptionsHtml(laborMonthKeys(op.occurred_on), current);
    document.getElementById('laborMonthModal').showModal();
}

async function submitLaborMonth(ev) {
    ev.preventDefault();
    const res = await FinUtils.rpc('fin_set_labor_month', {
        operation_id: document.getElementById('lmOpId').value,
        comment: document.getElementById('lmComment').value || null,
        period: `${document.getElementById('lmMonth').value}-01`
    });
    if (FinUtils.handleResult(res)) {
        document.getElementById('laborMonthModal').close();
        await loadTable();
    }
}

// ==================== СТОРНО ====================
function reversalButtonHtml(opId) {
    const op = opsById[opId];
    if (!op || op.is_reversed || op.type === 'reversal') return '';
    if (!window.hasPermission?.('fin_admin')) return '';
    // Платёж участника можно ещё и перераспределить — не отменяя деньги
    const realloc = op.type === 'payment'
        ? `<button class="btn btn-ghost btn-xs gap-1" onclick="FinDds.openRealloc('${opId}')">
            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="w-3 h-3"><path stroke-linecap="round" stroke-linejoin="round" d="M7.5 21L3 16.5m0 0L7.5 12M3 16.5h13.5a4.5 4.5 0 000-9H15M16.5 3L21 7.5"/></svg>
            ${t('fin_realloc_action')}</button>`
        : '';
    // Без обёртки: кнопки встают в общий ряд действий в подвале панели
    return `<button class="btn btn-ghost btn-xs gap-1 text-error" onclick="FinDds.openReversal('${opId}')">
        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="w-3 h-3"><path stroke-linecap="round" stroke-linejoin="round" d="M9 15L3 9m0 0l6-6M3 9h12a6 6 0 010 12h-3"/></svg>
        ${t('fin_reverse')}</button>${realloc}`;
}

// ==================== ПЕРЕРАСПРЕДЕЛЕНИЕ ПЛАТЕЖА ====================
// Деньги принёс один, а закрывать надо долги нескольких. Сумма платежа неизменна
// («в рамках имеющейся суммы» — условие ВГ): в журнале это сторно плюс новый платёж,
// но для казначея — одна операция с одной причиной.
let raCurrency = 'INR';
let raTotal = 0;

function openRealloc(opId) {
    const op = opsById[opId];
    if (!op) return;
    requestIds.realloc = requestIds.realloc || FinUtils.newRequestId();
    document.getElementById('raOpId').value = opId;

    // Строки этого платежа уже загружены при развороте операции
    const rows = Object.values(postingsById).filter(p => p.operation_id === opId);
    raCurrency = rows[0]?.currency_code || 'INR';
    raTotal = rows.reduce((s, p) => s + Math.abs(Number(p.amount)), 0);

    document.getElementById('raInfo').textContent =
        `${DateUtils.formatShort(DateUtils.parseDate(op.occurred_on))} · ${FinUtils.fmtMoney(raTotal, raCurrency)}`;
    document.getElementById('raReason').value = '';
    document.getElementById('raRows').innerHTML = '';
    // Предзаполняем текущим распределением — казначею останется его поправить
    rows.forEach(p => addReallocRow({
        participant_id: p.participant_id, name: p.participant_name,
        kind: p.participant_balance_kind, amount: Math.abs(Number(p.amount))
    }));
    if (!rows.length) addReallocRow();
    document.getElementById('reallocModal').showModal();
}

function addReallocRow(preset) {
    const row = document.createElement('div');
    row.className = 'grid grid-cols-[1fr_auto_auto_auto] gap-1 items-center';
    row.dataset.raRow = '1';
    row.innerHTML = `
        <div class="form-control">
            <input type="text" class="input input-bordered input-xs" data-ra-search autocomplete="off"
                   placeholder="${e(t('fin_participant'))}" value="${e(preset?.name || '')}">
            <input type="hidden" data-ra-id value="${e(preset?.participant_id || '')}">
        </div>
        <select class="select select-bordered select-xs" data-ra-kind>
            ${PAY_KINDS.map(k => `<option value="${k}" ${preset?.kind === k ? 'selected' : ''}>${e(t('fin_block_' + k))}</option>`).join('')}
        </select>
        <input type="number" step="0.01" min="0.01" class="input input-bordered input-xs w-24" data-ra-amount
               value="${preset?.amount ?? ''}">
        <button type="button" class="btn btn-ghost btn-xs text-error" data-ra-remove aria-label="${e(t('delete'))}">✕</button>`;

    document.getElementById('raRows').appendChild(row);
    FinUtils.attachPersonSearch(row.querySelector('[data-ra-search]'), row.querySelector('[data-ra-id]'));
    row.querySelector('[data-ra-amount]').addEventListener('input', updateReallocRecap);
    row.querySelector('[data-ra-remove]').addEventListener('click', () => { row.remove(); updateReallocRecap(); });
    updateReallocRecap();
}

function reallocRows() {
    return [...document.querySelectorAll('[data-ra-row]')].map(r => ({
        participant_id: r.querySelector('[data-ra-id]').value,
        participant_balance_kind: r.querySelector('[data-ra-kind]').value,
        amount: Number(r.querySelector('[data-ra-amount]').value) || 0,
    }));
}

function updateReallocRecap() {
    const box = document.getElementById('raRecap');
    if (!box) return;
    const sum = reallocRows().reduce((s, r) => s + r.amount, 0);
    const diff = Math.round((raTotal - sum) * 100) / 100;
    if (diff === 0) {
        box.className = 'text-xs mt-1 text-success';
        box.textContent = t('fin_split_ok');
    } else {
        box.className = 'text-xs mt-1 text-error';
        box.textContent = `${t('fin_split_left')}: ${FinUtils.fmtMoney(diff, raCurrency)}`;
    }
}

async function submitRealloc(ev) {
    ev.preventDefault();
    const rows = reallocRows();
    if (rows.some(r => !r.participant_id)) { Layout.showNotification(t('fin_participant_required'), 'error'); return; }
    if (rows.some(r => r.amount <= 0))     { Layout.showNotification(t('fin_split_amount_required'), 'error'); return; }

    const res = await FinUtils.rpc('fin_reallocate_payment', {
        request_id: requestIds.realloc,
        operation_id: document.getElementById('raOpId').value,
        reason: document.getElementById('raReason').value,
        rows
    });
    if (FinUtils.handleResult(res)) {
        requestIds.realloc = null;
        document.getElementById('reallocModal').close();
        await FinUtils.reloadAccounts();
        await loadTable();
    }
}

function openReversal(opId) {
    const op = opsById[opId];
    if (!op) return;
    requestIds.reversal = requestIds.reversal || FinUtils.newRequestId();
    document.getElementById('revOpId').value = opId;
    document.getElementById('revInfo').textContent =
        `${FinUtils.typeLabel(op.type)} · ${DateUtils.formatShort(DateUtils.parseDate(op.occurred_on))} · ${FinUtils.fmtAmountsByCurrency(op.amounts_by_currency)}`;
    document.getElementById('revReason').value = '';
    document.getElementById('revNewDate').checked = false;
    document.getElementById('revDate').value = FinUtils.todayISO();
    document.getElementById('revDateWrap').classList.add('hidden');
    document.getElementById('reversalModal').showModal();
}

async function submitReversal(ev) {
    ev.preventDefault();
    const newDate = document.getElementById('revNewDate').checked;
    const res = await FinUtils.rpc('fin_create_reversal', {
        request_id: requestIds.reversal,
        original_operation_id: document.getElementById('revOpId').value,
        occurred_on_policy: newDate ? 'actual_reverse_date' : 'same_as_original',
        occurred_on: newDate ? document.getElementById('revDate').value : null,
        reason: document.getElementById('revReason').value
    });
    if (FinUtils.handleResult(res)) {
        requestIds.reversal = null;
        document.getElementById('reversalModal').close();
        await FinUtils.reloadAccounts();
        await loadTable();
    }
}

// Приоритет счетов по каналу (ВГ, 24.08 — как в карточке приёма оплаты):
// наличные — кассы первыми, безнал — счета по выпискам; внутри — рупиевый счёт
// первым, он же по умолчанию (рупия — валюта учёта, «Касса ($)» по алфавиту
// оказывалась выше и провоцировала ошибку)
function счетаПоКаналу(канал, selectedId, filter) {
    const наличные = (канал || 'cash') === 'cash';
    return FinUtils.accountOptions(selectedId, filter,
        // Рупия первой — уже порядком валют в FinUtils.sortAccounts; отдельный
        // вес за INR перемешивал подотчётных (15.10)
        a => ((a.reconciliation_mode === 'cash_count') === наличные ? 1 : 0));
}

// ==================== ФОРМА: РАСХОД ====================
function expenseRowHtml(idx) {
    // Канал строки — по счёту, выбранному по умолчанию (первому в списке)
    const счета = счетаПоКаналу('cash');
    const первыйСчёт = (счета.match(/value="([^"]*)"/) || [])[1];
    return `
    <div class="border border-base-300 rounded-lg p-3 mb-2 exp-row" data-idx="${idx}" data-object-auto="1">
        <div class="grid grid-cols-2 md:grid-cols-3 gap-2">
            <div class="form-control">
                <label class="label py-0"><span class="label-text text-xs">${t('fin_account')}</span></label>
                <select class="select select-bordered select-sm exp-account" required>${счета}</select>
            </div>
            <div class="form-control">
                <label class="label py-0"><span class="label-text text-xs">${t('fin_amount')}</span></label>
                <input type="number" data-cash-calc class="input input-bordered input-sm exp-amount" min="0.01" step="0.01" required>
            </div>
            <div class="form-control">
                <label class="label py-0"><span class="label-text text-xs">${t('fin_category')}</span></label>
                <select class="select select-bordered select-sm exp-category" required>${FinUtils.categoryOptions('out', null, true, true)}</select>
            </div>
            <div class="form-control">
                <label class="label py-0"><span class="label-text text-xs">${t('fin_cost_center')}</span></label>
                <select class="select select-bordered select-sm exp-cc">${FinUtils.costCenterOptions()}</select>
            </div>
            <div class="form-control">
                <label class="label py-0"><span class="label-text text-xs">${t('fin_retreat_object')}</span></label>
                <select class="select select-bordered select-sm exp-object">${FinUtils.objectOptions()}</select>
            </div>
            <div class="form-control">
                <label class="label py-0"><span class="label-text text-xs">${t('fin_contractor')}</span></label>
                <select class="select select-bordered select-sm exp-contractor">${FinUtils.contractorOptions()}</select>
            </div>
            <div class="form-control">
                <label class="label py-0"><span class="label-text text-xs">${t('fin_channel')}</span></label>
                <select class="select select-bordered select-sm exp-channel">${каналыСписком(каналСчёта(первыйСчёт))}</select>
            </div>
            <div class="form-control hidden">
                <label class="label py-0"><span class="label-text text-xs">Чьи деньги</span></label>
                <select class="select select-bordered select-sm exp-holder"></select>
            </div>
        </div>
        <div class="exp-refund hidden text-sm bg-warning/20 rounded-lg p-3 mt-2">
            <p>Возврат и сдачу проводят от имени человека, тогда деньги уйдут из его ретрита и с его карточки. Выберите ретрит, откройте карточку человека и нажмите «Возврат», а для группы «Вернуть лишнее» в окне «Начислить группе».</p>
            <button type="button" class="btn btn-sm mt-2" data-exp-refund>Открыть участников ретрита</button>
        </div>
        ${idx > 0 ? `<button type="button" class="btn btn-ghost btn-sm text-error mt-1" aria-label="${t('fin_remove_row')}" onclick="this.closest('.exp-row').remove(); FinDds.updateRecap && FinDds.updateRecap()">${FinUtils.ICONS.x}</button>` : ''}
    </div>`;
}

function addExpenseRow() {
    expenseRowSeq++;
    document.getElementById('expRows').insertAdjacentHTML('beforeend', expenseRowHtml(expenseRowSeq));
    syncExpensePay();
    syncExpenseHolders();
}

// «Чьи деньги»: у департамента счёта больше одного держателя — выбираем, из чьих
// денег трата (как бот в чате). Иначе поле скрыто и расход ни на кого (ВГ 03.12.2026)
function syncExpenseHolders() {
    document.querySelectorAll('#expRows .exp-row').forEach(row => {
        const sel = row.querySelector('.exp-holder');
        const dept = FinUtils.refs.accounts.find(a => a.account_id === row.querySelector('.exp-account').value)?.department_id || '';
        const list = deptHolders?.[dept] || [];
        const show = list.length > 1;
        sel.closest('.form-control').classList.toggle('hidden', !show);
        sel.required = show;
        if (sel.dataset.dept === dept) return;
        sel.dataset.dept = dept;
        // Никого не отмечаем заранее — выбор осознанный
        sel.innerHTML = `<option value="">—</option>` + list.map(h => {
            const v = h.vaishnavas || {};
            const name = v.spiritual_name || `${v.first_name || ''} ${v.last_name || ''}`.trim();
            return `<option value="${h.vaishnava_id}">${e(name)}${h.nickname ? ` (${e(h.nickname)})` : ''}</option>`;
        }).join('') + (isFloatDept(dept) ? `<option value="${FLOAT_PICK}">Из сдачи (ни с кого)</option>` : '');
    });
}

function expenseHolderValue(row) {
    const sel = row.querySelector('.exp-holder');
    return sel.required && sel.value && sel.value !== FLOAT_PICK ? sel.value : null;
}

// Ретрит для трат кафе подсказываем по дате — счёт кафе выдаёт саму принадлежность
// (отдельного кост-центра «Кафе» в справочнике пока нет), а дальше поле можно поправить
async function maybeSuggestExpenseObject(row) {
    if (!row || row.dataset.objectAuto === '0') return;
    if (!FinUtils.isCafeAccount(row.querySelector('.exp-account').value)) return;
    const objId = await FinUtils.nearestRetreatObject(document.getElementById('expDate').value);
    if (objId) FinUtils.setObjectValue(row.querySelector('.exp-object'), objId);
}

function openExpense() {
    requestIds.expense = requestIds.expense || FinUtils.newRequestId();
    document.getElementById('expDate').value = FinUtils.todayISO();
    document.getElementById('expComment').value = '';
    document.getElementById('expFiles').value = '';
    document.getElementById('expFilesList').textContent = '';
    document.getElementById('expRows').innerHTML = expenseRowHtml(0);
    document.getElementById('expPayPerson').value = '';
    expPay.key = '';
    updateExpenseRecap();
    syncExpensePay();
    loadPayPositions().then(() => { expPay.key = ''; syncExpensePay(); });
    loadDeptHolders().then(syncExpenseHolders);
    document.getElementById('expenseModal').showModal();
}

// Возврат участнику в окне «Расход» не проводим — ведём к карточке человека (мигр. 1008)
function syncExpenseRefund() {
    document.querySelectorAll('#expRows .exp-row').forEach(row => row.querySelector('.exp-refund').classList
        .toggle('hidden', !FinUtils.isRefundCategory(row.querySelector('.exp-category').value)));
}
function openRefundRetreat(row) {
    const retreat = FinUtils.refs.objects.find(o => o.id === row.querySelector('.exp-object').value)?.retreat;
    if (!retreat) { Layout.showNotification('Выберите ретрит', 'warning'); return; }
    location.href = retreat.start_date?.startsWith('2000-') ? 'participants.html?guests=1' : `participants.html?retreat=${retreat.id}`;
}

async function submitExpense(ev) {
    ev.preventDefault();
    if (document.querySelector('#expRows .exp-refund:not(.hidden)')) {
        Layout.showNotification('Возврат участнику проводится в его карточке', 'error');
        return;
    }
    if (!await FinUtils.checkFutureObject([...document.querySelectorAll('#expRows .exp-object')], document.getElementById('expDate').value)) return;
    const rows = [...document.querySelectorAll('#expRows .exp-row')].map(row => ({
        id: FinUtils.newRequestId(),
        account_id: row.querySelector('.exp-account').value,
        amount: row.querySelector('.exp-amount').value,
        category_id: row.querySelector('.exp-category').value,
        cost_center_id: row.querySelector('.exp-cc').value || null,
        object_id: row.querySelector('.exp-object').value || null,
        contractor_id: row.querySelector('.exp-contractor').value || null,
        payment_channel: row.querySelector('.exp-channel').value || null,
        ...(expenseHolderValue(row) ? { holder_person_id: expenseHolderValue(row) } : {})
    }));

    const opId = requestIds.expense;
    // «Оплата труда» с человеком / разовая — своим путём (ВГ 29.11)
    if (await submitExpensePay(opId)) return;
    const res = await FinUtils.rpc('fin_create_expense', {
        request_id: opId,
        occurred_on: document.getElementById('expDate').value,
        comment: document.getElementById('expComment').value || null,
        rows
    });
    if (FinUtils.handleResult(res)) await finishExpense(opId);
}

async function finishExpense(opId) {
    requestIds.expense = null;
    // чеки: операция уже создана — привязываем файлы (upload-flow ТЗ 4.13)
    const files = opId ? [...document.getElementById('expFiles').files] : [];
    for (const f of files) {
        const attRes = await FinUtils.uploadAndAttach(f, opId);
        if (!attRes?.ok) Layout.showNotification(`${f.name}: ${attRes?.error?.message || 'ошибка загрузки'}`, 'warning');
    }
    document.getElementById('expenseModal').close();
    highlightNext = true;
    await FinUtils.reloadAccounts();
    await loadTable();
}

// Живое резюме расхода: суммы строк по валютам счетов
function updateExpenseRecap() {
    const el = document.getElementById('expRecap');
    if (!el) return;
    const totals = {};
    document.querySelectorAll('#expRows .exp-row').forEach(row => {
        const amount = Number(row.querySelector('.exp-amount').value);
        const cur = row.querySelector('.exp-account').selectedOptions[0]?.dataset?.currency;
        if (amount && cur) totals[cur] = (totals[cur] || 0) + amount;
    });
    const parts = Object.entries(totals).map(([cur, sum]) => FinUtils.fmtMoney(sum, cur));
    el.textContent = parts.length ? `${t('fin_total')}: ${parts.join(' · ')}` : '';
}

// ---------- «Оплата труда» в окне «Расход»: кому и за какие месяцы (ВГ 29.11) ----------
// Как в окне перевода (833): человек из ведомости → fin_pay_payroll с этого счёта
// (перевод счёт → департамент + расход + месяцы, выплата видна в Зарплате);
// «Разовая» → простой расход «… — за <месяц>», по расходу на каждый месяц.
// Строка «Оплата труда» в окне должна быть одна.
let expPay = { key: '', rows: [], people: [], person: null, amountAuto: false };

function expLaborRows() {
    return [...document.querySelectorAll('#expRows .exp-row')].filter(row =>
        FinUtils.refs.categories.find(c => c.id === row.querySelector('.exp-category').value)?.code === 'dept_labor');
}

const expPayRow = () => expLaborRows()[0] || null;
const expRowCurrency = row => row?.querySelector('.exp-account').selectedOptions[0]?.dataset?.currency || '';
const expPayTotal = () => Math.round(Number(expPayRow()?.querySelector('.exp-amount').value || 0) * 100) / 100;

// Сотрудники ведомости в валюте счёта: строка на человека + департамент
function expPayPeople(cur) {
    const by = new Map();
    for (const p of payPositions || []) {
        if (p.currency_code !== cur) continue;
        const k = `${p.vaishnava_id}|${p.department_id}`;
        const x = by.get(k) || { key: k, vaishnava_id: p.vaishnava_id, name: `${p.employee_name} (${p.department_name})`, positions: [] };
        x.positions.push(p);
        by.set(k, x);
    }
    return [...by.values()].map(x => {
        x.positions.sort((a, b) => (a.effective_from || '').localeCompare(b.effective_from || ''));
        x.payPosition = x.positions.find(p => p.is_current) || x.positions[x.positions.length - 1];
        x.start = x.positions[0].effective_from;
        return x;
    }).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

function expPayOneOff() {
    return !!expPayRow() && document.getElementById('expPayPerson').value === PAY_ONE_OFF;
}

function expPayPerson() {
    if (!expPayRow()) return null;
    const k = document.getElementById('expPayPerson').value;
    return expPay.people.find(x => x.key === k) || null;
}

function syncExpensePay() {
    const row = expPayRow();
    const block = document.getElementById('expPayBlock');
    const sel = document.getElementById('expPayPerson');
    block.classList.toggle('hidden', !row);
    sel.required = !!row;
    if (!row) { expPay.key = ''; return; }
    const cur = expRowCurrency(row);
    if (expPay.key !== cur) {
        const prev = sel.value;
        expPay = { key: cur, rows: [], people: expPayPeople(cur), person: null, amountAuto: false };
        sel.innerHTML = `<option value="">— выберите —</option>`
            + expPay.people.map(x => `<option value="${e(x.key)}">${e(x.name)}</option>`).join('')
            + `<option value="${PAY_ONE_OFF}">Разовая — вне ведомости (волонтёру, премия)</option>`;
        if ([...sel.options].some(o => o.value === prev)) sel.value = prev;
    }
    const hint = document.getElementById('expPayHint');
    hint.className = 'text-xs mt-1 opacity-60';
    if (expLaborRows().length > 1 || document.querySelectorAll('#expRows .exp-row').length > 1) {
        hint.className = 'text-xs mt-1 text-warning';
        hint.textContent = '⚠ Оплату труда проводите отдельным расходом — одной строкой.';
    } else if (sel.value === PAY_ONE_OFF) {
        hint.textContent = 'Пройдёт простым расходом, в ведомость не попадёт. Кому — напишите в комментарии, месяц — в строках ниже (не в комментарии).';
    } else if (sel.value) {
        hint.textContent = 'Встанет в ведомость: перевод со счёта на департамент и расход «Оплата труда».';
    } else {
        hint.textContent = expPay.people.length ? '' : 'В ведомости нет никого в валюте этого счёта — только «Разовая».';
    }
    onExpensePayPerson();
}

async function onExpensePayPerson() {
    const wrap = document.getElementById('expPayMonthsWrap');
    const sel = document.getElementById('expPayPerson').value;
    wrap.classList.toggle('hidden', !sel);
    if (!sel) { expPay.rows = []; expPay.person = null; return; }
    if (expPay.person === sel && expPay.rows.length) { renderExpPayMonths(); return; }
    expPay.person = sel;
    const date = document.getElementById('expDate').value || FinUtils.todayISO();
    const person = expPayPerson();
    const month = person ? await oldestUnpaidMonth(person, date) : date.slice(0, 7);
    if (expPay.person !== sel) return;
    expPay.rows = [{ month, amount: expPayTotal() || null }];
    renderExpPayMonths();
}

function expPayMonthOptions(selected) {
    if (expPayOneOff()) return monthOptionsHtml(laborMonthKeys(document.getElementById('expDate').value), selected);
    const now = new Date();
    const start = expPayPerson()?.start ? DateUtils.parseDate(expPayPerson().start)
        : new Date(now.getFullYear(), now.getMonth() - 12, 1);
    const keys = [];
    for (let d = new Date(now.getFullYear(), now.getMonth() + 1, 1);
         d >= new Date(start.getFullYear(), start.getMonth(), 1) && keys.length < 36;
         d = new Date(d.getFullYear(), d.getMonth() - 1, 1)) {
        keys.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    }
    if (selected && !keys.includes(selected)) keys.push(selected);
    return monthOptionsHtml(keys, selected);
}

function renderExpPayMonths() {
    const box = document.getElementById('expPayMonths');
    box.innerHTML = expPay.rows.map((r, i) => `
        <div class="flex gap-2 mb-1" data-em-row="${i}">
            <select class="select select-bordered select-sm flex-1 min-w-0" data-em="month">${expPayMonthOptions(r.month)}</select>
            <input type="number" class="input input-bordered input-sm w-28" min="0" step="0.01" data-em="amount" value="${r.amount ?? ''}">
            ${expPay.rows.length > 1 ? `<button type="button" class="btn btn-ghost btn-sm px-2" data-em="del" title="${e(t('delete'))}">✕</button>` : ''}
        </div>`).join('')
        + `<button type="button" class="link link-primary text-sm" data-em="add">+ Добавить месяц</button>
           <div class="text-xs mt-1" data-em="status"></div>`;
    updateExpPayStatus();
}

function readExpPayMonths() {
    document.querySelectorAll('#expPayMonths [data-em-row]').forEach(row => {
        const r = expPay.rows[Number(row.dataset.emRow)];
        r.month = row.querySelector('[data-em="month"]').value;
        const v = row.querySelector('[data-em="amount"]').value;
        r.amount = v === '' ? null : Math.round(Number(v) * 100) / 100;
    });
}

function expPayMonthsError() {
    const rows = expPay.rows;
    if (!rows.length || rows.some(r => !r.month || !(r.amount > 0))) return 'У каждого месяца нужна сумма';
    if (new Set(rows.map(r => r.month)).size !== rows.length) return 'Один и тот же месяц указан дважды';
    const sum = Math.round(rows.reduce((s, r) => s + r.amount, 0) * 100) / 100;
    const total = expPayTotal();
    if (Math.abs(sum - total) > 0.005) {
        const c = expRowCurrency(expPayRow());
        return `По месяцам ${FinUtils.fmtMoney(sum, c)}, а выплата ${FinUtils.fmtMoney(total, c)}`;
    }
    return null;
}

function updateExpPayStatus() {
    const box = document.querySelector('#expPayMonths [data-em="status"]');
    if (!box) return;
    const err = expPayMonthsError();
    box.innerHTML = err ? `<div class="text-error">⚠ ${e(err)}</div>` : '';
}

// Сумма строки поменялась — один месяц идёт за ней сам
function syncExpPayAmount(ev) {
    if (!ev.target.classList?.contains('exp-amount')) return;
    if (ev.target.closest('.exp-row') !== expPayRow()) return;
    expPay.amountAuto = false;
    if (expPay.rows.length !== 1) { updateExpPayStatus(); return; }
    expPay.rows[0].amount = expPayTotal() || null;
    const inp = document.querySelector('#expPayMonths [data-em="amount"]');
    if (inp) inp.value = expPay.rows[0].amount ?? '';
    updateExpPayStatus();
}

// Сумму строки не ввели (или её ставило окно) — она равна сумме по месяцам
function autoFillExpAmount() {
    const field = expPayRow()?.querySelector('.exp-amount');
    if (!field || (field.value !== '' && !expPay.amountAuto)) return;
    const sum = Math.round(expPay.rows.reduce((s, r) => s + (r.amount || 0), 0) * 100) / 100;
    field.value = sum > 0 ? sum : '';
    expPay.amountAuto = true;
    updateExpenseRecap();
}

function bindExpPayMonths() {
    const box = document.getElementById('expPayMonths');
    const onEdit = ev => { ev.stopPropagation(); readExpPayMonths(); autoFillExpAmount(); updateExpPayStatus(); };
    box.addEventListener('input', onEdit);
    box.addEventListener('change', onEdit);
    box.addEventListener('click', ev => {
        const btn = ev.target.closest('button[data-em]');
        if (!btn) return;
        readExpPayMonths();
        if (btn.dataset.em === 'add') {
            const last = expPay.rows[expPay.rows.length - 1]?.month || FinUtils.todayISO().slice(0, 7);
            const d = DateUtils.parseDate(`${last}-01`);
            const next = DateUtils.toISO(new Date(d.getFullYear(), d.getMonth() + 1, 1)).slice(0, 7);
            const left = Math.round((expPayTotal() - expPay.rows.reduce((s, r) => s + (r.amount || 0), 0)) * 100) / 100;
            expPay.rows.push({ month: next, amount: left > 0 ? left : null });
        } else if (btn.dataset.em === 'del') {
            expPay.rows.splice(Number(btn.closest('[data-em-row]').dataset.emRow), 1);
        }
        autoFillExpAmount();
        renderExpPayMonths();
    });
    document.getElementById('expPayPerson').addEventListener('change', ev => { ev.stopPropagation(); syncExpensePay(); });
    document.getElementById('expRows').addEventListener('input', syncExpPayAmount);
    document.getElementById('expRows').addEventListener('change', ev => {
        if (ev.target.classList.contains('exp-category') || ev.target.classList.contains('exp-account')) syncExpensePay();
    });
}

// Проведение строки «Оплата труда»: true — проведено (или отказ показан), false — не наш случай
async function submitExpensePay(opId) {
    const row = expPayRow();
    if (!row) return false;
    if (document.querySelectorAll('#expRows .exp-row').length > 1) {
        Layout.showNotification('Оплату труда проводите отдельным расходом — уберите другие строки.', 'error');
        return true;
    }
    readExpPayMonths();
    const perr = expPayMonthsError();
    if (perr) { Layout.showNotification(perr, 'error'); return true; }
    const дата = document.getElementById('expDate').value;
    const комментарий = document.getElementById('expComment').value || null;
    const accountId = row.querySelector('.exp-account').value;
    const objectId = row.querySelector('.exp-object').value || null;
    let attachTo = null;

    const person = expPayPerson();
    if (person) {
        const res = await FinUtils.rpc('fin_pay_payroll', {
            position_id: person.payPosition.id,
            amount: expPayTotal(),
            withhold_amount: null,
            occurred_on: дата,
            comment: комментарий,
            periods: expPay.rows.map(r => ({ period: `${r.month}-01`, amount: r.amount })),
            source_account_id: accountId,
            category_code: 'dept_labor',
            object_id: objectId
        });
        if (!FinUtils.handleResult(res)) return true;
        attachTo = res.result?.operation_id || null;
    } else {
        // Разовая: по расходу на каждый месяц «<комментарий> — за октябрь 2026»
        for (const [i, r] of expPay.rows.entries()) {
            const id = i === 0 ? opId : FinUtils.newRequestId();
            const res = await FinUtils.rpc('fin_create_expense', {
                request_id: id,
                occurred_on: дата,
                comment: (комментарий ? `${комментарий} — ` : '') + trPayMonthText(r.month),
                rows: [{
                    id: FinUtils.newRequestId(),
                    account_id: accountId,
                    amount: r.amount,
                    category_id: row.querySelector('.exp-category').value,
                    cost_center_id: row.querySelector('.exp-cc').value || null,
                    object_id: objectId,
                    contractor_id: row.querySelector('.exp-contractor').value || null,
                    payment_channel: row.querySelector('.exp-channel').value || null
                }]
            });
            if (!FinUtils.handleResult(res)) {
                if (i > 0) Layout.showNotification('Часть месяцев проведена — проверьте ДДС, прежде чем сохранять снова.', 'warning');
                if (i === 0) return true;
                break;
            }
            if (i === 0) attachTo = id;
        }
    }
    await finishExpense(attachTo);
    return true;
}

// ==================== ФОРМА: ПРИХОД / ПОЖЕРТВОВАНИЕ ====================
// Ретрит для «Касса кафе» подсказываем по дате, пока казначей не поправит поле сам
let incObjectAuto = true;

// «Прасад - пожертвование»: в даты нашего общего ретрита — этот ретрит (ВГ 27.09.2026, правило как в
// отчётах: fin_private_common_retreat_on), с пояснением под полем; вне ретритов — без ретрита
let incPrasadAutoObject = null;   // что поставили сами — чтобы при смене даты снять, а выбор казначея не трогать
let incHintToken = 0;
const PRASAD_DONATION_NAME = 'Прасад - пожертвование';

async function maybeSuggestIncomeObject() {
    const hint = document.getElementById('incObjectHint');
    const objSel = document.getElementById('incObject');
    const catId = document.getElementById('incCategory').value;
    const isPrasad = FinUtils.refs.categories.find(c => c.id === catId)?.name === PRASAD_DONATION_NAME;
    if (hint && !isPrasad) hint.textContent = '';
    if (!incObjectAuto) return;
    if (isPrasad) {
        const token = ++incHintToken;
        const date = document.getElementById('incDate').value;
        const { data } = date ? await Layout.db.rpc('fin_prasad_donation_object', { p_date: date }) : { data: null };
        if (token !== incHintToken || !incObjectAuto) return;
        if (data?.object_id && !data.is_closed) {
            FinUtils.setObjectValue(objSel, data.object_id);
            incPrasadAutoObject = data.object_id;
            if (hint) hint.textContent = `В эти даты идёт «${data.retreat_name}» — пожертвование отнесено к нему. Не так — выберите «Без ретрита».`;
        } else {
            if (incPrasadAutoObject && objSel.value === incPrasadAutoObject) objSel.value = '';
            incPrasadAutoObject = null;
            if (hint) hint.textContent = data?.is_closed ? `«${data.retreat_name}» уже закрыт — пожертвование пойдёт без ретрита.` : '';
        }
        return;
    }
    const code = FinUtils.refs.categories.find(c => c.id === catId)?.code;
    if (code === 'shop_cash' || code === 'murti') return suggestShopObject();
    if (!FinUtils.isCafeCategory(catId)) return;
    const objId = await FinUtils.nearestRetreatObject(document.getElementById('incDate').value);
    if (objId) objSel.value = objId;
}

// Магазин и мурти (ВГ, 18.10.2026): продажа во время ретрита — наш или сторонний — относится
// к нему; вне ретритов — без ретрита. В отличие от кафе не тянем ближайший по датам.
// Ретриты те же, что у кафе (cafe_eligible: внутренние проекты вроде Художников — нет).
// При наложении — начавшийся позже, как у кафе
async function suggestShopObject() {
    const hint = document.getElementById('incObjectHint');
    const objSel = document.getElementById('incObject');
    const date = document.getElementById('incDate').value;
    const token = ++incHintToken;
    const ranges = await FinUtils.loadRetreatRanges();
    if (token !== incHintToken || !incObjectAuto) return;
    const r = date && ranges.filter(x => x.start_date <= date && date <= x.end_date)
        .sort((a, b) => b.start_date.localeCompare(a.start_date))[0];
    if (r) {
        FinUtils.setObjectValue(objSel, r.object_id);
        incPrasadAutoObject = r.object_id;
        const name = FinUtils.refs.objects.find(o => o.id === r.object_id)?.display_name || '';
        if (hint) hint.textContent = `В эти даты идёт «${name}» — приход отнесён к нему. Не так — выберите «Без ретрита».`;
    } else {
        if (incPrasadAutoObject && objSel.value === incPrasadAutoObject) objSel.value = '';
        incPrasadAutoObject = null;
    }
}

function openIncome() {
    incPrasadAutoObject = null;
    if (document.getElementById('incObjectHint')) document.getElementById('incObjectHint').textContent = '';
    requestIds.income = requestIds.income || FinUtils.newRequestId();
    incObjectAuto = true;
    document.getElementById('incDate').value = FinUtils.todayISO();
    document.getElementById('incAccount').innerHTML = счетаПоКаналу('cash');
    document.getElementById('incObject').innerHTML = FinUtils.objectOptions();
    document.getElementById('incChannel').innerHTML = каналыСписком(каналСчёта(document.getElementById('incAccount').value));
    document.getElementById('incCafeSelf').value = '';
    document.getElementById('incCafeHall').value = '';
    ['incCafeSelf', 'incCafeHall'].forEach(id => window.CashCalc?.forget?.(document.getElementById(id)));
    document.getElementById('incCafeIssue').value = '';
    window.CashCalc?.forget?.(document.getElementById('incCafeIssue'));
    cafeIssueManual = false;
    document.getElementById('incShopMurti').value = '';
    document.getElementById('incShopMurtiNote').value = '';
    document.getElementById('incShopNote').value = '';
    document.getElementById('incShopFloat').value = '';
    cafeFloatDate = null;
    shopFloatCur = null;
    updateIncomeCategoryList();
    document.getElementById('incAmount').value = '';
    document.getElementById('incComment').value = '';
    document.getElementById('incDonorSearch').value = '';
    document.getElementById('incDonorId').value = '';
    document.getElementById('incParticipantSearch').value = '';
    document.getElementById('incParticipantId').value = '';
    document.getElementById('incKind').innerHTML =
        PAY_KINDS.map(k => `<option value="${k}">${e(t('fin_block_' + k))}</option>`).join('');
    document.getElementById('incPayeeRows').innerHTML = '';   // строки прошлого платежа
    document.querySelectorAll('#incRows .inc-row:not(:first-child)').forEach(r => r.remove());
    updateSplitRecap();
    updateIncomeRecap();
    document.getElementById('incomeModal').showModal();
}

// ---- Канал прихода и расхода — по счёту, сам (ВГ, 28.09.2026) ----
// Раньше канал выбирали руками и он не менялся вслед за счётом: выбрали PayPal —
// канал так и остался «Наличные». Правило — FinUtils.accountChannel.
// Поле оставлено видимым — как проверка глазами.
const каналСчёта = id => FinUtils.accountChannel(id);
const каналыСписком = sel => FinUtils.channelOptions(sel);

// ---- Один приход частями в разные кассы (ВГ, 28.09.2026) ----
// За мурти на ₹ 15 000 взяли € 100 и ₹ 400 — это одна операция с одной статьёй
// и одним комментарием, а не два прихода. Статья и ретрит общие, у строки — счёт,
// сумма и канал.
function addIncomeRow(preset) {
    const row = document.createElement('div');
    row.className = 'grid grid-cols-[minmax(0,1fr)_6.5rem_7.5rem_2rem] gap-2 items-center inc-row';
    row.innerHTML = `
        <select class="select select-bordered select-sm w-full min-w-0 inc-account" required aria-label="${e(t('fin_account'))}">
            ${счетаПоКаналу('cash', preset?.account_id)}</select>
        <input type="number" data-cash-calc class="input input-bordered input-sm inc-amount" min="0.01" step="0.01" required
               aria-label="${e(t('fin_amount'))}" value="${preset?.amount ?? ''}">
        <select class="select select-bordered select-sm inc-channel" aria-label="${e(t('fin_channel'))}"></select>
        <button type="button" class="btn btn-ghost btn-sm btn-square text-error" aria-label="${e(t('fin_remove_row'))}">${FinUtils.ICONS.x}</button>`;
    row.querySelector('.inc-channel').innerHTML = каналыСписком(каналСчёта(row.querySelector('.inc-account').value));
    row.querySelector('button').addEventListener('click', () => { row.remove(); updateIncomeRecap(); });
    document.getElementById('incRows').appendChild(row);
    updateIncomeRecap();
}

// Все части прихода: первая строка + добавленные
function incomeParts() {
    return [...document.querySelectorAll('#incRows .inc-row')].map(r => ({
        account: r.querySelector('.inc-account'), amount: r.querySelector('.inc-amount'),
        channel: r.querySelector('.inc-channel') }));
}

// Итог по валютам — и при одной части тоже: сверка глазами «5 000» против «50 000» (ВГ, 29.09)
function updateIncomeRecap() {
    const el = document.getElementById('incRecap');
    if (!el) return;
    const parts = incomeParts();
    const totals = {};
    parts.forEach(p => {
        const amount = Number(p.amount.value);
        const cur = p.account.selectedOptions[0]?.dataset?.currency;
        if (amount && cur) totals[cur] = (totals[cur] || 0) + amount;
    });
    const list = Object.entries(totals).map(([cur, sum]) => FinUtils.fmtMoney(sum, cur));
    el.textContent = list.length ? `${t('fin_total')}: ${list.join(' · ')}` : '';
}

// Виды начислений участника — те же, что на странице «Участники»
const PAY_KINDS = ['org_fee', 'accommodation', 'meals', 'extra', 'general'];

// Статья «оплата от участника» требует имени: без него приход не уменьшит долг
// гостя и не попадёт в его карточку — деньги в кассе есть, а долг висит.
// Замечание ВГ от 26.07.2026: в форме не было ни участника, ни мероприятия.
function isParticipantCategory() {
    const id = document.getElementById('incCategory').value;
    return FinUtils.refs.categories.find(c => c.id === id)?.code === 'participant_payment';
}

function updateIncomeCategoryList() {
    document.getElementById('incCategory').innerHTML = FinUtils.categoryOptions('in', null, true);
    // Оплата участника идёт через отдельную кнопку и карточку участника (ТЗ 3.1):
    // дублирующий путь через «Приход» закрыт, статья убрана из списка
    [...document.getElementById('incCategory').options].forEach(o => {
        if (FinUtils.refs.categories.find(c => c.id === o.value)?.code === 'participant_payment') o.remove();
    });
    document.getElementById('incDonorWrap').classList.toggle('hidden', !document.getElementById('incIsDonation').checked);
    syncParticipantBlock();
}

function syncParticipantBlock() {
    const need = isParticipantCategory() && !document.getElementById('incIsDonation').checked;
    document.getElementById('incParticipantWrap').classList.toggle('hidden', !need);
    document.getElementById('incSplitWrap').classList.toggle('hidden', !need);
    // Части в разные кассы — только для обычного прихода/пожертвования
    document.getElementById('incAddRowBtn').classList.toggle('hidden', need);
    if (need) document.querySelectorAll('#incRows .inc-row:not(:first-child)').forEach(r => r.remove());
    // Ретрит для платежа участника обязателен: без него платёж не привяжется
    // к его балансу по мероприятию
    document.getElementById('incObject').required = need;
    const prepay = !document.getElementById('incIsDonation').checked && FinUtils.refs.categories
        .find(c => c.id === document.getElementById('incCategory').value)?.code === 'prepayment_advance';
    document.getElementById('incPrepayHint').classList.toggle('hidden', !prepay);
    syncCafeBlock();
    syncShopBlock();
}

// ---- «Касса кафе» по точкам (ВГ, 13.10.2026) ----
// Деньги кафе принимают в двух местах. Статья одна, для отчётов кафе — одна сумма;
// точка — пометка строки прихода (fin_postings.cafe_point), чтобы смотреть разбивку в ДДС.
// Пожертвование по точкам не делится — только обычный приход
const isCafeIncome = () => !document.getElementById('incIsDonation').checked
    && FinUtils.isCafeCategory(document.getElementById('incCategory').value);

function syncCafeBlock() {
    const on = isCafeIncome();
    document.getElementById('incCafeWrap').classList.toggle('hidden', !on);
    // Сумма в строке «Поступило» — итог двух точек, руками не вводится
    const amount = document.getElementById('incAmount');
    amount.readOnly = on;
    amount.classList.toggle('opacity-70', on);
    if (!on) return;
    document.getElementById('incAddRowBtn').classList.add('hidden');
    document.querySelectorAll('#incRows .inc-row:not(:first-child)').forEach(r => r.remove());
    syncCafeTotal();
    loadCafeFloat();
}

// Размен в кассе 2 этажа = остаток Кафе без держателя (693). Возвращается с КАЖДОЙ
// кассой 2 этажа обязательно, как у магазина (ВГ 20.11, мигр. 810): вычитается сам весь
// размен, выданный до дня прихода. Раньше вычет был по кнопке (15.10) — его не нажимали,
// и выданный размен уходил в доход. Новый размен — галочками в калькуляторе (809).
let cafeFloatDate = null, cafeFloatAuto = 0;
async function loadCafeFloat() {
    const date = document.getElementById('incDate').value;
    if (!date || cafeFloatDate === date) return;
    cafeFloatDate = date;
    const { data, error } = await Layout.db.rpc('fin_department_float_before',
        { p_department: CAFE_DEPT_ID, p_currency: 'INR', p_date: date });
    if (cafeFloatDate !== date) return;
    if (error) { Layout.handleError(error, 'Размен кафе'); return; }
    cafeFloatAuto = Number(data) || 0;
    syncCafeTotal();
}

// размен вычитается, только если касса 2 этажа снята: без неё размен так и лежит в ящике
const cafeFloat = () => (Number(document.getElementById('incCafeHall').value) || 0) > 0 ? cafeFloatAuto : 0;
// Отмечено в калькуляторе купюр «оставить на сдачу» (ВГ 20.11, мигр. 809):
// купюры с обоих этажей складываются, остаются в кассе Кафе — доход от этого не меняется
let cafeIssueManual = false;
const cafeIssue = () => Math.round((Number(document.getElementById('incCafeIssue').value) || 0) * 100) / 100;
const cafeLeft = () => Math.round(['incCafeSelf', 'incCafeHall'].reduce((s, id) => {
    const el = document.getElementById(id);
    return s + (el.dataset.cashFloatCur === 'INR' ? Number(el.dataset.cashFloatLeft) || 0 : 0);
}, 0) * 100) / 100;

function syncCafeTotal() {
    const sum = cafeParts().reduce((s, p) => s + p.amount, 0);
    document.getElementById('incAmount').value = sum ? Math.round(sum * 100) / 100 : '';
    const hall = Number(document.getElementById('incCafeHall').value) || 0;
    // Вчерашняя сдача сдаётся вместе с кассой 2 этажа — вычитается сама, тут только пояснение;
    // новая сдача — полем «Выдать сдачу» (галочки калькулятора подставляются туда же) (ВГ 21.11, мигр. 825)
    const issueEl = document.getElementById('incCafeIssue');
    if (!cafeIssueManual) issueEl.value = cafeLeft() || '';
    const issue = cafeIssue();
    document.getElementById('incCafeNet').textContent = !hall ? ''
        : cafeFloat()
            ? `Касса 2 этажа включая сдачу прошлого дня ${FinUtils.fmtMoney(cafeFloat(), 'INR')} — доходом кафе ${FinUtils.fmtMoney(hall - cafeFloat(), 'INR')}`
            : 'Сдачи прошлого дня нет — всё снятое с 2 этажа пойдёт доходом';
    document.getElementById('incCafeIssueNote').textContent = !issue ? ''
        : cafeLeft() && issue === cafeLeft()
            ? `Отмеченные купюры остаются на сдачу, в кассу уносите ${FinUtils.fmtMoney(sum - issue, 'INR')}`
            : `Выдаётся из кассы на 2 этаж`;
}

function cafeParts() {
    const row = incomeParts()[0];
    return [['self', 'incCafeSelf'], ['cafe', 'incCafeHall']]
        .map(([point, id]) => ({ ...row, cafe_point: point, amount: Number(document.getElementById(id).value) || 0 }))
        .filter(p => p.amount > 0);
}

// ---- «Касса Магазин» и «Мурти» одним приходом (ВГ, 18.10.2026) ----
// В отличие от кафе (одна статья, точка — пометка) здесь две настоящие статьи:
// мурти считаются отдельно в отчётах. Деньги магазина приносят одной суммой,
// казначей указывает часть за мурти — она уходит на статью «Мурти» со счёта
// первой строки «Поступило», остальное — на «Касса Магазин».
const categoryByCode = code => FinUtils.refs.categories.find(c => c.code === code);
const isShopIncome = () => !document.getElementById('incIsDonation').checked
    && categoryByCode('shop_cash')?.id === document.getElementById('incCategory').value;
const shopMurti = () => Number(document.getElementById('incShopMurti').value) || 0;

function syncShopBlock() {
    const on = isShopIncome();
    document.getElementById('incShopWrap').classList.toggle('hidden', !on);
    if (!on) return;
    const first = incomeParts()[0];
    const acc = FinUtils.refs.accounts.find(a => a.account_id === first.account.value);
    document.getElementById('incShopCur').textContent = acc ? `(${acc.name})` : '';
    if (acc) loadShopFloat(acc.currency_code);
    const murti = shopMurti(), float = shopFloat();
    const total = Number(first.amount.value) || 0;
    const shop = Math.round((total - murti - float) * 100) / 100;
    document.getElementById('incShopNet').textContent = !murti && !float ? ''
        : murti + float > total ? 'Больше, чем поступило на этот счёт'
        : [murti ? `Мурти ${FinUtils.fmtMoney(murti, acc?.currency_code)}` : '',
           `магазин ${FinUtils.fmtMoney(shop, acc?.currency_code)}`,
           float ? `сдача ${FinUtils.fmtMoney(float, acc?.currency_code)} вернётся с Магазина` : ''].filter(Boolean).join(', ');
}

// Сдача магазина (ВГ 18.10, мигр. 709) — как у кафе: выдано на сдачу = остаток Магазина
// ни на ком; вычитается осознанно, кнопкой с суммой. Доходом идёт остаток, сдача возвращается с Магазина
const shopFloat = () => isShopIncome() ? Number(document.getElementById('incShopFloat').value) || 0 : 0;
let shopFloatCur = null;
async function loadShopFloat(cur) {
    if (shopFloatCur === cur) return;
    shopFloatCur = cur;
    const btn = document.getElementById('incShopFloatBtn');
    const dept = floatDepts.find(d => d.code === 'shop');
    const { data } = dept ? await Layout.db.rpc('fin_department_float', { p_department: dept.id, p_currency: cur }) : { data: 0 };
    if (shopFloatCur !== cur) return;
    const amount = Number(data) || 0;
    btn.classList.toggle('hidden', amount <= 0);
    btn.textContent = `выдано на сдачу ${FinUtils.fmtMoney(amount, cur)} — вычесть`;
    btn.onclick = () => { document.getElementById('incShopFloat').value = amount; syncShopBlock(); };
}

// ---- Один платёж за нескольких (правило ВГ, 29.07.2026) ----
// Деньги приносит один — глава семьи или старший в группе, — а закрывать надо
// долги нескольких. Казначей вводит только то, что уходит ДРУГИМ, а плательщику
// достаётся остаток. Поэтому сумма строк всегда равна сумме платежа: повисших
// денег не бывает, каждая рупия либо закрыла долг, либо лежит именной переплатой.
function addPayeeRow() {
    const row = document.createElement('div');
    row.className = 'grid grid-cols-[1fr_auto_auto_auto] gap-1 items-center';
    row.dataset.payeeRow = '1';
    row.innerHTML = `
        <div class="form-control">
            <input type="text" class="input input-bordered input-xs" data-payee-search autocomplete="off"
                   placeholder="${e(t('fin_participant'))}">
            <input type="hidden" data-payee-id>
        </div>
        <select class="select select-bordered select-xs" data-payee-kind>
            ${PAY_KINDS.map(k => `<option value="${k}">${e(t('fin_block_' + k))}</option>`).join('')}
        </select>
        <input type="number" step="0.01" min="0.01" class="input input-bordered input-xs w-24" data-payee-amount
               placeholder="0">
        <button type="button" class="btn btn-ghost btn-xs text-error" data-payee-remove aria-label="${e(t('delete'))}">✕</button>`;

    document.getElementById('incPayeeRows').appendChild(row);
    FinUtils.attachPersonSearch(row.querySelector('[data-payee-search]'), row.querySelector('[data-payee-id]'));
    row.querySelector('[data-payee-amount]').addEventListener('input', updateSplitRecap);
    row.querySelector('[data-payee-remove]').addEventListener('click', () => { row.remove(); updateSplitRecap(); });
    updateSplitRecap();
}

function payeeRows() {
    return [...document.querySelectorAll('[data-payee-row]')].map(r => ({
        el: r,
        participant_id: r.querySelector('[data-payee-id]').value,
        kind: r.querySelector('[data-payee-kind]').value,
        amount: Number(r.querySelector('[data-payee-amount]').value) || 0,
    }));
}

// Остаток плательщика: сколько из принесённой суммы закроет его собственный долг
function splitRemainder() {
    const total = Number(document.getElementById('incAmount').value) || 0;
    const others = payeeRows().reduce((s, r) => s + r.amount, 0);
    return Math.round((total - others) * 100) / 100;
}

function updateSplitRecap() {
    const box = document.getElementById('incSplitRecap');
    if (!box) return;
    const rows = payeeRows();
    if (!rows.length) { box.textContent = ''; return; }
    const left = splitRemainder();
    const acc = document.getElementById('incAccount');
    const money = FinUtils.fmtMoney(Math.abs(left), acc.selectedOptions[0]?.dataset.currency || 'INR');
    if (left < 0) {
        box.className = 'text-xs mt-1 text-error';
        box.textContent = `${t('fin_split_over')} ${money}`;
    } else {
        box.className = 'text-xs mt-1 opacity-70';
        box.textContent = `${t('fin_split_payer_gets')} ${money}`;
    }
}

async function submitIncome(ev) {
    ev.preventDefault();
    const isDonation = document.getElementById('incIsDonation').checked;

    // Платёж участника проводим отдельной операцией: только она привязывает
    // деньги к человеку и его балансу по мероприятию. Обычный «приход» с той
    // же статьёй оставил бы долг гостя нетронутым.
    if (!isDonation && isParticipantCategory()) {
        const person = document.getElementById('incParticipantId').value;
        const object = document.getElementById('incObject').value;
        if (!person) { Layout.showNotification(t('fin_participant_required'), 'error'); return; }
        if (!object) { Layout.showNotification(t('fin_object_required'), 'error'); return; }

        const account = document.getElementById('incAccount').value;
        const channel = document.getElementById('incChannel').value || null;
        const others  = payeeRows();
        if (others.some(r => !r.participant_id)) { Layout.showNotification(t('fin_participant_required'), 'error'); return; }
        if (others.some(r => r.amount <= 0))     { Layout.showNotification(t('fin_split_amount_required'), 'error'); return; }

        // Плательщику достаётся остаток — так сумма строк равна сумме платежа
        const left = splitRemainder();
        if (left < 0) { Layout.showNotification(t('fin_split_over'), 'error'); return; }

        // Опечатка в подсказке имён заводит постороннего в отчёт ретрита и в списки
        // должников — потом это почти не найти. Предупреждаем, но не запрещаем:
        // человек мог присоединиться к ретриту прямо сейчас (решение ВГ, 30.07.2026).
        const { data: strangers } = await Layout.db
            .rpc('fin_unregistered_participants', {
                p_object_id: object,
                p_participants: [person, ...others.map(r => r.participant_id)]
            });
        if (strangers?.length) {
            const names = strangers.map(s => s.participant_name).join(', ');
            if (!confirm(t('fin_not_in_participants').replace('{names}', names))) return;
        }

        const rows = others.map(r => ({
            id: FinUtils.newRequestId(), account_id: account, amount: r.amount, object_id: object,
            participant_id: r.participant_id, participant_balance_kind: r.kind, payment_channel: channel
        }));
        // Остаток 0 — плательщик заплатил ровно за других, своей строки у него нет
        if (left > 0) rows.unshift({
            id: FinUtils.newRequestId(), account_id: account, amount: left, object_id: object,
            participant_id: person, participant_balance_kind: document.getElementById('incKind').value,
            payment_channel: channel
        });

        const res = await FinUtils.rpc('fin_create_payment', {
            request_id: requestIds.income,
            occurred_on: document.getElementById('incDate').value,
            comment: document.getElementById('incComment').value || null,
            payer_contact_id: person,
            rows
        });
        if (FinUtils.handleResult(res)) {
            requestIds.income = null;
            document.getElementById('incomeModal').close();
            highlightNext = true;
            await FinUtils.reloadAccounts();
            await loadTable();
        }
        return;
    }

    if (!await FinUtils.checkFutureObject([document.getElementById('incObject')], document.getElementById('incDate').value)) return;

    // «Касса кафе»: одна строка на точку, счёт и канал — из строки «Поступило»
    const cafe = isCafeIncome();
    const parts = cafe ? cafeParts() : incomeParts().map(p => ({ ...p, amount: p.amount.value }));
    if (cafe && !parts.length) { Layout.showNotification('Введите сумму хотя бы по одной точке кафе', 'error'); return; }
    // Размен входит в снятую кассу 2 этажа — доходом только остаток (693)
    const float = cafe ? cafeFloat() : 0;
    const left = cafe ? cafeIssue() : 0;
    const hallPart = parts.find(p => p.cafe_point === 'cafe');
    if (float > 0) {
        if (!hallPart || float > hallPart.amount) {
            Layout.showNotification('Сдачи больше, чем снято с кассы 2 этажа', 'error'); return;
        }
        hallPart.amount = Math.round((hallPart.amount - float) * 100) / 100;
    }
    // «Касса Магазин»: часть первой строки — на «Мурти»
    const murti = isShopIncome() ? shopMurti() : 0;
    if (murti > 0) {
        if (murti > Number(parts[0].amount)) {
            Layout.showNotification('На мурти больше, чем поступило на первый счёт', 'error'); return;
        }
        parts.unshift({ ...parts[0], amount: murti, category_id: categoryByCode('murti').id,
            note: document.getElementById('incShopMurtiNote').value.trim() });
        parts[1].amount = Math.round((Number(parts[1].amount) - murti) * 100) / 100;
        if (!parts[1].amount) parts.splice(1, 1);   // всё за мурти
    }
    // Комментарий к магазину — на строки «Касса Магазин», к мурти — на строку «Мурти» (701)
    if (isShopIncome()) {
        const shopNote = document.getElementById('incShopNote').value.trim();
        parts.forEach(p => { if (!p.category_id) p.note = shopNote; });
    }
    // «Касса Магазин»: сдача входит в сданные деньги — доходом магазина только остаток (709)
    const sFloat = shopFloat();
    let floatDept = null, floatAccount = null;
    if (sFloat > 0) {
        const shopPart = parts.find(p => !p.category_id);
        if (!shopPart || sFloat > Number(shopPart.amount)) {
            Layout.showNotification('Сдачи больше, чем пришло за магазин на первый счёт', 'error'); return;
        }
        shopPart.amount = Math.round((Number(shopPart.amount) - sFloat) * 100) / 100;
        floatDept = floatDepts.find(d => d.code === 'shop')?.id;
        floatAccount = shopPart.account.value;
    }
    const payload = {
        request_id: requestIds.income,
        occurred_on: document.getElementById('incDate').value,
        comment: document.getElementById('incComment').value || null,
        rows: parts.map(p => ({
            id: FinUtils.newRequestId(),
            account_id: p.account.value,
            amount: p.amount,
            category_id: p.category_id || document.getElementById('incCategory').value,
            object_id: document.getElementById('incObject').value || null,
            payment_channel: p.channel.value || null,
            ...(p.cafe_point ? { cafe_point: p.cafe_point } : {}),
            ...(p.note ? { note: p.note } : {})
        }))
    };
    if (isDonation && document.getElementById('incDonorId').value) {
        payload.payer_contact_id = document.getElementById('incDonorId').value;
    }
    if (float > 0 || left > 0) {
        payload.rows = payload.rows.filter(r => r.amount > 0);
        payload.cafe_float = float;
        payload.float_left = left;
        payload.float_account_id = (hallPart || parts[0]).account.value;
    } else if (sFloat > 0) {
        payload.rows = payload.rows.filter(r => r.amount > 0);
        payload.cafe_float = sFloat;
        payload.float_account_id = floatAccount;
        payload.float_department_id = floatDept;
    }
    const res = await FinUtils.rpc(isDonation ? 'fin_create_donation'
        : float > 0 || left > 0 || sFloat > 0 ? 'fin_create_cafe_collection' : 'fin_create_income', payload);
    if (FinUtils.handleResult(res)) {
        requestIds.income = null;
        document.getElementById('incomeModal').close();
        highlightNext = true;
        await FinUtils.reloadAccounts();
        await loadTable();
        await finishReceipt(res);
    }
}

// ---- Приход из вкладки «Поступления» (760): ?receipt=<id> ----
// Форма та же; подставлены касса, сумма, статья, день приёма и текст сообщения.
// Закрыли форму без сохранения — сообщение остаётся в списке.
let receiptId = null;

async function openFromReceipt(id, accountChoice) {
    const { data: r } = await Layout.db.from('fin_v_tg_receipts').select('*').eq('id', id).maybeSingle();
    if (!r) { Layout.showNotification('Сообщение не найдено', 'error'); return; }
    if (r.receipt_status !== 'new') { Layout.showNotification('Это сообщение уже обработано', 'warning'); return; }
    receiptId = r.id;
    openIncome();
    document.getElementById('incDate').value = r.received_date;
    document.getElementById('incComment').value = r.raw_text || '';
    // Счёт выбран на карточке; в форме его тоже можно поменять
    const accountId = accountChoice || r.cash_account_id;
    if (accountId) {
        setSel(document.getElementById('incAccount'), accountId);
        document.getElementById('incChannel').value = каналСчёта(accountId);
    }
    // Мурти продаёт Магазин: тот же формат, что в обычном приходе — «Касса Магазин»
    // с частью «Из них на Мурти», которую можно поправить (ВГ, 02.11.2026)
    const isMurti = r.suggest_category_code === 'murti';
    const category = categoryByCode(isMurti ? 'shop_cash' : r.suggest_category_code);
    if (category) setSel(document.getElementById('incCategory'), category.id);
    document.getElementById('incAmount').value = r.amount ?? '';
    if (isMurti && r.amount) {
        document.getElementById('incShopMurti').value = r.amount;
        document.getElementById('incShopMurtiNote').value = r.raw_text || '';
    }
    // Точка кафе не распознана — сумма не теряется: казначей видит её в комментарии и выбирает точку
    if (r.suggest_cafe_point && r.amount) {
        document.getElementById(r.suggest_cafe_point === 'self' ? 'incCafeSelf' : 'incCafeHall').value = r.amount;
    }
    document.getElementById('incCategory').dispatchEvent(new Event('change'));
    updateIncomeRecap();
}

async function finishReceipt(res) {
    if (!receiptId) return;
    const id = receiptId;
    receiptId = null;
    const operation = res.operation_id ?? res.result?.operation_id;
    const { data, error } = await Layout.db.rpc('fin_tg_receipt_set', { p_id: id, p_status: 'posted', p_operation: operation || null });
    // Приход уже проведён — говорим прямо, иначе сообщение останется в списке и его внесут второй раз
    if (error || !data?.ok) {
        Layout.showNotification('Приход проведён, но сообщение не отмечено. Нажмите у него «Уже внесено».', 'warning');
        return;
    }
    location.href = 'inbox.html?tab=receipts';
}

// ==================== ФОРМА: ПЕРЕВОД ====================
function openTransfer(sourceId) {
    requestIds.transfer = requestIds.transfer || FinUtils.newRequestId();
    document.getElementById('trDate').value = FinUtils.todayISO();
    document.getElementById('trSource').innerHTML = счетаПоКаналу('cash', sourceId);
    rebuildTransferTarget();
    document.getElementById('trAmount').value = '';
    document.getElementById('trTargetAmount').value = '';
    document.getElementById('trComment').value = '';
    document.getElementById('trSpent').checked = false;
    document.getElementById('trSpentCategory').innerHTML = FinUtils.categoryOptions('out', null, true);
    document.getElementById('trSpentObject').innerHTML = FinUtils.objectOptions();
    toggleTransferSpent();
    updateTransferCurrency();
    trFx = { key: '', hand: {}, rateHand: false };
    syncTrFx();
    loadTrRates().then(() => { syncTrFx(); updateTransferRecap(); syncTrPayAmount(); });
    updateTransferRecap();
    document.getElementById('trHolder').dataset.dept = '';
    document.getElementById('trSrcHolder').dataset.dept = '';
    loadDeptHolders().then(syncTransferHolder);
    trPay = { key: '', rows: [], people: [] };
    document.getElementById('trPayPerson').value = '';
    loadPayPositions().then(syncTransferPay);
    document.getElementById('transferModal').showModal();
}

// Кому из держателей получателя легли деньги (ВГ, 15.10.2026, мигр. 698) и с кого
// из держателей источника списаны (ВГ, 22.10.2026, мигр. 727) — как во «Входящих»
// (689): один держатель ставится сам, у Кафе и Зелёных выбирают.
// У Кафе и Магазина есть «выдано на сдачу» — ни на кого (693, 709).
const CAFE_DEPT_ID = '4b2b3528-abd8-42de-ad35-935029c29340';
const FLOAT_PICK = 'float';
let floatDepts = [];      // департаменты со сдачей: [{ id, code }]
const isFloatDept = id => !!id && floatDepts.some(d => d.id === id);
const floatLabel = id => `Выдано на сдачу (${id === CAFE_DEPT_ID ? 'касса 2 этажа, ' : ''}ни на кого)`;
let deptHolders = null;   // { department_id: [держатели] }

async function loadDeptHolders() {
    if (deptHolders) return;
    const { data, error } = await Layout.db.from('fin_department_holders')
        .select('department_id, vaishnava_id, nickname, vaishnavas(spiritual_name, first_name, last_name)')
        .eq('is_active', true);
    deptHolders = {};
    if (error) return;   // без списка — как раньше, ни на кого
    data.forEach(h => (deptHolders[h.department_id] ||= []).push(h));
}

// side: 'trSource' / 'trTarget' — счёт, 'trSrcHolder' / 'trHolder' — его держатель
const TR_SIDES = [{ account: 'trSource', holder: 'trSrcHolder' }, { account: 'trTarget', holder: 'trHolder' }];

function transferDept(accountSelectId) {
    const id = document.getElementById(accountSelectId).value;
    return FinUtils.refs.accounts.find(a => a.account_id === id)?.department_id || null;
}

// «Уже потрачено» держателя получателя не получает: приход и расход гасятся
function transferHolderShown(side) {
    const list = deptHolders?.[transferDept(side.account)] || [];
    if (side.account === 'trTarget' && document.getElementById('trSpent').checked) return false;
    // у департамента со сдачей выбор нужен и при одном держателе: ему или на сдачу
    return list.length > 1 || (list.length > 0 && isFloatDept(transferDept(side.account)));
}

function syncTransferHolder() {
    TR_SIDES.forEach(side => {
        const dept = transferDept(side.account) || '';
        const list = deptHolders?.[dept] || [];
        const show = transferHolderShown(side);
        const sel = document.getElementById(side.holder);
        sel.closest('.form-control').classList.toggle('invisible', !show);
        sel.required = show;
        if (sel.dataset.dept === dept) return;
        sel.dataset.dept = dept;
        // Никого не отмечаем заранее — выбор осознанный
        sel.innerHTML = `<option value="">—</option>` + list.map(h => {
            const v = h.vaishnavas || {};
            const name = v.spiritual_name || `${v.first_name || ''} ${v.last_name || ''}`.trim();
            return `<option value="${h.vaishnava_id}">${e(name)}${h.nickname ? ` (${e(h.nickname)})` : ''}</option>`;
        }).join('') + (isFloatDept(dept) ? `<option value="${FLOAT_PICK}">${side.account === 'trSource' ? 'Из сдачи (ни с кого)' : floatLabel(dept)}</option>` : '');
    });
    document.getElementById('trHoldersRow').classList.toggle('hidden', !TR_SIDES.some(transferHolderShown));
}

function transferHolderValue(side) {
    if (side.account === 'trTarget' && document.getElementById('trSpent').checked) return null;
    const dept = transferDept(side.account);
    const list = deptHolders?.[dept] || [];
    if (list.length === 1 && !isFloatDept(dept)) return list[0].vaishnava_id;
    const v = document.getElementById(side.holder).value;
    return list.length && v && v !== FLOAT_PICK ? v : null;
}

// Завод и Стройка — отдельные хозяйства: всё, что ШРСК за них платит, — их долг
// перед ШРСК, а не расход. «Уже потрачено» этот долг гасит, поэтому сначала
// предупреждаем, а перед проведением ещё раз спрашиваем (ВГ, 20.11.2026)
const DEBT_DEPT_NAMES = ['Завод', 'Стройка'];
function debtDeptOfAccount(accountId) {
    const a = FinUtils.refs.accounts.find(x => x.account_id === accountId);
    const name = a && a.kind === 'custodial' ? (a.name || '').replace(/\s*\(.*\)\s*$/, '') : null;
    return DEBT_DEPT_NAMES.includes(name) ? name : null;
}
function checkDebtDeptSpent() {
    const box = document.getElementById('trSpent');
    const name = box.checked && debtDeptOfAccount(document.getElementById('trTarget').value);
    if (name && !confirm(`⚠ ${name} — отдельное хозяйство. То, что ШРСК платит за ${name === 'Завод' ? 'завод' : 'стройку'}, — `
        + `долг ${name === 'Завод' ? 'завода' : 'стройки'} перед ШРСК.\n\n`
        + `Без галочки деньги останутся на счёте «${name}» как долг. С галочкой «Деньги уже потрачены» `
        + `долг пропадёт — будто ${name === 'Завод' ? 'завод' : 'стройка'} потратил${name === 'Завод' ? '' : 'а'} свои деньги.\n\n`
        + `Всё равно отметить?`)) {
        box.checked = false;
        toggleTransferSpent();
        syncTransferHolder();
    }
}

// «Деньги уже потрачены»: за департамент оплатили напрямую, и одним действием
// нужны обе стороны — и выдача, и расход (ВГ, 15.08)
function toggleTransferSpent() {
    const spent = document.getElementById('trSpent').checked;
    document.getElementById('trSpentBlock').classList.toggle('hidden', !spent);
    document.getElementById('trSpentCategory').required = spent;
    syncTransferPay();
}

// ---------- «Оплата труда» / «Гонорар за ретрит»: кому и за какие месяцы (ВГ 27.11, мигр. 833) ----------
// Такая выплата — это выплата по ведомости: человек из сотрудников департамента-
// получателя, строки «месяц — сумма». Проводит fin_pay_payroll (перевод + расход +
// месяцы одной операцией). У оплаты труда человек обязателен, у гонорара — по желанию.
const PAY_CATEGORY_CODES = ['dept_labor', 'retreat_fee'];
const PAY_ONE_OFF = 'one_off';
let payPositions = null;   // fin_v_payroll_positions (видит только администратор финансов)
let trPay = { key: '', rows: [], people: [] };

async function loadPayPositions() {
    if (payPositions) return;
    const { data, error } = await Layout.db.from('fin_v_payroll_positions')
        .select('id, vaishnava_id, employee_name, department_id, department_name, currency_code, effective_from, is_current');
    payPositions = error ? [] : (data || []);
}

function trPayCategory() {
    if (!document.getElementById('trSpent').checked || !payPositions?.length) return null;
    const id = document.getElementById('trSpentCategory').value;
    const code = FinUtils.refs.categories.find(c => c.id === id)?.code;
    return PAY_CATEGORY_CODES.includes(code) ? code : null;
}

// Сотрудники департамента-получателя в его валюте: одна строка на человека,
// позиция — текущая (или последняя), месяцы — от начала работы
function trPayPeople() {
    const dept = transferDept('trTarget');
    const cur = accCurrency('trTarget');
    const by = new Map();
    for (const p of payPositions || []) {
        if (!dept || p.department_id !== dept || p.currency_code !== cur) continue;
        const x = by.get(p.vaishnava_id) || { vaishnava_id: p.vaishnava_id, name: p.employee_name, positions: [] };
        x.positions.push(p);
        by.set(p.vaishnava_id, x);
    }
    return [...by.values()].map(x => {
        x.positions.sort((a, b) => (a.effective_from || '').localeCompare(b.effective_from || ''));
        x.payPosition = x.positions.find(p => p.is_current) || x.positions[x.positions.length - 1];
        x.start = x.positions[0].effective_from;
        return x;
    }).sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ru'));
}

function syncTransferPay() {
    const code = trPayCategory();
    const block = document.getElementById('trPayBlock');
    const sel = document.getElementById('trPayPerson');
    block.classList.toggle('hidden', !code);
    if (!code) { sel.required = false; trPay.key = ''; return; }
    const people = trPayPeople();
    const key = `${code}|${transferDept('trTarget')}|${accCurrency('trTarget')}`;
    if (trPay.key !== key) {
        const prev = sel.value;
        trPay = { key, rows: [], people };
        // Разовая выплата (волонтёру, премия) — мимо ведомости, простым расходом (ВГ 27.11)
        sel.innerHTML = (code === 'dept_labor'
            ? `<option value="">— выберите —</option>`
            : `<option value="">— не из ведомости (только ретрит) —</option>`)
            + people.map(x => `<option value="${x.vaishnava_id}">${e(x.name)}</option>`).join('')
            + (code === 'dept_labor' ? `<option value="${PAY_ONE_OFF}">Разовая — вне ведомости (волонтёру, премия)</option>` : '');
        if (people.some(x => x.vaishnava_id === prev)) sel.value = prev;
    }
    sel.required = code === 'dept_labor' && people.length > 0;
    const deptName = (document.getElementById('trTarget').selectedOptions[0]?.textContent || '').replace(/\s*\(.*$/, '');
    const hint = document.getElementById('trPayHint');
    hint.className = 'text-xs mt-1';
    if (!people.length) {
        hint.classList.add(code === 'dept_labor' ? 'text-warning' : 'opacity-60');
        hint.textContent = code === 'dept_labor'
            ? `⚠ В ведомости «${deptName}» никого нет. Добавьте человека в Финансы → Зарплата, тогда выплата встанет в ведомость. Без этого пройдёт простым расходом.`
            : `В ведомости «${deptName}» никого нет — гонорар пройдёт расходом по ретриту.`;
    } else if (sel.value === PAY_ONE_OFF) {
        hint.classList.add('opacity-60');
        hint.textContent = 'Пройдёт простым расходом, в ведомость не попадёт. Кому — напишите в комментарии, месяц — в строках ниже (не в комментарии).';
    } else {
        hint.textContent = '';
    }
    sel.classList.toggle('hidden', !people.length);
    onTransferPayPerson();
}

async function onTransferPayPerson() {
    const person = trPayPerson();
    const wrap = document.getElementById('trPayMonthsWrap');
    const oneOff = trPayOneOff();
    wrap.classList.toggle('hidden', !person && !oneOff);
    // Разовая вне ведомости: месяцы тоже указываются — каждая строка своим расходом «за <месяц>»
    if (oneOff) {
        if (trPay.person !== PAY_ONE_OFF || !trPay.rows.length) {
            trPay.person = PAY_ONE_OFF;
            const date = document.getElementById('trDate').value || FinUtils.todayISO();
            trPay.rows = [{ month: date.slice(0, 7), amount: trPayTotal() || null }];
        }
        renderTrPayMonths();
        return;
    }
    if (!person) { trPay.rows = []; trPay.person = null; return; }
    if (trPay.person === person.vaishnava_id && trPay.rows.length) { renderTrPayMonths(); return; }
    trPay.person = person.vaishnava_id;
    const date = document.getElementById('trDate').value || FinUtils.todayISO();
    trPay.rows = [{ month: await oldestUnpaidMonth(person, date), amount: trPayTotal() || null }];
    if (trPay.person === person.vaishnava_id) renderTrPayMonths();
}

function trPayOneOff() {
    return trPayCategory() === 'dept_labor' && document.getElementById('trPayPerson').value === PAY_ONE_OFF;
}

// «за октябрь 2026» — по этим словам «Итоги» относят оплату труда к месяцу
function trPayMonthText(key) {
    const [y, mo] = key.split('-').map(Number);
    return `за ${new Date(y, mo - 1, 1).toLocaleDateString('ru-RU', { month: 'long' })} ${y}`;
}

function trPayPerson() {
    if (!trPayCategory()) return null;
    const id = document.getElementById('trPayPerson').value;
    return trPay.people.find(x => x.vaishnava_id === id) || null;
}

// Сумма выплаты — то, что легло на счёт департамента
function trPayTotal() {
    const differ = accCurrency('trSource') !== accCurrency('trTarget');
    return Math.round(Number(document.getElementById(differ ? 'trTargetAmount' : 'trAmount').value || 0) * 100) / 100;
}

// Самый старый месяц, где начислено больше, чем уже разложено выплатами (как в ведомости)
async function oldestUnpaidMonth(person, dateISO) {
    const ids = person.positions.map(p => p.id);
    const [acc, pay] = await Promise.all([
        Layout.db.from('fin_v_payroll_accruals').select('period, amount').in('position_id', ids),
        Layout.db.from('fin_v_payroll_payments').select('is_reversed, periods').in('position_id', ids)
    ]);
    const m = new Map();
    for (const a of acc.data || []) m.set(a.period.slice(0, 7), (m.get(a.period.slice(0, 7)) || 0) + Number(a.amount));
    for (const p of pay.data || []) {
        if (p.is_reversed) continue;
        for (const x of p.periods || []) m.set(x.period.slice(0, 7), (m.get(x.period.slice(0, 7)) || 0) - Number(x.amount));
    }
    return [...m.keys()].sort().find(k => m.get(k) > 0.005) || dateISO.slice(0, 7);
}

// Месяцы для разовой оплаты труда: 10 месяцев назад … следующий от даты выплаты.
// «Итоги» берут месяц из «за <месяц>», а год угадывают по дате — дальше нельзя (мигр. 834)
function laborMonthKeys(dateISO) {
    const d0 = DateUtils.parseDate(dateISO || FinUtils.todayISO());
    const keys = [];
    for (let i = 1; i >= -10; i--) {
        const d = new Date(d0.getFullYear(), d0.getMonth() + i, 1);
        keys.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    }
    return keys;
}

function monthOptionsHtml(keys, selected) {
    return keys.map(k => {
        const [y, mo] = k.split('-').map(Number);
        const name = new Date(y, mo - 1, 1).toLocaleDateString('ru-RU', { month: 'long' });
        return `<option value="${k}" ${k === selected ? 'selected' : ''}>${name} ${y}</option>`;
    }).join('');
}

function trPayMonthOptions(selected) {
    if (trPayOneOff()) {
        return monthOptionsHtml(laborMonthKeys(document.getElementById('trDate').value), selected);
    }
    const now = new Date();
    const start = trPayPerson()?.start ? DateUtils.parseDate(trPayPerson().start)
        : new Date(now.getFullYear(), now.getMonth() - 12, 1);
    const keys = [];
    for (let d = new Date(now.getFullYear(), now.getMonth() + 1, 1);
         d >= new Date(start.getFullYear(), start.getMonth(), 1) && keys.length < 36;
         d = new Date(d.getFullYear(), d.getMonth() - 1, 1)) {
        keys.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    }
    if (selected && !keys.includes(selected)) keys.push(selected);
    return keys.map(k => {
        const [y, mo] = k.split('-').map(Number);
        const name = new Date(y, mo - 1, 1).toLocaleDateString('ru-RU', { month: 'long' });
        return `<option value="${k}" ${k === selected ? 'selected' : ''}>${name} ${y}</option>`;
    }).join('');
}

function renderTrPayMonths() {
    const box = document.getElementById('trPayMonths');
    box.innerHTML = trPay.rows.map((r, i) => `
        <div class="flex gap-2 mb-1" data-tm-row="${i}">
            <select class="select select-bordered select-sm flex-1 min-w-0" data-tm="month">${trPayMonthOptions(r.month)}</select>
            <input type="number" class="input input-bordered input-sm w-28" min="0" step="0.01" data-tm="amount" value="${r.amount ?? ''}">
            ${trPay.rows.length > 1 ? `<button type="button" class="btn btn-ghost btn-sm px-2" data-tm="del" title="${e(t('delete'))}">✕</button>` : ''}
        </div>`).join('')
        + `<button type="button" class="link link-primary text-sm" data-tm="add">+ Добавить месяц</button>
           <div class="text-xs mt-1" data-tm="status"></div>`;
    updateTrPayStatus();
}

function readTrPayMonths() {
    document.querySelectorAll('#trPayMonths [data-tm-row]').forEach(row => {
        const r = trPay.rows[Number(row.dataset.tmRow)];
        r.month = row.querySelector('[data-tm="month"]').value;
        const v = row.querySelector('[data-tm="amount"]').value;
        r.amount = v === '' ? null : Math.round(Number(v) * 100) / 100;
    });
}

function trPayMonthsError() {
    const rows = trPay.rows;
    if (!rows.length || rows.some(r => !r.month || !(r.amount > 0))) return 'У каждого месяца нужна сумма';
    if (new Set(rows.map(r => r.month)).size !== rows.length) return 'Один и тот же месяц указан дважды';
    const sum = Math.round(rows.reduce((s, r) => s + r.amount, 0) * 100) / 100;
    const total = trPayTotal();
    if (Math.abs(sum - total) > 0.005) {
        const c = accCurrency('trTarget');
        return `По месяцам ${FinUtils.fmtMoney(sum, c)}, а выплата ${FinUtils.fmtMoney(total, c)}`;
    }
    return null;
}

function updateTrPayStatus() {
    const box = document.querySelector('#trPayMonths [data-tm="status"]');
    if (!box) return;
    const err = trPayMonthsError();
    box.innerHTML = err ? `<div class="text-error">⚠ ${e(err)}</div>` : '';
}

// Сумма перевода поменялась — одна строка месяца идёт за ней сама
function syncTrPayAmount() {
    if (trPay.rows.length !== 1 || !(trPayPerson() || trPayOneOff())) return;
    trPay.rows[0].amount = trPayTotal() || null;
    const inp = document.querySelector('#trPayMonths [data-tm="amount"]');
    if (inp) inp.value = trPay.rows[0].amount ?? '';
    updateTrPayStatus();
}

// Сумму не ввели (или её ставило само окно) — она равна сумме по месяцам (ВГ 27.11).
// Введённую руками не трогаем: расхождение покажет предупреждение
function autoFillTrAmount() {
    const differ = accCurrency('trSource') !== accCurrency('trTarget');
    const field = document.getElementById(differ ? 'trTargetAmount' : 'trAmount');
    if (field.value !== '' && !trPay.amountAuto) return;
    const sum = Math.round(trPay.rows.reduce((s, r) => s + (r.amount || 0), 0) * 100) / 100;
    field.value = sum > 0 ? sum : '';
    trPay.amountAuto = true;
    syncTrFx(field.id);
    updateTransferRecap();
}

function bindTrPayMonths() {
    const box = document.getElementById('trPayMonths');
    box.addEventListener('input', () => { readTrPayMonths(); autoFillTrAmount(); updateTrPayStatus(); });
    box.addEventListener('change', () => { readTrPayMonths(); autoFillTrAmount(); updateTrPayStatus(); });
    // Сумму ввели руками — дальше окно её не меняет
    ['trAmount', 'trTargetAmount'].forEach(id => document.getElementById(id)
        .addEventListener('input', () => { trPay.amountAuto = false; }));
    box.addEventListener('click', ev => {
        const btn = ev.target.closest('button[data-tm]');
        if (!btn) return;
        readTrPayMonths();
        if (btn.dataset.tm === 'add') {
            const last = trPay.rows[trPay.rows.length - 1]?.month || FinUtils.todayISO().slice(0, 7);
            const d = DateUtils.parseDate(`${last}-01`);
            const next = DateUtils.toISO(new Date(d.getFullYear(), d.getMonth() + 1, 1)).slice(0, 7);
            const left = Math.round((trPayTotal() - trPay.rows.reduce((s, r) => s + (r.amount || 0), 0)) * 100) / 100;
            trPay.rows.push({ month: next, amount: left > 0 ? left : null });
        } else if (btn.dataset.tm === 'del') {
            trPay.rows.splice(Number(btn.closest('[data-tm-row]').dataset.tmRow), 1);
        }
        autoFillTrAmount();
        renderTrPayMonths();
    });
}

// Получатель никогда не совпадает с источником: источник исключён из списка
function rebuildTransferTarget() {
    const src = document.getElementById('trSource').value;
    const tgt = document.getElementById('trTarget');
    const prev = tgt.value;
    tgt.innerHTML = FinUtils.accountOptions(prev !== src ? prev : undefined, a => a.account_id !== src);
}

function accCurrency(selectId) {
    const sel = document.getElementById(selectId);
    return sel.selectedOptions[0]?.dataset?.currency || '';
}

function updateTransferCurrency() {
    const differ = accCurrency('trSource') !== accCurrency('trTarget');
    document.getElementById('trTargetAmountWrap').classList.toggle('hidden', !differ);
    document.getElementById('trTargetAmount').required = differ;
}

// Курс обмена, ₹ за единицу валюты (ВГ, 02.01.2027). Покупаем валюту — стоит общий курс
// на дату операции, продаём — курс договорной, вводят сами. Введённые руками суммы
// не меняем: обе введены — курс считается по ним. Новый курс пересчитывает рупии.
let trRates = [];   // общие курсы, свежие сверху
let trFx = { key: '', hand: {}, rateHand: false };

async function loadTrRates() {
    const { data } = await Layout.db.from('fin_v_exchange_rates').select('from_currency, rate, effective_date')
        .is('object_id', null).order('effective_date', { ascending: false });
    trRates = data || [];   // нет доступа к курсам — поле пустое, суммы вводят как раньше
}

// Поля сумм пары «₹ и валюта»; null — обмена с рупиями нет
function trFxPair() {
    const from = accCurrency('trSource'), to = accCurrency('trTarget');
    if (!from || !to || from === to || (from !== 'INR' && to !== 'INR')) return null;
    const buy = from === 'INR';
    return { buy, cur: buy ? to : from, inrId: buy ? 'trAmount' : 'trTargetAmount', curId: buy ? 'trTargetAmount' : 'trAmount' };
}

function trGeneralRate(cur) {
    const date = document.getElementById('trDate').value || FinUtils.todayISO();
    return trRates.find(r => r.from_currency === cur && r.effective_date <= date);
}

// Рупии — вниз до 10 ₹ (мелочь меньше 10 ₹ — как есть)
function trRoundInr(v) {
    const r = Math.floor(v / 10 + 1e-6) * 10;
    return r || Math.round(v * 100) / 100;
}

// changed: 'trAmount' | 'trTargetAmount' | 'trRate' — что ввели; без него — сменились счета или дата
function syncTrFx(changed) {
    const field = id => document.getElementById(id);
    const pair = trFxPair(), rateEl = field('trRate');
    if (changed && changed !== 'trRate') trFx.hand[changed] = field(changed).value !== '';
    const key = pair ? `${pair.buy}|${pair.cur}` : '';
    if (key !== trFx.key) {
        // Посчитанное по прежнему курсу к новой паре валют не относится
        if (trFx.key) ['trAmount', 'trTargetAmount'].forEach(id => { if (!trFx.hand[id]) field(id).value = ''; });
        trFx.key = key;
        trFx.rateHand = false;
    }
    field('trRateWrap').classList.toggle('hidden', !pair);
    if (!pair) { rateEl.value = ''; return; }

    const { buy, cur, inrId, curId } = pair;
    const general = trGeneralRate(cur);
    field('trRateLabel').textContent = `Курс, ₹ за 1 ${FinUtils.symbol(cur)}`;
    field('trRateHint').textContent = general
        ? `Общий курс ${Number(general.rate).toLocaleString('ru-RU', { maximumFractionDigits: 4 })} от ${DateUtils.formatShort(DateUtils.parseDate(general.effective_date))}` : '';

    const val = id => Number(field(id).value) || 0;
    if (changed === 'trRate') {
        trFx.rateHand = rateEl.value !== '';
        if (!val('trRate')) return;
        if (trFx.hand[curId]) trFx.hand[inrId] = false;
    } else if (trFx.hand[inrId] && trFx.hand[curId]) {
        rateEl.value = val(inrId) && val(curId) ? Math.round(val(inrId) / val(curId) * 10000) / 10000 : '';
        trFx.rateHand = false;
        return;
    } else if (!trFx.rateHand) {
        rateEl.value = buy && general ? Number(general.rate) : '';
    }
    // Введённую сумму стёрли — стираем и посчитанную по ней
    if (!trFx.hand[inrId] && !trFx.hand[curId]) { field(inrId).value = field(curId).value = ''; return; }
    const rate = val('trRate');
    if (trFx.hand[inrId]) field(curId).value = rate && val(inrId) ? Math.round(val(inrId) / rate * 100) / 100 : '';
    else field(inrId).value = rate && val(curId) ? trRoundInr(val(curId) * rate) : '';
}

// Живое резюме перевода: «₹ 5 000 · Касса → Ашиш» (снимает страх ошибки)
function updateTransferRecap() {
    const el = document.getElementById('trRecap');
    if (!el) return;
    const amount = Number(document.getElementById('trAmount').value);
    const src = document.getElementById('trSource').selectedOptions[0];
    const tgt = document.getElementById('trTarget').selectedOptions[0];
    if (!amount || !src || !tgt) { el.textContent = ''; return; }
    // Срезаем только последнюю скобку (остаток), валюта в названии остаётся: «Касса (₹)»
    const name = o => (o.textContent || '').replace(/\s*\([^()]*\)\s*$/, '');
    let text = `${FinUtils.fmtMoney(amount, src.dataset.currency)} · ${name(src)} → ${name(tgt)}`;
    // Разные валюты: показать и сумму получения — «… · € 100»
    if (src.dataset.currency !== tgt.dataset.currency) {
        const got = Number(document.getElementById('trTargetAmount').value);
        if (got) text += ` · ${FinUtils.fmtMoney(got, tgt.dataset.currency)}`;
    }
    el.textContent = text;
}

async function submitTransfer(ev) {
    ev.preventDefault();
    const source = document.getElementById('trSource').value;
    const target = document.getElementById('trTarget').value;
    if (!target || source === target) {
        Layout.showNotification(t('fin_same_account_error'), 'error');
        return;
    }
    const differ = accCurrency('trSource') !== accCurrency('trTarget');
    const spent = document.getElementById('trSpent').checked;
    const категория = document.getElementById('trSpentCategory').value;
    if (spent && !категория) {
        Layout.showNotification(t('fin_category'), 'error');
        return;
    }
    const debtName = spent && debtDeptOfAccount(target);
    if (debtName && !confirm(`Провести ${FinUtils.fmtMoney(differ ? document.getElementById('trTargetAmount').value : document.getElementById('trAmount').value, accCurrency('trTarget'))} как расход «${debtName}»?\n\n`
        + `Долг ${debtName === 'Завод' ? 'завода' : 'стройки'} перед ШРСК на эту сумму НЕ появится.`)) return;
    const дата = document.getElementById('trDate').value;
    if (spent && !await FinUtils.checkFutureObject([document.getElementById('trSpentObject')], дата)) return;
    const комментарий = document.getElementById('trComment').value || null;
    const держатель = transferHolderValue(TR_SIDES[1]);
    const сКого = transferHolderValue(TR_SIDES[0]);

    // Разовая вне ведомости: месяцы проверяем до перевода
    const oneOff = spent && trPayOneOff();
    if (oneOff) {
        readTrPayMonths();
        const perr = trPayMonthsError();
        if (perr) { Layout.showNotification(perr, 'error'); return; }
    }

    // Оплата труда / гонорар человеку из ведомости — выплатой по ведомости (833):
    // перевод, расход и месяцы одной операцией, выплата видна в Зарплате
    const payPerson = spent && trPayPerson();
    if (payPerson) {
        if (differ) {
            Layout.showNotification('Выплата по ведомости — только в одной валюте. Разные валюты — сначала обмен, потом выплата.', 'error');
            return;
        }
        if (transferHolderShown(TR_SIDES[0])) {
            Layout.showNotification('Выплату по ведомости с кассы нескольких держателей не проводим — выдайте из Кассы.', 'error');
            return;
        }
        readTrPayMonths();
        const perr = trPayMonthsError();
        if (perr) { Layout.showNotification(perr, 'error'); return; }
        const res = await FinUtils.rpc('fin_pay_payroll', {
            position_id: payPerson.payPosition.id,
            amount: document.getElementById('trAmount').value,
            withhold_amount: null,
            occurred_on: дата,
            comment: комментарий,
            periods: trPay.rows.map(r => ({ period: `${r.month}-01`, amount: r.amount })),
            source_account_id: source,
            category_code: trPayCategory(),
            object_id: document.getElementById('trSpentObject').value || null
        });
        if (!FinUtils.handleResult(res)) return;
        requestIds.transfer = null;
        document.getElementById('transferModal').close();
        highlightNext = true;
        await FinUtils.reloadAccounts();
        await loadTable();
        return;
    }

    const transfer = {
        request_id: requestIds.transfer,
        occurred_on: дата,
        source_account_id: source,
        target_account_id: target,
        source_amount: document.getElementById('trAmount').value,
        target_amount: differ ? document.getElementById('trTargetAmount').value : null,
        // Разовая за один месяц: у перевода тот же «… — за <месяц>», что у расхода — в ДДС они встают парой
        comment: oneOff && trPay.rows.length === 1
            ? (комментарий ? `${комментарий} — ` : '') + trPayMonthText(trPay.rows[0].month) : комментарий,
        ...(держатель ? { target_holder_person_id: держатель } : {}),
        ...(сКого ? { source_holder_person_id: сКого } : {})
    };

    // Деньги ушли сразу поставщику: выдача и расход получателя — одной операцией (908),
    // в учёте это «Траты других департаментов», ни у кого из держателей на руках не было
    const expense = (amount, comment) => ({
        request_id: FinUtils.newRequestId(),
        occurred_on: дата,
        comment,
        rows: [{
            id: FinUtils.newRequestId(),
            account_id: target,
            amount,
            category_id: категория,
            cost_center_id: null,
            object_id: document.getElementById('trSpentObject').value || null,
            contractor_id: null,
            payment_channel: null
        }]
    });
    let res;
    if (spent) {
        const expenses = oneOff
            // По расходу на каждый месяц: «<комментарий> — за октябрь 2026» (ВГ 27.11)
            ? trPay.rows.map(r => expense(r.amount, (комментарий ? `${комментарий} — ` : '') + trPayMonthText(r.month)))
            : [expense(differ ? document.getElementById('trTargetAmount').value
                              : document.getElementById('trAmount').value, комментарий)];
        res = await FinUtils.rpc('fin_create_transfer_spent', { transfer, expenses });
    } else {
        res = await FinUtils.rpc('fin_create_transfer', transfer);
    }
    if (!FinUtils.handleResult(res)) return;
    requestIds.transfer = null;

    document.getElementById('transferModal').close();
    highlightNext = true;
    await FinUtils.reloadAccounts();
    await loadTable();
}

// ==================== INIT ====================
async function init() {
    await Layout.init({ module: 'finance', menuId: 'fin_dds', itemId: 'fin_dds' });
    await FinUtils.loadRefs();
    ShopTreasurerBanner.show('shopHandoverBanner');
    const { data: fd } = await Layout.db.from('fin_departments').select('id, code').eq('change_float', true);
    floatDepts = fd || [];
    buildFilters();

    document.getElementById('expenseForm').addEventListener('submit', FinUtils.lockedSubmit(submitExpense));
    document.getElementById('incomeForm').addEventListener('submit', FinUtils.lockedSubmit(submitIncome));
    document.getElementById('transferForm').addEventListener('submit', FinUtils.lockedSubmit(submitTransfer));
    document.getElementById('reversalForm').addEventListener('submit', FinUtils.lockedSubmit(submitReversal));
    document.getElementById('analyticsForm').addEventListener('submit', FinUtils.lockedSubmit(submitAnalytics));
    document.getElementById('laborMonthForm').addEventListener('submit', FinUtils.lockedSubmit(submitLaborMonth));
    document.getElementById('reallocForm').addEventListener('submit', FinUtils.lockedSubmit(submitRealloc));
    document.getElementById('revNewDate').addEventListener('change', ev =>
        document.getElementById('revDateWrap').classList.toggle('hidden', !ev.target.checked));
    document.addEventListener('click', ev => {
        const att = ev.target.closest('[data-attachment-path]');
        if (att) FinUtils.openAttachment(att.dataset.attachmentPath);
    });
    document.getElementById('incIsDonation').addEventListener('change', updateIncomeCategoryList);
    document.getElementById('trSource').addEventListener('change', () => { rebuildTransferTarget(); updateTransferCurrency(); syncTrFx(); updateTransferRecap(); syncTransferHolder(); });
    document.getElementById('trTarget').addEventListener('change', () => { updateTransferCurrency(); syncTrFx(); updateTransferRecap(); syncTransferHolder(); });
    // Сначала курс, потом резюме и выплата — они читают уже пересчитанные суммы
    ['trAmount', 'trTargetAmount'].forEach(id => document.getElementById(id).addEventListener('input', () => syncTrFx(id)));
    document.getElementById('trRate').addEventListener('input', () => { syncTrFx('trRate'); updateTransferRecap(); syncTrPayAmount(); });
    document.getElementById('trDate').addEventListener('change', () => { syncTrFx(); updateTransferRecap(); syncTrPayAmount(); });
    document.getElementById('trAmount').addEventListener('input', updateTransferRecap);
    document.getElementById('trTargetAmount').addEventListener('input', updateTransferRecap);
    document.getElementById('trSpent').addEventListener('change', toggleTransferSpent);
    document.getElementById('trSpent').addEventListener('change', syncTransferHolder);
    document.getElementById('trSpent').addEventListener('change', checkDebtDeptSpent);
    document.getElementById('trTarget').addEventListener('change', checkDebtDeptSpent);
    // Оплата труда / гонорар: кому и за какие месяцы (833)
    document.getElementById('trSpentCategory').addEventListener('change', syncTransferPay);
    document.getElementById('trTarget').addEventListener('change', syncTransferPay);
    document.getElementById('trSource').addEventListener('change', syncTransferPay);
    document.getElementById('trPayPerson').addEventListener('change', syncTransferPay);
    document.getElementById('trAmount').addEventListener('input', syncTrPayAmount);
    document.getElementById('trTargetAmount').addEventListener('input', syncTrPayAmount);
    bindTrPayMonths();
    bindExpPayMonths();
    document.getElementById('expenseModal').addEventListener('input', updateExpenseRecap);
    document.getElementById('expenseModal').addEventListener('change', updateExpenseRecap);
    // Сменили счёт в строке расхода — канал этой строки встаёт по счёту
    document.getElementById('expenseModal').addEventListener('change', ev => {
        if (!ev.target.classList.contains('exp-account')) return;
        ev.target.closest('.exp-row').querySelector('.exp-channel').value = каналСчёта(ev.target.value);
        syncExpenseHolders();
    });
    document.getElementById('expenseModal').addEventListener('change', ev => {
        if (ev.target.classList.contains('exp-object')) {
            ev.target.closest('.exp-row').dataset.objectAuto = '0';
        } else if (ev.target.classList.contains('exp-account')) {
            maybeSuggestExpenseObject(ev.target.closest('.exp-row'));
        }
    });
    document.getElementById('expRows').addEventListener('change', syncExpenseRefund);
    document.getElementById('expRows').addEventListener('click', ev => {
        const btn = ev.target.closest('[data-exp-refund]');
        if (btn) openRefundRetreat(btn.closest('.exp-row'));
    });
    document.getElementById('expDate').addEventListener('change', () => {
        document.querySelectorAll('#expRows .exp-row').forEach(maybeSuggestExpenseObject);
    });
    // Сменили счёт в строке прихода — канал этой строки встаёт по счёту
    document.getElementById('incRows').addEventListener('change', ev => {
        if (!ev.target.classList.contains('inc-account')) return;
        ev.target.closest('.inc-row').querySelector('.inc-channel').value = каналСчёта(ev.target.value);
    });
    FinUtils.attachPersonSearch(document.getElementById('incDonorSearch'), document.getElementById('incDonorId'));
    FinUtils.attachPersonSearch(document.getElementById('incParticipantSearch'), document.getElementById('incParticipantId'));
    document.getElementById('incCategory').addEventListener('change', syncParticipantBlock);
    document.getElementById('incCafeWrap').addEventListener('input', ev => {
        if (ev.target.id === 'incCafeIssue') cafeIssueManual = true;
        syncCafeTotal();
    });
    document.getElementById('incomeModal').addEventListener('input', syncShopBlock);
    document.getElementById('incomeModal').addEventListener('change', syncShopBlock);
    document.getElementById('incCategory').addEventListener('change', maybeSuggestIncomeObject);
    document.getElementById('incDate').addEventListener('change', maybeSuggestIncomeObject);
    document.getElementById('incDate').addEventListener('change', () => { if (isCafeIncome()) loadCafeFloat(); });
    document.getElementById('incObject').addEventListener('change', () => { incObjectAuto = false; });
    // Остаток плательщика зависит от общей суммы и валюты счёта
    document.getElementById('incAmount').addEventListener('input', updateSplitRecap);
    document.getElementById('incAccount').addEventListener('change', updateSplitRecap);
    document.getElementById('incomeModal').addEventListener('input', updateIncomeRecap);
    document.getElementById('incomeModal').addEventListener('change', updateIncomeRecap);

    // Esc не должен молча терять введённые данные
    const guardDialog = (dlgId, isDirty) => document.getElementById(dlgId).addEventListener('cancel', ev => {
        if (isDirty() && !confirm(t('fin_confirm_discard'))) ev.preventDefault();
    });
    guardDialog('expenseModal', () => [...document.querySelectorAll('#expRows .exp-amount')].some(i => i.value));
    guardDialog('incomeModal', () => incomeParts().some(p => p.amount.value) || cafeParts().length > 0);
    guardDialog('transferModal', () => !!document.getElementById('trAmount').value);

    const ddsBody = document.getElementById('ddsBody');
    ddsBody.addEventListener('click', ev => {
        const row = ev.target.closest('tr[data-op]');
        if (row) toggleDetails(row.dataset.op, row.dataset.key || row.dataset.op);
    });
    // Enter/Space на строке — разворот (клавиатурная навигация)
    ddsBody.addEventListener('keydown', ev => {
        if (ev.key !== 'Enter' && ev.key !== ' ') return;
        const row = ev.target.closest('tr[data-op]');
        if (row) { ev.preventDefault(); toggleDetails(row.dataset.op, row.dataset.key || row.dataset.op); }
    });

    // Основной вид — «Движение денег» (money-flow.js); прежний журнал — запасной, ?old=1
    const params = new URLSearchParams(window.location.search);
    if (MoneyFlow.wanted()) await MoneyFlow.mount(document.getElementById('moneyFlow'), FinDds);
    else await loadTable();

    // Переход со страницы «Счета»: ?action=transfer&source=<id>
    if (params.get('action') === 'transfer') openTransfer(params.get('source') || undefined);
    // Быстрые действия с главной: ?new=expense|income|transfer
    const openForm = { expense: openExpense, income: openIncome, transfer: openTransfer };
    if (openForm[params.get('new')]) openForm[params.get('new')]();
    if (params.get('receipt')) await openFromReceipt(params.get('receipt'), params.get('account'));

    // Deep-link на операцию: ?op=<id> — разворот + подсветка + автоскролл (общий режим)
    const opId = params.get('op');
    if (opId && !window.MoneyFlow?.active) {
        const row = document.querySelector(`tr[data-op="${opId}"]`);
        if (row) {
            row.scrollIntoView({ block: 'center', behavior: 'smooth' });
            row.classList.add('fin-new-row');
            toggleDetails(opId);
        }
    }
}

// Калькулятор купюр: валюта — по счёту строки; у перевода — источник, у суммы получения — получатель
window.CashCalc = Object.assign(window.CashCalc || {}, {
    currencyOf(input) {
        const sel = input.closest('.inc-row')?.querySelector('.inc-account')
            || input.closest('.exp-row')?.querySelector('.exp-account')
            || document.getElementById({ trAmount: 'trSource', trTargetAmount: 'trTarget' }[input.id] || 'incAccount');
        return FinUtils.refs.accounts.find(a => a.account_id === sel?.value)?.currency_code;
    }
});

// Для карточки нового вида: запись со строками, чеками и действиями, которых там нет своих
async function loadOp(opId) {
    const [{ data: ops }, { data: rows }, { data: atts }] = await Promise.all([
        Layout.db.from('fin_v_operations').select('*').eq('operation_id', opId).limit(1),
        Layout.db.from('fin_v_account_ledger').select('*').eq('operation_id', opId).order('ledger_seq'),
        Layout.db.from('fin_v_attachments').select('*').eq('parent_type', 'operation').eq('parent_id', opId)
    ]);
    const op = ops?.[0];
    if (!op) return null;
    opsById[opId] = op;
    postingsById = { ...postingsById, ...Object.fromEntries((rows || []).map(p => [p.posting_id, p])) };
    const btn = (label, action) => `<button class="btn btn-ghost btn-xs" onclick="${action}">${label}</button>`;
    const live = !op.is_reversed && op.type !== 'reversal';
    // Несколько строк или оплата участника: статья правится у каждой строки отдельно
    const byRow = live && !['refund', 'transfer', 'opening', 'reconciliation_adjustment'].includes(op.type) && (rows.length > 1 || op.type === 'payment');
    return {
        lines: byRow ? `<p class="s" style="margin-top:8px">Статья и ретрит: ${rows.map(p =>
            `<button class="pen" onclick="FinDds.openAnalytics('${p.posting_id}')">${e(p.category_name || p.account_name)}, ${FinUtils.fmtMoney(Math.abs(p.signed_amount), p.currency_code)}</button>`).join(' ')}</p>` : '',
        atts: FinUtils.attachmentsHtml(atts),
        buttons: `<label class="btn btn-ghost btn-xs">${t('fin_attach_file')}<input type="file" class="hidden" accept="image/jpeg,image/png,image/webp,application/pdf" onchange="FinDds.attachFile(this, '${opId}')"></label>`
            + (live && ['expense', 'income', 'donation'].includes(op.type) ? btn(t('fin_repeat'), `FinDds.repeatOperation('${opId}')`) : '')
            + laborMonthButtonHtml(op, rows)
            + (live && op.type === 'payment' ? btn(t('fin_realloc_action'), `FinDds.openRealloc('${opId}')`) : '')
    };
}

// «Внести правильную» вместо отменённой: форма по образцу, при ошибке в валюте — сразу другой счёт
async function repeat(opId, accountId) {
    const op = opsById[opId];
    const set = (el, id) => { if (!id) return; setSel(el, id); el.dispatchEvent(new Event('change', { bubbles: true })); };
    if (op?.type === 'transfer') {
        const rows = Object.values(postingsById).filter(p => p.operation_id === opId);
        const out = rows.find(p => Number(p.signed_amount) < 0), inn = rows.find(p => Number(p.signed_amount) > 0);
        openTransfer(out?.account_id);
        set(document.getElementById('trTarget'), inn?.account_id);
        document.getElementById('trAmount').value = Math.abs(Number(out?.signed_amount || 0)) || '';
        document.getElementById('trAmount').dispatchEvent(new Event('input', { bubbles: true }));
        // Обмен повторяем с той же суммой получения, а не с подсказкой по курсу
        if (inn && inn.currency_code !== out?.currency_code) {
            document.getElementById('trTargetAmount').value = Number(inn.signed_amount);
            document.getElementById('trTargetAmount').dispatchEvent(new Event('input', { bubbles: true }));
        }
        document.getElementById('trComment').value = op.comment || '';
    } else {
        await repeatOperation(opId);
        set(op?.type === 'expense' ? document.querySelector('#expRows .exp-account') : document.getElementById('incAccount'), accountId);
    }
    // Ошибка найдена позже — правильная запись встаёт на дату самой операции
    const date = document.getElementById({ transfer: 'trDate', expense: 'expDate' }[op?.type] || 'incDate');
    date.value = op.occurred_on;
    if (op.type === 'transfer') syncTrFx();   // общий курс — на дату операции
}

window.FinDds = { loadOp, repeat, openLaborMonth, openExpense, openIncome, openTransfer, addExpenseRow, addIncomeRow,addPayeeRow, openReversal, openRealloc, addReallocRow, openAnalytics, attachFile, updateRecap: () => { updateExpenseRecap(); syncExpensePay(); }, repeatOperation };
init();
})();
