// ==================== ФИНАНСЫ: ГЛАВНАЯ ====================
(function() {
'use strict';

const t = key => Layout.t(key);
const e = str => Layout.escapeHtml(str);

// Суммы по валютам: {INR: 347000, USD: 1200}
function sumByCurrency(accounts) {
    const map = {};
    for (const a of accounts) {
        map[a.currency_code] = (map[a.currency_code] || 0) + Number(a.balance);
    }
    return map;
}

function renderCurrencyMap(map) {
    const entries = Object.entries(map).filter(([, v]) => v !== 0);
    if (!entries.length) return '<span class="opacity-50">—</span>';
    return entries.map(([code, total]) =>
        `<div class="${total < 0 ? 'text-error' : ''}" data-count="${total}" data-cur="${code}">${FinUtils.fmtMoney(total, code)}</div>`
    ).join('');
}

// Count-up чисел KPI (~0.7s, ease-out-quart); при reduced-motion — сразу итог
function animateCounts() {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    document.querySelectorAll('#balanceCards [data-count]').forEach(el => {
        const target = Number(el.dataset.count);
        const cur = el.dataset.cur;
        const t0 = performance.now(), dur = 700;
        const tick = now => {
            const p = Math.min(1, (now - t0) / dur);
            const eased = 1 - Math.pow(1 - p, 4);
            el.textContent = FinUtils.fmtMoney(p < 1 ? Math.round(target * eased) : target, cur);
            if (p < 1) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    });
}

async function loadDashboard() {
    await FinUtils.loadRefs();
    const accounts = FinUtils.refs.accounts.filter(a => a.is_active);

    if (!accounts.length) {
        document.getElementById('realBalances').innerHTML = `<span class="opacity-60">${t('fin_no_accounts_yet')}</span>`;
        document.getElementById('custodialBalances').textContent = '—';
        document.getElementById('totalBalances').textContent = '—';
    } else {
        const real = accounts.filter(a => a.kind === 'real');
        const custodialPositive = accounts.filter(a => a.kind === 'custodial' && Number(a.balance) > 0);
        const realMap = sumByCurrency(real);
        const custMap = sumByCurrency(custodialPositive);
        const totalMap = { ...realMap };
        for (const [code, v] of Object.entries(custMap)) totalMap[code] = (totalMap[code] || 0) + v;

        document.getElementById('realBalances').innerHTML = renderCurrencyMap(realMap);
        document.getElementById('custodialBalances').innerHTML = renderCurrencyMap(custMap);
        // Список, как у «Минусов» (ВГ 23.10): у кого деньги на руках или кто должен нам
        document.getElementById('custodialList').innerHTML = custodialPositive
            .sort((a, b) => a.name.localeCompare(b.name, 'ru'))
            .map(a => `<a href="dds.html?account=${a.account_id}" class="block hover:underline">${e(a.name)}: ${FinUtils.fmtMoney(a.balance, a.currency_code)}</a>`)
            .join('');
        document.getElementById('totalBalances').innerHTML = renderCurrencyMap(totalMap);
        animateCounts();
    }

    // Минусы — кликабельны (→ лента счёта в ДДС)
    const negative = accounts.filter(a => a.is_negative);
    document.getElementById('negativeCount').textContent = negative.length;
    document.getElementById('negativeList').innerHTML = negative
        .map(a => `<a href="dds.html?account=${a.account_id}" class="block hover:underline">${e(a.name)}: ${FinUtils.fmtMoney(a.balance, a.currency_code)}</a>`)
        .join('');

    renderSyncAge(accounts);
    loadSafekeeping();
    loadDebtors();

    // Плитка «Входящие» считает ВСЁ, что ждёт разбора: непроверенные операции,
    // заявки из чатов и неразнесённые платежи. Замечание ВГ от 26.07.2026:
    // раньше считались только непроверенные, и при двух висящих заявках из
    // чатов на главной честно горел ноль — то есть плитка говорила «всё
    // разобрано», когда это было неправдой.
    // Оспоренные сюда не входят: у них своя плитка рядом.
    const [{ data: statusOps }, chatDrafts, unpostedPay] = await Promise.all([
        Layout.db.from('fin_v_operations').select('operation_id, approval')
            .in('approval', ['pending', 'disputed']),
        Layout.db.from('fin_v_chat_drafts').select('*', { count: 'exact', head: true }),
        Layout.db.from('fin_v_unposted_crm_payments').select('*', { count: 'exact', head: true })
    ]);
    const pending = (statusOps || []).filter(o => o.approval === 'pending').length;
    const disputed = (statusOps || []).filter(o => o.approval === 'disputed').length;
    const fromChats = chatDrafts.count || 0;
    const unposted = unpostedPay.count || 0;

    document.getElementById('pendingCount').textContent = pending + fromChats + unposted;
    document.getElementById('disputedCount').textContent = disputed;

    // Состав под заголовком: иначе непонятно, что именно ждёт разбора
    const parts = [];
    if (pending)  parts.push(`${pending} ${t('fin_tab_pending').toLowerCase()}`);
    if (fromChats) parts.push(`${fromChats} ${t('fin_tab_chat_drafts').toLowerCase()}`);
    if (unposted) parts.push(`${unposted} ${t('fin_tab_unposted').toLowerCase()}`);
    document.getElementById('pendingBreakdown').textContent = parts.join(' · ');

    // Ведём сразу на вкладку, где что-то есть: иначе человек жмёт «Входящие»,
    // попадает на пустое «Не проверено» и ищет сам.
    const target = pending ? '' : fromChats ? '?tab=chat_drafts' : unposted ? '?tab=unposted' : '';
    document.getElementById('pendingCount').closest('a').href = 'inbox.html' + target;

    // Последние операции
    const { data: ops } = await Layout.db
        .from('fin_v_operations')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(10);

    const tbody = document.getElementById('recentOps');
    if (!ops || !ops.length) {
        tbody.innerHTML = `<tr><td class="text-center py-6 opacity-60">${t('fin_no_operations')}</td></tr>`;
        return;
    }
    // Строка кликабельна: ведёт в ДДС (клавиатура — тоже)
    tbody.innerHTML = ops.map(op => `
        <tr class="cursor-pointer hover:bg-base-200 ${op.is_reversed ? 'opacity-60' : ''}" data-op="${op.operation_id}" tabindex="0">
            <td class="whitespace-nowrap">${DateUtils.formatShort(DateUtils.parseDate(op.occurred_on))}</td>
            <td>${e(FinUtils.typeLabel(op.type))}
                ${op.is_reversed ? `<span class="badge badge-ghost badge-xs">${t('fin_reversed_badge')}</span>` : ''}
                ${op.has_post_close ? `<span class="badge badge-neutral badge-xs">${t('fin_post_close_badge')}</span>` : ''}
            </td>
            <td class="text-right font-mono whitespace-nowrap">${FinUtils.fmtAmountsByCurrencyColored(op.amounts_by_currency)}</td>
            <td>${FinUtils.approvalBadge(op.approval)}</td>
            <td class="max-w-xs truncate opacity-70">${e(op.comment || '')}</td>
        </tr>
    `).join('');
    const goDds = () => { window.location.href = 'dds.html'; };
    tbody.querySelectorAll('tr[data-op]').forEach(row => {
        row.addEventListener('click', goDds);
        row.addEventListener('keydown', ev => { if (ev.key === 'Enter') goDds(); });
    });
}

// 923: чужие деньги на хранении — кто, сколько, на что (только суперпользователям)
// 1022: кто взял в долг и сколько ещё не вернул
async function loadDebtors() {
    const { data } = await Layout.db.rpc('fin_debtors');
    const people = {};
    (data || []).forEach(r => {
        const p = people[r.person_id] ||= { name: r.person_name, sums: {} };
        p.sums[r.currency_code] = Math.round(((p.sums[r.currency_code] || 0) + Number(r.amount)) * 100) / 100;
    });
    const list = Object.values(people)
        .map(p => ({ ...p, sums: Object.fromEntries(Object.entries(p.sums).filter(([, v]) => v)) }))
        .filter(p => Object.keys(p.sums).length);
    document.getElementById('debtorsList').innerHTML = list.map(p =>
        `<div><b>${e(p.name || '')}</b>: ${FinUtils.fmtAmountsByCurrency(p.sums)}</div>`).join('');
    document.getElementById('debtorsCard').classList.toggle('hidden', !list.length);
}

async function loadSafekeeping() {
    if (!window.currentUser?.is_superuser) return;
    const { data } = await Layout.db.from('fin_v_safekeeping').select('*').neq('balance', 0).order('owner_name');
    if (!data?.length) return;
    // 989: кошелёк на человека, в нём несколько валют (строки ещё и по держателям)
    const wallets = {};
    data.forEach(r => {
        const w = wallets[r.id] ||= { ...r, sums: {} };
        w.sums[r.currency_code] = (w.sums[r.currency_code] || 0) + Number(r.balance);
    });
    document.getElementById('safekeepingList').innerHTML = Object.values(wallets).map(w =>
        `<div><b>${e(w.owner_name)}</b>: ${FinUtils.fmtAmountsByCurrency(w.sums)}${w.purpose ? ` — ${e(w.purpose)}` : ''}</div>`).join('');
    document.getElementById('safekeepingCard').classList.remove('hidden');
}

// Давность сверки по реальным счетам: точка-цвет + «сегодня / N дн. назад»,
// вся строка ведёт в сверку с предвыбранным счётом (ежедневный ритуал, runbook §4)
function renderSyncAge(accounts) {
    const card = document.getElementById('syncAgeCard');
    const list = document.getElementById('syncAgeList');
    if (!card || !list) return;
    const real = accounts.filter(a => a.kind === 'real');
    if (!real.length) { card.style.display = 'none'; return; }
    const COLORS = { success: '#059669', warning: '#b45309', error: '#dc2626' };
    // Свежесть — это ещё не порядок. Сверка, закончившаяся расхождением,
    // раньше выглядела здоровым зелёным «сегодня»: сигнал о свежести прятал
    // сам факт недостачи (замечание ВГ, 26.07.2026). Расхождение важнее
    // давности, поэтому оно перекрывает цвет и выносится в подпись.
    const ageInfo = a => {
        const gap = Number(a.last_difference) || 0;
        if (!a.last_checkpoint_seq) return { days: Infinity, label: t('fin_never_reconciled'), cls: 'error', gap: 0 };
        const days = Math.floor((Date.now() - new Date(a.last_checkpoint_at).getTime()) / 86400000);
        const label = days <= 0 ? t('fin_today') : t('fin_days_ago').replace('{n}', days);
        const cls = gap !== 0 ? 'error' : days <= 0 ? 'success' : days <= 3 ? 'warning' : 'error';
        return { days, label, cls, gap };
    };
    real.sort((a, b) => ageInfo(b).days - ageInfo(a).days);   // самые несвежие сверху
    list.innerHTML = real.map(a => {
        const info = ageInfo(a);
        const gapText = info.gap !== 0
            ? ` · ${t('fin_difference').toLowerCase()} ${FinUtils.fmtMoney(info.gap, a.currency_code)}`
            : '';
        return `<a href="reconciliation.html?account=${a.account_id}" class="flex items-center gap-2 py-2 hover:bg-base-200/50 -mx-2 px-2 rounded">
            <span class="inline-block w-2 h-2 rounded-full" style="background:${COLORS[info.cls]}"></span>
            <span class="flex-1">${e(a.name)}</span>
            <span class="text-sm" style="color:${COLORS[info.cls]}">${info.label}${gapText}</span>
        </a>`;
    }).join('');
    card.style.display = '';
}

// Сигналы наверху дашборда: платежи, не разнесённые в учёт (автопроводка),
// и нарушения целостности от ночного сторожа. Если чисто — блок скрыт.
async function loadSignals() {
    const box = document.getElementById('finSignals');
    if (!box) return;
    const [unposted, integrity, курс, безКурса] = await Promise.all([
        Layout.db.from('fin_v_unposted_crm_payments').select('*', { count: 'exact', head: true }),
        Layout.db.from('fin_v_integrity_open').select('check_name, detail, bad_count'),
        FinUtils.staleRateAlert(),
        Layout.db.rpc('fin_get_retreats_without_rate')
    ]);
    const cards = [];
    if (курс) cards.push(курс);
    const ретритыБезКурса = безКурса.data?.ok ? безКурса.data.result : [];
    if (ретритыБезКурса.length) cards.push(retreatRateSignalHtml(ретритыБезКурса));
    const nUnposted = unposted.count || 0;
    if (nUnposted > 0) {
        cards.push(`<a href="inbox.html?tab=unposted" class="flex items-center gap-3 p-3 rounded-lg bg-error/10 border border-error/30 hover:bg-error/15">
            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.8" stroke="currentColor" class="w-5 h-5 text-error shrink-0"><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z"/></svg>
            <span class="text-sm"><span class="font-semibold text-error">${nUnposted}</span> ${t('fin_signal_unposted')}</span>
        </a>`);
    }
    // integrity view может отсутствовать, пока миграция сторожа не применена — тихо игнорируем
    // Сигнал раскрывается: «не сходится (1)» без имён и сумм не позволяет дойти
    // до проблемы, а именно за этим на него и смотрят (ВГ, 08.08).
    for (const a of (integrity.data || [])) {
        cards.push(`<details class="fin-signal" data-check="${e(a.check_name)}">
            <summary class="flex items-center gap-3 p-3 rounded-lg bg-error/10 border border-error/30 cursor-pointer hover:bg-error/15">
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.8" stroke="currentColor" class="w-5 h-5 text-error shrink-0"><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z"/></svg>
                <span class="text-sm flex-1"><span class="font-semibold text-error">${t('fin_signal_integrity')}:</span> ${e(a.detail)} (${a.bad_count})</span>
                <span class="fin-signal-chev"></span>
            </summary>
            <div class="fin-signal-body"><span class="loading loading-spinner loading-xs"></span></div>
        </details>`);
    }
    if (!cards.length) { box.classList.add('hidden'); return; }
    box.innerHTML = `<div class="space-y-2">${cards.join('')}</div>`;
    box.classList.remove('hidden');

    // Расшифровку тянем при раскрытии: на дашборде она нужна не всегда
    box.querySelectorAll('.fin-signal').forEach(d => d.addEventListener('toggle', async () => {
        if (!d.open || d.dataset.loaded) return;
        d.dataset.loaded = '1';
        const body = d.querySelector('.fin-signal-body');
        const { data, error } = await Layout.db.rpc('fin_get_integrity_details', { p_check: d.dataset.check });
        const rows = (!error && data?.ok) ? data.result : [];
        body.innerHTML = rows.length
            ? rows.map(r => `<div class="fin-signal-item">
                    <a class="fin-signal-row" href="${e(r.link)}">
                        <span class="fin-signal-who">${e(r.title)}</span>
                        <span class="fin-signal-where">${e(r.subtitle || '')}</span>
                        <span class="fin-signal-what">${e(r.detail || '')}</span>
                    </a>
                    ${resolveActionsHtml(r.action)}
                </div>`).join('')
            : `<div class="fin-signal-empty">${t('fin_signal_no_details')}</div>`;
        body.querySelectorAll('.fin-signal-act').forEach(b => b.addEventListener('click', onResolveClick));
    }));
}

// У своего ретрита нет своего курса (ВГ, 01.10): деньги в другой валюте
// ждут его, чтобы засчитаться в долг гостя (582), — или ретрит вот-вот начнётся.
// Расшифровка сразу: какой ретрит и сколько денег ждёт.
function retreatRateSignalHtml(rows) {
    const сегодня = DateUtils.parseDate(DateUtils.toISO(new Date()));
    const items = rows.map(r => {
        const даты = `${DateUtils.formatShort(DateUtils.parseDate(r.start_date))} — ${DateUtils.formatShort(DateUtils.parseDate(r.end_date))}`;
        const дней = Math.round((DateUtils.parseDate(r.start_date) - сегодня) / 864e5);
        const что = r.waiting
            ? `ждут курса: ${r.waiting}`
            : дней > 0 ? `начало через ${дней} ${Layout.pluralize(дней, { ru: ['день', 'дня', 'дней'], en: ['day', 'days'], hi: 'दिन' })}, записались ${r.participants}`
            : `идёт, записались ${r.participants}`;
        return `<div class="fin-signal-item">
            <a class="fin-signal-row" href="participants.html?retreat=${e(r.retreat_id)}">
                <span class="fin-signal-who">${e(r.title)}</span>
                <span class="fin-signal-where">${e(даты)}</span>
                <span class="fin-signal-what">${e(что)}</span>
            </a>
        </div>`;
    }).join('');
    return `<details class="fin-signal" data-loaded="1">
        <summary class="flex items-center gap-3 p-3 rounded-lg bg-warning/15 border border-warning/40 cursor-pointer hover:bg-warning/25">
            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.8" stroke="currentColor" class="w-5 h-5 text-warning shrink-0"><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"/></svg>
            <span class="text-sm flex-1"><span class="font-semibold">Нет курса ретрита:</span> ${rows.length} ${Layout.pluralize(rows.length, { ru: ['ретрит', 'ретрита', 'ретритов'], en: ['retreat', 'retreats'], hi: 'रिट्रीट' })} — деньги в другой валюте не засчитываются в долг гостя, пока курс не заведён</span>
            <a href="dictionaries.html?tab=rates" class="btn btn-sm" onclick="event.stopPropagation()">Завести курс</a>
            <span class="fin-signal-chev"></span>
        </summary>
        <div class="fin-signal-body">${items}</div>
    </details>`;
}

// Разбор сигнала «человека нет в учёте» прямо из списка: ВГ проходит 13 строк
// в несколько кликов, а не открывает каждую карточку (ВГ, 03.09).
// Отменившим участие — пометка «оставлено как пожертвование», едущим —
// добор начального остатка. Деньги в обоих случаях уже внутри остатков счетов
// на дату запуска, поэтому проводок ни то ни другое не создаёт.
function resolveActionsHtml(a) {
    if (!a || a.kind !== 'resolve_missing_advance') return '';
    const attrs = act => `data-act="${act}" data-pid="${e(a.participant_id)}" data-rid="${e(a.retreat_id)}"`
        + ` data-who="${e(a.who || '')}" data-amount="${e(a.amount || '')}" data-mode="${e(a.mode || '')}"`;
    // Неполная загрузка: остаток есть, но недобрал — выбора нет, только добор
    if (a.mode === 'topup') {
        return `<div class="fin-signal-acts"><button class="fin-signal-act" ${attrs('advance')}>${t('fin_resolve_topup')}</button></div>`;
    }
    const пожертвование = `<button class="fin-signal-act${a.cancelled ? '' : ' ghost'}" ${attrs('donation')}>${t('fin_resolve_donation')}</button>`;
    const возврат = `<button class="fin-signal-act${a.cancelled ? '' : ' ghost'}" ${attrs('refund')}>${t('fin_resolve_refund')}</button>`;
    const аванс = `<button class="fin-signal-act" ${attrs('advance')}>${t('fin_resolve_advance')}</button>`;
    // Отменившему «Аванс» не годится: он оставил бы деньги на отменённом ретрите.
    // Вместо него — баланс человека без ретрита, в валюте взноса (ВГ, 03.10)
    const наБаланс = `<button class="fin-signal-act" ${attrs('deposit')}>На баланс человека</button>`;
    // Первой идёт та кнопка, которая уместна по статусу сделки
    return `<div class="fin-signal-acts">${a.cancelled ? наБаланс + возврат + пожертвование : аванс + возврат + пожертвование}</div>`;
}

async function onResolveClick(ev) {
    const b = ev.currentTarget;
    if (b.dataset.act === 'deposit') return onDepositClick(b);
    const ключ = b.dataset.act === 'donation' ? 'fin_resolve_donation_confirm'
        : b.dataset.act === 'refund' ? 'fin_resolve_refund_confirm'
        : b.dataset.mode === 'topup' ? 'fin_resolve_topup_confirm'
        : 'fin_resolve_advance_confirm';
    const вопрос = t(ключ).replace('{0}', b.dataset.who).replace('{1}', b.dataset.amount);
    if (!confirm(вопрос)) return;

    let occurred_on = null;
    if (b.dataset.act === 'donation' || b.dataset.act === 'refund') {
        const ввод = prompt(t('fin_resolve_occurred_on_prompt'), FinUtils.todayISO());
        if (ввод === null) return;
        occurred_on = ввод.trim() || null;
    }

    b.disabled = true;
    const { data, error } = await Layout.db.rpc('fin_resolve_missing_advance', {
        payload: {
            request_id: FinUtils.newRequestId(),
            participant_id: b.dataset.pid,
            retreat_id: b.dataset.rid,
            action: b.dataset.act,
            occurred_on
        }
    });
    if (error || !data?.ok) {
        b.disabled = false;
        alert(`${t('fin_resolve_failed')}: ${error?.message || data?.error?.message || ''}`);
        return;
    }
    loadSignals();
}

// Деньги отменившего — на баланс человека: в той валюте, в которой он прислал,
// без пересчёта; с ретрита они уходят целиком
async function onDepositClick(b) {
    if (!confirm(`Оставить деньги ${b.dataset.who} на балансе человека — без ретрита, в той валюте, в которой они пришли (${b.dataset.amount})? Потом их можно зачесть на любой ретрит или вернуть.`)) return;
    b.disabled = true;
    const { data, error } = await Layout.db.rpc('fin_deposit_from_payments', {
        payload: { request_id: FinUtils.newRequestId(), participant_id: b.dataset.pid, retreat_id: b.dataset.rid }
    });
    if (error || !data?.ok) {
        b.disabled = false;
        alert(`${t('fin_resolve_failed')}: ${error?.message || data?.error?.message || ''}`);
        return;
    }
    loadSignals();
    loadDeposits();
}

// ==================== Деньги гостей без ретрита ====================
// Лежат сколько угодно, без подсветки давности (ВГ, 03.10): человек сам решает —
// зачесть на ретрит или вернуть. Здесь видно, у кого что лежит.
async function loadDeposits() {
    const box = document.getElementById('finDeposits');
    if (!box) return;
    const { data, error } = await Layout.db.rpc('fin_get_deposits');
    const rows = (!error && data?.ok) ? data.result : [];
    if (!rows.length) { box.classList.add('hidden'); box.innerHTML = ''; return; }
    const итого = {};
    rows.forEach(r => { итого[r.currency] = (итого[r.currency] || 0) + Number(r.amount); });
    box.innerHTML = `<div class="card bg-base-100"><div class="card-body">
        <div class="flex items-center gap-2 flex-wrap">
            <h2 class="font-semibold">Деньги гостей без ретрита</h2>
            <span class="text-sm opacity-60">${Object.entries(итого).map(([c, v]) => FinUtils.fmtMoney(v, c)).join(' · ')}</span>
        </div>
        <div class="text-xs opacity-60 mb-2">Отменили участие, деньги оставили у нас. Зачесть на ретрит или вернуть — по просьбе человека.</div>
        <div class="divide-y divide-base-200">${rows.map(depositRowHtml).join('')}</div>
    </div></div>`;
    box.classList.remove('hidden');
    box.querySelectorAll('[data-dep-act]').forEach(btn => btn.addEventListener('click', onDepositAction));
}

function depositRowHtml(r) {
    const ретриты = r.retreats.map(x => `<option value="${e(x.id)}">${e(x.name)}</option>`).join('');
    const счета = FinUtils.refs.accounts.filter(a => a.is_active && a.currency_code === r.currency)
        .map(a => `<option value="${e(a.account_id)}">${e(a.name)}</option>`).join('');
    const attrs = `data-pid="${e(r.participant_id)}" data-cur="${e(r.currency)}" data-max="${e(r.amount)}"`;
    return `<div class="py-2" data-dep="${e(r.participant_id)}">
        <div class="flex items-baseline gap-2 flex-wrap">
            <span class="font-medium">${e(r.name)}</span>
            <span class="font-mono">${FinUtils.fmtMoney(r.amount, r.currency)}</span>
            <span class="text-xs opacity-60">${e(r.comment || '')}</span>
        </div>
        <div class="flex items-center gap-2 flex-wrap mt-1">
            <input type="number" step="0.01" min="0" class="input input-bordered input-xs w-28" value="${e(r.amount)}" data-dep-amount>
            ${ретриты
                ? `<select class="select select-bordered select-xs" data-dep-retreat>${ретриты}</select>
                   <button class="btn btn-xs" data-dep-act="apply" ${attrs}>Зачесть</button>`
                : `<span class="text-xs opacity-60">не записан ни на один ретрит — зачесть пока некуда</span>`}
            ${r.source_account_id
                // Деньги лежат там, куда пришли (ВГ, 29.11): возврат — с этого же счёта, без выбора
                ? `<span class="text-xs opacity-60">лежат на: ${e(r.source_account_name)}</span>
                   <input type="hidden" data-dep-account value="${e(r.source_account_id)}" data-name="${e(r.source_account_name)}">
                   <button class="btn btn-xs btn-ghost" data-dep-act="refund" ${attrs}>Вернуть</button>`
                : счета
                ? `<select class="select select-bordered select-xs" data-dep-account>${счета}</select>
                   <button class="btn btn-xs btn-ghost" data-dep-act="refund" ${attrs}>Вернуть</button>`
                : `<span class="text-xs opacity-60">нет счёта в ${e(r.currency)} для возврата</span>`}
        </div>
    </div>`;
}

async function onDepositAction(ev) {
    const b = ev.currentTarget;
    const row = b.closest('[data-dep]');
    const сумма = Number(row.querySelector('[data-dep-amount]').value);
    if (!(сумма > 0) || сумма > Number(b.dataset.max) + 0.005) {
        alert(`Сумма — от 0 до ${FinUtils.fmtMoney(b.dataset.max, b.dataset.cur)}`);
        return;
    }
    const кто = row.querySelector('.font-medium').textContent;
    let rpc, payload;
    if (b.dataset.depAct === 'apply') {
        const sel = row.querySelector('[data-dep-retreat]');
        if (!confirm(`Зачесть ${FinUtils.fmtMoney(сумма, b.dataset.cur)} с баланса ${кто} на «${sel.selectedOptions[0].text}»?`)) return;
        rpc = 'fin_deposit_apply';
        payload = { request_id: FinUtils.newRequestId(), participant_id: b.dataset.pid, retreat_id: sel.value, amount: сумма };
    } else {
        const sel = row.querySelector('[data-dep-account]');
        const счёт = sel.dataset.name || sel.selectedOptions[0].text;
        const дата = prompt(`Вернуть ${FinUtils.fmtMoney(сумма, b.dataset.cur)} ${кто} со счёта «${счёт}». Дата возврата:`, FinUtils.todayISO());
        if (дата === null) return;
        rpc = 'fin_deposit_refund';
        payload = { request_id: FinUtils.newRequestId(), participant_id: b.dataset.pid, account_id: sel.value,
                    amount: сумма, occurred_on: дата.trim() || FinUtils.todayISO() };
    }
    b.disabled = true;
    const res = await FinUtils.rpc(rpc, payload);
    if (!FinUtils.handleResult(res)) { b.disabled = false; return; }
    loadDeposits();
    if (rpc === 'fin_deposit_refund') loadDashboard();
}

// ==================== Решения по авансам (680) ====================
// Менеджер CRM записал, что делать с переплатой уехавшего («сумма → куда»).
// Финансист проверяет, при необходимости правит сумму/ретрит и проводит строку кнопкой
const РЕШЕНИЯ = {
    donate: 'Пожертвовать',
    deposit: 'Оставить на балансе гостя (без ретрита)',
    retreat: 'Перенести на ретрит',
    refund: 'Вернуть деньгами'
};
let advDecisions = [];
let advRetreats = [];

async function loadAdvanceDecisions() {
    const box = document.getElementById('finAdvanceDecisions');
    if (!box) return;
    const [{ data, error }, { data: rts }] = await Promise.all([
        Layout.db.from('crm_advance_decisions')
            .select('id, deal_id, participant_id, retreat_id, currency, amount, lines, note, created_at, person:participant_id(spiritual_name, first_name, last_name), retreat:retreat_id(name_ru, name_en), manager:created_by(spiritual_name, first_name)')
            .order('created_at', { ascending: false }),
        Layout.db.from('retreats').select('id, name_ru, name_en, start_date')
            .gte('end_date', FinUtils.todayISO()).eq('is_system', false).order('start_date')
    ]);
    if (error) { console.warn('crm_advance_decisions', error); return; }
    advRetreats = rts || [];
    // по сделке действует последнее решение; ждут — строки без отметки «проведено»
    const seen = new Set();
    advDecisions = (data || []).filter(d => !seen.has(d.deal_id) && seen.add(d.deal_id))
        .filter(d => (d.lines || []).some(l => !l.done_at));
    if (!advDecisions.length) { box.classList.add('hidden'); box.innerHTML = ''; return; }
    const admin = window.hasPermission?.('fin_admin');
    box.innerHTML = `<div class="card bg-base-100 border-2" style="border-color:#16a34a"><div class="card-body">
        <div class="flex items-center gap-2 flex-wrap">
            <h2 class="font-semibold" style="color:#15803d">Авансы: решения менеджеров ждут проводки</h2>
            <span class="badge border-0 text-white" style="background:#16a34a">${advDecisions.length}</span>
        </div>
        <div class="text-xs opacity-60 mb-2">Человек уехал с переплатой, менеджер выяснил, что с ней делать. Проверьте сумму и ретрит — при ошибке поправьте — и нажмите «Провести».</div>
        <div class="divide-y divide-base-200">${advDecisions.map(d => advDecisionHtml(d, admin)).join('')}</div>
    </div></div>`;
    box.classList.remove('hidden');
    box.querySelectorAll('[data-adv-act]').forEach(btn => btn.addEventListener('click', onAdvanceAction));
}

function advDecisionHtml(d, admin) {
    const p = d.person || {};
    const имя = p.spiritual_name || `${p.first_name || ''} ${p.last_name || ''}`.trim();
    const ссылка = `participants.html?retreat=${encodeURIComponent(d.retreat_id)}&open=${encodeURIComponent(d.participant_id)}`;
    const менеджер = d.manager ? (d.manager.spiritual_name || d.manager.first_name || '') : '';
    return `<div class="py-2">
        <div class="flex items-baseline gap-2 flex-wrap">
            <a class="font-medium link" href="${ссылка}">${e(имя)}</a>
            <span class="text-sm opacity-60">${e(Layout.getName(d.retreat) || '')}</span>
            <span class="font-mono">аванс ${FinUtils.fmtMoney(d.amount, d.currency)}</span>
            <span class="text-xs opacity-60">${DateUtils.formatShort(new Date(d.created_at))}${менеджер ? ' · ' + e(менеджер) : ''}</span>
        </div>
        ${d.note ? `<div class="text-xs opacity-70 whitespace-pre-line">${e(d.note)}</div>` : ''}
        <div class="mt-1 space-y-1">${(d.lines || []).map(l => advLineHtml(d, l, admin)).join('')}</div>
    </div>`;
}

function advLineHtml(d, l, admin) {
    const attrs = `data-dec="${e(d.id)}" data-op="${e(l.op_id)}"`;
    if (l.done_at) {
        return `<div class="text-sm opacity-60">✓ ${e(РЕШЕНИЯ[l.action] || l.action)} — ${FinUtils.fmtMoney(l.amount, d.currency)}, проведено</div>`;
    }
    let куда = '';
    if (l.action === 'retreat' || l.action === 'deposit') {
        куда = `<select class="select select-bordered select-xs" data-adv-to>
            <option value="" ${l.action === 'deposit' ? 'selected' : ''}>на баланс гостя (без ретрита)</option>
            ${advRetreats.filter(r => r.id !== d.retreat_id).map(r => `<option value="${e(r.id)}" ${r.id === l.retreat_id ? 'selected' : ''}>${e(Layout.getName(r))}</option>`).join('')}
        </select>`;
    } else if (l.action === 'refund') {
        const счета = FinUtils.refs.accounts.filter(a => a.is_active && a.currency_code === d.currency)
            .map(a => `<option value="${e(a.account_id)}">${e(a.name)}</option>`).join('');
        куда = счета ? `<select class="select select-bordered select-xs" data-adv-account>${счета}</select>`
            : `<span class="text-xs text-warning">нет счёта в ${e(d.currency)} — верните из карточки участника</span>`;
    }
    return `<div class="flex items-center gap-2 flex-wrap text-sm" data-adv-line>
        <span class="min-w-40">${e(РЕШЕНИЯ[l.action] || l.action)}</span>
        <input type="number" step="0.01" min="0.01" class="input input-bordered input-xs w-28" value="${e(l.amount)}" data-adv-amount ${admin ? '' : 'disabled'}>
        <span class="text-xs opacity-60">${e(d.currency)}</span>
        ${admin ? куда : ''}
        ${admin ? `<button class="btn btn-xs btn-success text-white" data-adv-act="run" data-action="${e(l.action)}" ${attrs}>Провести</button>
                   <button class="btn btn-xs btn-ghost" data-adv-act="done" ${attrs} title="Уже проведено вручную — убрать из списка">уже сделано</button>` : ''}
    </div>`;
}

// Пожертвование из переплаты — как «Оставить пожертвованием» в карточке участника:
// компенсирующее начисление по блокам, где переплата (общий аванс — к первому блоку с начислением)
async function donateAdvance(d, b, сумма, opId) {
    const BLOCKS = ['org_fee', 'accommodation', 'meals', 'extra'];
    const авансы = BLOCKS.map(k => ({ k, v: -(Number(b?.blocks?.[k]?.balance) || 0) })).filter(x => x.v > 0.005);
    const общий = Number(b?.general_advance) || 0;
    if (общий > 0.005) авансы.push({ k: BLOCKS.find(k => Number(b?.blocks?.[k]?.charged) > 0) || 'org_fee', v: общий });
    const rows = [];
    let остаток = сумма;
    for (const { k, v } of авансы) {
        if (остаток <= 0.005) break;
        const часть = Math.round(Math.min(v, остаток) * 100) / 100;
        rows.push({
            id: rows.length ? FinUtils.newRequestId() : opId,
            participant_id: d.participant_id, retreat_id: d.retreat_id, kind: k,
            description: Layout.t('fin_donation_excess'), quantity: 1, unit_price: часть,
            discount_amount: null, discount_reason: null, agreed_with: null,
            creation_reason: `Излишек оставлен как пожертвование${d.currency !== (b?.currency || 'INR') ? ` (заплачено в ${d.currency}: ${FinUtils.fmtMoney(d.amount, d.currency)})` : ''} — решение менеджера CRM${d.note ? ': ' + d.note : ''}`
        });
        остаток -= часть;
    }
    if (остаток > 0.5) return { ok: false, error: { message: `Аванса меньше, чем нужно пожертвовать: не хватает ${FinUtils.fmtMoney(остаток, b?.currency || 'INR')}` } };
    return await FinUtils.rpc('fin_create_charge', { rows });
}

async function onAdvanceAction(ev) {
    const b = ev.currentTarget;
    const d = advDecisions.find(x => x.id === b.dataset.dec);
    const l = d?.lines.find(x => x.op_id === b.dataset.op);
    if (!d || !l) return;
    const row = b.closest('[data-adv-line]');
    const p = d.person || {};
    const кто = p.spiritual_name || `${p.first_name || ''} ${p.last_name || ''}`.trim();
    if (b.dataset.advAct === 'done') {
        if (!confirm(`Отметить «${РЕШЕНИЯ[l.action]}» у ${кто} проведённым, ничего не проводя?`)) return;
    } else {
        const сумма = Number(row.querySelector('[data-adv-amount]').value);
        if (!(сумма > 0)) { alert('Укажите сумму'); return; }
        // Решение — в валюте платежа (681), журнал ретрита может вестись в другой (Сева — в ₹):
        // с ретрита списываем пропорционально, последнюю строку — весь остаток, чтобы не висели копейки
        const { data: bal } = await Layout.db.rpc('fin_get_participant_balance', { p_participant: d.participant_id, p_retreat: d.retreat_id });
        const журналВал = bal?.currency || 'INR';
        const аванс = Math.max(-(Number(bal?.net) || 0), 0);
        const ждут = d.lines.filter(x => !x.done_at);
        const решеноВсего = ждут.reduce((a, x) => a + Number(x.amount), 0);
        let изЖурнала = сумма;
        if (журналВал !== d.currency) {
            изЖурнала = ждут.length === 1 && Math.abs(сумма - решеноВсего) < 0.005
                ? аванс : Math.round(сумма * (аванс / решеноВсего) * 100) / 100;
        }
        let res;
        if (l.action === 'donate') {
            if (!confirm(`${кто}: оставить ${FinUtils.fmtMoney(сумма, d.currency)} пожертвованием?`)) return;
            b.disabled = true;
            res = await donateAdvance(d, bal, изЖурнала, l.op_id);
        } else if (l.action === 'refund') {
            const sel = row.querySelector('[data-adv-account]');
            if (!sel) return;
            const дата = prompt(`Вернуть ${FinUtils.fmtMoney(сумма, d.currency)} ${кто} со счёта «${sel.selectedOptions[0].text}». Дата возврата:`, FinUtils.todayISO());
            if (дата === null) return;
            b.disabled = true;
            if (журналВал !== d.currency) {
                // Валюта платежа ≠ валюте журнала (Сева — ₹): возврат через баланс гостя —
                // перенос в валюте платежа, затем возврат с баланса без пересчёта по курсу
                res = await FinUtils.rpc('fin_advance_move', {
                    request_id: l.op_id, participant_id: d.participant_id, from_retreat_id: d.retreat_id,
                    to_retreat_id: null, amount: изЖурнала, in_amount: сумма, in_currency: d.currency
                });
                if (res?.ok) res = await FinUtils.rpc('fin_deposit_refund', {
                    request_id: 'f' + l.op_id.slice(1), participant_id: d.participant_id,
                    account_id: sel.value, amount: сумма, occurred_on: дата.trim() || FinUtils.todayISO()
                });
            } else res = await FinUtils.rpc('fin_refund_advance', {
                request_id: l.op_id, participant_id: d.participant_id, retreat_id: d.retreat_id,
                account_id: sel.value, amount: сумма, occurred_on: дата.trim() || FinUtils.todayISO(),
                reason: `Возврат аванса — решение менеджера CRM${d.note ? ': ' + d.note : ''}`, payment_channel: 'cash'
            });
        } else {
            const sel = row.querySelector('[data-adv-to]');
            const куда = sel.value ? `на «${sel.selectedOptions[0].text}»` : 'на баланс гостя (без ретрита)';
            if (!confirm(`${кто}: перенести ${FinUtils.fmtMoney(сумма, d.currency)} ${куда}?`)) return;
            b.disabled = true;
            res = await FinUtils.rpc('fin_advance_move', {
                request_id: l.op_id, participant_id: d.participant_id, from_retreat_id: d.retreat_id,
                to_retreat_id: sel.value || null, amount: изЖурнала,
                // получатель — в валюте, в которой человек платил
                ...(журналВал !== d.currency ? { in_amount: сумма, in_currency: d.currency } : {})
            });
        }
        if (!FinUtils.handleResult(res)) { b.disabled = false; return; }
    }
    b.disabled = true;
    const { data: r2, error } = await Layout.db.rpc('fin_advance_decision_line_done', { p_decision: d.id, p_op: l.op_id });
    if (error || !r2?.ok) alert(`Проведено, но отметка не записалась: ${error?.message || r2?.error?.message || ''}`);
    loadAdvanceDecisions();
    loadDeposits();
    if (l.action === 'refund') loadDashboard();
}

async function init() {
    await Layout.init({ module: 'finance', menuId: 'fin_main', itemId: 'fin_main' });
    ShopTreasurerBanner.show('shopHandoverBanner');
    await loadDashboard();
    loadSignals();
    loadAdvanceDecisions();
    loadDeposits();
}

init();
})();
