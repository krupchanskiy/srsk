// ==================== ФИНАНСЫ: УЧАСТНИКИ ====================
// Балансы участников ретрита (fin_list_retreat_participants), карточка
// с 5 блоками, начисления (батч), платежи по блокам, возвраты, отмена.
(function() {
'use strict';

const t = key => Layout.t(key);
const e = str => Layout.escapeHtml(str);

const BLOCKS = ['org_fee', 'accommodation', 'meals', 'extra'];
const CHARGE_KINDS = ['org_fee', 'accommodation', 'meals', 'extra'];
const PAY_KINDS = ['org_fee', 'accommodation', 'meals', 'extra', 'general'];

let retreats = [];
let currentRetreat = null;
let currentObjectId = null;      // учётный объект текущего ретрита (для платежей)
// «Гости без события» (ВГ, 28.09): служебный контейнер вместо ретрита — без
// оргвзноса, CRM и курса ретрита. Окно начисления — js/pages/fin-guests.js
let noEventMode = false;
let noEventId = null;
const видимыеБлоки = () => noEventMode ? BLOCKS.filter(k => k !== 'org_fee') : BLOCKS;
let participants = [];           // [{participant_id, name, balance}]
// Организатор стороннего мероприятия (ВГ 16.12): первым в списке, с пометкой.
// Кому начислено «Начислить группе» (payer листа), иначе — контактное лицо мероприятия
// (retreats.contact_vaishnava_id; его же окно группы подставляет плательщиком, 853)
let организатор = null;          // { id, name, начислено }
let группа = null;                         // расчёт группы стороннего мероприятия (fin_group_get)
let card = { id: null, name: '', payments: [] };
// request_id живёт от открытия формы до успешного сохранения
const requestIds = { payment: null, refund: null };

function blockLabel(kind) {
    // сдача не относится к блоку — в истории у неё прочерк (ВГ, 25.08)
    if (!kind || kind === 'none') return '—';
    return t('fin_block_' + kind);
}

function fmtNet(n, cur = 'INR') {
    const v = Number(n) || 0;
    const s = FinUtils.fmtMoney(Math.abs(v), cur);
    if (v > 0) return `<span class="text-error font-mono">${s}</span>`;
    if (v < 0) return `<span class="text-success font-mono">−${s}</span>`;
    return `<span class="font-mono opacity-40">—</span>`;
}

// Фаза 2 (ВГ, 27.09): у событий новой системы долг гостя ведётся в его валюте
// расчёта — карточка целиком в ней, без перевода в ₹. Сева-ретрит — старая
// система, всё в ₹ (balance.system = 'legacy_inr')
function новаяСистема(b) { return b?.system === 'settlement_currency'; }
function валютаРасчёта(b) { return новаяСистема(b) ? b.currency : 'INR'; }
function балансКарточки() { return participants.find(x => x.participant_id === card.id)?.balance; }
function валютаКарточки() { return валютаРасчёта(балансКарточки()); }
// Сколько единиц валюты расчёта в единице cur — только по курсу ретрита
function курсКРасчёту(cur, base) {
    if (cur === base) return 1;
    return (retreatRates[cur] || 1) / (retreatRates[base] || 1);
}
const round2 = v => Math.round(v * 100) / 100;

// ==================== СПИСОК ====================
async function loadRetreats() {
    const { data, error } = await Layout.db.from('retreats')
        .select('id, name_ru, name_en, name_hi, start_date, end_date, is_external, contact_vaishnava_id')
        .order('start_date', { ascending: false });
    if (error) { Layout.handleError(error, 'Ретриты'); return; }
    retreats = data || [];
    const sel = document.getElementById('retreatSelect');
    // Предстоящие / сторонние / архив — общий стандарт (js/retreat-select.js)
    RetreatSelect.fill(sel, retreats, { noneLabel: t('fin_select_retreat') });
    sel.addEventListener('change', () => { setNoEventMode(false); selectRetreat(sel.value || null); });
}

async function noEventRetreatId() {
    if (noEventId) return noEventId;
    const { data, error } = await Layout.db.rpc('fin_get_no_event_retreat');
    if (error) { Layout.handleError(error, t('fin_no_event_guests')); return null; }
    noEventId = data;
    // контейнер скрыт от чтения ретритов — имя для карточки держим сами
    if (noEventId && !retreats.some(r => r.id === noEventId)) {
        retreats.push({ id: noEventId, name_ru: 'Гости без события', name_en: 'Guests without event', name_hi: 'बिना कार्यक्रम के अतिथि' });
    }
    return noEventId;
}

function setNoEventMode(on) {
    noEventMode = on;
    document.body.classList.toggle('no-event-mode', on);
    document.getElementById('noEventBtn')?.classList.toggle('btn-active', on);
}

async function enterNoEvent() {
    const id = await noEventRetreatId();
    if (!id) return;
    setNoEventMode(true);
    window.FinGuests?.showTariffLine();
    document.getElementById('retreatSelect').value = '';
    await selectRetreat(id);
}

async function selectRetreat(retreatId) {
    currentRetreat = retreatId;
    currentObjectId = null;
    document.body.classList.remove('retreat-mode');   // список наших ретритов вернётся с загрузкой
    document.getElementById('anyPersonPayWrap')?.classList.toggle('hidden', noEventMode || !retreatId);
    if (!retreatId) {
        window.FinRetreat?.показать();
        // пустое состояние ведёт к действию, а не просто констатирует
        document.getElementById('participantsBody').innerHTML =
            `<tr><td colspan="7" class="text-center py-8">
                <button type="button" class="btn btn-ghost" onclick="document.getElementById('retreatSelect').focus()">
                    ↑ ${e(t('fin_select_retreat_hint'))}
                </button>
            </td></tr>`;
        return;
    }
    const url = new URL(window.location);
    if (noEventMode) { url.searchParams.delete('retreat'); url.searchParams.set('guests', '1'); }
    else { url.searchParams.delete('guests'); url.searchParams.set('retreat', retreatId); }
    history.replaceState(null, '', url);
    await Promise.all([loadParticipants(), loadRetreatRates()]);
}

let всеИзГруппы = false;                    // стороннее мероприятие: показать и тех, у кого своих денег нет
let pFilter = 'all';                       // all | debt | advance
let pSort = { key: 'net', dir: 'desc' };   // сортировка по итогу (крупнейшие долги сверху)

async function loadParticipants() {
    const body = document.getElementById('participantsBody');
    body.innerHTML = `<tr><td colspan="7" class="text-center py-8"><span class="loading loading-spinner loading-md"></span></td></tr>`;
    const { data, error } = await Layout.db.rpc('fin_list_retreat_participants', { p_retreat: currentRetreat });
    if (error) { Layout.handleError(error, 'Участники'); return; }
    if (!data?.ok) {
        Layout.showNotification(data?.error?.message || 'Ошибка', 'error');
        return;
    }
    participants = data.result || [];
    await loadOrganizer();
    const toolbar = document.getElementById('participantsToolbar');
    if (toolbar) toolbar.style.display = participants.length ? '' : 'none';
    renderParticipants();
    loadDebtorNotes();
    loadAdvanceDecisions();
    // визиты показывают итог по гостю — после оплаты он тоже меняется
    if (noEventMode) window.FinGuests?.loadVisitList();
}

async function loadOrganizer() {
    организатор = null; группа = null;
    const r = retreats.find(x => x.id === currentRetreat);
    if (noEventMode || !r?.is_external) { renderOrganizer(); return; }
    const { data: g } = await Layout.db.rpc('fin_group_get', { p_retreat: currentRetreat });
    группа = g || null;
    if (g?.payer?.id) организатор = { id: g.payer.id, name: g.payer.name, начислено: true };
    else if (r.contact_vaishnava_id) {
        const { data: v } = await Layout.db.from('vaishnavas')
            .select('id, spiritual_name, first_name, last_name').eq('id', r.contact_vaishnava_id).maybeSingle();
        if (v) организатор = { id: v.id, name: v.spiritual_name || `${v.first_name || ''} ${v.last_name || ''}`.trim() };
    }
    renderOrganizer();
}

// Карточка группы над списком (ВГ, 28.12): сколько начислено, внесено и осталось, расчёт, сводка,
// оплата. Организатора до начисления выбирают здесь же или в самом расчёте
function renderOrganizer() {
    const el = document.getElementById('orgLine');
    if (!el) return;
    const r = retreats.find(x => x.id === currentRetreat);
    if (noEventMode || !r?.is_external) { el.classList.add('hidden'); el.innerHTML = ''; return; }
    el.classList.remove('hidden');
    const m = (v, c = 'INR') => `<span class="whitespace-nowrap">${FinUtils.fmtMoney(v, c)}</span>`;
    const t = группа?.sheet?.totals, черновик = !!группа?.sheet?.draft, начислено = !!t;
    const b = participants.find(p => p.participant_id === организатор?.id)?.balance, c = b?.currency || 'INR';
    const аванс = (группа?.advances || []).reduce((a, x) => a + (Number(x.amount_inr) || 0), 0);
    const наСобытии = (группа?.advances || []).filter(x => !x.moved).reduce((a, x) => a + (Number(x.amount_inr) || 0), 0);
    const блоки = Object.values(b?.blocks || {}), сумма = f => блоки.reduce((a, x) => a + (Number(x[f]) || 0), 0);
    const долг = Number(b?.net) || 0, внесено = сумма('charged') + (Number(b?.general_charged) || 0) - сумма('written_off') - долг;
    const показатели = начислено ? [['Начислено', m(сумма('charged') + (Number(b?.general_charged) || 0), c)],
        ...(аванс ? [['Предоплата', m(аванс)]] : []), [c === 'INR' || !аванс ? 'Оплачено' : 'Оплачено вместе с предоплатой', m(Math.max(0, внесено - (c === 'INR' ? аванс - наСобытии : 0)), c)],
        наСобытии > 0.009 && c === 'INR' && долг > наСобытии ? ['Осталось', `<span class="text-error">${m(долг - наСобытии)}</span>`] : долг > 0.009 ? ['Осталось', `<span class="text-error">${m(долг, c)}</span>`] : долг < -0.009 ? ['Лишнее', m(-долг, c)] : ['Долга нет', '<span class="text-green-800">Оплачено</span>']]
        : [['Начислено', '<span class="text-amber-800">⚠ Ещё нет</span>'], ['Предоплата', m(аванс)]];
    const сами = начислено ? (группа.sheet.lines || []).filter(l => l.self_pay && l.included !== false && l.self_payer_id) : [];
    const самиHtml = сами.map(l => { const d = Number(participants.find(p => p.participant_id === l.self_payer_id)?.balance?.net) || 0, v = participants.find(p => p.participant_id === l.self_payer_id)?.balance?.currency || 'INR';
        return `<button type="button" class="link" data-org-open="${l.self_payer_id}">${e(l.label || 'без имени')}</button> ${d > 0.009 ? m(d, v) : 'оплачено'}`; }).join(', ');
    const варианты = [...participants].sort((a, b) => (a.name || '').localeCompare(b.name || ''))
        .map(p => `<option value="${p.participant_id}" ${p.participant_id === организатор?.id ? 'selected' : ''}>${e(p.name || '')}</option>`).join('');
    const вЧерновике = !организатор?.начислено && черновик && ((группа.sheet.lines || []).find(l => l.org)?.label || группа.sheet.prices?.draft_payer?.name);
    const имя = вЧерновике ? `Платит <b>${e(вЧерновике)}</b>` : организатор ? `Платит <button type="button" class="link font-semibold" data-org-open="${организатор.id}">${e(организатор.name)}</button>` : '<span class="text-amber-800 font-medium">Организатор не назначен</span>';
    const выбор = организатор?.начислено || вЧерновике ? '' : `<select id="orgSelect" class="select select-bordered select-sm max-w-xs ml-1" aria-label="Организатор">
        ${организатор && !participants.some(p => p.participant_id === организатор.id) ? `<option value="${организатор.id}" selected>Сменить организатора</option>` : ''}
        <option value="">${организатор ? 'Без организатора' : 'Выбрать из участников'}</option>${варианты}</select>`;
    const админ = window.hasPermission?.('fin_admin');
    const кнопки = !админ ? '' : `<div class="flex flex-wrap gap-2 w-full sm:w-auto">${начислено ? '<button type="button" class="btn flex-1 sm:flex-none" data-group="sum">Сводка</button>' : ''}
        <button type="button" class="btn flex-1 sm:flex-none ${начислено && !черновик ? '' : 'btn-primary'}" data-group="open">${черновик ? 'Продолжить расчёт' : начислено ? 'Открыть расчёт' : 'Начислить группе'}</button>
        ${начислено && !черновик && долг - наСобытии > 0.009 ? '<button type="button" class="btn btn-primary w-full sm:w-auto" data-group="pay">Принять оплату</button>' : ''}</div>`;
    el.innerHTML = `<div class="card bg-base-100 p-4 sm:p-5"><div class="flex flex-wrap items-start justify-between gap-4"><div class="min-w-0"><div class="text-xl font-bold">${e(r.name_ru || r.short_name || '')}</div>
        <div class="text-sm mt-1">${имя}${выбор}${черновик ? '. Есть черновик, он не начислен' : ''}</div></div>${кнопки}</div>
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-4">${показатели.map(([a, v]) => `<div class="rounded-xl bg-base-200 p-3"><div class="text-sm">${a}</div><div class="text-xl font-bold tabular-nums">${v}</div></div>`).join('')}</div>
        ${сами.length ? `<div class="mt-4 border-t border-base-300 pt-3 text-sm">Платят сами: ${самиHtml}</div>` : ''}</div>`;
}

// Новое окно вместо прежней карточки; старая система расчёта (Сева-ретрит) — как было
function открытьСчёт(pid) {
    const p = participants.find(x => x.participant_id === pid), r = retreats.find(x => x.id === currentRetreat);
    if (!window.hasPermission?.('fin_admin') || !новаяСистема(p?.balance)) return openCardById(pid);
    return noEventMode ? FinPay.open([pid], { счёт: true }) : r?.is_external ? FinGroup.счёт(pid) : openCardById(pid);
}

// Назначить организатора из списка — пишется контактным лицом мероприятия
async function setOrganizer(pid) {
    const r = retreats.find(x => x.id === currentRetreat);
    if (!r) return;
    const { error } = await Layout.db.from('retreats').update({ contact_vaishnava_id: pid || null }).eq('id', r.id);
    if (error) { Layout.handleError(error, 'Организатор'); renderOrganizer(); return; }
    r.contact_vaishnava_id = pid || null;
    const p = participants.find(x => x.participant_id === pid);
    организатор = pid ? { id: pid, name: p?.name || '' } : null;
    Layout.showNotification(pid ? `Организатор: ${организатор.name}` : 'Организатор снят', 'success');
    renderOrganizer();
    renderParticipants();
}

// Рендер с учётом поиска по имени, фильтр-чипов (все/должники/авансы) и сортировки
function renderParticipants() {
    window.FinRetreat?.показать();   // наши ретриты: свой список и окно (js/pages/fin-retreat.js)
    const body = document.getElementById('participantsBody');
    if (!participants.length) {
        body.innerHTML = `<tr><td colspan="7" class="text-center py-6 opacity-60">${noEventMode
            ? 'Пока никому не начислено — нажмите «+ Начислить гостю»' : t('fin_no_participants')}</td></tr>`;
        renderParticipantsSummary();
        return;
    }
    const query = (document.getElementById('pSearch')?.value || '').trim().toLowerCase();
    let list = participants.filter(p => {
        const net = Number(p.balance.net) || 0;
        // гости без события: здесь только долги и авансы из любых периодов, остальное — в «Визитах»
        if (noEventMode && Math.abs(net) < 0.005) return false;
        if (pFilter === 'debt' && net <= 0) return false;
        if (pFilter === 'advance' && net >= 0) return false;
        if (pFilter === 'paid') {
            const начислено = BLOCKS.reduce((a, k) => a + (Number(p.balance.blocks?.[k]?.charged) || 0), 0);
            if (Math.abs(net) > 0.005 || начислено <= 0) return false;
        }
        if (query && !(p.name || '').toLowerCase().includes(query)) return false;
        return true;
    });
    // За группу платит организатор: строки из одних прочерков только мешали (ВГ, 31.12)
    const внешнее = !noEventMode && retreats.find(x => x.id === currentRetreat)?.is_external;
    const естьДеньги = p => BLOCKS.some(k => ['charged', 'paid', 'balance'].some(x => Math.abs(Number(p.balance.blocks?.[k]?.[x]) || 0) > 0.005))
        || ['general_charged', 'general_paid', 'net'].some(x => Math.abs(Number(p.balance[x]) || 0) > 0.005);
    const безДенег = внешнее && !query && pFilter === 'all' ? list.filter(p => !естьДеньги(p)).length : 0;
    if (безДенег && !всеИзГруппы) list = list.filter(естьДеньги);
    const остальныеHtml = !безДенег ? '' : `<tr><td colspan="7" class="text-center"><button type="button" class="btn btn-ghost btn-sm" data-show-all="1">${
        всеИзГруппы ? 'Скрыть тех, у кого нет своих начислений и платежей' : `Без своих начислений и платежей: ${безДенег}. Показать`}</button></td></tr>`;
    list.sort((a, b) => {
        // организатор — всегда первым (ВГ 16.12)
        if (организатор && (a.participant_id === организатор.id) !== (b.participant_id === организатор.id))
            return a.participant_id === организатор.id ? -1 : 1;
        if (pSort.key === 'name') return (a.name || '').localeCompare(b.name || '') * (pSort.dir === 'asc' ? 1 : -1);
        return (Number(a.balance.net) - Number(b.balance.net)) * (pSort.dir === 'asc' ? 1 : -1);
    });
    body.innerHTML = list.map(p => {
        const b = p.balance;
        const cur = валютаРасчёта(b);
        // Закрытый блок отмечаем галочкой, а не прочерком: прочерк одинаково
        // выглядит и у оплаченного, и у того, кому ничего не начисляли (ВГ, 26.08)
        const ячейка = k => {
            const блок = b.blocks[k];
            if (Math.abs(Number(блок.balance)) < 0.005 && Number(блок.charged) > 0) {
                return `<span class="text-success" title="${t('fin_paid')}">${FinUtils.ICONS.check}</span>`;
            }
            return fmtNet(блок.balance, cur);
        };
        // Долг не сходится (деньги не засчитаны, начисление в другой валюте) —
        // видно прямо в списке, а не только в карточке
        const проблемы = (b.problems || []).filter(x => !ждётКурса(x));
        const пробл = проблемы.length
            ? ` <span class="badge badge-warning badge-sm" title="${e(проблемы.map(x => x.message).join('\n'))}">⚠ ${проблемы.length}</span>` : '';
        const орг = p.participant_id === организатор?.id;
        return `<tr class="cursor-pointer hover:bg-base-200${орг ? ' bg-base-200/60 border-b-2 border-base-300' : ''}" data-pid="${p.participant_id}" tabindex="0">
            <td class="font-medium">${e(p.name || '')}${орг ? ' <span class="badge badge-sm badge-primary badge-outline ml-1">организатор</span>' : ''}${пробл}${строкаДоговорённости(p)}${строкаАванса(p)}</td>
            ${видимыеБлоки().map(k => `<td class="text-right">${ячейка(k)}</td>`).join('')}
            <td class="text-right">${fmtNet(Number(b.general_debt) - Number(b.general_advance), cur)}</td>
            <td class="text-right font-semibold">${fmtNetWord(b.net, cur, b)}${crmCancelledBadge(p)}</td>
        </tr>`;
    }).join('') + остальныеHtml || `<tr><td colspan="7" class="text-center py-6 opacity-60">${noEventMode && !query
        ? 'Долгов и предоплат нет' : t('fin_nothing_found')}</td></tr>`;
    renderParticipantsSummary();
}

// Итог: сколько должников/сумма долгов, сколько с авансом/сумма авансов
function renderParticipantsSummary() {
    const el = document.getElementById('pSummary');
    if (!el) return;
    // суммы — по валютам расчёта: рубли гостей с рупиями не складываем
    let debtCount = 0, advCount = 0;
    const debtSum = {}, advSum = {};
    for (const p of participants) {
        const net = Number(p.balance.net) || 0;
        const cur = валютаРасчёта(p.balance);
        if (net > 0) { debtCount++; debtSum[cur] = (debtSum[cur] || 0) + net; }
        else if (net < 0) { advCount++; advSum[cur] = (advSum[cur] || 0) - net; }
    }
    const поВалютам = m => Object.entries(m).map(([c, v]) => FinUtils.fmtMoney(v, c)).join(' + ') || FinUtils.fmtMoney(0, 'INR');
    el.innerHTML =
        `<span class="text-error">${t('fin_debtors')}: ${debtCount} · ${поВалютам(debtSum)}</span>` +
        ` &nbsp;•&nbsp; <span class="text-success">${t('fin_advances')}: ${advCount} · ${поВалютам(advSum)}</span>`;
}

// Сделка в CRM отменена, новой активной взамен нет — казначей видит причину
// долга сразу, не заходя в CRM (ВГ, 07.09)
// Список должников: последняя заметка кассира и срок «принесёт до» — чтобы
// отличать «обещал принести» от «забыл» (фаза 2, шаг 6, ВГ 27.09). Заметки
// импорта «[ИМПОРТ] уточнить…» — не договорённость, не показываем
let debtorNotes = {}; // participant_id -> { note } (есть сделка CRM)
async function loadDebtorNotes() {
    const retreat = currentRetreat;
    debtorNotes = {};
    if (noEventMode) return;
    const pids = participants.filter(p => Number(p.balance.net) > 0.005).map(p => p.participant_id);
    if (!pids.length) return;
    const { data: deals } = await Layout.db.from('crm_deals').select('id, vaishnava_id')
        .eq('retreat_id', retreat).in('vaishnava_id', pids).neq('status', 'cancelled');
    const dealPid = {};
    const notes = {};
    (deals || []).forEach(d => { dealPid[d.id] = d.vaishnava_id; notes[d.vaishnava_id] = { note: null }; });
    const ids = Object.keys(dealPid);
    if (ids.length) {
        const { data } = await Layout.db.from('crm_communications')
            .select('deal_id, type, summary, content, due_date, created_at')
            .in('deal_id', ids).in('type', ['note', 'payment_promise']).not('summary', 'like', '[ИМПОРТ]%')
            .order('created_at', { ascending: false });
        // Договорённость об оплате (674) важнее обычной заметки; старые долги — по последней заметке
        (data || []).forEach(n => {
            const x = notes[dealPid[n.deal_id]];
            if (x && (!x.note || (n.type === 'payment_promise' && x.note.type !== 'payment_promise'))) x.note = n;
        });
    }
    if (retreat !== currentRetreat) return;
    debtorNotes = notes;
    renderParticipants();
}

// толькоЕсть — список наших ретритов: личная договорённость там исключение, об отсутствии не пишем (ВГ 29.12)
function строкаДоговорённости(p, толькоЕсть = false) {
    const d = debtorNotes[p.participant_id];
    if (!d || !(Number(p.balance.net) > 0.005)) return '';
    if (толькоЕсть && d.note?.type !== 'payment_promise') return d.note ? `<div class="text-xs font-normal opacity-70">Заметка ${DateUtils.formatShort(new Date(d.note.created_at))}: ${e(d.note.summary)}</div>` : '';
    if (!d.note) return `<div class="text-xs font-normal text-warning">Нет договорённости об оплате — менеджер записывает её в сделке CRM</div>`;
    const n = d.note;
    // Старая заметка — не договорённость (674): показываем, но с предупреждением
    if (n.type !== 'payment_promise') return `<div class="text-xs font-normal text-warning">Нет договорённости об оплате · заметка ${DateUtils.formatShort(new Date(n.created_at))}: ${e(n.summary)}</div>`;
    const срок = n.due_date ? DateUtils.parseDate(n.due_date) : null;
    const сегодня = new Date(); сегодня.setHours(0, 0, 0, 0);
    const срокHtml = !срок ? ''
        : срок < сегодня ? ` · <span class="text-error">срок прошёл ${DateUtils.formatShort(срок)}</span>`
        : ` · срок ${DateUtils.formatShort(срок)}`;
    return `<div class="text-xs font-normal opacity-70">${DateUtils.formatShort(new Date(n.created_at))} · ${e(n.summary)}${n.content ? ` — ${e(n.content)}` : ''}${срокHtml}</div>`;
}

// Аванс у уехавшего (678): менеджер CRM выясняет и записывает решение в сделке —
// оставить авансом / пожертвовать / вернуть. Проводку делает финансист
const РЕШЕНИЯ_АВАНСА = { keep: 'оставить авансом на следующий ретрит', deposit: 'оставить на балансе (без ретрита)', retreat: 'перенести на ретрит', donate: 'пожертвовать', refund: 'вернуть', split: 'по частям' };
let advanceDecisions = {}; // participant_id -> последняя запись advance_decision
async function loadAdvanceDecisions() {
    const retreat = currentRetreat;
    advanceDecisions = {};
    if (noEventMode) return;
    const pids = participants.filter(p => Number(p.balance.net) < -0.005).map(p => p.participant_id);
    if (!pids.length) return;
    // и отменённые сделки: аванс часто остаётся у отказавшихся
    const { data: deals } = await Layout.db.from('crm_deals').select('id, vaishnava_id')
        .eq('retreat_id', retreat).in('vaishnava_id', pids);
    const dealPid = {};
    (deals || []).forEach(d => { dealPid[d.id] = d.vaishnava_id; });
    const ids = Object.keys(dealPid);
    if (!ids.length) return;
    const { data } = await Layout.db.from('crm_communications')
        .select('deal_id, summary, content, created_at')
        .in('deal_id', ids).eq('type', 'advance_decision')
        .order('created_at', { ascending: false });
    if (retreat !== currentRetreat) return;
    (data || []).forEach(n => { const pid = dealPid[n.deal_id]; if (!advanceDecisions[pid]) advanceDecisions[pid] = n; });
    renderParticipants();
}

function строкаАванса(p) {
    const n = advanceDecisions[p.participant_id];
    if (!n || !(Number(p.balance.net) < -0.005)) return '';
    const решение = РЕШЕНИЯ_АВАНСА[n.content] || n.content || '';
    const комм = n.summary && n.summary.toLowerCase() !== решение.toLowerCase() ? ` — ${e(n.summary)}` : '';
    return `<div class="text-xs font-normal whitespace-pre-line" style="color:#a16207">Решение по авансу (CRM, ${DateUtils.formatShort(new Date(n.created_at))}): ${e(решение)}${комм} · проводится на главной Финансов</div>`;
}

function crmCancelledBadge(p) {
    if (!p?.crm_cancelled) return '';
    return ` <span class="badge badge-ghost badge-sm align-middle" title="${t('fin_crm_cancelled_title')}">${t('fin_crm_cancelled_badge')}</span>`;
}

// Итог со словом: «Долг ₹N» / «Аванс ₹N» — знак и цвет не спорят друг с другом.
// Ноль при наличии начислений — это «Оплачено», а не пустота (ВГ, 26.08)
// До начисления лишние деньги — «Предоплата», после — «Лишнее»: одно слово во всех окнах (ВГ, 31.12)
function словоПлюса(b) {
    const начислено = BLOCKS.reduce((a, k) => a + (Number(b?.blocks?.[k]?.charged) || 0), Number(b?.general_charged) || 0);
    return начислено > 0.005 ? наЯзыке('Лишнее', 'Overpaid', 'अधिक भुगतान') : наЯзыке('Предоплата', 'Prepayment', 'अग्रिम भुगतान');
}
function fmtNetWord(n, cur = 'INR', balance) {
    const v = Number(n) || 0;
    const s = FinUtils.fmtMoney(Math.abs(v), cur);
    if (v > 0) return `<span class="badge badge-error badge-outline whitespace-nowrap font-mono">${t('fin_debt')} ${s}</span>`;
    if (v < 0) return `<span class="badge badge-success badge-outline whitespace-nowrap font-mono">${словоПлюса(balance)} ${s}</span>`;
    const начислено = balance
        ? BLOCKS.reduce((a, k) => a + (Number(balance.blocks?.[k]?.charged) || 0), 0)
        : 0;
    if (начислено > 0) {
        return `<span class="badge badge-success badge-outline whitespace-nowrap gap-1">${FinUtils.ICONS.check} ${t('fin_paid')}</span>`;
    }
    return `<span class="font-mono opacity-40">—</span>`;
}

// ==================== КАРТОЧКА ====================
// Залог мероприятия — в карточке организатора (887, js/fin-bail.js)
function renderCardBail() {
    const el = document.getElementById('cardBail');
    if (!el) return;
    if (noEventMode || card.id !== организатор?.id) { el.innerHTML = ''; return; }
    const id = card.id;
    FinBail.render(el, { retreatId: currentRetreat, payerId: id, payerName: card.name,
        onChange: async () => { await loadParticipants(); if (card.id === id) openCard(id); } });
}

// Под именем: ссылка на карточку человека; «Снять с мероприятия» — только если по событию
// у него нет денег, места в шахматке и живой сделки: тогда в списке его держит одна
// регистрация, и её отмена убирает его из события (ВГ 16.12)
async function renderCardPerson(p, el = document.getElementById('cardPerson')) {
    el.innerHTML = `<a class="link link-primary" href="../vaishnavas/person.html?id=${e(p.participant_id)}" target="_blank" rel="noopener">Карточка человека →</a>`;
    // Взято в долг у ШРСК (1022) — не часть расчёта за ретрит, но напомнить надо здесь же
    Layout.db.rpc('fin_debtors', { p_person: p.participant_id }).then(({ data }) => {
        const sums = {};
        (data || []).forEach(r => { sums[r.currency_code] = Math.round(((sums[r.currency_code] || 0) + Number(r.amount)) * 100) / 100; });
        Object.keys(sums).forEach(c => { if (sums[c] <= 0) delete sums[c]; });
        if (!Object.keys(sums).length || !el.isConnected || el.querySelector('[data-loan]') || card.id !== p.participant_id) return;
        el.insertAdjacentHTML('beforeend', `<a class="link link-error ml-3" data-loan href="accounts.html?tab=debtors">Взято в долг: ${FinUtils.fmtAmountsByCurrency(sums)}</a>`);
    });
    if (noEventMode || !window.hasPermission?.('fin_admin')) return;
    const b = p.balance || {};
    const начислено = BLOCKS.reduce((a, k) => a + Math.abs(Number(b.blocks?.[k]?.charged) || 0), 0);
    if (начислено > 0.005 || Math.abs(Number(b.net) || 0) > 0.005 || Math.abs(Number(b.general_advance) || 0) > 0.005) return;
    const pid = p.participant_id, rid = currentRetreat;
    const [{ data: regs }, { data: места }, { data: сделки }] = await Promise.all([
        Layout.db.from('retreat_registrations').select('id').eq('retreat_id', rid).eq('vaishnava_id', pid)
            .neq('status', 'cancelled').not('is_deleted', 'is', true),
        Layout.db.from('residents').select('id').eq('retreat_id', rid).eq('vaishnava_id', pid).neq('status', 'cancelled').limit(1),
        Layout.db.from('crm_deals').select('id').eq('retreat_id', rid).eq('vaishnava_id', pid).not('status', 'in', '(lead,cancelled)').limit(1)
    ]);
    if (card.id !== pid || !el.isConnected || el.querySelector('[data-unregister]') || !regs?.length || места?.length || сделки?.length) return;
    el.insertAdjacentHTML('beforeend', `<button type="button" class="btn btn-ghost btn-xs text-error" data-unregister="1">Снять с мероприятия</button>
        <span class="text-xs opacity-60">денег и места по событию нет</span>`);
    el.querySelector('[data-unregister]').addEventListener('click', async () => {
        if (!confirm(`Снять ${p.name} с «${card.retreatName}»? Регистрация станет «Отменён», из списка участников человек уйдёт.`)) return;
        const { error } = await Layout.db.from('retreat_registrations').update({ status: 'cancelled' }).in('id', regs.map(x => x.id));
        if (error) { Layout.handleError(error, 'Снять с мероприятия'); return; }
        Layout.showNotification(`${p.name} снят(а) с мероприятия`, 'success');
        document.getElementById('cardModal').close();
        await loadParticipants();
    });
}

// Карточка без показа — для окна наших ретритов: её данными работают возврат, списание, отказ и отмена.
// o — расчёт человека из fin_retreat_overview
async function prepareCard(pid, o) {
    const p = participants.find(x => x.participant_id === pid);
    if (!p) return;
    const r = retreats.find(x => x.id === currentRetreat);
    Object.assign(card, { id: pid, name: p.name, retreatName: r ? Layout.getName(r) : '', dealId: o?.deal_id || null });
    cardCalc = o?.blocks ? { ok: true, blocks: o.blocks, dates: o.dates } : null;
    await Promise.all([loadCardCharges(), loadCardPayments()]);
}

async function openCard(pid, полная = false) {
    if (!полная && window.FinRetreat?.активен() && window.hasPermission?.('fin_admin')) { await FinRetreat.открыть(pid); return; }
    const p = participants.find(x => x.participant_id === pid);
    if (!p) return;
    card.id = pid;
    card.name = p.name;
    document.getElementById('cardName').textContent = p.name;
    const r = retreats.find(x => x.id === currentRetreat);
    card.retreatName = r ? Layout.getName(r) : '';
    document.getElementById('cardRetreat').textContent = card.retreatName;
    renderCardPerson(p);
    renderCardBlocks(p.balance);
    document.getElementById('cardCharges').innerHTML =
        `<tr><td colspan="6" class="text-center py-4"><span class="loading loading-spinner loading-sm"></span></td></tr>`;
    document.getElementById('cardPayments').innerHTML =
        `<tr><td colspan="7" class="text-center py-4"><span class="loading loading-spinner loading-sm"></span></td></tr>`;
    document.getElementById('cardModal').showModal();
    closeCharge(); closePayment();
    renderCardRates();
    renderCardCurrencyBtns();
    loadCardDeposit();
    renderCardBail();
    // Баланс тянем с сервера: список мог устареть после платежей, и карточка
    // показывала нули при живых начислениях (ВГ, 28.08)
    const { data: свежий } = await Layout.db.rpc('fin_get_participant_balance',
        { p_participant: card.id, p_retreat: currentRetreat });
    if (свежий) {
        const inList = participants.find(x => x.participant_id === card.id);
        if (inList) inList.balance = свежий;
        renderCardBlocks(свежий);
        renderCardCurrencyBtns();
    }
    // Начисления подтягиваются из CRM сами при открытии (ТЗ 3.1, сценарий 1);
    // кнопка «Обновить из CRM» остаётся для принудительного пересчёта.
    // У гостей без события CRM нет
    if (noEventMode) {
        document.getElementById('cardCrmInfo').innerHTML = '';
        document.getElementById('cardNotes').innerHTML = '';
        document.getElementById('cardSyncChanges').innerHTML = '';
        cardCalc = null; card.dealId = null;
        await Promise.all([loadCardCharges(), loadCardPayments()]);
        loadCardCompanions();
        return;
    }
    // Недостающие блоки создаются сразу, а изменение уже начисленного (даты в шахматке,
    // условия CRM) — только по кнопке «Применить»: автопересчёт не меняет молча (фаза 2, шаг 7)
    document.getElementById('cardSyncChanges').innerHTML = '';
    if (window.hasPermission?.('fin_admin')) {
        const { data: res } = await Layout.db.rpc('fin_sync_charges_from_crm',
            { p_participant: card.id, p_retreat: currentRetreat, p_mode: window.FinRetreat?.активен() ? 'preview' : 'new_only' });
        if (res?.ok && res.result?.mode !== 'preview' && (res.result?.created || 0) > 0) {
            await loadParticipants();
            const fresh = participants.find(x => x.participant_id === card.id);
            if (fresh) { renderCardBlocks(fresh.balance); renderCardCurrencyBtns(); }
        }
        if (res?.ok) renderSyncChanges(res.changes);
    }
    loadCardCrmInfo();
    await Promise.all([loadCardCharges(), loadCardPayments()]);
    loadCardCompanions();
}

// Кросс-курсы ретрита в шапке: 1$ = X₹ и т.д. (ТЗ 3.1)
let retreatRates = {};   // currency -> rate к INR
// Курс события — свой (договорной, заведён на событие) или общий на дату (579, ВГ 28.09)
let retreatRateOwn = {}; // currency -> true, если курс свой
async function loadRetreatRates() {
    retreatRates = { INR: 1 };
    retreatRateOwn = {};
    const { data } = await Layout.db.rpc('fin_get_retreat_rates', { p_retreat: currentRetreat });
    (data || []).forEach(r => { retreatRates[r.currency_code] = Number(r.rate); retreatRateOwn[r.currency_code] = !!r.is_own; });
    renderRateAlert();
}

// Общий курс в ходу у гостей без события и у событий без своего курса — предупреждаем, если он устарел
async function renderRateAlert() {
    const el = document.getElementById('rateAlert');
    if (!el) return;
    const общие = Object.keys(retreatRates).filter(c => c !== 'INR' && !retreatRateOwn[c]);
    const для = currentRetreat;
    const html = currentRetreat && общие.length ? await FinUtils.staleRateAlert(общие) : '';
    if (для !== currentRetreat) return;
    // гости без события: курс — одной строкой под списком (ВГ 28.12)
    const низ = document.getElementById('gvRate');
    if (низ) низ.innerHTML = !noEventMode ? '' : `Общий курс: ${общие.map(c => `1 ${FinUtils.symbol(c)} = ${retreatRates[c].toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ₹`).join(' · ') || 'не заведён'}
        <a href="dictionaries.html?tab=rates" class="link font-medium ml-2 ${html.includes('alert-error') ? 'text-error' : html ? 'text-amber-800' : ''}">${html ? '⚠ Курс устарел, обновить' : 'Изменить'}</a>`;
    el.innerHTML = noEventMode ? '' : html;
}

function renderCardRates() {
    const el = document.getElementById('cardRates');
    if (!el) return;
    const parts = Object.entries(retreatRates)
        .filter(([c]) => c !== 'INR')
        .map(([c, r]) => `1 ${FinUtils.symbol(c)} = ${Number(r).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ₹${
            noEventMode ? '' : retreatRateOwn[c] ? ' (свой)' : ' (общий)'}`);
    // Курсов нет совсем — ни своего, ни общего: смена валюты и приём в другой валюте не пройдут
    if (!parts.length && новаяСистема(балансКарточки())) {
        el.innerHTML = `<span class="text-warning">${e(t('fin_retreat_rate_missing'))}</span>`;
        return;
    }
    el.textContent = parts.length ? `${noEventMode ? 'Общий курс' : t('fin_rates_header')}: ${parts.join(' · ')}` : '';
}

// Условия и даты из CRM — администратор видит договорённость в момент приёма денег (ТЗ 4.5)
let cardCalc = null;
// ==================== ЗАМЕТКИ СДЕЛКИ ====================
// Договорённость «доплатит позже» жила только в переписке: в карточке и в CRM
// долг висел без объяснения (Вринда-кишори, ВГ 27.09). Заметки пишутся прямо
// в историю сделки CRM — одна история на обе стороны.
async function loadCardNotes() {
    const dealId = card.dealId;
    const { data } = await Layout.db.from('crm_communications')
        .select('summary, content, due_date, created_at, created_by:vaishnavas(spiritual_name, first_name)')
        .eq('deal_id', dealId).in('type', ['note', 'payment_promise'])
        .order('created_at', { ascending: false }).limit(20);
    if (card.dealId === dealId) renderCardNotes(data || []);
}

function renderCardNotes(notes) {
    const el = document.getElementById('cardNotes');
    if (!el) return;
    if (!card.dealId) { el.innerHTML = ''; return; }
    el.innerHTML = `
        <div class="text-xs font-semibold opacity-70 mb-1">${t('crm_notes')}</div>
        ${notes.map(n => `<div class="text-xs py-0.5 border-b border-base-200/60">
            <span class="opacity-50">${DateUtils.formatShort(new Date(n.created_at))}${n.created_by ? ' · ' + e(n.created_by.spiritual_name || n.created_by.first_name || '') : ''}</span>
            ${e(n.summary)}${n.content ? ` <span class="opacity-70">— ${e(n.content)}</span>` : ''}${n.due_date ? ` <span class="opacity-70">· срок ${DateUtils.formatShort(DateUtils.parseDate(n.due_date))}</span>` : ''}
        </div>`).join('')}
        <form id="cardNoteForm" class="flex gap-1 mt-1">
            <input type="text" id="cardNoteText" class="input input-bordered input-xs flex-1" placeholder="Договорённость по оплате — уйдёт в историю сделки CRM">
            <input type="date" id="cardNoteDue" class="input input-bordered input-xs w-36" title="Срок: принесёт до (для списка должников)">
            <button type="submit" class="btn btn-xs">+ ${t('crm_note')}</button>
        </form>`;
    document.getElementById('cardNoteForm').addEventListener('submit', async ev => {
        ev.preventDefault();
        const текст = document.getElementById('cardNoteText').value.trim();
        if (!текст) return;
        const срок = document.getElementById('cardNoteDue').value || null;
        if (await addDealNote(card.dealId, текст, null, срок, 'payment_promise')) { loadCardNotes(); loadDebtorNotes(); }
    });
}

async function addDealNote(dealId, summary, content = null, dueDate = null, type = 'note') {
    const { error } = await Layout.db.from('crm_communications').insert({
        deal_id: dealId, type, direction: 'internal',
        summary, content, due_date: dueDate, created_by: window.currentUser?.vaishnava_id || null
    });
    if (error) { Layout.handleError(error, t('crm_note')); return false; }
    return true;
}

// Деньги человека без ретрита (629): если лежат — предложить зачесть сюда (ВГ, 03.10)
async function loadCardDeposit(el = document.getElementById('cardDeposit')) {
    if (!el) return;
    el.innerHTML = '';
    if (noEventMode) return;
    const pid = card.id, rid = currentRetreat;
    const { data } = await Layout.db.rpc('fin_get_deposits', { p_participant: pid });
    const d = data?.ok ? data.result[0] : null;
    if (!d || card.id !== pid || currentRetreat !== rid) return;
    el.innerHTML = `<div class="alert alert-info py-2 text-sm">
        <span>На балансе человека лежит <b>${FinUtils.fmtMoney(d.amount, d.currency)}</b> без ретрита${d.comment ? ` — ${e(d.comment)}` : ''}.</span>
        ${window.hasPermission?.('fin_admin') ? `<button class="btn btn-sm" data-deposit-apply="1">Зачесть сюда</button>` : ''}
    </div>`;
    el.querySelector('[data-deposit-apply]')?.addEventListener('click', async ev => {
        const btn = ev.currentTarget;
        const ввод = prompt(`Сколько зачесть на «${card.retreatName}»? Не больше ${FinUtils.fmtMoney(d.amount, d.currency)}`, d.amount);
        if (ввод === null) return;
        const сумма = Number(String(ввод).replace(/\s/g, '').replace(',', '.'));
        if (!(сумма > 0)) return;
        btn.disabled = true;
        const res = await FinUtils.rpc('fin_deposit_apply', {
            request_id: FinUtils.newRequestId(), participant_id: pid, retreat_id: rid, amount: сумма });
        if (!FinUtils.handleResult(res)) { btn.disabled = false; return; }
        await refreshAfterChange();
        if (el.isConnected) loadCardDeposit(el);
    });
}

// Больше 3 дней до/после ретрита — не ретрит, а визит «Гость без события» (вариант 2, ВГ 01.10)
async function хвостHtml(d) {
    const днейМежду = (a, b) => Math.round((DateUtils.parseDate(b) - DateUtils.parseDate(a)) / 86400000);
    const до = Math.max(0, днейМежду(d.check_in, d.retreat_start)), после = Math.max(0, днейМежду(d.retreat_end, d.check_out));
    if (d.source !== 'timeline' || (до <= 3 && после <= 3)) return '';
    const { data: внутренний } = await Layout.db.rpc('retreat_is_internal', { p_retreat: currentRetreat });
    return внутренний ? '' : `<div class="alert alert-warning py-1.5 px-2.5 text-xs mb-1">⚠ Пребывание выходит за ретрит: ${[до > 3 ? `до — ${до} дн.` : '', после > 3 ? `после — ${после} дн.` : ''].filter(Boolean).join(', ')}.
            Больше 3 дней — это визит «Гость без события»: <a class="link" href="../placement/timeline.html" target="_blank">шахматка</a> → окно проживания → «Разделить», начисление и оплата хвоста — в «Гостях без события»</div>`;
}

// Почему отменена сделка в CRM
async function cancelReason(pid) {
    const { data: x } = await Layout.db.from('crm_deals').select('cancellation_reason, cancellation_note').eq('vaishnava_id', pid).eq('retreat_id', currentRetreat)
        .eq('status', 'cancelled').order('updated_at', { ascending: false }).limit(1).maybeSingle();
    return x ? [x.cancellation_reason ? (t('crm_reason_' + x.cancellation_reason) || t('crm_cat_other')) : '', x.cancellation_note].filter(Boolean).join('. ') : '';
}
const ratesText = () => Object.entries(retreatRates).filter(([c]) => c !== 'INR')
    .map(([c, r]) => `1 ${FinUtils.symbol(c)} = ${Number(r).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ₹${retreatRateOwn[c] ? '' : ' (общий курс)'}`).join(', ');

async function loadCardCrmInfo() {
    const el = document.getElementById('cardCrmInfo');
    if (el) el.innerHTML = '';
    cardCalc = null;
    card.dealId = null;
    renderCardNotes([]);
    const { data: deal } = await Layout.db.from('crm_deals')
        .select('id').eq('vaishnava_id', card.id).eq('retreat_id', currentRetreat)
        .neq('status', 'cancelled').order('updated_at', { ascending: false }).limit(1).maybeSingle();
    if (deal) {
        card.dealId = deal.id;
        loadCardNotes();
    }
    if (!deal) {
        // Активной сделки нет — если была и её отменили, это должно быть видно
        // сразу вверху карточки, а не пустым местом там, где обычно условия из
        // CRM (ВГ, 07.09)
        const { data: cancelled } = await Layout.db.from('crm_deals')
            .select('cancellation_reason, cancellation_note').eq('vaishnava_id', card.id).eq('retreat_id', currentRetreat)
            .eq('status', 'cancelled').order('updated_at', { ascending: false }).limit(1).maybeSingle();
        if (el && cancelled) {
            const причина = cancelled.cancellation_reason
                ? (t('crm_reason_' + cancelled.cancellation_reason) || t('crm_cat_other')) : '';
            el.innerHTML = `<div class="alert alert-error py-2 px-3 text-sm">
                <span>${t('fin_crm_cancelled_title')}${причина ? ` · ${e(причина)}` : ''}${cancelled.cancellation_note ? `<div class="text-xs opacity-80 mt-0.5">${e(cancelled.cancellation_note)}</div>` : ''}</span>
            </div>`;
        }
        return;
    }
    const { data: calc } = await Layout.db.rpc('crm_calc_participation', { p_deal: deal.id });
    if (!calc?.ok) return;
    setTimeout(() => renderLateHint());
    cardCalc = calc;
    const условия = ['org_fee', 'accommodation', 'meals']
        .map(k => ({ k, term: calc.blocks?.[k]?.term })).filter(x => x.term);
    const метки = условия.map(x =>
        `<span class="badge badge-warning badge-sm gap-1" title="${e(x.term.reason || '')}">
            ${e(blockLabel(x.k))}: ${e(x.term.type)}${x.term.percent ? ' ' + x.term.percent + '%' : ''}${x.term.reason ? ` · ${e(x.term.reason)}` : ''}
        </span>`).join(' ');
    const d = calc.dates;
    const деньги = vals => !vals ? '—' : [['INR','₹'],['RUB','₽'],['USD','$'],['EUR','€']]
        .filter(([c]) => vals[c] != null).map(([c, s]) => `${Number(vals[c]).toLocaleString('ru-RU')} ${s}`).join(' / ') || '—';
    const блок = (k, назв) => {
        const b = calc.blocks?.[k];
        if (!b) return '';
        const срок = b.during && Number(b.between?.nights ?? b.between?.days) > 0
            ? `<div class="text-[11px] opacity-60 pl-2">${t('fin_during_retreat')}: ${b.during.nights ?? b.during.days} · ${деньги(b.during)}<br>${t('fin_outside_retreat')}: ${b.between.nights ?? b.between.days} · ${деньги(b.between)}${b.between.discount_percent ? ` (−${b.between.discount_percent}%)` : ''}</div>` : '';
        const усл = b.term ? `<span class="badge badge-warning badge-xs ml-1" title="${e(b.term.reason || '')}">${e(b.term.type)}${b.term.percent ? ' ' + b.term.percent + '%' : ''}</span>` : '';
        return `<div class="py-0.5 border-b border-base-200/60 last:border-0">
            <div class="flex justify-between gap-2 text-xs">
                <span class="opacity-60">${назв}${усл}</span>
                <span class="font-mono text-right ${b.term ? 'text-amber-700 font-semibold' : ''}">${деньги(b.final)}</span>
            </div>${срок}${b.note ? `<div class="text-[11px] text-warning pl-2">${e(b.note)}</div>` : ''}
        </div>`;
    };
    // Доп. услуги (extra) — не считаются в CRM по прайс-листу (произвольная
    // сумма прямых расходов вроде такси, симки и т.п.), поэтому не заведены
    // в crm_calc_participation: показываем не «условие», а то, что реально
    // уже начислено на карточке участника (ВГ, сен 2026)
    const cardP = participants.find(x => x.participant_id === card.id);
    const extraCharged = Number(cardP?.balance?.blocks?.extra?.charged) || 0;
    const extraLine = extraCharged > 0.005 ? `<div class="py-0.5 border-b border-base-200/60 last:border-0">
        <div class="flex justify-between gap-2 text-xs">
            <span class="opacity-60">${blockLabel('extra')}</span>
            <span class="font-mono text-right">${FinUtils.fmtMoney(extraCharged, валютаРасчёта(cardP?.balance))}</span>
        </div>
    </div>` : '';

    // Даты — из шахматки по всем записям гостя; из сделки — пока не размещён (фаза 2, шаг 7)
    const откудаДаты = { timeline: 'по шахматке', deal: 'по сделке — в шахматке ещё нет', retreat: 'по датам ретрита — в шахматке ещё нет' }[d.source] || '';
    const места = d.rooms || [];
    const списокМест = места.length > 1 ? `<div class="text-[11px] opacity-60 mb-0.5">${места.map(m =>
        `${e(m.building || '—')}${m.room ? ' №' + e(String(m.room)) : ''} ${DateUtils.formatShort(DateUtils.parseDate(m.check_in))} — ${DateUtils.formatShort(DateUtils.parseDate(m.check_out))}`).join(' · ')}</div>` : '';
    const вынос = await хвостHtml(d);
    if (el) el.innerHTML = `${вынос}
        <div class="bg-base-200/40 rounded-lg px-2.5 py-1.5">
            <div class="flex flex-wrap items-center gap-2 text-[11px] uppercase tracking-wide opacity-50 mb-0.5">
                <span>${t('fin_crm_terms_info')} · <span class="normal-case">${DateUtils.formatShort(DateUtils.parseDate(d.check_in))} — ${DateUtils.formatShort(DateUtils.parseDate(d.check_out))}, ${d.nights_total} ноч.${места.length > 1 ? '' : d.building ? ` · ${e(d.building)}${d.room ? ' №' + e(String(d.room)) : ''}` : ''}${d.whole_room ? ` · <b>${e(t('timeline_whole_room_short') === 'timeline_whole_room_short' ? 'номер целиком' : t('timeline_whole_room_short'))}</b>` : ''}${откудаДаты ? ` · ${откудаДаты}` : ''}</span></span>
            </div>
            ${списокМест}
            ${блок('org_fee', blockLabel('org_fee'))}
            ${блок('accommodation', blockLabel('accommodation'))}
            ${блок('meals', blockLabel('meals'))}
            ${extraLine}
            ${метки ? `<div class="mt-1">${метки}</div>` : ''}
        </div>`;
    // Сводка в валюте пересчитывается по ценам CRM — теперь, когда расчёт загружен
    if (cardCurrency !== 'INR') {
        const p = participants.find(x => x.participant_id === card.id);
        if (p) renderCardBlocks(p.balance);
    }
    // и расшифровка курсов в истории платежей: она опирается на цены из расчёта
    if (card.payments?.length) renderCardPayments();
}

// Плашка «расчёт изменился»: было → стало по каждому блоку, применяется одной кнопкой
function renderSyncChanges(changes) {
    const el = document.getElementById('cardSyncChanges');
    const изм = (changes || []).filter(c => c.action === 'update');
    if (!изм.length) { el.innerHTML = ''; return; }
    const деньги = (v, c) => FinUtils.fmtMoney(Number(v) || 0, c || 'INR');
    const строки = изм.map(c => {
        const разница = c.old_currency === c.currency ? Number(c.new_net) - Number(c.old_net) : null;
        return `<div class="py-0.5">
            <b>${e(blockLabel(c.kind))}:</b> ${деньги(c.old_net, c.old_currency)} → ${деньги(c.new_net, c.currency)}${разница != null ? ` <span class="font-mono">(${разница > 0 ? '+' : '−'}${деньги(Math.abs(разница), c.currency)})</span>` : ''}
            <div class="text-xs opacity-70">было: ${e(c.old_description || '')}<br>стало: ${e(c.new_description || '')}</div>
        </div>`;
    }).join('');
    el.innerHTML = `<div class="alert alert-warning py-2 px-3 text-sm items-start">
        <div class="flex-1">
            <div class="font-semibold mb-1">Расчёт изменился (шахматка или условия CRM) — начисления пока прежние</div>
            ${строки}
        </div>
        <button type="button" class="btn btn-sm btn-warning" id="cardSyncApply">Применить</button>
    </div>`;
    el.querySelector('#cardSyncApply').addEventListener('click', syncFromCrm);
}

// «Подтянуть из CRM»: материализация расчёта в начисления (ТЗ 3.1, сценарий 1)
async function syncFromCrm() {
    if (!card.id) return;
    const { data: res, error } = await Layout.db.rpc('fin_sync_charges_from_crm',
        { p_participant: card.id, p_retreat: currentRetreat });
    if (error) { Layout.handleError(error, 'CRM'); return; }
    if (FinUtils.handleResult(res)) {
        const r = res.result || {};
        if (r.no_deal) Layout.showNotification(t('fin_no_deal_in_crm'), 'warning');
        else Layout.showNotification(`CRM → ${t('fin_charges')}: +${r.created || 0} / ~${r.updated || 0}`, 'success');
        document.getElementById('cardSyncChanges').innerHTML = '';
        await refreshAfterChange();
        loadCardCrmInfo();
    }
}

// Валюта сводных карточек блоков (замечание ВГ 24.08): «в той валюте, в которой
// человек хочет оплатить». Пересчёт по цене CRM каждого блока (не по курсу
// ретрита) — тогда цифры сводки совпадают с подстановкой в форме платежа.
let cardCurrency = 'INR';

function renderCardCurrencyBtns() {
    const el = document.getElementById('cardCurrencyBtns');
    if (!el) return;
    // Новая система: карточка в одной валюте — валюте расчёта гостя. Кассир
    // меняет её при приезде («привёз рубли»), переключателя 4 валют нет (ВГ, 27.09)
    const b = балансКарточки();
    if (новаяСистема(b)) {
        const откуда = { chosen: 'выбрана кассиром', first_payment: 'по первой оплате', default: 'по умолчанию', no_event: 'по умолчанию' }[b.currency_source] || '';
        el.innerHTML = `<label class="flex items-center gap-1 text-xs">
            <span class="opacity-60">Валюта расчёта</span>
            <select class="select select-bordered select-xs" id="cardSettleCurrency" ${window.hasPermission?.('fin_admin') ? '' : 'disabled'}>${payCurrencyOptions(b.currency)}</select>
            <span class="opacity-50">${e(откуда)}</span>
        </label>`;
        el.querySelector('#cardSettleCurrency').addEventListener('change', ev => сменитьВалютуРасчёта(ev.target.value));
        return;
    }
    const active = FinUtils.refs.currencies.filter(c => c.is_active !== false);
    const list = active.length ? active : [{ code: 'INR' }];
    el.innerHTML = list.map(c =>
        `<button type="button" class="join-item btn btn-xs ${c.code === cardCurrency ? 'btn-active' : ''}" data-cardcur="${e(c.code)}">${e(FinUtils.symbol(c.code))}</button>`
    ).join('');
}

// Смена валюты расчёта (и она же — «засчитать по курсу ретрита» для денег,
// которые ещё не засчитаны): деньги в других валютах засчитываются по курсу
// ретрита, начисления переводятся в новую валюту — всё одной операцией
async function сменитьВалютуРасчёта(cur) {
    const b = балансКарточки();
    const та_же = cur === b?.currency;
    const вопрос = та_же
        ? `Засчитать деньги в других валютах по курсу ретрита и перевести начисления в ${FinUtils.symbol(cur)}?`
        : `Валюта расчёта: ${FinUtils.symbol(cur)} ${cur}.\nДеньги в других валютах засчитаются по курсу ретрита, начисления переведутся в ${FinUtils.symbol(cur)}. Продолжить?`;
    if (!confirm(вопрос)) { renderCardCurrencyBtns(); return; }
    const res = await FinUtils.rpc('fin_set_settlement_currency',
        { participant_id: card.id, retreat_id: currentRetreat, currency_code: cur });
    if (!FinUtils.handleResult(res)) { renderCardCurrencyBtns(); return; }
    // строки открытой формы посчитаны в прежней валюте — закрываем её
    closePayment();
    await refreshAfterChange();
    renderCardCurrencyBtns();
}

// О каждом расхождении — предупреждение сверху, со счётом и списком, и кнопка,
// которая его исправляет (не засчитанные деньги, начисление в другой валюте)
function renderCardProblems(b, el = document.getElementById('cardProblems')) {
    if (!el) return;
    const все = новаяСистема(b) ? (b.problems || []) : [];
    // Предоплата до курса ретрита — не расхождение, а ожидание (582, ВГ 29.09)
    const ждут = все.filter(ждётКурса);
    const список = все.filter(x => !ждётКурса(x));
    const можно = window.hasPermission?.('fin_admin');
    el.innerHTML = (список.length ? `<div class="alert alert-warning py-2 px-3 text-sm mb-2 flex-col items-start gap-1">
        <div class="font-medium">⚠ Долг посчитан не полностью: ${список.length}</div>
        <ul class="text-xs list-disc pl-4">${список.map(x => `<li>${e(x.message)}</li>`).join('')}</ul>
        ${можно ? `<button type="button" class="btn btn-xs btn-outline" data-settle-fix="1">Привести к валюте расчёта ${e(FinUtils.symbol(b.currency))} по курсу ретрита</button>` : ''}
    </div>` : '') + (ждут.length ? `<div class="alert py-2 px-3 text-sm mb-2 flex-col items-start gap-1">
        <ul class="text-xs list-disc pl-4">${ждут.map(x => `<li>${e(x.message)}</li>`).join('')}</ul>
    </div>` : '');
}
function ждётКурса(x) { return x.code === 'awaiting_retreat_rate'; }

// Автовалюта блока (ВГ, 24.08): строка платежа участника задаёт валюту его
// блока в сводке — «Николай вносит проживание в рублях → блок в рублях».
// Блоки без строки показываются в валюте переключателя.
let blockFormCurrency = {};
let формСлепок = '';
function syncBlockCurrencies() {
    blockFormCurrency = {};
    const части = [];
    const секция = document.getElementById('paySection');
    if (секция && !секция.classList.contains('hidden')) {
        document.querySelectorAll('#payRows .pay-row').forEach(row => {
            const pid = rowPid(row);
            const kind = row.querySelector('.pay-kind').value;
            const cur = row.querySelector('.pay-currency').value;
            // сумма входит в слепок: «доп сумма» в блоке пересчитывается по ходу ввода
            части.push(`${pid}|${kind}|${cur}|${row.querySelector('.pay-amount').value}`);
            if (pid === card.id) blockFormCurrency[kind] = cur;
        });
    }
    const слепок = части.join(';');
    if (слепок === формСлепок) return;
    формСлепок = слепок;
    const p = participants.find(x => x.participant_id === card.id);
    if (p) renderCardBlocks(p.balance);
    // мини-разбивки добавленных участников — в валютах их строк
    document.querySelectorAll('#payRows .pay-row.pay-other').forEach(row => {
        const pid = row.querySelector('.pay-person-id')?.value;
        if (pid && pidData.balance[pid]) renderOtherBreakdown(row, pidData.balance[pid]);
    });
}

// Коэффициент пересчёта блока участника в валюту: цена CRM, иначе курс ретрита
function блокКоэф(pid, kind, cur) {
    // новая система: остаток уже в валюте расчёта, в другую — по курсу ретрита
    const b = pid === card.id ? балансКарточки() : pidData.balance[pid];
    if (новаяСистема(b)) return cur ? 1 / курсКРасчёту(cur, b.currency) : 1;
    if (!cur || cur === 'INR') return 1;
    const calc = pid === card.id ? cardCalc : pidData.calc[pid];
    const f = calc?.blocks?.[kind]?.final;
    if (f && Number(f.INR) > 0 && Number(f[cur]) > 0) return Number(f[cur]) / Number(f.INR);
    return retreatRates[cur] ? 1 / retreatRates[cur] : 1;
}

// Валюта, выбранная в форме для блока данного участника (последняя строка)
function формнаяВалютаБлока(pid, kind) {
    let cur = null;
    document.querySelectorAll('#payRows .pay-row').forEach(row => {
        if (rowPid(row) === pid && row.querySelector('.pay-kind').value === kind) {
            cur = row.querySelector('.pay-currency').value;
        }
    });
    return cur;
}

// Разложение остатка блока по валютам (ВГ, 24.08): «сумма к оплате в рублях, а
// доплата в другой валюте — доп суммой». Введённые строки формы идут своими
// валютами, непокрытый хвост — в валюте последней строки блока.
// Без формы — одна часть в валюте блока.
function разложениеБлока(pid, kind, balanceInr, валютаПоУмолчанию) {
    const части = [];
    let остатокInr = balanceInr;
    let последняя = null;
    const секция = document.getElementById('paySection');
    if (секция && !секция.classList.contains('hidden')) {
        document.querySelectorAll('#payRows .pay-row').forEach(row => {
            if (rowPid(row) !== pid || row.querySelector('.pay-kind').value !== kind) return;
            последняя = row.querySelector('.pay-currency').value;
            const v = Number(row.querySelector('.pay-amount').value) || 0;
            if (v <= 0) return;
            части.push({ cur: последняя, v });
            остатокInr -= v * rowRateInr(row);
        });
    }
    const cur = последняя || валютаПоУмолчанию;
    if (Math.abs(остатокInr) > 0.005 || !части.length) {
        части.push({ cur, v: остатокInr * блокКоэф(pid, kind, cur) });
    }
    // одинаковые валюты складываем: «₽ 100 + ₽ 50» читается как ошибка
    const свёрнуто = [];
    for (const ч of части) {
        const есть = свёрнуто.find(x => x.cur === ч.cur);
        if (есть) есть.v += ч.v; else свёрнуто.push({ ...ч });
    }
    return свёрнуто.filter(x => Math.abs(x.v) > 0.005);
}

function фмтЧасти(части, валютаЕслиПусто) {
    if (!части.length) return FinUtils.fmtMoney(0, валютаЕслиПусто);
    return части.map(x => FinUtils.fmtMoney(x.v, x.cur)).join(' + ');
}

// Несколько валют — столбиком, друг под другом: в линейку они слипаются и
// последние суммы не видны (ВГ, 24.08)
function фмтЧастиHtml(части, валютаЕслиПусто, cls = '') {
    if (!части.length) return `<span class="font-mono ${cls}">${FinUtils.fmtMoney(0, валютаЕслиПусто)}</span>`;
    if (части.length === 1) return `<span class="font-mono ${cls}">${FinUtils.fmtMoney(части[0].v, части[0].cur)}</span>`;
    return `<span class="font-mono ${cls} flex flex-col items-end leading-tight">${
        части.map(x => `<span class="whitespace-nowrap">${FinUtils.fmtMoney(x.v, x.cur)}</span>`).join('')}</span>`;
}

// То же для карты «валюта → сумма» (итоговые долг/аванс)
function фмтВалHtml(m, валютаЕслиПусто, cls = '') {
    return фмтЧастиHtml(Object.entries(m).map(([cur, v]) => ({ cur, v })), валютаЕслиПусто, cls);
}

function renderCardBlocks(b) {
    const isAdmin = window.hasPermission?.('fin_admin');
    const новая = новаяСистема(b);
    renderCardProblems(b);
    // новая система — все блоки и итог в валюте расчёта, без пересчёта
    const валютаИтога = новая ? b.currency : cardCurrency;
    const валютаБлока = k => новая ? b.currency : (blockFormCurrency[k] || cardCurrency);
    // Коэффициент блока: своя цена CRM в его валюте; без цены — курс ретрита
    const кБлоку = k => {
        const cur = валютаБлока(k);
        if (новая || cur === 'INR') return 1;
        const f = cardCalc?.blocks?.[k]?.final;
        if (f && Number(f.INR) > 0 && Number(f[cur]) > 0) return Number(f[cur]) / Number(f.INR);
        return retreatRates[cur] ? 1 / retreatRates[cur] : 1;
    };
    const cell = (k, block) => {
        const kx = кБлоку(k);
        const cardCur = валютаБлока(k);
        // Часть долга блока могла быть погашена «Общим» платежом (зачёт по
        // приоритету блоков, ТЗ 7) — показываем это явно, иначе «Оплачено 0 /
        // Остаток 0» при активном начислении выглядит как ошибка.
        // «зачтено из общего» — платежи без блока; «из аванса» — переплата
        // соседнего блока, погасившая долг этого (ВГ, 25.08)
        const fromOffset = Number(block.offset) || 0;
        // списано округлением курса при доплате другой валютой (новая система)
        const writtenOff = Number(block.written_off) || 0;
        const fromGeneral = Math.max(0, (Number(block.charged) - Number(block.paid)) - Number(block.balance) - fromOffset - writtenOff);
        const balance = Number(block.balance);
        // «Оплачено» — всё, что фактически покрыло блок: прямые платежи, общий платёж
        // и зачёт от соседнего блока; иначе при оплате «общим» стоит «Оплачено 0» (ВГ 02.10)
        const paidTotal = Number(block.paid) + fromGeneral + fromOffset;
        // Остаток блока с разложением по валютам: основная сумма + доплата (ВГ, 24.08)
        const части = разложениеБлока(card.id, k, balance, cardCur);
        const мульти = части.length > 1;
        const balanceHtml = balance === 0 && Number(block.charged) > 0
            ? `<span class="font-mono">${FinUtils.fmtMoney(0, cardCur)}</span>`
            : мульти
                ? фмтЧастиHtml(части, cardCur, 'text-error')
                : fmtNet(balance * kx, cardCur);
        // Небольшой остаток долга можно простить — «Списать»; переплату по блоку —
        // оставить пожертвованием пост-фактум (чек-лист v3, п.3; ВГ 24.08)
        const списать = isAdmin && balance > 0
            ? `<button type="button" class="btn btn-ghost btn-xs text-error px-1 -mr-1" data-writeoff="${k}" title="${t('fin_write_off_title')}">${t('fin_write_off')}</button>`
            : isAdmin && balance < 0
            ? `<button type="button" class="btn btn-ghost btn-xs text-success px-1 -mr-1" data-donate-advance="${k}" title="${t('fin_keep_as_donation')}">${t('fin_type_donation')}</button>`
            : '';
        return `
        <div class="border border-base-300 rounded-lg p-2">
            <div class="text-xs font-semibold uppercase opacity-60 mb-1 flex justify-between items-center gap-1">${blockLabel(k)}${списать}</div>
            <div class="text-xs flex justify-between gap-2"><span>${t('fin_charged')}</span><span class="font-mono">${FinUtils.fmtMoney(Number(block.charged) * kx, cardCur)}</span></div>
            <div class="text-xs flex justify-between gap-2"><span>${t('fin_paid')}</span><span class="font-mono">${FinUtils.fmtMoney(paidTotal * kx, cardCur)}</span></div>
            ${fromGeneral > 0 ? `<div class="text-xs flex justify-between gap-2 text-success pl-2 opacity-80"><span>${t('fin_incl')} ${t('fin_from_general')}</span><span class="font-mono">${FinUtils.fmtMoney(fromGeneral * kx, cardCur)}</span></div>` : ''}
            ${fromOffset > 0 ? `<div class="text-xs flex justify-between gap-2 text-success pl-2 opacity-80"><span>${t('fin_incl')} ${t('fin_from_advance')}</span><span class="font-mono">${FinUtils.fmtMoney(fromOffset * kx, cardCur)}</span></div>` : ''}
            ${writtenOff > 0 ? `<div class="text-xs flex justify-between gap-2 opacity-70" title="Недостача при оплате другой валютой в пределах шага округления"><span>Списано: округление</span><span class="font-mono">${FinUtils.fmtMoney(writtenOff, cardCur)}</span></div>` : ''}
            <div class="text-sm flex justify-between gap-2 mt-1 pt-1 border-t border-base-200 items-start"><span>${t('fin_balance')}</span>${balanceHtml}</div>
        </div>`;
    };
    // Итог собирает долг по валютам блоков — «сколько человек должен в конкретных
    // валютах» (ВГ, 24.08): проживание в ₽, питание в ₹ → «₽ 24 366,67 + ₹ 11 900»
    const kОбщ = новая || cardCurrency === 'INR' ? 1 : (retreatRates[cardCurrency] ? 1 / retreatRates[cardCurrency] : 1);
    const долгВал = {}, авансВал = {};
    BLOCKS.forEach(k => {
        // итог собирается из тех же частей, что показаны в блоке — включая доплаты
        разложениеБлока(card.id, k, Number(b.blocks[k].balance), валютаБлока(k)).forEach(({ cur, v }) => {
            if (v > 0.005) долгВал[cur] = (долгВал[cur] || 0) + v;
            else if (v < -0.005) авансВал[cur] = (авансВал[cur] || 0) - v;
        });
    });
    if (Number(b.general_debt) > 0) долгВал[валютаИтога] = (долгВал[валютаИтога] || 0) + Number(b.general_debt) * kОбщ;
    if (Number(b.general_advance) > 0) авансВал[валютаИтога] = (авансВал[валютаИтога] || 0) + Number(b.general_advance) * kОбщ;
    const totalNet = Number(b.net) || 0;
    // Итог — чистая позиция: долг одного блока гасится авансом другого. Раньше
    // показывался только аванс целиком, и «Долг ₹1 900 + Аванс ₹2 251 = Аванс
    // ₹2 251» выглядело как потерянный долг (ВГ, 24.08).
    const неттоВал = {};
    const плюс = (cur, v) => { неттоВал[cur] = (неттоВал[cur] || 0) + v; };
    Object.entries(долгВал).forEach(([cur, v]) => плюс(cur, v));
    Object.entries(авансВал).forEach(([cur, v]) => плюс(cur, -v));
    Object.keys(неттоВал).forEach(cur => { if (Math.abs(неттоВал[cur]) < 0.005) delete неттоВал[cur]; });
    const частиИтога = Object.entries(неттоВал).map(([cur, v]) => ({ cur, v }));
    const всеДолг = частиИтога.length && частиИтога.every(x => x.v > 0);
    const всеАванс = частиИтога.length && частиИтога.every(x => x.v < 0);
    const подпись = всеДолг ? t('fin_debt') : всеАванс ? словоПлюса(b) : t('fin_total');
    const цвет = всеДолг ? 'text-error' : всеАванс ? 'text-success' : '';
    // при чистом авансе показываем модуль — знак и слово не должны спорить
    const показИтога = частиИтога.map(x => ({ cur: x.cur, v: всеАванс ? -x.v : x.v }));
    const начисленоВсего = BLOCKS.reduce((a, k) => a + (Number(b.blocks[k].charged) || 0), 0);
    const итогHtml = !частиИтога.length
        ? (начисленоВсего > 0
            ? `<span class="badge badge-success badge-outline whitespace-nowrap gap-1">${FinUtils.ICONS.check} ${t('fin_paid')}</span>`
            : `<span class="font-mono opacity-40">—</span>`)
        : частиИтога.length > 1
            ? `<span class="text-right"><span class="text-[11px] uppercase opacity-60 ${цвет}">${подпись}</span>
               ${фмтЧастиHtml(показИтога, валютаИтога, `${цвет} font-semibold`)}</span>`
            : `<span class="badge ${всеДолг ? 'badge-error' : 'badge-success'} badge-outline whitespace-nowrap font-mono">${подпись} ${фмтЧасти(показИтога, валютаИтога)}</span>`;
    // «Факт списания долга» одной операцией из итога (ВГ, 24.08): долги блоков
    // списываются, авансы оформляются пожертвованием — карточка закрывается в ноль
    const списатьВсё = isAdmin && totalNet > 0
        ? `<button type="button" class="btn btn-ghost btn-xs text-error px-1 -mr-1" data-writeoff-all="1" title="${t('fin_write_off_title')}">${t('fin_write_off')}</button>`
        // Аванс тоже закрывается из итога — раньше кнопка была только в блоке,
        // и её искали здесь (ВГ, 28.08)
        : isAdmin && totalNet < 0
        // Аванс можно и вернуть деньгами: человек отказался от участия, часть
        // оставил пожертвованием, остальное просит назад (ВГ, 05.09)
        ? `<div class="flex flex-col items-start -mr-1">
            <button type="button" class="btn btn-ghost btn-xs text-success px-1" data-donate-all="1" title="${t('fin_keep_as_donation')}">${t('fin_type_donation')}</button>
            <button type="button" class="btn btn-ghost btn-xs text-warning px-1" data-refund-advance="1" title="${t('fin_refund_advance_hint')}">${t('fin_refund')}</button>
           </div>`
        : '';
    const блокиEl = document.getElementById('cardBlocks');
    блокиEl.classList.toggle('md:grid-cols-5', !noEventMode);
    блокиEl.classList.toggle('md:grid-cols-4', noEventMode);
    блокиEl.innerHTML =
        видимыеБлоки().map(k => cell(k, b.blocks[k])).join('') +
        `<div class="border-2 rounded-lg p-2 ${totalNet > 0 ? 'border-error' : totalNet < 0 ? 'border-success' : 'border-base-300'}">
            <div class="text-xs font-semibold uppercase opacity-60 mb-1 flex justify-between items-start gap-1">${t('fin_total')}${списатьВсё}</div>
            <div class="text-xs flex justify-between gap-2 items-start"><span>${t('fin_debt')}</span>${фмтВалHtml(долгВал, валютаИтога)}</div>
            <div class="text-xs flex justify-between gap-2 items-start"><span>${словоПлюса(b)}</span>${фмтВалHtml(авансВал, валютаИтога)}</div>
            <div class="text-sm flex justify-between gap-2 mt-1 pt-1 border-t border-base-200 items-start"><span>${t('fin_total')}</span>${итогHtml}${crmCancelledBadge(participants.find(x => x.participant_id === card.id))}</div>
        </div>`;
}

let cardChargesById = {};
// Сначала активные (по типу — Оргвзнос/Проживание/Питание/Доп.), затем история
// отменённых — тоже по типу, внутри каждого типа от новых к старым (ВГ, 07.09)
function сортировкаНачислений(a, b) {
    if (a.is_cancelled !== b.is_cancelled) return a.is_cancelled ? 1 : -1;
    const kOrder = k => { const i = BLOCKS.indexOf(k); return i === -1 ? BLOCKS.length : i; };
    const ka = kOrder(a.kind), kb = kOrder(b.kind);
    if (ka !== kb) return ka - kb;
    const dt = new Date(a.created_at) - new Date(b.created_at);
    return a.is_cancelled ? -dt : dt;
}
async function loadCardCharges() {
    const { data, error } = await Layout.db.from('fin_v_charges').select('*')
        .eq('participant_id', card.id).eq('retreat_id', currentRetreat)
        .order('created_at');
    if (error) { Layout.handleError(error, 'Начисления'); return; }
    data?.sort(сортировкаНачислений);
    cardChargesById = Object.fromEntries((data || []).map(c => [c.id, c]));
    const isAdmin = window.hasPermission?.('fin_admin');
    document.getElementById('cardCharges').innerHTML = (data || []).map(c => `
        <tr class="${c.is_cancelled ? 'opacity-60 line-through' : ''} ${!c.is_cancelled && Number(c.discount_amount) > 0 ? 'bg-amber-50' : ''}">
            <td class="whitespace-nowrap">${e(blockLabel(c.kind))}<div class="text-xs opacity-50">${c.occurred_on ? DateUtils.formatShort(DateUtils.parseDate(c.occurred_on)) : ''}</div></td>
            <td>${e(c.description || '')}${c.quantity != 1 ? ` <span class="opacity-70">(${c.quantity} × ${FinUtils.fmtMoney(c.unit_price, c.currency_code || 'INR')})</span>` : ''}${c.is_cancelled ? ` <span class="badge badge-ghost badge-xs no-underline">${t('fin_cancelled')}</span>${c.cancelled_reason ? `<div class="text-xs opacity-60">${t('fin_reason')}: ${e(c.cancelled_reason)}</div>` : ''}` : ''}${c.creation_reason === 'crm_auto' ? ` <span class="badge badge-info badge-xs no-underline">CRM</span>` : c.creation_reason?.startsWith('Перерасчёт') ? `<div class="text-xs text-amber-700">${e(c.creation_reason)}</div>` : c.creation_reason?.includes('Пересчёт (') ? `<div class="text-xs opacity-60">${e(c.creation_reason)}</div>` : c.creation_reason?.startsWith('Группа:') ? `<div class="text-xs opacity-60">${t(retreats.find(r => r.id === currentRetreat)?.is_external ? 'retreats_is_external' : 'group_event_retreat')} · ${e(c.creation_reason)}</div>` : c.creation_reason ? `<div class="text-xs opacity-60">${t('fin_post_close_reason')}: ${e(c.creation_reason)}</div>` : ''}${Number(c.discount_amount) > 0 && (c.discount_reason || c.agreed_with) ? `<div class="text-xs opacity-60">${e(c.discount_reason || '')}${c.agreed_with ? ` · ${t('fin_agreed_with').toLowerCase()}: ${e(c.agreed_with)}` : ''}</div>` : ''}</td>
            <td class="text-right font-mono">${FinUtils.fmtMoney(c.amount, c.currency_code || 'INR')}</td>
            <td class="text-right font-mono">${Number(c.discount_amount) > 0 ? FinUtils.fmtMoney(c.discount_amount, c.currency_code || 'INR') : '—'}</td>
            <td class="text-right font-mono font-semibold">${FinUtils.fmtMoney(c.net_amount, c.currency_code || 'INR')}</td>
            <td class="text-right whitespace-nowrap">${!c.is_cancelled && isAdmin ? `<button class="btn btn-ghost btn-xs" data-recalc-charge="${c.id}" title="${t('fin_recalc')}">
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="w-4 h-4"><path stroke-linecap="round" stroke-linejoin="round" d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931z"/></svg>
            </button>` : ''}${!c.is_cancelled && isAdmin ? `<button class="btn btn-ghost btn-xs text-error" data-cancel-charge="${c.id}" data-desc="${e(c.description || blockLabel(c.kind))}" title="${t('fin_cancel_charge')}">
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="w-4 h-4"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/></svg>
            </button>` : ''}</td>
        </tr>`).join('') || `<tr><td colspan="6" class="text-center py-3 opacity-60">${t('fin_no_charges')}</td></tr>`;
    renderLateHint();
}

// ==================== ПОЗДНИЙ ВЫЕЗД УЧАСТНИКА (731) ====================
// Шкала та же, что в «Начислить гостю/группе» (ВГ 22.10): до 14:00 — без доплаты, 14–19 — ½ суток,
// после 19 — сутки. Здесь только подсказка по «Уезжает в ~» из шахматки: «Начислить» заполняет
// обычную форму начисления, «Не брать» — договорённость (fin_stay_agreements), подсказка уходит.
// Цена суток — проживание участника из CRM ÷ ночей
async function renderLateHint(el = document.getElementById('cardLateHint'), opts = {}) {
    if (!el) return;
    el.innerHTML = '';
    const pid = card.id, ret = currentRetreat;
    if (noEventMode || typeof FinAgreement === 'undefined' || !window.hasPermission?.('fin_admin')) return;
    const { data: места } = await Layout.db.from('residents').select('id, check_in, check_out, departure_time')
        .eq('vaishnava_id', pid).eq('retreat_id', ret).eq('status', 'confirmed')
        .not('departure_time', 'is', null).not('room_id', 'is', null)
        .order('check_out', { ascending: false }).limit(1);
    const m = места?.[0];
    const время = m?.departure_time?.slice(0, 5);
    const k = FinAgreement.lateFactor(время);
    if (!m?.check_out || !k) return;
    if (Object.values(cardChargesById).some(c => !c.is_cancelled && (c.description || '').startsWith('Поздний выезд'))) return;
    const ag = (await FinAgreement.load([m.id]))[m.id]?.late_fee;
    if (ag || card.id !== pid || currentRetreat !== ret) return;
    const d = cardCalc?.dates;
    const ночей = d?.check_in && d?.check_out ? Math.round((DateUtils.parseDate(d.check_out) - DateUtils.parseDate(d.check_in)) / 864e5) : 0;
    const вал = opts.cur || 'INR';
    const жильё = Number(cardCalc?.blocks?.accommodation?.final?.[вал]) || 0;
    const сумма = ночей > 0 && жильё > 0 ? Math.round(k * жильё / ночей) : 0;
    const когда = DateUtils.formatShort(DateUtils.parseDate(m.check_out));
    const описание = `Поздний выезд ${когда} ~${время} (${FinAgreement.lateLabel(k)})`;
    el.innerHTML = `<div class="alert py-2 px-3 text-sm flex flex-wrap items-center gap-2">
        <span>Уезжает ${e(когда)} в ~${e(время)} — по правилу <b>${e(FinAgreement.lateLabel(k))}</b>${сумма ? ` ≈ ${FinUtils.fmtMoney(сумма, вал)}` : ''}</span>
        <span class="ml-auto flex gap-1">
            <button type="button" class="btn btn-primary btn-xs" data-late="charge">Начислить</button>
            <button type="button" class="btn btn-ghost btn-xs" data-late="skip">Не брать</button></span></div>`;
    el.querySelector('[data-late="charge"]').onclick = () => {
        if (opts.charge) { opts.charge({ description: описание, amount: сумма, occurred_on: m.check_out }); return; }
        openCharge({ noRibbon: true });
        const row = document.querySelector('#chargeRows .chg-row');
        if (!row) return;
        row.querySelector('.chg-kind').value = 'accommodation';
        row.querySelector('.chg-kind').dispatchEvent(new Event('change'));
        row.querySelector('.chg-desc').value = описание;
        row.querySelector('.chg-qty').value = 1;
        row.querySelector('.chg-currency').value = 'INR';
        row.querySelector('.chg-price').value = сумма || '';
        row.querySelector('.chg-date').value = m.check_out;
        row.querySelector('.chg-qty').dispatchEvent(new Event('input'));
    };
    el.querySelector('[data-late="skip"]').onclick = async () => {
        const c = await FinAgreement.ask({ who: `${card.name} · ${когда}`, what: 'Доплата за поздний выезд',
            calcText: сумма ? FinUtils.fmtMoney(сумма, вал) : FinAgreement.lateLabel(k), valueText: 'не брать' });
        if (c === null) return;
        if (await FinAgreement.save(m.id, 'late_fee', сумма || null, 0, c)) el.innerHTML = '';
    };
}

// «Откуда он эти курсы берёт?» (ВГ, 24.08): курс платежа — не из справочника,
// а следствие прайса CRM: питание $128 = ₹11 200 даёт 87,5. Пишем это словами,
// иначе дробное число выглядит взятым с потолка.
function объяснитьКурс(p) {
    const cur = p.currency_code;
    const rate = Number(p.rate_used);
    const число = n => Number(n).toLocaleString('ru-RU', { maximumFractionDigits: 4 });
    const f = cardCalc?.blocks?.[p.balance_kind]?.final;
    if (f && Number(f[cur]) > 0 && Number(f.INR) > 0
        && Math.abs(rate - Number(f.INR) / Number(f[cur])) < 0.01) {
        return `${t('fin_rate_by_crm')}: ${FinUtils.fmtMoney(f[cur], cur)} = ${FinUtils.fmtMoney(f.INR, 'INR')}`;
    }
    if (retreatRates[cur] && Math.abs(rate - Number(retreatRates[cur])) < 0.0001) {
        return `${t('fin_rate_by_retreat')} ${число(rate)}`;
    }
    if (p.source === 'crm') return `${t('fin_rate_crm_historic')} ${число(rate)}`;
    return `${t('fin_at_rate')} ${число(rate)}`;
}

async function loadCardPayments() {
    const { data, error } = await Layout.db.rpc('fin_get_participant_payments', { p_participant: card.id, p_retreat: currentRetreat });
    if (error) { Layout.handleError(error, 'Платежи'); return; }
    card.payments = data || [];
    card.companionPayments = [];   // спутники подгрузит loadCardCompanions
    renderCardPayments();
}

function renderCardPayments() {
    const isAdmin = window.hasPermission?.('fin_admin');
    const statusBadge = s => ({
        active: '',
        reversed: `<span class="badge badge-ghost badge-xs">${t('fin_reversed_badge')}</span>`,
        refunded_partially: `<span class="badge badge-warning badge-xs">${t('fin_refunded_partially')}</span>`,
        refunded_fully: `<span class="badge badge-neutral badge-xs">${t('fin_refunded_fully')}</span>`,
        // Платёж принят до переезда: в журнале его нет, он свёрнут в начальный остаток
        pre_cutover: `<span class="badge badge-ghost badge-xs">${t('fin_before_cutover')}</span>`
    }[s] || '');
    // Куда пришли деньги: счёт, если известен, иначе способ оплаты или канал.
    // У платежей до переезда счёт часто не заполнялся — тогда виден хотя бы способ.
    const куда = p => [p.account_name, p.payment_system, FinUtils.channelLabel(p.payment_channel)]
        .filter(Boolean).join(' · ') || '—';
    // Совместная оплата: в таблице видны платежи всех участников операции, с
    // именем в строке — иначе, чтобы понять, кто и сколько внёс, приходилось
    // открывать карточку каждого (чек-лист «оплата за нескольких», п.3)
    const чужие = card.companionPayments || [];
    const парно = чужие.length > 0;
    document.getElementById('thPayWho')?.classList.toggle('hidden', !парно);
    const b = балансКарточки();
    const новая = новаяСистема(b);
    // Списания округления — видимые строки истории, как платежи (ВГ, 27.09)
    const списания = новая ? (b.writeoffs || []).map(w => ({
        _списание: true, _свой: true, _кто: card.name, occurred_on: String(w.created_at).slice(0, 10),
        balance_kind: w.kind, amount: w.amount, currency_code: w.currency_code, reason: w.reason
    })) : [];
    const все = [...card.payments.map(x => ({ ...x, _кто: card.name, _свой: true })), ...чужие, ...списания]
        .sort((a, b) => String(b.occurred_on).localeCompare(String(a.occurred_on)));
    // Деньги не в валюте расчёта: сколько засчитано по курсу ретрита. Старая
    // система — как было: курс и сумма в ₹
    const пересчёт = p => {
        if (!новая) return p.currency_code !== 'INR'
            ? `<div class="text-xs opacity-70">${объяснитьКурс(p)} → ₹ ${Number(p.amount_base).toLocaleString('ru-RU')}</div>` : '';
        if (p.source !== 'ledger' || !p.balance_kind || p.balance_kind === 'none' || p.currency_code === b.currency) return '';
        if (p.settle_amount != null) return `<div class="text-xs opacity-70">засчитано ${FinUtils.fmtMoney(p.settle_amount, p.settle_currency)} по курсу ретрита</div>`;
        return p._свой === false || p.is_reversed || p.type === 'reversal' ? ''
            : `<div class="text-xs text-warning">⚠ не засчитан в ${e(FinUtils.symbol(b.currency))}</div>`;
    };
    document.getElementById('cardPayments').innerHTML = все.map(p => p._списание ? `
        <tr>
            ${парно ? `<td class="whitespace-nowrap text-xs">${e(p._кто)}</td>` : ''}
            <td class="whitespace-nowrap">${DateUtils.formatShort(DateUtils.parseDate(p.occurred_on))}</td>
            <td>Списано: ${e(String(p.reason || '').toLowerCase())}</td>
            <td>${e(blockLabel(p.balance_kind))}</td>
            <td class="text-right font-mono opacity-70">${FinUtils.fmtMoney(p.amount, p.currency_code)}</td>
            <td class="text-xs opacity-60">не деньги — уменьшение долга</td>
            <td></td><td></td>
        </tr>` : `
        <tr class="${p.is_reversed ? 'opacity-60' : ''}${p._свой === false ? ' bg-base-200/40' : ''}">
            ${парно ? `<td class="whitespace-nowrap text-xs">${e(p._кто || card.name)}</td>` : ''}
            <td class="whitespace-nowrap">${DateUtils.formatShort(DateUtils.parseDate(p.occurred_on))}</td>
            <td>${e(p.direction === 'out' && p.type === 'payment' ? t('fin_change') : FinUtils.typeLabel(p.type))}</td>
            <td>${e(blockLabel(p.balance_kind))}</td>
            <td class="text-right font-mono ${p.direction === 'out' ? 'text-warning' : ''}">${p.direction === 'out' ? '−' : ''}${FinUtils.fmtMoney(p.amount, p.currency_code)}${пересчёт(p)}</td>
            <td class="whitespace-nowrap">${e(куда(p))}</td>
            <td>${statusBadge(p.status)}</td>
            <td class="text-right">${p._свой === false ? '' : isAdmin && p.type === 'payment' && p.direction !== 'out' && p.operation_id ? `<a class="btn btn-ghost btn-xs" href="dds.html?op=${p.operation_id}" title="${t('fin_realloc_action')}">
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="w-4 h-4"><path stroke-linecap="round" stroke-linejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99"/></svg>
            </a>` : ''}${p._свой === false || новая ? '' : isAdmin && p.type === 'payment' && Number(p.available_to_refund) > 0 ? `<button class="btn btn-ghost btn-xs" data-refund="${p.posting_id}" title="${t('fin_refund')}">
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="w-4 h-4"><path stroke-linecap="round" stroke-linejoin="round" d="M9 15L3 9m0 0l6-6M3 9h12a6 6 0 010 12h-3"/></svg>
            </button>` : ''}</td>
        </tr>`).join('') || `<tr><td colspan="${парно ? 8 : 7}" class="text-center py-3 opacity-60">${t('fin_no_payments')}</td></tr>`;
}

// «Платили вместе» (ВГ, 25.08): в карточке не было видно спутника, за которого
// шла общая оплата, и его долг оставался незамеченным
async function loadCardCompanions() {
    const el = document.getElementById('cardCompanions');
    if (!el) return;
    el.innerHTML = '';
    card.companionPayments = [];
    const операции = [...new Set((card.payments || []).map(p => p.operation_id).filter(Boolean))];
    if (!операции.length) return;
    const { data } = await Layout.db.from('fin_v_account_ledger')
        .select('participant_id, participant_name, operation_id')
        .in('operation_id', операции)
        .not('participant_id', 'is', null);
    const другие = [...new Map((data || [])
        .filter(x => x.participant_id !== card.id)
        .map(x => [x.participant_id, x])).values()];
    if (!другие.length) return;
    const балансы = await Promise.all(другие.map(async x => {
        const { data: b } = await Layout.db.rpc('fin_get_participant_balance',
            { p_participant: x.participant_id, p_retreat: currentRetreat });
        return { ...x, net: Number(b?.net) || 0, balance: b };
    }));
    // Платежи спутников — в общую таблицу карточки, с именем в строке (п.3)
    const чужиеПлатежи = await Promise.all(другие.map(async x => {
        const { data } = await Layout.db.rpc('fin_get_participant_payments',
            { p_participant: x.participant_id, p_retreat: currentRetreat });
        return (data || []).map(p => ({ ...p, _кто: x.participant_name || '', _свой: false }));
    }));
    card.companionPayments = чужиеПлатежи.flat();
    renderCardPayments();
    // Парная оплата: долги и история спутников видны прямо здесь, без ухода
    // из карточки — «чтобы видеть всю историю платежа и задолженности за двоих»
    // (ВГ, 28.08)
    const мойБаланс = балансКарточки();
    const мойNet = Number(мойБаланс?.net) || 0;
    const мояВалюта = валютаРасчёта(мойБаланс);
    // итог пары складываем, только если все считаются в одной валюте
    const однаВалюта = балансы.every(x => валютаРасчёта(x.balance) === мояВалюта);
    const итогПары = балансы.reduce((a, x) => a + x.net, мойNet);
    const деньги = (v, cur = мояВалюта) => v > 0.005
        ? `<span class="text-error">${t('fin_debt')} ${FinUtils.fmtMoney(v, cur)}</span>`
        : v < -0.005
            ? `<span class="text-success">${t('fin_advance')} ${FinUtils.fmtMoney(-v, cur)}</span>`
            : `<span class="opacity-60">0</span>`;
    // зачёт между участниками: сумма в валюте донора, получателю — по курсу ретрита (мигр. 639)
    const зачётМожно = true;
    el.innerHTML = `
        <div class="border border-base-300 rounded-lg p-2 mb-2">
            <div class="flex flex-wrap items-center gap-2 text-xs mb-1">
                <span class="opacity-70">${t('fin_paid_together')}</span>
                ${однаВалюта ? `<span class="ml-auto">${t('fin_pair_total')}: <b>${деньги(итогПары)}</b></span>` : ''}
            </div>
            ${балансы.map(x => `
                <details class="companion" data-cid="${x.participant_id}">
                    <summary class="text-sm cursor-pointer flex flex-wrap items-center gap-2">
                        <span class="font-medium">${e(x.participant_name || '')}</span>
                        ${деньги(x.net, валютаРасчёта(x.balance))}
                        <span class="ml-auto flex gap-1">
                            ${зачётМожно && ((x.net < -0.005 && мойNet > 0.005) || (x.net > 0.005 && мойNet < -0.005))
                                ? `<button type="button" class="btn btn-xs btn-outline btn-success" data-offset-from="${x.participant_id}" title="${t('fin_offset_hint')}">${t('fin_offset_advance')}</button>` : ''}
                            ${x.net > 0.005
                                ? `<button type="button" class="btn btn-xs btn-outline" data-pay-for="${x.participant_id}">${t('fin_pay_for_him')}</button>` : ''}
                            <button type="button" class="btn btn-ghost btn-xs" data-open-participant="${x.participant_id}">${t('fin_open_card')}</button>
                        </span>
                    </summary>
                    <div class="companion-body pt-1"></div>
                </details>`).join('')}
        </div>`;
    // содержимое подгружаем при раскрытии — карточка не должна тормозить
    el.querySelectorAll('details.companion').forEach(det => {
        det.addEventListener('toggle', async () => {
            const тело = det.querySelector('.companion-body');
            if (!det.open || тело.dataset.loaded) return;
            тело.dataset.loaded = '1';
            const данные = балансы.find(x => x.participant_id === det.dataset.cid);
            const блоки = BLOCKS.map(k => {
                const b = данные?.balance?.blocks?.[k];
                const cur = валютаРасчёта(данные?.balance);
                if (!b || !(Number(b.charged) || Number(b.paid))) return '';
                return `<div class="border border-base-300 rounded p-1.5 text-[11px]">
                    <div class="font-semibold uppercase opacity-60">${e(blockLabel(k))}</div>
                    <div class="flex justify-between"><span>${t('fin_charged')}</span><span class="font-mono">${FinUtils.fmtMoney(b.charged, cur)}</span></div>
                    <div class="flex justify-between"><span>${t('fin_paid')}</span><span class="font-mono">${FinUtils.fmtMoney(b.paid, cur)}</span></div>
                    <div class="flex justify-between border-t border-base-200 mt-0.5 pt-0.5"><span>${t('fin_balance')}</span>${fmtNet(b.balance, cur)}</div>
                </div>`;
            }).join('');
            const { data: платежи } = await Layout.db.rpc('fin_get_participant_payments',
                { p_participant: det.dataset.cid, p_retreat: currentRetreat });
            тело.innerHTML =
                `<div class="grid grid-cols-2 md:grid-cols-4 gap-1 mb-1">${блоки}</div>` +
                `<div class="overflow-x-auto"><table class="table table-xs"><tbody>${
                    (платежи || []).map(pp => `<tr class="${pp.is_reversed ? 'opacity-50' : ''}">
                        <td class="whitespace-nowrap">${DateUtils.formatShort(DateUtils.parseDate(pp.occurred_on))}</td>
                        <td>${e(pp.direction === 'out' ? t('fin_change') : FinUtils.typeLabel(pp.type))}</td>
                        <td>${e(blockLabel(pp.balance_kind))}</td>
                        <td class="text-right font-mono">${pp.direction === 'out' ? '−' : ''}${FinUtils.fmtMoney(pp.amount, pp.currency_code)}</td>
                    </tr>`).join('') || `<tr><td class="opacity-60">${t('fin_no_payments')}</td></tr>`
                }</tbody></table></div>`;
        });
    });
}

// Открыть форму платежа сразу со строками спутника: «пишет остаток, но куда
// вносить — этого нет» (ВГ, 28.08)
// pid — один человек или список (начислили нескольким в «Гостях без события» —
// платит обычно один за всех, ВГ 30.11)
async function openPaymentFor(pid) {
    const pids = Array.isArray(pid) ? pid : [pid];
    if (noEventMode && card.id) { closeCharge(); await FinPay.open([card.id, ...pids.filter(x => x !== card.id)]); return; }
    if (window.FinRetreat?.активен()) { closeCharge(); await FinRetreat.оплата([card.id, ...pids.filter(x => x !== card.id)]); return; }
    // если у владельца карточки переплата, деньги за спутника можно не брать —
    // сначала зачёт (ВГ, 28.08)
    const мойNet = Number(participants.find(x => x.participant_id === card.id)?.balance?.net) || 0;
    if (мойNet < -0.005) {
        Layout.showNotification(
            `${t('fin_offset_available')}: ${FinUtils.fmtMoney(-мойNet, валютаКарточки())} — ${t('fin_offset_advance')}`, 'info');
    }
    openPayment();
    if (document.getElementById('paySection').classList.contains('hidden')) return;   // карточка не открыта
    await new Promise(r => setTimeout(r, 150));
    const { data: люди } = await Layout.db.from('vaishnavas')
        .select('id, spiritual_name, first_name, last_name').in('id', pids);
    for (const id of pids) {
        const data = (люди || []).find(x => x.id === id);
        if (data) добавитьВОплату(id, data.spiritual_name || `${data.first_name || ''} ${data.last_name || ''}`.trim());
    }
    document.getElementById('paySection').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

// Строка платежа за другого человека: имя и id — его долги подтянутся сами
function добавитьВОплату(pid, имя) {
    addOtherParticipantRow();
    const row = [...document.querySelectorAll('#payRows .pay-row')].pop();
    row.querySelector('.pay-person').value = имя;
    row.querySelector('.pay-person-id').value = pid;
    document.querySelector(`[data-pay-roommate="${pid}"]`)?.remove();
}

// Гость без события: соседи по номеру с теми же датами и с долгом — кнопкой
// в форме оплаты, чтобы один заплатил за двоих (ВГ 30.11: «не видно, как оплатить за 2х»)
async function предложитьСоседей() {
    const el = document.getElementById('payRoommates');
    if (!el) return;
    el.innerHTML = '';
    if (!noEventMode || !card.id) return;
    const cardId = card.id;
    const с = new Date(); с.setDate(с.getDate() - 120);
    const { data: мои } = await Layout.db.from('residents').select('room_id, check_in, check_out')
        .eq('vaishnava_id', cardId).is('retreat_id', null).not('room_id', 'is', null).gte('check_out', DateUtils.toISO(с));
    if (!мои?.length) return;
    const { data: рядом } = await Layout.db.from('residents').select('vaishnava_id, room_id, check_in, check_out')
        .in('room_id', [...new Set(мои.map(x => x.room_id))]).is('retreat_id', null)
        .not('vaishnava_id', 'is', null).neq('vaishnava_id', cardId).gte('check_out', DateUtils.toISO(с));
    const pids = [...new Set((рядом || []).filter(r => мои.some(m => m.room_id === r.room_id
        && m.check_in === r.check_in && m.check_out === r.check_out)).map(r => r.vaishnava_id))];
    if (!pids.length) return;
    const [{ data: люди }, ...балансы] = await Promise.all([
        Layout.db.from('vaishnavas').select('id, spiritual_name, first_name, last_name').in('id', pids),
        ...pids.map(pid => Layout.db.rpc('fin_get_participant_balance', { p_participant: pid, p_retreat: currentRetreat }))]);
    if (card.id !== cardId) return;   // карточку успели сменить
    el.innerHTML = pids.map((pid, i) => {
        const b = балансы[i]?.data;
        const net = Number(b?.net) || 0;
        if (net <= 0.005 || участникиФормы().has(pid)) return '';   // уже в форме
        const ч = (люди || []).find(x => x.id === pid);
        const имя = ч ? (ч.spiritual_name || `${ч.first_name || ''} ${ч.last_name || ''}`.trim()) : '';
        return `<button type="button" class="btn btn-outline btn-primary btn-sm" data-pay-roommate="${pid}" data-name="${e(имя)}">
            + Оплатить и за соседа по номеру: ${e(имя)} — ${t('fin_debt').toLowerCase()} ${FinUtils.fmtMoney(net, валютаРасчёта(b))}</button>`;
    }).join('');
    el.querySelectorAll('[data-pay-roommate]').forEach(btn =>
        btn.addEventListener('click', () => добавитьВОплату(btn.dataset.payRoommate, btn.dataset.name)));
}

// Зачесть аванс спутника в долг владельца карточки: деньги пары уже в кассе,
// поэтому переносим не деньги, а их принадлежность — штатным перераспределением
// платежа (сторно + новый платёж с исправленным распределением)
async function offsetFromCompanion(pid) {
    const мойБалансНач = participants.find(x => x.participant_id === card.id)?.balance;
    const мойNet = Number(мойБалансНач?.net) || 0;
    const { data: егоБаланс } = await Layout.db.rpc('fin_get_participant_balance',
        { p_participant: pid, p_retreat: currentRetreat });
    const егоNet = Number(егоБаланс?.net) || 0;
    // донор — тот, у кого переплата; получатель — тот, у кого долг. Зачёт нужен
    // в обе стороны: аванс бывает и у владельца карточки (ВГ, 28.08)
    const донорId = мойNet < -0.005 ? card.id : pid;
    const получательId = донорId === card.id ? pid : card.id;
    const b = донорId === card.id ? мойБалансНач : егоБаланс;
    const донорNet = донорId === card.id ? мойNet : егоNet;
    const мой = донорId === card.id ? егоNet : мойNet;   // долг получателя
    if (донорNet >= -0.005 || мой <= 0.005) return;

    // строки платежей донора по блокам, где у него переплата
    const авансБлоки = BLOCKS.filter(k => Number(b.blocks[k].balance) < -0.005);
    const { data: строки } = await Layout.db.from('fin_v_account_ledger')
        .select('posting_id, operation_id, participant_id, participant_balance_kind, amount, amount_base, account_id, is_reversed, type')
        .eq('participant_id', донорId).eq('type', 'payment');
    const годные = (строки || []).filter(x => !x.is_reversed && авансБлоки.includes(x.participant_balance_kind));
    // Аванс из загрузки рубежа живёт в начальном остатке, проводок под ним нет —
    // перевешивать нечего, зачитываем на уровне остатков (ВГ, 05.09)
    if (!годные.length) { await зачестьМеждуУчастниками(донорId, получательId); return; }

    // берём строки одной операции, пока не покроем долг
    const поОперациям = {};
    годные.forEach(x => (поОперациям[x.operation_id] = поОперациям[x.operation_id] || []).push(x));
    // переносим не больше, чем есть у донора и чем нужно получателю —
    // иначе донор ушёл бы в долг на ровном месте
    const лимит = Math.min(мой, -донорNet);
    let выбор = null;
    for (const [opId, список] of Object.entries(поОперациям)) {
        const набор = [];
        let сумма = 0;
        for (const x of список.sort((a, c) => Number(c.amount_base) - Number(a.amount_base))) {
            if (сумма >= лимит - 0.005) break;
            if (сумма + Number(x.amount_base) > лимит + 0.005) continue;
            набор.push(x); сумма += Number(x.amount_base);
        }
        if (набор.length) { выбор = { opId, набор, сумма }; break; }
    }
    if (!выбор) { await зачестьМеждуУчастниками(донорId, получательId); return; }

    // на какие блоки владельца зачесть — по его долгам, по порядку
    const балансПолучателя = получательId === card.id ? мойБалансНач : егоБаланс;
    const долги = BLOCKS.map(k => ({ k, v: Number(балансПолучателя.blocks[k].balance) || 0 })).filter(x => x.v > 0.005);

    // полное новое распределение операции: чужие строки не трогаем
    const { data: всеСтроки } = await Layout.db.from('fin_v_account_ledger')
        .select('posting_id, participant_id, participant_balance_kind, amount, amount_base')
        .eq('operation_id', выбор.opId);
    const переносимые = new Set(выбор.набор.map(x => x.posting_id));
    let остатокДолга = долги.slice();
    const rows = (всеСтроки || []).map(x => {
        if (!переносимые.has(x.posting_id)) {
            return { participant_id: x.participant_id, participant_balance_kind: x.participant_balance_kind, amount: x.amount };
        }
        // строка уезжает владельцу карточки — на первый непокрытый блок долга
        const цель = остатокДолга.find(d => d.v > 0.005) || { k: долги[0]?.k || 'org_fee', v: 0 };
        цель.v -= Number(x.amount_base);
        return { participant_id: получательId, participant_balance_kind: цель.k, amount: x.amount };
    });

    const сумма = выбор.набор.reduce((a, x) => a + Number(x.amount_base), 0);
    if (!confirm(`${t('fin_offset_advance')}: ${FinUtils.fmtMoney(сумма, 'INR')}\n${t('fin_offset_confirm')}`)) return;
    const res = await FinUtils.rpc('fin_reallocate_payment', {
        request_id: FinUtils.newRequestId(),
        operation_id: выбор.opId,
        rows,
        reason: `Зачёт аванса: ${FinUtils.fmtMoney(сумма, 'INR')} с одного участника пары на долг другого`
    });
    if (FinUtils.handleResult(res)) {
        await refreshAfterChange();
        loadCardCompanions();
    }
}

// Открытая рядом шахматка узнаёт, что деньги изменились, и обновляет значки долга (timeline.js)
function changed() { try { localStorage.setItem('srsk_fin_changed', String(Date.now())); } catch { /* приватный режим */ } }
async function refreshAfterChange() {
    changed();
    await loadParticipants();
    if (card.id && document.getElementById('cardModal').open) {
        const p = participants.find(x => x.participant_id === card.id);
        if (p) { renderCardBlocks(p.balance); renderCardCurrencyBtns(); }
        await Promise.all([loadCardCharges(), loadCardPayments()]);
    }
    await window.FinRetreat?.обновлено();
}

// ==================== ФОРМА: НАЧИСЛЕНИЯ ====================
function chargeRowHtml(idx) {
    return `
    <div class="border border-base-300 rounded-lg p-3 mb-2 chg-row" data-idx="${idx}">
        <div class="grid grid-cols-2 md:grid-cols-3 gap-2">
            <div class="form-control relative">
                <label class="label py-0"><span class="label-text text-xs">${t('fin_participant')}</span></label>
                <input type="text" class="input input-bordered input-sm chg-person" autocomplete="off" required>
                <input type="hidden" class="chg-person-id">
            </div>
            <div class="form-control">
                <label class="label py-0"><span class="label-text text-xs">${t('fin_block')}</span></label>
                <select class="select select-bordered select-sm chg-kind">${CHARGE_KINDS.map(k => `<option value="${k}">${e(blockLabel(k))}</option>`).join('')}</select>
            </div>
            <div class="form-control">
                <label class="label py-0"><span class="label-text text-xs">${t('fin_description')}</span></label>
                <input type="text" class="input input-bordered input-sm chg-desc" required>
            </div>
            <div class="form-control">
                <label class="label py-0"><span class="label-text text-xs chg-qty-label">${t('fin_quantity')}</span></label>
                <input type="number" class="input input-bordered input-sm chg-qty" value="1" min="0.01" step="any" required>
            </div>
            <!-- Дни правятся через даты, сумма пересчитывается сама (ТЗ 3.4) -->
            <!-- Два поля дат в одной колонке не помещаются в узком окне — там на всю строку -->
            <div class="form-control chg-dates-wrap hidden col-span-2 md:col-span-3 lg:col-span-1">
                <label class="label py-0"><span class="label-text text-xs">${t('fin_dates_from')} — ${t('fin_dates_to')}</span></label>
                <div class="flex gap-1">
                    <input type="date" class="input input-bordered input-sm chg-date-from w-full min-w-0">
                    <input type="date" class="input input-bordered input-sm chg-date-to w-full min-w-0">
                </div>
                <!-- «Начислить» с датами сразу пишет шахматку, кухню и CRM (фаза 2, шаг 7б, ВГ 03.10).
                     Только проживание и только весь срок: доп. отрезок (ночь в другой гостинице) — без галочки -->
                <label class="chg-stay-wrap hidden flex items-center gap-1 mt-1 text-xs cursor-pointer">
                    <input type="checkbox" class="checkbox checkbox-xs chg-whole-stay"> Весь срок — обновить шахматку, кухню и CRM
                </label>
                <!-- Выезд раньше: уехал совсем (кухня тоже перестаёт кормить) или живёт сам и ест с нами
                     (номер закрывается, с этой даты — «Самостоятельное проживание» с питанием), ВГ 03.10 -->
                <div class="chg-leave-wrap hidden text-xs mt-1 pl-5 space-y-0.5">
                    <label class="flex items-center gap-1 cursor-pointer"><input type="radio" class="radio radio-xs chg-leave" value="gone" checked> уехал совсем</label>
                    <label class="flex items-center gap-1 cursor-pointer flex-wrap"><input type="radio" class="radio radio-xs chg-leave" value="self"> остаётся жить сам и питается с нами до
                        <input type="date" class="input input-bordered input-xs chg-self-until"></label>
                </div>
            </div>
            <div class="form-control">
                <label class="label py-0"><span class="label-text text-xs">${t('fin_unit_price')}</span></label>
                <div class="flex gap-1">
                    <input type="number" class="input input-bordered input-sm chg-price w-full" min="0" step="0.01" required>
                    <!-- Цена вводится в любой валюте, в учёт идёт ₹ по прайсу CRM (ВГ, 25.08) -->
                    <select class="select select-bordered select-sm chg-currency w-20">${payCurrencyOptions(валютаКарточки())}</select>
                </div>
            </div>
            <div class="form-control">
                <label class="label py-0"><span class="label-text text-xs">${t('fin_occurred_on')}</span></label>
                <input type="date" class="input input-bordered input-sm chg-date" value="${FinUtils.todayISO()}">
            </div>
            <div class="form-control">
                <label class="label py-0"><span class="label-text text-xs">${t('fin_discount')}</span></label>
                <input type="number" class="input input-bordered input-sm chg-discount" min="0" step="0.01" placeholder="0">
            </div>
            <div class="form-control col-span-2 md:col-span-3 hidden chg-discount-reason-wrap">
                <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
                    <div class="form-control">
                        <label class="label py-0"><span class="label-text text-xs">${t('fin_discount_reason')}</span></label>
                        <input type="text" class="input input-bordered input-sm chg-discount-reason">
                    </div>
                    <div class="form-control">
                        <label class="label py-0"><span class="label-text text-xs">${t('fin_agreed_with')}</span></label>
                        <input type="text" class="input input-bordered input-sm chg-agreed-with">
                    </div>
                </div>
            </div>
        </div>
        <!-- Питание участника — по приёмам из шахматки, завтрак и обед отдельно (ВГ, 02.10) -->
        <div class="chg-meals-wrap hidden mt-2"></div>
        <div class="text-right text-sm mt-2 opacity-70 chg-total"></div>
        ${idx > 0 ? `<button type="button" class="btn btn-ghost btn-sm text-error mt-1" aria-label="${t('fin_remove_row')}" onclick="this.closest('.chg-row').remove()">${FinUtils.ICONS.x}</button>` : ''}
    </div>`;
}

// «Уехал совсем / живёт сам» — только когда выезд в форме раньше, чем в шахматке
function updateLeaveChoice(row) {
    const wrap = row.querySelector('.chg-leave-wrap');
    const to = row.querySelector('.chg-date-to').value;
    const прежний = row.dataset.stayOut;
    const раньше = row.querySelector('.chg-kind').value === 'accommodation' && row.querySelector('.chg-whole-stay').checked
        && to && прежний && to < прежний;
    wrap.classList.toggle('hidden', !раньше);
    const until = row.querySelector('.chg-self-until');
    if (раньше && !until.value) until.value = прежний;
}

function wireChargeRow(row) {
    FinUtils.attachPersonSearch(row.querySelector('.chg-person'), row.querySelector('.chg-person-id'));
    row.querySelector('.chg-discount').addEventListener('input', ev => {
        row.querySelector('.chg-discount-reason-wrap').classList.toggle('hidden', !(Number(ev.target.value) > 0));
    });
    // Описание не заставляет придумывать текст: автоподстановка названия блока,
    // пока пользователь не начал печатать своё
    const desc = row.querySelector('.chg-desc');
    const kindSel = row.querySelector('.chg-kind');
    const autofill = () => { if (!desc.dataset.touched) desc.value = blockLabel(kindSel.value); };
    desc.addEventListener('input', () => { desc.dataset.touched = '1'; });
    kindSel.addEventListener('change', autofill);
    autofill();

    // Проживание и питание начисляются за дни — лейбл количества говорит об этом
    // прямо (требование ВГ: при расчёте видеть число дней, а не только сумму)
    const qtyLabel = row.querySelector('.chg-qty-label');
    const datesWrap = row.querySelector('.chg-dates-wrap');
    const relabel = () => {
        const поДням = ['accommodation', 'meals'].includes(kindSel.value);
        qtyLabel.textContent = поДням ? t('fin_days') : t('fin_quantity');
        datesWrap.classList.toggle('hidden', !поДням || !!row.ribbon);
        row.querySelector('.chg-stay-wrap').classList.toggle('hidden', kindSel.value !== 'accommodation' || noEventMode);
    };
    kindSel.addEventListener('change', relabel);
    relabel();
    // Питание — лентой по дням: меняется блок или человек
    kindSel.addEventListener('change', () => loadMealRibbon(row));
    row.querySelector('.chg-person-id').addEventListener('change', () => loadMealRibbon(row));
    // Даты → количество дней: расчёт остаётся объяснимым (ТЗ 3.4)
    const по_датам = () => {
        const a = row.querySelector('.chg-date-from').value;
        const b = row.querySelector('.chg-date-to').value;
        if (!a || !b) return;
        const дней = Math.round((DateUtils.parseDate(b) - DateUtils.parseDate(a)) / 86400000);
        if (дней > 0) {
            row.querySelector('.chg-qty').value = дней;
            row.querySelector('.chg-qty').dispatchEvent(new Event('input'));
        }
    };
    row.querySelector('.chg-date-from').addEventListener('change', по_датам);
    row.querySelector('.chg-date-to').addEventListener('change', по_датам);
    // радиокнопки — своя группа на каждую строку формы
    const leaveName = 'chgLeave_' + Math.random().toString(36).slice(2);
    row.querySelectorAll('.chg-leave').forEach(r => { r.name = leaveName; });
    ['.chg-date-to', '.chg-whole-stay', '.chg-kind'].forEach(sel =>
        row.querySelector(sel).addEventListener('change', () => updateLeaveChoice(row)));

    // Живой итог строки: qty × цена − скидка
    const totalEl = row.querySelector('.chg-total');
    const recalc = () => {
        const qty = Number(row.querySelector('.chg-qty').value) || 0;
        const price = Number(row.querySelector('.chg-price').value) || 0;
        const disc = Number(row.querySelector('.chg-discount').value) || 0;
        const cur = row.querySelector('.chg-currency').value;
        if (!qty || !price) { totalEl.textContent = ''; return; }
        const total = Math.max(qty * price - disc, 0);
        const вInr = total * ценаВInr(row, 1);
        const учётная = валютаКарточки();
        totalEl.innerHTML = `${t('fin_row_total')}: ${qty} × ${FinUtils.fmtMoney(price, cur)}`
            + (disc > 0 ? ` − ${FinUtils.fmtMoney(disc, cur)}` : '')
            + ` = ${FinUtils.fmtMoney(total, cur)}`
            + (cur !== учётная ? ` <span class="opacity-70">≈ ${FinUtils.fmtMoney(вInr, учётная)}</span>` : '');
    };
    ['.chg-qty', '.chg-price', '.chg-discount'].forEach(sel =>
        row.querySelector(sel).addEventListener('input', recalc));
    row.querySelector('.chg-currency').addEventListener('change', recalc);
    row.querySelector('.chg-kind').addEventListener('change', recalc);
}

// Во сколько рупий обходится единица введённой валюты для этого блока:
// сперва цена блока в прайсе CRM, иначе курс ретрита (ВГ, 25.08).
// Новая система: во сколько единиц валюты расчёта — только курс ретрита
function ценаВInr(row, единиц) {
    const cur = row.querySelector('.chg-currency').value;
    const b = балансКарточки();
    if (новаяСистема(b)) return курсКРасчёту(cur, b.currency);
    if (cur === 'INR') return 1;
    const kind = row.querySelector('.chg-kind').value;
    const f = cardCalc?.blocks?.[kind]?.final;
    if (f && Number(f[cur]) > 0 && Number(f.INR) > 0) return Number(f.INR) / Number(f[cur]);
    return retreatRates[cur] || 1;
}

function addChargeRow(presetPerson) {
    const wrap = document.getElementById('chargeRows');
    wrap.insertAdjacentHTML('beforeend', chargeRowHtml(wrap.children.length));
    const row = wrap.lastElementChild;
    wireChargeRow(row);
    if (presetPerson) {
        row.querySelector('.chg-person').value = presetPerson.name;
        row.querySelector('.chg-person-id').value = presetPerson.id;
    }
    return row;
}

// ==================== ПИТАНИЕ ПО ПРИЁМАМ ====================
// Прасад участника — за приём, завтрак и обед отдельно, как у групп (ВГ, 02.10):
// дни и приёмы — из eating_detail (то же, что видит кухня), число × цена. Снятый приём
// уходит кухне пропуском, завтрак в день заезда / обед в день выезда — ранним заездом /
// поздним выездом. Цены — из прайса ретрита: пара «завтрак + обед» — по цене дня ретрита,
// одиночный приём — «Завтрак / Обед — за один приём» (ВГ, 03.10; так же считает сервер,
// миграция 628). Нет цены дня в прайсе — тарифы «Гостей без события». Правятся в строке
let mealTariff = null;
const retreatMealPrices = {};   // retreat_id → { day, bf, ln } в ₹ (null — нет в прайсе)
async function loadRetreatMealPrices(ret) {
    if (retreatMealPrices[ret.id]) return retreatMealPrices[ret.id];
    const { data } = await Layout.db.from('crm_retreat_prices')
        .select('price, crm_services!inner(code, category, sort_order)')
        .eq('retreat_id', ret.id).eq('crm_services.category', 'meals');
    const rows = (data || []).slice().sort((a, b) => (a.crm_services.sort_order || 0) - (b.crm_services.sort_order || 0));
    const дней = Math.max(Math.round((DateUtils.parseDate(ret.end_date) - DateUtils.parseDate(ret.start_date)) / 86400000), 1);
    const day = rows.find(x => !['meal_breakfast', 'meal_lunch'].includes(x.crm_services.code));
    const цена = code => { const x = rows.find(y => y.crm_services.code === code); return x ? Number(x.price) : null; };
    return (retreatMealPrices[ret.id] = {
        day: day ? round2(Number(day.price) / дней) : null, bf: цена('meal_breakfast'), ln: цена('meal_lunch')
    });
}
async function loadMealRibbon(row) {
    const pid = row.querySelector('.chg-person-id').value;
    const ret = retreats.find(x => x.id === currentRetreat);
    const нужна = row.querySelector('.chg-kind').value === 'meals' && pid && ret && !noEventMode && !row.dataset.noRibbon;
    const ключ = нужна ? pid : '';
    if (row.dataset.ribbonFor === ключ) return;
    row.dataset.ribbonFor = ключ;
    row.ribbon = null;
    if (нужна) {
        const сдвиг = (iso, n) => { const d = DateUtils.parseDate(iso); d.setDate(d.getDate() + n); return DateUtils.toISO(d); };
        if (!mealTariff) {
            const { data } = await Layout.db.rpc('fin_get_stay_tariffs', { p_on: DateUtils.toISO(new Date()) });
            mealTariff = data?.current || null;
        }
        const прайс = ret.end_date ? await loadRetreatMealPrices(ret) : { day: null };
        // ретрит идёт, пока живут его люди: берём с запасом вокруг дат, фильтр — по ретриту
        const { data } = await Layout.db.rpc('eating_detail', { p_from: сдвиг(ret.start_date, -14), p_to: сдвиг(ret.end_date || ret.start_date, 45) })
            .eq('vaishnava_id', pid).eq('retreat_id', currentRetreat).order('d');
        if (row.dataset.ribbonFor !== ключ) return;   // пока грузили, выбрали другого
        const meals = (data || []).map(r => ({ d: r.d, b: !!r.breakfast, l: !!r.lunch, ref: r.kind === 'resident' ? r.ref_id : null }));
        if (meals.length && mealTariff) {
            const ids = [...new Set(meals.map(m => m.ref).filter(Boolean))];
            const [base, { data: места }] = await Promise.all([
                FinGuests.базаПитания(meals),
                ids.length ? Layout.db.from('residents').select('id, check_in, check_out').in('id', ids) : Promise.resolve({ data: [] })
            ]);
            if (row.dataset.ribbonFor !== ключ) return;
            row.ribbon = { meals, base, places: Object.fromEntries((места || []).map(p => [p.id, p])),
                bPrice: Number(mealTariff.breakfast_price) || 0, lPrice: Number(mealTariff.lunch_price) || 0 };
            // цена дня не разделена — в пропорции общей цены, как в crm_calc_participation (1011)
            const { bPrice, lPrice } = row.ribbon, делёжка = { b: round2((прайс.day || 0) * bPrice / ((bPrice + lPrice) || 1)) };
            if (прайс.day != null) Object.assign(row.ribbon, {
                dPrice: прайс.day, bPrice: прайс.bf ?? делёжка.b, lPrice: прайс.ln ?? round2(прайс.day - (прайс.bf ?? делёжка.b))
            });
            // цены тарифа — в рупиях; перевод в валюту расчёта — как у любой строки
            row.querySelector('.chg-currency').value = 'INR';
        }
    }
    const r = row.ribbon;
    row.querySelector('.chg-qty').closest('.form-control').classList.toggle('hidden', !!r);
    row.querySelector('.chg-price').closest('.form-control').classList.toggle('hidden', !!r);
    row.querySelector('.chg-qty').required = !r;
    row.querySelector('.chg-price').required = !r;
    row.querySelector('.chg-dates-wrap').classList.toggle('hidden', !!r || !['accommodation', 'meals'].includes(row.querySelector('.chg-kind').value));
    renderMealRibbon(row);
}

function ribbonCalc(r) {
    const завтраков = r.meals.filter(m => m.b).length, обедов = r.meals.filter(m => m.l).length;
    if (r.dPrice == null) return { дней: 0, завтраков, обедов, итого: round2(завтраков * r.bPrice + обедов * r.lPrice) };
    // пары за всё пребывание: заезд после обеда + обед в день выезда — один день
    const дней = Math.min(завтраков, обедов);
    return { дней, завтраков: завтраков - дней, обедов: обедов - дней,
        итого: round2(дней * r.dPrice + (завтраков - дней) * r.bPrice + (обедов - дней) * r.lPrice) };
}

function renderMealRibbon(row) {
    const wrap = row.querySelector('.chg-meals-wrap');
    const r = row.ribbon;
    const ждём = row.dataset.ribbonFor && !r;
    wrap.classList.toggle('hidden', !r && !ждём);
    if (!r) {
        wrap.innerHTML = ждём ? '<span class="text-xs opacity-60">В шахматке нет дней питания у этого участника — начисление по датам</span>' : '';
        return;
    }
    const c = ribbonCalc(r);
    const дата = s => `${s.slice(8, 10)}.${s.slice(5, 7)}`;
    const безМеста = r.meals.some(m => !m.ref);
    wrap.innerHTML = `
        <div class="text-xs font-semibold uppercase opacity-60 mb-1 flex items-center gap-2">По приёмам из шахматки
            <button type="button" class="btn btn-ghost btn-xs normal-case font-normal" data-rb-all="1">все</button>
            <button type="button" class="btn btn-ghost btn-xs normal-case font-normal" data-rb-all="0">ничего</button>
        </div>
        <div class="flex flex-wrap gap-1 mb-1">
            ${r.meals.map((m, i) => `<div class="border border-base-300 rounded-lg px-2 py-1 text-xs">
                <div class="font-medium">${дата(m.d)}</div>
                <label class="flex items-center gap-1 cursor-pointer"><input type="checkbox" class="checkbox checkbox-xs" data-rb-i="${i}" data-m="b" ${m.b ? 'checked' : ''}> завтрак</label>
                <label class="flex items-center gap-1 cursor-pointer"><input type="checkbox" class="checkbox checkbox-xs" data-rb-i="${i}" data-m="l" ${m.l ? 'checked' : ''}> обед</label>
            </div>`).join('')}
        </div>
        <div class="flex flex-wrap items-center gap-1 text-sm">
            ${r.dPrice != null ? `${c.дней} × <input type="number" min="0" step="10" class="input input-bordered input-xs w-20" data-rb-price="dPrice" value="${r.dPrice}"> дн. (завтрак и обед) +` : ''}
            ${c.завтраков} × <input type="number" min="0" step="10" class="input input-bordered input-xs w-20" data-rb-price="bPrice" value="${r.bPrice}"> завтрак
            + ${c.обедов} × <input type="number" min="0" step="10" class="input input-bordered input-xs w-20" data-rb-price="lPrice" value="${r.lPrice}"> обед
            = <b class="font-mono">${FinUtils.fmtMoney(c.итого, 'INR')}</b>
        </div>
        <div class="text-[11px] opacity-60 mt-1">Снятый приём — кухня не готовит на него (пропуск); завтрак в день заезда и обед в день выезда — ранний заезд / поздний выезд в шахматке${безМеста ? '. Дни, когда участник ещё не расселён, — только в деньгах, кухня узнает после расселения' : ''}</div>`;
    if (!wrap._delegated) {
        wrap._delegated = true;
        wrap.addEventListener('change', ev => {
            const el = ev.target;
            if (el.dataset.rbI != null) row.ribbon.meals[Number(el.dataset.rbI)][el.dataset.m] = el.checked;
            else if (el.dataset.rbPrice) row.ribbon[el.dataset.rbPrice] = Number(el.value) || 0;
            else return;
            renderMealRibbon(row);
        });
        wrap.addEventListener('click', ev => {
            const b = ev.target.closest('[data-rb-all]');
            if (!b) return;
            row.ribbon.meals.forEach(m => { m.b = m.l = b.dataset.rbAll === '1'; });
            renderMealRibbon(row);
        });
    }
}

function openCharge(opts = {}) {
    if (!currentRetreat) { Layout.showNotification(t('fin_select_retreat'), 'warning'); return; }
    // гостю без события начисляем по визиту из шахматки, а не произвольной строкой
    if (noEventMode && window.FinGuests) { FinGuests.open({ pid: card.id }); return; }
    document.getElementById('chargeRows').innerHTML = '';
    const row = addChargeRow(card.id ? { id: card.id, name: card.name } : null);
    if (opts.noRibbon) row.dataset.noRibbon = '1';
    loadMealRibbon(row);
    document.getElementById('chargeReason').value = '';
    // Форма раскрывается внутри карточки: сводка выше остаётся видна (ТЗ 3.1)
    closePayment();
    document.getElementById('chargeSection').classList.remove('hidden');
    document.getElementById('chargeSection').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function closeCharge() {
    document.getElementById('chargeSection')?.classList.add('hidden');
    recalcSource = null;
    document.getElementById('chargeRecalcWrap')?.classList.add('hidden');
}

// «Перерасчёт» (ТЗ 3.1, сценарий 3): не тихая замена числа, а видимая запись
// «было → стало» — старая строка отменяется с причиной, новая добавляется
let recalcSource = null;
const fmtStayDates = (a, b) => a && b ? `${DateUtils.formatShort(DateUtils.parseDate(a))} — ${DateUtils.formatShort(DateUtils.parseDate(b))}` : '—';

function openRecalc(chargeId) {
    const c = cardChargesById[chargeId];
    if (!c) return;
    // гость без события (ВГ 19.12): правка — в его визите; изменившийся блок обновится, без удвоения
    if (noEventMode && window.FinGuests) {
        if (c.resident_id) FinGuests.openVisit(c.resident_id, null, { edit: true });
        else FinGuests.open({ pid: card.id });
        return;
    }
    // Перерасчёт питания участника ретрита — лентой дней из шахматки (снятое уходит кухне),
    // она заменяет весь блок «Питание»; прочее — прежним «число × цена» (ВГ, 03.10)
    const лентой = c.kind === 'meals' && !noEventMode;
    openCharge({ noRibbon: !лентой });
    recalcSource = c;
    const row = document.querySelector('#chargeRows .chg-row');
    row.querySelector('.chg-kind').value = c.kind;
    row.querySelector('.chg-kind').dispatchEvent(new Event('change'));
    const desc = row.querySelector('.chg-desc');
    // лента сама пишет описание по дням — прежнее не приклеиваем к новым строкам
    if (!лентой) { desc.value = c.description || ''; desc.dataset.touched = '1'; }
    row.querySelector('.chg-qty').value = c.quantity;
    row.querySelector('.chg-price').value = c.unit_price;
    row.querySelector('.chg-currency').value = c.currency_code || 'INR';
    if (c.occurred_on) row.querySelector('.chg-date').value = c.occurred_on;
    row.querySelector('.chg-discount').value = Number(c.discount_amount) > 0 ? c.discount_amount : '';
    row.querySelector('.chg-discount').dispatchEvent(new Event('input'));
    row.querySelector('.chg-discount-reason').value = c.discount_reason || '';
    row.querySelector('.chg-qty').dispatchEvent(new Event('input'));
    // перерасчёт проживания — это весь срок: даты из шахматки, правка уйдёт обратно в неё
    if (c.kind === 'accommodation' && !noEventMode) {
        row.querySelector('.chg-whole-stay').checked = true;
        if (cardCalc?.dates?.source === 'timeline') {
            row.querySelector('.chg-date-from').value = cardCalc.dates.check_in;
            row.querySelector('.chg-date-to').value = cardCalc.dates.check_out;
            row.dataset.stayOut = cardCalc.dates.check_out;
        }
        updateLeaveChoice(row);
    }
    const wrap = document.getElementById('chargeRecalcWrap');
    wrap.classList.remove('hidden');
    document.getElementById('chargeRecalcReason').value = '';
    document.getElementById('chargeRecalcWas').textContent =
        `${t('fin_recalc')}: ${e(c.description || blockLabel(c.kind))} — ${FinUtils.fmtMoney(c.net_amount, c.currency_code || 'INR')}`;
    document.getElementById('chargeRecalcReason').focus();
}

async function submitCharge(ev) {
    ev.preventDefault();
    let reason = document.getElementById('chargeReason').value || null;
    let причинаПерерасчёта = null;
    if (recalcSource) {
        причинаПерерасчёта = document.getElementById('chargeRecalcReason').value.trim();
        if (!причинаПерерасчёта) {
            Layout.showNotification(t('fin_recalc_reason'), 'warning');
            document.getElementById('chargeRecalcReason').focus();
            return;
        }
        // Кто и почему — в самой строке, видно в истории без раскопок
        reason = `Перерасчёт: ${причинаПерерасчёта} (было ${FinUtils.fmtMoney(recalcSource.net_amount, recalcSource.currency_code || 'INR')})`;
    }
    const chgRows = [...document.querySelectorAll('#chargeRows .chg-row')];
    const ленты = chgRows.filter(row => row.ribbon);
    if (ленты.some(row => !ribbonCalc(row.ribbon).итого)) {
        Layout.showNotification('Питание: не отмечено ни одного приёма', 'warning');
        return;
    }
    const rows = chgRows.flatMap(row => row.ribbon ? ribbonRows(row, reason) : [{
        id: (row._chargeId = FinUtils.newRequestId()),
        participant_id: row.querySelector('.chg-person-id').value,
        retreat_id: currentRetreat,
        kind: row.querySelector('.chg-kind').value,
        description: (row.querySelector('.chg-desc').value || '')
            + (row.querySelector('.chg-currency').value !== валютаКарточки()
                ? ` (${row.querySelector('.chg-qty').value} × ${FinUtils.fmtMoney(row.querySelector('.chg-price').value, row.querySelector('.chg-currency').value)})` : '')
            + (
            row.querySelector('.chg-date-from')?.value && row.querySelector('.chg-date-to')?.value
                ? ` (${DateUtils.formatShort(DateUtils.parseDate(row.querySelector('.chg-date-from').value))} — ${DateUtils.formatShort(DateUtils.parseDate(row.querySelector('.chg-date-to').value))})`
                : '') || null,
        quantity: row.querySelector('.chg-qty').value,
        // в учёте рупия (новая система — валюта расчёта): цену из другой валюты пересчитываем
        unit_price: Math.round(Number(row.querySelector('.chg-price').value || 0) * ценаВInr(row, 1) * 100) / 100,
        occurred_on: row.querySelector('.chg-date').value || null,
        discount_amount: row.querySelector('.chg-discount').value || null,
        discount_reason: row.querySelector('.chg-discount-reason').value || null,
        agreed_with: row.querySelector('.chg-agreed-with').value || null,
        creation_reason: reason
    }]);
    if (rows.some(r => !r.participant_id)) {
        Layout.showNotification(t('fin_participant_required'), 'warning');
        return;
    }
    // «Весь срок»: что изменится в шахматке — до начисления, с подтверждением
    const сроки = [];
    for (const row of chgRows) {
        if (row.ribbon || row.querySelector('.chg-kind').value !== 'accommodation' || !row.querySelector('.chg-whole-stay').checked) continue;
        const from = row.querySelector('.chg-date-from').value, to = row.querySelector('.chg-date-to').value;
        if (!from || !to) { Layout.showNotification('«Весь срок»: укажите даты с — по', 'warning'); return; }
        const срок = { row, chargeId: row._chargeId, payload: {
            participant_id: row.querySelector('.chg-person-id').value, retreat_id: currentRetreat,
            check_in: from, check_out: to, reason: причинаПерерасчёта || reason || null } };
        if (!row.querySelector('.chg-leave-wrap').classList.contains('hidden')
            && row.querySelector('.chg-leave:checked')?.value === 'self') {
            срок.payload.stays_self = true;
            срок.payload.self_until = row.querySelector('.chg-self-until').value || null;
        }
        let план = await FinUtils.rpc('fin_charge_set_stay', { ...срок.payload, dry_run: true });
        if (план?.ok && план.result?.ask_booking) {
            срок.payload.whole_booking = confirm(`В той же брони ещё ${план.result.ask_booking} чел. на тех же датах.\nOK — изменить даты всей брони, Отмена — только у этого гостя`);
            план = await FinUtils.rpc('fin_charge_set_stay', { ...срок.payload, dry_run: true });
        }
        if (!план?.ok) { Layout.showNotification(план?.error?.message || 'Даты не переносятся', 'error'); return; }
        const шаги = (план.result?.plan || []).map(x => `• ${x.what}: ${fmtStayDates(x.old_in, x.old_out)} → ${fmtStayDates(x.new_in, x.new_out)}`);
        if (!шаги.length) continue;   // в шахматке те же даты
        const кухня = срок.payload.stays_self
            ? 'Кухня продолжит кормить: с даты выезда — «Самостоятельное проживание» с питанием.'
            : 'Кухня пересчитает питание сама.';
        if (!confirm(`Начисление изменит даты проживания:\n${шаги.join('\n')}\n\n${кухня} В сделку CRM уйдёт запись. Продолжить?`)) return;
        сроки.push(срок);
    }
    const res = await FinUtils.rpc('fin_create_charge', { rows });
    // начисление проведено — даты в шахматку (привязаны к начислению: его отмена их вернёт)
    if (res?.ok) for (const срок of сроки) {
        const r = await FinUtils.rpc('fin_charge_set_stay', { ...срок.payload, charge_id: срок.chargeId });
        if (!r?.ok) Layout.showNotification(`Начислено, но даты в шахматке не изменены: ${r?.error?.message || 'ошибка'}`, 'warning');
        else Layout.showNotification('Даты проживания обновлены в шахматке, кухне и CRM', 'success');
    }
    if (res?.ok && recalcSource) {
        // Новые строки уже есть — теперь отменяем старые с записью «было → стало».
        // Лента питания заменяет весь блок «Питание» (дни, одиночные приёмы), не одну строку
        const стало = rows.reduce((a, r) => a + Math.max(Number(r.quantity) * Number(r.unit_price) - Number(r.discount_amount || 0), 0), 0);
        const лентаПитания = recalcSource.kind === 'meals' && ленты.length;
        const старые = лентаПитания
            ? Object.values(cardChargesById).filter(c => c.kind === 'meals' && !c.is_cancelled && c.participant_id === rows[0].participant_id && !rows.some(r => r.id === c.id))
            : [recalcSource];
        const было = старые.reduce((a, c) => a + Number(c.net_amount || 0), 0);
        for (const c of старые) {
            await FinUtils.rpc('fin_cancel_charge', {
                charge_id: c.id,
                reason: `Перерасчёт: было ${FinUtils.fmtMoney(было, recalcSource.currency_code || 'INR')} → стало ${FinUtils.fmtMoney(стало, валютаКарточки())}. ${причинаПерерасчёта}`
            });
        }
        if (лентаПитания) await запискаПитанияВCrm(rows[0].participant_id, ленты[0].ribbon, было, стало, причинаПерерасчёта);
    }
    if (res?.error?.code === 'post_close_reason_required') {
        // ретрит закрыт: показываем поле причины и ведём к нему фокус,
        // чтобы новое поле не осталось незамеченным под тостом ошибки
        const wrap = document.getElementById('chargeReasonWrap');
        wrap.classList.remove('hidden');
        const input = document.getElementById('chargeReason');
        input.focus();
        input.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
    if (FinUtils.handleResult(res)) {
        // снятые приёмы → кухня (пропуски), добавленные края → ранний заезд / поздний выезд
        for (const row of ленты) {
            const r = row.ribbon;
            await FinGuests.сохранитьПропуски(r.meals.filter(m => m.ref), r.base, r.places);
        }
        closeCharge();
        await refreshAfterChange();
    }
}

// Перерасчёт питания → запись в истории сделки CRM (тип placement, без денег — как даты
// из оплаты; заметки кассира о долге не перекрывает)
async function запискаПитанияВCrm(pid, r, было, стало, причина) {
    const { data: deal } = await Layout.db.from('crm_deals').select('id')
        .eq('vaishnava_id', pid).eq('retreat_id', currentRetreat).neq('status', 'cancelled')
        .order('updated_at', { ascending: false }).limit(1).maybeSingle();
    if (!deal) return;
    const c = ribbonCalc(r);
    const состав = [c.дней ? `${c.дней} дн.` : '', c.завтраков ? `${c.завтраков} завтр.` : '', c.обедов ? `${c.обедов} обед.` : ''].filter(Boolean).join(' + ') || 'без питания';
    const summary = `Питание из оплаты: ${состав} (было ${FinUtils.fmtMoney(было, валютаКарточки())} → стало ${FinUtils.fmtMoney(стало, валютаКарточки())})`;
    await Layout.db.from('crm_communications').insert({ deal_id: deal.id, type: 'placement', direction: 'internal',
        summary, content: summary + (причина ? `. ${причина}` : ''), created_by: window.currentUser?.id || null });
}

// Строка «Питание» по ленте → начисления: дни (завтрак и обед) по цене дня ретрита,
// одиночные завтраки и обеды, число × цена. Скидка строки — сначала с дней, потом с обедов
function ribbonRows(row, reason) {
    const r = row.ribbon;
    const c = ribbonCalc(r);
    const курс = ценаВInr(row, 1);
    const desc = row.querySelector('.chg-desc');
    const свой = desc.dataset.touched && desc.value.trim() ? desc.value.trim() + ' · ' : '';
    let скидка = Math.min(Number(row.querySelector('.chg-discount').value) || 0, c.итого);
    const out = [];
    const дата = s => `${s.slice(8, 10)}.${s.slice(5, 7)}`;
    const едят = r.meals.filter(m => m.b || m.l);
    const пары = r.dPrice == null ? [] : [['d', едят.length ? `Питание ${дата(едят[0].d)}–${дата(едят[едят.length - 1].d)}: дни с завтраком и обедом` : 'Питание', c.дней, r.dPrice]];
    for (const [k, назв, qty, цена] of [...пары, ['l', r.dPrice == null ? 'Обеды' : 'Обеды без завтрака', c.обедов, r.lPrice], ['b', r.dPrice == null ? 'Завтраки' : 'Завтраки без обеда', c.завтраков, r.bPrice]]) {
        if (!qty || !(цена > 0)) continue;
        const ск = Math.min(скидка, qty * цена);
        скидка -= ск;
        out.unshift({
            id: FinUtils.newRequestId(),
            participant_id: row.querySelector('.chg-person-id').value,
            retreat_id: currentRetreat,
            kind: 'meals',
            description: свой + (k === 'd' || r.dPrice != null ? назв : FinGuests.описаниеПриёмов(назв, r.meals, k)),
            quantity: qty,
            unit_price: round2(цена * курс),
            occurred_on: row.querySelector('.chg-date').value || null,
            discount_amount: ск > 0 ? round2(ск * курс) : null,
            discount_reason: ск > 0 ? row.querySelector('.chg-discount-reason').value || null : null,
            agreed_with: ск > 0 ? row.querySelector('.chg-agreed-with').value || null : null,
            creation_reason: reason
        });
    }
    return out;
}

// ==================== ФОРМА: ПЛАТЁЖ ====================
// Валюта платежа задаётся явно и первой: человек вносит «560 долларов», а не
// «платёж на долларовый счёт». Счета фильтруются по выбранной валюте — принять
// евро на рупиевую кассу всё равно нельзя (ВГ, 08.08).
// Калькулятор купюр: валюта — выбранная в строке оплаты, у возврата — по счёту возврата
window.CashCalc = Object.assign(window.CashCalc || {}, {
    currencyOf: input => input.id === 'refundAmount'
        ? FinUtils.refs.accounts.find(a => a.account_id === document.getElementById('refundAccount')?.value)?.currency_code
        : input.closest('.pay-row')?.querySelector('.pay-currency')?.value
});

function payCurrencyOptions(selected) {
    const active = FinUtils.refs.currencies.filter(c => c.is_active !== false);
    const list = active.length ? active : [{ code: 'INR' }];
    return list.map(c => `<option value="${e(c.code)}" ${c.code === selected ? 'selected' : ''}>
        ${e(FinUtils.symbol(c.code))} ${e(c.code)}</option>`).join('');
}

// Приоритет счетов по каналу (чек-лист v3, п.4): наличные — кассы первыми,
// безналичные — наоборот, сначала счета по выпискам
function счетаДляСтроки(валюта, канал) {
    const наличные = (канал || 'cash') === 'cash';
    return FinUtils.accountOptions(undefined, a => a.currency_code === валюта,
        a => (a.reconciliation_mode === 'cash_count') === наличные);
}

function payRowHtml(idx) {
    // Новая строка наследует валюту первой строки формы — ту, в которой реально
    // платит гость (ВГ, 24.08). Пока строк нет, берём опорную валюту.
    const первая = document.querySelector('#payRows .pay-row .pay-currency');
    const валюта = первая?.value || document.getElementById('payBaseCurrency')?.value || 'INR';
    // Канал — по счёту, выбранному по умолчанию (первому в списке)
    const счета = счетаДляСтроки(валюта, 'cash');
    const первыйСчёт = (счета.match(/value="([^"]*)"/) || [])[1];
    return `
    <div class="border border-base-300 rounded-lg p-3 mb-2 pay-row" data-idx="${idx}">
        <!-- Три колонки, а не пять: в модалке пять полей сжимаются и подписи обрезаются -->
        <div class="grid grid-cols-2 md:grid-cols-3 gap-2">
            <div class="form-control">
                <label class="label py-0"><span class="label-text text-xs">${t('fin_block')}</span></label>
                <select class="select select-bordered select-sm pay-kind">${PAY_KINDS.map(k => `<option value="${k}">${e(blockLabel(k))}</option>`).join('')}</select>
            </div>
            <div class="form-control">
                <label class="label py-0"><span class="label-text text-xs">${t('fin_currency')}</span></label>
                <select class="select select-bordered select-sm pay-currency">${payCurrencyOptions(валюта)}</select>
            </div>
            <div class="form-control">
                <label class="label py-0"><span class="label-text text-xs">${t('fin_account')}</span></label>
                <select class="select select-bordered select-sm pay-account" required>${счета}</select>
            </div>
            <div class="form-control">
                <label class="label py-0"><span class="label-text text-xs">${t('fin_amount')}</span></label>
                <input type="number" data-cash-calc class="input input-bordered input-sm pay-amount" min="0.01" step="0.01" required>
            </div>
            <div class="form-control">
                <label class="label py-0"><span class="label-text text-xs">${t('fin_channel')}</span></label>
                <select class="select select-bordered select-sm pay-channel">${FinUtils.channelOptions(FinUtils.accountChannel(первыйСчёт))}</select>
            </div>
        </div>
        <div class="text-xs opacity-70 mt-1 pay-hint"></div>
        ${idx > 0 ? `<button type="button" class="btn btn-ghost btn-sm text-error mt-1" aria-label="${t('fin_remove_row')}" onclick="this.closest('.pay-row').remove()">${FinUtils.ICONS.x}</button>` : ''}
    </div>`;
}

// Смена валюты пересобирает список счетов: показываем только те, куда эти
// деньги физически можно принять, кассы первыми. Канал встаёт по счёту сам
// (ВГ, 28.09.2026) — раньше он шёл отдельно и мог не совпасть со счётом.
function onPayCurrencyChange(row) {
    const валюта = row.querySelector('.pay-currency').value;
    const счета = row.querySelector('.pay-account');
    счета.innerHTML = счетаДляСтроки(валюта, 'cash');
    const пусто = !счета.options.length;
    счета.disabled = пусто;
    if (пусто) row.querySelector('.pay-hint').textContent = t('fin_no_account_in_currency');
    row.querySelector('.pay-channel').value = FinUtils.accountChannel(счета.value);
}

// Когда в форме несколько человек, у каждой строки подписываем, за кого она:
// строка в рупиях ушла владельцу карточки вместо спутника, и деньги легли
// не тому (ВГ, 28.08)
function подписатьСтроки() {
    const строки = [...document.querySelectorAll('#payRows .pay-row')];
    const людей = new Set(строки.map(r => rowPid(r))).size;
    строки.forEach(row => {
        const прежняя = row.querySelector('.pay-owner');
        if (людей < 2 || row.classList.contains('pay-other') || row.classList.contains('pay-child')) {
            прежняя?.remove();
            return;
        }
        if (!прежняя) {
            row.insertAdjacentHTML('afterbegin',
                `<div class="pay-owner text-xs opacity-60 mb-1">${e(card.name || '')}</div>`);
        }
    });
}

function addPayRow() {
    const wrap = document.getElementById('payRows');
    wrap.insertAdjacentHTML('beforeend', payRowHtml(wrap.children.length));
    // Строки добавляются на лету — слушатель вешаем один раз на контейнер
    if (!wrap.dataset.delegated) {
        wrap.dataset.delegated = '1';
        wrap.addEventListener('change', ev => {
            const row = ev.target.closest('.pay-row');
            if (ev.target.classList.contains('pay-currency')) onPayCurrencyChange(row);
            if (ev.target.classList.contains('pay-account')) row.querySelector('.pay-channel').value = FinUtils.accountChannel(ev.target.value);
            // Блок или валюта сменились — пересчитать подсказку остатка (п.5/6).
            // Ручной выбор валюты отменяет обмен по курсу ретрита (ВГ, 08.09)
            if (row && (ev.target.classList.contains('pay-currency') || ev.target.classList.contains('pay-kind'))) {
                delete row.dataset.forceRetreat;
                updateRowHint(row);
            }
            updatePayRunningTotal();
        });
        wrap.addEventListener('input', ev => {
            if (ev.target.classList.contains('pay-amount')) {
                ev.target.dataset.touched = '1';
                updatePayRunningTotal();
            }
        });
    }
    updateRowHint(wrap.lastElementChild);
}

// ==================== ПРИЁМ ОСТАТКА В ДРУГОЙ ВАЛЮТЕ (ВГ, 08.09) ====================
// Остаток уже посчитан и зафиксирован в опорной валюте формы (по цене блока —
// это факт, пересчитывать его снова не нужно). Если гость гасит его валютой,
// в которой не считали (не смог снять исходную), это обмен уже известной
// суммы, а не новая цена блока — поэтому курс ретрита на дату оплаты, а не
// цена блока в целевой валюте.
function openOtherCurrencyPicker() {
    const sel = document.getElementById('payOtherCurrencySelect');
    const текущая = document.querySelector('#payRows .pay-row .pay-currency')?.value || 'INR';
    // Без курса ретрита валюту предлагать нельзя — иначе конвертация молча
    // уйдёт по «1», что для реальных денег недопустимо (ВГ, 08.09)
    const доступные = FinUtils.refs.currencies.filter(c => c.is_active !== false && c.code !== текущая && retreatRates[c.code]);
    if (!доступные.length) {
        Layout.showNotification('Нет курса ретрита ни для одной другой валюты — сначала внесите курс в справочник', 'warning');
        return;
    }
    sel.innerHTML = доступные.map(c => `<option value="${e(c.code)}">${e(FinUtils.symbol(c.code))} ${e(c.code)}</option>`).join('');
    sel.value = '';
    document.getElementById('payOtherCurrencyBtn').classList.add('hidden');
    sel.classList.remove('hidden');
    sel.focus();
}

function acceptInOtherCurrency(targetCur) {
    if (!targetCur) return;
    if (!retreatRates[targetCur]) {
        Layout.showNotification('Нет курса ретрита для этой валюты', 'error');
        return;
    }
    if (новаяСистема(балансКарточки())) { принятьВДругойВалютеНовая(targetCur); return; }
    let премияTargetCur = 0;
    document.querySelectorAll('#payRows .pay-row').forEach(row => {
        const срCur = row.querySelector('.pay-currency').value;
        const сумма = Number(row.querySelector('.pay-amount').value) || 0;
        if (!сумма || срCur === targetCur) return;
        if (!retreatRates[срCur]) {
            Layout.showNotification(`Нет курса ретрита для ${срCur} — строка не пересчитана`, 'error');
            return;
        }
        // Обмен через ₹ по курсу ретрита, не по цене блока в целевой валюте.
        // Курс ретрита выше цены блока — курсовую разницу сверху отделяем
        // заранее (ВГ, 09.09) и проводим тем же платежом как дар, а не даём ей
        // осесть авансом. Блок строки НЕ трогаем: раз сумма уменьшена ровно до
        // настоящего остатка блока, она закроет именно его, без остатка —
        // менять на «Общий» незачем и только запутывает историю платежей.
        const исходныйБлок = row.querySelector('.pay-kind').value;
        const pid = rowPid(row);
        const полнаяInr = Math.round(сумма * retreatRates[срCur] * 100) / 100;
        const блок = pidData.balance[pid]?.blocks?.[исходныйБлок];
        const правильнаяInr = блок ? Math.max(Number(блок.balance) || 0, 0) : полнаяInr;
        const премияInr = Math.max(Math.round((полнаяInr - правильнаяInr) * 100) / 100, 0);
        премияTargetCur += премияInr / retreatRates[targetCur];
        const новаяСумма = Math.round((полнаяInr - премияInr) / retreatRates[targetCur] * 100) / 100;
        row.dataset.forceRetreat = '1';
        row.dataset.rateMode = 'retreat';
        row.querySelector('.pay-currency').value = targetCur;
        onPayCurrencyChange(row);
        const поле = row.querySelector('.pay-amount');
        поле.value = новаяСумма;
        поле.dataset.touched = '1';
        const hint = row.querySelector('.pay-hint');
        const премияTxt = премияInr > 0.005
            ? ` <span class="opacity-60">+ ${FinUtils.fmtMoney(премияInr / retreatRates[targetCur], targetCur)} курсовая разница → в дар</span>`
            : '';
        if (hint) hint.innerHTML = `${blockLabel(исходныйБлок)}: ${FinUtils.fmtMoney(сумма, срCur)} по курсу ретрита `
            + `(${retreatRates[targetCur].toLocaleString('ru-RU')} ₹) → `
            + `<b class="font-mono">${FinUtils.fmtMoney(новаяСумма, targetCur)}</b>${премияTxt}`;
    });
    document.getElementById('payOtherCurrencyBtn').classList.remove('hidden');
    syncReceivedRows();
    updatePayRunningTotal();
    // Курсовую разницу добавляем к тому, что уже посчиталось выше (излишек
    // «получено − распределено», если он тоже есть) — не заменяем, а суммируем
    if (премияTargetCur > 0.005) {
        премияTargetCur = Math.round(премияTargetCur * 100) / 100;
        payDonation = payDonation || {};
        payDonation[targetCur] = Math.round(((payDonation[targetCur] || 0) + премияTargetCur) * 100) / 100;
        document.getElementById('payDonationWrap')?.classList.remove('hidden');
        const донатИнфо = document.getElementById('payDonationInfo');
        if (донатИнфо) донатИнфо.textContent = Object.entries(payDonation).map(([c, v]) => FinUtils.fmtMoney(v, c)).join(' + ');
    }
}

// Новая система (ВГ, 27.09): один пересчёт на операцию по курсу ретрита.
// Каждая строка засчитывает ровно свой остаток в валюте расчёта, сумма в
// валюте оплаты — до цента. «Получено» предлагается округлённым вверх до шага:
// излишек уходит в дар (в валюте денег), недостача в пределах шага — списанием
// при сохранении (в валюте расчёта)
function принятьВДругойВалютеНовая(T) {
    document.querySelectorAll('#payRows .pay-row').forEach(row => {
        const cur = row.querySelector('.pay-currency').value;
        const сумма = Number(row.querySelector('.pay-amount').value) || 0;
        if (!сумма || cur === T) return;
        const b = балансУчастника(rowPid(row));
        if (!новаяСистема(b)) return;
        const S = b.currency;
        const засчитать = засчитатьПоСтроке(row, S);
        const новаяСумма = round2(засчитать / курсКРасчёту(T, S));
        row.dataset.forceRetreat = '1';
        row.querySelector('.pay-currency').value = T;
        onPayCurrencyChange(row);
        const поле = row.querySelector('.pay-amount');
        поле.value = новаяСумма;
        поле.dataset.touched = '1';
        if (T === S) delete row.dataset.settle; else row.dataset.settle = засчитать;
        const hint = row.querySelector('.pay-hint');
        if (hint) hint.innerHTML = `${blockLabel(row.querySelector('.pay-kind').value)}: ${FinUtils.fmtMoney(засчитать, S)} `
            + `${t('fin_rate_by_retreat')} → <b class="font-mono">${FinUtils.fmtMoney(новаяСумма, T)}</b>`;
    });
    document.getElementById('payOtherCurrencyBtn').classList.remove('hidden');
    syncReceivedRows();
    updatePayRunningTotal();
}

// Сколько строка засчитывает в валюте расчёта S: своя валюта — сумма строки;
// другая — зафиксированный остаток, если сумма не правилась руками, иначе по курсу
function засчитатьПоСтроке(row, S) {
    const cur = row.querySelector('.pay-currency').value;
    const сумма = Number(row.querySelector('.pay-amount').value) || 0;
    if (cur === S) return сумма;
    const зафикс = Number(row.dataset.settle);
    if (зафикс > 0 && Math.abs(round2(зафикс / курсКРасчёту(cur, S)) - сумма) < 0.005) return зафикс;
    return round2(сумма * курсКРасчёту(cur, S));
}

// ==================== ОСТАТОК БЛОКА В ВАЛЮТЕ (чек-лист v3, п.5–6) ====================
// Балансы и CRM-расчёты добавленных участников кэшируются на время формы
const pidData = { balance: {}, calc: {} };

async function ensurePidData(pid) {
    if (!pidData.balance[pid]) {
        const p = participants.find(x => x.participant_id === pid);
        if (p) pidData.balance[pid] = p.balance;
        else {
            const { data } = await Layout.db.rpc('fin_get_participant_balance', { p_participant: pid, p_retreat: currentRetreat });
            pidData.balance[pid] = data || null;
        }
    }
    if (pidData.calc[pid] === undefined) {
        if (pid === card.id && cardCalc) pidData.calc[pid] = cardCalc;
        else {
            const { data: deal } = await Layout.db.from('crm_deals')
                .select('id').eq('vaishnava_id', pid).eq('retreat_id', currentRetreat)
                .neq('status', 'cancelled').order('updated_at', { ascending: false }).limit(1).maybeSingle();
            if (deal) {
                const { data: calc } = await Layout.db.rpc('crm_calc_participation', { p_deal: deal.id });
                pidData.calc[pid] = calc?.ok ? calc : null;
            } else pidData.calc[pid] = null;
        }
    }
    return { balance: pidData.balance[pid], calc: pidData.calc[pid] };
}

function rowPid(row) {
    return row.querySelector('.pay-person-id')?.value || card.id;
}

// Курс строки для пересчёта в ₹: цена CRM (полная сумма блока в «своей» валюте)
// или курс ретрита (остаток/другая валюта) — ровно та же логика, что на сервере
// Новая система: во сколько единиц валюты расчёта участника строки — по курсу
// ретрита (все «Inr»-остатки формы там — в валюте расчёта)
function rowRateInr(row) {
    const cur = row.querySelector('.pay-currency').value;
    const баланс = балансУчастника(rowPid(row));
    if (новаяСистема(баланс)) return курсКРасчёту(cur, баланс.currency);
    if (cur === 'INR') return 1;
    const kind = row.querySelector('.pay-kind').value;
    const calc = pidData.calc[rowPid(row)];
    const b = calc?.blocks?.[kind]?.final;
    if (row.dataset.rateMode !== 'retreat' && b && Number(b[cur]) > 0 && Number(b.INR) > 0) {
        return Number(b.INR) / Number(b[cur]);
    }
    return retreatRates[cur] || 1;
}

// Подсказка «Остаток по блоку: N ₽ (по прайсу CRM)» + автоподстановка суммы.
// Значение берётся из уже посчитанного CRM-расчёта, не пересчитывается заново (п.5)
async function updateRowHint(row) {
    if (!row || !row.classList.contains('pay-row')) return;
    // Сумма уже зафиксирована обменом по курсу ретрита (acceptInOtherCurrency) —
    // не пересчитывать её обратно по цене блока (ВГ, 08.09)
    if (row.dataset.forceRetreat === '1') return;
    const pid = rowPid(row);
    if (!pid) return;
    const kind = row.querySelector('.pay-kind').value;
    const cur = row.querySelector('.pay-currency').value;
    const { balance, calc } = await ensurePidData(pid);
    const hint = row.querySelector('.pay-hint');
    if (row.querySelector('.pay-account').disabled) return;   // приоритет у «нет счёта в валюте»
    const блок = balance?.blocks?.[kind];
    if (!блок) { if (hint) hint.textContent = ''; delete row.dataset.rateMode; return; }
    // Остаток блока в ₹ минус то, что уже введено в предыдущих строках формы
    let остатокInr = Math.max(Number(блок.balance) || 0, 0);
    // «Другая валюта» появляется, когда часть блока уже вносится в иной валюте
    // (не в текущей и не в ₹) — только тогда остаток идёт по курсу ретрита (п.6);
    // доплата той же валютой всегда сверяется с её собственной ценой CRM (п.1)
    let былаДругаяВалюта = false;
    for (const прежняя of document.querySelectorAll('#payRows .pay-row')) {
        if (прежняя === row) break;
        if (rowPid(прежняя) !== pid || прежняя.querySelector('.pay-kind').value !== kind) continue;
        const валютаПрежней = прежняя.querySelector('.pay-currency').value;
        if (валютаПрежней !== cur && валютаПрежней !== 'INR') былаДругаяВалюта = true;
        остатокInr = Math.max(остатокInr - (Number(прежняя.querySelector('.pay-amount').value) || 0) * rowRateInr(прежняя), 0);
    }
    const поле = row.querySelector('.pay-amount');
    // Новая система: остаток уже в валюте расчёта. Та же валюта — 1:1; другая —
    // один пересчёт по курсу ретрита, и строка помнит, сколько засчитать ровно
    // (остаток блока), чтобы центы валюты платежа не дали хвоста (ВГ, 27.09)
    if (новаяСистема(balance)) {
        const S = balance.currency;
        delete row.dataset.rateMode;
        const остаток = round2(остатокInr);
        const сумма = cur === S ? остаток : round2(остаток / курсКРасчёту(cur, S));
        if (cur === S) delete row.dataset.settle; else row.dataset.settle = остаток;
        if (hint) hint.innerHTML = сумма > 0
            ? `${t('fin_block_remaining')}: <b class="font-mono">${FinUtils.fmtMoney(сумма, cur)}</b>`
              + (cur !== S ? ` <span class="opacity-60">= ${FinUtils.fmtMoney(остаток, S)} ${t('fin_rate_by_retreat')} ${(retreatRates[cur] / retreatRates[S]).toLocaleString('ru-RU', { maximumFractionDigits: 4 })}</span>` : '')
            : '';
        if (сумма > 0 && !поле.dataset.touched) {
            поле.value = сумма;
            updatePayRunningTotal();
        }
        return;
    }
    const ценаБлока = calc?.blocks?.[kind]?.final;
    let сумма, режим;
    if (cur === 'INR') {
        сумма = Math.round(остатокInr * 100) / 100;
        режим = 'crm_price';
    } else if (!былаДругаяВалюта && ценаБлока && Number(ценаБлока[cur]) > 0 && Number(ценаБлока.INR) > 0) {
        // своя цена валюты из CRM: полный блок = ровно цена, часть — пропорция (п.1)
        сумма = Math.round(Number(ценаБлока[cur]) * остатокInr / Number(ценаБлока.INR) * 100) / 100;
        режим = 'crm_price';
    } else {
        // остаток после другой валюты или валюта без цены — курс ретрита (п.6)
        сумма = retreatRates[cur] ? Math.round(остатокInr / retreatRates[cur] * 100) / 100 : 0;
        режим = 'retreat';
    }
    row.dataset.rateMode = режим;
    // Если часть блока уже оплачена, показываем разложение «цена − оплачено»:
    // иначе 24 175,56 при цене 24 366,67 выглядит как ошибка (ВГ, 24.08)
    let расшифровка = режим === 'crm_price' ? t('fin_rate_by_crm') : t('fin_rate_by_retreat');
    if (режим === 'crm_price' && cur !== 'INR' && ценаБлока && Number(ценаБлока[cur]) - сумма > 0.01) {
        расшифровка += `: ${FinUtils.fmtMoney(ценаБлока[cur], cur)} − ${t('fin_paid').toLowerCase()} ${FinUtils.fmtMoney(Math.round((Number(ценаБлока[cur]) - сумма) * 100) / 100, cur)}`;
    }
    if (hint) hint.innerHTML = сумма > 0
        ? `${t('fin_block_remaining')}: <b class="font-mono">${FinUtils.fmtMoney(сумма, cur)}</b> <span class="opacity-60">(${расшифровка})</span>`
        : '';
    if (сумма > 0 && !поле.dataset.touched) {
        поле.value = сумма;
        updatePayRunningTotal();
    }
}

function openPayment() {
    if (!currentRetreat || !card.id) { Layout.showNotification(t('fin_select_retreat'), 'warning'); return; }
    if (window.FinRetreat?.активен()) { closeCharge(); FinRetreat.оплата(card.id); return; }
    // гости без события — отдельное окно (ВГ, 28.12): js/pages/fin-pay.js
    if (noEventMode) { closeCharge(); FinPay.open([card.id]); return; }
    // организатор группы стороннего мероприятия — оплата из расчёта группы, то же окно
    if (организатор?.начислено && организатор.id === card.id
        && participants.find(x => x.participant_id === card.id)?.balance?.system === 'settlement_currency') { closeCharge(); FinGroup.оплата(); return; }
    requestIds.payment = requestIds.payment || FinUtils.newRequestId();
    document.getElementById('payDate').value = FinUtils.todayISO();
    document.getElementById('payComment').value = '';
    document.getElementById('payPayerId').value = card.id;
    document.getElementById('payPayerName').textContent = card.name;
    // строки — в валюте расчёта гостя (новая система), иначе в ₹
    const base = document.getElementById('payBaseCurrency');
    if (base) { base.innerHTML = payCurrencyOptions(валютаКарточки()); base.value = валютаКарточки(); }
    document.getElementById('payRows').innerHTML = '';
    document.getElementById('payReceivedRows').innerHTML = '';
    pidData.balance = {}; pidData.calc = {};
    removeChange(); removeDonation();
    // Все блоки с долгом сразу: в 99% случаев платят за всё разом (v4, п.9).
    // Закрытые блоки не показываем — пустая строка только мешает; нужен ещё
    // один блок или доплата другой валютой — «+ Добавить» на месте.
    const баланс = participants.find(x => x.participant_id === card.id)?.balance;
    const долги = BLOCKS.filter(k => Number(баланс?.blocks?.[k]?.balance) > 0.005);
    const подсказки = [];
    if (долги.length) {
        долги.forEach((k, i) => {
            if (i) addPayRow();
            else addPayRow();
            const row = [...document.querySelectorAll('#payRows .pay-row')].pop();
            row.querySelector('.pay-kind').value = k;
            onPayCurrencyChange(row);
            подсказки.push(updateRowHint(row));
        });
    } else {
        addPayRow();
    }
    updatePayRunningTotal();
    renderPayAdvance();
    предложитьСоседей();
    closeCharge();
    // Суммы долгов приходят из updateRowHint асинхронно — сообщение накладываем после них
    Promise.all(подсказки).then(applyReceiptToPayment);
    document.getElementById('paySection').classList.remove('hidden');
    document.getElementById('paySection').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

// ---- Оплата из вкладки «Поступления»: ?receipt=<id>&account=<id> (ВГ, 02.11.2026) ----
// Человека выбирает казначей. Форма платежа та же, подставляем только то, что
// написано в сообщении: день приёма, текст, счёт и сколько получено от гостя.
let receipt = null;

async function loadReceiptBanner(id, accountId) {
    const { data: r } = await Layout.db.from('fin_v_tg_receipts').select('*').eq('id', id).maybeSingle();
    if (!r) { Layout.showNotification('Сообщение не найдено', 'error'); return; }
    if (r.receipt_status !== 'new') { Layout.showNotification('Это сообщение уже обработано', 'warning'); return; }
    receipt = { ...r, account_id: accountId || r.cash_account_id };
    const money = r.amount && r.currency ? FinUtils.fmtMoney(r.amount, r.currency) : 'сумма не распознана';
    const account = FinUtils.refs.accounts.find(a => a.account_id === receipt.account_id)?.name;
    const el = document.getElementById('receiptBanner');
    el.innerHTML = `<div class="flex-1 min-w-0">
            <div class="font-semibold">Вносим: ${e(money)}${account ? ` → ${e(account)}` : ''}</div>
            <div>${e(r.raw_text)}</div>
            <div class="text-sm">Выберите ретрит или «Гости без события», откройте человека и примите оплату. Дата и текст подставятся сами.</div>
        </div>
        <a class="btn btn-sm btn-ghost" href="inbox.html?tab=receipts">Назад к поступлениям</a>`;
    el.classList.remove('hidden');
}

function applyReceiptToPayment() {
    if (!receipt) return;
    document.getElementById('payDate').value = receipt.received_date;
    document.getElementById('payComment').value = receipt.raw_text || '';
    if (!receipt.amount || !receipt.currency) return;
    const строки = [...document.querySelectorAll('#payRows .pay-row')];
    // Долгов нет — одна пустая строка: сумма и валюта прямо из сообщения
    if (строки.length === 1 && !Number(строки[0].querySelector('.pay-amount').value)) {
        const валюта = строки[0].querySelector('.pay-currency');
        if ([...валюта.options].some(o => o.value === receipt.currency)) {
            валюта.value = receipt.currency;
            onPayCurrencyChange(строки[0]);
            const сумма = строки[0].querySelector('.pay-amount');
            сумма.value = receipt.amount;
            сумма.dataset.touched = '1';
        }
    }
    строки.filter(row => row.querySelector('.pay-currency').value === receipt.currency).forEach(row => {
        const счёт = row.querySelector('.pay-account');
        if ([...счёт.options].some(o => o.value === receipt.account_id)) {
            счёт.value = receipt.account_id;
            row.querySelector('.pay-channel').value = FinUtils.accountChannel(receipt.account_id);
        }
    });
    updatePayRunningTotal();
    const получено = document.querySelector(`#payReceivedRows .rcv-line[data-cur="${receipt.currency}"] .rcv-amount`);
    if (получено) {
        получено.value = receipt.amount;
        получено.dataset.touched = '1';
        updatePayRunningTotal();
    } else {
        Layout.showNotification(`В сообщении ${FinUtils.fmtMoney(receipt.amount, receipt.currency)}, а строки оплаты в другой валюте — проверьте суммы`, 'warning');
    }
}

async function finishReceipt(res) {
    if (!receipt) return;
    const id = receipt.id;
    receipt = null;
    const { data, error } = await Layout.db.rpc('fin_tg_receipt_set', {
        p_id: id, p_status: 'posted', p_operation: res.result?.operation_id || null });
    // Оплата уже проведена — говорим прямо, иначе сообщение внесут второй раз
    if (error || !data?.ok) {
        Layout.showNotification('Оплата проведена, но сообщение не отмечено. Нажмите у него «Уже внесено».', 'warning');
        return;
    }
    location.href = 'inbox.html?tab=receipts';
}

// Предоплата лежит без блока, а форма берёт долги блоков — так у Андры аванс €300
// не зачёлся и за питание €130 взяли новые деньги (ВГ, 25.10)
function непокрытаяПредоплата() {
    const b = балансКарточки();
    const аванс = Number(b?.general_advance) || 0;
    const долги = BLOCKS.map(k => ({ k, v: Number(b?.blocks?.[k]?.balance) || 0 })).filter(x => x.v > 0.005);
    const долг = долги.reduce((a, x) => a + x.v, 0);
    return аванс > 0.005 && долг > 0.005 ? { аванс, долги, долг, cur: валютаРасчёта(b) } : null;
}

function renderPayAdvance() {
    const el = document.getElementById('payAdvance');
    if (!el) return;
    const п = непокрытаяПредоплата();
    if (!п) { el.innerHTML = ''; return; }
    const зачесть = Math.min(п.аванс, п.долг);
    el.innerHTML = `<div class="alert alert-warning py-2 mb-2 text-sm">
        <span>⚠ У человека лежит предоплата <b>${FinUtils.fmtMoney(п.аванс, п.cur)}</b>, а долг <b>${FinUtils.fmtMoney(п.долг, п.cur)}</b>.
        Сначала зачтите предоплату — новые деньги нужны только на то, что она не покроет.</span>
        ${window.hasPermission?.('fin_admin') ? `<button type="button" class="btn btn-sm btn-warning" id="payAdvanceApply">Зачесть ${FinUtils.fmtMoney(зачесть, п.cur)}</button>` : ''}
    </div>`;
    document.getElementById('payAdvanceApply')?.addEventListener('click', ev => зачестьПредоплату(ev.currentTarget));
}

// Переносим принадлежность уже принятых денег из «Предоплаты» в блоки с долгом —
// штатным перераспределением платежа (сторно + новый платёж), как зачёт спутника
async function зачестьПредоплату(btn) {
    const п = непокрытаяПредоплата();
    if (!п) return;
    const objectId = await ensureObjectId();
    if (!objectId) return;
    btn.disabled = true;
    const { data: строки, error } = await Layout.db.from('fin_v_account_ledger')
        .select('operation_id, participant_balance_kind, amount, currency_code, is_reversed, type, occurred_on')
        .eq('participant_id', card.id).eq('object_id', objectId).eq('type', 'payment')
        .eq('participant_balance_kind', 'general');
    if (error) { Layout.handleError(error, 'Предоплата'); btn.disabled = false; return; }
    // перевешиваем только деньги в валюте расчёта: иначе сумма в блоке разойдётся с курсом
    const операции = [...new Set((строки || [])
        .filter(x => !x.is_reversed && x.currency_code === п.cur)
        .sort((a, c) => a.occurred_on.localeCompare(c.occurred_on))
        .map(x => x.operation_id))];
    if (!операции.length) {
        Layout.showNotification('Предоплата внесена в другой валюте — перенесите её в блок вручную: ⟳ у платежа в истории', 'warning');
        btn.disabled = false;
        return;
    }
    const долги = п.долги.map(x => ({ ...x }));
    let осталось = Math.min(п.аванс, п.долг);
    const план = [];
    for (const opId of операции) {
        if (осталось <= 0.005) break;
        const { data: все } = await Layout.db.from('fin_v_account_ledger')
            .select('participant_id, participant_balance_kind, amount, currency_code, direction')
            .eq('operation_id', opId);
        // со сдачей или обменом перераспределение превратило бы выдачу в приход — такие вручную
        if ((все || []).some(x => x.direction !== 'in')) continue;
        const rows = [];
        let перенесено = 0;
        for (const x of все || []) {
            const своя = x.participant_id === card.id && x.participant_balance_kind === 'general' && x.currency_code === п.cur;
            if (!своя || осталось <= 0.005) {
                rows.push({ participant_id: x.participant_id, participant_balance_kind: x.participant_balance_kind, amount: x.amount });
                continue;
            }
            let строка = Number(x.amount);
            for (const d of долги) {
                const v = round2(Math.min(строка, d.v, осталось));
                if (v <= 0.005) continue;
                rows.push({ participant_id: card.id, participant_balance_kind: d.k, amount: v });
                d.v = round2(d.v - v); строка = round2(строка - v); осталось = round2(осталось - v);
                перенесено = round2(перенесено + v);
            }
            if (строка > 0.005) rows.push({ participant_id: card.id, participant_balance_kind: 'general', amount: строка });
        }
        if (перенесено > 0.005) план.push({ opId, rows, перенесено });
    }
    const итого = round2(план.reduce((a, x) => a + x.перенесено, 0));
    if (!план.length || !confirm(`Зачесть предоплату ${FinUtils.fmtMoney(итого, п.cur)} в долг?\nДеньги уже в кассе — меняется только блок, за что они внесены.`)) {
        btn.disabled = false;
        return;
    }
    for (const x of план) {
        const res = await FinUtils.rpc('fin_reallocate_payment', {
            request_id: FinUtils.newRequestId(),
            operation_id: x.opId,
            rows: x.rows,
            reason: `Зачёт предоплаты в долг: ${FinUtils.fmtMoney(x.перенесено, п.cur)}`
        });
        if (!FinUtils.handleResult(res)) break;
    }
    await refreshAfterChange();
    openPayment();
}

function closePayment() {
    document.getElementById('paySection')?.classList.add('hidden');
    // форма закрыта — сводка возвращается к валюте переключателя
    syncBlockCurrencies();
}

// «Засчитать другому участнику» (ТЗ 3.1 + чек-лист v3, п.7): своя строка платежа
// плюс такая же полная разбивка по блокам и собственная история платежей —
// не только цифра остатка. Оплата закрывается в секции каждого человека отдельно.
function addOtherParticipantRow() {
    const wrap = document.getElementById('payRows');
    const idx = wrap.children.length;
    wrap.insertAdjacentHTML('beforeend', payRowHtml(idx));
    const row = wrap.lastElementChild;
    row.classList.add('pay-other');
    row.insertAdjacentHTML('afterbegin', `
        <div class="grid grid-cols-2 gap-2 mb-2">
            <div class="form-control relative">
                <label class="label py-0"><span class="label-text text-xs">${t('fin_participant')}</span></label>
                <input type="text" class="input input-bordered input-sm pay-person" autocomplete="off" required>
                <input type="hidden" class="pay-person-id">
            </div>
            <div class="form-control justify-end">
                <div class="text-xs opacity-60">${t('fin_balance')}</div>
                <div class="font-mono font-semibold pay-person-balance">—</div>
            </div>
        </div>
        <div class="pay-other-blocks grid grid-cols-2 md:grid-cols-4 gap-1 mb-2"></div>
        <details class="pay-other-history hidden mb-2">
            <summary class="text-xs opacity-70 cursor-pointer">${t('fin_own_history')}</summary>
            <div class="overflow-x-auto"><table class="table table-xs"><tbody></tbody></table></div>
        </details>`);
    FinUtils.attachPersonSearch(row.querySelector('.pay-person'), row.querySelector('.pay-person-id'));
    // Разбивка подгружается при выборе человека.
    // attachPersonSearch пишет в hidden без события — следим за сменой значения сами
    const hid = row.querySelector('.pay-person-id');
    let прежний = '';
    const наблюдатель = setInterval(async () => {
        if (!document.body.contains(hid)) { clearInterval(наблюдатель); return; }
        if (hid.value && hid.value !== прежний) {
            прежний = hid.value;
            delete pidData.balance[hid.value]; delete pidData.calc[hid.value];
            // Начисления добавленного подтягиваются из CRM сразу — иначе у человека,
            // чью карточку ещё не открывали, разбивка пуста (ВГ, 24.08)
            if (window.hasPermission?.('fin_admin')) {
                await Layout.db.rpc('fin_sync_charges_from_crm',
                    { p_participant: hid.value, p_retreat: currentRetreat, p_mode: 'new_only' });
            }
            // после синка баланс берём свежий с сервера, а не из списка страницы
            const { data: свежий } = await Layout.db.rpc('fin_get_participant_balance',
                { p_participant: hid.value, p_retreat: currentRetreat });
            if (свежий) pidData.balance[hid.value] = свежий;
            const { balance } = await ensurePidData(hid.value);
            row.querySelector('.pay-person-balance').innerHTML = fmtNet(Number(balance?.net) || 0, валютаРасчёта(balance));
            renderOtherBreakdown(row, balance);
            loadOtherHistory(row, hid.value);
            delete row.querySelector('.pay-amount').dataset.touched;
            // все блоки с долгом сразу: первый — в эту строку, остальные — своими
            const долги = BLOCKS.filter(k => Number(balance?.blocks?.[k]?.balance) > 0.005);
            const валюта = row.querySelector('.pay-currency').value;
            if (долги.length) {
                row.querySelector('.pay-kind').value = долги[0];
                onPayCurrencyChange(row);
            }
            updateRowHint(row);
            const имя = row.querySelector('.pay-person')?.value || '';
            долги.slice(1).forEach(k => добавитьДочернююСтроку(hid.value, имя, k, валюта));
            updatePayRunningTotal();
        }
    }, 500);
}

// Строка платежа для уже выбранного участника: тот же человек, другой блок.
// Нужна, чтобы за второго гостя заполнялись все его блоки, а не один (ВГ, 24.08)
function добавитьДочернююСтроку(pid, имя, kind, валюта) {
    const wrap = document.getElementById('payRows');
    wrap.insertAdjacentHTML('beforeend', payRowHtml(wrap.children.length));
    const row = wrap.lastElementChild;
    row.classList.add('pay-child');
    row.dataset.personName = имя;
    row.insertAdjacentHTML('afterbegin',
        `<input type="hidden" class="pay-person-id" value="${e(pid)}">
         <div class="text-xs opacity-60 mb-1">${e(имя)}</div>`);
    row.querySelector('.pay-kind').value = kind;
    row.querySelector('.pay-currency').value = валюта;
    onPayCurrencyChange(row);
    updateRowHint(row);
    return row;
}

// Мини-версия сводки по блокам добавленного участника (Начислено/Оплачено/Остаток).
// Валюта блока подхватывается из его строк формы — та же автологика, что у
// главного участника (ВГ, 24.08)
function renderOtherBreakdown(row, balance) {
    const el = row.querySelector('.pay-other-blocks');
    if (!el || !balance?.blocks) return;
    const pid = row.querySelector('.pay-person-id')?.value;
    el.innerHTML = BLOCKS.map(k => {
        const b = balance.blocks[k];
        if (!(Number(b.charged) || Number(b.paid))) return '';
        const cur = формнаяВалютаБлока(pid, k) || валютаРасчёта(balance);
        const kx = блокКоэф(pid, k, cur);
        const части = разложениеБлока(pid, k, Number(b.balance), cur);
        const остатокHtml = части.length > 1
            ? фмтЧастиHtml(части, cur, 'text-error')
            : fmtNet(Number(b.balance) * kx, cur);
        return `<div class="border border-base-300 rounded p-1.5 text-[11px]">
            <div class="font-semibold uppercase opacity-60">${e(blockLabel(k))}</div>
            <div class="flex justify-between"><span>${t('fin_charged')}</span><span class="font-mono">${FinUtils.fmtMoney(Number(b.charged) * kx, cur)}</span></div>
            <div class="flex justify-between"><span>${t('fin_paid')}</span><span class="font-mono">${FinUtils.fmtMoney(Number(b.paid) * kx, cur)}</span></div>
            <div class="flex justify-between gap-1 border-t border-base-200 mt-0.5 pt-0.5"><span>${t('fin_balance')}</span>${остатокHtml}</div>
        </div>`;
    }).join('');
}

// Собственная история платежей добавленного участника — свёрнутая, но полная
async function loadOtherHistory(row, pid) {
    const details = row.querySelector('.pay-other-history');
    if (!details) return;
    const { data } = await Layout.db.rpc('fin_get_participant_payments', { p_participant: pid, p_retreat: currentRetreat });
    const список = data || [];
    details.classList.toggle('hidden', !список.length);
    details.open = список.length > 0;   // история видна сразу, не спрятана (ВГ, 24.08)
    details.querySelector('tbody').innerHTML = список.map(p => `
        <tr class="${p.is_reversed ? 'opacity-50' : ''}">
            <td class="whitespace-nowrap">${DateUtils.formatShort(DateUtils.parseDate(p.occurred_on))}</td>
            <td>${e(p.direction === 'out' ? t('fin_change') : FinUtils.typeLabel(p.type))}</td>
            <td>${e(blockLabel(p.balance_kind))}</td>
            <td class="text-right font-mono">${p.direction === 'out' ? '−' : ''}${FinUtils.fmtMoney(p.amount, p.currency_code)}</td>
        </tr>`).join('');
}

// объект учёта ретрита нужен каждой строке платежа
async function ensureObjectId() {
    if (currentObjectId) return currentObjectId;
    const obj = FinUtils.refs.objects.find(o => o.retreat_id === currentRetreat);
    if (obj) { currentObjectId = obj.id; return currentObjectId; }
    const { data } = await Layout.db.rpc('fin_ensure_accounting_object', { p_retreat_id: currentRetreat });
    if (data?.ok) {
        currentObjectId = data.result.object_id;
        return currentObjectId;
    }
    Layout.showNotification(data?.error?.message || 'Ошибка объекта учёта', 'error');
    return null;
}

async function submitPayment(ev) {
    ev.preventDefault();
    const payer = document.getElementById('payPayerId').value;
    if (!payer) { Layout.showNotification(t('fin_participant_required'), 'warning'); return; }
    const п = payer === card.id ? непокрытаяПредоплата() : null;
    if (п && !confirm(`У человека лежит незачтённая предоплата ${FinUtils.fmtMoney(п.аванс, п.cur)}.\nВсё равно принять новые деньги?`)) return;
    const objectId = await ensureObjectId();
    if (!objectId) return;

    // Наличные с копейками не приносят и не выдают: без целого «Получено» излишек
    // не уходит ни в дар, ни в кассу — так появились хвосты €251,33 (ВГ, 27.09)
    const получено = полученоПоВалютам();
    const наличныеВалюты = new Set([...document.querySelectorAll('#payRows .pay-row')]
        .filter(row => row.querySelector('.pay-channel').value === 'cash'
                    && Number(row.querySelector('.pay-amount').value) > 0)
        .map(row => row.querySelector('.pay-currency').value));
    for (const cur of наличныеВалюты) {
        if (!(получено[cur] > 0) || !Number.isInteger(получено[cur])) {
            Layout.showNotification(`Наличными: укажите, сколько получено от гостя в ${FinUtils.symbol(cur)} — целой суммой`, 'warning');
            return;
        }
    }
    if (Object.values(сдачаПоВалютам()).some(v => !Number.isInteger(v))) {
        Layout.showNotification('Сдача наличными — целой суммой', 'warning');
        return;
    }

    // В кассу проводим ровно принятое: если денег принесли меньше расчёта,
    // строки урезаются, а разница остаётся долгом участника (ВГ, 25.08)
    const { правки, долг } = урезкаПоПолученному();
    // Новая система: недостача при оплате другой валютой в пределах шага — не
    // долг, а округление курса, списывается этой же операцией (ВГ, 27.09)
    const списания = правки.size ? списанияОкругления(правки) : [];
    if (правки.size) {
        const текст = Object.entries(долг)
            .map(([k, x]) => `${blockLabel(k)} ${FinUtils.fmtMoney(x.v, x.cur)}`).join(' + ');
        if (!списания.length && !confirm(`${t('fin_will_credit')}: ${Object.entries(полученоПоВалютам())
            .map(([c, v]) => FinUtils.fmtMoney(v, c)).join(' + ')}\n${t('fin_will_remain_debt')}: ${текст}\n${t('fin_pay_confirm_q')}`)) return;
        правки.forEach((сумма, row) => {
            row.querySelector('.pay-amount').value = сумма;
            delete row.dataset.settle;   // урезанная строка засчитывается по курсу
        });
    }

    const строкиПлатежа = [...document.querySelectorAll('#payRows .pay-row')];
    const pidСтроки = row => row.querySelector('.pay-person-id')?.value || payer;
    const rows = строкиПлатежа.map(row => {
        const pid = pidСтроки(row);
        const b = балансУчастника(pid);
        const новая = новаяСистема(b);
        const cur = row.querySelector('.pay-currency').value;
        // Валюты расчёта ещё нет («по умолчанию»): база назначит валюту первой строки
        // этого человека — пересчитываем в неё, иначе $ при «₹ по умолчанию» отклоняется (ВГ, 18.10)
        const расчёт = b?.currency_source === 'default'
            ? строкиПлатежа.find(r => pidСтроки(r) === pid).querySelector('.pay-currency').value
            : b.currency;
        return {
            id: FinUtils.newRequestId(),
            account_id: row.querySelector('.pay-account').value,
            amount: row.querySelector('.pay-amount').value,
            // Строка «за другого» несёт своего участника; оплата закрывается по каждому отдельно
            participant_id: pid,
            object_id: objectId,
            participant_balance_kind: row.querySelector('.pay-kind').value,
            payment_channel: row.querySelector('.pay-channel').value || null,
            // Курс строки: цена CRM для «своей» валюты блока или курс ретрита для остатка (п.1/6)
            rate_mode: новая ? null : (row.dataset.rateMode || null),
            // Новая система, другая валюта: сколько засчитать в валюте расчёта
            settle_amount: новая && cur !== расчёт ? засчитатьПоСтроке(row, расчёт) : undefined
        };
    });
    if (rows.some(r => !r.participant_id)) {
        Layout.showNotification(t('fin_participant_required'), 'warning');
        return;
    }

    // Сдача (v3 п.2; v4 п.11): сколько угодно строк, разные валюты
    const change = [...document.querySelectorAll('#payChangeRows .chg-line')].map(line => ({
        id: FinUtils.newRequestId(),
        account_id: line.querySelector('.chgline-account').value,
        amount: Number(line.querySelector('.chgline-amount').value) || 0,
        participant_id: payer,
        object_id: objectId,
        participant_balance_kind: 'none',   // сдача возвращает деньги, не зачтённые на блок
        payment_channel: 'cash'
    })).filter(x => x.amount > 0);
    if (change.some(x => !x.account_id)) {
        Layout.showNotification(t('fin_no_account_in_currency'), 'warning');
        return;
    }

    // Принято под сдачу: часть денег гостя, которую вернули сдачей, тоже легла
    // в кассу. Без этой строки в кассу шло «получено − сдача», а потом сдача
    // списывалась ещё раз: €500 − €60 сдачи проводились как €380 вместо €440,
    // €350 при сдаче ₹300 — как €347,25 (ВГ, 27.09)
    const сдача = сдачаПоВалютам();
    const распределено = распределеноПоВалютам();
    const обмен = Object.entries(получено).map(([cur, v]) => {
        const сумма = Math.round((v - (распределено[cur] || 0) - (payDonation?.[cur] || 0)) * 100) / 100;
        if (сумма <= 0.005 || !Object.keys(сдача).length) return null;
        const строка = [...document.querySelectorAll('#payRows .pay-row')]
            .find(r => r.querySelector('.pay-currency').value === cur);
        return {
            id: FinUtils.newRequestId(),
            account_id: строка?.querySelector('.pay-account').value,
            amount: сумма,
            participant_id: payer,
            object_id: objectId,
            payment_channel: 'cash',
            cur
        };
    }).filter(x => x && x.account_id);

    // Финальная сверка перед записью (ТЗ 3.1): итог по валютам и людям
    const поВалютам = {};
    document.querySelectorAll('#payRows .pay-row').forEach(row => {
        const c = row.querySelector('.pay-currency').value;
        поВалютам[c] = (поВалютам[c] || 0) + (Number(row.querySelector('.pay-amount').value) || 0);
    });
    const людей = new Set(rows.map(r => r.participant_id)).size;
    const итог = Object.entries(поВалютам).filter(([, v]) => v > 0)
        .map(([c, v]) => FinUtils.fmtMoney(v, c)).join(' + ');
    const поИменам = собратьРазбивку().текст;
    const вопрос = `${t('fin_running_total')}: ${итог}` +
        (людей > 1 ? ` ${t('fin_for_n_people').replace('{n}', людей)}` : '') +
        (поИменам.length > 1 ? `\n${поИменам.join('\n')}` : '') +
        `\n${t('fin_received_from_guest')}: ${Object.entries(полученоПоВалютам()).map(([c, v]) => FinUtils.fmtMoney(v, c)).join(' + ') || '—'}` +
        (change.length ? `\n${t('fin_change')}: ${change.map(x => FinUtils.fmtMoney(x.amount, [...document.querySelectorAll('#payChangeRows .chgline-currency')][change.indexOf(x)]?.value || 'INR')).join(' + ')}` : '') +
        (обмен.length ? `\nПринято под сдачу: ${обмен.map(x => FinUtils.fmtMoney(x.amount, x.cur)).join(' + ')}` : '') +
        (payDonation ? `\n${t('fin_donation_excess')}: ${Object.entries(payDonation).map(([c, v]) => FinUtils.fmtMoney(v, c)).join(' + ')}` : '') +
        (списания.length ? `\nСписано (округление курса): ${списания.map(x => `${blockLabel(x.participant_balance_kind)} ${FinUtils.fmtMoney(x.amount, x.cur)}`).join(' + ')}` : '') +
        `\n${t('fin_pay_confirm_q')}`;
    if (!confirm(вопрос)) return;

    // Излишек, оставленный как пожертвование (п.3): отдельная операция на тот же
    // счёт, но проводится сервером в одной транзакции с платежом — раньше её
    // слали вторым запросом, и при сбое излишек не попадал в кассу (ВГ, 27.09)
    const статья = FinUtils.refs.categories.find(c => c.code === 'participant_donation');
    // по строке на каждую валюту излишка, счёт — та же касса, что в платеже
    const строкиДара = Object.entries(payDonation || {}).map(([cur, сумма]) => {
        const строка = [...document.querySelectorAll('#payRows .pay-row')]
            .find(r => r.querySelector('.pay-currency').value === cur);
        return {
            id: FinUtils.newRequestId(),
            account_id: строка?.querySelector('.pay-account').value,
            amount: сумма,
            category_id: статья?.id,
            object_id: objectId,
            participant_id: payer,
            payment_channel: 'cash'
        };
    }).filter(x => x.account_id);

    const res = await FinUtils.rpc('fin_create_payment', {
        request_id: requestIds.payment,
        occurred_on: document.getElementById('payDate').value,
        payer_contact_id: payer,
        comment: document.getElementById('payComment').value || null,
        rows,
        change: change.length ? change : null,
        ...(обмен.length ? { exchange: обмен.map(({ cur, ...x }) => x) } : {}),
        ...(списания.length ? { writeoff: списания.map(({ cur, ...x }) => ({ ...x, object_id: objectId })) } : {}),
        ...(строкиДара.length ? { donation: {
            comment: `Излишек при оплате (${card.name}) — оставлен как пожертвование`,
            rows: строкиДара
        } } : {})
    });
    if (FinUtils.handleResult(res)) {
        // Комментарий к приёму — в историю сделки каждого, за кого платили,
        // чтобы договорённость была видна и в CRM (ВГ, 27.09)
        const комментарий = document.getElementById('payComment').value.trim();
        if (комментарий) {
            const { data: сделки } = await Layout.db.from('crm_deals').select('id')
                .in('vaishnava_id', [...new Set(rows.map(r => r.participant_id))])
                .eq('retreat_id', currentRetreat).neq('status', 'cancelled');
            for (const s of сделки || []) {
                await addDealNote(s.id, `Оплата в кассу: ${итог}`, комментарий);
            }
        }
        requestIds.payment = null;
        removeChange(); removeDonation();
        closePayment();
        await FinUtils.reloadAccounts();
        await refreshAfterChange();
        await finishReceipt(res);
    }
}

// ==================== ОКРУГЛЕНИЕ И «ПОЛУЧЕНО ОТ ГОСТЯ» (чек-лист v4) ====================
// Дробную сумму нельзя ни принять, ни выдать наличными, поэтому к оплате
// предлагается округлённая вверх (в пользу ашрама), а разница идёт в дар (п.8).
// Шаг задан здесь одним местом — менять при необходимости.
const ШАГ_ОКРУГЛЕНИЯ = { INR: 100, RUB: 100, USD: 1, EUR: 1 };

function округлитьВверх(v, cur) {
    const шаг = ШАГ_ОКРУГЛЕНИЯ[cur] || 1;
    return Math.ceil((Number(v) || 0) / шаг) * шаг;
}

// Сколько распределено по блокам, в разрезе валют
function распределеноПоВалютам() {
    const m = {};
    document.querySelectorAll('#payRows .pay-row').forEach(row => {
        const v = Number(row.querySelector('.pay-amount').value) || 0;
        if (!v) return;
        const c = row.querySelector('.pay-currency').value;
        m[c] = Math.round(((m[c] || 0) + v) * 100) / 100;
    });
    return m;
}

function сдачаПоВалютам() {
    const m = {};
    document.querySelectorAll('#payChangeRows .chg-line').forEach(row => {
        const v = Number(row.querySelector('.chgline-amount').value) || 0;
        if (!v) return;
        const c = row.querySelector('.chgline-currency').value;
        m[c] = Math.round(((m[c] || 0) + v) * 100) / 100;
    });
    return m;
}

// Строки «Получено от гостя» появляются сами под каждую валюту платежа;
// сумма предзаполняется округлением вверх и правится администратором (п.10)
function syncReceivedRows() {
    const wrap = document.getElementById('payReceivedRows');
    if (!wrap) return;
    const распределено = распределеноПоВалютам();
    const валюты = Object.keys(распределено);
    // убрать строки валют, которых в платеже больше нет
    [...wrap.querySelectorAll('.rcv-line')].forEach(line => {
        if (!валюты.includes(line.dataset.cur)) line.remove();
    });
    валюты.forEach(cur => {
        let line = wrap.querySelector(`.rcv-line[data-cur="${cur}"]`);
        if (!line) {
            wrap.insertAdjacentHTML('beforeend', `
                <label class="rcv-line flex items-center gap-1" data-cur="${e(cur)}">
                    <span class="text-sm opacity-70">${e(FinUtils.symbol(cur))}</span>
                    <input type="number" data-cash-calc="${e(cur)}" class="input input-bordered input-sm w-28 rcv-amount" min="0" step="0.01">
                </label>`);
            line = wrap.lastElementChild;
            line.querySelector('.rcv-amount').addEventListener('input', ev => {
                ev.target.dataset.touched = '1';
                updatePayRunningTotal();
            });
        }
        const поле = line.querySelector('.rcv-amount');
        if (!поле.dataset.touched) поле.value = округлитьВверх(распределено[cur], cur);
    });
}

function полученоПоВалютам() {
    const m = {};
    document.querySelectorAll('#payReceivedRows .rcv-line').forEach(line => {
        const v = Number(line.querySelector('.rcv-amount').value) || 0;
        if (v) m[line.dataset.cur] = v;
    });
    return m;
}

// Гость принёс меньше, чем посчитали: в кассу идёт принятое, разница остаётся
// долгом — расчёт не переделываем, деньги на руках не зависают (ВГ, 25.08).
// Урезаем с наименее приоритетных блоков, чтобы долг собрался в одном месте,
// а не размазался копейками по всем трём.
const ПОРЯДОК_УРЕЗКИ = ['extra', 'meals', 'accommodation', 'org_fee'];

function урезкаПоПолученному() {
    const получено = полученоПоВалютам();
    const распределено = распределеноПоВалютам();
    const правки = new Map();      // строка → сколько зачесть
    const долг = {};               // блок → сколько останется долгом (в валюте)
    for (const [cur, надо] of Object.entries(распределено)) {
        const есть = получено[cur];
        if (есть === undefined || есть <= 0) continue;   // поле не заполнено — не трогаем
        let нехватка = Math.round((надо - есть) * 100) / 100;
        if (нехватка <= 0.005) continue;
        for (const kind of ПОРЯДОК_УРЕЗКИ) {
            if (нехватка <= 0.005) break;
            const строки = [...document.querySelectorAll('#payRows .pay-row')]
                .filter(r => r.querySelector('.pay-currency').value === cur
                          && r.querySelector('.pay-kind').value === kind);
            for (const row of строки) {
                if (нехватка <= 0.005) break;
                const было = Number(row.querySelector('.pay-amount').value) || 0;
                if (было <= 0) continue;
                const снять = Math.min(было, нехватка);
                правки.set(row, Math.round((было - снять) * 100) / 100);
                долг[kind] = { cur, v: Math.round(((долг[kind]?.v || 0) + снять) * 100) / 100 };
                нехватка = Math.round((нехватка - снять) * 100) / 100;
            }
        }
    }
    return { правки, долг };
}

// Недостача при оплате другой валютой (новая система) в пределах шага
// округления этой валюты — округление курса, а не долг: по каждой урезанной
// строке списывается «засчитать было − засчитать стало» в валюте расчёта.
// Больше шага или оплата в самой валюте расчёта — [] (остаётся долгом).
// Считать до того, как урезка применена к строкам
function списанияОкругления(правки) {
    const получено = полученоПоВалютам();
    const распределено = распределеноПоВалютам();
    const итог = [];
    for (const [row, стало] of правки) {
        const pid = rowPid(row);
        const b = балансУчастника(pid);
        const cur = row.querySelector('.pay-currency').value;
        if (!новаяСистема(b) || cur === b.currency) return [];
        const нехватка = round2((распределено[cur] || 0) - (получено[cur] || 0));
        if (нехватка > (ШАГ_ОКРУГЛЕНИЯ[cur] || 1) + 0.005) return [];
        const было = засчитатьПоСтроке(row, b.currency);
        const списать = round2(было - round2(стало * курсКРасчёту(cur, b.currency)));
        if (списать <= 0.005) continue;
        const kind = row.querySelector('.pay-kind').value;
        if (!BLOCKS.includes(kind)) return [];   // «Общий» не списываем — неясно, с какого блока
        const есть = итог.find(x => x.participant_id === pid && x.participant_balance_kind === kind);
        if (есть) есть.amount = round2(есть.amount + списать);
        else итог.push({ participant_id: pid, participant_balance_kind: kind, amount: списать, cur: b.currency });
    }
    return итог;
}

// Излишек = получено − распределено по блокам, отдельно по каждой валюте
function излишекПоВалютам() {
    const получено = полученоПоВалютам();
    const распределено = распределеноПоВалютам();
    const m = {};
    Object.keys(получено).forEach(cur => {
        const d = Math.round((получено[cur] - (распределено[cur] || 0)) * 100) / 100;
        if (d > 0.005) m[cur] = d;
    });
    return m;
}

// Сдача гасит излишек через рупии: сначала свою валюту, потом остальные.
// Возвращает {остаток: {валюта: сумма} — в дар, перебор: ₹ сверх излишка}
function распределитьСдачу(излишек, сдача) {
    const курс = c => retreatRates[c] || 1;
    const остаток = {};
    Object.entries(излишек).forEach(([c, v]) => { остаток[c] = v; });
    let перебор = 0;
    for (const [curС, сумма] of Object.entries(сдача)) {
        let нужноInr = сумма * курс(curС);
        // сперва та же валюта — гостю удобнее получить сдачу тем же, чем платил
        const порядок = [curС, ...Object.keys(остаток).filter(c => c !== curС)];
        for (const c of порядок) {
            if (нужноInr <= 0.005) break;
            const естьInr = (остаток[c] || 0) * курс(c);
            if (естьInr <= 0.005) continue;
            const беремInr = Math.min(естьInr, нужноInr);
            остаток[c] = Math.round((остаток[c] - беремInr / курс(c)) * 100) / 100;
            нужноInr -= беремInr;
        }
        перебор += Math.max(нужноInr, 0);
    }
    Object.keys(остаток).forEach(c => { if (остаток[c] <= 0.005) delete остаток[c]; });
    return { остаток, перебор };
}

// Сколько излишка ещё не покрыто сдачей — в валюте cur (для подстановки в строку)
function непокрытыйОстаток(cur, кромеСтроки) {
    const сдача = {};
    document.querySelectorAll('#payChangeRows .chg-line').forEach(line => {
        if (line === кромеСтроки) return;
        const v = Number(line.querySelector('.chgline-amount').value) || 0;
        if (!v) return;
        const c = line.querySelector('.chgline-currency').value;
        сдача[c] = (сдача[c] || 0) + v;
    });
    const { остаток } = распределитьСдачу(излишекПоВалютам(), сдача);
    const вInr = Object.entries(остаток).reduce((a, [c, v]) => a + v * (retreatRates[c] || 1), 0);
    return Math.round(вInr / (retreatRates[cur] || 1) * 100) / 100;
}

// ==================== СДАЧА И ИЗЛИШЕК (v3 п.2–3; v4 п.10–11) ====================
// Излишек = получено от гостя − распределено по блокам. Часть можно вернуть
// сдачей (сколько угодно строк, любые валюты), остальное остаётся в дар.
let payDonation = null;   // {валюта: сумма} — считается автоматически

function openChangeBlock() {
    const wrap = document.getElementById('payChangeWrap');
    wrap.classList.remove('hidden');
    const rows = document.getElementById('payChangeRows');
    if (!rows.children.length) {
        // первая строка — на весь излишек в его же валюте
        const излишек = излишекПоВалютам();
        const валюты = Object.keys(излишек);
        if (валюты.length) валюты.forEach(cur => addChangeRow(cur, излишек[cur]));
        else addChangeRow();
    }
    updatePayRunningTotal();
}

function addChangeRow(валюта, сумма) {
    const rows = document.getElementById('payChangeRows');
    const cur = валюта || Object.keys(излишекПоВалютам())[0]
        || document.querySelector('#payRows .pay-currency')?.value || 'INR';
    if (сумма == null) {
        const надо = непокрытыйОстаток(cur);
        if (надо > 0) сумма = надо;
    }
    rows.insertAdjacentHTML('beforeend', `
        <div class="chg-line flex flex-wrap items-end gap-2">
            <div class="form-control">
                <label class="label py-0"><span class="label-text text-xs">${t('fin_currency')}</span></label>
                <select class="select select-bordered select-sm chgline-currency">${payCurrencyOptions(cur)}</select>
            </div>
            <div class="form-control">
                <label class="label py-0"><span class="label-text text-xs">${t('fin_amount')}</span></label>
                <input type="number" class="input input-bordered input-sm w-28 chgline-amount" min="0.01" step="0.01" value="${сумма != null ? Number(сумма) : ''}">
            </div>
            <div class="form-control">
                <label class="label py-0"><span class="label-text text-xs">${t('fin_account')}</span></label>
                <select class="select select-bordered select-sm chgline-account">${счетаДляСтроки(cur, 'cash')}</select>
            </div>
            <button type="button" class="btn btn-ghost btn-sm text-error chgline-del">${FinUtils.ICONS.x}</button>
        </div>`);
    const line = rows.lastElementChild;
    line.querySelector('.chgline-currency').addEventListener('change', ev => {
        line.querySelector('.chgline-account').innerHTML = счетаДляСтроки(ev.target.value, 'cash');
        // сумма пересчитывается в новую валюту: «дал рублями, сдача рупиями» (ВГ, 25.08)
        const поле = line.querySelector('.chgline-amount');
        const надо = непокрытыйОстаток(ev.target.value, line);
        if (надо > 0) поле.value = надо;
        updatePayRunningTotal();
    });
    line.querySelector('.chgline-amount').addEventListener('input', updatePayRunningTotal);
    line.querySelector('.chgline-del').addEventListener('click', () => {
        line.remove();
        if (!rows.children.length) removeChange();
        updatePayRunningTotal();
    });
    updatePayRunningTotal();
    return line;
}

function removeChange() {
    document.getElementById('payChangeWrap')?.classList.add('hidden');
    const rows = document.getElementById('payChangeRows');
    if (rows) rows.innerHTML = '';
    updatePayRunningTotal();
}

// «Оставить как пожертвование» — просто не возвращать сдачу: весь излишек
// автоматически уйдёт в дар (см. расчёт в updatePayRunningTotal)
function keepAsDonation() {
    removeChange();
}

function removeDonation() {
    payDonation = null;
    document.getElementById('payDonationWrap')?.classList.add('hidden');
}


// Опорная валюта всего платежа: «сегодня гость платит в долларах» — новые
// строки и остаток считаются в ней; строку можно перевести в другую валюту точечно
function onBaseCurrencyChange() {
    const cur = document.getElementById('payBaseCurrency').value;
    document.querySelectorAll('#payRows .pay-row').forEach(row => {
        row.querySelector('.pay-currency').value = cur;
        onPayCurrencyChange(row);
        updateRowHint(row);
    });
    updatePayRunningTotal();
}

// Живой пересчёт строк в опорную валюту (ТЗ 3.3). Курс строки — тот же, каким
// платёж и будет проведён: цена CRM или курс ретрита (чек-лист v3, п.1/6).
function updatePayRunningTotal() {
    const el = document.getElementById('payRunningTotal');
    if (!el) return;
    // Панель группы рисуем до всех ранних выходов: она нужна сразу, как только
    // добавлен второй человек, ещё до ввода сумм
    renderGroupBalance();
    const rows = [...document.querySelectorAll('#payRows .pay-row')];
    if (!rows.length) { el.innerHTML = ''; return; }
    // Валюта итога — та, в которой платит человек (ВГ, 24.08): показывать остаток
    // и переплату в рупиях, когда гость даёт доллары, бессмысленно. Если строки
    // в разных валютах — считаем в опорной.
    const валютыСтрок = new Set(rows.map(r => r.querySelector('.pay-currency').value));
    const опорная = валютыСтрок.size === 1
        ? [...валютыСтрок][0]
        : (document.getElementById('payBaseCurrency')?.value || rows[0].querySelector('.pay-currency').value);
    // «Inr» здесь — валюта учёта карточки: ₹, а в новой системе валюта расчёта
    const учётная = валютаКарточки();
    const изInr = v => новаяСистема(балансКарточки())
        ? v / курсКРасчёту(опорная, учётная)
        : v / (retreatRates[опорная] || 1);
    let итогInr = 0;
    const поЛюдям = {};   // pid → внесено в ₹: остаток считается по каждому человеку формы (п.7, ВГ 24.08)
    const поВалютам = {};
    rows.forEach(row => {
        // добавленный человек входит в «останется закрыть» сразу, ещё до суммы
        const pid = rowPid(row);
        if (pid) поЛюдям[pid] = поЛюдям[pid] || 0;
        const c = row.querySelector('.pay-currency').value;
        const v = Number(row.querySelector('.pay-amount').value) || 0;
        if (!v) return;
        поВалютам[c] = (поВалютам[c] || 0) + v;
        const вInr = v * rowRateInr(row);
        итогInr += вInr;
        поЛюдям[pid] = поЛюдям[pid] + вInr;
    });
    if (!итогInr) { el.innerHTML = ''; syncReceivedRows(); return; }
    // «Получено от гостя» подстраивается под валюты платежа (v4, п.10)
    syncReceivedRows();
    const сдача = сдачаПоВалютам();
    const сдачаInr = Object.entries(сдача).reduce((a, [c, v]) => a + v * (retreatRates[c] || 1), 0);
    const детали = Object.entries(поВалютам).map(([c, v]) => FinUtils.fmtMoney(v, c)).join(' + ');
    // «Останется закрыть» — по всем людям формы: остаток каждого минус его строки
    let остатокВсехInr = 0;
    const людейВФорме = Object.keys(поЛюдям).length;
    for (const [pid, внесено] of Object.entries(поЛюдям)) {
        const net = Number(балансУчастника(pid)?.net) || 0;
        // Пара считается вместе: аванс одного гасит долг другого, иначе итог
        // показывал долг жены и не видел переплаты мужа (ВГ, 05.09).
        // У одного человека аванс по-прежнему не уходит в минус — он виден
        // отдельной строкой «переплата»
        остатокВсехInr += (людейВФорме > 1 ? net : Math.max(net, 0)) - внесено;
    }
    const после = изInr(остатокВсехInr);
    const хвост = после > 0.01
        ? ` · ${t('fin_remaining_after')}: <b class="text-error">${FinUtils.fmtMoney(после, опорная)}</b>`
        : после < -0.01
            ? ` · ${t('fin_overpaid')}: <b class="text-success">${FinUtils.fmtMoney(-после, опорная)}</b>`
            : ` · <b class="text-success">0</b>`;
    // Дар = излишек минус возвращённая сдача. Сдачу можно выдать другой валютой,
    // поэтому гасим излишки через рупии — валюту учёта (ВГ, 25.08)
    const излишек = излишекПоВалютам();
    const разбор = распределитьСдачу(излишек, сдача);
    payDonation = Object.keys(разбор.остаток).length ? разбор.остаток : null;
    const переборСдачи = разбор.перебор > 0.005
        ? [FinUtils.fmtMoney(разбор.перебор / (retreatRates[опорная] || 1), опорная)] : [];
    const донатEl = document.getElementById('payDonationWrap');
    const донатИнфо = document.getElementById('payDonationInfo');
    if (донатEl) донатEl.classList.toggle('hidden', !payDonation);
    if (донатИнфо && payDonation) {
        донатИнфо.textContent = Object.entries(payDonation)
            .map(([cur, v]) => FinUtils.fmtMoney(v, cur)).join(' + ');
    }
    // Получено меньше распределённого — деньги не сходятся: зачли больше, чем взяли.
    // Именно так у пары матаджи «потерялись» $32 (ВГ, 25.08)
    const получено = полученоПоВалютам();
    const распределено = распределеноПоВалютам();
    const недостача = Object.entries(распределено)
        .map(([cur, v]) => [cur, Math.round((v - (получено[cur] || 0)) * 100) / 100])
        .filter(([, d]) => d > 0.005);
    const подсказка = document.getElementById('payReceivedHint');
    if (подсказка) {
        const остатокДолга = недостача.length ? урезкаПоПолученному().долг : {};
        подсказка.innerHTML = недостача.length
            ? `<span class="text-warning font-medium">${t('fin_will_credit')}: ${Object.entries(получено).map(([c, v]) => FinUtils.fmtMoney(v, c)).join(' + ')}</span>`
              + ` · <span class="text-error">${t('fin_will_remain_debt')}: ${Object.entries(остатокДолга).map(([k, x]) => `${blockLabel(k)} ${FinUtils.fmtMoney(x.v, x.cur)}`).join(' + ')}</span>`
            : переборСдачи.length
                ? `<span class="text-error">${t('fin_change_exceeds_excess')}: ${переборСдачи.join(' + ')}</span>`
                : Object.keys(излишек).length
                    // цепочка «излишек → сдача → в дар»: без неё непонятно, почему
                    // дар меньше излишка, и кажется, что сдача не учтена (ВГ, 25.08)
                    ? `${t('fin_excess')}: ${Object.entries(излишек).map(([c, v]) => FinUtils.fmtMoney(v, c)).join(' + ')}`
                      + (сдачаInr > 0 ? ` − ${t('fin_change').toLowerCase()} ${Object.entries(сдача).map(([c, v]) => FinUtils.fmtMoney(v, c)).join(' + ')}` : '')
                      + (payDonation ? ` → ${t('fin_to_donation')} <b>${Object.entries(payDonation).map(([c, v]) => FinUtils.fmtMoney(v, c)).join(' + ')}</b>` : ` → 0`)
                    : `<span class="opacity-60">${t('fin_received_hint')}</span>`;
    }
    // Переплата — не тупик: тут же выдать сдачу или оставить пожертвованием (п.2–3).
    // После частичной сдачи остаток тоже можно оставить в дар — кнопка остаётся
    // видимой при открытом блоке сдачи (ВГ, 24.08)
    const changeWrap = document.getElementById('payChangeWrap');
    const сдачаОткрыта = changeWrap && !changeWrap.classList.contains('hidden');
    const переплата = Object.keys(излишек).length > 0;
    const кнопки = переплата
        ? (сдачаОткрыта ? '' : ` <button type="button" class="btn btn-xs btn-outline btn-warning ml-2" data-payact="change">${t('fin_change_give')}</button>`)
           + ` <button type="button" class="btn btn-xs btn-outline btn-success ml-1" data-payact="donate">${t('fin_keep_as_donation')}</button>`
        : '';
    const строкаСдачи = сдачаInr > 0
        ? ` · ${t('fin_change')}: <b class="text-warning">${Object.entries(сдача).map(([c, v]) => '−' + FinUtils.fmtMoney(v, c)).join(' ')}</b>` : '';
    // Зачёт показываем в ₹ — валюте учёта: платёж по цене CRM зачитывается не по
    // курсу ретрита, и «₽ 21 500 ≈ ₽ 20 455» только путал бы (чек-лист v3, п.1)
    el.innerHTML = `${t('fin_running_total')}: <b>${детали}</b> ≈ ${FinUtils.fmtMoney(итогInr, учётная)}${строкаСдачи}${хвост}${кнопки}`;
    // Та же сводка видна над кнопкой «Сохранить» — глазами, до подтверждения (п. 8)
    const чек = document.getElementById('paySummaryLine');
    if (чек) chек_set(чек, детали, итогInr, учётная);
    // Разбивка «по блокам и по именам, кто за кого и в какой валюте» (ВГ, 24.08)
    const разбивка = document.getElementById('payBreakdown');
    if (разбивка) разбивка.innerHTML = собратьРазбивку().html;
    // Валюта строк формы автоматически задаёт валюту сводных блоков (ВГ, 24.08)
    syncBlockCurrencies();
    подписатьСтроки();
}

// Баланс участника формы: у владельца карточки — из общего списка, у
// добавленных — из кэша формы
function балансУчастника(pid) {
    return pid === card.id
        ? participants.find(x => x.participant_id === card.id)?.balance
        : pidData.balance[pid];
}

// Кто участвует в операции: владелец карточки плюс все добавленные
function участникиФормы() {
    const люди = new Map();
    const основной = document.getElementById('payPayerId')?.value;
    if (основной) люди.set(основной, card.name);
    document.querySelectorAll('#payRows .pay-row').forEach(row => {
        const pid = row.querySelector('.pay-person-id')?.value;
        if (!pid || люди.has(pid)) return;
        люди.set(pid, row.dataset.personName || row.querySelector('.pay-person')?.value || '');
    });
    return люди;
}

// Объединённый баланс группы (чек-лист «оплата за нескольких», п.2): пока
// участник один — панели нет, как только добавлен второй — долги и авансы
// складываются, и сразу видно, сколько нужно на двоих вместе
function renderGroupBalance() {
    const el = document.getElementById('payGroupBalance');
    if (!el) return;
    const люди = участникиФормы();
    if (люди.size < 2) { el.classList.add('hidden'); el.innerHTML = ''; return; }

    const строки = [...люди].map(([pid, имя]) => ({
        pid, имя: имя || (pid === card.id ? card.name : ''),
        net: Number(балансУчастника(pid)?.net) || 0
    }));
    const итог = строки.reduce((a, x) => a + x.net, 0);
    const учётная = валютаКарточки();
    const деньги = v => v > 0.005
        ? `<span class="text-error">${t('fin_debt')} ${FinUtils.fmtMoney(v, учётная)}</span>`
        : v < -0.005
            ? `<span class="text-success">${t('fin_advance')} ${FinUtils.fmtMoney(-v, учётная)}</span>`
            : `<span class="opacity-60">0</span>`;

    // Зачёт предлагаем самой очевидной паре: наибольший аванс → наибольший долг
    const донор = строки.filter(x => x.net < -0.005).sort((a, b) => a.net - b.net)[0];
    const получатель = строки.filter(x => x.net > 0.005).sort((a, b) => b.net - a.net)[0];
    const кнопка = донор && получатель
        ? `<button type="button" class="btn btn-xs btn-outline btn-success"
             data-group-offset="${e(донор.pid)}" data-group-to="${e(получатель.pid)}"
             title="${e(`${донор.имя} → ${получатель.имя}`)}">${t('fin_offset_advance')}</button>`
        : '';

    el.classList.remove('hidden');
    el.innerHTML = `
        <div class="flex flex-wrap items-center gap-2 text-xs mb-1">
            <span class="opacity-70">${t('fin_group_total')}</span>
            <b>${деньги(итог)}</b>
            <span class="ml-auto">${кнопка}</span>
        </div>
        <div class="flex flex-wrap gap-x-4 gap-y-0.5 text-xs">
            ${строки.map(x => `<span>${e(x.имя)} — ${деньги(x.net)}</span>`).join('')}
        </div>`;
    el.querySelector('[data-group-offset]')?.addEventListener('click', ev => {
        const b = ev.currentTarget;
        зачестьМеждуУчастниками(b.dataset.groupOffset, b.dataset.groupTo);
    });
}

// Зачёт аванса одного участника в долг другого. Деньги уже в кассе — меняется
// только принадлежность суммы, поэтому проводок не создаётся (ВГ, 05.09)
async function зачестьМеждуУчастниками(донорId, получательId) {
    // Зачёт вызывается и из формы, и из блока «Платили вместе» — имя ищем везде
    const имя = pid => pid === card.id ? card.name
        : (участникиФормы().get(pid)
           || participants.find(x => x.participant_id === pid)?.name
           || '');
    if (!confirm(`${t('fin_offset_advance')}: ${имя(донорId)} → ${имя(получательId)}\n${t('fin_offset_confirm')}`)) return;
    const res = await FinUtils.rpc('fin_offset_between_participants', {
        request_id: FinUtils.newRequestId(),
        from_participant: донорId,
        to_participant: получательId,
        retreat_id: currentRetreat,
        reason: `Зачёт аванса между участниками совместной оплаты`
    });
    if (!FinUtils.handleResult(res)) return;
    // балансы обоих изменились — перечитываем и пересобираем форму
    delete pidData.balance[донорId];
    delete pidData.balance[получательId];
    await refreshAfterChange();
    for (const pid of [донорId, получательId]) {
        if (pid === card.id) continue;
        const { data } = await Layout.db.rpc('fin_get_participant_balance',
            { p_participant: pid, p_retreat: currentRetreat });
        if (data) pidData.balance[pid] = data;
    }
    document.querySelectorAll('#payRows .pay-row.pay-other').forEach(row => {
        const pid = row.querySelector('.pay-person-id')?.value;
        if (!pid || !pidData.balance[pid]) return;
        row.querySelector('.pay-person-balance').innerHTML = fmtNet(Number(pidData.balance[pid].net) || 0, валютаРасчёта(pidData.balance[pid]));
        renderOtherBreakdown(row, pidData.balance[pid]);
    });
    updatePayRunningTotal();
    loadCardCompanions();
}

// Введённое в форме, сгруппированное по блокам (общие суммы в валютах) и по
// людям («что за кого было оплачено и в какой валюте»)
function собратьРазбивку() {
    const поБлокам = {};   // kind -> cur -> v
    const поЛюдям = new Map();   // имя -> [«Оргвзнос ₽ 25 000»]
    document.querySelectorAll('#payRows .pay-row').forEach(row => {
        const v = Number(row.querySelector('.pay-amount').value) || 0;
        if (!v) return;
        const kind = row.querySelector('.pay-kind').value;
        const cur = row.querySelector('.pay-currency').value;
        (поБлокам[kind] = поБлокам[kind] || {})[cur] = (поБлокам[kind]?.[cur] || 0) + v;
        const имя = row.dataset.personName || row.querySelector('.pay-person')?.value || card.name;
        if (!поЛюдям.has(имя)) поЛюдям.set(имя, []);
        поЛюдям.get(имя).push(`${blockLabel(kind)} ${FinUtils.fmtMoney(v, cur)}`);
    });
    const блоки = Object.entries(поБлокам).map(([k, m]) =>
        `${blockLabel(k)}: ${Object.entries(m).map(([c, v]) => FinUtils.fmtMoney(v, c)).join(' + ')}`);
    const люди = [...поЛюдям.entries()].map(([имя, части]) => `${имя} — ${части.join(' · ')}`);
    return {
        html: (блоки.length ? `<div>${блоки.map(e).join(' &nbsp;·&nbsp; ')}</div>` : '') +
              (люди.length > 1 ? люди.map(x => `<div>${e(x)}</div>`).join('') : ''),
        текст: люди
    };
}
function chек_set(el, детали, итог, опорная) {
    const люди = участникиФормы();
    // При совместной оплате к сумме к внесению добавляем баланс группы целиком:
    // «₽79 860 за 2 чел.» скрывало переплату второго участника (ВГ, 05.09)
    const хвост = люди.size > 1
        ? ` ${t('fin_for_n_people').replace('{n}', люди.size)} · ${t('fin_group_total')}: `
          + (() => {
              const net = [...люди.keys()].reduce((a, pid) => a + (Number(балансУчастника(pid)?.net) || 0), 0);
              return net > 0.005 ? `${t('fin_debt')} ${FinUtils.fmtMoney(net, опорная)}`
                   : net < -0.005 ? `${t('fin_advance')} ${FinUtils.fmtMoney(-net, опорная)}` : '0';
          })()
        : '';
    el.textContent = `${t('fin_pay_total_check')}: ${детали}${хвост}`;
}

// ==================== ФОРМА: ВОЗВРАТ ====================
// Окна возврата показывают гостю — остатков касс в списке счетов нет (ВГ 29.12.2026).
// Сначала счета в нужной валюте; другие валюты — отдельной группой, только если их можно
function счетаВозврата(cur, другие = false, выбран = null) {
    const l = FinUtils.refs.accounts.filter(a => a.is_active).sort((a, b) => (b.kind === 'real') - (a.kind === 'real'));
    const opt = a => `<option value="${a.account_id}" data-currency="${e(a.currency_code)}" ${a.account_id === выбран ? 'selected' : ''}>${e(a.name)}</option>`;
    const свои = l.filter(a => a.currency_code === cur).map(opt).join(''), чужие = l.filter(a => a.currency_code !== cur).map(opt).join('');
    return !другие || !чужие ? свои : `<optgroup label="${e(FinUtils.symbol(cur))}">${свои}</optgroup><optgroup label="${e(наЯзыке('Другая валюта, по курсу', 'Other currency, at the rate', 'अन्य मुद्रा, दर के अनुसार'))}">${чужие}</optgroup>`;
}
function openRefund(postingId) {
    const p = card.payments.find(x => x.posting_id === postingId);
    if (!p) return;
    requestIds.refund = requestIds.refund || FinUtils.newRequestId();
    document.getElementById('refundPostingId').value = postingId;
    document.getElementById('refundTitle').textContent = t('fin_refund');
    document.getElementById('refundAccount').onchange = null;
    document.getElementById('refundInfo').textContent =
        `${card.name} · ${t('fin_available_to_refund')}: ${FinUtils.fmtMoney(p.available_to_refund, p.currency_code)}`;
    const amountEl = document.getElementById('refundAmount');
    amountEl.value = p.available_to_refund;
    amountEl.max = p.available_to_refund;
    document.getElementById('refundDate').value = FinUtils.todayISO();
    document.getElementById('refundAccount').innerHTML =
        счетаВозврата(p.currency_code);
    document.getElementById('refundReason').value = '';
    document.getElementById('refundModal').showModal();
}

// Возврат аванса деньгами (ВГ, 05.09): у платежей до рубежа исходной проводки
// нет, возвращать «с проводки» нечего — поэтому отдельный режим той же модалки.
// Пустой refundPostingId и есть признак режима.
// Вернуть деньги прямо из нового окна (ВГ, 31.12): прежняя карточка не открывается,
// после записи окно получает свежие суммы
let послеВозврата = null;
async function refundFor(pid, готово = null) {
    if (!participants.some(p => p.participant_id === pid)) await loadParticipants();
    const p = participants.find(x => x.participant_id === pid);
    if (!p || !(Number(p.balance.net) < -0.005)) { Layout.showNotification('Возвращать нечего', 'info'); return; }
    card.id = pid; card.name = p.name;
    openRefundAdvance();
    послеВозврата = готово;
}
function openRefundAdvance() {
    послеВозврата = null;
    const b = participants.find(x => x.participant_id === card.id)?.balance;
    const аванс = Math.max(-(Number(b?.net) || 0), 0);
    if (аванс <= 0.005) return;
    requestIds.refund = requestIds.refund || FinUtils.newRequestId();
    document.getElementById('refundPostingId').value = '';
    document.getElementById('refundTitle').textContent = словоПлюса(b) === 'Лишнее' ? 'Вернуть лишнее' : наЯзыке('Вернуть предоплату', t('fin_refund_advance_title'), t('fin_refund_advance_title'));
    // аванс — в валюте гостя (новая система) или в ₹ (Сева-ретрит)
    const cur = валютаРасчёта(b);
    document.getElementById('refundInfo').textContent =
        `${card.name} · ${словоПлюса(b)}: ${FinUtils.fmtMoney(аванс, cur)}`;
    const счета = document.getElementById('refundAccount');
    // первыми — счета в валюте аванса: возврат без пересчёта
    счета.innerHTML = счетаВозврата(cur, true);
    document.getElementById('refundDate').value = FinUtils.todayISO();
    document.getElementById('refundReason').value = '';
    подставитьСуммуВозврата(аванс, cur);
    счета.onchange = () => подставитьСуммуВозврата(аванс, cur);
    document.getElementById('refundModal').showModal();
}

// Сумма в валюте выбранного счёта. Округляем вниз: при пересчёте вверх возврат
// вышел бы на копейку больше аванса, и сервер отказал бы
function подставитьСуммуВозврата(аванс, cur = 'INR') {
    const acc = FinUtils.refs.accounts.find(a => a.account_id === document.getElementById('refundAccount').value);
    // из валюты аванса в валюту счёта — по курсу ретрита; та же валюта — как есть
    const курс = acc?.currency_code === cur ? 1 : (retreatRates[acc?.currency_code] || 1) / (retreatRates[cur] || 1);
    const поле = document.getElementById('refundAmount');
    поле.value = Math.floor((аванс / курс) * 100) / 100;
    поле.max = поле.value;
}

async function submitRefund(ev) {
    ev.preventDefault();
    const posting = document.getElementById('refundPostingId').value;
    const res = posting
        ? await FinUtils.rpc('fin_create_refund', {
        request_id: requestIds.refund,
        refund_of_posting_id: document.getElementById('refundPostingId').value,
        source_account_id: document.getElementById('refundAccount').value || null,
        amount: document.getElementById('refundAmount').value,
        occurred_on: document.getElementById('refundDate').value,
        refund_recipient_contact_id: card.id,
        reason: document.getElementById('refundReason').value || null
    })
        : await FinUtils.rpc('fin_refund_advance', {
            request_id: requestIds.refund,
            participant_id: card.id,
            retreat_id: currentRetreat,
            account_id: document.getElementById('refundAccount').value,
            amount: document.getElementById('refundAmount').value,
            occurred_on: document.getElementById('refundDate').value,
            reason: document.getElementById('refundReason').value || null,
            payment_channel: 'cash'
        });
    if (FinUtils.handleResult(res)) {
        requestIds.refund = null;
        document.getElementById('refundModal').close();
        const готово = послеВозврата;
        послеВозврата = null;
        await FinUtils.reloadAccounts();
        await refreshAfterChange();
        await готово?.();
    }
}

// ==================== СПИСАНИЕ ОСТАТКА ДОЛГА (чек-лист v3, п.3) ====================
// Не тихое обнуление: та же механика, что «Перерасчёт» — старое начисление
// отменяется с записью «было → стало», новое несёт увеличенную скидку с причиной.
// mode 'debt' — простить остаток долга блока; mode 'advance' — оставить переплату
// блока пожертвованием; mode 'all' — закрыть весь итог карточки одной операцией:
// долги блоков списываются, авансы оформляются пожертвованием (ВГ, 24.08)
// Аванс, не привязанный к конкретному блоку (general_advance — остаток после
// зачёта блоков, например «хвост» округления при конвертации валют), сам по
// себе не входит ни в один блок. Пристёгиваем его к первому блоку с
// начислением — иначе при пустых блоках «Пожертвование» молча ничего не
// делает, а аванс так и висит (ВГ, 07.09)
function собратьАвансыДляДара(b) {
    const авансы = BLOCKS.map(k => ({ k, v: -(Number(b?.blocks?.[k]?.balance) || 0) })).filter(x => x.v > 0.005);
    const общий = Number(b?.general_advance) || 0;
    if (общий > 0.005) {
        const kind = BLOCKS.find(k => Number(b?.blocks?.[k]?.charged) > 0) || 'org_fee';
        авансы.push({ k: kind, v: общий });
    }
    return авансы;
}

function openWriteOff(kind, mode = 'debt') {
    const p = participants.find(x => x.participant_id === card.id);
    const поле = document.getElementById('writeOffAmount');
    поле.disabled = false;
    if (mode === 'advance_all') {
        // весь аванс участника — в дар, одной причиной на все блоки (ВГ, 28.08)
        const b = p?.balance;
        const авансы = собратьАвансыДляДара(b);
        if (!авансы.length) return;
        document.getElementById('writeOffKind').value = '';
        document.getElementById('writeOffMode').value = 'advance_all';
        document.getElementById('writeOffTitle').textContent = t('fin_keep_as_donation');
        document.getElementById('writeOffInfo').textContent =
            `${card.name} · ${авансы.map(x => `${blockLabel(x.k)}: ${FinUtils.fmtMoney(x.v, валютаКарточки())}`).join(' · ')} → ${t('fin_total')}: 0`;
        поле.value = авансы.reduce((a, x) => a + x.v, 0);
        поле.disabled = true;
        document.getElementById('writeOffReason').value = '';
        document.getElementById('writeOffModal').showModal();
        return;
    }

    if (mode === 'all') {
        const b = p?.balance;
        const totalNet = Number(b?.net) || 0;
        if (totalNet <= 0) return;
        const части = [];
        for (const k of BLOCKS) {
            const v = Number(b.blocks[k].balance) || 0;
            if (v > 0) части.push(`${blockLabel(k)}: ${t('fin_write_off').toLowerCase()} ${FinUtils.fmtMoney(v, валютаКарточки())}`);
            if (v < 0) части.push(`${blockLabel(k)}: ${t('fin_donation_excess').toLowerCase()} ${FinUtils.fmtMoney(-v, валютаКарточки())}`);
        }
        document.getElementById('writeOffKind').value = '';
        document.getElementById('writeOffMode').value = 'all';
        document.getElementById('writeOffTitle').textContent = t('fin_write_off_title');
        document.getElementById('writeOffInfo').textContent =
            `${card.name} · ${части.join(' · ')} → ${t('fin_total')}: 0`;
        поле.value = totalNet;
        поле.disabled = true;   // сумма — весь итог, разложение показано выше
        document.getElementById('writeOffReason').value = '';
        document.getElementById('writeOffModal').showModal();
        return;
    }
    const баланс = Number(p?.balance?.blocks?.[kind]?.balance) || 0;
    const остаток = mode === 'advance' ? -баланс : баланс;
    if (остаток <= 0) return;
    document.getElementById('writeOffKind').value = kind;
    document.getElementById('writeOffMode').value = mode;
    document.getElementById('writeOffTitle').textContent =
        mode === 'advance' ? t('fin_keep_as_donation') : t('fin_write_off_title');
    document.getElementById('writeOffInfo').textContent =
        `${card.name} · ${blockLabel(kind)} · ${mode === 'advance' ? t('fin_overpaid') : t('fin_balance')}: ${FinUtils.fmtMoney(остаток, валютаКарточки())}`;
    поле.value = остаток;
    поле.max = остаток;
    document.getElementById('writeOffReason').value = '';
    document.getElementById('writeOffModal').showModal();
}

// Списание долга одного блока через механику перерасчёта: старое начисление
// отменяется с записью «было → стало», новое несёт увеличенную скидку
async function writeOffBlockDebt(kind, сумма, причина) {
    const кандидат = Object.values(cardChargesById)
        .filter(c => c.kind === kind && !c.is_cancelled && Number(c.net_amount) >= сумма)
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0];
    if (!кандидат) return { ok: false, error: { message: t('fin_write_off_no_charge') } };
    const новаяСкидка = Math.round((Number(кандидат.discount_amount || 0) + сумма) * 100) / 100;
    const стало = Number(кандидат.net_amount) - сумма;
    const res = await FinUtils.rpc('fin_create_charge', { rows: [{
        id: FinUtils.newRequestId(),
        participant_id: card.id,
        retreat_id: currentRetreat,
        kind,
        description: кандидат.description,
        quantity: кандидат.quantity,
        unit_price: кандидат.unit_price,
        discount_amount: новаяСкидка,
        discount_reason: `${t('fin_write_off_title')}: ${причина}`,
        agreed_with: кандидат.agreed_with || null,
        creation_reason: `Списание остатка долга ${FinUtils.fmtMoney(сумма, валютаКарточки())} — ${причина}`
    }]});
    if (res?.ok) {
        await FinUtils.rpc('fin_cancel_charge', {
            charge_id: кандидат.id,
            reason: `Списание остатка долга: было ${FinUtils.fmtMoney(кандидат.net_amount, валютаКарточки())} → стало ${FinUtils.fmtMoney(стало, валютаКарточки())}. ${причина}`
        });
    }
    return res;
}

// Переплата блока → пожертвование: компенсирующее начисление, деньги уже в кассе
async function donateBlockAdvance(kind, сумма, причина) {
    return await FinUtils.rpc('fin_create_charge', { rows: [{
        id: FinUtils.newRequestId(),
        participant_id: card.id,
        retreat_id: currentRetreat,
        kind,
        description: t('fin_donation_excess'),
        quantity: 1,
        unit_price: сумма,
        discount_amount: null,
        discount_reason: null,
        agreed_with: null,
        creation_reason: `Излишек оставлен как пожертвование — ${причина}`
    }]});
}

async function submitWriteOff(ev) {
    ev.preventDefault();
    const kind = document.getElementById('writeOffKind').value;
    const mode = document.getElementById('writeOffMode').value || 'debt';
    const сумма = Number(document.getElementById('writeOffAmount').value) || 0;
    const причина = document.getElementById('writeOffReason').value.trim();
    if (сумма <= 0 || !причина) return;

    if (mode === 'advance_all') {
        const b = participants.find(x => x.participant_id === card.id)?.balance;
        if (!b) return;
        const авансы = собратьАвансыДляДара(b);
        let res = { ok: true };
        for (const { k, v } of авансы) {
            res = await donateBlockAdvance(k, v, причина);
            if (!res?.ok) break;
        }
        if (FinUtils.handleResult(res)) document.getElementById('writeOffModal').close();
        await refreshAfterChange();
        return;
    }


    if (mode === 'all') {
        // Весь итог карточки одной операцией: сначала проверяем, что каждому
        // долгу есть чем «ответить» (начисление с достаточным «К оплате»)
        const b = participants.find(x => x.participant_id === card.id)?.balance;
        if (!b) return;
        const долги = BLOCKS.map(k => ({ k, v: Number(b.blocks[k].balance) || 0 })).filter(x => x.v > 0);
        const авансы = BLOCKS.map(k => ({ k, v: -(Number(b.blocks[k].balance) || 0) })).filter(x => x.v > 0);
        const безПокрытия = долги.find(({ k, v }) => !Object.values(cardChargesById)
            .some(c => c.kind === k && !c.is_cancelled && Number(c.net_amount) >= v));
        if (безПокрытия) {
            Layout.showNotification(`${blockLabel(безПокрытия.k)}: ${t('fin_write_off_no_charge')}`, 'warning');
            return;
        }
        let res = { ok: true };
        for (const { k, v } of долги) {
            res = await writeOffBlockDebt(k, v, причина);
            if (!res?.ok) break;
        }
        if (res?.ok) for (const { k, v } of авансы) {
            res = await donateBlockAdvance(k, v, причина);
            if (!res?.ok) break;
        }
        if (FinUtils.handleResult(res)) {
            document.getElementById('writeOffModal').close();
        }
        await refreshAfterChange();   // и при частичном сбое показать фактическое состояние
        return;
    }

    const res = mode === 'advance'
        ? await donateBlockAdvance(kind, сумма, причина)
        : await writeOffBlockDebt(kind, сумма, причина);
    if (!res?.ok && res?.error?.message === t('fin_write_off_no_charge')) {
        Layout.showNotification(t('fin_write_off_no_charge'), 'warning');
        return;
    }
    if (FinUtils.handleResult(res)) {
        document.getElementById('writeOffModal').close();
        await refreshAfterChange();
    }
}

// ==================== ОТМЕНА НАЧИСЛЕНИЯ ====================
function openCancelCharge(chargeId, desc) {
    document.getElementById('cancelChargeId').value = chargeId;
    document.getElementById('cancelChargeInfo').textContent = desc;
    document.getElementById('cancelChargeReason').value = '';
    document.getElementById('cancelChargeModal').showModal();
}

async function submitCancelCharge(ev) {
    ev.preventDefault();
    const chargeId = document.getElementById('cancelChargeId').value;
    const res = await FinUtils.rpc('fin_cancel_charge', {
        charge_id: chargeId,
        reason: document.getElementById('cancelChargeReason').value
    });
    if (FinUtils.handleResult(res)) {
        // начисление меняло даты в шахматке — возвращаем прежние (если после него не правили)
        const back = await FinUtils.rpc('fin_charge_revert_stay', { charge_id: chargeId });
        if (back?.ok && back.result?.reverted) Layout.showNotification('Даты проживания возвращены как были', 'success');
        if (back?.ok && back.result?.changed_since?.length) Layout.showNotification('Шахматку меняли после этого начисления — даты не возвращены, проверьте их в шахматке', 'warning');
        document.getElementById('cancelChargeModal').close();
        await refreshAfterChange();
    }
}

// ==================== ОТКАЗ ОТ УЧАСТИЯ ====================
// Факт узнали не из CRM (там сделка ещё активна), а напрямую в финансах —
// отменяем все активные начисления и толкаем статус в CRM, чтобы менеджеры
// увидели без ручной синхронизации (ВГ, 07.09)
const наЯзыке = (ru, en, hi) => ({ en, hi })[Layout.currentLang] || ru;
// Места, которые отказ освобождает: ещё не заехал. Заехавшего выселяют в шахматке
let местаОтказа = [];
async function openWithdraw() {
    if (!card.id) return;
    const чей = card.id;
    const { data, error } = await Layout.db.from('residents')
        .select('id, check_in, check_out, arrived_at, status, notes, rooms(number, buildings(name_ru, name_en, name_hi))')
        .eq('vaishnava_id', чей).eq('retreat_id', currentRetreat).eq('status', 'confirmed').order('check_in');
    if (error) { Layout.handleError(error, 'Отказ от участия'); return; }
    if (card.id !== чей) return;
    const можно = window.hasPermission?.('edit_timeline');
    местаОтказа = можно ? data.filter(x => !x.arrived_at) : [];
    const где = x => `${x.rooms ? `${Layout.getName(x.rooms.buildings || {})} №${x.rooms.number}` : наЯзыке('Живёт самостоятельно', 'Stays elsewhere', 'अन्यत्र ठहरे हैं')}, ${DateUtils.formatRange(x.check_in, x.check_out)}`;
    const остаются = data.filter(x => !местаОтказа.includes(x));
    document.getElementById('withdrawWho').textContent = `${card.name}, ${card.retreatName}`;
    document.getElementById('withdrawInfo').textContent = наЯзыке(
        'Начисления за оргвзнос, проживание, питание и дополнительное отменятся. Сделка в CRM станет «Отменён». Уже внесённые деньги останутся предоплатой: их можно вернуть или перенести на другой ретрит.',
        'Charges for the org fee, accommodation, meals and extras will be cancelled. The CRM deal becomes "Cancelled". Money already paid stays as prepayment: it can be refunded or moved to another retreat.',
        'पंजीकरण, आवास, भोजन और अतिरिक्त शुल्क रद्द हो जाएँगे। CRM में सौदा "रद्द" हो जाएगा। जमा राशि अग्रिम के रूप में रहेगी: उसे लौटाया या दूसरे रिट्रीट में डाला जा सकता है।');
    document.getElementById('withdrawBack').textContent = наЯзыке('Назад', 'Back', 'वापस');
    document.getElementById('withdrawPlace').innerHTML = (местаОтказа.length ? `<label class="flex items-start gap-3 rounded-xl bg-base-200 p-3 cursor-pointer">
            <input type="checkbox" id="withdrawFree" class="checkbox mt-0.5" checked>
            <span><b>${e(наЯзыке('Освободить место в шахматке', 'Free the place in the timeline', 'टाइमलाइन में जगह खाली करें'))}</b>${местаОтказа.map(x => `<span class="block text-sm">${e(где(x))}</span>`).join('')}</span></label>` : '')
        + (остаются.length ? `<div class="rounded-xl bg-amber-50 text-amber-900 p-3 mt-2 text-sm">⚠ ${e(можно
            ? наЯзыке('Уже заехал, место останется занятым. Выезд отметьте в шахматке:', 'Already checked in, the place stays taken. Check out in the timeline:', 'पहले से आ चुके हैं, जगह भरी रहेगी। प्रस्थान टाइमलाइन में दर्ज करें:')
            : наЯзыке('Место останется занятым, освободить его может тот, кто ведёт шахматку:', 'The place stays taken; someone with timeline access can free it:', 'जगह भरी रहेगी; इसे टाइमलाइन संभालने वाला खाली कर सकता है:'))}${остаются.map(x => `<span class="block">${e(где(x))}</span>`).join('')}</div>` : '');
    document.getElementById('withdrawComment').value = '';
    document.getElementById('withdrawModal').showModal();
}

// Место → «отменено», как у «Не приехал»: строка остаётся в истории, номер свободен
async function освободитьМеста(причина) {
    const занято = [];
    for (const x of местаОтказа) {
        const { data, error } = await Layout.db.from('residents')
            .update({ status: 'cancelled', notes: [x.notes, `${причина} ${DateUtils.toISO(new Date()).split('-').reverse().join('.')}`].filter(Boolean).join('\n') })
            .eq('id', x.id).eq('status', 'confirmed').is('arrived_at', null).select('id');
        if (error || !data?.length) занято.push(x);
    }
    return занято.length === 0;
}

async function submitWithdraw(ev) {
    ev.preventDefault();
    const comment = document.getElementById('withdrawComment').value.trim();
    const причина = 'Отказ от участия' + (comment ? `: ${comment}` : '');

    const активные = Object.values(cardChargesById).filter(c => BLOCKS.includes(c.kind) && !c.is_cancelled);
    for (const c of активные) {
        const res = await FinUtils.rpc('fin_cancel_charge', { charge_id: c.id, reason: причина });
        if (!res?.ok) {
            Layout.showNotification(res?.error?.message || 'Ошибка', 'error');
            await refreshAfterChange();   // показать, что уже успело отмениться
            return;
        }
    }

    const { data: deal } = await Layout.db.from('crm_deals')
        .select('id').eq('vaishnava_id', card.id).eq('retreat_id', currentRetreat)
        .neq('status', 'cancelled').order('updated_at', { ascending: false }).limit(1).maybeSingle();
    if (deal) {
        const { error } = await Layout.db.from('crm_deals')
            .update({ status: 'cancelled', cancellation_reason: 'other', cancellation_note: причина })
            .eq('id', deal.id);
        if (error) Layout.showNotification(`${t('fin_withdraw_crm_failed')}: ${error.message}`, 'warning');
    }

    const освободить = !!document.getElementById('withdrawFree')?.checked;
    const свободно = !освободить || await освободитьМеста(причина);

    document.getElementById('withdrawModal').close();
    Layout.showNotification(t('fin_withdrawn_success') + (освободить && свободно ? `. ${наЯзыке('Место свободно', 'The place is free', 'जगह खाली है')}` : ''), 'success');
    if (!свободно) Layout.showNotification(наЯзыке('Место освободить не удалось: снимите его в шахматке', 'Could not free the place: remove it in the timeline', 'जगह खाली नहीं हो सकी: टाइमलाइन में हटाएँ'), 'warning');
    await refreshAfterChange();
    loadCardCrmInfo();
}

// ==================== INIT ====================
async function init() {
    await Layout.init({ module: 'finance', menuId: 'fin_participants', itemId: 'fin_participants' });
    await FinUtils.loadRefs();
    await loadRetreats();

    document.getElementById('chargeForm').addEventListener('submit', FinUtils.lockedSubmit(submitCharge));
    document.getElementById('paymentForm').addEventListener('submit', FinUtils.lockedSubmit(submitPayment));
    document.getElementById('refundForm').addEventListener('submit', FinUtils.lockedSubmit(submitRefund));
    document.getElementById('cancelChargeForm').addEventListener('submit', FinUtils.lockedSubmit(submitCancelCharge));
    document.getElementById('withdrawForm').addEventListener('submit', FinUtils.lockedSubmit(submitWithdraw));
    const anyInput = document.getElementById('anyPersonPaySearch');
    const anyId = document.getElementById('anyPersonPayId');
    FinUtils.attachPersonSearch(anyInput, anyId);
    anyId.addEventListener('change', () => {
        if (!anyId.value) return;
        const pid = anyId.value, name = anyInput.value;
        anyInput.value = ''; anyId.value = '';
        payAnyPerson(pid, name);
    });
    // Плательщик задаётся открытой карточкой участника — отдельного поиска больше нет.
    // Esc в карточке не должен молча терять заполняемые формы
    document.getElementById('cardModal').addEventListener('cancel', ev => {
        const занято = [...document.querySelectorAll('#chargeRows .chg-price, #payRows .pay-amount')].some(i => i.value);
        if (занято && !confirm(t('fin_confirm_discard'))) ev.preventDefault();
    });

    document.getElementById('orgLine')?.addEventListener('change', ev => {
        if (ev.target.id === 'orgSelect') setOrganizer(ev.target.value || null);
    });
    document.getElementById('orgLine')?.addEventListener('click', ev => {
        const b = ev.target.closest('[data-org-open]');
        if (b) открытьСчёт(b.dataset.orgOpen);
        const g = ev.target.closest('[data-group]')?.dataset.group;
        if (g) (g === 'sum' ? FinGroup.сводка : g === 'pay' ? FinGroup.оплата : FinGroup.open)();
    });
    const pBody = document.getElementById('participantsBody');
    pBody.addEventListener('click', ev => {
        if (ev.target.closest('[data-show-all]')) { всеИзГруппы = !всеИзГруппы; renderParticipants(); return; }
        const row = ev.target.closest('tr[data-pid]');
        if (row) открытьСчёт(row.dataset.pid);
    });
    pBody.addEventListener('keydown', ev => {
        if (ev.key !== 'Enter' && ev.key !== ' ') return;
        const row = ev.target.closest('tr[data-pid]');
        if (row) { ev.preventDefault(); открытьСчёт(row.dataset.pid); }
    });
    document.getElementById('cardModal').addEventListener('click', ev => {
        const refundBtn = ev.target.closest('[data-refund]');
        if (refundBtn) { openRefund(refundBtn.dataset.refund); return; }
        const cancelBtn = ev.target.closest('[data-cancel-charge]');
        if (cancelBtn) { openCancelCharge(cancelBtn.dataset.cancelCharge, cancelBtn.dataset.desc); return; }
        const recalcBtn = ev.target.closest('[data-recalc-charge]');
        if (recalcBtn) { openRecalc(recalcBtn.dataset.recalcCharge); return; }
        const writeOffBtn = ev.target.closest('[data-writeoff]');
        if (writeOffBtn) { openWriteOff(writeOffBtn.dataset.writeoff); return; }
        const donateBtn = ev.target.closest('[data-donate-advance]');
        if (donateBtn) { openWriteOff(donateBtn.dataset.donateAdvance, 'advance'); return; }
        const compBtn = ev.target.closest('[data-open-participant]');
        if (compBtn) { openCard(compBtn.dataset.openParticipant, true); return; }
        // внести за спутника, не выходя из карточки (ВГ, 28.08)
        const payForBtn = ev.target.closest('[data-pay-for]');
        if (payForBtn) { openPaymentFor(payForBtn.dataset.payFor); return; }
        // зачесть аванс спутника в долг владельца карточки
        const offsetBtn = ev.target.closest('[data-offset-from]');
        if (offsetBtn) { offsetFromCompanion(offsetBtn.dataset.offsetFrom); return; }
        const writeOffAllBtn = ev.target.closest('[data-writeoff-all]');
        if (writeOffAllBtn) { openWriteOff(null, 'all'); return; }
        const donateAllBtn = ev.target.closest('[data-donate-all]');
        if (donateAllBtn) { openWriteOff(null, 'advance_all'); return; }
        const refundAdvBtn = ev.target.closest('[data-refund-advance]');
        if (refundAdvBtn) { openRefundAdvance(); return; }
        // расхождение долга: засчитать деньги и перевести начисления в валюту расчёта
        if (ev.target.closest('[data-settle-fix]')) { сменитьВалютуРасчёта(валютаКарточки()); return; }
        // Валюта сводных карточек: «в чём человек хочет платить» (ВГ, 24.08)
        const curBtn = ev.target.closest('[data-cardcur]');
        if (curBtn) {
            cardCurrency = curBtn.dataset.cardcur;
            renderCardCurrencyBtns();
            const p = participants.find(x => x.participant_id === card.id);
            if (p) renderCardBlocks(p.balance);
            return;
        }
        // Кнопки «Выдать сдачу» / «Оставить как пожертвование» при переплате (п.2–3)
        const payAct = ev.target.closest('[data-payact]');
        if (payAct) payAct.dataset.payact === 'change' ? openChangeBlock() : keepAsDonation();
    });
    document.getElementById('writeOffForm').addEventListener('submit', FinUtils.lockedSubmit(submitWriteOff));

    // Панель: поиск, фильтр-чипы, сортировка
    document.getElementById('pSearch').addEventListener('input', Layout.debounce(renderParticipants, 200));
    document.querySelectorAll('[data-pfilter]').forEach(btn => btn.addEventListener('click', () => {
        pFilter = btn.dataset.pfilter;
        document.querySelectorAll('[data-pfilter]').forEach(b => b.classList.toggle('btn-active', b === btn));
        renderParticipants();
    }));
    document.querySelectorAll('th[data-sort]').forEach(th => th.addEventListener('click', () => {
        const key = th.dataset.sort;
        if (pSort.key === key) pSort.dir = pSort.dir === 'asc' ? 'desc' : 'asc';
        else pSort = { key, dir: key === 'name' ? 'asc' : 'desc' };
        renderParticipants();
    }));

    // ?retreat=<id> — прямая ссылка; ?open=<pid> — сразу открыть карточку (из аналитики)
    document.getElementById('noEventBtn')?.addEventListener('click', enterNoEvent);
    document.getElementById('noEventBackBtn')?.addEventListener('click', () => {
        setNoEventMode(false);
        const url = new URL(window.location);
        url.searchParams.delete('guests');
        history.replaceState(null, '', url);
        participants = [];
        document.getElementById('participantsToolbar').style.display = 'none';
        selectRetreat(null);
    });
    const params = new URLSearchParams(window.location.search);
    if (params.get('receipt')) await loadReceiptBanner(params.get('receipt'), params.get('account'));
    const preset = params.get('retreat');
    if (params.get('guests')) {
        await enterNoEvent();
        const openPid = params.get('open');
        if (openPid && participants.some(p => p.participant_id === openPid)) openCard(openPid);
        // из шахматки: визит → карточка, если уже начислено, иначе окно начисления
        else if (params.get('visit')) window.FinGuests?.openVisit(params.get('visit'));
    } else if (preset && retreats.some(r => r.id === preset)) {
        RetreatSelect.setValue(document.getElementById('retreatSelect'), preset);
        await selectRetreat(preset);
        const openPid = params.get('open');
        if (openPid && participants.some(p => p.participant_id === openPid)) openCard(openPid);
        // из шахматки (ВГ 12.12): карточка члена группы → окно «Начислить группе», его строка подсвечена
        else if (params.get('group') && retreats.find(r => r.id === preset)?.is_external
            && window.hasPermission?.('fin_admin')) window.FinGroup?.open(params.get('focus'));
    }
}

// Скопировать текстовую сводку по участнику (для отправки гостю в WhatsApp)
async function copySummary() {
    const p = participants.find(x => x.participant_id === card.id);
    if (!p) return;
    const b = p.balance;
    const money = n => FinUtils.fmtMoney(n, валютаРасчёта(b));
    const lines = [`${card.name}${card.retreatName ? ' · ' + card.retreatName : ''}`];
    for (const k of BLOCKS) {
        const blk = b.blocks[k];
        if (Number(blk.charged) > 0 || Number(blk.paid) > 0) {
            lines.push(`${t('fin_block_' + k)}: ${t('fin_charged')} ${money(blk.charged)}, ${t('fin_paid')} ${money(blk.paid)}`);
        }
    }
    const net = Number(b.net) || 0;
    lines.push(net > 0 ? `${t('fin_debt')}: ${money(net)}` : net < 0 ? `${словоПлюса(b)}: ${money(-net)}` : t('fin_settled'));
    const ok = await FinUtils.copyText(lines.join('\n'));
    Layout.showNotification(ok ? t('fin_copied') : t('fin_copy_failed'), ok ? 'success' : 'error');
}

// для окна «Гости без события» (fin-guests.js)
async function openCardById(pid) {
    if (!participants.some(p => p.participant_id === pid)) await loadParticipants();
    await openCard(pid);
}

// Предоплата от человека, которого ещё нет в списке ретрита (нет регистрации
// и сделки): деньги принимаем сразу, регистрацию оформляют позже. После
// платежа он сам попадает в список — по проводке (ВГ, 18.10)
async function payAnyPerson(pid, name) {
    if (!participants.some(p => p.participant_id === pid)) {
        const { data: balance, error } = await Layout.db.rpc('fin_get_participant_balance',
            { p_participant: pid, p_retreat: currentRetreat });
        if (error || !balance) { Layout.handleError(error, 'Участник'); return; }
        participants.push({ participant_id: pid, name, balance, crm_cancelled: false });
    }
    if (window.FinRetreat?.активен()) { await FinRetreat.оплата(pid); return; }
    await openCard(pid);
    openPayment();
}

window.FinParticipants = { balanceWord: словоПлюса, retreat: () => retreats.find(r => r.id === currentRetreat), retreats: () => retreats, noEvent: () => noEventMode,
    notes: p => { const x = (p.balance.problems || []).filter(y => !ждётКурса(y));
        return (x.length ? `<span class="badge badge-warning badge-sm" title="${e(x.map(y => y.message).join('\n'))}">⚠ Долг посчитан не полностью: ${x.length}</span>` : '') + строкаДоговорённости(p, true) + строкаАванса(p); },
    prepareCard, cardId: () => card.id, payments: () => card.payments || [], charges: () => cardChargesById, addDealNote, reloadNotes: loadDebtorNotes,
    openCardFull: pid => openCard(pid, true), openWriteOff, openCancelCharge, offset: offsetFromCompanion, settle: сменитьВалютуРасчёта,
    problems: renderCardProblems, deposit: loadCardDeposit, person: renderCardPerson, lateHint: renderLateHint, tailHtml: хвостHtml, cancelReason, ratesText, refundAccounts: счетаВозврата,
    currentRetreat: () => currentRetreat, list: () => participants, refresh: refreshAfterChange, changed, receipt: () => receipt, finishReceipt, ensureObjectId, reloadRates: loadRetreatRates, rateIsOwn: c => !!retreatRateOwn[c], noEventRetreatId, reload: loadParticipants, openCardById, openPaymentFor, rates: () => retreatRates, reloadGroup: loadOrganizer, openCharge, closeCharge, openPayment, closePayment, addChargeRow, addPayRow, addOtherParticipantRow, syncFromCrm, copySummary, openRecalc, onBaseCurrencyChange, removeChange, removeDonation, addChangeRow, keepAsDonation, openWithdraw, openOtherCurrencyPicker, acceptInOtherCurrency, openRefundAdvance, refundFor };
init();
})();
