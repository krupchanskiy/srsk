// Главная финансов (ВГ 02.01.2027): сколько всего, где лежит, кому и от кого, что пора сверить, месяц по департаментам.
// Расчёт месяцев и предоплат — fin_home() (1025), остатки — fin_v_account_balances, месяц — fin_itogi_month_rows.
window.FinHome = (function () {
'use strict';

// Тексты по-русски прямо в коде, переводы — fin-home-i18n.js, {0} — подстановка
const LANG = localStorage.getItem('srsk_lang') || 'ru';
const T = (s, ...a) => (LANG !== 'ru' && window.FinHomeTexts?.[s]?.[LANG === 'hi' ? 1 : 0] || s).replace(/\{(\d)\}/g, (m, i) => a[i]);
const e = s => Layout.escapeHtml(s == null ? '' : String(s));
const $ = id => document.getElementById(id);

const CUR = ['INR', 'RUB', 'USD', 'EUR'];
const SIGN = { INR: '₹', RUB: '₽', USD: '$', EUR: '€' };
const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const UTILITIES = ['Электричество', 'Вода', 'Насос', 'Интернет'];
// Через сколько дней пора сверять: касса — примерно раз в неделю, счета — раз в месяц
const FRESH = { cash: 10, other: 35 };

const num = v => {
    v = Math.round(v * 100) / 100;
    const [a, b] = Math.abs(v).toFixed(2).split('.');
    return (v < 0 ? '−' : '') + a.replace(/\B(?=(\d{3})+$)/g, '\u00a0') + (b === '00' ? '' : ',' + b);
};
const rs = v => num(Math.round(v)) + '\u00a0₹';
const plus = v => (Math.round(v) > 0 ? '+' : '') + rs(v);
const shortName = s => s.replace(/\s*\([₹₽$€]\)\s*$/, '');
const daysN = n => Layout.pluralize(n, { ru: ['день', 'дня', 'дней'], en: ['day', 'days'], hi: 'दिन' });
const dayText = d => d.toLocaleDateString(LANG === 'hi' ? 'hi-IN' : LANG === 'en' ? 'en-GB' : 'ru-RU', { day: 'numeric', month: 'long' });

let rates = {}, groups = [], open = new Set();

const inr = m => Object.entries(m).reduce((s, [c, v]) => s + v * (rates[c] || 0), 0);
const add = list => list.reduce((s, m) => { for (const [c, v] of Object.entries(m)) s[c] = (s[c] || 0) + v; return s; }, {});
const native = m => CUR.filter(c => Math.abs(m[c] || 0) > 0.004).map(c => num(m[c]) + '\u00a0' + (SIGN[c] || c)).join(', ');

// ==================== данные ====================
async function loadRates() {
    const { data } = await Layout.db.from('fin_v_exchange_rates').select('from_currency, rate, effective_date')
        .is('object_id', null).lte('effective_date', FinUtils.todayISO()).order('effective_date');
    rates = { INR: 1 };
    let last = '';
    (data || []).forEach(r => { rates[r.from_currency] = Number(r.rate); last = r.effective_date; });
    return last;
}

const daysSince = a => a.last_checkpoint_at ? Math.floor((Date.now() - new Date(a.last_checkpoint_at)) / 864e5) : Infinity;
const isCash = a => a.group_name === 'Касса';
const isLate = a => daysSince(a) > (isCash(a) ? FRESH.cash : FRESH.other) || Number(a.last_difference);

function realKind(a) {
    if (isCash(a)) return 'cash';
    if (a.group_name === 'PayPal') return 'paypal';
    return a.group_name === 'Банк' || /ИП/.test(a.name) ? 'ip' : 'other';
}

// Строка раскрытия: один счёт или все валюты одного ответственного
function line(accs, extra = '', late = false) {
    const a = accs[0], dept = accs.length > 1 && home.depts[a.department_id];
    return {
        name: shortName(a.name), sums: add(accs.map(x => ({ [x.currency_code]: Number(x.balance) }))), extra, late,
        href: dept ? 'dds.html?scope=' + encodeURIComponent(dept) : 'dds.html?account=' + a.account_id
    };
}
const byHolder = list => {
    const g = {};
    list.forEach(a => { (g[a.department_id || a.account_id] ||= []).push(a); });
    return Object.values(g).map(x => line(x)).sort((a, b) => Math.abs(inr(b.sums)) - Math.abs(inr(a.sums)));
};
const realLine = a => {
    const l = line([a], a.last_checkpoint_at ? T('сверено {0}', dayText(new Date(a.last_checkpoint_at))) : T('ни разу не сверяли'), isLate(a));
    if (isCash(a) || a.group_name === 'PayPal') l.name = `${l.name}, ${SIGN[a.currency_code] || a.currency_code}`;
    return l;
};

let home = { months: [], prepaid: {}, depts: {} };

function buildGroups(accounts, debtors) {
    const live = accounts.filter(a => Math.abs(a.balance) > 0.004);
    const real = k => live.filter(a => a.kind === 'real' && realKind(a) === k)
        .map(realLine).sort((a, b) => inr(b.sums) - inr(a.sums));
    const cash = real('cash'), ip = real('ip'), paypal = real('paypal'), other = real('other');
    const hands = byHolder(live.filter(a => a.kind === 'custodial' && a.balance > 0));
    const owe = byHolder(live.filter(a => a.kind === 'custodial' && a.balance < 0));
    return [
        { id: 'cash', name: T('Наличные в кассе'), lines: cash },
        { id: 'ip', name: T('Счёт и карты ИП'), lines: ip },
        { id: 'paypal', name: 'PayPal', lines: paypal },
        { id: 'other', name: T('Другие счета'), lines: other },
        { id: 'hands', name: T('На руках'), lines: hands },
        { id: 'lent', name: T('Дали в долг'), lines: debtors },
        { id: 'owe', name: T('ШРСК должен'), lines: owe }
    ].filter(g => g.lines.length);
}

async function loadDebtors() {
    const { data } = await Layout.db.rpc('fin_debtors');
    const by = {};
    (data || []).forEach(r => {
        const p = by[r.person_id] ||= { name: r.person_name || T('Не указано'), sums: {}, extra: '', href: 'accounts.html?tab=debtors' };
        p.sums[r.currency_code] = (p.sums[r.currency_code] || 0) + Number(r.amount);
    });
    return Object.values(by).filter(p => Object.values(p.sums).some(v => Math.abs(v) > 0.004));
}

// ==================== рисунок ====================
const cells = m => CUR.map(c => `<span>${Math.abs(m[c] || 0) > 0.004 ? num(m[c]) + '\u00a0' + SIGN[c] : ''}</span>`).join('')
    + `<span class="tt">${foreign(m) ? '≈ ' : ''}${rs(inr(m))}</span>`;
const nat = m => `<span class="nat">${native(m)}</span>`;

// Значки карточек (Heroicons)
const IC = { cash:'M2.25 18.75a60 60 0 0 1 15.8 2.1c.72.2 1.45-.34 1.45-1.1V18.75M3.75 4.5v.75A.75.75 0 0 1 3 6h-.75m0 0v-.38c0-.62.5-1.12 1.13-1.12H20.25M2.25 6v9m18-10.5v.75c0 .41.34.75.75.75h.75m-1.5-1.5h.38c.62 0 1.12.5 1.12 1.13v9.75c0 .62-.5 1.12-1.13 1.12h-.37m1.5-1.5H21a.75.75 0 0 0-.75.75v.75m0 0H3.75m0 0h-.38a1.13 1.13 0 0 1-1.12-1.13V15m1.5 1.5v-.75A.75.75 0 0 0 3 15h-.75M15 10.5a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
 ip:'M2.25 8.25h19.5M2.25 9h19.5m-16.5 5.25h6m-6 2.25h3m-3.75 3h15a2.25 2.25 0 0 0 2.25-2.25V6.75A2.25 2.25 0 0 0 19.5 4.5h-15a2.25 2.25 0 0 0-2.25 2.25v10.5A2.25 2.25 0 0 0 4.5 19.5Z',
 paypal:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0 0c2.5 0 4.5-4 4.5-9S14.5 3 12 3 7.5 7 7.5 12s2 9 4.5 9ZM3.3 9h17.4M3.3 15h17.4',
 hands:'M15 19.13a9.38 9.38 0 0 0 2.63.37 9.34 9.34 0 0 0 4.12-.95 4.13 4.13 0 0 0-7.53-2.5M15 19.13v-.01c0-1.11-.29-2.16-.79-3.07M15 19.13v.1A12.32 12.32 0 0 1 8.62 21c-2.33 0-4.51-.65-6.37-1.77v-.1a6.38 6.38 0 0 1 11.96-3.07M12 6.38a3.38 3.38 0 1 1-6.75 0 3.38 3.38 0 0 1 6.75 0Zm8.25 2.25a2.63 2.63 0 1 1-5.25 0 2.63 2.63 0 0 1 5.25 0Z',
 lent:'M4.5 19.5l15-15m0 0H8.25m11.25 0v11.25', owe:'M19.5 4.5l-15 15m0 0h11.25m-11.25 0V8.25', other:'M4 6h16M4 12h16M4 18h16' };
const ico = g => `<i class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="${IC[g.id]}"/></svg></i>`;
// Под суммой: когда сверяли, а если у счетов по-разному или это люди — кто именно
const hint = g => {
    const x = new Set(g.lines.map(l => l.extra)), n = g.lines.map(l => l.name);
    return x.size === 1 && g.lines[0].extra || n.slice(0, 3).join(', ') + (n.length > 3 ? ' ' + T('и ещё {0}', n.length - 3) : '');
};
// Открыто больше одной — кнопка уже сворачивает
const allOpen = () => open.size > 1 || open.size === groups.length;
const foreign = m => CUR.slice(1).some(c => m[c]);

// Открытые карточки — на всю ширину и наверху, закрытые опускаются под них (ВГ 02.01.2027)
function drawTable() {
    const sum = g => add(g.lines.map(l => l.sums)), all = add(groups.map(sum));
    const max = Math.max(...groups.map(g => Math.abs(inr(sum(g)))), 1);
    $('fhTable').innerHTML = `<div class="tiles">${groups.map(g => {
        const on = open.has(g.id), m = sum(g), v = inr(m);
        return `<div class="card k-${g.id} ${on ? 'on' : ''}"><button type="button" class="tile" data-g="${g.id}" aria-expanded="${on}">
            <span class="nm">${ico(g)}<b>${e(g.name)}</b></span>
            <span class="big">${foreign(m) ? '<small>≈</small> ' : ''}${rs(v)}</span>
            ${foreign(m) ? `<span class="cur">${native(m)}</span>` : ''}<span class="s">${e(hint(g))}</span>
            <i class="bar"><i style="width:${Math.max(Math.abs(v) / max * 100, 1)}%"></i></i></button>${on
            ? `<div class="g h"><span></span><span>${T('Рупии')}</span><span>${T('Рубли')}</span><span>${T('Доллары')}</span><span>${T('Евро')}</span><span>${T('Пересчёт в рупии')}</span></div>
            <div class="in">${g.lines.map(l => `<a class="g" href="${e(l.href)}"><span>${e(l.name)}${l.extra ? `<br><span class="s ${l.late ? 'late' : ''}">${e(l.extra)}</span>` : ''}${foreign(l.sums) ? nat(l.sums) : ''}</span>${cells(l.sums)}</a>`).join('')}</div>` : ''}</div>`;
    }).join('')}</div><div class="allcur"><span>${T('Итого по валютам')}</span>${CUR.filter(c => Math.abs(all[c] || 0) > 0.004).map(c => `<b>${num(all[c])} ${SIGN[c]}</b>`).join('')}</div>`;
    $('fhAll').textContent = allOpen() ? T('Свернуть всё') : T('Раскрыть всё');
}

function heroHtml(rateDate) {
    const total = inr(add(groups.flatMap(g => g.lines.map(l => l.sums))));
    const months = home.months.map(x => [T(MONTHS[DateUtils.parseDate(x.m).getMonth()]), inr(x.s || {})]).concat([[T('Сейчас'), total]]);
    const max = Math.max(...months.map(m => m[1]), 1), pre = inr(home.prepaid);
    const noRate = [...new Set(groups.flatMap(g => g.lines.flatMap(l => Object.keys(l.sums))))].filter(c => !rates[c]);
    const rateText = ['USD', 'EUR', 'RUB'].filter(c => rates[c]).map(c => `1\u00a0${SIGN[c]}\u00a0=\u00a0${num(rates[c])}\u00a0₹`).join(', ');
    return `<section class="box sumbox"><div>
            <div class="s">${T('Все деньги ШРСК в рупиях')}</div><div class="sum">${rs(total)}</div>
            <a class="s" href="dictionaries.html?tab=rates">${rateDate ? T('По курсу от {0}', dayText(DateUtils.parseDate(rateDate))) + ': ' + rateText : ''}</a>
            ${noRate.length ? `<div class="late">⚠ ${T('Нет курса, в итог не вошло')}: ${noRate.map(e).join(', ')}</div>` : ''}
            ${Math.round(pre) ? `<a class="fact" href="participants.html"><span>${T('Из них предоплаты за будущие события')}</span><b>${rs(pre)}</b></a>` : ''}</div>
        <div><h2>${T('Сколько было на конец месяца')}</h2><div class="s">${T('Всё в рупиях, по сегодняшнему курсу')}</div>
            <div class="mon">${months.map(([n, v], i) => { const now = i === months.length - 1; return `<span>${n}</span><span><i class="${now ? 'now' : ''}" style="width:${Math.max(v / max * 100, 0)}%"></i></span><span>${now ? `<b>${rs(v)}</b>` : rs(v)}</span>`; }).join('')}</div></div></section>`;
}

// Сверка: счета одного вида с одной давностью — одной строкой; давние сверху
function reconcileHtml(accounts) {
    const real = accounts.filter(a => a.kind === 'real' && Math.abs(a.balance) > 0.004);
    if (!real.length) return '';
    const by = {};
    real.forEach(a => {
        const d = daysSince(a), gap = Number(a.last_difference) || 0;
        const k = gap ? a.account_id : `${realKind(a)}|${d}`;
        (by[k] ||= { d, gap, cur: a.currency_code, late: isLate(a), list: [] }).list.push(a);
    });
    const rows = Object.values(by).sort((a, b) => !!b.late - !!a.late || b.d - a.d);
    const late = real.filter(isLate).length;
    return `<div class="box"><div class="top"><h2>${late ? T('Пора сверить') : T('Сверка счетов')}</h2>${late ? `<span class="n">${late}</span>` : ''}</div>${rows.map(r => {
        const names = [...new Set(r.list.map(a => shortName(a.name)))];
        const signs = names.length < r.list.length || r.list.every(a => isCash(a) || a.group_name === 'PayPal') ? ': ' + r.list.map(a => SIGN[a.currency_code] || a.currency_code).join(', ') : '';
        const when = r.d === Infinity ? T('ни разу не сверяли') : r.d <= 0 ? T('сегодня') : T('{0} назад', daysN(r.d));
        return `<div class="it"><span><b>${e(names.join(', '))}${signs}</b><span class="s ${r.late ? 'late' : ''}">${when}${r.gap ? `, ${T('расхождение')} ${num(r.gap)} ${SIGN[r.cur] || e(r.cur)}` : ''}</span></span>${
            r.late ? `<a class="go" href="reconciliation.html?account=${r.list[0].account_id}">${T('Сверить')}</a>` : `<span class="ok">${T('В порядке')}</span>`}</div>`;
    }).join('')}</div>`;
}

async function inboxHtml() {
    const head = t => Layout.db.from(t).select('*', { count: 'exact', head: true }).then(r => r.count || 0);
    const ops = s => Layout.db.from('fin_v_operations').select('operation_id', { count: 'exact', head: true }).eq('approval', s).then(r => r.count || 0);
    const [pending, disputed, chats, unposted] = await Promise.all([ops('pending'), ops('disputed'), head('fin_v_chat_drafts'), head('fin_v_unposted_crm_payments')]);
    // Ведём сразу туда, где что-то есть
    const parts = [[pending, T('не проверено'), ''], [chats, T('из чатов'), '?tab=chat_drafts'], [unposted, T('платежи из CRM'), '?tab=unposted'], [disputed, T('оспорено'), '?tab=disputed']].filter(p => p[0]);
    const n = parts.reduce((s, p) => s + p[0], 0);
    return `<a class="box row" href="inbox.html${parts[0]?.[2] || ''}"><span><h2>${T('Входящие')}</h2>${n ? `<span class="s">${parts.map(p => `${p[1]}: ${p[0]}`).join(', ')}</span>` : ''}</span>${n ? `<span class="n">${n}</span>` : `<span class="ok">${T('Всё разобрано')}</span>`}</a>`;
}

// Вопросы о людях, а не о деньгах: их ведёт менеджер CRM, здесь — спокойная справка (ВГ 02.01.2027)
const STATE = { open: 'У менеджера в работе', answered: 'Менеджер ответил', closed: 'Задача закрыта без ответа', none: 'Сделки нет, задачу поставить не на кого' };
async function crmHtml() {
    const [{ data: logins }, { data: drift }] = await Promise.all([
        Layout.db.rpc('fin_shared_logins'), Layout.db.rpc('fin_get_integrity_details', { p_check: 'registration_dates_drift' })]);
    const L = logins || [], D = drift?.ok ? drift.result : [];
    if (!L.length && !D.length) return '';
    return `<details class="box calm"><summary><b>${T('Карточки людей уточняет CRM')}: ${L.length + D.length}</b><span class="s">${T('На деньги не влияет')}</span></summary>${
        L.length ? `<p class="s">${T('На один вход в портал записаны разные люди. Решение: в карточке человека, «Возможно, одно лицо».')}</p>` : ''}${
        L.map(x => `<a class="it" href="../vaishnavas/person.html?id=${e(x.person)}"><span><b>${e(x.names)}</b><span class="s ${x.state === 'open' ? '' : 'late'}">${T(STATE[x.state])}${x.answer ? `: ${e(x.answer)}` : ''}</span></span></a>`).join('')}${
        D.length ? `<p class="s">${T('Даты в регистрации разошлись со сделкой')}</p>` : ''}${
        D.map(x => `<a class="it" href="${e(x.link)}"><span><b>${e(x.title)}</b><span class="s">${e(x.detail || '')}</span></span></a>`).join('')}</details>`;
}

// Прошлый месяц по департаментам — те же строки, что в «Итогах»; видят только суперпользователи
async function monthHtml() {
    if (!window.currentUser?.is_superuser) return '';
    const now = new Date(), d = new Date(now.getFullYear(), now.getMonth() - 1, 1), m = DateUtils.toISO(d);
    const { data, error } = await Layout.db.rpc('fin_itogi_month_rows', { p_month: m });
    if (error || !data?.length) return '';
    const depts = new Set(Object.values(home.depts)), by = {}, rest = T('Ретриты, пожертвования, общие траты');
    data.forEach(r => {
        const own = depts.has(r.dept), x = by[own ? r.dept : ''] ||= { name: own ? r.dept : rest, own, in: 0, out: 0 };
        x[r.side === 'in' ? 'in' : 'out'] += Number(r.amount) || 0;
    });
    const list = Object.values(by).filter(x => Math.round(x.in) || Math.round(x.out))
        .sort((a, b) => b.own - a.own || !!Math.round(b.in) - !!Math.round(a.in) || (b.in - b.out) - (a.in - a.out));
    const ti = list.reduce((s, x) => s + x.in, 0), to = list.reduce((s, x) => s + x.out, 0);
    const gaps = UTILITIES.filter(u => !data.some(r => r.grp === u));
    const cls = v => Math.round(v) > 0 ? 'plus' : '';
    return `<details class="box fold dep"><summary><span><b>${T('{0} по департаментам', T(MONTHS[d.getMonth()]))}</b><br><span class="s">${T('Приход {0}, расход {1}, без предоплат за будущие ретриты', rs(ti), rs(to))}</span></span><span class="res ${cls(ti - to)}">${plus(ti - to)}</span></summary>
        <div class="in"><div class="q"><span></span><span>${T('Приход')}</span><span>${T('Расход')}</span><span>${T('Итог')}</span></div>${list.map(x => `<a class="q" href="itogi.html?month=${m}&${x.own ? 'tab=dept&dept=' + encodeURIComponent(x.name) : 'tab=month'}"><span>${e(x.name)}<small>${Math.round(x.in) ? `${T('приход')} ${rs(x.in)}, ` : ''}${T('расход')} ${rs(x.out)}</small>${x.name === 'Кухня' ? `<em>${T('питание в цене ретрита стоит в «Ретритах»')}</em>` : ''}</span><span>${Math.round(x.in) ? num(Math.round(x.in)) : ''}</span><span>${num(Math.round(x.out))}</span><span class="${cls(x.in - x.out)}">${plus(x.in - x.out)}</span></a>`).join('')}</div>
        ${gaps.length ? `<p class="s">⚠ ${T('Ещё нет данных')}: ${gaps.map(g => T(g).toLowerCase()).join(', ')}</p>` : ''}</details>`;
}

// Чужие деньги: в деньги ШРСК не входят, видят только суперпользователи
async function safeHtml() {
    if (!window.currentUser?.is_superuser) return '';
    const { data } = await Layout.db.from('fin_v_safekeeping').select('owner_name, currency_code, balance').neq('balance', 0).order('owner_name');
    if (!data?.length) return '';
    const by = {};
    data.forEach(r => { const o = by[r.owner_name] ||= {}; o[r.currency_code] = (o[r.currency_code] || 0) + Number(r.balance); });
    return `<details class="box fold"><summary><span><b>${T('На хранении, чужие деньги')}</b><br><span class="s">${T('В деньги ШРСК не входят')}</span></span><span>${native(add(Object.values(by)))}</span></summary>${
        Object.entries(by).map(([n, m]) => `<a class="it" href="accounts.html?tab=safekeeping"><span>${e(n)}</span><span>${native(m)}</span></a>`).join('')}</details>`;
}

// ==================== показ ====================
async function draw(id) {
    const box = $(id), all = window.currentUser?.is_superuser || window.hasPermission?.('fin_admin') || window.hasPermission?.('fin_observer');
    if (FinUtils.refs.loaded) await FinUtils.reloadAccounts(); else await FinUtils.loadRefs();
    const [rateDate, h, debtors] = await Promise.all([loadRates(),
        all ? Layout.db.rpc('fin_home') : { data: null }, all ? loadDebtors() : []]);
    if (h.error) { Layout.handleError(h.error, 'Главная'); return; }
    if (h.data) home = h.data;
    // доступа к общей картине нет — только свои счета, без итога ШРСК
    const accounts = FinUtils.refs.accounts.map(a => ({ ...a, balance: Number(a.balance) }));
    groups = buildGroups(accounts, debtors);
    const below = accounts.filter(a => a.kind === 'real' && a.balance < -0.004);

    box.innerHTML = `${below.map(a => `<a class="box red" href="dds.html?account=${a.account_id}">${T('Счёт ушёл в минус')}: <b>${e(a.name)}, ${num(a.balance)}</b>. ${T('Так не бывает, проверьте операции')}</a>`).join('')}
        ${h.data ? heroHtml(rateDate) : ''}
        <div class="cols"><section><div class="box"><div class="hd"><h2>${h.data ? T('Где эти деньги') : T('Деньги на ваших счетах')}</h2><button type="button" id="fhAll"></button></div><div id="fhTable"></div></div>
            <div id="fhMonth"></div><div id="fhSafe"></div></section>
        <aside>${reconcileHtml(accounts)}<div id="fhInbox"></div><div id="fhCrm"></div></aside></div>`;
    drawTable();
    $('fhTable').onclick = ev => {
        const g = ev.target.closest('[data-g]')?.dataset.g;
        if (!g) return;
        open.has(g) ? open.delete(g) : open.add(g);   // можно открыть несколько и сравнить
        drawTable();
        const b = box.querySelector(`[data-g="${g}"]`);
        b.focus({ preventScroll: true });
        b.scrollIntoView({ block: 'nearest' });
    };
    $('fhAll').onclick = () => { open = allOpen() ? new Set() : new Set(groups.map(g => g.id)); drawTable(); };
    const put = (slot, p) => p.then(html => { $(slot).innerHTML = html; }).catch(err => console.warn(slot, err));
    if (all) { put('fhInbox', inboxHtml()); put('fhCrm', crmHtml()); put('fhMonth', monthHtml()); put('fhSafe', safeHtml()); }
}

return { draw };
})();
