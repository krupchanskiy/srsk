// ==================== «ДВИЖЕНИЕ ДЕНЕГ» — новый вид ДДС ====================
// Лента / Сводка / Сравнение / Исправления (решения ВГ 02.01.2027, память dds-redesign-decisions).
// Данные — fin_money_flow() одним запросом: сервер отдаёт только счета, видимые человеку.
// Формы (приход, расход, перевод…) — те же, что в fin-dds.js; здесь только показ и «Изменить»/«Отменить».
//
// Одна строка ленты = одно событие: «выдано и сразу потрачено» слито с тратой, а ошибочная запись
// вместе с отменой спрятана в историю правильной. Суммы по курсу НЕ пересчитываются.
(function () {
'use strict';

// Тексты пишем по-русски прямо в коде: T('…') берёт перевод из money-flow-i18n.js, {0} — подстановка.
// Статьи, счета и комментарии — данные, они остаются как внесены
const LANG = localStorage.getItem('srsk_lang') || 'ru';
const T = (s, ...a) => (LANG !== 'ru' && window.MoneyFlowTexts?.[s]?.[LANG === 'hi' ? 1 : 0] || s).replace(/\{(\d)\}/g, (m, i) => a[i]);
const TA = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, T(v)]));

const SY = { INR: '₹', RUB: '₽', USD: '$', EUR: '€' };
const CN = TA({ INR: 'Рупии', RUB: 'Рубли', USD: 'Доллары', EUR: 'Евро' });
const CO = ['INR', 'RUB', 'USD', 'EUR'];
const MON = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const MN = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'].map(m => T(m));
const MS = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'].map(m => T(m));
const CAFE = TA({ self: 'Самообслуживание', cafe: 'Кафе' });
const TN = TA({ payment: 'Оплата', income: 'Приход', donation: 'Пожертвование', refund: 'Возврат', expense: 'Расход', transfer: 'Перевод', opening: 'Начальный остаток', reversal: 'Отмена', reconciliation_adjustment: 'Сверка' });
const KEYS = TA({ payment: 'Оплата от участника', donation: 'Пожертвование', refund: 'Возврат', opening: 'Начальный остаток', reconciliation_adjustment: 'Сверка', reversal: 'Отмена' });

const esc = s => Layout.escapeHtml(String(s ?? ''));
const R2 = n => Math.round(n * 100) / 100;
const num = n => { n = Math.abs(R2(n)); const [a, b] = (Number.isInteger(n) ? String(n) : n.toFixed(2)).split('.'); return a.replace(/\B(?=(\d{3})+$)/g, ' ') + (b ? ',' + b : ''); };
const fm = (n, c = cur) => num(n) + ' ' + SY[c];                                    // 1 000 ₹
const sg = (n, c = cur) => (n < 0 ? '−' : n > 0 ? '+' : '') + fm(n, c);              // со знаком
const pl = (n, c = cur) => (n < 0 ? '−' : '') + fm(n, c);                           // минус только у минуса
const p2 = n => String(n).padStart(2, '0');
const day = d => +d.slice(8) + ' ' + T(MON[+d.slice(5, 7) - 1]);
const dm = s => s ? s.slice(8, 10) + '.' + s.slice(5, 7) + ', ' + s.slice(11) : '';
const last = (y, m) => new Date(y, m, 0).getDate();
const daysN = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5) + 1;      // обе даты — полночь UTC

// ==================== ДАННЫЕ ====================
let A = [], E = [], opEvent = new Map(), liveIds = new Set();

const nm = n => n ? n.replace(/\s+(дас|дд|деви даси|деви дд|м\.|пр\.)$/, '').trim() : '';
const STOP = new Set(['расход', 'чата', 'рублей', 'рупий', 'рупии', 'купили', 'купила', 'выдано', 'потрачено', 'заказчик', 'сразу']);
const words = s => new Set(((s || '').toLowerCase().match(/[а-яёa-z]{4,}/g) || []).filter(w => !STOP.has(w)));
const common = (a, b) => { const w = words(b); return [...words(a)].some(x => w.has(x)); };
const tot = o => o.p.reduce((a, p) => a + Math.abs(p[1]), 0);
const sgn = o => o.t === 'transfer' ? 0 : (o.p.reduce((a, p) => a + p[1], 0) > 0 ? 1 : -1);
const curOf = o => A[o.p[0][0]].c;
const depOf = o => A[o.p[0][0]].d;

// Дата из текста («за 28.11», «5 декабря»), если она в другом месяце, чем запись
function realDate(text, d) {
    const iso = (y, m, n) => { const x = new Date(y, m - 1, n); return x.getMonth() === m - 1 ? `${y}-${p2(m)}-${p2(n)}` : ''; };
    let out = '';
    for (const m of (text || '').matchAll(/(?<!\d)(\d{1,2})[/.](\d{1,2})[/.](?:20)?(2\d)(?!\d)/g)) { out = iso(2000 + +m[3], +m[2], +m[1]); if (out) break; }
    if (!out) {
        const m = (text || '').match(new RegExp('(?<!\\d)(\\d{1,2}) (' + MON.join('|') + ')'));
        if (m) out = iso(+d.slice(0, 4), MON.indexOf(m[2]) + 1, +m[1]);
    }
    return out && out < d && daysN(out, d) < 121 && out.slice(5, 7) !== d.slice(5, 7) ? day(out) : '';
}

function title(o) {
    const c = (o.c || '').replace(/^Из чата: /, '').replace(/ — (выдано «[^»]+» и сразу потрачено|оплатил «[^»]+»|за департамент «[^»]+»)/, '').trim();
    const who = o.p.find(p => p[3])?.[3] || '', cat = o.p.find(p => p[2])?.[2] || '';
    if (!c) return (TN[o.t] || o.t) + (who ? ': ' + who : cat ? ': ' + cat : '');
    return who && !c.includes(who) ? c + ' · ' + who : c;
}

// «Выдано и сразу потрачено»: перевод той же заявки или того же мгновения на ту же сумму
function mergePairs(list) {
    const groups = new Map(), used = new Set(), ch = new Map();
    for (const o of list) { const k = o.dr && !/^i[np]/.test(o.dr) ? o.dr : o.ep; (groups.get(k) || groups.set(k, []).get(k)).push(o); }
    for (const G of groups.values()) for (const x of G) {
        if (x.t !== 'expense' || new Set(x.p.map(p => p[0])).size !== 1) continue;
        const acc = x.p[0][0], amt = -x.p.reduce((a, p) => a + p[1], 0);
        const inn = G.filter(o => o !== x && ['transfer', 'payment'].includes(o.t) && !used.has(o.id))
            .map(o => [o, o.p.filter(p => p[0] === acc).reduce((a, p) => a + p[1], 0)]).filter(z => z[1] > 0);
        const one = inn.filter(z => Math.abs(z[1] - amt) < .01).sort((a, b) => Math.abs(a[0].n - x.n) - Math.abs(b[0].n - x.n));
        const pick = one.length ? [one[0]] : inn.length > 1 && Math.abs(inn.reduce((a, z) => a + z[1], 0) - amt) < .01 ? inn : [];
        for (const [o] of pick) { used.add(o.id); (ch.get(x.id) || ch.set(x.id, []).get(x.id)).push(o); }
    }
    return list.filter(o => !used.has(o.id)).map(o => [o, ch.get(o.id) || []]);
}

function build(J) {
    A = J.acc.map((a, i) => ({ i, id: a[0], n: a[1] || T('закрытый счёт'), c: a[2], d: a[3] || '', vis: a[4], s: (a[1] || T('закрытый счёт')).replace(/\s*\([₹₽$€]\)$/, '') }));
    const L = J.ops.map((o, n) => ({
        n, id: o[0], t: o[1], d: o[2], cr: o[3], ep: Number(o[4]), c: o[5], r: o[6], rev: o[7], orig: o[8], by: nm(o[9]), au: nm(o[10]), mt: o[11] || '', dr: o[12], att: o[14],
        p: o[13].map(x => [x[0], Number(x[1]), x[2] || '', nm(x[3]), nm(x[4]), x[5] || '', x[6] || '', x[7] || '', x[8], x[9]])
    })).sort((a, b) => a.d.localeCompare(b.d) || a.ep - b.ep || a.n - b.n);
    const byId = new Map(L.map(o => [o.id, o])), revOf = new Map(L.filter(o => o.t === 'reversal').map(o => [o.orig, o]));
    // Деньги вернулись позже (отмена другой датой): это два настоящих движения, обе строки остаются
    const later = o => { const r = revOf.get(o.id); return r && r.d !== o.d; };
    const live = mergePairs(L.filter(o => o.t === 'reversal' ? byId.has(o.orig) && byId.get(o.orig).d !== o.d : !o.rev || later(o)));
    const dead = mergePairs(L.filter(o => o.rev && !later(o)));

    const liveBy = new Map(live.map(x => [x[0].id, x[0]])), parent = new Map();
    for (const [o, ch] of live) ch.forEach(x => parent.set(x.id, o.id));
    const links = new Map(J.links.map(k => [k[0], { to: k[1], final: k[2] }]));
    // Записанная замена могла потом сама измениться — идём по цепочке до действующей
    const follow = id => { const seen = new Set(); while (id && !seen.has(id)) { seen.add(id); const x = parent.get(id) || id; if (liveBy.has(x)) return liveBy.get(x); id = links.get(x)?.to; } return null; };

    const hist = new Map(), lone = [], taken = new Set();
    for (const [o, ch] of dead) {
        const R = revOf.get(o.id), link = links.get(o.id), h = { o, R, ch };
        let to = null, near = false;
        if (link) to = link.final ? null : follow(link.to);
        else if (R) {
            // Старые отмены связи не имеют — ищем замену по времени, автору, сумме и словам
            const C = [];
            for (const [n] of live) {
                if (taken.has(n.id) || n.t === 'reversal' || sgn(n) !== sgn(o)) continue;
                const cx = curOf(n) !== curOf(o), eq = Math.abs(tot(n) - tot(o)) < .01, gap = n.ep - R.ep;
                const same = n.ep === R.ep || (n.dr && n.dr === o.dr && gap >= 0);
                const close = gap >= 0 && gap <= 900 && n.by === R.by && n.t === o.t && (common(n.c, o.c) || eq);
                const fixedCur = gap >= 0 && gap <= 4 * 86400 && n.t === o.t && eq && cx && depOf(n) === depOf(o) && depOf(o) && common(n.c, o.c);
                if (cx && !eq && o.t !== 'transfer') continue;
                if (same || close || fixedCur) C.push([same ? 0 : 1, n.c === o.c ? 0 : 1, Math.abs(tot(n) - tot(o)), n.ep, n.n, n]);
            }
            C.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3] || a[4] - b[4]);
            if (C.length) { to = C[0][5]; near = C[0][0] === 1; }
        }
        if (to) { taken.add(to.id); (hist.get(to.id) || hist.set(to.id, []).get(to.id)).push({ ...h, near }); }
        else lone.push({ ...h, final: !!link?.final, moved: !!link && !link.final });
    }

    const leg = o => [o.t === 'reversal' ? 'rev:' + byId.get(o.orig).t : o.t, o.p];
    const hh = h => ({ id: h.o.id, c: title(h.o), d: h.o.d, t: h.o.t, cr: h.o.cr, by: h.o.by, au: h.o.au, mt: h.o.mt, l: [leg(h.o)], rc: h.R?.cr || '', rb: h.R?.by || '', r: (h.R?.r || h.R?.c || ''), near: h.near, final: h.final, moved: h.moved });
    const ev = (o, ch, k) => ({ id: o.id, n: L.indexOf(o), d: o.d, t: o.t, c: title(o), raw: o.c || '', au: o.au, by: o.by, cr: o.cr, mt: o.mt, att: o.att, l: [leg(o), ...ch.map(leg)], ch: ch.map(x => x.id),
        rd: realDate(o.c, o.d), back: later(o) ? revOf.get(o.id).d : '', ...k });
    E = [...live.map(([o, ch]) => ev(o, ch, { h: (hist.get(o.id) || []).sort((a, b) => a.o.ep - b.o.ep).map(hh) })),
         ...lone.map(h => ev(h.o, h.ch, { x: hh(h) }))].sort((a, b) => a.n - b.n);
    // Любая запись (перевод пары, отменённая, сама отмена) ведёт к своему событию
    opEvent = new Map();
    for (const e of E) [e.id, ...e.ch, ...(e.h || []).map(h => h.id)].forEach(id => opEvent.set(id, e));
    for (const [id, r] of revOf) if (!opEvent.has(r.id) && opEvent.has(id)) opEvent.set(r.id, opEvent.get(id));
    liveIds = new Set(live.map(x => x[0].id));
}

// ==================== СОСТОЯНИЕ ====================
let root, ro = true, page = null, active = false;
// Страница департамента: { name, accounts } — только его счета и только просмотр
let dept = null, boxes = new Set();
let TODAY, D0, D9, MM = [], YY = [], RG = [], LG = [];
let scope = 'all', cur = 'INR', from, to, view = 'list', tab = 'all', so = 0, dir = -1, sel = null, grp = '', flt = null;
let op = new Set(), lim = 60, ask = false, exp = {}, cmpk = 'out', all = true, ACT = [], gr = false, src = '', back = null, why = '', C = {};
let mode = 'two', pa, pb, rg, it = null, free = {}, extra = new Map(), waiting = [], pendingLink = null, tipTimer;
const $ = k => root.querySelector('.mf-' + k);
const mix = () => all && (!flt || flt.multi) && ACT.length > 1;
// Зачёт трат ретрита на счёт спонсора (740): долг уменьшился, но денег никто не приносил — не «Пришло»
const isOffset = p => FinUtils.refs.categories.some(c => c.id === p[8] && /^sponsor_/.test(c.code || ''));
// Зачёт программа пересчитывает сама — у его отмены замену не ищем
const needFix = e => !dept && e.x && !e.x.final && !e.x.moved && !e.l[0][1].every(isOffset);
// У департамента временная «Касса ДДС» — отдельно от его денег (ВГ 19.10)
const inS = () => scope === 'all' ? i => A[i].vis && !boxes.has(A[i].id) : scope === 'box' ? i => boxes.has(A[i].id) : scope === 'com' ? i => A[i].vis && !A[i].d : scope.startsWith('a:') ? i => A[i].id === scope.slice(2) : i => A[i].vis && A[i].d === scope;
const oneAcc = () => scope.startsWith('a:') ? A.find(a => a.id === scope.slice(2)) : null;
const scopeDept = () => oneAcc() ? oneAcc().d : ['all', 'com'].includes(scope) ? '' : scope;
// Видны не все счета (глава департамента) — это не «все деньги ШРСК»
const allName = () => A.every(a => a.vis) ? T('Все деньги ШРСК') : T('Все мои счета');
const scopeName = () => scope === 'all' ? dept?.name || allName() : scope === 'box' ? T('Касса ДДС') : scope === 'com' ? T('Общие кассы и счета') : oneAcc()?.n || scope;

function monthOf(d) { const y = +d.slice(0, 4), m = +d.slice(5, 7); return [`${y}-${p2(m)}-01`, `${y}-${p2(m)}-${last(y, m)}`]; }
function calendar() {
    TODAY = FinUtils.todayISO();
    D0 = E[0]?.d || TODAY;
    D9 = E.reduce((a, e) => e.d > a ? e.d : a, TODAY);
    MM = [];
    for (let y = +D0.slice(0, 4), m = +D0.slice(5, 7); `${y}-${p2(m)}` <= D9.slice(0, 7); m === 12 ? (y++, m = 1) : m++)
        MM.push([...monthOf(`${y}-${p2(m)}-01`), MN[m - 1] + ' ' + y, MS[m - 1] + (m === 1 || !MM.length ? ' ' + y : '')]);
    YY = [...new Set(MM.map(m => m[0].slice(0, 4)))].map(y => [y + '-01-01', y + '-12-31', T('Год {0}', y), y]);
    RG = [...MM].reverse().map(m => [m[0] + '|' + m[1], m[2]]);
    const q = MM.slice(-4, -1);
    LG = [[TODAY + '|' + TODAY, T('Сегодня')], ...(q.length === 3 ? [[q[0][0] + '|' + q[2][1], T('Три прошлых месяца')]] : []), ...[...YY].reverse().map(y => [y[0] + '|' + y[1], y[2]]), [D0 + '|' + D9, T('Всё время')]];
}
const known = v => [...LG, ...RG].some(x => x[0] === v);
const perOpt = v => `<optgroup label="${T('Месяц')}">${RG.map(x => `<option value="${x[0]}" ${x[0] === v ? 'selected' : ''}>${x[1]}</option>`).join('')}</optgroup>
    <optgroup label="${T('Другой срок')}">${LG.map(x => `<option value="${x[0]}" ${x[0] === v ? 'selected' : ''}>${x[1]}</option>`).join('')}</optgroup>
    <option value="" ${known(v) ? '' : 'selected'}>${T('С даты по дату')}</option>`;
const perName = (a, b) => ([...LG, ...RG].find(x => x[0] === a + '|' + b) || [0, a === b ? day(a) : day(a) + ' – ' + day(b)])[1];
const endLabel = () => to >= TODAY ? T('сейчас') : T('на {0}', day(to));

// ==================== РАСЧЁТ ====================
// Вклад операции в выбранные счета: in — пришло, out — ушло, ex — обмен валют, of — зачёт спонсора без денег, mv — перемещение внутри выбранного
function parts(e, S) {
    const o = [];
    for (const [t, ps] of e.l) {
        const m = ps.filter(p => S(p[0]));
        if (!m.length) continue;
        if (t === 'transfer' || t === 'rev:transfer') {
            const by = {};
            m.forEach(p => by[A[p[0]].c] = (by[A[p[0]].c] || 0) + p[1]);
            const ks = Object.keys(by), ot = ps.filter(p => !S(p[0]));
            for (const c of ks) {
                const v = R2(by[c]);
                if (!v) { const mv = m.filter(p => p[1] > 0 && A[p[0]].c === c).reduce((a, p) => a + p[1], 0); if (ps.length > 1) o.push({ c, v: mv, k: 'mv', key: T('Перемещение') }); }
                else if (ks.length > 1 && !ot.length) o.push({ c, v, k: 'ex', key: T('Обмен') });
                else {
                    const n = [...new Set(ot.map(p => A[p[0]]))], x = n.some(a => a.c !== c);
                    o.push({ c, v, k: v > 0 ? 'in' : 'out', key: (x ? `${T('Обмен')}: ` : v > 0 ? `${T('Из')}: ` : `${T('Передано')}: `) + (n.map(a => x ? a.n : a.s).join(', ') || T('другой счёт')) });
                }
            }
        } else for (const p of m) {
            const base = t.replace('rev:', ''), k = isOffset(p) ? 'of' : base === 'reconciliation_adjustment' ? (p[1] < 0 ? 'out' : 'in') : base === 'expense' || base === 'refund' ? 'out' : 'in';
            o.push({ c: A[p[0]].c, v: p[1], k, key: p[2] || KEYS[base] || T('Без статьи'), obj: p[5], cat: p[8], oid: p[9], cafe: p[6] });
        }
    }
    return o;
}
// Отбор по статье (из сводки) или по ссылке с других страниц (статья, ретрит, точка кафе)
const fits = p => !flt || (flt.k ? p.k === flt.k && p.key === flt.key : (!flt.cat || p.cat === flt.cat) && (!flt.obj || p.oid === flt.obj) && (!flt.cafe || p.cafe === flt.cafe));

function calc(a = from, b = to) {
    const S = inS(), r = {}, L = [];
    CO.forEach(c => r[c] = { b: 0, in: 0, out: 0, ex: 0, of: 0, ki: {}, ko: {}, kf: {}, n: 0, ac: {}, hd: {} });
    A.forEach(x => { if (S(x.i)) r[x.c].ac[x.i] = 0; });
    for (const e of E) {
        if (e.d > b) continue;
        const ps = parts(e, S);
        if (!ps.length) continue;
        const gone = !!e.x;
        if (!gone) for (const l of e.l) for (const p of l[1]) if (S(p[0])) {
            const q = r[A[p[0]].c];
            q.ac[p[0]] += p[1];
            if (p[4]) q.hd[p[4]] = (q.hd[p[4]] || 0) + p[1];
        }
        if (e.d < a) { if (!gone) ps.forEach(p => { if (p.k !== 'mv') r[p.c].b += p.v; }); continue; }
        const by = {};
        ps.forEach(p => {
            const z = by[p.c] = by[p.c] || { i: 0, o: 0, x: 0, f: 0, m: 0, ks: [] };
            if (p.k === 'in') z.i += p.v; else if (p.k === 'out') z.o -= p.v; else if (p.k === 'ex') z.x += p.v; else if (p.k === 'of') z.f += p.v; else z.m += p.v;
            z.ks.push(p);
            if (gone) return;
            const q = r[p.c];
            q.n++;
            if (p.k === 'in') { q.in += p.v; q.ki[p.key] = (q.ki[p.key] || 0) + p.v; }
            else if (p.k === 'out') { q.out -= p.v; q.ko[p.key] = (q.ko[p.key] || 0) - p.v; }
            else if (p.k === 'ex') q.ex += p.v;
            else if (p.k === 'of') { q.of += p.v; q.kf[p.key] = (q.kf[p.key] || 0) + p.v; }
        });
        // Остаток после операции — по каждому задействованному счёту (ВГ 02.01.2027); нетронутые в итоге — только если других нет
        const dl = {};
        for (const l of e.l) for (const p of l[1]) if (S(p[0])) dl[p[0]] = R2((dl[p[0]] || 0) + p[1]);
        const ab = gone ? [] : Object.entries(dl).map(([i, v]) => ({ i, v, b: R2(r[A[i].c].ac[i]) })).sort((a, b) => a.v - b.v);
        L.push({ e, by, ab: ab.some(z => z.v) ? ab.filter(z => z.v) : ab });
    }
    CO.forEach(c => r[c].e = R2(r[c].b + r[c].in - r[c].out + r[c].ex + r[c].of));
    return { r, L };
}

// Стрелка у счёта в «Остатке» — только где по сумме не видно, откуда и куда: перевод, обмен, зачёт (ВГ 02.01.2027)
const arr = (x, z) => { const y = x.by[A[z.i].c]; return !z.v || !y || y.i || y.o ? '' : `<svg class="${z.v > 0 ? 'in' : 'ou'}" width="13" height="13" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="3" role="img" aria-label="${z.v > 0 ? T('Пришло') : T('Ушло')}"><path stroke-linecap="round" stroke-linejoin="round" d="${z.v > 0 ? 'M12 20V4m-7 7 7-7 7 7' : 'M12 4v16m7-7-7 7-7-7'}"/></svg> `; };
const payer = e => { const m = e.l.filter(x => x[0] === 'transfer').flatMap(x => x[1]).filter(p => p[1] < 0); return e.t === 'expense' && m.length ? A[m[0][0]] : null; };
const accName = e => {
    const p = e.l[0][1], f = s => A[(p.find(x => x[1] * s > 0) || p[0])[0]];
    if (e.t !== 'transfer') return [...new Set(p.map(x => A[x[0]].s))].join(', ');
    const k = f(-1).s === f(1).s ? 'n' : 's';
    return f(-1)[k] + ' → ' + f(1)[k];
};
const person = e => e.au || e.by || '';
function val(x, c = cur) {
    const z = x.by[c];
    if (flt) return z.ks.filter(fits).reduce((a, p) => a + p.v, 0);
    if (tab === 'in') return z.i;
    if (tab === 'out') return -z.o;
    if (tab === 'mv') return z.m || z.x || z.f;
    return z.o ? -z.o : z.i || z.x || z.f || z.m;
}
const neutral = (x, c = cur) => { const z = x.by[c]; return !z.i && !z.o && !z.x; };
const amt = l => { const p = l[0][1], s = p.find(x => x[1] < 0) || p[0]; return l[0][0].endsWith('transfer') ? fm(s[1], A[s[0]].c) : sg(p.reduce((a, x) => a + x[1], 0), A[p[0][0]].c); };
const evCur = l => A[l[0][1][0][0]].c;
const fixedCur = e => (e.h || []).find(h => evCur(h.l) !== evCur(e.l));

// ==================== ПОИСК ====================
// «ё» и «е» — одно и то же; несколько слов ищем в любом порядке; сумму можно писать со знаком валюты
const nrm = s => s.toLowerCase().replace(/ё/g, 'е').replace(/[\u00a0\u202f]/g, ' ');
const digits = q => q.replace(/[\s₹₽$€]/g, '');
function hl(s, q) {
    if (!q) return esc(s);
    const n = nrm(s), W = n.includes(q) ? [q] : q.split(/\s+/).filter(w => w.length > 1);
    if (!W.length || n.length !== s.length) return esc(s);
    let out = '', at = 0;
    for (const m of n.matchAll(new RegExp(W.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g'))) { out += esc(s.slice(at, m.index)) + '<mark>' + esc(s.slice(m.index, m.index + m[0].length)) + '</mark>'; at = m.index + m[0].length; }
    return out + esc(s.slice(at));
}
function match(e, q, q2, c) {
    if (!q) return true;
    const sum = w => /^\d+([.,]\d+)?$/.test(w) && e.l.some(l => l[1].some(p => (!c || A[p[0]].c === c) && Math.abs(Math.abs(p[1]) - w.replace(',', '.')) < .01));
    if (sum(q2)) return true;
    const text = nrm([e.c, e.au, e.by, e.rd, accName(e), payer(e)?.s, ...e.l.flatMap(l => l[1].flatMap(p => [p[2], p[3], p[5], CAFE[p[6]], p[7]])), ...(e.h || []).map(h => h.r + ' ' + h.c), e.x?.r]
        .filter(Boolean).join(' '));
    return text.includes(q) || /\s/.test(q) && !/^[\d\s.,₹₽$€]+$/.test(q) && q.split(/\s+/).every(w => text.includes(w) || sum(w));
}

// ==================== ГРАФИК ====================
const nice = m => { if (!m) return 1; const k = 10 ** Math.floor(Math.log10(m)); return [1, 1.5, 2, 3, 4, 5, 7.5, 10].find(x => x * k >= m) * k; };
// Столбики: вверх пришло, вниз ушло; bs = [подпись, пришло, ушло, с, по, полное имя]
function bars(bs, tall) {
    const mi = Math.max(...bs.map(b => b[1]), 0), mo = Math.max(...bs.map(b => b[2]), 0);
    if (!mi && !mo) return `<p class="s">${T('За этот период пусто.')}</p>`;
    const N = nice(Math.max(mi, mo)), wide = innerWidth > 860, nl = bs.length <= 8 && wide;
    const H = (tall ? 210 : 150) - (nl ? (mi ? 20 : 0) + (mo ? 20 : 0) : 0);
    const u = mi ? Math.max(mi / (mi + mo), .12) : 0, uh = mo ? Math.min(u, .88) * H : H, dh = H - uh;
    const mx = Math.max(mi / (uh || 1), mo / (dh || 1), N / H / 2), st = Math.ceil(bs.length / (wide ? 16 : 6)), ht = v => v > 0 ? Math.max(v / mx, 2) : 0;
    return `<div class="cb ${tall ? 'tall' : ''} ${mi && mo ? '' : 'only'}">${bs.map(b => `<button data-bf="${b[3]}" data-bt="${b[4]}"
        data-tip="${esc(b[5] + (mi ? `|${T('Пришло')} ` + fm(b[1]) : '') + (mo ? `|${T('Ушло')} ` + fm(b[2]) : ''))}" aria-label="${esc(b[5] + `: ${T('пришло')} ` + fm(b[1]) + `, ${T('ушло')} ` + fm(b[2]))}">
        <span class="up" style="height:${uh + (nl && mi ? 20 : 0)}px">${nl && b[1] ? `<b style="bottom:${ht(b[1])}px">${num(Math.round(b[1]))}</b>` : ''}<i style="height:${ht(b[1])}px"></i></span>
        <span class="dn" style="height:${dh + (nl && mo ? 20 : 0)}px"><i style="height:${ht(b[2])}px"></i>${nl && b[2] ? `<b style="top:${ht(b[2])}px">${num(Math.round(b[2]))}</b>` : ''}</span></button>`).join('')}</div>
        <div class="xl">${bs.map((b, i) => `<span>${i % st ? '' : b[0]}</span>`).join('')}</div>`;
}
const legend = (i, o) => (i ? `<span class="lg"><i style="background:#2e8b61"></i>${T('пришло')}</span>` : '') + (o ? `<span class="lg"><i style="background:#9c3848"></i>${T('ушло')}</span>` : '');
function buckets(a, b) {
    if (daysN(a, b) > 62) return MM.filter(m => m[1] >= a && m[0] <= b).map(m => [m[3], 0, 0, m[0] < a ? a : m[0], m[1] > b ? b : m[1], m[2]]);
    const o = [];
    for (let t = Date.parse(a); t <= Date.parse(b); t += 864e5) {
        const d = new Date(t).toISOString().slice(0, 10);       // полночь UTC → та же дата
        o.push([daysN(a, b) > 31 ? +d.slice(8) + '.' + d.slice(5, 7) : String(+d.slice(8)), 0, 0, d, d, day(d)]);
    }
    return o;
}
function graph(live) {
    const bk = buckets(from, to);
    live.forEach(x => {
        const b = bk.find(b => x.e.d >= b[3] && x.e.d <= b[4]);
        if (!b) return;
        const z = x.by[cur], v = val(x);
        if (flt) v > 0 ? b[1] += v : b[2] -= v;
        else if (tab === 'mv') b[1] += Math.abs(v);
        else { if (tab !== 'out') b[1] += z.i; if (tab !== 'in') b[2] += z.o; }
    });
    const m = daysN(from, to) > 62, q = $('q').value.trim();
    return `<div class="box chart"><div class="r"><h3>${flt ? esc(flt.key) : q && view === 'list' ? `${T('Найдено')}: ` + esc(q) : (m ? T('По месяцам') : T('По дням'))}${ACT.length > 1 ? ', ' + CN[cur].toLowerCase() : ''}</h3>
        ${legend(bk.some(b => b[1] > 0), bk.some(b => b[2] > 0))}<span class="s">${m ? T('Нажмите на столбик, откроется этот месяц') : T('Нажмите на столбик, откроется этот день')}</span></div>${bars(bk)}</div>`;
}

// ==================== ШАПКА С ИТОГАМИ ====================
function drawHead() {
    const r = C.r, act = CO.filter(c => r[c].n || Math.abs(r[c].b) > .004 || Math.abs(r[c].e) > .004);
    if (act.length && !act.includes(cur)) cur = act[0];
    ACT = act;
    const ex = act.some(c => Math.abs(r[c].ex) > .004), of = act.some(c => Math.abs(r[c].of) > .004), q = r[cur], cols = `style="--n:${4 + ex + of}"`, was = T('Было на {0}', day(from));
    const panel = (id, h, total, o, k) => {
        const a = Object.entries(o).filter(x => Math.abs(x[1]) > .004).sort((x, y) => y[1] - x[1]), v = exp[id] ? a : a.slice(0, 6);
        return `<section class="box ${exp['o' + id] ? 'op' : ''}"><h2 data-o="${id}"><span>${h}</span><span>${pl(total)}</span></h2><div class="bd">${v.map(x =>
            `<button class="ln" data-fk="${k}" data-fv="${esc(x[0])}"><span>${esc(x[0])}</span><span>${pl(x[1])}</span></button>`).join('') || `<p class="s">${T('Ничего не было')}</p>`}${
            a.length > 6 ? `<button class="more" data-e="${id}">${exp[id] ? T('Свернуть') : T('Ещё {0}', a.length - 6)}</button>` : ''}</div></section>`;
    };
    const single = Object.keys(q.ac).length === 1, hs = Object.entries(q.hd).filter(h => Math.abs(h[1]) > .004).sort((a, b) => b[1] - a[1]);
    const rest = R2(q.e - hs.reduce((a, h) => a + h[1], 0));
    // Остаток = кассы + выданное, за что ещё не отчитались − долги ШРСК (ВГ 02.01.2027)
    const split = scope === 'all' && !dept;
    const group = i => { const a = A[i], id = a.id; return FinUtils.refs.debtorAccounts?.some(x => x.account_id === id) ? 3 : (FinUtils.refs.accounts.find(x => x.account_id === id)?.kind || (a.d ? 'custodial' : 'real')) === 'real' ? 0 : r[a.c].ac[i] < 0 ? 2 : 1; };
    const GN = [T('В кассах и на счетах'), T('На руках, ещё не отчитались'), T('ШРСК должен'), T('Дали в долг')];
    const acLines = (c, L) => L.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).map(x => `<button class="ln" data-a="${A[x[0]].id}"><span>${esc(A[x[0]].s)}</span><span>${pl(x[1], c)}</span></button>`).join('');
    const groups = c => { const L = Object.entries(r[c].ac).filter(x => Math.abs(x[1]) > .004); return GN.map((n, g) => [n, L.filter(x => group(x[0]) === g), g]).filter(z => z[1].length).map(([n, z, g]) => `<div class="gc q${g}"><div class="ln gh"><span>${n}</span><span>${pl(R2(z.reduce((a, x) => a + x[1], 0)), c)}</span></div>${acLines(c, z)}</div>`).join(''); };
    const places = () => {
        if (!split) return '';
        const cash = c => R2(Object.entries(r[c].ac).filter(x => group(x[0]) === 0).reduce((a, x) => a + x[1], 0));
        const C0 = mix() ? act : [cur];
        return `<div class="box pl"><button class="plb" data-e="where" aria-expanded="${!!exp.where}"><b>${T('Где эти деньги')} ${exp.where ? '▴' : '▾'}</b><span class="s">${T('В кассах и на счетах')}: ${C0.map(c => pl(cash(c), c)).join(', ')}</span></button>${
            exp.where ? `<div class="plg">${C0.map(c => `<section><div class="ln tt"><span>${CN[c]}</span><span>${pl(r[c].e, c)}</span></div>${groups(c)}</section>`).join('')}</div>` : ''}</div>`;
    };
    const where = single && hs.length
        ? [...hs, ...(Math.abs(rest) > .01 ? [[T('Не указано'), rest]] : [])].map(h => `<div class="ln"><span>${esc(h[0])}</span><span>${pl(h[1])}</span></div>`).join('')
        : split ? groups(cur) : Object.entries(q.ac).filter(x => Math.abs(x[1]) > .004).sort((a, b) => b[1] - a[1]).map(x => `<button class="ln" data-a="${A[x[0]].id}"><span>${esc(A[x[0]].s)}</span><span>${pl(x[1])}</span></button>`).join('');

    $('per').hidden = view === 'cmp';
    $('dts').hidden = view === 'cmp' || !!$('per').value;
    const seg = act.length > 1
        ? `<span class="seg">${view === 'list' ? `<button data-all aria-pressed="${mix()}">${T('Все')}</button>` : ''}${act.map(c => `<button data-cur="${c}" aria-pressed="${!(view === 'list' && mix()) && c === cur}" aria-label="${CN[c]}">${SY[c]}</button>`).join('')}</span>`
        : `<span class="s">${CN[cur]}</span>`;
    let h = '';
    if (view === 'cmp') h = act.length > 1 ? `<div style="margin:12px 0">${seg}</div>` : '';
    else if (view === 'list' && mix()) h = `<div class="box st al">${seg}<table class="mx"><tr><th></th><th class="nom">${was}</th><th>${T('Пришло')}</th><th>${T('Ушло')}</th>${ex ? `<th class="nom">${T('Обмен валют')}</th>` : ''}${of ? `<th class="nom">${T('Зачёт спонсора')}</th>` : ''}<th>${T('Осталось')}<span class="nom"> ${endLabel()}</span></th></tr>${act.map(c => {
        const z = r[c];
        return `<tr><td>${CN[c]}</td><td class="nom">${pl(z.b, c)}</td><td class="in">${z.in ? sg(z.in, c) : fm(0, c)}</td><td class="ou">${z.out ? sg(-z.out, c) : fm(0, c)}</td>${ex ? `<td class="nom">${z.ex ? sg(z.ex, c) : fm(0, c)}</td>` : ''}${of ? `<td class="nom">${z.of ? sg(z.of, c) : fm(0, c)}</td>` : ''}<td>${pl(z.e, c)}</td></tr>`;
    }).join('')}</table></div>${places()}`;
    else if (view === 'list') h = `<div class="box st">${seg}<span class="nom"><small class="s">${was}</small><b>${pl(q.b)}</b></span><span><small class="s">${T('Пришло')}</small><b class="in">${q.in ? sg(q.in) : fm(0)}</b></span><span><small class="s">${T('Ушло')}</small><b class="ou">${q.out ? sg(-q.out) : fm(0)}</b></span>${
        Math.abs(q.ex) > .004 ? `<span class="nom"><small class="s">${T('Обмен валют')}</small><b>${sg(q.ex)}</b></span>` : ''}${Math.abs(q.of) > .004 ? `<span class="nom"><small class="s">${T('Зачёт спонсора')}</small><b>${sg(q.of)}</b></span>` : ''}<span><small class="s">${T('Осталось')} ${endLabel()}</small><b>${pl(q.e)}</b></span></div>${places()}`;
    else if (view === 'sum') h = `<div class="box" style="margin:12px 0;overflow:hidden"><div class="cur ch" ${cols}><span>${esc(scopeName())}</span><span>${was}</span><span>${T('Пришло')}</span><span>${T('Ушло')}</span>${ex ? `<span>${T('Обмен валют')}</span>` : ''}${of ? `<span>${T('Зачёт спонсора')}</span>` : ''}<span>${T('Осталось')} ${endLabel()}</span></div>${act.map(c => {
        const z = r[c], zero = '0 ' + SY[c];
        return `<button class="cur" ${cols} data-cur="${c}" aria-pressed="${c === cur}"><b>${CN[c]}</b><span><small>${T('Было')}</small><b>${pl(z.b, c)}</b></span><span><small>${T('Пришло')}</small><b class="in">${z.in ? sg(z.in, c) : zero}</b></span><span><small>${T('Ушло')}</small><b class="ou">${z.out ? sg(-z.out, c) : zero}</b></span>${
            ex ? `<span><small>${T('Обмен валют')}</small><b>${z.ex ? sg(z.ex, c) : zero}</b></span>` : ''}${of ? `<span><small>${T('Зачёт спонсора')}</small><b>${z.of ? sg(z.of, c) : zero}</b></span>` : ''}<span><small>${T('Осталось')}</small><b>${pl(z.e, c)}</b></span></button>`;
    }).join('') || `<p style="padding:16px">${T('За этот период движения денег не было.')}</p>`}</div>`;
    $('top').innerHTML = h;
    why = `<div class="why">${panel('i', T('Откуда пришло'), q.in, q.ki, 'in')}${panel('u', T('На что ушло'), q.out, q.ko, 'out')}
        <section class="box ${exp.oz ? 'op' : ''}"><h2 data-o="z"><span>${single && hs.length ? T('У кого на руках') : T('Где лежат деньги')}</span><span>${pl(q.e)}</span></h2><div class="bd">${where || `<p class="s">${T('Остатка нет')}</p>`}</div></section></div>${Object.entries(q.kf).map(x => `<button class="box ln zf" data-fk="of" data-fv="${esc(x[0])}"><span>${T('Зачёт без денег')}: ${esc(x[0])}</span><span>${sg(x[1])}</span></button>`).join('')}`;
}

// ==================== СВОДКА ====================
function drawSum() {
    flt = null; tab = 'all';
    $('body').innerHTML = graph(C.L.filter(x => x.by[cur] && !x.e.x)) + why + `<p class="s">${T('Нажмите на любую строку, откроются её операции.')}</p>`;
}

// ==================== КАРТОЧКА ОПЕРАЦИИ ====================
const legRows = l => l.flatMap(x => x[1]).map(p => {
    const about = [p[2], CAFE[p[6]], p[5], p[3], p[7], p[4] && `${T('на руках')}: ` + p[4]].filter(Boolean).join(', ');
    return `<div class="l"><span>${esc(A[p[0]].n)}${about ? `<br><span class="s">${esc(about)}</span>` : ''}</span><span>${sg(p[1], A[p[0]].c)}</span></div>`;
}).join('');
// Неверная запись и её отмена: кто, когда, почему
const chain = (h, now) => `<div class="l"><span>${dm(h.cr)}. ${T('Внесли')}${h.c && now && h.c !== now.c ? ': «' + esc(h.c) + '»' : ''}<br><span class="s">${esc(h.au ? T('{0} в чате, провёл {1}', h.au, h.by || T('бот')) : h.by || T('Автоматически'))}</span></span><s class="s">${amt(h.l)}</s></div>
    <div class="l"><span>${dm(h.rc)}. ${T('Отменили')}<br><span class="s">${esc(h.rb)}${h.r ? ': «' + esc(h.r) + '»' : ''}</span></span><span></span></div>`;
const isMoneyForm = e => ['expense', 'income', 'donation', 'transfer'].includes(e.t) && (e.t === 'transfer' || e.l[0][1].length === 1);
// Отменено с причиной «валюта» — предлагаем ту же сумму в другой валюте того же департамента
function otherCur(e) {
    if (!/валют/i.test(e.x?.r || '') || e.t === 'transfer') return null;
    const a = A[e.l[0][1][0][0]], c = a.c === 'INR' ? 'RUB' : 'INR';
    return A.find(b => b.vis && b.d === a.d && b.c === c && (a.d || b.s === a.s)) || null;
}
const loneButtons = e => {
    const o = otherCur(e);
    return `${o ? `<button class="bt m" data-redo="${e.id}" data-acc="${o.id}">${T('Внести как {0}', fm(e.l[0][1][0][1], o.c))}</button>` : ''}
        ${['expense', 'income', 'donation', 'transfer'].includes(e.t) ? `<button class="bt" data-redo="${e.id}">${T('Внести правильную')}</button>` : ''}
        <button class="bt" data-pick="${e.id}">${T('Указать замену')}</button>
        ${e.x.final ? '' : `<button class="bt" data-final="${e.id}">${T('Отменено насовсем')}</button>`}`;
};
const loneTag = e => dept && !e.x.final && !e.x.moved ? `<span class="t">${T('отменено')}</span>` : e.x.final ? `<span class="t">${T('отменено насовсем')}</span>` : e.x.moved ? `<span class="t">${T('отменено, перенесено на другой счёт')}</span>` : `<span class="t y">${T('отменено, замена не указана')}</span>`;

function card(x) {
    const e = x.e, hist = e.h || [], more = extra.get(e.id);
    let h = `<button class="bt back" data-x>← ${T('Назад к списку')}</button><button class="x" data-x aria-label="${T('Закрыть')}">×</button><h2>${esc(e.c)}</h2>
        <p class="s">${esc(TN[e.t] || e.t)}, ${day(e.d)} ${e.d.slice(0, 4)}</p>
        ${e.x ? `<p>${loneTag(e)}</p>` : ''}${e.back ? `<p><span class="t y">${T('деньги вернулись {0}', day(e.back))}</span></p>` : ''}${e.rd ? `<p><span class="t y">${T('в тексте')}: ${e.rd}</span></p>` : ''}
        <h3>${T('Как прошли деньги')}</h3>${legRows([...e.l].reverse())}${more?.lines || ''}
        <h3>${T('История')}</h3>${hist.map(z => chain(z, e)).join('')}`;
    if (e.x) h += chain(e.x, e);
    else h += `${e.mt && !hist.length ? `<div class="l"><span>${dm(e.mt)}<br><span class="s">${esc(e.au || T('Кто-то'))}: ${T('сообщение в чат')}</span></span><span></span></div>` : ''}
        <div class="l"><span>${dm(e.cr)}${hist.length ? `. ${T('Внесли правильную')}` : ''}<br><span class="s">${esc(e.by || T('Автоматически'))}: ${e.mt && !hist.length ? T('провёл во «Входящих»') : T('записано на сайте')}</span></span><span>${hist.length ? T('действует') : ''}</span></div>
        ${hist.length ? (hist.some(z => z.near) ? `<p class="s" style="margin-top:8px">${T('Связь найдена по похожей записи.')}${ro ? '' : ` ${T('Не та?')} <button class="pen" data-pick="${hist.find(z => z.near).id}">${T('Указать другую')}</button>`}</p>` : '') : `<p class="s" style="margin-top:8px">${T('Исправлений не было')}</p>`}`;
    h += more?.atts || '';
    if (ro || !page) return h;
    if (e.x) return h + `<div class="r" style="margin-top:14px">${loneButtons(e)}</div>`;
    if (ask) return h + `<div class="sure"><p><b>${T('Действительно отменить эту операцию?')}</b></p><p>${esc(e.c)}, <b>${amt(e.l)}</b></p>
        <p class="s">${issued(e).length ? `${T('Отменится и выдача этих денег.')} ` : ''}${T('Сумма уйдёт из итогов, запись останется в истории с вашим именем (сторно).')}${isMoneyForm(e) ? ` ${T('Если нужно только поправить сумму, счёт или дату, нажмите «Изменить операцию».')}` : ''}</p>
        <input class="f wide" id="mfReason" placeholder="${T('Почему отменяете')}" aria-label="${T('Почему отменяете')}" style="margin-bottom:8px">
        <label class="s" style="display:flex;gap:8px;align-items:center;margin-bottom:10px"><input type="checkbox" id="mfToday"> ${T('Деньги вернулись только сейчас: отменить сегодняшней датой')}</label>
        <div style="display:grid;gap:8px"><button class="bt" data-noask>${T('Не отменять')}</button><button class="bt red m" data-cancel="${e.id}">${T('Отменить операцию')}</button></div></div>`;
    if (e.t === 'reversal' || e.back) return h + (more ? `<div class="acts">${more.buttons}</div>` : '');
    return h + `<div class="r" style="margin-top:14px">${isMoneyForm(e) ? `<button class="bt m" data-change="${e.id}">${T('Изменить операцию')}</button>` : ''}<button class="bt red" data-ask title="${T('Сторно')}">${T('Отменить операцию')}</button></div>
        ${isMoneyForm(e) ? '' : `<p class="s" style="margin-top:8px">${e.t === 'payment' || e.t === 'refund' ? T('Сумму и человека меняют в «Участниках».') : T('В операции несколько строк: статью меняют у строки, а сумму — отменой и новой записью.')}</p>`}
        ${more ? `<div class="acts">${more.buttons}</div>` : `<p class="s" style="margin-top:8px">${T('Загружаю действия…')}</p>`}`;
}
// Вложения, повтор, месяц зарплаты, перераспределение — из fin-dds.js, по требованию
async function loadExtra(id) {
    if (!page || extra.has(id)) return;
    const data = await page.loadOp(id);
    extra.set(id, data || { lines: '', atts: '', buttons: '' });
    if (sel === id && !ask && view === 'list') drawCard();
}
function drawCard() {
    const x = sel ? C.L.find(z => z.e.id === sel) : null, el = $('card');
    if (!el) return;
    el.innerHTML = x ? card(x) : `<p class="s hint">${T('Нажмите на любую строку слева, здесь откроется её история.')}</p>`;
    if (x) loadExtra(sel);
}

// ==================== ЛЕНТА ====================
let shown = [];      // что сейчас на экране — для выгрузки
function drawList() {
    const q = nrm($('q').value.trim()), q2 = digits(q), mi = mix(), cs = x => mi ? ACT.filter(c => x.by[c]) : [cur];
    const F = C.L.filter(x => (mi || x.by[cur]) && (!x.e.x || (tab === 'all' && !flt)));
    const okc = (x, c) => { const z = x.by[c]; return flt ? z.ks.some(fits) : tab === 'all' || (tab === 'in' ? z.i : tab === 'out' ? z.o : z.m || z.x || z.f); };
    const M = F.filter(x => cs(x).some(c => okc(x, c)) && cs(x).some(c => match(x.e, q, q2, c)));
    const S = inS(), named = new Set(A.filter(a => S(a.i)).map(a => a.s)).size > 1;
    M.forEach((x, i) => x.k = i);
    const c0 = x => cs(x)[0], ci = x => mi ? ACT.indexOf(c0(x)) : 0;
    M.sort((a, b) => so === 2 && ci(a) - ci(b) || (so === 0 ? a.e.d.localeCompare(b.e.d) || a.k - b.k : so === 2 ? Math.abs(val(a, c0(a))) - Math.abs(val(b, c0(b))) : a.e.c.localeCompare(b.e.c, 'ru')) * dir);
    shown = M;

    const row = x => {
        const e = x.e, K = cs(x), p = payer(e);
        const cats = [...new Set(K.flatMap(c => x.by[c].ks).filter(k => k.k !== 'mv' && !(e.t === 'expense' && k.k === 'in')).map(k => k.key))].join(', ');
        const w = fixedCur(e), objs = [...new Set(K.flatMap(c => x.by[c].ks).map(k => k.obj).filter(Boolean))].join(', ');
        return `<button class="o" data-i="${e.id}" aria-pressed="${sel === e.id}"><span>${e.d.slice(8)}.${e.d.slice(5, 7)}</span><span><span class="${q ? '' : 'cl'}">${e.x ? '<s>' + hl(e.c, q) + '</s>' : hl(e.c, q)}</span>${q ? '<br>' : ''}
            <span class="s">${[scope === 'all' && !dept || scope === 'com' || e.t === 'transfer' ? accName(e) : '', cats, objs, person(e)].filter(Boolean).map(s => hl(s, q)).join(', ')}</span>
            ${p && !oneAcc() && p.d !== (dept?.name || scope) ? `<span class="t">${p.d ? T('оплатил {0}', esc(p.s)) : T('из общей кассы')}</span>` : ''}${(e.h || []).length ? `<span class="t y">${w ? `${T('валюта исправлена')}: ` + amt(w.l).replace('−', '') + ' → ' + amt(e.l).replace('−', '') : T('исправлено')}</span>` : ''}${
            e.x ? `<span class="t ${needFix(e) ? 'y' : ''}">${e.x.final ? T('отменено насовсем') : T('отменено')}</span>` : ''}${e.back ? `<span class="t y">${T('деньги вернулись')}</span>` : ''}${e.rd ? `<span class="t y">${T('в тексте')}: ${e.rd}</span>` : ''}${e.att ? `<span class="t">${T('есть чек')}</span>` : ''}${K.some(c => x.by[c].f) ? `<span class="t">${T('зачёт, без денег')}</span>` : ''}</span>
            <span class="n">${K.map(c => { const v = val(x, c), n = neutral(x, c); return `<span class="${!n && !e.x && v > 0 && (tab !== 'mv' || x.by[c].x) ? 'in' : !n && !e.x && v < 0 ? 'ou' : ''}">${e.x ? '<s>' + fm(v, c) + '</s>' : n || tab === 'mv' && !x.by[c].x ? fm(v, c) : sg(v, c)}</span>`; }).join('<br>')}</span>
            <span class="bal">${x.ab.filter(z => K.includes(A[z.i].c)).map((z, i) => (i ? '' : `<i>${T('Остаток')}: </i>`) + `${named || arr(x, z) ? `<small>${arr(x, z)}${esc(A[z.i].s)}</small>` : ''}<span>${pl(z.b, A[z.i].c)}</span>`).join('')}</span></button>`;
    };
    let h = `<div class="h">${[[0, T('Дата')], [1, T('Что')], [2, T('Сумма')]].map(x => `<button class="${x[0] === 2 ? 'n' : ''}" data-s="${x[0]}" aria-pressed="${so === x[0]}">${x[1]}${so === x[0] ? (dir < 0 ? ' ↓' : ' ↑') : ''}</button>`).join('')}<span class="bal s">${T('Остаток')}</span></div>`;
    const live = M.filter(x => !x.e.x);
    if (!grp) h += M.slice(0, lim).map(row).join('') + (M.length > lim ? `<button class="bt" data-more style="margin:12px 16px">${T('Показать ещё, осталось {0}', M.length - lim)}</button>` : '');
    else {
        const ks = x => cs(x).flatMap(c => x.by[c].ks);
        const key = x => grp === 'w' ? person(x.e) || T('Автоматически') : grp === 'd' ? x.e.d.slice(8) + '.' + x.e.d.slice(5, 7) + (from.slice(0, 4) !== to.slice(0, 4) ? '.' + x.e.d.slice(0, 4) : '') : grp === 'a' ? (payer(x.e)?.s || accName(x.e))
            : grp === 'o' ? [...new Set(ks(x).map(p => p.obj).filter(Boolean))].join(', ') || T('Без ретрита')
            : [...new Set(ks(x).filter(p => tab === 'in' ? p.k === 'in' : tab === 'out' ? p.k === 'out' : true).map(p => p.key))].join(', ');
        const m = new Map();
        live.forEach(x => { const z = key(x); (m.get(z) || m.set(z, []).get(z)).push(x); });
        const sm = (X, c = cur) => X.reduce((a, x) => a + (x.by[c] ? val(x, c) : 0), 0);
        const sums = X => (mi ? ACT.filter(c => X.some(x => x.by[c] && okc(x, c))) : [cur]).map(c => tab === 'mv' ? fm(sm(X, c), c) : sg(R2(sm(X, c)), c)).join(', ');
        const G = [...m];
        if (grp !== 'd') G.sort((a, b) => Math.abs(sm(b[1])) - Math.abs(sm(a[1])));
        h += G.map(([n, X]) => `<button class="gr" data-g="${esc(n)}" aria-expanded="${op.has(n)}"><span>${op.has(n) ? '▾' : '▸'} ${esc(n)} · ${X.length}</span><span>${sums(X)}</span></button>${op.has(n) ? X.map(row).join('') : ''}`).join('');
    }
    const total = (k, w) => { const a = (mi ? ACT : [cur]).map(c => [live.reduce((s, x) => s + (x.by[c]?.[k] || 0), 0), c]).filter(z => !mi || z[0]); return a.length ? w + ' ' + a.map(z => fm(...z)).join(', ') : ''; };
    const fltSum = () => (mi ? ACT : [cur]).map(c => [R2(live.reduce((a, x) => a + (x.by[c] ? val(x, c) : 0), 0)), c]).filter(z => !mi || z[0]).map(z => pl(...z)).join(', ');
    const count = T('Показано {0}', live.length) + (!live.length ? '' : flt ? ': ' + fltSum() : tab === 'mv' || mi && !q && tab === 'all' ? '' : ': ' + [tab !== 'out' ? total('i', T('пришло')) : '', tab !== 'in' ? total('o', T('ушло')) : ''].filter(Boolean).join('; '));
    const oth = q && !mi ? CO.filter(c => c !== cur).map(c => [c, C.L.filter(x => x.by[c] && match(x.e, q, q2, c)).length]).filter(x => x[1]) : [];
    // Ищем в выбранном сроке, но о найденном вне его говорим сразу
    const out = q ? E.filter(e => (e.d < from || e.d > to) && e.l.some(l => l[1].some(p => S(p[0]))) && match(e, q, q2)).length : 0;
    const hasMv = F.some(x => cs(x).some(c => x.by[c].m || x.by[c].x || x.by[c].f));
    const graphs = () => mi ? ACT.map(c => { const o = cur; cur = c; const X = live.filter(x => x.by[c] && (x.by[c].i || x.by[c].o)), g = X.length ? graph(X) : ''; cur = o; return g; }).join('') : graph(live);
    $('body').innerHTML = `<div class="r" style="margin-top:12px"><span class="seg">${[['all', T('Всё')], ['in', T('Пришло')], ['out', T('Ушло')], ...(hasMv || tab === 'mv' ? [['mv', T('Перемещения')]] : [])].map(x => `<button data-t="${x[0]}" aria-pressed="${!flt && tab === x[0]}">${x[1]}</button>`).join('')}</span>
        <label class="s nom" for="mfGroup">${T('Разложить')}</label><select class="f" id="mfGroup">${[['', T('одним списком')], ['c', T('по статьям')], ['o', T('по ретритам')], ['d', T('по дням')], ['w', T('кто записал')], ['a', T('чьими деньгами')]].map(x => `<option value="${x[0]}" ${grp === x[0] ? 'selected' : ''}>${x[1]}</option>`).join('')}</select>
        ${flt ? `<button class="bt" data-clr>${esc(flt.key)} ×</button>` : ''}${back ? `<button class="bt" data-back>← ${esc(perName(...back))}</button>` : ''}${src === 'sum' ? `<button class="bt" data-v="sum">← ${T('К сводке')}</button>` : src === 'cmp' ? `<button class="bt" data-v="cmp">← ${T('К сравнению')}</button>` : ''}
        <button class="bt" data-gr aria-pressed="${gr}">${T('График')}</button><button class="bt nom" data-csv>${T('Выгрузить')}</button><span class="s" style="flex-basis:100%">${count}</span>
        ${oth.map(x => `<button class="bt" data-cur="${x[0]}">${T('{0}: найдено {1}', CN[x[0]], x[1])}</button>`).join('')}${out ? `<button class="bt" data-alltime>${T('В другие месяцы: найдено {0}, показать', out)}</button>` : ''}</div>
        ${gr && from !== to ? graphs() : ''}<div class="g2"><div class="box" style="overflow:hidden">${M.length ? h : `<p style="padding:16px">${q ? T('Ничего не найдено. Попробуйте слово короче или другой период.') : T('За этот период операций нет.')}</p>`}</div><aside class="box mf-card sticky"></aside></div>`;
    drawCard();
    root.querySelector('#mfGroup').onchange = ev => { grp = ev.target.value; op.clear(); if (['c', 'a'].includes(grp) && tab === 'all' && !flt) tab = 'out'; draw(); };
}

function exportCsv() {
    const rows = [];
    for (const x of shown) for (const c of (mix() ? ACT.filter(k => x.by[k]) : [cur])) {
        const e = x.e, ks = x.by[c].ks;
        rows.push([e.d, TN[e.t] || e.t, e.c, accName(e), [...new Set(ks.map(k => k.key))].join(', '), [...new Set(ks.map(k => k.obj).filter(Boolean))].join(', '), person(e), e.x ? T('отменено') : (e.h || []).length ? T('исправлено') : '', String(R2(val(x, c))).replace('.', ','), c]);
    }
    const csv = '\uFEFF' + [[T('Дата'), T('Тип'), T('Что'), T('Счёт'), T('Статья'), T('Ретрит'), T('Кто записал'), T('Пометка'), T('Сумма'), T('Валюта')], ...rows].map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `dds-${from}-${to}.csv`;
    a.click();
}

// ==================== СРАВНЕНИЕ ====================
const pickPer = (id, v) => `<select class="f" data-pk="${id}" aria-label="${T('Период')}">${perOpt(free[id] ? '' : v.join('|'))}</select>${free[id] || !known(v.join('|')) ? `<input class="f" type="date" data-pd="${id}0" value="${v[0]}" aria-label="${T('С')}"><input class="f" type="date" data-pd="${id}1" value="${v[1]}" aria-label="${T('По')}">` : ''}`;
function drawCmp() {
    const k = cmpk === 'out' ? 'ko' : 'ki';
    let h = `<div class="r" style="margin:12px 0"><span class="seg">${[['two', T('Два периода')], ['mon', T('По месяцам')], ['yr', T('По годам')]].map(x => `<button data-md="${x[0]}" aria-pressed="${mode === x[0]}">${x[1]}</button>`).join('')}</span>
        ${mode === 'two' ? pickPer('a', pa) + `<span>${T('и')}</span>` + pickPer('b', pb) : mode === 'mon' ? pickPer('r', rg) : ''}
        <span class="seg"><button data-ck="out" aria-pressed="${cmpk === 'out'}">${T('Ушло')}</button><button data-ck="in" aria-pressed="${cmpk === 'in'}">${T('Пришло')}</button></span></div>`;
    if (mode === 'two') {
        const a = calc(...pa).r[cur], b = calc(...pb).r[cur], na = perName(...pa), nb = perName(...pb), ta = a[cmpk], tb = b[cmpk];
        const K = [...new Set([...Object.keys(a[k]), ...Object.keys(b[k])])].map(n => [n, R2(a[k][n] || 0), R2(b[k][n] || 0)]).filter(c => c[1] || c[2]).sort((x, y) => Math.max(y[1], y[2]) - Math.max(x[1], x[2]));
        const mx = Math.max(...K.flatMap(c => [c[1], c[2]]), 1), V = exp.two ? K : K.slice(0, 10), w = v => Math.max(v, 0) / mx * 68;
        // Идущий месяц сравниваем честно: считаем прошедшие дни, а не весь календарный
        const len = p => daysN(p[0], p[1] > TODAY && p[0] <= TODAY ? TODAY : p[1]), la = len(pa), lb = len(pb);
        h += `<div class="tiles"><div class="box"><span class="lg"><i class="ca"></i>${esc(na)}</span><b>${pl(ta)}</b></div><div class="box"><span class="lg"><i class="cbb"></i>${esc(nb)}</span><b>${pl(tb)}</b></div><div class="box"><span class="s">${T('Разница')}</span><b>${sg(R2(tb - ta))}</b></div></div>
            ${Math.abs(la - lb) > 3 ? `<p class="warn">${T('Периоды разной длины: {0} и {1} дн. В среднем за день: {2} и {3}.', la, lb, fm(Math.round(ta / la)), fm(Math.round(tb / lb)))}</p>` : ''}
            <div class="box">${V.map(c => `<button class="pr" data-c="${esc(c[0])}" data-w="${c[2] ? 'b' : 'a'}"><span>${esc(c[0])}</span><span class="pbs"><span class="pb"><i class="ca" style="width:${w(c[1])}%"></i>${pl(c[1])}</span><span class="pb"><i class="cbb" style="width:${w(c[2])}%"></i>${pl(c[2])}</span></span><span>${sg(R2(c[2] - c[1]))}</span></button>`).join('') || `<p style="padding:16px">${T('В этих периодах пусто.')}</p>`}
            ${K.length > 10 ? `<button class="more" data-e="two" style="padding:12px 16px">${exp.two ? T('Свернуть') : T('Ещё {0}', K.length - 10)}</button>` : ''}</div><p class="s" style="margin-top:8px">${T('Нажмите на строку, откроются её операции.')}</p>`;
    } else {
        const Bk = mode === 'yr' ? YY.map(y => [y[3], 0, 0, y[0], y[1], y[2]]) : MM.filter(m => m[1] >= rg[0] && m[0] <= rg[1]).map(m => [m[3], 0, 0, m[0] < rg[0] ? rg[0] : m[0], m[1] > rg[1] ? rg[1] : m[1], m[2]]);
        const R = Bk.map(b => calc(b[3], b[4]).r[cur]);
        const K = [...new Set(R.flatMap(r => Object.keys(r[k])))].map(n => { const v = R.map(r => R2(r[k][n] || 0)); return [n, v, v.reduce((a, x) => a + x, 0)]; }).sort((a, b) => b[2] - a[2]);
        if (it && !K.some(x => x[0] === it)) it = null;
        const one = it && K.find(x => x[0] === it);
        Bk.forEach((b, i) => { if (one) b[cmpk === 'out' ? 2 : 1] = one[1][i]; else { b[1] = R[i].in; b[2] = R[i].out; } });
        const V = exp.tr ? K : K.slice(0, 12), mx = Math.max(...K.flatMap(x => x[1]), 1), bg = v => v > 0 ? `style="background:rgba(42,120,214,${(.06 + .3 * Math.sqrt(v / mx)).toFixed(2)})"` : '', neg = v => (v < 0 ? '−' : '') + num(v);
        h += `<div class="box chart"><div class="r"><h3>${one ? esc(it) : T('Пришло и ушло')}</h3>${one ? `<button class="bt" data-it="">${T('Показать всё')}</button><button class="bt" data-open>${T('Открыть операции')}</button>` : legend(1, 1)}</div>${bars(Bk, 1)}</div>
            <div class="box tw" style="margin-top:12px"><table class="cmp"><tr><th>${cmpk === 'out' ? T('На что ушло') : T('Откуда пришло')}</th>${Bk.map(b => `<th>${b[0]}</th>`).join('')}<th>${T('Всего')}</th></tr>
            <tr style="font-weight:650"><td>${T('Всего')}</td>${R.map(r => `<td>${neg(r[cmpk])}</td>`).join('')}<td>${neg(R.reduce((a, r) => a + r[cmpk], 0))}</td></tr>
            ${V.map(x => `<tr ${x[0] === it ? 'data-on' : ''}><td><button data-it="${esc(x[0])}">${esc(x[0])}</button></td>${x[1].map(v => `<td ${bg(v)}>${v ? neg(v) : '–'}</td>`).join('')}<td><b>${neg(x[2])}</b></td></tr>`).join('')}
            <tr><td>${T('Остаток на конец')}</td>${R.map(r => `<td>${neg(r.e)}</td>`).join('')}<td></td></tr></table>${K.length > 12 ? `<button class="more" data-e="tr" style="padding:12px 16px">${exp.tr ? T('Свернуть') : T('Ещё {0}', K.length - 12)}</button>` : ''}</div>
            <p class="s" style="margin-top:8px">${T('Чем темнее клетка, тем больше сумма. Нажмите на строку, график покажет только её. Валюта')}: ${CN[cur].toLowerCase()}.</p>`;
    }
    $('body').innerHTML = h;
    root.querySelectorAll('[data-pk]').forEach(s => s.onchange = () => {
        const i = s.dataset.pk;
        free[i] = !s.value;
        if (s.value) { const v = s.value.split('|'); i === 'a' ? pa = v : i === 'b' ? pb = v : rg = v; }
        draw();
    });
    root.querySelectorAll('[data-pd]').forEach(s => s.onchange = () => {
        const i = s.dataset.pd, v = i[0] === 'a' ? pa : i[0] === 'b' ? pb : rg, n = [...v];
        n[+i[1]] = s.value;
        if (s.value && n[0] <= n[1]) { v[0] = n[0]; v[1] = n[1]; free[i[0]] = true; draw(); }
    });
}

// ==================== ИСПРАВЛЕНИЯ ====================
function drawFix() {
    const l = C.L.filter(x => needFix(x.e)), f = C.L.filter(x => (x.e.h || []).length), g = C.L.filter(x => x.e.x && !needFix(x.e));
    const box = x => {
        const e = x.e, warn = needFix(e);
        return `<div class="box fx"><span class="t ${warn ? 'y' : ''}" ${e.x ? '' : 'style="background:#e1f3e8;color:#14713f"'}>${warn ? `⚠ ${T('Отменено, замена не указана')}` : e.x ? (e.x.final ? T('Отменено насовсем') : e.x.moved ? T('Отменено, перенесено на другой счёт') : T('Отменено')) : fixedCur(e) ? T('Исправлена валюта') : T('Исправлено')}</span>
            <div class="l"><b>${esc(e.c)}</b><b>${e.x ? '' : amt(e.l)}</b></div><div class="s">${day(e.d)}, ${esc(accName(e))}</div>${e.x ? chain(e.x, e) + (ro || !page || !warn ? '' : `<div class="r" style="margin-top:12px">${loneButtons(e)}</div>`)
            : e.h.map(h => chain(h, e)).join('') + `<div class="l"><span>${dm(e.cr)}. ${T('Внесли правильную, действует')}</span><span>${amt(e.l)}</span></div>`}</div>`;
    };
    const S = inS(), far = E.filter(e => needFix(e) && (e.d < from || e.d > to) && e.l.some(l => l[1].some(p => S(p[0])))).length;
    $('body').innerHTML = `<p style="margin:14px 0">${dept ? '' : `${T('Без замены')}: <b>${l.length}</b>. `}${T('Исправлено')}: <b>${f.length}</b>. ${dept ? T('Отменено') : T('Отменено насовсем')}: <b>${g.length}</b>.</p>${far || back ? `<p class="r" style="margin:0 0 14px">${far ? `<button class="bt" data-alltime>⚠ ${T('Без замены в других месяцах: {0}, показать', far)}</button>` : ''}${back ? `<button class="bt" data-back>← ${esc(perName(...back))}</button>` : ''}</p>` : ''}${[...l, ...f, ...g].map(box).join('') || `<p class="s">${T('Исправлений за этот период не было.')}</p>`}`;
}

// ==================== ОБЩАЯ ПЕРЕРИСОВКА ====================
function draw() {
    C = calc();
    const withOps = new Set(E.flatMap(e => e.l.flatMap(l => l[1].map(p => p[0])))), my = A.filter(a => a.vis);
    const deps = [...new Set(my.map(a => a.d).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru'));
    $('sc').innerHTML = `<option value="all">${allName()}</option>${my.some(a => !a.d) ? `<option value="com">${T('Общие кассы и счета')}</option>` : ''}<optgroup label="${T('Департаменты и люди')}">${deps.map(d => `<option value="${esc(d)}">${esc(d)}</option>`).join('')}</optgroup>
        <optgroup label="${T('Один счёт')}">${my.filter(a => withOps.has(a.i)).sort((a, b) => a.n.localeCompare(b.n, 'ru')).map(a => `<option value="a:${a.id}">${esc(a.n)}</option>`).join('')}</optgroup>`;
    if (dept) {
        const own = my.filter(a => withOps.has(a.i) && !boxes.has(a.id)), hasBox = my.some(a => withOps.has(a.i) && boxes.has(a.id));
        $('sc').innerHTML = `<option value="all">${esc(dept.name)}</option>${own.length > 1 || hasBox ? own.map(a => `<option value="a:${a.id}">${esc(a.n)}</option>`).join('') : ''}${hasBox ? `<option value="box">${T('Касса ДДС на хранении')}</option>` : ''}`;
        $('sc').hidden = $('sc').options.length < 2;
    }
    $('sc').value = scope;
    drawHead();
    // Незакрытые отмены видны в любом месяце, иначе в новом они пропадают из виду
    const S = inS(), n = E.filter(e => needFix(e) && e.l.some(l => l[1].some(p => S(p[0])))).length;
    $('views').innerHTML = [['list', T('Лента')], ['sum', T('Сводка')], ['cmp', T('Сравнение')], ['fix', T('Исправления') + (n ? `<span class="bd1">⚠ ${n}</span>` : '')]].map(x => `<button data-v="${x[0]}" aria-pressed="${view === x[0]}">${x[1]}</button>`).join('');
    drawWaiting();
    ({ list: drawList, sum: drawSum, cmp: drawCmp, fix: drawFix })[view]();
    saveUrl();
}
// Непроведённые сообщения из чата выбранного департамента
function drawWaiting() {
    const d = scopeDept(), w = d ? waiting.filter(x => x.dept === d) : [], by = {};
    w.forEach(x => by[x.currency] = (by[x.currency] || 0) + Number(x.amount));
    $('wait').innerHTML = w.length ? `<a class="warn" style="display:block;margin-top:12px" href="inbox.html?tab=chat_drafts">${T('Ждёт из чата: {0}. Открыть «Входящие»', w.length + ', ' + Object.entries(by).map(([c, s]) => fm(s, c)).join(', '))}</a>` : '';
}
const syncPer = () => { $('per').innerHTML = perOpt(from + '|' + to); $('d1').value = from; $('d2').value = to; $('dts').hidden = !!$('per').value; };
const reset = () => { sel = null; flt = null; op.clear(); lim = 60; ask = false; tab = 'all'; };
// Адрес хранит выбор: обновление страницы его не теряет. Текущий месяц не пишем —
// иначе сохранённая ссылка застряла бы на старом месяце
function saveUrl() {
    const u = new URL(location.href), set = (k, v) => v ? u.searchParams.set(k, v) : u.searchParams.delete(k), m = monthOf(TODAY), def = from === m[0] && to === m[1];
    ['flow', 'new', 'op', 'action', 'source', 'receipt', 'type', 'approval', 'category', 'object'].forEach(k => u.searchParams.delete(k));
    if (flt?.cat) set('category', flt.cat + (flt.cafe ? '|' + flt.cafe : ''));
    if (flt?.obj) set('object', flt.obj);
    set('account', oneAcc()?.id); set('scope', oneAcc() || scope === 'all' ? '' : scope);
    set('from', def ? '' : from); set('to', def ? '' : to);
    set('view', view === 'list' ? '' : view); set('q', $('q').value.trim());
    history.replaceState(null, '', u);
}

// ==================== ДЕЙСТВИЯ ====================
const dialog = html => {
    const d = document.createElement('dialog');
    d.innerHTML = html;
    d.style.cssText = 'max-width:560px;margin:auto;max-height:92vh;overflow:auto';
    root.append(d);
    d.addEventListener('close', () => d.remove());
    d.addEventListener('click', ev => { if (ev.target.closest('[data-close]')) d.close(); });
    d.showModal();
    return d;
};
async function saved(res, key) {
    if (!FinUtils.handleResult(res, key)) return false;
    await FinUtils.reloadAccounts();
    await reload();
    return true;
}
const accOptions = id => {
    const opts = FinUtils.accountOptions(id);
    // Счёт могли закрыть — запись всё равно должна открыться со своим счётом
    return opts.includes(`value="${id}"`) ? opts : `<option value="${id}" selected>${esc(A.find(a => a.id === id)?.n)}</option>` + opts;
};

// «Изменить операцию»: статья, ретрит и комментарий правятся на месте;
// счёт, сумма и дата — сервер сам отменяет старую запись и вносит новую со связью
function openChange(e) {
    const tr = e.t === 'transfer', ps = e.l[0][1], s = tr ? ps.find(p => p[1] < 0) : ps[0], g = tr ? ps.find(p => p[1] > 0) : null, was = { d: e.d, a: A[s[0]].id, v: Math.abs(s[1]), b: g && A[g[0]].id, w: g && g[1] };
    const pay = payer(e), requestId = FinUtils.newRequestId(), fld = (l, i) => `<label class="fld"><span>${l}</span>${i}</label>`;
    const d = dialog(`<form><h2>${T('Изменить операцию')}</h2><p class="s">${esc(e.c)}, ${amt(e.l)}</p>
        <div class="two">${fld(T('Дата'), `<input class="f" type="date" name="d" value="${e.d}" required>`)}${fld(T('Сумма'), `<input class="f" type="number" name="v" step="0.01" min="0.01" value="${was.v}" required>`)}</div>
        ${fld(tr ? T('С какого счёта') : T('Департамент и счёт'), `<select class="f" name="a" required>${accOptions(was.a)}</select>`)}
        ${tr ? `<div class="two">${fld(T('На какой счёт'), `<select class="f" name="b" required>${accOptions(was.b)}</select>`)}${fld(T('Сумма получения'), `<input class="f" type="number" name="w" step="0.01" min="0.01" value="${was.w}">`)}</div>`
            : fld(T('Статья'), `<select class="f" name="c" required>${FinUtils.categoryOptions(s[1] < 0 ? 'out' : 'in', s[8], true)}</select>`) + fld(T('Ретрит'), `<select class="f" name="o">${FinUtils.objectOptions(s[9])}</select>`)}
        ${fld(T('Комментарий'), `<input class="f" name="t" value="${esc(e.raw)}">`)}
        ${pay ? `<div data-src hidden>${fld(T('Кто выдал деньги в новой валюте'), '<select class="f" name="p"></select>')}</div>` : ''}
        <div class="note" hidden></div><div data-why hidden>${fld(T('Почему меняете'), '<input class="f" name="r">')}</div>
        <div class="r" style="justify-content:flex-end"><button type="button" class="bt" data-close>${T('Не менять')}</button><button class="bt m" type="submit">${T('Сохранить')}</button></div></form>`);
    const f = d.querySelector('form'), el = f.elements, cOf = id => A.find(a => a.id === id) || { n: FinUtils.refs.accounts.find(a => a.account_id === id)?.name || '', c: FinUtils.refs.accounts.find(a => a.account_id === id)?.currency_code };
    const money = () => el.d.value !== was.d || el.a.value !== was.a || +el.v.value !== was.v || tr && (el.b.value !== was.b || +el.w.value !== was.w);
    const sync = ev => {
        if (tr) {
            const same = cOf(el.a.value).c === cOf(el.b.value).c;
            el.w.closest('.fld').hidden = same;
            if (same) el.w.value = el.v.value;
        }
        const m = money(), lines = [], a = cOf(was.a), b = cOf(el.a.value);
        // «Выдано и сразу потрачено» в другой валюте: выдача тоже переезжает — на такой же счёт в новой валюте
        const other = pay && b.c !== pay.c;
        if (pay) {
            f.querySelector('[data-src]').hidden = !other;
            el.p.required = other;
            if (other && el.p.dataset.c !== b.c) {
                const same = A.find(x => x.c === b.c && x.vis && (pay.d ? x.d === pay.d : !x.d && x.s === pay.s));
                el.p.innerHTML = `<option value=""></option>` + FinUtils.accountOptions(same?.id, x => x.currency_code === b.c);
                el.p.value = same?.id || '';
                el.p.dataset.c = b.c;
            }
        }
        if (el.d.value !== was.d && el.d.value) lines.push(`${day(was.d)} → ${day(el.d.value)}`);
        if (el.a.value !== was.a) lines.push(`${a.n} → ${b.n}`);
        if (+el.v.value !== was.v || a.c !== b.c) lines.push(`${fm(was.v, a.c)} → ${fm(+el.v.value, b.c)}`);
        if (tr && el.b.value !== was.b) lines.push(`${cOf(was.b).n} → ${cOf(el.b.value).n}`);
        const note = f.querySelector('.note');
        note.hidden = f.querySelector('[data-why]').hidden = !m;
        el.r.required = m;
        note.innerHTML = `${lines.map(esc).join('<br>')}<br><span class="s">${T('Прежняя запись отменится, новая встанет на её место.')} ${pay ? T('Выдача со счёта «{0}» поправится вместе с ней.', esc(other && el.p.value ? cOf(el.p.value).n : pay.n)) + ' ' : ''}${T('Обе останутся в истории.')}</span>`;
    };
    f.addEventListener('input', sync);
    f.addEventListener('change', sync);
    sync();
    f.addEventListener('submit', FinUtils.lockedSubmit(async () => {
        if (!tr && el.o.value !== (s[9] || '') && !await FinUtils.checkFutureObject([el.o], el.d.value)) return;
        const res = await FinUtils.rpc('fin_change_operation', {
            request_id: requestId, operation_id: e.id, occurred_on: el.d.value, account_id: el.a.value, amount: el.v.value,
            ...(tr ? { target_account_id: el.b.value, target_amount: el.w.value || null } : { category_id: el.c.value || null, object_id: el.o.value || null, ...(pay && !el.p.closest('[data-src]').hidden ? { source_account_id: el.p.value } : {}) }),
            comment: el.t.value.trim() || null, reason: el.r.value.trim() || null
        });
        if (!res?.ok) { FinUtils.handleResult(res); return; }
        d.close();
        extra.clear();
        sel = res.result.operation_id;
        await saved(res);
    }));
}

// Выдачи, слитые с тратой в одну строку (оплату участника вместе с тратой не отменяем)
const issued = e => e.ch.filter((id, i) => e.l[i + 1][0] === 'transfer');
async function cancelOp(e, btn) {
    const reason = root.querySelector('#mfReason').value.trim(), today = root.querySelector('#mfToday').checked;
    if (!reason) { Layout.showNotification(T('Напишите, почему отменяете'), 'warning'); root.querySelector('#mfReason').focus(); return; }
    btn.disabled = true;
    const res = await FinUtils.rpc('fin_create_reversal', {
        request_id: cancelOp.id = cancelOp.op === e.id ? cancelOp.id : FinUtils.newRequestId(), original_operation_id: cancelOp.op = e.id,
        occurred_on_policy: today ? 'actual_reverse_date' : 'same_as_original', occurred_on: today ? TODAY : null, reason
    });
    btn.disabled = false;
    if (!res?.ok) { FinUtils.handleResult(res); return; }
    // Выдачу этих же денег из заявки чата сервер отменяет сам, а внесённую через форму — нет: отменяем здесь
    for (const id of issued(e)) {
        const pair = await FinUtils.rpc('fin_create_reversal', { request_id: FinUtils.newRequestId(), original_operation_id: id, occurred_on_policy: today ? 'actual_reverse_date' : 'same_as_original', occurred_on: today ? TODAY : null, reason });
        if (!pair?.ok && pair?.error?.code !== 'operation_already_reversed') Layout.showNotification(`${T('Трата отменена, а выдача этих денег — нет')}: ` + (pair?.error?.message || T('ошибка')) + `. ${T('Отмените её отдельно')}`, 'error');
    }
    // Отменили осознанно — предупреждение «замена не указана» не нужно
    if (!today) await FinUtils.rpc('fin_link_operation', { operation_id: e.id });
    ask = false;
    extra.clear();
    await saved(res);
}

// Похожие действующие записи: тот же вид, ближе по сумме и дате
function openPick(id) {
    const e = opEvent.get(id), old = e.x || (e.h || []).find(h => h.id === id), total = l => l[0][1].reduce((a, p) => a + Math.abs(p[1]), 0);
    const near = x => Math.abs(total(x.l) - total(old.l)) / (total(old.l) || 1) * 20 + Math.abs(daysN(x.d, old.d) - 1);
    const C0 = E.filter(x => !x.x && x.t === old.t && x.id !== e.id).sort((a, b) => near(a) - near(b));
    const d = dialog(`<h2>${T('Чем заменили эту запись?')}</h2><p>${esc(old.c)}, ${day(old.d)}, <s>${amt(old.l)}</s></p><p class="s">${T('Выберите правильную операцию. Суммы не изменятся, появится только связь в истории.')}</p>
        <input class="f wide" placeholder="${T('Найти: сумма, слово, человек')}" aria-label="${T('Найти')}"><div class="cand"></div><div class="r" style="justify-content:flex-end"><button class="bt" data-close>${T('Закрыть')}</button></div>`);
    const inp = d.querySelector('input'), list = () => {
        const q = nrm(inp.value.trim()), X = C0.filter(x => match(x, q, digits(q))).slice(0, 15);
        d.querySelector('.cand').innerHTML = X.map(x => `<button class="o" style="grid-template-columns:56px minmax(0,1fr) auto" data-to="${x.id}"><span>${x.d.slice(8)}.${x.d.slice(5, 7)}</span><span>${esc(x.c)}<br><span class="s">${esc(accName(x))}</span></span><span class="n">${amt(x.l)}</span></button>`).join('') || `<p style="padding:14px">${T('Ничего не найдено.')}</p>`;
    };
    inp.oninput = list;
    list();
    d.addEventListener('click', async ev => {
        const b = ev.target.closest('[data-to]');
        if (!b) return;
        d.close();
        await saved(await FinUtils.rpc('fin_link_operation', { operation_id: id, new_operation_id: b.dataset.to }));
    });
}

// «Внести правильную»: обычная форма по образцу; новая запись сама свяжется со старой
async function redo(e, accountId) {
    await page.loadOp(e.id);
    pendingLink = { id: e.id, t: e.t, before: new Set(liveIds) };
    await page.repeat(e.id, accountId);
}

const setSelect = (el, id) => { if (el && id && [...el.options].some(o => o.value === id)) { el.value = id; el.dispatchEvent(new Event('change', { bubbles: true })); } };
// Кнопка «Приход / Расход / Перевод»: выбранный департамент или счёт подставляется сам
function openNew(kind) {
    pendingLink = null;
    const c = mix() ? 'INR' : cur, a = oneAcc() || (scopeDept() && (A.find(x => x.vis && x.d === scope && x.c === c) || A.find(x => x.vis && x.d === scope)));
    if (kind === 'income') { page.openIncome(); setSelect(document.getElementById('incAccount'), a?.id); }
    if (kind === 'expense') { page.openExpense(); setSelect(document.querySelector('#expRows .exp-account'), a?.id); }
    // Департаменту чаще выдают; с общей кассы — берут
    if (kind === 'transfer') { page.openTransfer(a && !a.d ? a.id : undefined); if (a?.d) setSelect(document.getElementById('trTarget'), a.id); }
}

function onClick(ev) {
    const hd = ev.target.closest('h2[data-o]');
    if (hd) { const k = 'o' + hd.dataset.o; exp[k] = !exp[k]; return draw(); }
    const b = ev.target.closest('button');
    if (!b || b.closest('dialog')) return;
    const x = b.dataset;
    if (x.new) return openNew(x.new);
    if (x.change) return openChange(opEvent.get(x.change));
    if (x.cancel) return cancelOp(opEvent.get(x.cancel), b);
    if (x.pick) return openPick(x.pick);
    if (x.redo) return redo(opEvent.get(x.redo), x.acc);
    if (x.final) { b.disabled = true; return FinUtils.rpc('fin_link_operation', { operation_id: x.final }).then(r => saved(r)).finally(() => b.disabled = false); }
    if ('csv' in x) return exportCsv();
    if (x.v) { view = x.v; sel = null; src = ''; if (x.v === 'list') flt = null; }
    else if ('all' in x) { all = true; if (!flt?.multi) flt = null; op.clear(); sel = null; }
    else if (x.cur) { cur = x.cur; if (view === 'list') all = false; if (!flt?.multi) flt = null; op.clear(); sel = null; }
    else if (x.t) { tab = x.t; flt = null; op.clear(); }
    else if (x.s) { const n = +x.s; if (so === n) dir = -dir; else { so = n; dir = n === 1 ? 1 : -1; } }
    else if ('g' in x) op.has(x.g) ? op.delete(x.g) : op.add(x.g);
    else if (x.i) { sel = sel === x.i ? null : x.i; ask = false; root.querySelectorAll('.o[data-i]').forEach(o => o.setAttribute('aria-pressed', o.dataset.i === sel)); return drawCard(); }
    else if ('x' in x) sel = null;
    else if ('ask' in x) { ask = true; return drawCard(); }
    else if ('noask' in x) { ask = false; return drawCard(); }
    else if ('gr' in x) gr = !gr;
    else if ('more' in x) lim += 100;
    else if (x.e) exp[x.e] = !exp[x.e];
    else if (x.fk) { src = 'sum'; view = 'list'; reset(); flt = { k: x.fk, key: x.fv }; }
    else if ('clr' in x) flt = null;
    else if (x.a) { reset(); scope = 'a:' + x.a; }
    else if (x.ck) { cmpk = x.ck; it = null; }
    else if ('c' in x) { src = 'cmp'; view = 'list'; reset(); flt = { k: cmpk, key: x.c }; [from, to] = x.w === 'a' ? pa : pb; back = null; syncPer(); }
    else if (x.md) { mode = x.md; it = null; }
    else if ('it' in x) it = x.it || null;
    else if ('open' in x) { const n = it; src = 'cmp'; view = 'list'; reset(); flt = { k: cmpk, key: n }; [from, to] = mode === 'yr' ? [D0, D9] : rg; back = null; syncPer(); }
    else if ('alltime' in x) { back = back || [from, to]; [from, to] = [D0, D9]; lim = 60; syncPer(); }
    else if (x.bf) {
        if (view === 'sum') { src = 'sum'; view = 'list'; all = false; }
        if (view === 'cmp') { const n = it; src = 'cmp'; view = 'list'; all = false; reset(); if (n) flt = { k: cmpk, key: n }; back = null; }
        else if (from !== x.bf || to !== x.bt) back = back || [from, to];
        [from, to] = [x.bf, x.bt]; sel = null; $('tip').textContent = ''; syncPer();
    }
    else if ('back' in x) { [from, to] = back; back = null; syncPer(); }
    else return;
    draw();
}

const ICON = d => `<svg width="17" height="17" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="${d}"/></svg>`;
function shell() {
    root.innerHTML = `<header class="mfh" ${dept ? 'hidden' : ''}><h1>${T('Движение денег')}</h1><div class="mf-add" ${ro || !page ? 'hidden' : ''}>
        <button class="gi" data-new="income">${ICON('M12 19V5m0 0l-6 6m6-6l6 6')}<span>${T('Приход')}</span></button>
        <button class="go" data-new="expense">${ICON('M12 5v14m0 0l-6-6m6 6l6-6')}<span>${T('Расход')}</span></button>
        <button class="gt" data-new="transfer">${ICON('M7 16l-4-4m0 0l4-4m-4 4h18M17 8l4 4m0 0l-4 4m4-4H3')}<span>${T('Перевод')}</span></button>
        <button class="gp" onclick="location.href='participants.html'">${ICON('M15.75 6a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0ZM4.501 20.118a7.5 7.5 0 0 1 14.998 0A17.933 17.933 0 0 1 12 21.75c-2.676 0-5.216-.584-7.499-1.632Z')}<span>${T('Оплата участника')}</span></button></div></header>
        <div class="r" style="margin-top:14px"><select class="f mf-sc" aria-label="${T('Чьи деньги')}"></select><select class="f mf-per" aria-label="${T('Период')}"></select>
        <span class="r mf-dts" hidden><input class="f mf-d1" type="date" aria-label="${T('С')}"><input class="f mf-d2" type="date" aria-label="${T('По')}"></span>
        <input class="f mf-q" type="search" placeholder="${T('Найти: сумма, человек, статья, слово из комментария')}" aria-label="${T('Найти')}" style="flex:1 1 280px"></div>
        <nav class="vw mf-views" aria-label="${T('Разделы')}"></nav><div class="mf-wait"></div><div class="mf-top"></div><div class="mf-body"><p class="s" style="padding:24px 0">${T('Загружаю…')}</p></div><div class="mf-tip"></div>`;
    root.addEventListener('click', onClick);
    $('sc').onchange = ev => { scope = ev.target.value; reset(); draw(); };
    $('per').onchange = ev => { const v = ev.target.value; back = null; sel = null; if (v) { [from, to] = v.split('|'); syncPer(); } else $('dts').hidden = false; draw(); };
    $('d1').onchange = $('d2').onchange = () => { const a = $('d1').value, b = $('d2').value; if (a && b && a <= b) { from = a; to = b; back = null; sel = null; draw(); } };
    $('q').oninput = () => { clearTimeout(tipTimer); tipTimer = setTimeout(() => { view = 'list'; lim = 60; draw(); }, 200); };
    root.addEventListener('pointerover', ev => { const b = ev.target.closest('[data-tip]'); $('tip').innerHTML = b ? b.dataset.tip.split('|').map(esc).join('<br>') : ''; });
    root.addEventListener('pointermove', ev => { const s = $('tip'); s.style.left = Math.min(ev.clientX + 14, innerWidth - s.offsetWidth - 8) + 'px'; s.style.top = (ev.clientY + 16) + 'px'; });
}

async function load() {
    const [{ data, error }, { data: w }] = await Promise.all([Layout.db.rpc('fin_money_flow'), dept ? { data: [] } : Layout.db.from('fin_v_chat_drafts').select('department_id, amount, currency')]);
    if (error) { Layout.handleError(error, T('Движение денег')); $('body').innerHTML = `<p class="warn">${T('Не удалось загрузить операции. Обновите страницу.')}</p>`; return false; }
    build(data);
    if (dept) {
        const ids = new Set(dept.accounts.map(a => a.account_id));
        A.forEach(a => a.vis = ids.has(a.id));
        E = E.filter(e => e.l.some(l => l[1].some(p => A[p[0]].vis)));
    }
    const dep = new Map(FinUtils.refs.accounts.map(a => [a.department_id, A.find(x => x.id === a.account_id)?.d]));
    waiting = (w || []).map(x => ({ ...x, dept: dep.get(x.department_id) || '' }));
    calendar();
    extra.clear();
    return true;
}

// После любого сохранения в формах: данные заново, выбор человека остаётся
async function reload() {
    if (!await load()) return;
    if (pendingLink) {
        const p = pendingLink, n = E.find(e => !e.x && e.t === p.t && !p.before.has(e.id));
        pendingLink = null;
        if (n && !(n.h || []).some(h => h.id === p.id)) {
            const res = await FinUtils.rpc('fin_link_operation', { operation_id: p.id, new_operation_id: n.id });
            if (!res?.ok) FinUtils.handleResult(res);
            else await load();
        }
    }
    const v = from + '|' + to;
    if (!known(v)) $('per').value = ''; else syncPer();
    draw();
}

// Ссылки с других страниц: счёт, статья, ретрит, срок, тип, поиск, одна операция
function fromUrl() {
    const p = new URLSearchParams(location.search), g = k => p.get(k) || '', id = g('account');
    [from, to] = monthOf(TODAY);
    if (id && A.some(a => a.id === id && a.vis)) scope = 'a:' + id;
    else if (g('scope') && (g('scope') === 'com' || A.some(a => a.vis && a.d === g('scope')))) scope = g('scope');
    const [cat, cafe] = g('category').split('|'), obj = g('object');
    if (cat || obj) flt = { cat, cafe, obj, multi: true, key: [FinUtils.refs.categories.find(c => c.id === cat)?.name, CAFE[cafe], FinUtils.refs.objects.find(o => o.id === obj)?.display_name].filter(Boolean).join(', ') || T('Отбор') };
    if (g('from') || g('to') || id || cat || obj) { from = g('from') || D0; to = g('to') || D9; }
    tab = { expense: 'out', refund: 'out', income: 'in', payment: 'in', donation: 'in', transfer: 'mv' }[g('type')] || 'all';
    if (['sum', 'cmp', 'fix'].includes(g('view'))) view = g('view');
    $('q').value = g('q');
    const e = opEvent.get(g('op'));
    if (e) { [from, to] = monthOf(e.d); scope = 'all'; sel = e.id; lim = 1e4; }
    const prev = MM[MM.findIndex(m => m[0] === monthOf(TODAY)[0]) - 1];
    pb = monthOf(TODAY); pa = prev ? [prev[0], prev[1]] : [...pb]; rg = [D0, D9];
}

// page — действия страницы ДДС (fin-dds.js); без него и без права fin_admin — только просмотр.
// department — страница департамента (dept-account.js)
async function mount(el, actions, department) {
    dept = department || null;
    boxes = new Set((dept?.accounts || []).filter(a => a.purpose === 'cashbox').map(a => a.account_id));
    root = el;
    page = actions || null;
    ro = !!dept || !window.hasPermission?.('fin_admin');
    active = true;
    root.classList.add('mf');
    root.hidden = false;
    root.parentElement.classList.add('mf-on');
    window.onLanguageChange = () => location.reload();   // выбор хранится в адресе
    shell();
    const head = () => root.style.setProperty('--mf-top', (document.querySelector('header.sticky')?.offsetHeight || 0) + 12 + 'px');
    head();
    window.addEventListener('resize', head);
    if (!await load()) return;
    fromUrl();
    syncPer();
    draw();
    if (sel) root.querySelector(`.o[data-i="${sel}"]`)?.scrollIntoView({ block: 'center' });
}

// Новый вид — основной (ВГ 02.01.2027). Прежний журнал — запасной, по ссылке ?old=1
const wanted = () => new URLSearchParams(location.search).get('old') !== '1';

window.MoneyFlow = { mount, reload, wanted, get active() { return active; } };
})();
