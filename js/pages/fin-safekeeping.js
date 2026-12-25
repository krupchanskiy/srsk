// ==================== ФИНАНСЫ: ДЕНЬГИ НА ХРАНЕНИИ (мигр. 923, 989) ====================
// Кошелёк на человека: чужие деньги отдельной пачкой, внутри — своё движение в любых валютах.
// Не деньги ШРСК: в ДДС, остатки и «Итоги» не входят (кроме «Передать в ШРСК»).
// Вкладка «На хранении» на странице «Счета»; только суперпользователи.
(function() {
'use strict';

const e = str => Layout.escapeHtml(str);
const $ = id => document.getElementById(id);
const money = (v, cur) => FinUtils.fmtMoney(v, cur);
const fmtD = iso => iso ? DateUtils.formatShort(DateUtils.parseDate(iso)) : '';

const KIND = {
    in: 'Принято', spent: 'Потрачено по поручению', return: 'Возвращено хозяину',
    exchange: 'Обмен', handover: 'Передано', to_shrsk: 'Передано в ШРСК'
};
// Окно движения: заголовок, видимые поля (data-skf), подпись комментария
const FORMS = {
    new:      { title: 'Принять на хранение', show: ['owner', 'amount', 'currency', 'date', 'holder'], comment: 'От кого, на что' },
    in:       { title: 'Принять ещё', show: ['amount', 'currency', 'date', 'holder'], comment: 'От кого, на что' },
    spent:    { title: 'Потратить по поручению хозяина', show: ['pack', 'amount', 'date'], comment: 'Кому и на что' },
    return:   { title: 'Вернуть хозяину', show: ['pack', 'amount', 'date'], comment: 'Комментарий' },
    exchange: { title: 'Обменять валюту', show: ['pack', 'amount', 'exchange', 'date'], comment: 'У кого меняли, комментарий' },
    handover: { title: 'Передать на хранение другому', show: ['pack', 'amount', 'handover', 'date'], comment: 'Комментарий' },
    to_shrsk: { title: 'Передать в ШРСК', show: ['pack', 'amount', 'date', 'to_shrsk'], comment: 'Комментарий' },
    edit:     { title: 'Изменить', show: ['owner'], comment: 'Заметка' }
};

let wallets = [];       // [{ id, owner_name, vaishnava_id, purpose, since, packs: [{ cur, holder, balance }] }]
let holders = [];       // у кого могут лежать: суперпользователи
const names = {};       // vaishnavas.id → имя держателя
let current = null;     // открытый кошелёк
let moves = [];
let kind = null;        // какое окно движения открыто
let person = null;      // выбранный хозяин { id, name } или null
let similar = null;     // похожие карточки, показанные перед созданием новой

const shortName = v => (v.spiritual_name || `${v.first_name || ''} ${v.last_name || ''}`).trim()
    .replace(/\s+(дас|деви даси|даси|дд|das|devi dasi|dd)$/i, '');

// ==================== ЗАГРУЗКА ====================
async function loadNames(ids) {
    const missing = [...new Set(ids)].filter(id => id && !names[id]);
    if (!missing.length) return;
    const { data } = await Layout.db.from('vaishnavas').select('id, spiritual_name, first_name, last_name').in('id', missing);
    (data || []).forEach(v => { names[v.id] = shortName(v); });
}

async function load() {
    $('skBody').innerHTML = `<tr><td colspan="4" class="text-center py-8"><span class="loading loading-spinner loading-md"></span></td></tr>`;
    if (!holders.length) {
        const { data, error } = await Layout.db.from('vaishnavas').select('id, spiritual_name, first_name, last_name')
            .eq('is_superuser', true).eq('is_deleted', false).not('user_id', 'is', null);
        if (error) { Layout.handleError(error, 'На хранении'); return; }
        holders = data.map(v => ({ id: v.id, name: shortName(v) }));
        holders.forEach(h => { names[h.id] = h.name; });
    }
    const { data, error } = await Layout.db.from('fin_v_safekeeping').select('*').order('created_at');
    if (error) { Layout.handleError(error, 'На хранении'); return; }
    const byId = {};
    (data || []).forEach(r => {
        const w = byId[r.id] ||= { id: r.id, owner_name: r.owner_name, vaishnava_id: r.vaishnava_id, purpose: r.purpose, since: null, packs: [] };
        if (r.since && (!w.since || r.since < w.since)) w.since = r.since;
        if (r.currency_code) w.packs.push({ cur: r.currency_code, holder: r.holder_id, balance: Number(r.balance) });
    });
    wallets = Object.values(byId);
    await loadNames((data || []).map(r => r.holder_id));
    if (current) current = byId[current.id] || null;
    render();
}

const live = w => w.packs.filter(p => p.balance !== 0);
function sums(packs) {
    const out = {};
    packs.forEach(p => { out[p.cur] = (out[p.cur] || 0) + p.balance; });
    return out;
}
const ownerHtml = w => w.vaishnava_id
    ? `<a class="link link-hover" href="../vaishnavas/person.html?id=${w.vaishnava_id}">${e(w.owner_name)}</a>` : e(w.owner_name);

function render() {
    const list = wallets.filter(w => $('skShowEmpty').checked || live(w).length);
    $('skBody').innerHTML = list.map(w => {
        const packs = live(w);
        return `<tr class="cursor-pointer hover:bg-base-200 ${packs.length ? '' : 'opacity-60'}" data-sk="open" data-id="${w.id}">
            <td><div class="font-medium">${e(w.owner_name)}</div>${w.purpose ? `<div class="text-xs opacity-70">${e(w.purpose)}</div>` : ''}</td>
            <td>${[...new Set(packs.map(p => p.holder))].map(id => e(names[id] || '')).join(', ')}</td>
            <td class="whitespace-nowrap">${fmtD(w.since)}</td>
            <td class="text-right font-mono font-semibold">${Object.entries(sums(packs)).map(([c, v]) => `<div class="whitespace-nowrap">${money(v, c)}</div>`).join('') || '0'}</td>
        </tr>`;
    }).join('') || `<tr><td colspan="4" class="text-center py-10 opacity-60">Сейчас ничего на хранении нет</td></tr>`;
}

// ==================== КОШЕЛЁК ====================
async function openWallet(id) {
    current = wallets.find(w => w.id === id);
    if (!current) return;
    const { data, error } = await Layout.db.from('fin_safekeeping_moves').select('*')
        .eq('safekeeping_id', id).order('occurred_on').order('created_at');
    if (error) { Layout.handleError(error, 'Движение'); return; }
    moves = data || [];
    await loadNames(moves.flatMap(m => [m.holder_id, m.holder_to]));
    renderWallet();
    if (!$('skWalletModal').open) $('skWalletModal').showModal();
}

// Курс — всегда «сколько за 1 единицу более дорогой валюты»
const RANK = { EUR: 0, USD: 1, INR: 2, RUB: 3 };
const unitFirst = (a, b) => (RANK[a] ?? 9) <= (RANK[b] ?? 9);
function rateText(m) {
    const direct = unitFirst(m.currency_code, m.currency_to);
    const rate = direct ? m.amount_to / m.amount : m.amount / m.amount_to;
    const [one, many] = direct ? [m.currency_code, m.currency_to] : [m.currency_to, m.currency_code];
    return `курс ${rate.toLocaleString('ru-RU', { maximumFractionDigits: 4 })} ${FinUtils.symbol(many)} за 1 ${FinUtils.symbol(one)}`;
}

function renderWallet() {
    const w = current, packs = live(w);
    $('skwTitle').innerHTML = ownerHtml(w);
    $('skwNote').textContent = w.purpose || '';
    $('skwBalances').innerHTML = packs.length
        ? `<div class="text-2xl font-bold font-mono flex flex-wrap gap-x-6">${Object.entries(sums(packs)).map(([c, v]) => `<span class="whitespace-nowrap">${money(v, c)}</span>`).join('')}</div>
           <div class="text-sm opacity-70 mt-1">${[...new Set(packs.map(p => p.holder))].map(h =>
                `${e(names[h] || '')}: ${packs.filter(p => p.holder === h).map(p => money(p.balance, p.cur)).join(', ')}`).join(' · ')}</div>`
        : '<div class="opacity-60">На хранении ничего нет</div>';
    const btn = (k, label, cls = 'btn-outline') => `<button type="button" class="btn btn-sm ${cls}" data-sk="move" data-kind="${k}">${label}</button>`;
    $('skwActions').innerHTML = btn('in', 'Принять ещё', 'btn-primary') + (packs.length
        ? btn('spent', 'Потратить') + btn('return', 'Вернуть') + btn('exchange', 'Обменять') + btn('handover', 'Передать другому') + btn('to_shrsk', 'Передать в ШРСК') : '');
    $('skwBody').innerHTML = [...moves].reverse().map(m => {
        const off = m.cancelled_at;
        const plus = m.kind === 'in' ? money(m.amount, m.currency_code) : m.kind === 'exchange' ? money(m.amount_to, m.currency_to) : '';
        const minus = m.kind === 'in' || m.kind === 'handover' ? '' : money(m.amount, m.currency_code);
        const what = m.kind === 'handover' ? `Передано другому: ${money(m.amount, m.currency_code)}` : KIND[m.kind];
        const who = e(names[m.holder_id] || '') + (m.kind === 'handover' ? ` → ${e(names[m.holder_to] || '')}` : '');
        return `<tr>
            <td class="whitespace-nowrap ${off ? 'line-through opacity-50' : ''}">${fmtD(m.occurred_on)}</td>
            <td><div class="${off ? 'line-through opacity-50' : ''}"><span class="font-medium">${e(what)}</span>${m.kind === 'exchange' ? ` <span class="text-xs opacity-70">${rateText(m)}</span>` : ''}${m.operation_id ? ` <a class="link text-xs" href="dds.html?op=${m.operation_id}">в ДДС</a>` : ''}
                ${m.comment ? `<div class="text-sm opacity-80">${e(m.comment)}</div>` : ''}</div>
                ${off ? `<div class="text-xs opacity-70">Отменено: ${e(m.cancel_reason || '')}</div>` : ''}</td>
            <td class="text-right font-mono whitespace-nowrap ${off ? 'line-through opacity-50' : 'text-success'}">${plus ? '+' + plus : ''}</td>
            <td class="text-right font-mono whitespace-nowrap ${off ? 'line-through opacity-50' : 'text-error'}">${minus ? '−' + minus : ''}</td>
            <td class="text-sm">${who}</td>
            <td class="text-right">${off ? '' : `<button type="button" class="btn btn-ghost btn-xs text-error" data-sk="cancel" data-id="${m.id}">Отменить</button>`}</td>
        </tr>`;
    }).join('') || `<tr><td colspan="6" class="text-center opacity-60">Движений нет</td></tr>`;
}

async function cancelMove(id) {
    const reason = prompt('Причина отмены (если была операция в ДДС — она будет сторнирована):');
    if (!reason || !reason.trim()) return;
    const { error } = await Layout.db.rpc('fin_safekeeping_cancel', { p_move_id: id, p_reason: reason });
    if (error) { Layout.showNotification(error.message, 'error'); return; }
    Layout.showNotification('Отменено', 'success');
    if (moves.find(m => m.id === id)?.operation_id) await FinUtils.reloadAccounts();
    await load();
    await openWallet(current.id);
}

// ==================== ХОЗЯИН: КАРТОЧКА ИЗ СПРАВОЧНИКА ====================
const NEW_FIELDS = [['spiritual_name', 'Духовное имя'], ['first_name', 'Имя'], ['last_name', 'Фамилия'],
    ['phone', 'Телефон'], ['email', 'Почта'], ['telegram', 'Телеграм']];

function renderPerson(newName = null) {
    similar = null;
    $('skmPerson').innerHTML = person
        ? `<div class="flex items-center justify-between gap-2 border border-base-300 rounded-lg px-3 py-1.5"><b>${e(person.name)}</b>
            <button type="button" class="btn btn-ghost btn-xs" data-sk="person-clear">Другой человек</button></div>`
        : newName !== null
        ? `<div class="border border-base-300 rounded-lg p-3"><div class="flex justify-between items-center mb-2"><span class="text-sm font-medium">Новая черновая карточка</span>
            <button type="button" class="btn btn-ghost btn-xs" data-sk="person-clear">Назад к поиску</button></div>
            <div class="grid grid-cols-2 gap-2">${NEW_FIELDS.map(([k, ph]) =>
                `<input type="${k === 'email' ? 'email' : 'text'}" class="input input-bordered input-sm w-full" placeholder="${ph}" aria-label="${ph}" data-skn="${k}" value="${k === 'spiritual_name' ? e(newName) : ''}">`).join('')}</div>
            <div class="text-xs opacity-60 mt-2">Контакты — если есть. Остальное можно дополнить в карточке позже.</div>
            <div id="skmSimilar"></div></div>`
        : `<input type="text" class="input input-bordered input-sm w-full" id="skmSearch" placeholder="Начните вводить имя" autocomplete="off">
            <div id="skmFound"></div>`;
}

const personRow = c => `<button type="button" class="block w-full text-left px-3 py-1.5 hover:bg-base-200 rounded text-sm" data-sk="person-pick" data-id="${c.id}" data-name="${e(c.name || '')}">
    <b>${e(c.name || 'Без имени')}</b>${[c.phone, c.email, c.country].filter(Boolean).map(x => ' · ' + e(x)).join('')}</button>`;

async function findPeople(name, phone = null, email = null) {
    const { data, error } = await Layout.db.rpc('fin_guest_person_candidates', { p_name: name, p_phone: phone, p_email: email });
    if (error) { Layout.handleError(error, 'Справочник'); return null; }
    return data || [];
}

const search = Layout.debounce(async () => {
    const q = $('skmSearch')?.value.trim() || '';
    if (q.length < 3) { if ($('skmFound')) $('skmFound').innerHTML = ''; return; }
    const found = await findPeople(q);
    if (!found || $('skmSearch')?.value.trim() !== q) return;   // уже набрали другое
    $('skmFound').innerHTML = `<div class="border border-base-300 rounded-lg mt-1 p-1 max-h-56 overflow-y-auto">
        ${found.map(personRow).join('') || '<div class="px-3 py-1.5 text-sm opacity-70">В справочнике не нашли</div>'}
        <button type="button" class="btn btn-ghost btn-xs mt-1" data-sk="person-new">Завести черновую карточку</button></div>`;
}, 300);

// true — хозяин выбран (или карточка заведена); false — нужно действие человека
async function ensurePerson() {
    if (person) return true;
    const inputs = [...document.querySelectorAll('[data-skn]')];
    if (!inputs.length) { Layout.showNotification('Выберите человека из списка или заведите карточку', 'error'); return false; }
    const v = Object.fromEntries(inputs.map(i => [i.dataset.skn, i.value.trim() || null]));
    const name = v.spiritual_name || [v.first_name, v.last_name].filter(Boolean).join(' ');
    if (!name) { Layout.showNotification('Напишите имя', 'error'); return false; }
    // Похожих показываем один раз на каждый набор имени и контактов
    const key = [name, v.phone, v.email].join('|');
    if (similar !== key) {
        const found = await findPeople(name, v.phone, v.email);
        if (!found) return false;
        similar = key;
        if (found.length) {
            $('skmSimilar').innerHTML = `<div class="alert alert-warning block mt-2 p-2 text-sm">Похожие уже есть. Выберите человека, а если это другой — нажмите «Сохранить» ещё раз.${found.map(personRow).join('')}</div>`;
            return false;
        }
    }
    const { email, ...rest } = v;
    const { data, error } = await Layout.db.from('vaishnavas').insert({ ...rest, status: 'guest', is_draft: true })
        .select('id, spiritual_name, first_name, last_name').single();
    if (error) { Layout.handleError(error, 'Черновая карточка'); return false; }
    person = { id: data.id, name };
    renderPerson();
    // Почту — отдельно: при создании карточки с почтой база сразу заводит вход в портал
    if (email) {
        const { error: err } = await Layout.db.from('vaishnavas').update({ email }).eq('id', data.id).select('id');
        if (err) Layout.handleError(err, 'Почта в карточке');
    }
    return true;
}

// ==================== ОКНО ДВИЖЕНИЯ ====================
const pack = () => live(current).filter(p => p.balance > 0)[Number($('skmPack').value)];
const isDebt = () => document.querySelector('input[name="skmMode"]:checked').value === 'debt';

function openMove(k) {
    kind = k;
    if (k === 'new') current = null;
    const f = FORMS[k];
    $('skMoveForm').reset();
    $('skmTitle').textContent = f.title + (current && k !== 'edit' ? `: ${current.owner_name}` : '');
    $('skmCommentLabel').textContent = f.comment;
    document.querySelectorAll('[data-skf]').forEach(x => x.classList.toggle('hidden', !f.show.includes(x.dataset.skf)));
    $('skmAmount').required = $('skmDate').required = k !== 'edit';
    $('skmComment').required = k === 'spent';
    $('skmAmountTo').required = k === 'exchange';
    $('skmAmountLabel').textContent = k === 'exchange' ? 'Отдали' : 'Сумма';
    $('skmDate').value = FinUtils.todayISO();
    $('skmCurrency').innerHTML = FinUtils.refs.currencies.filter(c => c.is_active)
        .map(c => `<option value="${c.code}">${e(c.symbol)} ${c.code}</option>`).join('');
    $('skmHolder').innerHTML = holders.map(h =>
        `<option value="${h.id}" ${h.id === window.currentUser.vaishnava_id ? 'selected' : ''}>${e(h.name)}</option>`).join('');
    if (f.show.includes('pack')) {
        $('skmPack').innerHTML = live(current).filter(p => p.balance > 0).map((p, i) =>
            `<option value="${i}">${money(p.balance, p.cur)} — у кого: ${e(names[p.holder] || '')}</option>`).join('');
    }
    if (f.show.includes('owner')) {
        person = k === 'edit' && current.vaishnava_id ? { id: current.vaishnava_id, name: current.owner_name } : null;
        renderPerson();
    }
    if (k === 'edit') {
        $('skmComment').value = current.purpose || '';
        if (!person) $('skmSearch').value = current.owner_name;
        if (!person) search();
    }
    syncPack();
    updateRecap();
    $('skMoveModal').showModal();
}

// Всё, что зависит от выбранной пачки: наибольшая сумма, валюта обмена, кому передать, счета ШРСК
function syncPack() {
    const p = FORMS[kind].show.includes('pack') ? pack() : null;
    $('skmAmount').max = p ? p.balance : '';
    if (!p) return;
    $('skmCurrencyTo').innerHTML = FinUtils.refs.currencies.filter(c => c.is_active && c.code !== p.cur)
        .map(c => `<option value="${c.code}">${e(c.symbol)} ${c.code}</option>`).join('');
    $('skmHolderTo').innerHTML = holders.filter(h => h.id !== p.holder).map(h => `<option value="${h.id}">${e(h.name)}</option>`).join('');
    if (kind === 'to_shrsk') {
        const accs = FinUtils.refs.accounts.filter(a => a.is_active && a.currency_code === p.cur);
        $('skmTarget').innerHTML = accs.filter(a => a.kind === 'real').map(a => `<option value="${a.account_id}">${e(a.name)}</option>`).join('')
            || '<option value="">Нет счёта ШРСК в этой валюте</option>';
        // Долговой счёт: сначала тот, где в названии есть имя хозяина
        const owner = current.owner_name.toLowerCase().replace(/\s+(дас|деви даси|дд)$/, '');
        const own = a => a.name.toLowerCase().includes(owner);
        $('skmDebt').innerHTML = `<option value="">— выберите —</option>` + accs.filter(a => a.kind === 'custodial')
            .sort((a, b) => own(b) - own(a) || a.name.localeCompare(b.name, 'ru'))
            .map(a => `<option value="${a.account_id}" ${own(a) ? 'selected' : ''}>${e(a.name)}</option>`).join('');
        $('skmCategory').innerHTML = FinUtils.categoryOptions('in', null, true);
        syncMode();
    }
    syncRate('rate');
}

function syncMode() {
    $('skmDebtBox').classList.toggle('hidden', !isDebt());
    $('skmCatBox').classList.toggle('hidden', isDebt());
}

// Обмен: ввели курс — считаем «получили», ввели «получили» — считаем курс
function syncRate(from) {
    if (kind !== 'exchange') return;
    const a = pack().cur, b = $('skmCurrencyTo').value, direct = unitFirst(a, b);
    $('skmRateLabel').textContent = `Курс: ${FinUtils.symbol(direct ? b : a)} за 1 ${FinUtils.symbol(direct ? a : b)}`;
    const gave = Number($('skmAmount').value), got = Number($('skmAmountTo').value), rate = Number($('skmRate').value);
    if (from === 'got') { if (gave && got) $('skmRate').value = Number((direct ? got / gave : gave / got).toFixed(4)); }
    else if (gave && rate) $('skmAmountTo').value = (direct ? gave * rate : gave / rate).toFixed(2);
}

// Сумма с разделёнными нулями, как в окнах ДДС: видно, что именно вводишь и что останется
const VERB = { new: 'Принимаем', in: 'Принимаем', spent: 'Тратим', return: 'Возвращаем', exchange: 'Меняем', handover: 'Передаём', to_shrsk: 'В ШРСК' };
function updateRecap() {
    const amount = Number($('skmAmount').value), box = $('skmRecap');
    if (kind === 'edit' || !amount) { box.innerHTML = ''; return; }
    const p = FORMS[kind].show.includes('pack') ? pack() : null;
    const cur = p ? p.cur : $('skmCurrency').value;
    let main = `${VERB[kind]}: ${money(amount, cur)}`;
    const notes = [];
    if (kind === 'exchange') {
        const got = Number($('skmAmountTo').value), to = $('skmCurrencyTo').value;
        if (got) {
            main += ` → ${money(got, to)}`;
            notes.push(rateText({ currency_code: cur, currency_to: to, amount, amount_to: got }));
        }
    }
    const left = p ? Math.round((p.balance - amount) * 100) / 100 : 0;
    if (p && left >= 0) notes.push(`останется ${money(left, cur)}`);
    box.innerHTML = `<div class="text-lg font-bold">${main}</div>
        ${notes.length ? `<div class="text-sm opacity-70">${notes.join(' · ')}</div>` : ''}
        ${left < 0 ? `<div class="text-sm font-semibold text-error">Больше, чем лежит: не хватает ${money(-left, cur)}</div>` : ''}`;
}

async function submitMove() {
    const comment = $('skmComment').value, amount = Number($('skmAmount').value), on = $('skmDate').value;
    if (FORMS[kind].show.includes('owner') && !(await ensurePerson())) return;
    let res, id = current?.id;
    if (kind === 'edit') {
        res = await Layout.db.rpc('fin_safekeeping_update', { p_id: id, p_owner_name: person.name, p_purpose: comment, p_vaishnava_id: person.id });
    } else if (kind === 'new' || kind === 'in') {
        res = await Layout.db.rpc('fin_safekeeping_receive', {
            p_safekeeping_id: id || null, p_owner_name: null, p_vaishnava_id: id ? null : person.id, p_purpose: null,
            p_currency: $('skmCurrency').value, p_holder_id: $('skmHolder').value, p_amount: amount, p_on: on, p_comment: comment
        });
        id = id || res.data;
    } else {
        const p = pack(), shrsk = kind === 'to_shrsk';
        if (shrsk && isDebt() && !$('skmDebt').value) { Layout.showNotification('Выберите долговой счёт хозяина', 'error'); return; }
        if (shrsk && !isDebt() && !$('skmCategory').value) { Layout.showNotification('Выберите статью прихода', 'error'); return; }
        res = await Layout.db.rpc('fin_safekeeping_issue', {
            p_safekeeping_id: id, p_kind: kind, p_amount: amount, p_on: on, p_comment: comment, p_currency: p.cur, p_holder_id: p.holder,
            p_amount_to: kind === 'exchange' ? Number($('skmAmountTo').value) : null,
            p_currency_to: kind === 'exchange' ? $('skmCurrencyTo').value : null,
            p_holder_to: kind === 'handover' ? $('skmHolderTo').value : null,
            p_target_account_id: shrsk ? $('skmTarget').value || null : null,
            p_debt_account_id: shrsk && isDebt() ? $('skmDebt').value : null,
            p_category_id: shrsk && !isDebt() ? $('skmCategory').value : null
        });
    }
    if (res.error) { Layout.showNotification(res.error.message, 'error'); return; }
    $('skMoveModal').close();
    Layout.showNotification(kind === 'to_shrsk' ? 'Проведено, операция есть в ДДС' : 'Сохранено', 'success');
    if (kind === 'to_shrsk') await FinUtils.reloadAccounts();
    await load();
    await openWallet(id);
}

// ==================== ОТЧЁТ ДЛЯ ХОЗЯИНА ====================
// PDF — через печать браузера («Сохранить как PDF»), в невидимой рамке, как сводка группы.
// Отменённое и передачи между держателями — наше внутреннее, хозяину не показываем.
function printReport() {
    const list = moves.filter(m => !m.cancelled_at && m.kind !== 'handover');
    const tot = {};
    const add = (cur, key, v) => { (tot[cur] ||= {})[key] = (tot[cur][key] || 0) + Number(v); };
    list.forEach(m => {
        add(m.currency_code, m.kind === 'exchange' ? 'exOut' : m.kind, m.amount);
        if (m.kind === 'exchange') add(m.currency_to, 'exIn', m.amount_to);
    });
    const ROWS = [['in', 'Получено', 1], ['exIn', 'Пришло от обмена', 1], ['exOut', 'Ушло на обмен', -1],
        ['spent', 'Потрачено по поручению', -1], ['return', 'Возвращено', -1], ['to_shrsk', 'Передано в ШРСК', -1]]
        .filter(([k]) => Object.values(tot).some(x => x[k]));
    const curs = Object.keys(tot).sort((a, b) => (RANK[b] === 2) - (RANK[a] === 2) || a.localeCompare(b));
    const cell = (v, cur, sign) => v ? (sign < 0 ? '−' : '') + money(v, cur) : '';
    const left = c => ROWS.reduce((s, [k, , sign]) => s + sign * (tot[c][k] || 0), 0);
    const title = `На хранении — ${current.owner_name} — ${fmtD(FinUtils.todayISO())}`;

    $('skPrintFrame')?.remove();
    const f = document.createElement('iframe');
    f.id = 'skPrintFrame';
    f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    document.body.appendChild(f);
    const w = f.contentWindow;
    w.document.open();
    w.document.write(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>${e(title)}</title><meta name="color-scheme" content="light">
        <link href="https://fonts.googleapis.com/css2?family=Noto+Sans:wght@400;700&display=swap" rel="stylesheet">
        <style>@page{size:A4;margin:14mm}html,body{margin:0;background:#fff;color:#000;color-scheme:light;font:12px 'Noto Sans',sans-serif}
        h1{font-size:18px;margin:0 0 2px}h2{font-size:14px;margin:20px 0 6px}table{width:100%;border-collapse:collapse}
        th,td{border-bottom:1px solid #ccc;padding:5px 8px 5px 0;text-align:left;vertical-align:top}thead{display:table-header-group}tr{break-inside:avoid}
        .r{text-align:right;white-space:nowrap}.d{white-space:nowrap}.last td{font-weight:700;border-bottom:0;font-size:13px}</style></head><body>
        <h1>${e(current.owner_name)}</h1><div>Деньги на хранении в ШРСК. Отчёт на ${fmtD(FinUtils.todayISO())}</div>
        <h2>Итог</h2><table><thead><tr><th></th>${curs.map(c => `<th class="r">${c}</th>`).join('')}</tr></thead><tbody>
        ${ROWS.map(([k, label, sign]) => `<tr><td>${label}</td>${curs.map(c => `<td class="r">${cell(tot[c][k], c, sign)}</td>`).join('')}</tr>`).join('')}
        <tr class="last"><td>Остаток на хранении</td>${curs.map(c => `<td class="r">${money(left(c), c)}</td>`).join('')}</tr></tbody></table>
        <h2>Движение</h2><table><thead><tr><th>Дата</th><th>Что</th><th class="r">Пришло</th><th class="r">Ушло</th></tr></thead><tbody>
        ${list.map(m => `<tr><td class="d">${fmtD(m.occurred_on)}</td>
            <td><b>${KIND[m.kind]}</b>${m.kind === 'exchange' ? `, ${rateText(m)}` : ''}${m.comment ? `<br>${e(m.comment)}` : ''}</td>
            <td class="r">${m.kind === 'in' ? money(m.amount, m.currency_code) : m.kind === 'exchange' ? money(m.amount_to, m.currency_to) : ''}</td>
            <td class="r">${m.kind === 'in' ? '' : money(m.amount, m.currency_code)}</td></tr>`).join('')}
        </tbody></table></body></html>`);
    w.document.close();
    // Имя файла PDF браузер берёт из заголовка страницы
    const was = document.title;
    w.addEventListener('afterprint', () => { document.title = was; });
    (w.document.fonts?.ready || Promise.resolve()).then(() => { document.title = title; w.focus(); w.print(); });
}

// ==================== СОБЫТИЯ ====================
document.addEventListener('click', ev => {
    const btn = ev.target.closest('[data-sk]');
    if (!btn) return;
    const { id } = btn.dataset;
    switch (btn.dataset.sk) {
        case 'new': openMove('new'); break;
        case 'open': openWallet(id); break;
        case 'move': openMove(btn.dataset.kind); break;
        case 'edit': openMove('edit'); break;
        case 'cancel': cancelMove(id); break;
        case 'report': printReport(); break;
        case 'person-pick': person = { id, name: btn.dataset.name }; renderPerson(); break;
        case 'person-clear': person = null; renderPerson(); $('skmSearch').focus(); break;
        case 'person-new': renderPerson($('skmSearch').value.trim()); break;
    }
});
$('skShowEmpty').addEventListener('change', render);
$('skmPerson').addEventListener('input', ev => { if (ev.target.id === 'skmSearch') search(); });
$('skmPack').addEventListener('change', syncPack);
$('skmCurrencyTo').addEventListener('change', () => syncRate('rate'));
$('skmAmount').addEventListener('input', () => syncRate('rate'));
$('skmRate').addEventListener('input', () => syncRate('rate'));
$('skmAmountTo').addEventListener('input', () => syncRate('got'));
document.querySelectorAll('input[name="skmMode"]').forEach(x => x.addEventListener('change', syncMode));
// После полей: их обработчики уже пересчитали курс и «получили»
['input', 'change'].forEach(x => $('skMoveForm').addEventListener(x, updateRecap));
$('skMoveForm').addEventListener('submit', async ev => {
    ev.preventDefault();
    if ($('skmSubmit').disabled) return;
    $('skmSubmit').disabled = true;
    try { await submitMove(); } finally { $('skmSubmit').disabled = false; }
});

window.FinSafekeeping = { load };
})();
