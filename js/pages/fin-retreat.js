// ==================== ФИНАНСЫ: УЧАСТНИКИ НАШИХ РЕТРИТОВ ====================
// Список, «Проверьте и начислите» и окно человека (ВГ, 29.12.2026). Только наши ретриты новой
// системы расчёта; Сева-ретрит, сторонние мероприятия и гости без события — прежние экраны.
// Считает сервер: fin_retreat_overview (список) и fin_retreat_charge (dry_run — цифры в окне,
// без него — запись), поэтому показанное и записанное совпадают. Возврат, списание, отказ и
// отмена — те же окна, что в карточке участника (fin-participants.js).
(function() {
'use strict';

const e = s => Layout.escapeHtml(String(s ?? ''));
const r2 = v => Math.round((Number(v) + Number.EPSILON) * 100) / 100;
const FP = () => window.FinParticipants;
const ВИДЫ = ['org_fee', 'accommodation', 'meals', 'extra'];
const ВИД = { org_fee: 'Оргвзнос', accommodation: 'Проживание', meals: 'Питание', extra: 'Дополнительно' };
const ВАЛЮТЫ = { INR: 'Рупии', RUB: 'Рубли', USD: 'Доллары', EUR: 'Евро' };
const ТОН = { no: 'bg-amber-50 text-amber-900', chg: 'bg-amber-50 text-amber-900', debt: 'bg-red-50 text-red-800', adv: 'bg-green-50 text-green-900', ok: 'bg-green-50 text-green-900' };

const svg = (d, c = 'w-5 h-5') => `<svg class="${c} inline-block shrink-0" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="${d}"/></svg>`;
const I = { pen: svg('M16.9 4.5l2.6 2.6M4 20l1-4L16.2 4.8a1.8 1.8 0 012.6 0l.4.4a1.8 1.8 0 010 2.6L8 19l-4 1z', 'w-4 h-4'), x: svg('M6 6l12 12M18 6L6 18'),
    clock: svg('M12 7v5l3 2M12 21a9 9 0 100-18 9 9 0 000 18z'), man: svg('M12 12a4 4 0 100-8 4 4 0 000 8zm-8 9a8 8 0 0116 0'), two: svg('M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zm-6 9a6 6 0 0112 0M16 4.5a3.5 3.5 0 010 6.5m2 9a6 6 0 00-2.5-4.9', 'w-4 h-4'),
    doc: svg('M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6'), cash: svg('M3 6h18v12H3zM12 15a3 3 0 100-6 3 3 0 000 6zM6 9v.01M18 15v.01') };
const м = (v, c = 'INR') => `<span class="whitespace-nowrap tabular-nums">${r2(v) < 0 ? '−' : ''}${e(FinUtils.fmtMoney(Math.abs(r2(v)), c))}</span>`;
const суммы = o => Object.entries(o).filter(([, v]) => Math.abs(v) > 0.005).map(([c, v]) => м(v, c)).join(' + ');
const плюс = (o, c, v) => { o[c] = r2((o[c] || 0) + v); };
const чел = n => `${n} ${слово(n, 'человек', 'человека', 'человек')}`;
const слово = (n, a, b, c) => { const x = n % 10, y = n % 100; return x === 1 && y !== 11 ? a : x > 1 && x < 5 && (y < 12 || y > 14) ? b : c; };
let локаль = 'ru-RU';         // в сводке — язык гостя
const день = d => DateUtils.parseDate(d).toLocaleDateString(локаль, { day: 'numeric', month: 'long' });
const период = (a, b) => a.slice(0, 7) === b.slice(0, 7) ? `${Number(a.slice(8))}–${день(b)}` : `${день(a)} – ${день(b)}`;
const кн = (a, t, c = '', v = '') => `<button type="button" class="btn ${c}" data-a="${a}" data-v="${e(v)}">${t}</button>`;
const ссылка = (a, t, v = '') => `<button type="button" class="btn btn-ghost btn-sm h-10 text-primary" data-a="${a}" data-v="${e(v)}">${t}</button>`;
const блок = (i, t, r, b, id = '') => `<section ${id ? `id="${id}"` : ''} class="rounded-2xl border border-base-300 bg-base-100 p-4 mb-3"><div class="flex flex-wrap items-center gap-2 justify-between"><h3 class="font-semibold text-lg flex items-center gap-2">${i}${t}</h3>${r || ''}</div>${b}</section>`;
const строка = (a, b, c = '') => `<div class="flex justify-between gap-3 py-2 ${c}"><span>${a}</span><span class="text-right">${b}</span></div>`;

// ==================== ДАННЫЕ ====================
let чей = null;               // ретрит, по которому загружены расчёты
let обзор = new Map();        // participant_id → строка fin_retreat_overview
let группы = new Map();       // participant_id → { id, name, payer, люди: [id], места: [resident_id] }
const обычные = new Map();    // participant_id → имя и фамилия, если есть духовное имя (ВГ, 29.12)
let загрузка = 0;             // сколько человек ещё считается
let ошибкаЗагрузки = '';
let внутренний = false;       // ретрит команды ШРСК: без сделки в CRM платить не за что, это не пропуск
let фильтр = 'all', поиск = '';
let W = null;                 // открытое окно
const админ = () => !!window.hasPermission?.('fin_admin');
const люди = () => FP().list();
const человек = id => люди().find(p => p.participant_id === id);
const ретрит = () => FP().retreat();
const начислено = p => ВИДЫ.reduce((a, k) => a + (Number(p.balance.blocks?.[k]?.charged) || 0), 0) + (Number(p.balance.general_charged) || 0);
const вал = p => p.balance.currency || 'INR';
const net = p => Number(p.balance.net) || 0;
const списано = b => ВИДЫ.reduce((a, k) => a + (Number(b.blocks?.[k]?.written_off) || 0), 0);
const всегоПо = b => r2(ВИДЫ.reduce((a, k) => a + (Number(b.blocks?.[k]?.charged) || 0), 0) + (Number(b.general_charged) || 0));

function активен() {
    const r = ретрит();
    return !!r && !r.is_external && !FP().noEvent() && !люди().some(p => p.balance?.system === 'legacy_inr');
}

async function загрузить(ids) {
    const r = чей;
    ошибкаЗагрузки = '';
    загрузка += ids.length;
    const порции = [];
    for (let i = 0; i < ids.length; i += 20) порции.push(ids.slice(i, i + 20));
    const поток = async () => {
        for (let п; (п = порции.shift());) {
            const { data, error } = await Layout.db.rpc('fin_retreat_overview', { p_retreat: r, p_ids: п });
            if (r !== чей) return;
            загрузка -= п.length;
            if (error) { ошибкаЗагрузки = error.message; Layout.handleError(error, 'Расчёт участников'); continue; }
            (data || []).forEach(x => обзор.set(x.participant_id, x));
            список();
        }
    };
    await Promise.all([поток(), поток(), поток()]);
}

async function загрузитьИмена() {
    const ids = люди().map(p => p.participant_id).filter(id => !обычные.has(id)), порции = [];
    for (let i = 0; i < ids.length; i += 100) порции.push(ids.slice(i, i + 100));
    await Promise.all(порции.map(async п => {
        const { data, error } = await Layout.db.from('vaishnavas').select('id, first_name, last_name').in('id', п);
        if (error) { Layout.handleError(error, 'Имена участников'); return; }
        data.forEach(v => обычные.set(v.id, [v.first_name, v.last_name].map(x => (x || '').trim()).filter(Boolean).join(' ')));
    }));
}
// обычное имя рядом с духовным; у кого духовного нет или они совпадают — ничего
const обычное = p => { const x = обычные.get(p.participant_id) || ''; return x.toLowerCase() === (p.name || '').trim().toLowerCase() ? '' : x; };
const обычноеHtml = p => обычное(p) ? ` <span class="text-base font-normal text-base-content/70">(${e(обычное(p))})</span>` : '';

async function загрузитьГруппы() {
    const r = чей, ids = люди().map(p => p.participant_id);
    if (!ids.length) return;
    const { data, error } = await Layout.db.rpc('fin_pay_group_get', { p_ids: ids });
    if (r !== чей) return;
    if (error) { Layout.handleError(error, 'Кто платит вместе'); return; }
    const по = {}, свои = new Set(ids);
    (data || []).forEach(x => (по[x.group_id] = по[x.group_id] || []).push(x));
    группы = new Map();
    let n = 0;
    for (const [id, l] of Object.entries(по)) {
        const г = { id, люди: l.map(x => x.participant_id).filter(Boolean), места: l.filter(x => !x.participant_id).map(x => x.resident_id),
            payer: l.find(x => x.is_payer)?.participant_id };
        // чужие этому ретриту участники группы на экран не выходят, но при сохранении остаются
        if (г.люди.filter(x => свои.has(x)).length < 2) { г.люди.forEach(x => группы.set(x, г)); continue; }
        г.name = 'G' + (++n);
        г.люди.forEach(x => группы.set(x, г));
    }
    if (n === 1) [...группы.values()].forEach(г => { if (г.name) г.name = 'G'; });
}
// участники группы из этого ретрита, главный первым
function семья(id) {
    const г = группы.get(id);
    if (!г?.name) return [id];
    return г.люди.filter(x => человек(x) && !отказ(человек(x))).sort((a, b) => (b === г.payer) - (a === г.payer));
}
const главный = id => { const г = группы.get(id); return г?.name && человек(г.payer) ? г.payer : id; };

// Вызывается после каждой загрузки списка участников
async function показать() {
    const вкл = активен();
    document.body.classList.toggle('retreat-mode', вкл);
    if (!вкл) { чей = null; return; }
    const r = ретрит().id;
    if (чей !== r) {
        чей = r; обзор = new Map(); группы = new Map(); загрузка = 0; внутренний = false; фильтр = 'all'; поиск = '';
        список();
        await Promise.all([загрузитьГруппы().then(список), загрузитьИмена().then(список),
            Layout.db.rpc('retreat_is_internal', { p_retreat: r }).then(({ data }) => { if (r === чей) { внутренний = !!data; список(); } }),
            админ() ? загрузить(люди().map(p => p.participant_id)) : null]);
        return;
    }
    const новые = люди().map(p => p.participant_id).filter(id => !обзор.has(id));
    список();
    if (люди().some(p => !обычные.has(p.participant_id))) загрузитьИмена().then(список);
    if (новые.length && админ() && !загрузка) await загрузить(новые);
}

// ==================== СОСТОЯНИЕ УЧАСТНИКА ====================
const отказ = p => !!p.crm_cancelled;
const изменения = o => (o?.changes || []).filter(c => c.action === 'update' || c.action === 'create');
const безЦены = o => !o?.blocks ? [] : ['org_fee', 'accommodation', 'meals'].filter(k => { const b = o.blocks[k]; return b && !b.final && (k === 'org_fee' || /^нет цены/.test(b.note || '')); });
// чего не хватает в прайсе этому человеку; вписанное вручную не просим
const НЕТ_ЦЕНЫ = { org_fee: 'Укажите стоимость ретрита', accommodation: 'Укажите стоимость проживания', meals: 'Укажите стоимость питания' };
const нетЦены = p => { const k = отказ(p) ? [] : безЦены(обзор.get(p.participant_id)).filter(x => !(Number(p.balance.blocks?.[x]?.charged) > 0.005)); return k.length ? НЕТ_ЦЕНЫ[k[0]] : ''; };
const неЗаселён = o => o?.blocks?.accommodation && !o.blocks.accommodation.final && !o.dates?.rooms?.length;
const есть = (p, o) => o ? o.active > 0 || начислено(p) > 0.005 : начислено(p) > 0.005;
const неКому = () => готовые().every(p => неЗаселён(обзор.get(p.participant_id)));   // начислить нечем: номера нет ни у кого
const будет = o => r2((o?.changes || []).filter(c => c.action === 'create').reduce((a, c) => a + Number(c.new_net), 0));

function статус(p) {
    const o = обзор.get(p.participant_id), n = net(p), c = вал(p);
    if (отказ(p)) return n < -0.005 ? ['adv', 'Вернуть или перенести', -n, c] : n > 0.005 ? ['debt', 'Отказ, начисления остались', n, c] : ['ok', 'Отказ', 0, c];
    if (!есть(p, o)) {
        if (o?.no_deal) return n < -0.005 ? ['adv', 'Предоплата', -n, c] : [внутренний ? 'ok' : 'no', внутренний ? 'Не платит' : 'Нет сделки в CRM', 0, c];
        return безЦены(o).length ? ['no', 'Нет цены', 0, c] : ['no', 'Не начислено', будет(o), o?.currency || c];
    }
    if (изменения(o).length) return ['chg', 'Расчёт изменился', 0, c];
    return n > 0.005 ? ['debt', 'Долг', n, c] : n < -0.005 ? ['adv', 'Лишнее', -n, c] : ['ok', 'Оплачено', 0, c];
}
// одни и те же деньги — одно слово: до начисления «Предоплата», после «Лишнее» (ВГ, 31.12)
const словоПлюса = p => есть(p, обзор.get(p.participant_id)) ? 'Лишнее' : 'Предоплата';
const ФИЛЬТРЫ = { all: ['Все', () => true], no: ['Не начислено', p => статус(p)[0] === 'no'], chg: ['Изменился расчёт', p => статус(p)[0] === 'chg'],
    debt: ['Должны', p => net(p) > 0.005], adv: ['Предоплата и лишнее', p => net(p) < -0.005], ok: ['Оплачено', p => статус(p)[1] === 'Оплачено'], off: ['Отказ', отказ] };
const готовые = () => люди().filter(p => { const o = обзор.get(p.participant_id); return o && !отказ(p) && !o.no_deal && !o.error && !есть(p, o) && !безЦены(o).length && (o.changes || []).length; });

function где(o, короче) {
    const d = o?.dates;
    if (!d) return '';
    const места = d.rooms || [];
    const дом = o.blocks?.accommodation?.term?.type === 'self' ? 'Живёт самостоятельно' : места.length ? [...new Set(места.map(x => `${x.building || ''}${x.room ? ` №${x.room}` : ''}`))].join(', ') : 'Номер ещё не назначен';
    return `${дом}${короче ? '' : `, ${период(d.check_in, d.check_out)}`}`;
}

// ==================== СПИСОК ====================
function список() {
    const el = document.getElementById('retreatList');
    if (!el || !чей) return;
    const все = люди(), R = готовые(), q = поиск.trim().toLowerCase(), адм = админ();
    const долги = {}, авансы = {};
    все.forEach(p => { const n = net(p); if (n > 0.005) плюс(долги, вал(p), n); else if (n < -0.005) плюс(авансы, вал(p), -n); });
    const нетЦен = все.filter(p => !отказ(p) && !есть(p, обзор.get(p.participant_id)) && безЦены(обзор.get(p.participant_id)).length);
    // у единиц оргвзнос задан условием CRM, поэтому «прайс пуст» — когда цены нет у большинства
    const безПрайса = нетЦен.filter(p => безЦены(обзор.get(p.participant_id)).includes('org_fee')).length > все.length / 2;
    const вид = все.filter(p => (ФИЛЬТРЫ[фильтр] || ФИЛЬТРЫ.all)[1](p) && (!q || `${p.name} ${обычное(p)} ${где(обзор.get(p.participant_id), 1)}`.toLowerCase().includes(q)))
        .sort((a, b) => (net(b) > 0.005) - (net(a) > 0.005) || (a.name || '').localeCompare(b.name || '', 'ru'));
    const фокус = document.activeElement?.id === 'retSearch' ? document.activeElement.selectionStart : null;
    el.innerHTML = `
        ${ошибкаЗагрузки ? `<div class="rounded-2xl bg-red-50 text-red-800 p-4 mb-3">⚠ Расчёт загрузился не у всех: ${e(ошибкаЗагрузки)} ${кн('reload', 'Повторить', 'btn-sm ml-2')}</div>` : ''}
        ${безПрайса ? `<div class="rounded-2xl bg-amber-50 text-amber-900 p-4 mb-3 flex flex-wrap items-center gap-3"><div class="flex-1 min-w-[220px]"><b>⚠ Укажите стоимость ретрита</b><div class="text-sm">В прайсе пока нет цен: ${чел(нетЦен.length)} без расчёта, начислить можно только вручную. Питание считаем по общей цене. Предоплату принимать можно.</div></div><a class="btn" href="../crm/retreat-prices.html?retreat=${e(чей)}">Открыть прайс</a></div>`
        : нетЦен.length ? `<div class="rounded-2xl bg-amber-50 text-amber-900 p-4 mb-3"><b>⚠ Нет цены в прайсе: ${чел(нетЦен.length)}</b><div class="text-sm">${нетЦен.slice(0, 8).map(p => e(p.name)).join(', ')}${нетЦен.length > 8 ? ` и ещё ${нетЦен.length - 8}` : ''}. Впишите цену в <a class="link" href="../crm/retreat-prices.html?retreat=${e(чей)}">прайс</a> или в расчёт человека.</div></div>` : ''}
        ${R.length && адм ? `<div class="rounded-2xl bg-amber-50 text-amber-900 p-4 mb-3 flex flex-wrap items-center gap-3"><div class="flex-1 min-w-[220px]"><b>Ещё не начислено: ${чел(R.length)}</b><div class="text-sm">${неКому() ? '⚠ Начислить пока некому: номер ещё не назначен. Поставьте человека в шахматку, и расчёт дополнится.' : 'Расчёт готов: прайс ретрита, номер из шахматки, питание и условия из CRM.'}</div></div>${неКому() ? '<a class="btn" href="../placement/timeline.html" target="_blank">Открыть шахматку</a>' : кн('all', 'Проверить и начислить всем', 'btn-primary', '')}</div>` : ''}
        <div class="flex flex-wrap items-center gap-2 mb-3"><input type="search" id="retSearch" class="input input-bordered w-full sm:w-56 h-11" placeholder="Имя или номер" value="${e(поиск)}" aria-label="Имя или номер">
            ${Object.entries(ФИЛЬТРЫ).map(([k, [т, f]]) => { const n = все.filter(f).length; return n || k === 'all' ? `<button type="button" class="btn btn-sm h-10 ${фильтр === k ? 'btn-neutral' : 'btn-ghost'}" data-a="flt" data-v="${k}" aria-pressed="${фильтр === k}">${т} ${n}</button>` : ''; }).join('')}</div>
        <div class="mb-2 flex flex-wrap gap-x-5">${`<span>Долги: <b>${суммы(долги) || 'нет'}</b></span>`}${суммы(авансы) ? `<span>Предоплата и лишнее: <b>${суммы(авансы)}</b></span>` : ''}${загрузка > 0 ? `<span class="text-base-content/70"><span class="loading loading-spinner loading-xs"></span> Считаем, осталось ${чел(загрузка)}</span>` : ''}</div>
        <div class="bg-base-100 rounded-2xl shadow-sm divide-y divide-base-200">${вид.map(строкаЧеловека).join('') || `<div class="p-6 text-center">${все.length ? 'Никого не нашли' : 'Участников пока нет'}</div>`}</div>`;
    if (фокус !== null) { const s = document.getElementById('retSearch'); s.focus(); s.setSelectionRange(фокус, фокус); }
}

function строкаЧеловека(p) {
    const id = p.participant_id, o = обзор.get(id), s = статус(p), г = группы.get(id), гл = главный(id), ждём = админ() && !o && загрузка > 0;
    const [к, т, стиль] = !админ() ? ['open', 'Открыть', 'btn-ghost'] : отказ(p) ? (Math.abs(net(p)) > 0.005 ? ['open', 'Решить', ''] : ['open', 'Открыть', 'btn-ghost'])
        : s[1] === 'Нет цены' ? ['open', 'Указать цену', ''] : s[0] === 'no' && !o?.no_deal ? ['open', 'Начислить', 'btn-primary'] : s[0] === 'chg' ? ['open', 'Посмотреть', '']
        : s[0] === 'debt' ? ['pay', 'Принять оплату', 'btn-primary'] : ['open', 'Открыть', 'btn-ghost'];
    const где_ = где(o), плюс = s[0] !== 'adv' && net(p) < -0.005 ? `${словоПлюса(p)} ${м(-net(p), вал(p))}` : '';
    return `<div class="relative flex items-center gap-x-3 gap-y-2 px-3 py-2 sm:p-3 sm:flex-wrap"><div class="flex-1 min-w-0 sm:min-w-[200px]"><button type="button" class="text-left w-full after:absolute after:inset-0 sm:after:hidden" data-a="open" data-v="${id}">
            <span class="flex sm:flex-wrap items-center gap-x-2"><span class="truncate sm:whitespace-normal"><b>${e(p.name || 'без имени')}</b>${обычноеHtml(p)}</span>${г?.name ? `<span class="inline-flex items-center gap-1 text-sm text-base-content/70" title="Платят вместе">${I.two}${г.name}</span>` : ''}</span>
            ${где_ || гл !== id || плюс ? `<span class="block text-sm text-base-content/70 min-h-6 ${s[2] ? 'pr-44' : 'pr-28'} sm:pr-0"><span class="sm:hidden">${e(где(o, 1).replace('Номер ещё не назначен', 'Без номера'))}${плюс ? `${где_ ? ', ' : ''}<span class="text-green-800">${плюс.replace(/^./, x => где_ ? x.toLowerCase() : x)}</span>` : ''}</span><span class="hidden sm:inline">${e(где_)}</span>${гл !== id ? `${где_ ? '. ' : ''}Платит ${e(человек(гл).name)}` : ''}</span>` : ''}</button>
            ${плюс ? `<span class="hidden sm:block text-sm text-green-800">${плюс}</span>` : ''}
            ${s[0] === 'chg' && net(p) > 0.005 ? `<span class="block text-sm text-red-800">Долг ${м(net(p), вал(p))}</span>` : ''}
            ${нетЦены(p) ? `<span class="hidden sm:block text-sm text-amber-800">⚠ ${нетЦены(p)}</span>` : ''}
            ${FP().notes(p)}</div>
        ${ждём ? '<span class="loading loading-dots loading-sm"></span>' : `<span class="absolute right-3 bottom-2 sm:static"><span class="inline-block rounded-lg px-2 sm:px-3 py-0.5 sm:py-1 text-sm sm:text-base ${ТОН[s[0]]}">${s[1]}${s[2] ? ` <b>${м(s[2], s[3])}</b>` : ''}</span></span>`}
        <span class="hidden sm:flex sm:w-44 sm:justify-end">${кн(к, т, `btn-sm h-10 w-full sm:w-auto ${стиль}`, id)}</span></div>`;
}

// ==================== ОКНО ====================
function окно() {
    let w = document.getElementById('retWin');
    if (w) return w;
    document.body.insertAdjacentHTML('beforeend', `<dialog id="retWin" class="modal" aria-labelledby="retWinTitle"><div class="modal-box fin-win fin-flow max-w-3xl" id="retBox"></div></dialog>`);
    w = document.getElementById('retWin');
    w.addEventListener('click', нажатие);
    w.addEventListener('change', смена);
    w.addEventListener('focusout', ev => { if (ev.target.dataset?.dirty) { delete ev.target.dataset.dirty; ev.target.dispatchEvent(new Event('change', { bubbles: true })); } });
    w.addEventListener('submit', ev => { ev.preventDefault(); заметка(); });
    w.addEventListener('cancel', ev => { if (ev.target === w) { ev.preventDefault(); закрыть(); } });
    return w;
}
const правлено = () => !!W && W.вид === 'form' && !!(W.ред.cur || Object.keys(W.ред.terms).length || W.ред.extra || W.ред.late || W.ред.meals);
function закрыть(молча) {
    if (!молча && правлено() && !confirm('Закрыть без сохранения? Изменения в расчёте не запишутся')) return false;
    W = null;
    окно().close();
    return true;
}
const шапка = (т, под, справа = '') => `<div class="win-x"><button type="button" class="btn btn-square bg-base-100 border-base-300" data-a="close" aria-label="Закрыть">${I.x}</button></div>
    <div class="fin-top flex flex-wrap items-start justify-between gap-2" style="padding-right:3.75rem"><div><h2 class="text-xl font-bold" id="retWinTitle" tabindex="-1">${т}</h2><div class="text-sm text-base-content/70">${под}</div></div>${справа}</div>`;
const названиеРетрита = () => { const r = ретрит(); const г = r.start_date.slice(0, 4), и = Layout.getName(r); return и.includes(г) ? и : `${г} · ${и}`; };
const датыРетрита = () => { const r = ретрит(); return r.end_date ? период(r.start_date, r.end_date) : день(r.start_date); };
function рисовать(сверху) {
    if (!W) return;
    const b = document.getElementById('retBox'), y = сверху ? 0 : b.scrollTop;
    // ответ сервера приходит, пока человек печатает дальше: поле под курсором и начатую заметку не теряем
    const a = document.activeElement, поле_ = !сверху && a?.matches('#retWin input') && a.type !== 'checkbox' ? { s: a.dataset.k ? `[data-k="${a.dataset.k}"]` : `#${a.id}`, v: a.value } : null;
    const черновик = ['retNote', 'retNoteDue'].map(id => [id, document.getElementById(id)?.value]);
    b.innerHTML = { all: всемHtml, form: формаHtml, sum: сводкаHtml, wait: () => шапка('', '') + '<div class="py-16 text-center"><span class="loading loading-spinner loading-md"></span></div>' }[W.вид]();
    if (!сверху) черновик.forEach(([id, v]) => { const x = document.getElementById(id); if (x && v) x.value = v; });
    const x = поле_ && b.querySelector(поле_.s);
    if (x) { x.focus({ preventScroll: true }); if (x.value !== поле_.v) { x.value = поле_.v; x.dataset.dirty = '1'; } }
    b.scrollTop = y;
    if (сверху) document.getElementById('retWinTitle')?.focus({ preventScroll: true });
    if (W.вид === 'form') дополнить();
    if (W.вид === 'sum') FinLang.перевести(b);
}

// ---- Начислить всем ----
function всемHtml() {
    const R = готовые(), в = R.filter(p => !W.снято.has(p.participant_id)), T = {};
    в.forEach(p => { const o = обзор.get(p.participant_id); плюс(T, o.currency, будет(o)); });
    const нет = люди().filter(p => !отказ(p) && !есть(p, обзор.get(p.participant_id)) && безЦены(обзор.get(p.participant_id)).length);
    const общаяЕда = в.filter(p => { const m = обзор.get(p.participant_id).blocks?.meals; return m?.common_price && Number(m.final?.INR) > 0; }).length;
    return шапка('Проверьте и начислите', 'Снимите галочку, если кому-то рано') + `<div class="fin-mid">
        ${W.ошибки?.length ? `<div class="rounded-xl bg-red-50 text-red-800 p-3 mb-3"><b>⚠ Не начислено: ${чел(W.ошибки.length)}</b>${W.ошибки.map(x => `<div class="text-sm">${e(x)}</div>`).join('')}</div>` : ''}
        <div class="divide-y divide-base-300 border-y border-base-300">${R.map(p => { const o = обзор.get(p.participant_id), усл = Object.values(o.blocks || {}).some(b => b.term);
            return `<label class="flex items-center gap-3 py-2 min-h-12 cursor-pointer"><input type="checkbox" class="checkbox" data-k="skip" data-v="${p.participant_id}" ${W.снято.has(p.participant_id) ? '' : 'checked'}><span class="flex-1 min-w-0"><b>${e(p.name)}</b>${обычноеHtml(p)}<span class="block text-sm text-base-content/70">${e(где(o))}${усл ? ', есть особые условия' : ''}</span>${неЗаселён(o) ? '<span class="block text-sm text-amber-800">⚠ Проживание не войдёт: номер ещё не назначен</span>' : ''}</span><b>${м(будет(o), o.currency)}</b></label>`; }).join('') || '<div class="py-4">Всем уже начислено</div>'}</div>
        ${нет.length ? `<div class="rounded-xl bg-amber-50 text-amber-900 p-3 mt-3"><b>⚠ Не начислим: ${чел(нет.length)}</b><div class="text-sm">Нет цены в прайсе ретрита. Впишите её в <a class="link" href="../crm/retreat-prices.html?retreat=${e(чей)}">прайс</a> или в расчёт человека.</div>
            <details class="text-sm mt-1"><summary class="cursor-pointer min-h-8 flex items-center link">Показать имена</summary>${нет.map(p => e(p.name)).join(', ')}</details></div>` : ''}
        ${общаяЕда ? `<div class="rounded-xl bg-amber-50 text-amber-900 p-3 mt-3"><b>⚠ Питание по общей цене: ${чел(общаяЕда)}</b><div class="text-sm">В прайсе ретрита нет цены питания. Когда впишете её, появится «Расчёт изменился».</div></div>` : ''}</div>
        <div class="fin-foot flex flex-wrap items-center gap-3"><div class="flex-1 min-w-[200px]"><div class="text-sm">Начислим: ${чел(в.length)}${в.length < R.length ? ` из ${R.length}` : ''}</div><div class="text-xl font-bold">${суммы(T) || м(0)}</div></div>${кн('close', 'Отмена', 'btn-ghost')}<button type="button" class="btn btn-primary" data-a="doAll" ${в.length ? '' : 'disabled'}>Начислить</button></div>`;
}
async function начислитьВсем(btn) {
    const ids = готовые().map(p => p.participant_id).filter(id => !W.снято.has(id)), r = чей, ошибки = [];
    let готово = 0;
    const послать = l => FinUtils.rpc('fin_retreat_charge', { retreat_id: r, mode: 'new_only', people: l.map(id => ({ participant_id: id })) });
    btn.disabled = true;
    for (let i = 0; i < ids.length; i += 10) {
        btn.textContent = `Начисляем: ${i} из ${ids.length}`;
        const l = ids.slice(i, i + 10), res = await послать(l);
        if (res?.ok) { готово += l.length; continue; }
        // порция не прошла целиком — по одному, чтобы один человек не остановил остальных
        for (const id of l) { const x = await послать([id]); if (x?.ok) готово++; else ошибки.push(x?.error?.message || 'Ошибка'); }
    }
    ids.forEach(id => обзор.delete(id));
    if (готово) Layout.showNotification(`Начислено: ${чел(готово)}`, 'success');
    await FP().refresh();
    if (!W || W.вид !== 'all') return;
    if (ошибки.length) { W.ошибки = ошибки; рисовать(true); } else закрыть(true);
}

// ---- Окно человека ----
const пусто = () => ({ cur: null, terms: {}, extra: null, late: null, meals: null });
async function открыть(id, opts = {}) {
    if (!человек(id)) return;
    const w = окно();
    W = { id, вид: 'wait', ред: пусто(), открыт: null, добавить: false, другое: false, перенос: false, пред: null, ошибка: '', лента: null, заметки: null };
    const моё = W;
    рисовать();
    if (!w.open) w.showModal();
    if (!обзор.has(id)) await загрузить([id]);
    await Promise.all([FP().prepareCard(id, обзор.get(id)), загрузитьМеста()]);
    if (W !== моё) return;
    const o = обзор.get(id);
    if (!отказ(человек(id)) && безЦены(o).length && !есть(человек(id), o)) W.открыт = безЦены(o)[0];
    await посчитать();
    if (W !== моё) return;
    W.вид = opts.вид || 'form';
    рисовать(true);
    загрузитьЗаметки();
}

// Запрос к серверу из правок окна
function запрос() {
    const р = W.ред, x = { participant_id: W.id };
    if (р.cur) x.currency_code = р.cur;
    const terms = Object.entries(р.terms).map(([block, v]) => ({ block, ...v }));
    if (terms.length) x.terms = terms;
    const доп = [р.late, р.extra].filter(y => y && Number(y.amount) > 0);
    if (доп.length) x.extra = доп.map(y => ({ ...y, amount: r2(y.amount), description: (y.description || '').trim() || 'Дополнительно' }));
    if (р.meals) x.meals = р.meals;
    return x;
}
async function посчитать() {
    const моё = W, p = человек(W.id);
    if (отказ(p) && !есть(p, обзор.get(W.id))) { W.пред = null; return; }
    const n = W.расчёт = (W.расчёт || 0) + 1;
    const res = await FinUtils.rpc('fin_retreat_charge', { retreat_id: чей, dry_run: true, people: [запрос()] });
    if (W !== моё || W.расчёт !== n) return;
    if (res?.ok) { W.пред = res.result[0]; W.ошибка = ''; } else W.ошибка = res?.error?.message || 'Расчёт не получился';
}
async function пересчитать() { const моё = W; await посчитать(); if (W === моё) рисовать(); }

// Что будет после «Начислить»: суммы по видам
const строки = k => (W.пред?.charges || []).filter(c => c.kind === k);
const итогВида = k => r2(строки(k).reduce((a, c) => a + Number(c.net), 0));
const основная = k => { const l = строки(k); return l.find(c => c.auto) || (l.length === 1 ? l[0] : null); };
const балансОкна = () => W.пред?.balance || человек(W.id).balance;
const валОкна = () => балансОкна().currency || 'INR';
const условие = k => { const t = W.ред.terms[k]; if (t) return t.type === 'clear' ? null : t; const x = обзор.get(W.id)?.blocks?.[k]?.term; return x ? { ...x, изCRM: true } : null; };
// те, за кого платит этот человек и кому расчёт готов, но ещё не начислен
const ждутНачисления = () => главный(W.id) !== W.id ? [] : семья(W.id).filter(x => { const o = обзор.get(x); return x !== W.id && !есть(человек(x), o) && изменения(o).length > 0; });
const надоЗаписать = () => !отказ(человек(W.id)) && (изменения(обзор.get(W.id)).length > 0 || ждутНачисления().length > 0) || правлено();

// Примечания расчёта приходят из базы с точкой: «721.15 ₽» → «721,15 ₽»
const сЗапятой = s => s.replace(/(\d)\.(\d{1,2})(?= ?[₽₹$€])/g, '$1,$2').replace(/([₽₹$€] ?\d[\d \u00a0]*)\.(\d{1,2})(?![\d.])/g, '$1,$2');
const подробно = k => сЗапятой(подробноКак(k));
function подробноКак(k) {
    const o = обзор.get(W.id), l = строки(k), b = W.пред?.blocks?.[k] || o?.blocks?.[k];
    if (k === 'extra') return l.length ? l.map(c => c.description).join('; ') : 'Такси, сим-карта, поздний выезд и другое';
    const нет = b && !b.final && !l.length ? (k === 'org_fee' ? '⚠ В прайсе ретрита нет цены' : (/^нет цены/.test(b.note || '') ? '⚠ ' : '') + (b.note || '')) : '';
    if (нет) return нет;
    return l.map(c => c.description).join('; ') || (k === 'org_fee' ? 'По прайсу ретрита' : '');
}
const усл = t => !t ? '' : t.type === 'discount' ? `скидка ${Number(t.percent)}%` : { full: '', child: 'ребёнок', free: 'не берём', donation: 'за пожертвование', self: 'сам', tickets: 'по билетам', fixed: 'своя сумма' }[t.type] ?? t.type;

function видHtml(k) {
    const o = W.открыт === k, t = k === 'extra' ? null : условие(k), п = подробно(k), у = [усл(t), t?.reason].filter(Boolean).join(': ');
    return `<div><button type="button" class="w-full text-left flex items-center gap-3 py-2 min-h-14" data-a="edit" data-v="${k}" aria-expanded="${o}"><span class="flex-1 min-w-0"><span class="font-medium">${ВИД[k]}</span>
        <span class="block text-sm ${п.startsWith('⚠') ? 'text-amber-800' : 'text-base-content/70'}">${e(п)}</span>${у ? `<span class="block text-sm font-medium">${e(у.charAt(0).toUpperCase() + у.slice(1))}</span>` : ''}</span>
        <b class="text-lg">${м(итогВида(k), валОкна())}</b>${I.pen}</button>${o ? правкаHtml(k) : ''}</div>`;
}
const поле = (k, v, w, l, type = 'number') => `<input type="${type}" ${type === 'number' ? 'min="0" step="0.01" inputmode="decimal"' : ''} class="input input-bordered ${w} h-11" data-k="${k}" value="${e(v)}" aria-label="${l}">`;
function правкаHtml(k) {
    const c = валОкна(), знак = e(FinUtils.symbol(c));
    if (k === 'extra') {
        const x = W.ред.extra, было = Object.values(FP().charges()).filter(y => y.kind === 'extra' && !y.is_cancelled);
        return `<div class="rounded-xl bg-base-200 p-3 mb-2">${было.map(y => `<div class="flex flex-wrap items-center gap-2 pb-2"><span class="flex-1 min-w-[150px]">${e(y.description || '')}</span><b>${м(y.net_amount, y.currency_code)}</b>${ссылка('cancelCharge', 'Отменить', y.id)}</div>`).join('')}
            <div class="flex flex-wrap items-end gap-3"><label class="text-sm"><span class="block mb-1">Добавить, ${знак}</span>${поле('extraAmt', x?.amount || '', 'w-32', 'Сумма')}</label><label class="text-sm flex-1 min-w-[180px]"><span class="block mb-1">За что</span>${поле('extraFor', x?.description || '', 'w-full', 'За что', 'text')}</label>${кн('edit', 'Готово', 'btn-neutral', k)}</div></div>`;
    }
    const l = строки(k), о = основная(k), t = условие(k);
    const несколько = l.length > 1 ? `<div class="text-sm mb-3">${l.map(y => `<div class="flex justify-between gap-3"><span>${e(y.description || '')}</span><b>${м(y.net, y.currency)}</b></div>`).join('')}<div class="mt-1">${о ? 'Сумма ниже меняет основную строку, остальные не тронет.' : 'Строк несколько, правьте нужную отдельно.'} ${ссылка('full', 'Править построчно')}</div></div>` : '';
    return `<div class="rounded-xl bg-base-200 p-3 mb-2">${k === 'meals' ? лентаHtml() : ''}${несколько}${l.length > 1 && !о ? '' : `
        <div class="flex flex-wrap items-end gap-3"><label class="text-sm"><span class="block mb-1">Сумма, ${знак}</span>${поле('sum.' + k, о ? r2(о.net) : '', 'w-36 text-lg font-semibold', 'Сумма')}</label>
        <div class="flex flex-wrap gap-2">${кн('pc', 'Скидка 50%', t?.type === 'discount' && Number(t.percent) === 50 ? 'btn-neutral' : 'bg-base-100', k + '|50')}${кн('pc', 'Не берём', t?.type === 'free' ? 'btn-neutral' : 'bg-base-100', k + '|100')}${t ? кн('clr', 'Как в прайсе', 'btn-ghost', k) : ''}</div></div>
        ${W.ред.terms[k] && W.ред.terms[k].type !== 'clear' ? `<label class="text-sm block mt-3"><span class="block mb-1">Причина, обязательно. Её увидит и менеджер в CRM</span>${поле('why.' + k, W.ред.terms[k].reason || '', 'w-full', 'Причина', 'text')}</label>` : ''}`}
        <div class="text-right mt-3">${кн('edit', 'Готово', 'btn-neutral', k)}</div></div>`;
}

// ---- Питание по дням ----
async function загрузитьЛенту() {
    const моё = W, r = ретрит();
    const сдвиг = (iso, n) => { const d = DateUtils.parseDate(iso); d.setDate(d.getDate() + n); return DateUtils.toISO(d); };
    const { data, error } = await Layout.db.rpc('eating_detail', { p_from: сдвиг(r.start_date, -14), p_to: сдвиг(r.end_date || r.start_date, 45) })
        .eq('vaishnava_id', W.id).eq('retreat_id', чей).order('d');
    if (error) { Layout.handleError(error, 'Питание по дням'); }
    const meals = (data || []).filter(x => x.kind === 'resident' && x.ref_id).map(x => ({ d: x.d, b: !!x.breakfast, l: !!x.lunch, ref: x.ref_id }));
    const ids = [...new Set(meals.map(m => m.ref))];
    const [base, { data: места }] = await Promise.all([FinGuests.базаПитания(meals), ids.length ? Layout.db.from('residents').select('id, check_in, check_out').in('id', ids) : { data: [] }]);
    if (W !== моё) return;
    W.лента = { meals, base, места: Object.fromEntries((места || []).map(p => [p.id, p])) };
    W.лента.было = JSON.stringify(FinGuests.пропускиДляЗаписи(meals, base, W.лента.места));
    if (W.открыт === 'meals') рисовать();
}
// поставить можно то, что кухня считала, и крайние приёмы: завтрак в день заезда, обед в день выезда
const можноПриём = (x, i, k) => { const m = x.meals[i], p = x.места[m.ref]; return x.base[i][k] || (k === 'b' ? p?.check_in === m.d : p?.check_out === m.d); };
function лентаHtml() {
    const x = W.лента;
    if (!x) return '<div class="mb-3"><span class="loading loading-spinner loading-sm"></span> Дни питания</div>';
    if (!x.meals.length) return '<div class="text-sm mb-3">В шахматке у человека нет дней питания: он ещё не заселён или живёт без прасада. Сумму можно вписать вручную.</div>';
    return `<div class="text-sm mb-2">Нажмите на завтрак или обед, если человек не ест. Кухня увидит это сразу после сохранения.</div>
        <div class="grid grid-cols-2 sm:grid-cols-5 gap-2 mb-3">${x.meals.map((m, i) => `<div class="rounded-xl border border-base-300 bg-base-100 p-2"><div class="font-medium text-sm">${день(m.d)}</div>${[['b', 'Завтрак'], ['l', 'Обед']].map(([k, т]) => можноПриём(x, i, k)
            ? `<button type="button" class="w-full min-h-10 rounded-lg px-2 mt-1 text-left ${m[k] ? 'bg-green-50 text-green-900' : 'bg-red-50 text-red-800 line-through'}" data-a="meal" data-v="${i}|${k}" aria-pressed="${m[k]}">${т}</button>` : '').join('')}</div>`).join('')}</div>`;
}

// ---- Кто платит ----
function ктоHtml() {
    const id = W.id, гл = главный(id), M = семья(id), адм = админ();
    const сумма = x => { const p = человек(x), o = обзор.get(x); return x === id ? м(всегоПо(балансОкна()), валОкна()) : есть(p, o) ? м(всегоПо(p.balance), вал(p)) : `${м(будет(o), o?.currency || вал(p))} <span class="text-sm font-normal">не начислено</span>`; };
    // переплату одного зачесть в долг другого
    const зачёт = M.filter(x => x !== id && net(человек(x)) * net(человек(id)) < -0.00001);
    return блок(I.man, 'Кто платит', адм ? ссылка('add', W.добавить ? 'Свернуть' : 'Добавить, за кого ещё платят') : '', `<div class="mt-1 text-xl font-semibold">${e(человек(гл).name)}${обычноеHtml(человек(гл))}</div>
        <div class="text-sm text-base-content/70">${M.length > 1 ? `Платит за ${M.length} ${слово(M.length, 'человека', 'человек', 'человек')}. Номер и расчёт у каждого свои.` : 'Платит за себя'}</div>
        ${M.length > 1 ? `<div class="divide-y divide-base-300 mt-2">${M.map(x => `<div class="flex flex-wrap items-center gap-2 py-1"><button type="button" class="flex-1 min-w-[150px] text-left font-medium min-h-10 ${x === id ? '' : 'text-primary'}" data-a="open" data-v="${x}">${e(человек(x).name)}${обычноеHtml(человек(x))}</button><b>${сумма(x)}</b>${x === гл ? '<span class="text-sm px-3">главный</span>' : `${ссылка('lead', 'Сделать главным', x)}${ссылка('leave', 'Убрать', x)}`}</div>`).join('')}</div>` : ''}
        ${зачёт.map(x => { const я = net(человек(id)) < 0; return `<div class="rounded-xl bg-green-50 text-green-900 px-3 py-2 mt-2 flex flex-wrap items-center gap-2"><span class="flex-1">У ${я ? 'этого человека' : e(человек(x).name)} ${словоПлюса(человек(я ? id : x)).toLowerCase()} ${м(Math.abs(net(человек(я ? id : x))), вал(человек(я ? id : x)))}, а ${я ? e(человек(x).name) : 'этот человек'} в долгу</span>${кн('offset', 'Зачесть', 'btn-sm h-10', x)}</div>`; }).join('')}
        ${W.добавить ? добавитьHtml(M) : ''}`);
}
function добавитьHtml(M) {
    const номера = x => (обзор.get(x)?.dates?.rooms || []).map(r => `${r.building}|${r.room}`), мои = M.flatMap(номера);
    const свои = люди().filter(p => !M.includes(p.participant_id) && !отказ(p)).sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ru'));
    const рядом = свои.filter(p => номера(p.participant_id).some(n => мои.includes(n))), прочие = свои.filter(p => !рядом.includes(p));
    const r = p => { const id = p.participant_id, г = группы.get(id); return `<div class="flex items-center gap-3 py-1" data-имя="${e(`${p.name || ''} ${обычное(p)}`.toLowerCase())}"><span class="flex-1 min-w-0">${e(p.name)}${обычноеHtml(p)}<span class="block text-sm text-base-content/70">${e(где(обзор.get(id)))}${г?.name ? `. Уже платит вместе с другими (${г.name})` : ''}</span></span>${кн('join', 'Добавить', 'btn-sm h-10', id)}</div>`; };
    return `<div class="rounded-xl bg-base-200 p-3 mt-3">${рядом.length ? `<div class="font-medium">Соседи по номеру</div>${рядом.map(r).join('')}` : ''}<div class="font-medium ${рядом.length ? 'mt-3' : ''}">Другие участники</div>
        <input type="search" class="input input-bordered w-full h-11 my-2" id="retJoinFind" placeholder="Имя" aria-label="Имя"><div class="max-h-64 overflow-y-auto" id="retJoinList">${прочие.map(r).join('')}</div></div>`;
}
async function группа(изменить) {
    const г = группы.get(W.id) || { люди: [W.id], места: [], payer: W.id };
    const x = { люди: [...г.люди], payer: г.name ? г.payer : W.id, убрать: [] };
    изменить(x);
    const res = await FinUtils.rpc('fin_pay_group_save', { members: x.люди, residents: г.места, payer_id: x.payer, remove: x.убрать });
    if (!FinUtils.handleResult(res)) return;
    await загрузитьГруппы();
    список(); рисовать();
}

// ---- Деньги, заметки, другие действия ----
function деньгиHtml() {
    const l = FP().payments().filter(x => x.type !== 'reversal');
    if (!l.length) return '';
    const c = вал(человек(W.id));
    return блок(I.cash, 'Что уже заплатили', '', `<div class="divide-y divide-base-300 mt-1">${l.map(x => `<div class="flex flex-wrap items-center gap-x-3 py-2 ${x.is_reversed ? 'opacity-60 line-through' : ''}"><span class="flex-1 min-w-[150px]">${день(x.occurred_on)} ${x.occurred_on.slice(0, 4)}<span class="block text-sm text-base-content/70">${e([x.direction === 'out' && x.type === 'payment' ? 'Сдача' : x.type === 'payment' ? '' : FinUtils.typeLabel(x.type), x.account_name || FinUtils.channelLabel(x.payment_channel)].filter(Boolean).join(', '))}</span></span>
        <b>${м(x.direction === 'out' ? -x.amount : x.amount, x.currency_code)}</b>${x.settle_amount != null && x.currency_code !== c ? `<span class="text-sm">это ${м(x.settle_amount, x.settle_currency)}</span>` : ''}
        ${админ() && x.type === 'payment' && x.direction !== 'out' && x.operation_id && !x.is_reversed ? `<a class="btn btn-ghost btn-sm h-10 text-primary" href="dds.html?op=${x.operation_id}">Исправить</a>` : ''}</div>`).join('')}</div>`);
}
async function загрузитьЗаметки() {
    const моё = W, d = обзор.get(W?.id)?.deal_id;
    if (!d) return;
    const { data } = await Layout.db.from('crm_communications').select('summary, content, due_date, created_at, created_by:vaishnavas(spiritual_name, first_name)')
        .eq('deal_id', d).in('type', ['note', 'payment_promise']).not('summary', 'like', '[ИМПОРТ]%').order('created_at', { ascending: false }).limit(20);
    if (W !== моё) return;
    W.заметки = data || [];
    if (W.вид === 'form') рисовать();
}
const заметкиHtml = () => !обзор.get(W.id)?.deal_id ? '' : блок(I.doc, 'Договорённость об оплате', '', `${(W.заметки || []).map(n => `<div class="py-2 border-b border-base-300"><div>${e(n.summary)}${n.content ? `. ${e(n.content)}` : ''}</div><div class="text-sm text-base-content/70">${DateUtils.formatShort(new Date(n.created_at))}${n.created_by ? `, ${e(n.created_by.spiritual_name || n.created_by.first_name || '')}` : ''}${n.due_date ? `, срок ${день(n.due_date)}` : ''}</div></div>`).join('')}
    <form class="flex flex-wrap items-end gap-3 mt-3"><label class="text-sm flex-1 min-w-[200px]"><span class="block mb-1">О чём договорились. Увидит и менеджер в CRM</span><input type="text" id="retNote" class="input input-bordered w-full h-11"></label>
    <label class="text-sm"><span class="block mb-1">Заплатит до</span><input type="date" id="retNoteDue" class="input input-bordered h-11"></label><button type="submit" class="btn h-11 min-h-0">Записать</button></form>`);
async function заметка() {
    const т = document.getElementById('retNote').value.trim();
    if (!т) { document.getElementById('retNote').focus(); return; }
    if (await FP().addDealNote(обзор.get(W.id).deal_id, т, null, document.getElementById('retNoteDue').value || null, 'payment_promise')) { FP().reloadNotes(); загрузитьЗаметки(); }
}
function другоеHtml() {
    const p = человек(W.id), n = net(p), д = [];
    if (n < -0.005) д.push(['refund', есть(p, обзор.get(W.id)) ? 'Вернуть лишнее' : 'Вернуть предоплату'], ['move', 'Перенести на другой ретрит'], ['gift', 'Записать лишнее пожертвованием']);
    if (n > 0.005) д.push(['forgive', 'Простить долг']);
    if (!отказ(p) && !обзор.get(W.id)?.no_deal) д.push(['quit', 'Отказ от участия']);
    д.push(['hist', W.история ? 'Скрыть начисления' : 'Все начисления']);
    const видно = W.другое || отказ(p);
    return блок(I.doc, 'Другие действия', отказ(p) ? '' : ссылка('other', W.другое ? 'Свернуть' : 'Показать'), видно ? `<div class="flex flex-wrap gap-2 mt-2">${д.map(([a, т]) => кн(a, т)).join('')}</div>
        ${n >= -0.005 && FP().payments().some(x => x.type === 'payment' && !x.is_reversed) && !отказ(p) ? '<div class="text-sm mt-2">Вернуть можно предоплату. Если человек не едет, сначала нажмите «Отказ от участия»: оплаченное станет предоплатой.</div>' : ''}
        ${W.история ? историяHtml() : ''}${W.перенос ? переносHtml(-n, вал(p)) : ''}` : '');
}
function переносHtml(v, c) {
    const R = FP().retreats().filter(r => r.id !== чей && !r.is_external && (r.end_date || r.start_date) >= DateUtils.toISO(new Date())).sort((a, b) => a.start_date.localeCompare(b.start_date));
    return `<div class="rounded-xl bg-base-200 p-3 mt-3"><div>Предоплата перейдёт на выбранный ретрит, касса не изменится.</div><div class="flex flex-wrap items-end gap-3 mt-3"><label class="text-sm"><span class="block mb-1">Сумма, ${e(FinUtils.symbol(c))}</span>${поле('moveSum', r2(v), 'w-32', 'Сумма')}</label>
        <label class="text-sm flex-1 min-w-[220px]"><span class="block mb-1">Куда</span><select id="retMoveTo" class="select select-bordered w-full"><option value="">Выберите</option>${R.map(r => `<option value="${r.id}">${e(`${r.start_date.slice(0, 4)} · ${Layout.getName(r)}, ${период(r.start_date, r.end_date || r.start_date)}`)}</option>`).join('')}<option value="none">Оставить на балансе без ретрита</option></select></label></div>
        <div class="flex justify-end gap-2 mt-3">${кн('move', 'Отмена', 'btn-ghost')}${кн('doMove', 'Перенести', 'btn-primary')}</div></div>`;
}
async function перенести(btn) {
    const v = r2(document.querySelector('#retWin [data-k="moveSum"]').value), куда = document.getElementById('retMoveTo');
    if (!(v > 0)) { Layout.showNotification('Впишите сумму', 'warning'); return; }
    if (!куда.value) { Layout.showNotification('Выберите, куда перенести', 'warning'); return; }
    const c = вал(человек(W.id));
    if (!confirm(`${человек(W.id).name}: перенести ${FinUtils.fmtMoney(v, c)}?\n${куда.selectedOptions[0].text}`)) return;
    btn.disabled = true;
    W.номерПереноса = W.номерПереноса || FinUtils.newRequestId();
    const res = await FinUtils.rpc('fin_advance_move', { request_id: W.номерПереноса, participant_id: W.id, from_retreat_id: чей, to_retreat_id: куда.value === 'none' ? null : куда.value, amount: v });
    if (!FinUtils.handleResult(res)) { btn.disabled = false; return; }
    W.перенос = false; W.номерПереноса = null;
    await FP().refresh();
}

// ---- Заезд и выезд (ВГ, 31.12): тот же блок, что у гостя без события; пишется сразу в шахматку ----
async function загрузитьМеста() {
    const моё = W;
    const { data, error } = await Layout.db.from('residents')
        .select('id, room_id, retreat_id, check_in, check_out, arrival_time, keep_arrival_meal, early_checkin, departure_time, late_checkout')
        .eq('vaishnava_id', W.id).eq('retreat_id', чей).eq('status', 'confirmed').order('check_in');
    if (error) { Layout.handleError(error, 'Даты проживания'); return; }
    if (W === моё) W.места = data;
}
const последнее = () => [...W.места].sort((a, b) => (b.check_out || '9').localeCompare(a.check_out || '9'))[0];
function датыHtml() {
    if (!W.места?.length) return '';
    const a = W.места[0], b = последнее(), t1 = (a.arrival_time || '').slice(0, 5), t2 = (b.departure_time || '').slice(0, 5), адм = админ();
    const н = b.check_out ? Math.round((DateUtils.parseDate(b.check_out) - DateUtils.parseDate(a.check_in)) / 864e5) : null;
    const плитка = (т, крупно, низ, c = '') => `<div class="bg-base-200 rounded-xl p-3 ${c}"><div class="text-sm text-base-content/70">${т}</div><div class="text-lg font-semibold leading-snug">${крупно}</div>${низ}</div>`;
    const время = (k, v, т) => `<input type="time" step="900" class="input input-bordered input-sm h-10 w-28 mt-1 bg-base-100" data-k="${k}" value="${e(v)}" aria-label="${т}" ${адм ? '' : 'disabled'}>`;
    const поздний = FinAgreement.lateFactor(t2) > 0;
    return блок(I.clock, 'Заезд и выезд', '', `<div class="grid grid-cols-2 sm:grid-cols-3 gap-2 mt-2">
        ${плитка('Заезд', день(a.check_in), `${время('timeIn', t1, 'Время заезда')}<div class="text-sm text-base-content/70">${FinGuests.подсказкаЗаезда(t1)}</div>`)}
        ${плитка('Живёт', н === null ? '…' : `${н} ${слово(н, 'ночь', 'ночи', 'ночей')}`, адм ? `<button type="button" class="btn btn-outline btn-sm h-10 bg-base-100 sm:mt-1" data-a="dates" aria-expanded="${!!W.даты}">Изменить даты</button>` : '', 'order-last col-span-2 sm:order-none sm:col-span-1 flex items-center justify-between gap-3 sm:block')}
        ${плитка('Выезд', b.check_out ? день(b.check_out) : 'не указан', `${время('timeOut', t2, 'Время выезда')}<div class="text-sm text-base-content/70">${поздний ? 'поздний выезд' : t2 ? 'вовремя' : 'время не указано'}</div>`)}</div>
        ${W.даты ? `<div class="bg-base-200 rounded-xl p-3 mt-2"><div class="flex flex-wrap items-center gap-3">
            <label class="flex items-center gap-2">Заезд <input type="date" class="input input-bordered h-11" id="retDateIn" value="${W.даты.in}"></label>
            <label class="flex items-center gap-2">Выезд <input type="date" class="input input-bordered h-11" id="retDateOut" value="${W.даты.out}"></label></div>
            <div class="text-sm text-base-content/70 mt-2">Даты сразу изменятся в шахматке и на кухне</div>
            <div class="flex justify-end gap-2 mt-2">${кн('dates', 'Отмена', 'btn-ghost')}${кн('doDates', 'Сохранить', 'btn-primary')}</div></div>` : ''}`);
}
// d: что меняем — { in, out, timeIn, timeOut }; остальное в месте остаётся прежним
async function изменитьМеста(d) {
    const a = W.места[0], b = последнее(), моё = W, по = new Map();
    const к = (m, x) => по.set(m.id, { ...(по.get(m.id) || { id: m.id }), ...x });
    if ('in' in d || 'timeIn' in d) к(a, { check_in: d.in ?? a.check_in, arrival_time: d.timeIn ?? a.arrival_time, keep_arrival_meal: a.keep_arrival_meal, early_checkin: a.early_checkin });
    if ('out' in d || 'timeOut' in d) к(b, { check_out: d.out ?? b.check_out, departure_time: d.timeOut ?? b.departure_time, late_checkout: b.late_checkout });
    if ('in' in d || 'out' in d) {
        const стали = [...new Set([a, b])].map(m => ({ m, in: m === a ? d.in ?? m.check_in : m.check_in, out: m === b ? d.out ?? m.check_out : m.check_out }));
        for (const x of стали) {
            if (x.out <= x.in) { Layout.showNotification(a === b ? 'Выезд должен быть позже заезда' : 'Человек жил в двух номерах, и эта дата заходит на другой номер. Меняйте в шахматке', 'warning'); return false; }
            if (!await FinGuests.стыкиЦелы([{ v: { resident_id: x.m.id, name: человек(W.id).name, check_in: x.m.check_in, check_out: x.m.check_out } }], { in: x.in, out: x.out })) return false;
        }
        if (!await HouseGuard.confirmSave(стали.filter(x => x.m.room_id).map(x => ({ room_id: x.m.room_id, check_in: x.in, check_out: x.out, retreat_id: чей })))) return false;
    }
    const { error } = await Layout.db.rpc('residents_set_dates', { p_items: [...по.values()] });
    if (error) { Layout.showNotification(error.message, 'error'); return false; }
    if (W !== моё) return false;
    W.даты = null; W.лента = null;
    await загрузитьМеста();
    await FP().refresh();   // список, расчёт и подсказка о позднем выезде — заново
    return true;
}
async function времяМеста(k, el) {
    const поле_ = k === 'timeIn' ? 'arrival_time' : 'departure_time', было = ((k === 'timeIn' ? W.места[0] : последнее())[поле_] || '').slice(0, 5);
    if (el.value === было) return;
    if (k === 'timeIn' && (ArrivalTime.isNight(el.value) || ArrivalTime.isNight(было))) {
        el.value = было;
        Layout.showNotification('Приезд ночью (до 6:00) меняет дату заезда — поставьте это время в шахматке', 'warning');
        return;
    }
    if (await изменитьМеста({ [k]: el.value })) Layout.showNotification('Время записано в шахматку', 'success'); else if (W) рисовать();
}
async function сохранитьДаты() {
    const с = document.getElementById('retDateIn').value, по = document.getElementById('retDateOut').value;
    if (!с || !по) { Layout.showNotification('Укажите обе даты', 'warning'); return; }
    const d = { ...(с !== W.места[0].check_in ? { in: с } : {}), ...(по !== последнее().check_out ? { out: по } : {}) };
    if (!Object.keys(d).length) { W.даты = null; рисовать(); return; }
    if (await изменитьМеста(d)) Layout.showNotification('Даты изменены', 'success');
}

// Все начисления, с отменёнными: платежи уже видны выше (ВГ, 31.12 — без прежней карточки)
function историяHtml() {
    const l = Object.values(FP().charges());
    return `<div class="rounded-xl bg-base-200 p-3 mt-3"><div class="font-medium">Все начисления</div><div class="divide-y divide-base-300">${l.map(c => `<div class="flex flex-wrap items-center gap-x-3 py-2 ${c.is_cancelled ? 'opacity-70' : ''}">
        <span class="flex-1 min-w-[180px]"><span class="${c.is_cancelled ? 'line-through' : ''}">${ВИД[c.kind] || ''}</span><span class="block text-sm">${e(c.description || '')}${c.is_cancelled ? `. Отменено${c.cancelled_reason ? `: ${e(c.cancelled_reason)}` : ''}` : ''}</span></span><b class="${c.is_cancelled ? 'line-through' : ''}">${м(c.net_amount, c.currency_code)}</b></div>`).join('') || '<div class="py-2">Начислений пока нет</div>'}</div></div>`;
}

function измененоHtml() {
    const p = человек(W.id), o = обзор.get(W.id), l = изменения(o);
    if (!l.length || !есть(p, o)) return '';
    return `<div class="rounded-xl bg-amber-50 text-amber-900 p-3 mb-3"><b>⚠ Расчёт изменился: шахматка, питание, прайс или условия CRM</b>${l.map(c => `<div class="mt-1">${ВИД[c.kind]}: ${c.action === 'create' ? `ещё не начислено, станет ${м(c.new_net, c.currency)}` : `было ${м(c.old_net, c.old_currency)}, станет ${м(c.new_net, c.currency)}`}
        ${c.action === 'update' ? `<div class="text-sm">Было: ${e(c.old_description || '')}<br>Станет: ${e(c.new_description || '')}</div>` : ''}</div>`).join('')}<div class="text-sm mt-1">Начисление останется прежним, пока вы не нажмёте «Пересчитать».</div></div>`;
}

function формаHtml() {
    const p = человек(W.id), o = обзор.get(W.id), адм = админ();
    const верх = шапка(e(p.name) + обычноеHtml(p), `${e(названиеРетрита())}, ${e(где(o) || датыРетрита())}`, `<div class="flex flex-wrap gap-2"><button type="button" class="btn btn-sm h-10" data-a="sum">${I.doc}Сводка</button></div>`);
    const слоты = '<div id="retProblems"></div><div id="retDeposit" class="mb-3 empty:hidden"></div>';
    const низСлоты = '<div id="retPerson" class="text-sm flex flex-wrap items-center gap-3 mt-1"></div>';
    if (отказ(p)) {
        const n = net(p);
        return верх + `<div class="fin-mid"><div id="retCancelled" class="rounded-xl bg-red-50 text-red-800 p-3 mb-3">Сделка в CRM отменена</div>${слоты}${деньгиHtml()}${другоеHtml()}${низСлоты}</div>
            <div class="fin-foot"><div class="text-2xl font-bold">${n < -0.005 ? `${словоПлюса(p)} ${м(-n, вал(p))}` : n > 0.005 ? `Осталось начислено ${м(n, вал(p))}` : 'Расчёты закрыты'}</div></div>`;
    }
    const b = балансОкна(), c = валОкна(), всего = всегоПо(b), к = Number(b.net) || 0, оплачено = r2(всего - списано(b) - к), M = семья(W.id), гл = главный(W.id), я = гл === W.id && M.length > 1;
    const T = {}; if (M.length > 1) M.forEach(x => { const q = человек(x), y = обзор.get(x); x === W.id ? плюс(T, c, Math.max(0, к)) : плюс(T, вал(q), Math.max(0, net(q) + (есть(q, y) ? 0 : будет(y)))); });
    const новое = надоЗаписать(), первый = !есть(p, o) || (!изменения(o).length && !правлено()), долг = к > 0.005 || (я && Object.values(T).some(v => v > 0.005));
    const неХватает = безЦены(o).filter(k => !строки(k).length && !условие(k));
    // нет цены оргвзноса или номера: «начислить» взяло бы не всё, поэтому главное — предоплата (ВГ, 29.12).
    // Что-то уже вписали — кнопка прямо называет, чего в начислении не будет
    const чего = есть(p, o) ? [] : неХватает.filter(k => k !== 'meals').map(k => ({ org_fee: 'оргвзноса', accommodation: 'проживания' })[k]);
    const без = чего.length ? ` без ${чего.join(' и ')}` : '', неполный = !!без && !правлено();
    return верх + `<div class="fin-mid">${W.ошибка ? `<div class="rounded-xl bg-red-50 text-red-800 p-3 mb-3">⚠ ${e(W.ошибка)}</div>` : ''}${o?.no_deal && !внутренний ? '<div class="rounded-xl bg-amber-50 text-amber-900 p-3 mb-3"><b>⚠ Нет сделки в CRM</b><div class="text-sm">Расчёта по прайсу нет: впишите суммы вручную или попросите менеджера завести сделку. Предоплату принять можно.</div></div>' : ''}
        ${измененоHtml()}${слоты}<div id="retTail"></div><div id="retLate" class="mb-3 empty:hidden"></div>
        ${датыHtml()}${ктоHtml()}
        ${блок(I.doc, 'За что платит', `<div class="flex items-center gap-2"><span class="text-sm">Считать в</span><div class="join" role="group" aria-label="Валюта расчёта">${Object.keys(ВАЛЮТЫ).map(x => `<button type="button" class="btn btn-sm h-10 join-item w-11 px-0 ${x === c ? 'btn-neutral' : ''}" data-a="cur" data-v="${x}" aria-label="${ВАЛЮТЫ[x]}" aria-pressed="${x === c}">${e(FinUtils.symbol(x))}</button>`).join('')}</div></div>`,
            `<div class="divide-y divide-base-300 mt-2">${ВИДЫ.map(видHtml).join('')}${строка('Всего', м(всего, c), 'font-bold text-lg')}</div><div class="text-sm text-base-content/70">${FP().ratesText()}</div>`)}
        ${деньгиHtml()}${заметкиHtml()}${адм ? другоеHtml() : ''}${низСлоты}</div>
        <div class="fin-foot"><div class="flex flex-wrap items-end justify-between gap-3"><div class="flex-1 min-w-[220px]"><div class="text-sm">Всего ${м(всего, c)}${Math.abs(оплачено) > 0.005 ? `, оплачено ${м(оплачено, c)}` : ''}${списано(b) > 0.005 ? `, списано ${м(списано(b), c)}` : ''}</div>
            <div class="text-2xl font-bold">${к < -0.005 ? словоПлюса(p) : 'К оплате'} ${м(Math.abs(к), c)}</div>${я ? `<div>Вся группа, ${чел(M.length)}: <b>${суммы(T) || м(0, c)}</b></div>` : гл !== W.id ? `<div class="text-sm">Оплата откроется сразу за всех, платит ${e(человек(гл).name)}</div>` : ''}
            ${неХватает.length ? `<div class="text-sm text-amber-800">⚠ Без цены: ${неХватает.map(k => ВИД[k].toLowerCase()).join(', ')}</div>` : ''}</div>
        ${адм ? `<div class="flex flex-wrap gap-2 w-full lg:w-auto">${неполный ? `${новое ? кн('charge', `Начислить${без}`, 'btn-ghost flex-1 lg:flex-none') : ''}${кн('payOnly', 'Принять предоплату', 'btn-primary w-full lg:w-auto')}` : `${новое && !первый && !правлено() ? кн('payOnly', 'Принять без пересчёта', 'btn-ghost flex-1 lg:flex-none') : ''}${новое ? кн('charge', первый ? (я ? 'Только начислить всем' : `Только начислить${без}`) : правлено() ? 'Сохранить' : 'Пересчитать', 'flex-1 lg:flex-none') : ''}
            ${кн('pay', !новое ? (долг ? 'Принять оплату' : 'Принять предоплату') : первый ? `Начислить${без} и принять оплату` : правлено() ? 'Сохранить и принять оплату' : 'Пересчитать и принять оплату', `${новое || долг ? 'btn-primary' : ''} w-full lg:w-auto`)}`}</div>` : ''}</div></div>`;
}
// Блоки, которые рисует карточка участника: расхождения, деньги без ретрита, поздний выезд, «Снять с мероприятия»
function дополнить() {
    const el = id => document.getElementById(id), p = человек(W.id);
    FP().problems(p.balance, el('retProblems'));
    FP().deposit(el('retDeposit'));
    FP().person(p, el('retPerson'));
    if (el('retLate') && !W.ред.late) FP().lateHint(el('retLate'), { cur: валОкна(), charge: x => { if (!x.amount) { Layout.showNotification('Нет цены ночи: впишите сумму в «Дополнительно»', 'warning'); return; } W.ред.late = { id: FinUtils.newRequestId(), kind: 'accommodation', ...x }; пересчитать(); } });
    if (el('retTail') && обзор.get(W.id)?.dates) FP().tailHtml(обзор.get(W.id).dates).then(h => { if (h && el('retTail')) el('retTail').innerHTML = h; });
    if (el('retCancelled')) FP().cancelReason(W.id).then(т => { const x = el('retCancelled'); if (x && т) x.textContent = `Сделка в CRM отменена: ${т}`; });
}

// Записать расчёт. Возвращает true, когда записано
async function записать() {
    const без = Object.entries(W.ред.terms).find(([, t]) => t.type !== 'clear' && !(t.reason || '').trim());
    if (без) {
        W.открыт = без[0]; рисовать();
        Layout.showNotification(`${ВИД[без[0]]}: впишите причину`, 'warning');
        document.querySelector(`#retWin [data-k="why.${без[0]}"]`)?.focus();
        return false;
    }
    if (W.ошибка) { Layout.showNotification(W.ошибка, 'error'); return false; }
    const l = [запрос()];
    // платящий за группу начисляет и тем в ней, кому ещё не начислено
    ждутНачисления().forEach(x => l.push({ participant_id: x }));
    const моё = W;
    const res = await FinUtils.rpc('fin_retreat_charge', { retreat_id: чей, people: l });
    if (!FinUtils.handleResult(res)) return false;
    if (W === моё) { W.ред = пусто(); W.лента = null; W.открыт = null; }
    await FP().refresh();
    return true;
}

// ==================== ОПЛАТА ====================
// Общее окно «Принять оплату» (fin-pay.js): за всю группу «платят вместе», деньги даёт главный
async function оплата(id) {
    const ids = [].concat(id);
    const r = ретрит();
    await FinPay.open(ids, { событие: {
        связка: true, имя: Layout.getName(r), даты: датыРетрита(), сами: [],
        места: люди().filter(p => !отказ(p)).map(p => { const o = обзор.get(p.participant_id), d = o?.dates, м1 = d?.rooms?.[0];
            return { vaishnava_id: p.participant_id, name: p.name, check_in: d?.check_in || r.start_date, check_out: d?.check_out || r.end_date || r.start_date,
                room: м1?.room, building: м1?.building, room_id: м1 ? `${м1.building}|${м1.room}` : null, balance: p.balance, charged: начислено(p),
                no_charge_reason: o && есть(p, o) ? 'начислено' : null }; }),
        расчёт: x => открыть(x || id), сводка: x => открыть(x || id, { вид: 'sum' }) } });
}

// ==================== СВОДКА ====================
function сводкаДанные() {
    return семья(W.id).map(x => { const p = человек(x), b = p.balance, c = вал(p);
        return { имя: p.name, где: где(обзор.get(x)), c, l: ВИДЫ.map(k => [ВИД[k], Number(b.blocks?.[k]?.charged) || 0]).filter(y => y[1] > 0.005), опл: r2(всегоПо(b) - списано(b) - net(p)), спис: списано(b), net: net(p), плюс: словоПлюса(p) }; });
}
function сводкаHtml() {
    локаль = FinLang.локаль();
    const html = шапка('Сводка', `${e(названиеРетрита())}, ${датыРетрита()}`, FinLang.кнопки()) + `<div class="fin-mid">${сводкаДанные().map(x => `<div class="mb-4"><b>${e(x.имя)}</b><div class="text-sm">${e(x.где)}</div><div class="divide-y divide-base-300 border-y border-base-300 mt-1">${x.l.map(([т, v]) => строка(т, м(v, x.c))).join('') || строка('Ещё не начислено', '')}
        ${Math.abs(x.опл) > 0.005 ? строка('Оплачено', м(x.опл, x.c)) : ''}${x.спис > 0.005 ? строка('Списано', м(x.спис, x.c)) : ''}${строка(x.net < -0.005 ? x.плюс : 'К оплате', м(Math.abs(x.net), x.c), 'font-bold')}</div></div>`).join('')}</div>
        <div class="fin-foot flex justify-end gap-2">${кн('form', 'Назад', 'btn-ghost')}${кн('copy', 'Скопировать', 'btn-primary')}</div>`;
    локаль = 'ru-RU';
    return html;
}
function сводкаТекст() {
    const д = (v, c) => FinUtils.fmtMoney(v, c);
    локаль = FinLang.локаль();
    const т_ = [`${названиеРетрита()}, ${датыРетрита()}`, ...сводкаДанные().map(x => [`\n${x.имя}${x.где ? `, ${x.где}` : ''}`, ...x.l.map(([т, v]) => `${т}: ${д(v, x.c)}`),
        Math.abs(x.опл) > 0.005 ? `Оплачено: ${д(x.опл, x.c)}` : '', x.спис > 0.005 ? `Списано: ${д(x.спис, x.c)}` : '', `${x.net < -0.005 ? x.плюс : 'К оплате'}: ${д(Math.abs(x.net), x.c)}`].filter(Boolean).join('\n'))].join('\n').split('\n').map(FinLang.текст).join('\n');
    локаль = 'ru-RU';
    return т_;
}

// ==================== СОБЫТИЯ ====================
const ДЕЛА = {
    flt: v => { фильтр = v; список(); }, reload: () => { загрузить(люди().map(p => p.participant_id).filter(id => !обзор.has(id))); список(); },
    all: () => { W = { вид: 'all', снято: new Set(готовые().filter(p => неЗаселён(обзор.get(p.participant_id))).map(p => p.participant_id)) }; const w = окно(); if (!w.open) w.showModal(); рисовать(true); },   // сначала открыть: у закрытого окна прокрутка не сбрасывается
    doAll: (v, b) => начислитьВсем(b), close: () => закрыть(),
    open: v => { if (!админ()) { FP().openCardFull(v); return; } if (W?.id === v && W.вид === 'form') return; if (правлено() && !confirm('Изменения в расчёте не записаны. Перейти без сохранения?')) return; return открыть(v); },
    pay: async v => {
        if (!W) return оплата(v);                      // из списка
        const id = W.id;
        if (надоЗаписать() && !await записать()) return;
        закрыть(true);
        return оплата(id);
    },
    payOnly: () => { const id = W.id; закрыть(true); return оплата(id); },
    charge: () => записать(),
    form: () => { W.вид = 'form'; рисовать(true); }, sum: () => { if (правлено()) Layout.showNotification('В сводке только записанное. Сначала сохраните расчёт', 'warning'); W.вид = 'sum'; рисовать(true); },
    copy: async () => { const ok = await FinUtils.copyText(сводкаТекст()); Layout.showNotification(ok ? 'Скопировано: можно отправить гостю' : 'Не удалось скопировать', ok ? 'success' : 'error'); },
    edit: v => { W.открыт = W.открыт === v ? null : v; рисовать(); if (W.открыт === 'meals' && !W.лента) return загрузитьЛенту(); },
    pc: v => { const [k, n] = v.split('|'), было = условие(k)?.reason || ''; W.ред.terms[k] = n === '100' ? { type: 'free', reason: было } : { type: 'discount', percent: Number(n), reason: было }; return пересчитать(); },
    clr: k => { if (обзор.get(W.id)?.blocks?.[k]?.term || есть(человек(W.id), обзор.get(W.id))) W.ред.terms[k] = { type: 'clear' }; else delete W.ред.terms[k]; return пересчитать(); },
    cur: v => { if (v === валОкна()) return; W.ред.cur = v === (обзор.get(W.id)?.currency || вал(человек(W.id))) ? null : v; for (const k in W.ред.terms) if (W.ред.terms[k].type === 'fixed') delete W.ред.terms[k]; W.ред.extra = W.ред.late = null; return пересчитать(); },
    meal: v => { const [i, k] = v.split('|'), x = W.лента; x.meals[i][k] = !x.meals[i][k]; const стало = FinGuests.пропускиДляЗаписи(x.meals, x.base, x.места); W.ред.meals = JSON.stringify(стало) === x.было ? null : стало; return пересчитать(); },
    dates: () => { W.даты = W.даты ? null : { in: W.места[0].check_in, out: последнее().check_out || '' }; рисовать(); }, doDates: () => сохранитьДаты(),
    hist: () => { W.история = !W.история; рисовать(); },
    add: () => { W.добавить = !W.добавить; рисовать(); }, other: () => { W.другое = !W.другое; рисовать(); },
    join: v => группа(x => { const г = группы.get(v); (г?.name && confirm('Этот человек уже платит вместе с другими. Добавить их всех?\nОтмена — добавить только его') ? г.люди : [v]).forEach(y => { if (!x.люди.includes(y)) x.люди.push(y); }); }),
    lead: v => группа(x => { x.payer = v; }), leave: v => группа(x => { x.люди = x.люди.filter(y => y !== v); x.убрать = [v]; if (x.payer === v) x.payer = x.люди[0]; }),
    offset: v => FP().offset(v),
    refund: () => FP().openRefundAdvance(), gift: () => FP().openWriteOff(null, 'advance_all'), forgive: () => FP().openWriteOff(null, 'all'), quit: () => FP().openWithdraw(),
    move: () => { W.перенос = !W.перенос; рисовать(); }, doMove: (v, b) => перенести(b),
    cancelCharge: v => FP().openCancelCharge(v, FP().charges()[v]?.description || ''), full: () => { if (правлено()) { Layout.showNotification('Сначала сохраните изменения в расчёте', 'warning'); return; } return FP().openCardFull(W.id); }
};
async function нажатие(ev) {
    const яз = ev.target.closest('[data-lang]');
    if (яз) { await FinLang.поставить(яз.dataset.lang); рисовать(); return; }
    const fix = ev.target.closest('[data-settle-fix]');
    if (fix) { FP().settle(вал(человек(W.id))); return; }
    const b = ev.target.closest('[data-a]');
    if (!b || b.disabled) return;
    const долго = ['charge', 'pay', 'doDates', 'join', 'lead', 'leave', 'offset', 'pc', 'clr', 'cur'].includes(b.dataset.a);
    if (долго) b.disabled = true;
    try { await ДЕЛА[b.dataset.a]?.(b.dataset.v, b); } finally { if (долго && b.isConnected) b.disabled = false; }
}
function смена(ev) {
    const el = ev.target, k = el.dataset.k;
    if (!k || !W) return;
    if (k === 'timeIn' || k === 'timeOut') { времяМеста(k, el); return; }
    if (k === 'skip') { el.checked ? W.снято.delete(el.dataset.v) : W.снято.add(el.dataset.v); рисовать(); return; }
    if (k.startsWith('sum.')) {
        if (el.value === '') return;
        const вид = k.slice(4);
        W.ред.terms[вид] = { type: 'fixed', amount: Math.max(0, r2(el.value)), reason: W.ред.terms[вид]?.reason || условие(вид)?.reason || '' };
        пересчитать();
    } else if (k.startsWith('why.')) { const t = W.ред.terms[k.slice(4)]; if (t) t.reason = el.value; рисоватьПозже(); }
    else if (k === 'extraAmt' || k === 'extraFor') {
        const x = W.ред.extra || { id: FinUtils.newRequestId(), amount: '', description: '' };
        x[k === 'extraAmt' ? 'amount' : 'description'] = k === 'extraAmt' ? Math.max(0, Number(el.value) || 0) : el.value;
        W.ред.extra = x.amount || x.description ? x : null;
        if (x.amount || k === 'extraAmt') пересчитать();
    }
}
// причину видно в строке вида — обновим, когда фокус уже ушёл, чтобы не сбить нажатие кнопки
const рисоватьПозже = () => setTimeout(() => { if (W?.вид === 'form' && !document.activeElement?.matches('#retWin input')) рисовать(); }, 250);

// После любой записи (оплата, возврат, отмена, списание): свежие расчёты этих людей
async function обновлено() {
    if (!чей || !активен()) return;
    const кто = new Set([W?.id, FP().cardId()].filter(Boolean).flatMap(id => семья(id)));
    if (админ()) await Promise.all([загрузить([...кто].filter(id => человек(id))), загрузитьГруппы()]);
    список();
    if (!W?.id) return;
    if (!человек(W.id)) { закрыть(true); return; }
    const моё = W;
    await FP().prepareCard(W.id, обзор.get(W.id));
    await посчитать();
    if (W === моё && W.вид !== 'wait') рисовать();
}

document.addEventListener('DOMContentLoaded', () => {
    const el = document.getElementById('retreatList');
    el?.addEventListener('click', нажатие);
    el?.addEventListener('input', ev => { if (ev.target.id === 'retSearch') { поиск = ev.target.value; список(); } });
    document.addEventListener('input', ev => {
        if (ev.target.id !== 'retJoinFind') return;
        const q = ev.target.value.trim().toLowerCase();
        document.querySelectorAll('#retJoinList [data-имя]').forEach(x => { x.hidden = !x.dataset.имя.includes(q); x.classList.toggle('hidden', x.hidden); });
    });
});

window.FinRetreat = { активен, показать, открыть, оплата, обновлено, список };
})();
