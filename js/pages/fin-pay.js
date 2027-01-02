// ==================== ФИНАНСЫ: ОПЛАТА ГОСТЕЙ БЕЗ СОБЫТИЯ ====================
// Окно «Принять оплату» (ВГ, 28.12.2026): один или несколько гостей, любые валюты
// вместе, долг в ₹, предоплата уже учтена. Открывается из карточки гостя
// (FinParticipants.openPayment). Группа стороннего мероприятия — то же окно (S.событие):
// платит организатор, можно заодно за тех, кто платит сам. Наши ретриты (fin-retreat.js) — тоже
// S.событие, но со «связкой»: группа «платят вместе» работает как у гостей без события.
(function() {
'use strict';

const e = s => Layout.escapeHtml(String(s ?? ''));
const r2 = v => Math.round((v + Number.EPSILON) * 100) / 100;
const ВИДЫ = ['org_fee', 'accommodation', 'meals', 'extra', 'general'];
const ВИД = { org_fee: 'Оргвзнос', accommodation: 'Проживание', meals: 'Питание', extra: 'Дополнительно', general: 'Прочий долг' };
const ШАГ = { INR: 100, RUB: 100, USD: 1, EUR: 1 };
const ЧЕМ = { INR: 'рупиями', USD: 'долларами', EUR: 'евро', RUB: 'рублями' };
const ВАЛЮТА = { INR: 'Рупии', USD: 'Доллары', EUR: 'Евро', RUB: 'Рубли' };
const шаг = c => ШАГ[c] || 1;

// ==================== РАСЧЁТ (без страницы — проверяется отдельно) ====================
// people: { id, name, cur, bal{вид: остаток}, raw{остаток без предоплаты}, use, pay{вид: сколько сейчас} }
// rows:   { cur, amt, acc, cash }, rate(cur) — ₹ за единицу
const conv = (v, a, b, rate) => a === b ? v : v * rate(a) / rate(b);
const долгВида = (p, k) => r2(Math.max(0, Number((p.use ? p.bal : p.raw)[k]) || 0));
const вносим = (p, k) => Math.min(долгВида(p, k), p.pay[k] ?? долгВида(p, k));
const долгЧеловека = p => r2(ВИДЫ.reduce((a, k) => a + долгВида(p, k), 0));
const вносимВсего = p => r2(ВИДЫ.reduce((a, k) => a + вносим(p, k), 0));
const вверх = (v, c) => Math.ceil(r2(v) / шаг(c) - 1e-9) * шаг(c);

// Что чем закрывается: сначала проживание у всех, потом питание, потом дополнительно;
// у должника (last) — в последнюю очередь. Первыми идут деньги в валюте долга, затем рупии
function разложить(S, rate) {
    const L = [];
    for (const k of ВИДЫ) for (const p of S.people) {
        const v = вносим(p, k);
        if (v > 0.005) L.push({ p, k, left: v, got: [] });
    }
    if (S.last) L.sort((a, b) => (a.p.id === S.last) - (b.p.id === S.last));
    const pool = S.rows.map((x, i) => ({ i, cur: x.cur, left: r2(x.amt || 0) }));
    const взять = (l, q) => {
        if (l.left < 0.005 || q.left < 0.005) return;
        const своя = q.cur === l.p.cur;
        const надо = своя ? l.left : r2(conv(l.left, l.p.cur, q.cur, rate));
        if (надо < 0.01) return;
        const pay = Math.min(надо, q.left);
        const settle = pay === надо ? l.left : своя ? pay : Math.min(l.left, r2(conv(pay, q.cur, l.p.cur, rate)));
        l.left = r2(l.left - settle);
        q.left = r2(q.left - pay);
        l.got.push({ i: q.i, cur: q.cur, v: pay, settle });
    };
    const очередь = l => [...pool].sort((a, b) =>
        (b.cur === l.p.cur) - (a.cur === l.p.cur) || (b.cur === 'INR') - (a.cur === 'INR'));
    for (const l of L) {
        const w = S.pref[l.p.id + l.k];
        if (w) pool.filter(q => q.cur === w).forEach(q => взять(l, q));
    }
    for (const l of L) очередь(l).forEach(q => взять(l, q));
    // хвостик меньше копейки долга (₹ 0,20 при долге в €) — к последнему пункту этих же денег
    for (const q of pool) {
        const g = q.left > 0 && L.flatMap(l => l.got.map(x => ({ x, cur: l.p.cur }))).filter(y => y.x.i === q.i).pop();
        if (g && g.x.cur !== g.cur && conv(q.left, q.cur, g.cur, rate) < 0.0055) { g.x.v = r2(g.x.v + q.left); q.left = 0; }
    }
    return { L, pool };
}

// Недостача в пределах шага при оплате другой валютой — округление курса, не долг
function списания({ L }, S, rate) {
    const итог = [];
    const хвосты = L.filter(l => l.left > 0.005);
    let всего = 0, предел = 0;
    for (const l of хвосты) {
        const чужие = L.filter(x => x.p === l.p).flatMap(x => x.got).filter(g => g.cur !== l.p.cur).map(g => g.cur);
        if (!чужие.length || l.k === 'general') return null;
        const лимит = Math.max(...чужие.map(c => conv(шаг(c), c, l.p.cur, rate)));
        if (l.left > r2(лимит) + 0.005) return null;
        всего += conv(l.left, l.p.cur, 'INR', rate);
        предел = Math.max(предел, conv(лимит, l.p.cur, 'INR', rate));
        итог.push({ participant_id: l.p.id, participant_balance_kind: l.k, amount: l.left });
    }
    return итог.length && всего <= предел + 0.005 ? итог : null;
}

// Сдача забирает лишнее: сначала своя валюта, потом остальные (как в прежнем окне)
function подСдачу(pool, ch, rate) {
    const ост = pool.map(q => ({ ...q })), взято = pool.map(() => 0);
    let перебор = 0;
    for (const c of ch) {
        let inr = (c.amt || 0) * rate(c.cur);
        for (const q of [...ост].sort((a, b) => (b.cur === c.cur) - (a.cur === c.cur))) {
            if (inr <= 0.005 || q.left <= 0.005) continue;
            const v = Math.min(q.left, Math.floor(inr / rate(q.cur) * 100 + 1e-6) / 100);
            if (v < 0.005) continue;
            q.left = r2(q.left - v);
            взято[q.i] = r2(взято[q.i] + v);
            inr -= v * rate(q.cur);
        }
        перебор += Math.max(inr, 0);
    }
    return { ост, взято, перебор: перебор > 0.6 ? перебор : 0 };
}

function состояние(S, rate) {
    const раз = разложить(S, rate);
    const вБазу = (v, c) => conv(v, c, S.base, rate);
    const лишнее = раз.pool.reduce((a, q) => a + вБазу(q.left, q.cur), 0);
    const нехватка = r2(раз.L.reduce((a, l) => a + вБазу(l.left, l.p.cur), 0));
    const предел = Math.max(0, ...S.rows.filter(x => x.amt).map(x => вБазу(шаг(x.cur), x.cur)));
    const спис = нехватка > 0.005 ? списания(раз, S, rate) : null;
    const итог = { ...раз, спис, нехватка, d: 0, t: 'ok' };
    if (лишнее > 0.005 && (нехватка <= 0.005 || спис || conv(нехватка, S.base, 'INR', rate) < 1)) {
        const с = подСдачу(раз.pool, S.over === 'change' ? S.ch : [], rate);
        const rest = r2(с.ост.reduce((a, q) => a + вБазу(q.left, q.cur), 0) - conv(с.перебор, 'INR', S.base, rate));
        return { ...итог, t: лишнее <= предел + 0.005 && !S.over ? 'round' : 'over', d: r2(лишнее), rest, ост: с.ост, взято: с.взято, перебор: с.перебор };
    }
    if (нехватка > 0.005) return { ...итог, t: спис ? 'write' : 'short', d: нехватка };
    return итог;
}

// Готовая операция для fin_create_payment
function собрать(S, rate, o) {
    const s = состояние(S, rate);
    const id = o.id;
    const канал = i => o.channel(S.rows[i].acc) || null;
    const общее = { object_id: o.object };
    const rows = s.L.flatMap(l => l.got.map(g => ({
        id: id(), account_id: S.rows[g.i].acc, amount: g.v, participant_id: l.p.id, ...общее,
        participant_balance_kind: l.k, payment_channel: канал(g.i), rate_mode: null,
        ...(g.cur !== l.p.cur ? { settle_amount: g.settle } : {}) })));
    let change = [], exchange = [], donation = [];
    if (s.t === 'over' && S.over === 'pre') {
        const p = S.people.find(x => x.id === S.preTo) || S.people[0];
        s.pool.filter(q => q.left > 0.005).forEach(q => rows.push({
            id: id(), account_id: S.rows[q.i].acc, amount: q.left, participant_id: p.id, ...общее,
            participant_balance_kind: 'general', payment_channel: канал(q.i), rate_mode: null,
            ...(q.cur !== p.cur ? { settle_amount: r2(conv(q.left, q.cur, p.cur, rate)) } : {}) }));
    } else if (s.t === 'over' || s.t === 'round') {
        if (S.over === 'change') {
            change = S.ch.filter(c => c.amt > 0).map(c => ({ id: id(), account_id: c.acc, amount: c.amt,
                participant_id: o.payer, ...общее, participant_balance_kind: 'none', payment_channel: 'cash' }));
            exchange = s.взято.map((v, i) => v > 0.005 ? { id: id(), account_id: S.rows[i].acc, amount: v,
                participant_id: o.payer, ...общее, payment_channel: канал(i) } : null).filter(Boolean);
        }
        donation = s.ост.filter(q => q.left > 0.005).map(q => ({ id: id(), account_id: S.rows[q.i].acc, amount: q.left,
            category_id: o.donationCategory, ...общее, participant_id: o.payer, payment_channel: канал(q.i) }));
    }
    return {
        request_id: o.request, occurred_on: S.date, payer_contact_id: o.payer, comment: S.note.trim() || null,
        rows, change: change.length ? change : null,
        ...(exchange.length ? { exchange } : {}),
        ...(s.спис ? { writeoff: s.спис.map(x => ({ ...x, ...общее })) } : {}),
        ...(donation.length ? { donation: { comment: `Излишек при оплате (${o.payerName}) — оставлен как пожертвование`, rows: donation } } : {})
    };
}

// Баланс из базы → остатки по видам. Предоплату база уже зачла в остатки;
// raw — те же остатки без неё («сейчас не зачитывать»)
function изБаланса(b) {
    const bal = {}, raw = {};
    let charged = Number(b.general_charged) || 0, paid = 0;
    for (const k of ВИДЫ.slice(0, 4)) {
        const x = b.blocks?.[k] || {}, n = f => Number(x[f]) || 0;
        const изОбщего = Math.max(0, r2(n('charged') - n('paid') - n('balance') - n('offset') - n('written_off')));
        bal[k] = n('balance');
        raw[k] = r2(n('balance') + (n('balance') >= 0 ? изОбщего : 0));
        charged += n('charged');
        paid += n('paid') + n('written_off');
    }
    bal.general = Number(b.general_debt) || 0;
    raw.general = bal.general;
    return { cur: b.currency || 'INR', bal, raw, charged: r2(charged), paid: r2(paid),
        pre: r2(Number(b.general_paid) || 0), net: Number(b.net) || 0, аванс: r2(Number(b.total_advance) || 0) };
}

window.FinPayCalc = { разложить, состояние, собрать, изБаланса, вверх, conv, долгЧеловека, вносимВсего };
if (typeof document === 'undefined') return;

// ==================== ДАННЫЕ ====================
let S = null;                 // состояние открытого окна
let курсы = [];               // все курсы: свой у объекта и общие
let визиты = null;            // визиты с шахматки — номер, даты, соседи, брони

// То же правило, что в базе (fin_private_retreat_rate): свой курс, иначе общий на дату
function rate(cur) {
    if (cur === 'INR') return 1;
    const его = курсы.filter(x => x.from_currency === cur);
    const на = s => s.filter(x => x.effective_date <= S.date).sort((a, b) => b.effective_date.localeCompare(a.effective_date))[0];
    const свои = его.filter(x => x.object_id === S.object);
    const x = на(свои) || [...свои].sort((a, b) => a.effective_date.localeCompare(b.effective_date))[0] || на(его.filter(y => !y.object_id));
    return Number(x?.rate) || 0;
}
const валюты = () => ['INR', 'USD', 'EUR', 'RUB'].filter(c => c === 'INR' || rate(c) > 0);
const f = (v, c) => { v = r2(v); return `<span class="whitespace-nowrap">${v < 0 ? '−' : ''}${e(FinUtils.fmtMoney(Math.abs(v), c))}</span>`; };
// Без остатков: окно показывают гостю (ВГ, 28.12)
// Сверху — куда гости платят обычно, остальные (кассы департаментов, резерв) за «Другой счёт…» (ВГ, 31.12)
const обычный = a => a.kind === 'real' ? !/подушка|кафе/i.test(a.name) : /^Ашиш/.test(a.name);
const счета = (cur, наличные, sel, все) => {
    const l = FinUtils.refs.accounts.filter(a => a.is_active && a.currency_code === cur && (!наличные || a.reconciliation_mode === 'cash_count'))
        .sort((a, b) => (b.kind === 'real') - (a.kind === 'real') || (b.reconciliation_mode === 'cash_count') - (a.reconciliation_mode === 'cash_count'));
    const opt = a => `<option value="${a.account_id}" ${a.account_id === sel ? 'selected' : ''}>${e(a.name)}</option>`;
    const сверху = l.filter(обычный), другие = l.filter(a => !обычный(a));
    if (!сверху.length || !другие.length) return l.map(opt).join('');
    return все ? `${сверху.map(opt).join('')}<optgroup label="Другой счёт">${другие.map(opt).join('')}</optgroup>`
        : `${сверху.map(opt).join('')}${другие.filter(a => a.account_id === sel).map(opt).join('')}<option value="more">Другой счёт…</option>`;
};
const первыйСчёт = (cur, наличные) => (счета(cur, наличные).match(/value="([^"]*)"/) || [])[1] || '';
const счёт = id => FinUtils.refs.accounts.find(a => a.account_id === id)?.name || '—';
const нал = x => FinUtils.accountChannel(x.acc) === 'cash';
const день = (d, год) => DateUtils.parseDate(d).toLocaleDateString(FinLang.локаль(), { day: 'numeric', month: 'short', ...(год ? { year: 'numeric' } : {}) }).replace(' г.', '');
const ночей = (a, b) => Math.round((DateUtils.parseDate(b) - DateUtils.parseDate(a)) / 864e5);
const слово = (n, a, b, c) => Utils.pluralize(n, { ru: [a, b, c] }, 'ru');   // «11 ночей»
const местo = v => v ? (v.room ? `${v.building || ''} №${v.room}` : 'без номера') : '';

async function загрузитьВизиты() {
    const сдвиг = n => { const d = new Date(); d.setDate(d.getDate() + n); return DateUtils.toISO(d); };
    const { data, error } = await Layout.db.rpc('fin_list_no_event_visits', { p_from: сдвиг(-120), p_to: сдвиг(60) });
    if (error) { Layout.handleError(error, 'Визиты'); return []; }
    return data || [];
}

async function загрузитьЛюдей(ids) {
    const [{ data: люди }, { data: начисл }, ...прочее] = await Promise.all([
        Layout.db.from('vaishnavas').select('id, spiritual_name, first_name, last_name').in('id', ids),
        Layout.db.from('fin_v_charges')
            .select('id, participant_id, kind, description, quantity, unit_price, amount, discount_amount, net_amount, occurred_on, currency_code, resident_id')
            .eq('retreat_id', S.retreat).eq('is_cancelled', false).in('participant_id', ids).order('occurred_on'),
        ...ids.flatMap(id => [
            Layout.db.rpc('fin_get_participant_balance', { p_participant: id, p_retreat: S.retreat }),
            Layout.db.rpc('fin_get_participant_payments', { p_participant: id, p_retreat: S.retreat })])]);
    const итог = [];
    for (const [n, id] of ids.entries()) {
        const { data: b, error } = прочее[n * 2];
        if (error || !b) { Layout.handleError(error || new Error('нет баланса'), 'Гость'); return null; }
        const ч = (люди || []).find(x => x.id === id) || {};
        итог.push({ id, name: ч.spiritual_name || `${ч.first_name || ''} ${ч.last_name || ''}`.trim() || '—',
            обычное: FinUtils.plainName(id, ч.spiritual_name, ч), ...изБаланса(b), problems: b.problems || [], use: true, pay: {},
            charges: (начисл || []).filter(x => x.participant_id === id),
            история: (прочее[n * 2 + 1].data || []).filter(x => x.type !== 'reversal'),
            payments: (прочее[n * 2 + 1].data || []).filter(x => x.balance_kind === 'general' && x.direction === 'in' && x.type === 'payment' && !x.is_reversed) });
    }
    return итог;
}

// Начисления по визитам, новые первыми. Старые, уже закрытые визиты не раскрываем:
// показываем столько последних, сколько нужно, чтобы объяснить долг и предоплату
function визитыЧеловека(p) {
    const группы = {};
    p.charges.forEach(c => (группы[c.resident_id || 'none'] = группы[c.resident_id || 'none'] || []).push(c));
    const все = Object.entries(группы).map(([rid, список]) => {
        const v = (визиты || []).find(x => x.resident_id === rid) || S.места[rid];
        return { rid: rid === 'none' ? null : rid, v, список, сумма: r2(список.reduce((a, c) => a + Number(c.net_amount), 0)),
            d: v?.check_in || список[0].occurred_on };
    }).sort((a, b) => b.d.localeCompare(a.d));
    const нужно = Math.max(p.net, 0) + Math.max(p.pre, 0);
    const вид = [];
    let набрано = 0;
    for (const x of все) { if (вид.length && набрано >= нужно - 0.005) break; вид.push(x); набрано += x.сумма; }
    return { вид, прежние: r2(p.charged - набрано) };
}

// ==================== ОТКРЫТИЕ ====================
// opts.событие: { имя, даты, сами: [{ id, name }], расчёт(), сводка() } — группа мероприятия:
// визитов и связки «платят вместе» нет, начисление правится в расчёте группы.
// С { связка: true, места } — наш ретрит: связка есть, места — участники с номером и датами
// opts.счёт — посмотреть, что начислено и заплачено, вернуть лишнее; деньги — по кнопке (ВГ, 31.12).
// opts.внутри — открыт поверх окна начисления: «Исправить начисление» там не нужно
async function open(ids, opts = {}) {
    const object = await FinParticipants.ensureObjectId();
    if (!object) return;
    const retreat = FinParticipants.currentRetreat();
    S = { object, retreat, payer: ids[0], people: [], rows: [], last: null, pref: {}, over: null, preTo: null,
        ch: [], pen: null, open: {}, det: false, ком: false, свои: false, step: 'form', note: '', date: FinUtils.todayISO(), base: 'INR', места: {},
        request: FinUtils.newRequestId(), payload: null, touched: false,
        событие: opts.событие || null, открыл: ids[0], связка: false, без: [], главный: ids[0], остальные: [], лица: {},
        счёт: !!opts.счёт, внутри: !!opts.внутри, hist: {} };
    const моё = S;
    if (!opts.событие) FinLang.поставить('ru');   // язык выбирают для каждого гостя, из группы — остаётся
    визиты = null;
    const w = окно();
    document.getElementById('payWinBody').innerHTML = '<div class="py-16 w-full text-center"><span class="loading loading-spinner loading-md"></span></div>';
    if (!w.open) w.showModal();
    const связка = группаМероприятия() ? { ids, есть: false, без: [] } : await платятВместе(ids);
    if (S !== моё) return;
    const [люди, { data: к, error: ошибкаКурса }, в] = await Promise.all([
        загрузитьЛюдей(связка.ids),
        Layout.db.from('fin_v_exchange_rates').select('from_currency, rate, effective_date, object_id')
            .or(`object_id.is.null,object_id.eq.${object}`).order('effective_date', { ascending: false }),
        S.событие ? S.событие.места || [] : загрузитьВизиты()]);
    if (S !== моё) return;
    if (ошибкаКурса) Layout.handleError(ошибкаКурса, 'Курсы');
    if (!люди) { w.close(); return; }
    курсы = к || [];
    визиты = в;
    // из связки прошлых приездов: уехал давно и ничего не должен — не показываем
    S.people = люди.filter(p => ids.includes(p.id) || p.net > 0.005 || в.some(v => v.vaishnava_id === p.id));
    S.без = S.событие ? [] : связка.без;
    // из группы, но не на экране (другой ретрит, без карточки): при сохранении связки не потерять
    S.вне = S.событие ? { люди: связка.ids.filter(id => !S.people.some(p => p.id === id)), места: связка.без.map(x => x.resident_id) } : { люди: [], места: [] };
    S.связка = связка.есть && S.people.length + S.без.length > 1;
    запомнить(S.people);
    S.payer = S.главный = S.people.some(p => p.id === связка.payer) ? связка.payer : ids[0];
    поПорядку();
    await догрузитьМеста();
    базаОкна();
    S.rows = [{ cur: S.base, acc: первыйСчёт(S.base), amt: 0 }];
    изПоступления();
    fill(); render();
}

// ---- «Платят вместе» (1005): один платит за нескольких — связка сохраняется, и оплата
// любого из них открывает всех. Суммы и платежи она не меняет ----
const группаМероприятия = () => !!S.событие && !S.событие.связка;
const запомнить = люди => люди.forEach(p => { S.лица[p.id] = p.name; });
async function платятВместе(ids) {
    const { data, error } = await Layout.db.rpc('fin_pay_group_get', { p_ids: ids });
    if (error) { Layout.handleError(error, 'Кто платит вместе'); return { ids, есть: false, без: [] }; }
    const все = data || [];
    const группа = все.find(x => x.participant_id === ids[0])?.group_id;
    return { ids: [...new Set([...ids, ...все.map(x => x.participant_id).filter(Boolean)])], есть: все.length > 0,
        без: все.filter(x => !x.participant_id),   // в группе, но карточки и начисления ещё нет
        payer: все.find(x => x.group_id === группа && x.is_payer)?.participant_id };
}
// Главный — кто платит за группу: оплата открывается как его, он первый (ВГ, 28.12)
const всеЛюди = () => [...S.people, ...S.остальные];
const поПорядку = () => { S.people.sort((a, b) => (b.id === S.главный) - (a.id === S.главный)); };
// «Платит сам»: в этом платеже только он и плательщик он, из группы не выходит —
// общий долг группы уменьшается на его сумму
function платитСам(id) {
    const все = всеЛюди();
    S.people = id ? все.filter(p => p.id === id) : все;
    S.остальные = id ? все.filter(p => p.id !== id) : [];
    S.payer = id || S.главный;
    S.last = null; S.preTo = null; S.pen = null; S.pref = {};
    поПорядку(); базаОкна(); сброс(); fill();
}
const долгГруппы = люди => { const m = {}; люди.forEach(p => { const d = долгЧеловека(p); if (d > 0.005) m[p.cur] = r2((m[p.cur] || 0) + d); });
    return Object.entries(m).map(([c, v]) => f(v, c)).join(' + ') || f(0, 'INR'); };
async function сохранитьСвязку(доп = {}) {
    if (группаМероприятия()) return true;   // организатор — в расчёте группы
    const res = await FinUtils.rpc('fin_pay_group_save', { members: [...всеЛюди().map(p => p.id), ...S.вне.люди], residents: [...S.без.map(x => x.resident_id), ...S.вне.места], payer_id: S.главный, ...доп });
    if (!res?.ok) { FinUtils.handleResult(res); return false; }
    S.связка = !доп.split && всеЛюди().length + S.без.length > 1;
    return true;
}
async function вывести(id) {
    const был = S.people;
    S.people = был.filter(p => p.id !== id);
    const платил = S.payer, главный = S.главный;
    if (S.главный === id) S.главный = S.people[0].id;
    if (S.payer === id) S.payer = S.главный;
    if (S.связка) {
        if (!await сохранитьСвязку({ remove: [id] })) { S.people = был; S.payer = платил; S.главный = главный; return; }
        Layout.showNotification(`${S.лица[id]} — теперь платит отдельно. Начисления и внесённые деньги прежние`, 'info');
    }
    S.last = null; S.preTo = null; S.pen = null; S.pref = {};
    базаОкна(); сброс(); fill();
}
async function разбить() {
    if (!confirm('Разбить группу? Каждый будет платить отдельно. Начисления и уже внесённые деньги не изменятся')) return;
    if (!await сохранитьСвязку({ split: true })) return;
    S.people = всеЛюди().filter(p => p.id === S.открыл);
    S.остальные = [];
    S.payer = S.главный = S.открыл;
    S.без = [];
    S.last = null; S.preTo = null; S.pen = null; S.pref = {};
    базаОкна(); сброс(); fill();
}

// Визиты старше четырёх месяцев — даты и номер отдельно
async function догрузитьМеста() {
    const нет = [...new Set(S.people.flatMap(p => p.charges.map(c => c.resident_id)))]
        .filter(id => id && !S.места[id] && !(визиты || []).some(v => v.resident_id === id));
    if (!нет.length) return;
    const { data } = await Layout.db.from('residents').select('id, check_in, check_out, rooms(number, buildings(name_ru))').in('id', нет);
    (data || []).forEach(r => { S.места[r.id] = { resident_id: r.id, check_in: r.check_in, check_out: r.check_out,
        room: r.rooms?.number, building: r.rooms?.buildings?.name_ru }; });
}

// Из вкладки «Поступления»: день приёма, текст, счёт и сумма из сообщения
function изПоступления() {
    const r = FinParticipants.receipt();
    if (!r) return;
    S.date = r.received_date || S.date;
    S.note = r.raw_text || '';
    if (!r.amount || !r.currency || !валюты().includes(r.currency)) return;
    const свой = FinUtils.refs.accounts.find(a => a.account_id === r.account_id && a.currency_code === r.currency && a.is_active);
    S.rows = [{ cur: r.currency, acc: свой ? r.account_id : первыйСчёт(r.currency), amt: Number(r.amount), t: 1 }];
}

// Итог — в валюте долга, если она у всех одна; иначе в рупиях
function базаОкна() {
    const c = [...new Set(S.people.map(p => p.cur))];
    S.base = c.length === 1 ? c[0] : 'INR';
}

// После «Исправить начисление»: те же люди и введённые деньги, новые суммы
async function обновить() {
    if (!S) return;
    const моё = S, было = new Map(всеЛюди().map(p => [p.id, p])), другие = new Set(S.остальные.map(p => p.id));
    const [люди, в] = await Promise.all([загрузитьЛюдей(всеЛюди().map(p => p.id)), S.событие ? S.событие.места || [] : загрузитьВизиты()]);
    if (S !== моё || !люди) return;
    визиты = в;
    const новые = люди.map(p => ({ ...p, use: было.get(p.id)?.use ?? true }));
    S.people = новые.filter(p => !другие.has(p.id));
    S.остальные = новые.filter(p => другие.has(p.id));
    поПорядку();
    await догрузитьМеста();
    S.pen = null; S.step = 'form'; S.payload = null;
    базаОкна(); сброс(); fill(); render();
}

const надо = () => r2(S.people.reduce((a, p) => a + conv(вносимВсего(p), p.cur, S.base, rate), 0));
const дали = () => r2(S.rows.reduce((a, x) => a + conv(x.amt || 0, x.cur, S.base, rate), 0));
const сейчас = () => состояние(S, rate);
const сброс = () => { S.over = null; S.ch = []; };

// Нетронутая строка сама показывает остаток в своей валюте; наличными — округлённо вверх
function fill() {
    S.rows.forEach(x => { if (!x.t) x.amt = 0; });
    const x = S.rows.find(q => !q.t);
    if (!x) return;
    const ост = Math.max(0, conv(r2(надо() - дали()), S.base, x.cur, rate));
    x.amt = нал(x) ? вверх(ост, x.cur) : r2(ост);
}

// ==================== ВИД ====================
const svg = d => `<svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="${d}"/></svg>`;
const I = { pen: svg('M16.9 4.5l2.6 2.6M4 20l1-4L16.2 4.8a1.8 1.8 0 012.6 0l.4.4a1.8 1.8 0 010 2.6L8 19l-4 1z'), x: svg('M6 6l12 12M18 6L6 18'),
    down: svg('M6 9l6 6 6-6'), up: svg('M6 15l6-6 6 6'), ok: svg('M5 13l4 4L19 7'), copy: svg('M9 9h11v11H9zM5 15H4V4h11v1') };
const поВалютам = got => { const m = {}; got.forEach(g => { m[g.cur] = r2((m[g.cur] || 0) + g.v); }); return Object.entries(m); };
const людей = n => ({ 1: 'одного гостя', 2: 'двоих', 3: 'троих', 4: 'четверых' }[n] || n + ' гостей');
const pill = (on, attr, txt) => `<button type="button" class="btn btn-sm ${on ? 'btn-primary' : 'btn-outline bg-base-100'}" aria-pressed="${on}" ${attr}>${txt}</button>`;
const строка = (a, b, c = '') => `<div class="flex justify-between gap-3 py-0.5 ${c}"><span>${a}</span><span class="text-right">${b}</span></div>`;

// «11 ночей × ₹ 2 750 = ₹ 30 250»
function пункт(c) {
    const q = Number(c.quantity), цена = Number(c.unit_price), cur = c.currency_code, скидка = Number(c.discount_amount) || 0;
    const оп = c.description || '';
    const жильё = оп.match(/^(Проживание|Доп\. кровать) \d/);
    const еда = оп.match(/^(Завтраки|Обеды)(.*)$/);
    const что = жильё ? (жильё[1] === 'Проживание' ? '' : жильё[1]) : еда ? `${еда[1]}<span class="font-normal text-base-content/70">${e(еда[2])}</span>` : e(оп);
    const сколько = жильё ? слово(q, 'ночь', 'ночи', 'ночей') : String(q).replace('.', ',');
    const прим = жильё ? (оп.match(/\([^)]*\)/g) || []).join(' ') : '';
    return `<div class="py-1">${что ? `<div class="text-sm font-medium">${что}</div>` : ''}
        <div class="flex flex-wrap justify-between gap-x-3"><span>${q === 1 && !жильё && !еда ? '' : `${сколько} × ${f(цена, cur)} =`}</span><b>${f(c.amount, cur)}</b></div>
        ${скидка ? строка('скидка', f(-скидка, cur), 'text-sm') : ''}${прим ? `<div class="text-xs text-base-content/70">${e(прим)}</div>` : ''}</div>`;
}

function визитHtml(x, один) {
    const v = x.v;
    const н = v?.check_out ? ночей(v.check_in, v.check_out) : null;
    const начислНочей = x.список.filter(c => /^(Проживание|Доп\. кровать) \d/.test(c.description || '')).reduce((a, c) => a + Number(c.quantity), 0);
    // ошибка видна до приёма денег: шахматку поменяли, а начисление прежнее
    const неВсё = v?.charged_to && v.check_out && v.charged_to < v.check_out;
    const расходится = !неВсё && v?.room && н !== null && начислНочей > 0 && начислНочей !== н;
    const блоки = ['org_fee', 'accommodation', 'meals', 'extra'].map(k => [k, x.список.filter(c => c.kind === k)]).filter(([, l]) => l.length);
    return `<div class="${один ? '' : 'border-t border-base-300 pt-2'} mt-2">
        ${v ? `<div class="flex flex-wrap items-baseline gap-x-3"><span class="text-lg font-bold">${день(v.check_in)} — ${v.check_out ? день(v.check_out, true) : '…'}</span>
            <span class="text-sm">${н !== null ? слово(н, 'ночь', 'ночи', 'ночей') + ' · ' : ''}${e(местo(v))}</span></div>` : `<div class="text-sm text-base-content/70">${S.событие ? `${e(S.событие.имя)}, ${e(S.событие.даты)}` : 'Начислено без визита в шахматке'}</div>`}
        ${расходится ? `<div class="text-sm font-medium bg-warning/20 rounded-lg px-2 py-1 mt-1">⚠ В шахматке ${слово(н, 'ночь', 'ночи', 'ночей')}, а начислено за ${начислНочей}. Проверьте начисление</div>` : ''}
        ${неВсё ? `<div class="text-sm bg-warning/20 rounded-lg px-2 py-1 mt-1">Начислено по ${день(v.charged_to)}, дальше ещё не начисляли</div>` : ''}
        <div class="grid gap-2 mt-2 ${блоки.length > 1 ? 'sm:grid-cols-2' : ''}">${блоки.map(([k, l]) => `<div class="rounded-lg border border-base-300 bg-base-200/60 px-3 py-2">
            <div class="font-semibold">${ВИД[k]}</div>${l.map(пункт).join('')}
            ${l.length > 1 ? строка('Всего', f(l.reduce((a, c) => a + Number(c.net_amount), 0), l[0].currency_code), 'font-semibold border-t border-base-300 mt-1 pt-1') : ''}</div>`).join('')}</div></div>`;
}

function предоплатаHtml(p) {
    if (Math.abs(p.pre) < 0.005) return '';
    const список = p.payments.map(x => ({ d: x.occurred_on, v: Number(x.amount), c: x.currency_code,
        s: x.currency_code === p.cur ? Number(x.amount) : x.settle_currency === p.cur ? Number(x.settle_amount) : null })).filter(x => x.s !== null);
    const иное = r2(p.pre - список.reduce((a, x) => a + x.s, 0));
    const cl = p.use ? '' : 'line-through opacity-70';
    return список.map(x => строка(`Предоплата ${день(x.d)}${x.c !== p.cur ? `: ${f(x.v, x.c)}<span class="text-base-content/70">, курс ${String(r2(x.s / x.v)).replace('.', ',')}</span>` : ''}`, f(-x.s, p.cur), cl)).join('')
        + (Math.abs(иное) > 0.005 ? строка(иное > 0 ? 'Прочая предоплата' : 'Возвращено из предоплаты', f(-иное, p.cur), cl) : '');
}

const обычноеHtml = p => p.обычное ? ` <span class="font-normal text-base-content/70">(${e(p.обычное)})</span>` : '';
// Одни и те же деньги — одно слово: до начисления «Предоплата», после — «Лишнее» (ВГ, 31.12)
const словоПлюса = p => p.charged > 0.005 ? 'Лишнее' : 'Предоплата';
const админ = () => !!window.hasPermission?.('fin_admin');
function историяHtml(p) {
    return `<div class="rounded-lg border border-base-300 px-3 py-1 mt-2">
        <div class="divide-y divide-base-300">${p.история.map(x => `<div class="flex flex-wrap items-center gap-x-3 py-2 text-sm"><span class="flex-1 min-w-[150px] ${x.is_reversed ? 'line-through opacity-70' : ''}">${день(x.occurred_on, true)}<span class="block text-base-content/70">${[
            x.direction === 'out' && x.type === 'payment' ? 'Сдача' : x.type === 'payment' ? '' : e(FinUtils.typeLabel(x.type)), e(x.account_name || FinUtils.channelLabel(x.payment_channel) || '')].filter(Boolean).map(т => `<span>${т}</span>`).join(', ')}</span></span>
            <b class="${x.is_reversed ? 'line-through opacity-70' : ''}">${f(x.direction === 'out' ? -x.amount : Number(x.amount), x.currency_code)}</b>${x.is_reversed ? '<span>отменён</span>' : ''}${x.settle_amount != null && x.currency_code !== p.cur ? `<span><span>это</span> ${f(Number(x.settle_amount), x.settle_currency)}</span>` : ''}
            ${админ() && x.type === 'payment' && x.direction !== 'out' && x.operation_id && !x.is_reversed ? `<a class="btn btn-ghost btn-sm text-primary" href="dds.html?op=${x.operation_id}">Исправить</a>` : ''}</div>`).join('') || '<div class="py-2 text-sm">Платежей пока нет</div>'}</div>
        ${админ() && !S.событие?.связка ? `<button type="button" class="link text-sm" data-card="${p.id}">Списать долг или отменить начисление</button>` : ''}</div>`;
}
const историяОткрыта = p => S.hist[p.id] ?? S.счёт;

function человекHtml(p) {
    const s = вносимВсего(p), d = долгЧеловека(p), часть = r2(d - s);
    const { вид, прежние } = визитыЧеловека(p);
    const раскрыт = S.open[p.id] ?? S.people.length === 1;
    const учтено = p.pre > 0.005;
    const ещё = p.use ? r2(p.аванс) : 0;
    const v = вид[0]?.v || (визиты || []).find(x => x.vaishnava_id === p.id);
    const много = S.people.length > 1;
    return `<div class="rounded-xl border border-base-300 bg-base-100"><div class="flex items-center gap-1 pr-2">
            <button type="button" class="flex flex-1 items-center gap-3 px-3 py-3 min-w-0 text-left" data-open="${p.id}" aria-expanded="${раскрыт}">
                <span class="flex-1 min-w-0"><span class="font-semibold text-lg">${e(p.name)}</span>${обычноеHtml(p)}${S.связка && p.id === S.главный ? ' <span class="badge badge-neutral">главный</span>' : ''}
                    <span class="block text-sm text-base-content/70">${v ? `${e(местo(v))} · ${день(v.check_in)} — ${v.check_out ? день(v.check_out) : '…'}` : группаМероприятия() ? (p.id === S.открыл ? 'Организатор, платит за группу' : 'Платит сам') : 'без проживания'}</span>${раскрыт ? '' : `<span class="block text-sm text-base-content/70">${ВИДЫ.filter(k => долгВида(p, k) > 0.005).map(k => `<span class="whitespace-nowrap">${ВИД[k]} ${f(долгВида(p, k), p.cur)}</span>`).join(' · ') || 'долга нет'}</span>`}</span>
                <b class="text-lg">${f(s, p.cur)}</b>${раскрыт ? I.up : I.down}</button>
            ${много ? `<button type="button" class="btn btn-square btn-ghost btn-sm" data-rm="${p.id}" aria-label="Вывести, платит отдельно: ${e(p.name)}" title="Вывести: платит отдельно">${I.x}</button>` : ''}</div>
        <div class="px-3 ${раскрыт || p.problems.length || часть > 0.005 || S.pen === p.id ? 'pb-3' : ''}">
        ${p.problems.length ? `<div class="text-sm bg-warning/20 rounded-lg px-2 py-1 mt-1">⚠ Долг посчитан не полностью: ${p.problems.map(x => e(x.message)).join('; ')}. Исправляется в карточке гостя</div>` : ''}
        ${раскрыт ? `${вид.map((x, i) => визитHtml(x, !i)).join('') || `<div class="text-sm mt-1">${v ? `${день(v.check_in)} — ${v.check_out ? день(v.check_out, true) : '…'} · ${e(местo(v))}. ` : ''}Начислений пока нет</div>`}
        <div class="mt-3 text-sm">
            ${прежние > 0.005 && Math.abs(прежние - p.paid) > 0.005 ? строка('Начислено за прежние визиты', f(прежние, p.cur)) : ''}
            ${p.paid > 0.005 && Math.abs(прежние - p.paid) > 0.005 ? строка('Уже оплачено', f(-p.paid, p.cur)) : ''}
            ${предоплатаHtml(p)}
            ${вид.length ? строка('Осталось доплатить', f(d, p.cur), 'text-base font-bold border-t border-base-300 mt-1 pt-1') : ''}
            ${ещё > 0.005 && p.net >= -0.005 ? `<div><span>У гостя останется предоплата</span> ${f(ещё, p.cur)}</div>` : ''}
            ${учтено ? `<button type="button" class="link" data-use="${p.id}">${p.use ? 'Предоплату сейчас не зачитывать' : 'Зачесть предоплату'}</button>` : ''}
        </div>` : ''}
        ${p.net < -0.005 ? `<div class="rounded-lg bg-green-50 text-green-900 px-3 py-2 mt-2 flex flex-wrap items-center gap-2"><span class="flex-1"><span>${словоПлюса(p)}</span> <b>${f(-p.net, p.cur)}</b></span>${админ() ? `<button type="button" class="btn btn-sm bg-base-100" data-refund="${p.id}">${p.charged > 0.005 ? 'Вернуть лишнее' : 'Вернуть предоплату'}</button>` : ''}</div>` : ''}
        ${часть > 0.005 ? `<div class="text-sm font-medium mt-1">Вносим часть, ещё ${f(часть, p.cur)} останется в долге</div>` : ''}
        ${раскрыт ? `<div class="flex flex-wrap gap-2 mt-2">
            ${!S.событие && !S.внутри && вид.some(x => x.rid) ? `<button type="button" class="btn btn-outline bg-base-100 btn-sm font-normal" data-fix="${p.id}">${I.pen} Исправить начисление</button>` : ''}
            ${S.событие ? `<button type="button" class="btn btn-outline bg-base-100 btn-sm font-normal" data-calc="${p.id}">${I.pen} ${S.событие.связка ? 'Открыть расчёт' : 'Открыть расчёт группы'}</button>` : ''}
            ${d > 0 && !S.счёт ? `<button type="button" class="btn btn-outline bg-base-100 btn-sm font-normal" data-pen="${p.id}" aria-expanded="${S.pen === p.id}">Внести только часть</button>` : ''}
            ${много && !S.счёт && p.id !== S.payer ? `<button type="button" class="btn btn-ghost btn-sm font-normal" data-self="${p.id}" title="Принять только его деньги${группаМероприятия() ? '' : '. Из группы не выходит, общий долг уменьшится'}">Принять только от него</button>` : ''}
            <button type="button" class="btn btn-ghost btn-sm font-normal" data-hist="${p.id}" aria-expanded="${историяОткрыта(p)}">История платежей ${историяОткрыта(p) ? I.up : I.down}</button>
        </div>${историяОткрыта(p) ? историяHtml(p) : ''}` : ''}
        ${S.pen === p.id ? `<div class="bg-base-200 rounded-lg p-3 mt-2"><div class="text-sm mb-2">Сколько вносим сейчас. Остальное останется в долге.</div><div class="flex flex-wrap items-end gap-3">${ВИДЫ.filter(k => долгВида(p, k) > 0.005).map(k =>
            `<label class="text-sm">${ВИД[k]}, ${e(FinUtils.symbol(p.cur))}<input type="number" min="0" max="${долгВида(p, k)}" step="0.01" class="input input-bordered input-sm w-32 block mt-1" data-part="${p.id}|${k}" value="${вносим(p, k)}"></label>`).join('')}
            <button type="button" class="btn btn-sm" data-full="${p.id}">Весь долг</button><button type="button" class="btn btn-sm btn-primary" data-pen="${p.id}">Готово</button></div></div>` : ''}
    </div></div>`;
}

const курсТекст = x => {
    if (x.cur === S.base || !x.amt) return '';
    const c = x.cur === 'INR' ? S.base : x.cur;
    return `= ${f(conv(x.amt, x.cur, S.base, rate), S.base)} · курс 1 ${e(FinUtils.symbol(c))} = ${f(rate(c), 'INR')}`;
};
function деньгиHtml(x, i) {
    return `<div class="rounded-xl bg-base-200 p-3"><div class="flex flex-wrap items-end gap-3">
        <div role="group" aria-label="Валюта"><div class="text-sm mb-1">Валюта</div><div class="join">${валюты().map(c =>
            `<button type="button" class="btn join-item w-11 px-0 ${x.cur === c ? 'btn-primary' : 'bg-base-100'}" data-cur="${i}|${c}" aria-pressed="${x.cur === c}" aria-label="${ВАЛЮТА[c]}">${e(FinUtils.symbol(c))}</button>`).join('')}</div></div>
        <label class="text-sm w-40"><span class="block mb-1">Сколько дали</span><input type="number" inputmode="decimal" min="0" step="0.01" ${нал(x) ? `data-cash-calc="${x.cur}"` : ''} class="input input-bordered w-full text-lg font-semibold" data-amt="${i}" value="${x.amt || ''}"></label>
        <label class="text-sm flex-1 min-w-[170px]">Куда<select class="select select-bordered w-full block mt-1" data-acc="${i}">${счета(x.cur, false, x.acc, x.все)}</select></label>
        ${S.rows.length > 1 ? `<button type="button" class="btn btn-square btn-ghost" data-del="${i}" aria-label="Убрать эту сумму">${I.x}</button>` : ''}</div>
        <div class="text-sm text-base-content/70 mt-2" data-eq="${i}">${курсТекст(x)}</div></div>`;
}
function сдачаHtml(c, i) {
    return `<div class="flex flex-wrap items-end gap-2 mt-2"><div class="join">${валюты().map(k =>
        `<button type="button" class="btn btn-sm join-item w-10 px-0 ${c.cur === k ? 'btn-primary' : 'bg-base-100'}" data-ccur="${i}|${k}" aria-pressed="${c.cur === k}" aria-label="Сдача: ${ВАЛЮТА[k]}">${e(FinUtils.symbol(k))}</button>`).join('')}</div>
        <input type="number" min="0" step="1" class="input input-bordered input-sm w-28" data-camt="${i}" value="${c.amt || ''}" aria-label="Сумма сдачи">
        <label class="text-sm flex items-center gap-1">из <select class="select select-bordered select-sm max-w-[220px]" data-cacc="${i}">${счета(c.cur, true, c.acc, c.все)}</select></label>
        <button type="button" class="btn btn-ghost btn-sm btn-square" data-cdel="${i}" aria-label="Убрать сдачу">${I.x}</button></div>`;
}
const остатокСдачи = s => s.перебор ? `Сдача больше лишнего на ${f(s.перебор, 'INR')}` : s.rest > 0.005 ? `Ещё ${f(s.rest, S.base)} пойдут в пожертвование` : 'Вся сдача распределена';

function итогHtml() {
    const s = сейчас(), n = надо(), b = S.base;
    const зелёный = (a, т) => `<div class="rounded-xl bg-success/10 border border-success/40 p-3"><div class="flex items-center gap-2 font-medium">${I.ok} ${a}</div>${т ? `<div class="text-sm mt-1">${т}</div>` : ''}</div>`;
    if (s.t === 'ok') return !n && !дали() ? (S.people.some(p => p.use && p.pre > 0.005 && p.charged > 0) ? зелёный('Предоплата покрывает всё, доплачивать не нужно') : '') : зелёный('Сходится. Долга не останется');
    if (s.t === 'round') return зелёный('Долга не останется', `Лишние ${f(s.d, b)} — округление, пойдут в пожертвование. <button type="button" class="link" data-over="change">Вернуть сдачей</button>`);
    if (s.t === 'write') return зелёный('Долга не останется', `Не хватает ${f(s.d, b)} — это округление курса, спишется само`);
    if (s.t === 'short') return `<div class="rounded-xl bg-warning/10 border border-warning/50 p-3"><div class="font-medium text-lg">Не хватает ${f(s.d, b)}</div>
        <div class="flex flex-wrap items-center gap-2 mt-2"><span class="text-sm">${S.событие ? 'Дадут ещё:' : 'Гость даст ещё:'}</span>${валюты().map(c => `<button type="button" class="btn btn-sm btn-outline bg-base-100" data-more="${c}">${f(вверх(conv(s.d, b, c, rate), c), c)}</button>`).join('')}</div>
        <div class="text-sm mt-3">Или принимайте так: ${f(s.d, b)} останется в долге${S.people.length > 1 ? '. У кого?' : '.'}</div>
        ${S.people.length > 1 ? `<div class="flex flex-wrap gap-2 mt-2">${pill(!S.last, 'data-last=""', 'Всё равно: сначала закроется проживание')}${S.people.map(p => pill(S.last === p.id, `data-last="${p.id}"`, e(p.name))).join('')}</div>` : ''}</div>`;
    return `<div class="rounded-xl bg-info/10 border border-info/40 p-3"><div class="font-medium text-lg">${n ? `Лишние ${f(s.d, b)}. Что с ними сделать?` : `Долга нет. Как записать ${f(s.d, b)}?`}</div>
        <div class="flex flex-wrap gap-2 mt-2">${pill(S.over === 'change', 'data-over="change"', 'Вернуть сдачу')}${pill(S.over === 'pre', 'data-over="pre"', 'Оставить предоплатой')}${pill(S.over === 'gift', 'data-over="gift"', 'Пожертвование')}</div>
        ${S.over === 'pre' && S.people.length > 1 ? `<div class="flex flex-wrap items-center gap-2 mt-2"><span class="text-sm">Чья предоплата:</span>${S.people.map(p => pill((S.preTo || S.people[0].id) === p.id, `data-preto="${p.id}"`, e(p.name))).join('')}</div>` : ''}
        ${S.over === 'change' ? `${S.ch.map(сдачаHtml).join('')}<button type="button" class="btn btn-ghost btn-sm mt-2" data-cadd="1">+ Сдача ещё в одной валюте</button>
        <div class="text-sm mt-1 ${s.перебор ? 'text-error font-medium' : ''}" role="status">${остатокСдачи(s)}</div>` : ''}</div>`;
}

// Итоговая сборка платежа (ВГ, 28.12): по гостям — что закрыто и какими деньгами,
// внизу — куда ушла каждая принятая сумма, до копейки
function подробноHtml() {
    const s = сейчас();
    const есть = [...new Set(S.rows.filter(x => x.amt).map(x => x.cur))];
    if (!s.L.length && !есть.length) return '<div class="py-2 text-sm">Закрывать нечего</div>';
    const выбор = есть.length > 1 && S.свои;
    const чем = x => поВалютам(x.got).map(([c, v]) => f(v, c)).join(' + ');
    const люди = S.people.map(p => [p, s.L.filter(l => l.p === p)]).filter(([, l]) => l.length).map(([p, l]) => `<div class="rounded-lg border border-base-300 px-3 py-2">
        <div class="font-semibold">${e(p.name)}:</div>${l.map(x => `<div class="py-1 pl-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span class="w-28">${ВИД[x.k]}</span><span class="font-medium">${f(вносим(p, x.k), p.cur)}</span>
            ${x.left <= 0.005 ? `<span class="flex items-center gap-1">${I.ok} закрыто${выбор ? ': ' + чем(x) : ''}</span>` : s.спис ? `<span class="flex items-center gap-1">${I.ok} закрыто, из них ${f(x.left, p.cur)} — округление курса</span>` : `<span class="bg-warning/20 rounded px-1">останется долг ${f(x.left, p.cur)}</span>`}
            ${выбор ? `<label class="ml-auto flex items-center gap-2">закрыть <select class="select select-bordered select-sm" data-pref="${p.id + x.k}"><option value="">как получится</option>${есть.map(c => `<option value="${c}" ${S.pref[p.id + x.k] === c ? 'selected' : ''}>${ЧЕМ[c]}</option>`).join('')}</select></label>` : ''}</div>`).join('')}</div>`).join('');
    // чьими деньгами что закрыто — неважно, когда закрыто всё: внизу один итог за всех (ВГ, 28.12)
    const сумма = l => l.map(([c, v]) => f(v, c)).join(' + ');
    const лишки = (s.ост || s.pool).filter(q => q.left > 0.005).map(q => [q.cur, q.left]);
    const сдача = S.over === 'change' ? S.ch.filter(c => c.amt).map(c => [c.cur, c.amt]) : [];
    const деньги = есть.length ? строка(`Принято${S.people.length > 1 ? ' за всех' : ''}`, `<b>${сумма(поВалютам(S.rows.filter(x => x.amt).map(x => ({ cur: x.cur, v: x.amt }))))}</b>`)
        + (сдача.length ? строка('Из них сдача', сумма(сдача), 'text-sm') : '')
        + (лишки.length ? строка(`Из них ${s.t === 'round' ? 'пожертвование (округление)' : S.over === 'pre' ? 'предоплата' : S.over ? 'пожертвование' : 'лишние'}`, сумма(лишки), 'text-sm') : '') : '';
    return `<div class="space-y-2 mt-2">${люди}${деньги ? `<div class="rounded-lg bg-base-200 px-3 py-2">${деньги}</div>` : ''}
        ${есть.length > 1 && s.L.length ? `<button type="button" class="link text-sm" data-prefs="1" aria-expanded="${!!S.свои}">${S.свои ? 'Скрыть выбор' : 'Изменить, какими деньгами закрыть'}</button>` : ''}</div>`;
}

const принято = () => S.rows.filter(x => x.amt).map(x => f(x.amt, x.cur)).join(' и ');
const безДенег = () => !дали() && !надо() && S.people.some(p => p.use && p.pre > 0.005 && p.charged > 0);
function мешает() {
    if (!S.date) return 'Укажите дату';
    if (безДенег()) return '';
    if (!дали()) return S.событие ? 'Впишите, сколько дали' : 'Впишите, сколько дал гость';
    if (S.rows.some(x => x.amt && !x.acc) || (S.over === 'change' && S.ch.some(c => c.amt && !c.acc))) return 'Нет счёта в этой валюте';
    if (S.rows.some(x => x.amt && нал(x) && !Number.isInteger(x.amt)) || S.ch.some(c => !Number.isInteger(c.amt || 0))) return 'Наличные — только целой суммой';
    const s = сейчас();
    if (s.t === 'over') {
        if (!S.over) return 'Выберите, что делать с лишними деньгами';
        if (S.over === 'change' && !S.ch.some(c => c.amt)) return 'Впишите сумму сдачи';
        if (S.over === 'change' && s.перебор) return 'Сдача больше лишнего';
    }
    return '';
}

// Останется ли долг: [человек, сумма]
function долгиПосле() {
    const s = сейчас();
    return S.people.map(p => [p, r2(долгЧеловека(p) - вносимВсего(p) + (s.t === 'short' ? s.L.filter(l => l.p === p).reduce((a, l) => a + l.left, 0) : 0))]).filter(x => x[1] > 0.005);
}
const шапка = (т, справа = '') => `<div class="fin-top flex flex-wrap items-center justify-between gap-x-3 gap-y-2 pr-12"><h2 class="text-xl font-bold" id="payWinTitle" tabindex="-1">${т}</h2><div class="flex flex-wrap items-center gap-2">${справа}${FinLang.кнопки()}</div></div>`;
function проверкаHtml() {
    const s = сейчас(), b = S.base;
    const стр = (a, v) => `<div class="flex justify-between gap-4 py-2"><span>${a}</span><span class="font-medium text-right">${v}</span></div>`;
    const по = S.people.map(p => [p, s.L.filter(l => l.p === p)]);
    const даты = p => { const v = визитыЧеловека(p).вид[0]?.v; return v ? `<div class="text-sm text-base-content/70">${день(v.check_in)} — ${v.check_out ? день(v.check_out, true) : '…'} · ${e(местo(v))}</div>` : ''; };
    const долги = долгиПосле();
    const дар = s.ост && S.over !== 'pre' ? s.ост.filter(q => q.left > 0.005).map(q => f(q.left, q.cur)).join(' + ') : '';
    const чья = S.people.find(p => p.id === S.preTo) || S.people[0];
    return `${шапка('Проверьте перед записью')}<div class="fin-mid"><div class="divide-y divide-base-300 border-y border-base-300">
        ${стр('Дата', день(S.date, true))}
        ${S.people.length > 1 || S.people[0].id !== S.payer || S.остальные.length ? стр('Деньги даёт', e(S.лица[S.payer])) : ''}
        ${S.rows.filter(x => x.amt).map(x => стр(`Принимаем в «${e(счёт(x.acc))}»`, f(x.amt, x.cur))).join('')}
        ${по.filter(([, ls]) => ls.some(l => l.got.length)).map(([p, ls]) => стр(`За: ${e(p.name)}${даты(p)}`, ls.filter(l => l.got.length).map(l => `${ВИД[l.k]} ${f(l.got.reduce((a, g) => a + g.settle, 0), p.cur)}`).join('<br>'))).join('')}
        ${S.over === 'change' ? S.ch.filter(c => c.amt).map(c => стр(`Сдача из «${e(счёт(c.acc))}»`, f(c.amt, c.cur))).join('') : ''}
        ${s.t === 'over' && S.over === 'pre' ? стр(`Предоплата: ${e(чья.name)}`, s.pool.filter(q => q.left > 0.005).map(q => f(q.left, q.cur)).join(' + ')) : ''}
        ${дар ? стр(s.t === 'round' ? 'Пожертвование (округление)' : 'Пожертвование', дар) : ''}
        ${s.спис ? стр('Спишется (округление курса)', f(s.нехватка, b)) : ''}
        ${стр('Долг после оплаты', долги.map(([p, v]) => `${e(p.name)}: ${f(v, p.cur)}`).join('<br>') || 'нет')}
        ${S.остальные.length ? стр('Остальные в группе должны', долгГруппы(S.остальные)) : ''}
        ${S.note.trim() ? стр('Комментарий', e(S.note)) : ''}</div></div>
        <div class="fin-foot flex flex-wrap justify-end gap-2"><button type="button" class="btn" data-step="form">Назад</button><button type="button" class="btn btn-primary" data-save="1">Всё верно, записать</button></div>`;
}

// «Оплата записана»: итог перед глазами у гостя и текст, который ему можно отправить
function итогЗаписи() {
    const s = сейчас();
    const лишки = s.ост && S.over === 'pre' ? s.pool.filter(q => q.left > 0.005).map(q => [q.cur, q.left]) : [];
    return { событие: S.событие, payer: S.payer, кто: S.лица[S.payer], дата: S.date, принято: S.rows.filter(x => x.amt).map(x => [x.cur, x.amt]),
        сдача: S.over === 'change' ? S.ch.filter(c => c.amt).map(c => [c.cur, c.amt]) : [], предоплата: лишки,
        долги: долгиПосле().map(([p, v]) => [p.cur, v]), остальные: S.остальные.length ? долгГруппы(S.остальные) : '',
        люди: S.people.map(p => { const v = визитыЧеловека(p).вид[0]?.v;
            return { имя: p.name, где: v ? `${местo(v)}, ${день(v.check_in)} — ${v.check_out ? день(v.check_out) : '…'}` : S.событие ? `${S.событие.имя}, ${S.событие.даты}` : '', cur: p.cur,
                сумма: r2(s.L.filter(l => l.p === p).flatMap(l => l.got).reduce((a, g) => a + g.settle, 0)) }; }).filter(x => x.сумма > 0.005) };
}
// Пришли из шахматки (ВГ 31.12): ссылки оттуда идут с from=timeline — после оплаты можно вернуться
const изШахматки = new URLSearchParams(location.search).get('from') === 'timeline';
function вШахматку() {
    FinParticipants.changed();
    window.close();   // открыта отдельной вкладкой — под ней та же шахматка; если вкладка не закрылась — назад
    setTimeout(() => { if (/\/placement\/timeline/.test(document.referrer) && history.length > 1) history.back(); else location.href = '../placement/timeline.html'; }, 300);
}
const суммой = l => { const m = {}; l.forEach(([c, v]) => { m[c] = r2((m[c] || 0) + v); }); return Object.entries(m).map(([c, v]) => FinUtils.fmtMoney(v, c)).join(' + '); };
function записаноHtml() {
    const x = S.fin, долг = суммой(x.долги);
    return `${шапка('')}<div class="fin-mid text-center"><div class="w-16 h-16 rounded-full bg-green-100 text-green-800 mx-auto flex items-center justify-center"><svg class="w-8 h-8" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg></div>
        <h2 class="text-2xl font-bold mt-3" role="status">Оплата записана</h2><p class="mt-1 text-lg">Принято ${e(суммой(x.принято))}</p>
        ${x.сдача.length ? `<p>Сдача ${e(суммой(x.сдача))}</p>` : ''}${x.предоплата.length ? `<p>Предоплата ${e(суммой(x.предоплата))}</p>` : ''}
        <p>Плательщик: ${e(x.кто)}</p><p class="${долг ? 'text-error font-semibold' : 'text-green-800'}">${долг ? `Остался долг ${e(долг)}` : 'Долга нет'}</p>
        ${x.остальные ? `<p>Остальные в группе должны ${x.остальные}</p>` : ''}
        ${x.люди.length ? `<div class="text-left rounded-xl border border-base-300 px-3 mt-4 divide-y divide-base-300">${x.люди.map(p => `<div class="flex justify-between gap-3 py-2"><span><b>${e(p.имя)}</b><span class="block text-sm text-base-content/70">${e(p.где)}</span></span><b>${f(p.сумма, p.cur)}</b></div>`).join('')}</div>` : ''}
        <button type="button" class="btn btn-outline bg-base-100 mt-4" data-copy="1">${I.copy} ${x.событие && !x.событие.связка ? 'Скопировать для организатора' : 'Скопировать для гостя'}</button></div>
        <div class="fin-foot flex flex-wrap justify-end gap-2">${x.событие?.связка ? '' : `<button type="button" class="btn btn-ghost" data-bill="${x.payer}">Счёт и платежи</button>`}${x.событие ? `<button type="button" class="btn btn-ghost" data-calc="${x.payer}">${x.событие.связка ? 'Открыть расчёт' : 'Открыть расчёт группы'}</button><button type="button" class="btn" data-sum="${x.payer}">Сводка</button><button type="button" class="btn ${изШахматки ? '' : 'btn-primary'}" data-close="1">Готово</button>` : `<button type="button" class="btn ${изШахматки ? '' : 'btn-primary'}" data-close="1">Следующий гость</button>`}${изШахматки ? '<button type="button" class="btn btn-primary" data-back="1">Вернуться в шахматку</button>' : ''}</div>`;
}
function текстГостю() {
    const x = S.fin, долг = суммой(x.долги);
    return [`Шри Рупа Сева Кунджа, ${DateUtils.parseDate(x.дата).toLocaleDateString(FinLang.локаль())}`,
        ...x.люди.map(p => `${p.имя}${p.где ? `, ${p.где}` : ''}: ${FinUtils.fmtMoney(p.сумма, p.cur)}`), `Принято: ${суммой(x.принято)}`,
        x.сдача.length ? `Сдача: ${суммой(x.сдача)}` : '', x.предоплата.length ? `Предоплата: ${суммой(x.предоплата)}` : '',
        долг ? `Осталось оплатить: ${долг}` : 'Долга нет'].filter(Boolean).map(FinLang.текст).join('\n');
}

function группаHtml() {
    if (S.остальные.length) return `<div class="rounded-lg bg-base-200 px-3 py-2 mb-2 text-sm"><div><b>${e(S.people[0].name)}</b> платит сам, из группы не выходит. Главный: ${e(S.лица[S.главный])}</div>
        <div>Долг всей группы ${долгГруппы(всеЛюди())}, без него ${долгГруппы(S.остальные)}</div>
        <div class="flex flex-wrap gap-2 mt-1"><button type="button" class="btn btn-sm" data-self="">Платить за всех</button><button type="button" class="btn btn-ghost btn-sm" data-out="${S.people[0].id}">Вывести из группы</button></div></div>`;
    if (Object.keys(S.лица).length < 2) return '';
    return `<div class="rounded-xl bg-base-200 px-3 py-2 mb-2 flex flex-wrap items-center gap-2">
        <label class="flex flex-wrap items-center gap-2"><span>${S.связка ? 'Платят вместе, деньги' : 'Деньги'} даёт</span> <select class="select select-bordered select-sm max-w-[220px]" data-payer="1">${Object.entries(S.лица).map(([id, n]) => `<option value="${id}" ${id === S.payer ? 'selected' : ''}>${e(n)}</option>`).join('')}</select></label>
        ${S.связка ? '<button type="button" class="btn btn-ghost btn-sm" data-split="1">Разбить группу</button>' : ''}</div>`;
}
// Начали жить, а не начислено — сначала начисление, иначе заплатят не за всё
function неНачислено() {
    if (S.событие?.связка) return S.people.filter(p => !p.charges.length).map(p => p.name);
    const сегодня = DateUtils.toISO(new Date());
    return [...S.без.map(x => x.name || 'без имени'), ...S.people.filter(p => (визиты || []).some(v => v.vaishnava_id === p.id
        && !(Number(v.charged) > 0) && !v.no_charge_reason && v.check_in <= сегодня)).map(p => p.name)];
}
function render() {
    const w = document.getElementById('payWinBody'), вид = S.step, лента = w.parentElement;
    const y = render.вид === вид ? лента.scrollTop : 0;
    render.вид = вид;
    w.innerHTML = вид === 'done' ? записаноHtml() : вид === 'review' ? проверкаHtml() : формаHtml();
    if (вид === 'form') { if (!S.счёт) низ(); } else if (вид === 'review') document.getElementById('payWinTitle').focus();
    FinLang.перевести(w);
    лента.scrollTop = y;
}
// Группа мероприятия: рядом те, кто платит сам, — их долг можно закрыть этими же деньгами
function заодноHtml() {
    const l = (S.событие?.сами || []).filter(x => !всеЛюди().some(p => p.id === x.id))
        .filter(x => (Number(FinParticipants.list().find(p => p.participant_id === x.id)?.balance?.net) || 0) > 0.005);
    return l.length ? `<button type="button" class="btn btn-outline bg-base-100 btn-sm font-normal h-auto min-h-8 py-1" data-self-add="${l.map(x => x.id).join(',')}">+ Заодно за тех, кто платит сам: ${l.map(x => e(x.name)).join(', ')}</button>` : '';
}
// Счёт гостя: то же окно без приёма денег
function счётHtml() {
    const n = надо(), без = неНачислено();
    return `${шапка('Счёт')}<div class="fin-mid">${группаHtml()}${без.length ? `<div class="text-sm text-amber-800 bg-amber-50 rounded-lg px-3 py-2 mb-2">⚠ <span>Ещё не начислено:</span> ${без.map(e).join(', ')}</div>` : ''}
        <div class="space-y-2">${S.people.map(человекHtml).join('')}</div></div>
        <div class="fin-foot flex flex-wrap items-center gap-3"><div class="w-full sm:w-auto sm:flex-1">${n ? `<div class="text-sm text-base-content/70">Осталось доплатить</div><div class="text-xl font-bold">${f(n, S.base)}</div>` : '<div class="font-semibold text-green-800">Долга нет</div>'}</div>
            <button type="button" class="btn btn-ghost" data-close="1">Закрыть</button>${админ() ? `<button type="button" class="btn ${n ? 'btn-primary' : ''}" data-money="1">${n ? 'Принять оплату' : 'Принять деньги'}</button>` : ''}</div>`;
}
function формаHtml() {
    if (S.счёт) return счётHtml();
    const b = S.base, n = надо(), зачтено = S.people.filter(p => p.use && p.pre > 0.005 && p.charged > 0), без = неНачислено();
    const исправимые = S.people.filter(p => визитыЧеловека(p).вид.some(x => x.rid));
    return `${шапка('Принять оплату', `<label class="text-sm flex items-center gap-2">Дата <input type="date" class="input input-bordered input-sm" data-date="1" value="${S.date}"></label>`)}
        <div class="fin-mid">${группаHtml()}${без.length ? `<div class="text-sm text-amber-800 bg-amber-50 rounded-lg px-3 py-2 mb-2">⚠ <span>Ещё не начислено:</span> ${без.map(e).join(', ')}. <span>${S.событие?.связка ? 'Деньги запишутся предоплатой' : 'Сначала начислите, потом примите оплату'}</span></div>` : ''}<div class="space-y-2">${S.people.map(человекHtml).join('')}</div>
        <div class="flex flex-wrap gap-2 mt-2">${S.остальные.length ? '' : '<button type="button" class="btn btn-ghost btn-sm" data-add="1">+ Добавить, за кого ещё платят</button>'}
        ${заодноHtml()}
        ${!S.событие && !S.внутри && исправимые.length > 1 ? `<button type="button" class="btn btn-ghost btn-sm" data-fix="all">${I.pen} Исправить начисление у всех</button>` : ''}</div>
        <div class="rounded-xl bg-neutral text-neutral-content p-4 mt-3 flex flex-wrap items-end justify-between gap-2"><div>
            <div class="text-sm">${S.событие ? 'К оплате' : 'Гость должен дать'}${S.people.length > 1 ? ` за ${людей(S.people.length)}` : ''}${зачтено.length ? ', предоплата уже вычтена' : ''}</div>
            <div class="text-3xl font-bold">${f(n, b)}</div></div>
            ${n ? `<div class="text-sm sm:text-right">${валюты().filter(c => c !== b).map(c => `или ${f(вверх(conv(n, b, c, rate), c), c)}`).join(' · ')}</div>` : ''}</div>
        <h3 class="font-semibold text-lg mt-5 mb-2">${S.событие ? 'Сколько дали' : 'Сколько дал гость'}</h3><div class="space-y-2">${S.rows.map(деньгиHtml).join('')}</div>
        <button type="button" class="btn btn-outline bg-base-100 mt-2" data-radd="1">+ Ещё деньги в другой валюте</button>
        <div id="payRes" class="mt-3" aria-live="polite">${итогHtml()}</div>
        <div class="flex flex-wrap gap-2 mt-2"><button type="button" class="btn btn-ghost btn-sm" data-det="1" aria-expanded="${S.det}">Что чем закрывается ${S.det ? I.up : I.down}</button>
            ${S.note || S.ком ? '' : '<button type="button" class="btn btn-ghost btn-sm" data-com="1">Комментарий к платежу</button>'}</div>
        <div id="payDet">${S.det ? подробноHtml() : ''}</div>
        ${S.note || S.ком ? `<label class="text-sm block mt-2">Комментарий к платежу<input class="input input-bordered w-full mt-1" data-note="1" value="${e(S.note)}"></label>` : ''}</div>
        <div class="fin-foot flex flex-wrap items-center gap-3"><div id="paySum" class="w-full sm:w-auto sm:flex-1"></div>
            <button type="button" class="btn btn-ghost" data-close="1">Отмена</button><button type="button" class="btn btn-primary flex-1 sm:flex-none" id="payGo" data-step="review">Дальше: проверить</button></div>`;
}
function низ() {
    const м = мешает(), go = document.getElementById('payGo');
    document.getElementById('paySum').innerHTML = м ? e(м) : безДенег() ? 'Предоплата уже зачтена, записывать нечего' : `<div class="text-sm text-base-content/70">Принимаем${S.событие ? '' : ` за ${людей(S.people.length)}`}</div><div class="text-xl font-bold">${принято()}</div>`;
    go.disabled = !!м;
    go.textContent = !м && безДенег() ? 'Готово' : 'Дальше: проверить';
    FinLang.перевести(document.querySelector('#payWin .fin-foot'));
}
// Ввод суммы не перерисовывает поля — курсор остаётся на месте
function мягко() {
    document.getElementById('payRes').innerHTML = итогHtml();
    if (S.det) document.getElementById('payDet').innerHTML = подробноHtml();
    S.rows.forEach((x, i) => {
        document.querySelector(`#payWin [data-eq="${i}"]`).innerHTML = курсТекст(x);
        if (!x.t) document.querySelector(`#payWin [data-amt="${i}"]`).value = x.amt || '';
    });
    FinLang.перевести(document.getElementById('payWinBody'));
    низ();
}

// ==================== ЗАПИСЬ ====================
async function записать(btn) {
    if (btn.disabled) return;
    btn.disabled = true;
    const дар = FinUtils.refs.categories.find(c => c.code === 'participant_donation');
    // Собираем один раз: повтор после обрыва связи уходит тем же содержимым и не проведётся дважды
    S.payload = S.payload || собрать(S, rate, { id: FinUtils.newRequestId, channel: a => FinUtils.accountChannel(a), object: S.object,
        payer: S.payer, payerName: S.лица[S.payer], request: S.request, donationCategory: дар?.id });
    const res = await FinUtils.rpc('fin_create_payment', S.payload);
    if (!FinUtils.handleResult(res)) { btn.disabled = false; return; }
    if (S.people.length > 1 && !S.связка) await сохранитьСвязку();
    // из «Поступлений» — обратно к сообщению; иначе итог на экране, список за окном обновляется
    if (FinParticipants.receipt()) { S = null; окно().close(); }
    else { S.fin = итогЗаписи(); S.step = 'done'; S.touched = false; render(); }
    await FinUtils.reloadAccounts();
    await FinParticipants.refresh();
    await FinParticipants.finishReceipt(res);
}

// Вернуться в окно начисления: одного гостя или всех сразу. Оплата остаётся открытой под ним
function исправить(кого) {
    const люди = кого === 'all' ? S.people : S.people.filter(p => p.id === кого);
    const места = люди.flatMap(p => визитыЧеловека(p).вид).filter(x => x.rid && x.v);
    if (!места.length) { Layout.showNotification('Начисление без визита в шахматке — правится в карточке гостя', 'warning'); return; }
    FinGuests.open({ rids: места.map(x => x.rid),
        from: места.map(x => x.v.check_in).sort()[0],
        to: места.map(x => x.v.check_out || x.v.check_in).sort().pop(),
        onDone: обновить });
}

// ==================== КОГО ЕЩЁ ДОБАВИТЬ ====================
let P = null;   // { список, выбрано }
const балансВизита = v => v.balance ? Number(v.balance.net) || 0 : 0;

async function открытьВыбор() {
    const сегодня = DateUtils.toISO(new Date());
    // один человек — одна строка: текущий визит важнее прошлых и будущих
    const люди = new Map();
    [...(визиты || [])].filter(v => v.vaishnava_id)
        .sort((a, b) => (b.check_in <= сегодня && (b.check_out || '9') >= сегодня) - (a.check_in <= сегодня && (a.check_out || '9') >= сегодня) || b.check_in.localeCompare(a.check_in))
        .forEach(v => { if (!люди.has(v.vaishnava_id)) люди.set(v.vaishnava_id, { id: v.vaishnava_id, name: v.name, v, net: балансВизита(v), cur: v.balance?.currency || 'INR' }); });
    // должники без визита за последние месяцы — тоже в списке
    FinParticipants.list().forEach(p => { if (!люди.has(p.participant_id) && Number(p.balance.net) > 0.005)
        люди.set(p.participant_id, { id: p.participant_id, name: p.name, net: Number(p.balance.net), cur: p.balance.currency || 'INR' }); });
    const мои = (визиты || []).filter(v => v.room_id && S.people.some(p => p.id === v.vaishnava_id));
    const рядом = new Set((визиты || []).filter(v => v.room_id && мои.some(m => m.room_id === v.room_id
        && m.check_in < (v.check_out || '9999') && v.check_in < (m.check_out || '9999'))).map(v => v.vaishnava_id));
    const брони = new Set((визиты || []).filter(v => v.booking_name && S.people.some(p => p.id === v.vaishnava_id)).map(v => v.booking_name));
    P = { люди, выбрано: new Set(), таймер: null };
    await FinUtils.loadPlainNames([...люди.keys()]);
    const далее = [...люди.values()].filter(x => !вОплате(x.id)).sort((a, b) => (b.net > 0.005) - (a.net > 0.005) || a.name.localeCompare(b.name, 'ru'));
    // уехавшие, у кого всё закрыто, в списке не нужны; найти их можно поиском (ВГ, 31.12)
    const уехал = x => x.net <= 0.005 && !ждётНачисления(x) && !!x.v?.check_out && x.v.check_out < сегодня;
    const живёт = x => +(x.v.check_in <= сегодня && (x.v.check_out || '9') >= сегодня);   // кто сейчас здесь — первым
    const близко = далее.filter(x => рядом.has(x.id) && !уехал(x));
    const прочие = далее.filter(x => !рядом.has(x.id) && !уехал(x));
    const поБрони = {};
    прочие.forEach(x => { if (x.v?.booking_name) (поБрони[x.v.booking_name] = поБрони[x.v.booking_name] || []).push(x); });
    const группы = Object.entries(поБрони).filter(([, l]) => l.length > 1).sort(([a], [b]) => брони.has(b) - брони.has(a) || a.localeCompare(b, 'ru'));
    const вГруппах = new Set(группы.flatMap(([, l]) => l.map(x => x.id)));
    const свободные = прочие.filter(x => !вГруппах.has(x.id));
    const G = (т, l) => l.length ? `<section class="pt-2" data-g><div class="flex items-center justify-between gap-2 px-2"><h4 class="font-semibold text-sm">${e(т)}</h4>${l.length > 1 ? '<button type="button" class="btn btn-sm btn-ghost" data-allg="1">Отметить всех</button>' : ''}</div><ul>${l.map(ктоHtml).join('')}</ul></section>` : '';
    document.getElementById('payPickList').innerHTML = [G('Живут в том же номере', близко),
        ...группы.map(([n, l]) => G(`Одна бронь: ${n}, ${l.length} чел.`, l)),
        G('С долгом', свободные.filter(x => x.net > 0.005)), G('Ещё не начислено', свободные.filter(x => x.net <= 0.005 && ждётНачисления(x)).sort((a, b) => живёт(b) - живёт(a))),
        G('Без долга', свободные.filter(x => x.net <= 0.005 && !ждётНачисления(x)))]
        .filter(Boolean).join('<hr class="border-base-300 mt-2">') + '<div id="payPickMore"></div>';
    document.getElementById('payPickFind').value = '';
    низВыбора();
    document.getElementById('payPick').showModal();
}
const ждётНачисления = x => !!x.v && !(Number(x.v.charged) > 0) && !x.v.no_charge_reason;
const вОплате = id => S.people.some(p => p.id === id);
function ктоHtml(x) {
    const обыч = FinUtils.plainName(x.id, x.name), имя = `<span class="font-medium">${e(x.name)}</span>${обыч ? `<span class="text-sm text-base-content/70">(${e(обыч)})</span>` : ''}`;
    const где = x.v ? `${местo(x.v)}, ${день(x.v.check_in)} — ${x.v.check_out ? день(x.v.check_out) : '…'}` : '';
    return `<li data-n="${e(`${x.name} ${обыч} ${где} ${x.v?.booking_name || ''}`.toLowerCase())}" data-li="${x.id}" class="flex items-center gap-2 rounded-lg px-2 hover:bg-base-200">${вОплате(x.id)
        ? `<span class="flex-1 flex flex-wrap items-center gap-x-3 py-3 pl-8">${имя}<span class="text-sm text-base-content/70">${e(где)}</span></span><span class="text-sm flex items-center gap-1 font-medium">${I.ok} Уже в оплате</span>`
        : `<label class="flex-1 min-w-0 flex flex-wrap items-center gap-x-3 gap-y-1 py-3 cursor-pointer"><input type="checkbox" class="w-5 h-5" style="accent-color:var(--current-color)" data-sel="${x.id}" ${P.выбрано.has(x.id) ? 'checked' : ''}>${имя}<span class="text-sm text-base-content/70">${e(где)}</span><span class="ml-auto text-sm">${x.net > 0.005 ? `долг <b>${f(x.net, x.cur)}</b>`
            : x.net < -0.005 ? `${Number(x.v?.charged) > 0 ? 'лишнее' : 'предоплата'} ${f(-x.net, x.cur)}` : ждётНачисления(x) ? 'ещё не начислено' : 'долга нет'}</span></label>
        <button type="button" class="btn btn-sm btn-ghost text-primary" data-take="${x.id}" aria-label="Добавить сразу: ${e(x.name)}">Добавить</button>`}</li>`;
}
function низВыбора() {
    const сумма = {};
    P.выбрано.forEach(id => { const x = P.люди.get(id); if (x.net > 0.005) сумма[x.cur] = (сумма[x.cur] || 0) + x.net; });
    const n = P.выбрано.size;
    document.getElementById('payPickSum').innerHTML = n ? `Выбрано: <b>${n}</b>, долг ${Object.entries(сумма).map(([c, v]) => `<b>${f(v, c)}</b>`).join(' + ') || 'нет'}` : 'Отметьте галочками или нажмите «Добавить» у одного';
    document.getElementById('payPickAdd').textContent = n ? `Добавить выбранных (${n})` : 'Готово';
    document.querySelectorAll('#payPickList [data-g]').forEach(g => {
        const b = g.querySelector('[data-allg]'), v = [...g.querySelectorAll('li:not([hidden]) [data-sel]')];
        if (b) { b.textContent = v.length && v.every(x => x.checked) ? 'Снять всех' : 'Отметить всех'; b.disabled = !v.length; }
        g.hidden = !g.querySelector('li:not([hidden])');
    });
}
async function добавить(ids) {
    let новые = ids.filter(id => !вОплате(id));
    if (!новые.length) return true;
    const моё = S;
    // у добавленного уже своя связка — взять её целиком или только его
    const его = группаМероприятия() ? [] : (await платятВместе(новые)).ids.filter(id => !новые.includes(id) && !вОплате(id));
    if (S !== моё) return false;
    if (его.length && confirm(`Он уже платит вместе с другими (ещё ${его.length}). Добавить их всех?\nОтмена — добавить только выбранных`)) новые = [...новые, ...его];
    const люди = await загрузитьЛюдей(новые);
    if (S !== моё || !люди) return false;
    S.people.push(...люди.filter(p => !вОплате(p.id)));
    новые.forEach(id => P?.выбрано.delete(id));
    await догрузитьМеста();
    запомнить(люди);
    if (!await сохранитьСвязку()) S.touched = true;   // связки нет, но платить за них всё равно можно
    S.last = null;
    базаОкна(); сброс(); fill(); render();
    return true;
}
// Любой человек из базы, даже без визита и начислений (как «Засчитать другому участнику»)
function искатьВБазе(q) {
    clearTimeout(P.таймер);
    const box = document.getElementById('payPickMore');
    box.innerHTML = '';
    const чисто = q.replace(/[,()%"\\*.:]/g, ' ').trim();
    if (чисто.length < 3) return;
    P.таймер = setTimeout(async () => {
        const { data } = await Layout.db.from('vaishnavas').select('id, spiritual_name, first_name, last_name').eq('is_deleted', false)
            .or(['spiritual_name', 'first_name', 'last_name'].map(k => `${k}.ilike.%${чисто}%`).join(',')).limit(20);
        if (document.getElementById('payPickFind').value.trim() !== q) return;
        const l = (data || []).filter(x => !P.люди.has(x.id) || !document.querySelector(`#payPickList [data-li="${x.id}"]`)).map(x => {
            const y = P.люди.get(x.id) || { id: x.id, name: x.spiritual_name || `${x.first_name || ''} ${x.last_name || ''}`.trim(), net: 0, cur: 'INR' };
            P.люди.set(x.id, y);
            return y;
        });
        box.innerHTML = l.length ? `<hr class="border-base-300 mt-2"><section class="pt-2" data-g><h4 class="font-semibold text-sm px-2">Другие люди из базы</h4><ul>${l.map(ктоHtml).join('')}</ul></section>` : '';
        box.querySelectorAll('li').forEach(li => { li.dataset.n = q.toLowerCase(); });
        низВыбора();
    }, 300);
}

// ==================== СОБЫТИЯ ====================
function окно() {
    let w = document.getElementById('payWin');
    if (w) return w;
    document.body.insertAdjacentHTML('beforeend', `
    <dialog id="payWin" class="modal" aria-labelledby="payWinTitle"><div class="modal-box fin-win fin-flow max-w-3xl">
        <div class="win-x"><button type="button" class="btn btn-sm btn-circle btn-ghost" data-close="1" aria-label="Закрыть">✕</button></div><div id="payWinBody" class="contents"></div></div></dialog>
    <dialog id="payPick" class="modal" aria-labelledby="payPickTitle"><div class="modal-box max-w-xl p-0 flex flex-col max-h-[85vh]">
        <div class="p-4 pb-2"><div class="flex items-center justify-between gap-3 mb-3"><h3 id="payPickTitle" class="font-bold text-lg">За кого ещё платят</h3><button type="button" class="btn btn-ghost btn-square btn-sm" data-pickclose="1" aria-label="Закрыть">✕</button></div>
        <label><span class="sr-only">Поиск по имени, номеру или группе</span><input type="search" id="payPickFind" class="input input-bordered w-full" placeholder="Имя, номер комнаты или группа"></label></div>
        <div id="payPickList" class="overflow-y-auto px-2 pb-2 flex-1" tabindex="0" role="region" aria-label="Список гостей"></div>
        <div class="border-t border-base-300 p-4 flex flex-wrap items-center gap-3"><div id="payPickSum" class="text-sm flex-1" aria-live="polite"></div><button type="button" class="btn btn-primary" id="payPickAdd" data-pickadd="1"></button></div></div>
        <form method="dialog" class="modal-backdrop"><button>Закрыть</button></form></dialog>`);
    w = document.getElementById('payWin');
    w.addEventListener('click', нажатие);
    w.addEventListener('input', ввод);
    w.addEventListener('change', смена);
    w.addEventListener('cancel', ev => { if (ev.target === w) { ev.preventDefault(); закрыть(); } });
    const pk = document.getElementById('payPick');
    pk.addEventListener('click', нажатиеВыбора);
    pk.addEventListener('input', ev => {
        if (ev.target.id !== 'payPickFind') return;
        const q = ev.target.value.trim();
        document.querySelectorAll('#payPickList [data-n]').forEach(li => { li.hidden = !li.dataset.n.includes(q.toLowerCase()); });
        искатьВБазе(q);
        низВыбора();
    });
    pk.addEventListener('change', ev => {
        const id = ev.target.dataset.sel;
        if (id) { P.выбрано[ev.target.checked ? 'add' : 'delete'](id); низВыбора(); }
    });
    return w;
}
function закрыть() {
    if (S?.touched && !confirm('Закрыть без записи? Введённое не сохранится')) return false;
    S = null;
    окно().close();
    return true;
}

async function нажатиеВыбора(ev) {
    const x = ev.target.closest('button');
    if (!x) return;
    const d = x.dataset, pk = document.getElementById('payPick');
    if (d.pickclose) { pk.close(); return; }
    if (d.pickadd) {
        x.disabled = true;
        const ок = await добавить([...P.выбрано]);
        x.disabled = false;
        if (ок) pk.close();
        return;
    }
    if (d.take) {
        x.disabled = true;
        if (!await добавить([d.take])) { x.disabled = false; return; }
        // строка остаётся на месте — список под рукой не сдвигается
        const li = document.querySelector(`#payPickList [data-li="${d.take}"]`), n = li.dataset.n;
        li.outerHTML = ктоHtml(P.люди.get(d.take));
        document.querySelector(`#payPickList [data-li="${d.take}"]`).dataset.n = n;
        низВыбора();
        document.getElementById('payPickAdd').focus({ preventScroll: true });
        return;
    }
    if (d.allg) {
        const v = [...x.closest('[data-g]').querySelectorAll('li:not([hidden]) [data-sel]')], on = !v.every(c => c.checked);
        v.forEach(c => { c.checked = on; P.выбрано[on ? 'add' : 'delete'](c.dataset.sel); });
        низВыбора();
    }
}

const наСдачу = c => Math.max(0, Math.floor(conv(Math.max(сейчас().rest ?? 0, 0), S.base, c, rate) + 1e-6));
async function нажатие(ev) {
    const x = ev.target.closest('button');
    if (!x || !S) return;
    const d = x.dataset, чел = id => S.people.find(p => p.id === id);
    if (d.close) { закрыть(); return; }
    if (d.save) { записать(x); return; }
    if (d.back) { вШахматку(); return; }
    if (d.copy) {
        try { await navigator.clipboard.writeText(текстГостю()); Layout.showNotification(S.событие ? 'Скопировано' : 'Скопировано: можно отправить гостю', 'success'); }
        catch { Layout.showNotification('Не удалось скопировать', 'error'); }
        return;
    }
    if (d.com) { S.ком = true; render(); document.querySelector('#payWin [data-note]').focus(); return; }
    if (d.add) { открытьВыбор(); return; }
    if (d.fix) { исправить(d.fix); return; }
    if (d.calc || d.sum) { const г = S.событие, кого = г.связка ? (d.calc || d.sum) : undefined; if (закрыть()) (d.calc ? г.расчёт : г.сводка)(кого); return; }
    if (d.selfAdd) { x.disabled = true; await добавить(d.selfAdd.split(',')); return; }
    if (d.lang) { await FinLang.поставить(d.lang); if (S) render(); return; }
    if (d.bill) { const id = d.bill, событие = S.событие; S.touched = false; open([id], { счёт: true, событие }); return; }
    if (d.refund) { FinParticipants.refundFor(d.refund, обновить); return; }
    if (d.money) { S.счёт = false; S.hist = {}; fill(); render(); return; }
    if (d.card) {
        // списание и отмена начисления — прежняя карточка, поверх; закрыли — суммы здесь свежие
        await FinParticipants.openCardById(d.card);
        const c = document.getElementById('cardModal');
        if (c.open) c.addEventListener('close', () => обновить(), { once: true });
        else Layout.showNotification('Начислений и платежей пока нет', 'info');
        return;
    }
    if (d.step) {
        if (d.step === 'review' && безДенег()) { S.touched = false; закрыть(); return; }
        S.step = d.step; S.payload = null;
    } else if (d.pen) S.pen = S.pen === d.pen ? null : d.pen;
    else if (d.open) S.open[d.open] = !(S.open[d.open] ?? S.people.length === 1);
    else if (d.hist) S.hist[d.hist] = !историяОткрыта(чел(d.hist));
    else if (d.full) { чел(d.full).pay = {}; сброс(); fill(); }
    else if (d.use) { const p = чел(d.use); p.use = !p.use; p.pay = {}; сброс(); fill(); }
    else if (d.rm) { x.disabled = true; await вывести(d.rm); if (!S) return; }
    else if (d.self !== undefined) платитСам(d.self);
    else if (d.out) { x.disabled = true; const id = d.out; платитСам(''); await вывести(id); if (!S) return; }
    else if (d.split) { x.disabled = true; await разбить(); if (!S) return; }
    else if (d.cur) {
        const [i, c] = d.cur.split('|'), r = S.rows[i];
        if (r.cur === c) return;
        S.rows.forEach(q => { if (q !== r) q.t = 1; });
        Object.assign(r, { cur: c, acc: первыйСчёт(c), t: 0, amt: 0 });
        сброс(); fill();
    } else if (d.radd || d.more) {
        const есть = d.more && S.rows.find(q => q.amt && q.cur === d.more);
        S.rows.forEach(q => { q.t = 1; });
        if (есть) есть.amt = r2(есть.amt + вверх(conv(сейчас().d, S.base, d.more, rate), d.more));
        else {
            S.rows = S.rows.filter(q => q.amt);
            const c = d.more || валюты().find(v => !S.rows.some(q => q.cur === v)) || 'INR';
            S.rows.push({ cur: c, acc: первыйСчёт(c), amt: 0 });
            fill();
        }
        сброс();
    } else if (d.del) { S.rows.splice(+d.del, 1); сброс(); fill(); }
    else if (d.over) {
        S.over = d.over; S.ch = [];
        if (d.over === 'change') {
            const c = S.rows.some(q => q.amt && q.cur === S.base) ? S.base : S.rows.find(q => q.amt).cur;
            const лишнее = наСдачу(c) || наСдачу('INR');
            const вал = наСдачу(c) ? c : 'INR';
            S.ch = [{ cur: вал, acc: первыйСчёт(вал, true), amt: лишнее }];
        }
    } else if (d.preto) S.preTo = d.preto;
    else if (d.ccur) { const [i, c] = d.ccur.split('|'), q = S.ch[i]; Object.assign(q, { cur: c, acc: первыйСчёт(c, true), amt: 0 }); q.amt = наСдачу(c); }
    else if (d.cadd) { const c = валюты().find(v => !S.ch.some(q => q.cur === v)) || 'INR'; S.ch.push({ cur: c, acc: первыйСчёт(c, true), amt: наСдачу(c) }); }
    else if (d.cdel) { S.ch.splice(+d.cdel, 1); if (!S.ch.length) S.over = null; }
    else if (d.last !== undefined) S.last = d.last || null;
    else if (d.det) S.det = !S.det;
    else if (d.prefs) { S.свои = !S.свои; }
    else return;
    if (!d.det && !d.prefs && !d.hist && !d.open && !d.pen && !d.step && !d.rm && !d.split && !d.out && d.self === undefined) S.touched = true;
    render();
}
function ввод(ev) {
    if (!S) return;
    const t = ev.target, d = t.dataset;
    if (d.amt) {
        const r = S.rows[d.amt];
        r.amt = Math.max(0, Number(t.value) || 0); r.t = 1; S.touched = true;
        fill();
        const s = сейчас();
        if (s.t !== 'over' || S.over === 'change') сброс();
        // долга нет — новые деньги это предоплата, если не выбрали иначе
        if (!надо() && дали() && !S.over) S.over = 'pre';
        мягко();
    } else if (d.camt) {
        S.ch[d.camt].amt = Math.max(0, Number(t.value) || 0); S.touched = true;
        const s = сейчас(), st = document.querySelector('#payRes [role=status]');
        if (st) { st.className = `text-sm mt-1 ${s.перебор ? 'text-error font-medium' : ''}`; st.innerHTML = остатокСдачи(s); FinLang.перевести(st); }
        низ();
    } else if (d.note) { S.note = t.value; S.touched = true; }
}
function смена(ev) {
    if (!S) return;
    const t = ev.target, d = t.dataset;
    if (d.part) {
        const [id, k] = d.part.split('|'), p = S.people.find(x => x.id === id);
        p.pay[k] = Math.min(долгВида(p, k), Math.max(0, r2(Number(t.value) || 0)));
        S.touched = true; сброс(); fill();
    } else if ((d.acc || d.cacc) && t.value === 'more') {
        // «Другой счёт…» — тот же список, но целиком, и сразу раскрытый
        (d.acc ? S.rows[d.acc] : S.ch[d.cacc]).все = true;
        render();
        const el = document.querySelector(`#payWin [data-${d.acc ? 'acc' : 'cacc'}="${d.acc || d.cacc}"]`);
        el.focus();
        try { el.showPicker(); } catch { /* старый браузер: список откроют нажатием */ }
        return;
    } else if (d.acc) { S.rows[d.acc].acc = t.value; fill(); }
    else if (d.cacc) { S.ch[d.cacc].acc = t.value; return; }
    else if (d.pref) S.pref[d.pref] = t.value;
    else if (d.payer) {
        S.payer = t.value;
        // платить может и не участник группы — тогда главный прежний
        if (вОплате(S.payer)) { S.главный = S.payer; поПорядку(); if (S.связка) сохранитьСвязку(); }
    }
    else if (d.date) {
        S.date = t.value;
        // на эту дату курса может не быть — такие строки убираем
        if (S.date) { S.rows = S.rows.filter(x => валюты().includes(x.cur)); if (!S.rows.length) S.rows = [{ cur: 'INR', acc: первыйСчёт('INR'), amt: 0 }]; }
        сброс(); fill();
    } else return;
    render();
}

window.FinPay = { open };
})();
