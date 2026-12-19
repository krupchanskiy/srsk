// ==================== ФИНАНСЫ: ДЕНЬГИ НА ХРАНЕНИИ (мигр. 923) ====================
// Чужие деньги отдельной пачкой: не деньги ШРСК, в остатки и «Итоги» не входят.
// Вкладка «На хранении» на странице «Счета»; только суперпользователи.
(function() {
'use strict';

const e = str => Layout.escapeHtml(str);
const KIND = {
    in: 'Принято на хранение',
    return: 'Возвращено хозяину',
    spent: 'Потрачено по поручению',
    to_shrsk: 'Передано в ШРСК'
};

let rows = [];
let current = null; // открытый в истории конверт

const fmtD = iso => iso ? DateUtils.formatShort(DateUtils.parseDate(iso)) : '';

async function load() {
    const body = document.getElementById('skBody');
    body.innerHTML = `<tr><td colspan="5" class="text-center py-8"><span class="loading loading-spinner loading-md"></span></td></tr>`;
    const { data, error } = await Layout.db.from('fin_v_safekeeping').select('*').order('created_at');
    if (error) { Layout.handleError(error, 'На хранении'); return; }
    rows = data || [];
    render();
}

function render() {
    const showEmpty = document.getElementById('skShowEmpty').checked;
    const list = rows.filter(r => showEmpty || Number(r.balance) !== 0);
    const body = document.getElementById('skBody');
    if (!list.length) {
        body.innerHTML = `<tr><td colspan="5" class="text-center py-10 opacity-60">Сейчас ничего на хранении нет</td></tr>`;
        return;
    }
    body.innerHTML = list.map(r => `
        <tr class="cursor-pointer hover:bg-base-200 ${Number(r.balance) ? '' : 'opacity-60'}" data-sk="history" data-id="${r.id}">
            <td class="font-medium">${e(r.owner_name)}</td>
            <td>${e(r.purpose || '')}</td>
            <td class="whitespace-nowrap">${fmtD(r.since)}</td>
            <td class="text-right font-mono font-semibold">${FinUtils.fmtMoney(r.balance, r.currency_code)}</td>
            <td class="text-right whitespace-nowrap">
                <button class="btn btn-ghost btn-xs" data-sk="receive" data-id="${r.id}">Принять ещё</button>
                ${Number(r.balance) > 0 ? `<button class="btn btn-outline btn-xs" data-sk="issue" data-id="${r.id}">Выдать</button>` : ''}
            </td>
        </tr>`).join('');
}

// ---- Принять ----
function openReceive(id) {
    const r = rows.find(x => x.id === id);
    document.getElementById('skReceiveForm').reset();
    document.getElementById('skrId').value = r ? r.id : '';
    document.getElementById('skrNewFields').classList.toggle('hidden', !!r);
    const ex = document.getElementById('skrExisting');
    ex.classList.toggle('hidden', !r);
    ex.textContent = r ? `${r.owner_name}${r.purpose ? ' — ' + r.purpose : ''} (${FinUtils.fmtMoney(r.balance, r.currency_code)})` : '';
    document.getElementById('skrOwner').required = !r;
    document.getElementById('skrCurrency').innerHTML = FinUtils.refs.currencies.filter(c => c.is_active)
        .map(c => `<option value="${c.code}">${e(c.symbol)} ${c.code}</option>`).join('');
    document.getElementById('skrDate').value = FinUtils.todayISO();
    document.getElementById('skReceiveModal').showModal();
}

async function submitReceive(ev) {
    ev.preventDefault();
    const id = document.getElementById('skrId').value || null;
    const { error } = await Layout.db.rpc('fin_safekeeping_receive', {
        p_safekeeping_id: id,
        p_owner_name: document.getElementById('skrOwner').value,
        p_currency: document.getElementById('skrCurrency').value,
        p_purpose: document.getElementById('skrPurpose').value,
        p_amount: Number(document.getElementById('skrAmount').value),
        p_on: document.getElementById('skrDate').value,
        p_comment: document.getElementById('skrComment').value
    });
    if (error) { Layout.showNotification(error.message, 'error'); return; }
    document.getElementById('skReceiveModal').close();
    Layout.showNotification('Принято на хранение', 'success');
    await load();
}

// ---- Выдать ----
function syncIssueForm() {
    const kind = document.getElementById('skiKind').value;
    const mode = document.querySelector('input[name="skiMode"]:checked').value;
    document.getElementById('skiShrsk').classList.toggle('hidden', kind !== 'to_shrsk');
    document.getElementById('skiDebtBox').classList.toggle('hidden', mode !== 'debt');
    document.getElementById('skiCatBox').classList.toggle('hidden', mode !== 'income');
    document.getElementById('skiCommentLabel').textContent = kind === 'spent' ? 'На что потрачено' : 'Комментарий';
    document.getElementById('skiComment').required = kind === 'spent';
}

function openIssue(id) {
    const r = rows.find(x => x.id === id);
    if (!r) return;
    document.getElementById('skIssueForm').reset();
    document.getElementById('skiId').value = r.id;
    document.getElementById('skiTitle').textContent =
        `${r.owner_name}${r.purpose ? ' — ' + r.purpose : ''}: на хранении ${FinUtils.fmtMoney(r.balance, r.currency_code)}`;
    const amount = document.getElementById('skiAmount');
    amount.max = r.balance;
    amount.value = r.balance;
    document.getElementById('skiDate').value = FinUtils.todayISO();
    const accs = FinUtils.refs.accounts.filter(a => a.is_active && a.currency_code === r.currency_code);
    document.getElementById('skiTarget').innerHTML = accs.filter(a => a.kind === 'real')
        .map(a => `<option value="${a.account_id}">${e(a.name)}</option>`).join('')
        || '<option value="">Нет счёта ШРСК в этой валюте</option>';
    // Долговой счёт: сначала тот, где в названии есть имя хозяина
    const owner = r.owner_name.toLowerCase();
    const debts = accs.filter(a => a.kind === 'custodial')
        .sort((a, b) => (b.name.toLowerCase().includes(owner) - a.name.toLowerCase().includes(owner)) || a.name.localeCompare(b.name, 'ru'));
    document.getElementById('skiDebt').innerHTML =
        `<option value="">— выберите —</option>` +
        debts.map(a => `<option value="${a.account_id}" ${a.name.toLowerCase().includes(owner) ? 'selected' : ''}>${e(a.name)}</option>`).join('');
    document.getElementById('skiCategory').innerHTML = FinUtils.categoryOptions('in', null, true);
    syncIssueForm();
    document.getElementById('skIssueModal').showModal();
}

async function submitIssue(ev) {
    ev.preventDefault();
    const kind = document.getElementById('skiKind').value;
    const mode = document.querySelector('input[name="skiMode"]:checked').value;
    const toShrsk = kind === 'to_shrsk';
    if (toShrsk && mode === 'debt' && !document.getElementById('skiDebt').value) {
        Layout.showNotification('Выберите долговой счёт хозяина', 'error'); return;
    }
    if (toShrsk && mode === 'income' && !document.getElementById('skiCategory').value) {
        Layout.showNotification('Выберите статью прихода', 'error'); return;
    }
    const { data, error } = await Layout.db.rpc('fin_safekeeping_issue', {
        p_safekeeping_id: document.getElementById('skiId').value,
        p_kind: kind,
        p_amount: Number(document.getElementById('skiAmount').value),
        p_on: document.getElementById('skiDate').value,
        p_comment: document.getElementById('skiComment').value,
        p_target_account_id: toShrsk ? document.getElementById('skiTarget').value || null : null,
        p_debt_account_id: toShrsk && mode === 'debt' ? document.getElementById('skiDebt').value : null,
        p_category_id: toShrsk && mode === 'income' ? document.getElementById('skiCategory').value : null
    });
    if (error) { Layout.showNotification(error.message, 'error'); return; }
    document.getElementById('skIssueModal').close();
    Layout.showNotification(toShrsk ? 'Проведено, операция есть в ДДС' : 'Выдано с хранения', 'success');
    if (toShrsk) await FinUtils.reloadAccounts();
    await load();
    return data;
}

// ---- История ----
async function openHistory(id) {
    current = rows.find(x => x.id === id);
    if (!current) return;
    document.getElementById('skhTitle').textContent =
        `${current.owner_name}: ${FinUtils.fmtMoney(current.balance, current.currency_code)}`;
    document.getElementById('skhPurpose').textContent = current.purpose ? 'На что: ' + current.purpose : '';
    const body = document.getElementById('skhBody');
    body.innerHTML = `<tr><td colspan="5" class="text-center"><span class="loading loading-spinner loading-sm"></span></td></tr>`;
    document.getElementById('skHistoryModal').showModal();
    const { data, error } = await Layout.db.from('fin_safekeeping_moves').select('*')
        .eq('safekeeping_id', id).order('occurred_on').order('created_at');
    if (error) { Layout.handleError(error, 'История'); return; }
    body.innerHTML = (data || []).map(m => {
        const sign = m.kind === 'in' ? '+' : '−';
        const off = m.cancelled_at;
        return `<tr class="${off ? 'opacity-50 line-through' : ''}">
            <td class="whitespace-nowrap">${fmtD(m.occurred_on)}</td>
            <td>${e(KIND[m.kind] || m.kind)}${m.operation_id ? ` <a class="link text-xs" href="dds.html?op=${m.operation_id}">в ДДС</a>` : ''}</td>
            <td class="text-right font-mono whitespace-nowrap">${sign}${FinUtils.fmtMoney(m.amount, current.currency_code)}</td>
            <td>${e(m.comment || '')}${off ? `<div class="text-xs no-underline">Отменено: ${e(m.cancel_reason || '')}</div>` : ''}</td>
            <td class="text-right">${off ? '' : `<button class="btn btn-ghost btn-xs text-error" data-sk="cancel" data-id="${m.id}">Отменить</button>`}</td>
        </tr>`;
    }).join('') || `<tr><td colspan="5" class="text-center opacity-60">Движений нет</td></tr>`;
}

async function cancelMove(id) {
    const reason = prompt('Причина отмены (если была операция в ДДС — она будет сторнирована):');
    if (!reason || !reason.trim()) return;
    const { error } = await Layout.db.rpc('fin_safekeeping_cancel', { p_move_id: id, p_reason: reason });
    if (error) { Layout.showNotification(error.message, 'error'); return; }
    Layout.showNotification('Отменено', 'success');
    await FinUtils.reloadAccounts();
    await load();
    await openHistory(current.id);
}

async function editCurrent() {
    if (!current) return;
    const owner = prompt('Чьи деньги:', current.owner_name);
    if (owner === null) return;
    const purpose = prompt('На что:', current.purpose || '');
    if (purpose === null) return;
    const { error } = await Layout.db.rpc('fin_safekeeping_update', { p_id: current.id, p_owner_name: owner, p_purpose: purpose });
    if (error) { Layout.showNotification(error.message, 'error'); return; }
    await load();
    await openHistory(current.id);
}

document.addEventListener('click', ev => {
    const btn = ev.target.closest('[data-sk]');
    if (!btn) return;
    const id = btn.dataset.id;
    switch (btn.dataset.sk) {
        case 'receive-new': openReceive(null); break;
        case 'receive': ev.stopPropagation(); openReceive(id); break;
        case 'issue': ev.stopPropagation(); openIssue(id); break;
        case 'history': openHistory(id); break;
        case 'cancel': cancelMove(id); break;
    }
});
document.getElementById('skShowEmpty').addEventListener('change', render);
document.getElementById('skReceiveForm').addEventListener('submit', submitReceive);
document.getElementById('skIssueForm').addEventListener('submit', submitIssue);
document.getElementById('skiKind').addEventListener('change', syncIssueForm);
document.querySelectorAll('input[name="skiMode"]').forEach(x => x.addEventListener('change', syncIssueForm));
document.getElementById('skhEdit').addEventListener('click', editCurrent);

window.FinSafekeeping = { load };
})();
