// ==================== ФИНАНСЫ: ДОЛЖНИКИ (мигр. 1022) ====================
// Выдано в долг конкретному человеку. Деньги ШРСК: выдача и возврат — переводы ДДС,
// не расход и не доход. Вкладка «Должники» на странице «Счета».
(function() {
'use strict';

const e = str => Layout.escapeHtml(str);
const $ = id => document.getElementById(id);
const money = (v, cur) => FinUtils.fmtMoney(v, cur);
const fmtD = iso => DateUtils.formatShort(DateUtils.parseDate(iso));
const round2 = v => Math.round(v * 100) / 100;
const isAdmin = () => !!window.hasPermission?.('fin_admin');

let people = [];        // [{ id, name, moves, sums: { INR: 17950 }, since, what }]
let current = null;     // открытый человек
let kind = null;        // 'lend' | 'return'
let requestId = null;   // один на открытое окно: повторное нажатие не проведёт дважды

// В ДДС комментарий начинается с «В долг: Имя — …», здесь имя уже в заголовке
const purpose = m => (m.comment || '').replace(/^(В долг|Возврат долга): [^—]*(— )?/, '').replace(/ · Пояснение[\s\S]*$/, '').trim();
const owed = p => Object.entries(p.sums).filter(([, v]) => v !== 0);
const sumsHtml = list => list.map(([c, v]) => `<div class="whitespace-nowrap">${money(v, c)}</div>`).join('');

function group(rows) {
    const byId = {};
    rows.forEach(r => {
        const p = byId[r.person_id] ||= { id: r.person_id, name: r.person_name || 'Без имени', moves: [], sums: {}, since: null, what: '' };
        const before = owed(p).length;
        p.sums[r.currency_code] = round2((p.sums[r.currency_code] || 0) + Number(r.amount));
        if (r.is_reversed || r.is_reversal) { p.moves.push(r); return; }
        if (!before && r.amount > 0) p.since = r.occurred_on;     // с какого числа висит нынешний долг
        if (r.amount > 0) p.what = purpose(r);
        p.moves.push(r);
    });
    return Object.values(byId).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

async function load() {
    $('dbBody').innerHTML = `<tr><td colspan="5" class="text-center py-8"><span class="loading loading-spinner loading-md"></span></td></tr>`;
    const { data, error } = await Layout.db.rpc('fin_debtors');
    if (error) { Layout.handleError(error, 'Должники'); return; }
    people = group(data || []);
    if (current) current = people.find(p => p.id === current.id) || null;
    render();
}

function render() {
    const total = {};
    people.forEach(p => owed(p).forEach(([c, v]) => { total[c] = round2((total[c] || 0) + v); }));
    $('dbTotal').innerHTML = Object.keys(total).length ? FinUtils.fmtAmountsByCurrency(total) : 'Никто';
    const list = people.filter(p => owed(p).length || $('dbShowClosed').checked);
    $('dbBody').innerHTML = list.map(p => {
        const debt = owed(p);
        return `<tr class="cursor-pointer hover:bg-base-200 ${debt.length ? '' : 'opacity-60'}" data-db="open" data-id="${p.id}">
            <td class="font-medium">${e(p.name)}</td>
            <td class="text-sm whitespace-pre-line">${e(p.what)}</td>
            <td class="whitespace-nowrap">${debt.length && p.since ? fmtD(p.since) : ''}</td>
            <td class="text-right font-mono font-semibold">${sumsHtml(debt) || 'Всё вернули'}</td>
            <td class="text-right">${debt.length && isAdmin() ? `<button type="button" class="btn btn-success btn-sm" data-db="return" data-id="${p.id}">Вернули</button>` : ''}</td>
        </tr>`;
    }).join('') || `<tr><td colspan="5" class="text-center py-10 opacity-60">Сейчас никто не должен</td></tr>`;
}

function openPerson(id) {
    current = people.find(p => p.id === id);
    if (!current) return;
    const debt = owed(current);
    $('dbpTitle').innerHTML = `<a class="link link-hover" href="../vaishnavas/person.html?id=${current.id}">${e(current.name)}</a>`;
    $('dbpBalance').innerHTML = debt.length ? `<div class="text-sm font-normal font-sans opacity-70">Долг перед ШРСК</div>${sumsHtml(debt)}` : 'Всё вернули';
    $('dbpActions').innerHTML = isAdmin()
        ? (debt.length ? `<button type="button" class="btn btn-success btn-sm" data-db="return" data-id="${id}">Вернули</button>` : '')
          + `<button type="button" class="btn btn-outline btn-sm" data-db="lend" data-id="${id}">Выдать ещё</button>` : '';
    $('dbpBody').innerHTML = [...current.moves].reverse().filter(m => !m.is_reversal).map(m => {
        const sum = money(Math.abs(m.amount), m.currency_code), off = m.is_reversed ? 'line-through opacity-50' : '';
        return `<tr>
            <td class="whitespace-nowrap ${off}">${fmtD(m.occurred_on)}</td>
            <td><div class="whitespace-pre-line ${off}">${e(purpose(m))}</div>
                <div class="text-xs opacity-70">${m.is_reversed ? 'Отменено' : `${m.amount > 0 ? 'Со счёта' : 'На счёт'}: ${e(m.account_name || '')}`} · <a class="link" href="dds.html?op=${m.operation_id}">в ДДС</a></div></td>
            <td class="text-right font-mono whitespace-nowrap ${off}">${m.amount > 0 ? sum : ''}</td>
            <td class="text-right font-mono whitespace-nowrap ${off}">${m.amount < 0 ? sum : ''}</td>
            <td class="text-right">${!m.is_reversed && isAdmin() ? `<button type="button" class="btn btn-ghost btn-xs text-error" data-db="cancel" data-op="${m.operation_id}">Отменить</button>` : ''}</td>
        </tr>`;
    }).join('');
    if (!$('dbPersonModal').open) $('dbPersonModal').showModal();
}

async function cancelMove(opId) {
    const m = current.moves.find(x => x.operation_id === opId);
    if (m.amount > current.sums[m.currency_code]) {
        Layout.showNotification('По этому долгу уже был возврат. Сначала отмените возврат', 'error');
        return;
    }
    const reason = prompt('Почему отменяете? Деньги вернутся туда, где были до этой записи.');
    if (!reason?.trim()) return;
    const res = await FinUtils.rpc('fin_create_reversal', {
        request_id: FinUtils.newRequestId(), original_operation_id: opId, occurred_on_policy: 'same_as_original', reason: reason.trim()
    });
    if (FinUtils.handleResult(res)) await refresh();
}

async function refresh() {
    await FinUtils.reloadAccounts();
    await load();
    if (current && $('dbPersonModal').open) openPerson(current.id);
}

// ==================== ВЫДАТЬ / ВЕРНУЛИ ====================
const accountCur = () => $('dbmAccount').selectedOptions[0]?.dataset.currency;

function openMove(k, id) {
    kind = k;
    current = id ? people.find(p => p.id === id) : null;
    requestId = FinUtils.newRequestId();
    const back = k === 'return';
    $('dbMoveForm').reset();
    $('dbmTitle').textContent = (back ? 'Возврат долга' : 'Выдать в долг') + (current ? `: ${current.name}` : '');
    $('dbmPersonBox').classList.toggle('hidden', !!current);
    $('dbmPersonId').value = current?.id || '';
    $('dbmAccountLabel').textContent = back ? 'Куда положили деньги' : 'Откуда взяли деньги';
    $('dbmCommentLabel').textContent = back ? 'Комментарий' : 'За что, когда вернёт';
    $('dbmDate').value = FinUtils.todayISO();
    // вернуть можно в той валюте, в которой должен; первой — рупиевая касса
    const debts = current ? Object.keys(current.sums).filter(c => current.sums[c] > 0) : [];
    const own = FinUtils.refs.accounts.find(a => a.name === 'Касса (₹)' && (!back || debts.includes('INR')));
    $('dbmAccount').innerHTML = '<option value="">— выберите —</option>'
        + FinUtils.accountOptions(own?.account_id, a => !back || debts.includes(a.currency_code));
    syncMove();
    $('dbMoveModal').showModal();
}

function syncMove(ev) {
    const cur = accountCur(), debt = current?.sums[cur] || 0, back = kind === 'return';
    if (back && ev?.target !== $('dbmAmount')) $('dbmAmount').value = debt || '';
    if (back) $('dbmAmount').max = debt || '';
    const amount = Number($('dbmAmount').value);
    if (!cur || !amount) { $('dbmRecap').innerHTML = ''; return; }
    const left = round2(back ? debt - amount : debt + amount);
    $('dbmRecap').innerHTML = `<div class="text-lg font-bold">${back ? 'Вернули' : 'Выдаём'}: ${money(amount, cur)}</div>
        <div class="text-sm ${left < 0 ? 'text-error font-semibold' : 'opacity-70'}">${left < 0 ? `Больше долга на ${money(-left, cur)}`
            : back && !left ? 'Долг закрыт полностью' : `Останется долг: ${money(left, cur)}`}</div>`;
}

async function submitMove(ev) {
    ev.preventDefault();
    if (!$('dbmPersonId').value) { Layout.showNotification('Выберите человека из списка', 'error'); return; }
    $('dbmSubmit').disabled = true;
    const res = await FinUtils.rpc('fin_debtor_move', {
        request_id: requestId, kind, person_id: $('dbmPersonId').value, account_id: $('dbmAccount').value,
        amount: $('dbmAmount').value, occurred_on: $('dbmDate').value, comment: $('dbmComment').value || null
    });
    $('dbmSubmit').disabled = false;
    if (!FinUtils.handleResult(res)) return;
    $('dbMoveModal').close();
    await refresh();
}

document.addEventListener('click', ev => {
    const el = ev.target.closest('[data-db]');
    if (!el) return;
    switch (el.dataset.db) {
        case 'open': openPerson(el.dataset.id); break;
        case 'lend': openMove('lend', el.dataset.id); break;
        case 'return': openMove('return', el.dataset.id); break;
        case 'cancel': cancelMove(el.dataset.op); break;
    }
});
$('dbShowClosed').addEventListener('change', render);
$('dbMoveForm').addEventListener('submit', submitMove);
['dbmAmount', 'dbmAccount'].forEach(id => $(id).addEventListener('input', syncMove));
FinUtils.attachPersonSearch($('dbmPerson'), $('dbmPersonId'));

window.FinDebtors = { load };
})();
