// ==================== УПРАВЛЕНИЕ: ТАРИФЫ ====================
// Одно место для общих цен (ВГ, 29.12.2026): номера, доп. кровать, прасад, купон. Хранятся
// в fin_stay_tariffs и fin_stay_room_prices с датой начала; пишет только суперпользователь (мигр. 1012).
(function() {
'use strict';

const e = s => Layout.escapeHtml(String(s ?? ''));
const inr = v => FinUtils.fmtMoney(v, 'INR');
const дата = s => DateUtils.parseDate(s).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
const сегодня = () => DateUtils.toISO(new Date());
const ПРАСАД = [['breakfast_price', 'Завтрак'], ['lunch_price', 'Обед']];
const НАЗВАНИЕ = { breakfast_price: 'Завтрак', lunch_price: 'Обед', coupon_price: 'Купон на обед', extra_bed_price: 'Дополнительная кровать' };

let D = null;        // ответ fin_get_stay_tariffs на выбранную дату
let было = {};       // поле → цена, которая действует на эту дату
let с = сегодня();   // с какого дня менять

const коробка = () => document.getElementById('tariffs');
const поле = k => коробка().querySelector(`[data-k="${k}"]`);
const число = k => { const v = поле(k)?.value.trim(); return v ? Number(v) : null; };
const изменено = () => D ? Object.keys(было).filter(k => число(k) !== было[k]) : [];
const номер = r => `${r.building}, ${r.capacity}-местный номер`;
const имя = k => НАЗВАНИЕ[k] || номер(D.rooms.find(r => r.service_id === k));

async function загрузить() {
    const { data, error } = await Layout.db.rpc('fin_get_stay_tariffs', { p_on: с });
    if (error) { Layout.handleError(error, 'Тарифы'); return; }
    D = data;
    const c = D.current || {};
    было = {};
    Object.keys(НАЗВАНИЕ).forEach(k => { было[k] = c[k] == null ? null : Number(c[k]); });
    D.rooms.forEach(r => { было[r.service_id] = r.price == null ? null : Number(r.price); });
    рисовать();
}

const ввод = (k, имяПоля) => `<span class="flex items-center gap-2"><input type="number" min="0" step="1" inputmode="numeric" class="input input-bordered w-32 h-11 text-right text-lg font-semibold"
    data-k="${k}" value="${было[k] ?? ''}" placeholder="не задана" aria-label="${e(имяПоля)}, ₹"><span>₹</span></span>`;
const строка = (k, т, подпись = '') => `<div class="flex flex-wrap items-center gap-x-4 gap-y-1 py-2"><div class="flex-1 min-w-[180px]"><div class="font-medium">${e(т)}</div>
    <div class="text-sm" data-note="${k}">${подпись}</div></div>${ввод(k, т)}</div>`;
const блок = (т, под, тело) => `<section class="rounded-2xl border border-base-300 bg-base-100 p-4 mb-3"><h2 class="font-semibold text-lg">${т}</h2>${под ? `<div class="text-sm">${под}</div>` : ''}
    <div class="divide-y divide-base-300 mt-1">${тело}</div></section>`;

function рисовать() {
    const здания = [...new Set(D.rooms.map(r => r.building))];
    коробка().innerHTML = `${будущее()}
        ${блок('Проживание', 'За номер в сутки. Нет цены — её впишут вручную при начислении.', здания.map(б => `<div class="py-2"><div class="font-semibold">${e(б)}</div>${
            D.rooms.filter(r => r.building === б).map(r => строка(r.service_id, `${r.capacity}-местный номер`)).join('')}</div>`).join('')
            + строка('extra_bed_price', 'Дополнительная кровать', 'За сутки, сверх цены номера'))}
        ${блок('Прасад', 'За один приём. По этим же ценам считается питание ретрита, если в его прайсе цены нет.', ПРАСАД.map(([k, т]) => строка(k, т)).join('')
            + '<div class="flex justify-between py-3 font-bold text-lg"><span>Весь день</span><span id="trfDay"></span></div>'
            + строка('coupon_price', 'Купон на обед'))}
        ${блок('Когда меняем', '', `<div class="flex flex-wrap items-center gap-3 py-2"><label class="flex items-center gap-2">Новые цены действуют с <input type="date" id="trfDate" class="input input-bordered h-11" value="${с}"></label></div>
            <div class="py-2 text-sm">Уже сделанные начисления не изменятся.</div>
            <div class="py-3"><div id="trfDiff" class="mb-3"></div><button type="button" class="btn btn-primary w-full sm:w-auto" id="trfSave">Сохранить</button></div>`)}
        <div class="flex flex-wrap gap-x-4 gap-y-1 mb-3"><a class="link" href="../crm/retreat-prices.html">Прайсы наших ретритов</a><a class="link" href="../ashram/retreats.html">Особые цены стороннего мероприятия — в его карточке</a></div>
        <details class="rounded-2xl border border-base-300 bg-base-100 p-4"><summary class="font-semibold cursor-pointer">История цен</summary>${история()}</details>`;
    обновить();
}

// Подписи и итог, которые зависят от вписанного
function обновить() {
    D.rooms.forEach(r => {
        const v = число(r.service_id), x = коробка().querySelector(`[data-note="${r.service_id}"]`);
        x.textContent = v == null ? '⚠ Цена не задана' : `Одно место — ${inr(v / Number(r.capacity))}`;
        x.classList.toggle('text-amber-800', v == null);
    });
    const об = число('lunch_price'), куп = число('coupon_price');
    document.getElementById('trfDay').textContent = inr((число('breakfast_price') || 0) + (об || 0));
    const п = коробка().querySelector('[data-note="coupon_price"]');
    п.textContent = куп == null ? '⚠ Цена не задана' : об != null && куп !== об ? `⚠ Отличается от обеда: обед ${inr(об)}` : 'Столько же, сколько обед';
    п.classList.toggle('text-amber-800', куп !== об || куп == null);
    const l = изменено();
    document.getElementById('trfDiff').innerHTML = l.map(k => `<div>${e(имя(k))}: <s>${сумма(было[k])}</s> → <b>${сумма(число(k))}</b></div>`).join('') || 'Изменений пока нет.';
    document.getElementById('trfSave').classList.toggle('hidden', !l.length);
}
const сумма = v => v == null ? 'не задана' : inr(v);

// Цены, назначенные на будущее, чтобы о них не забыли
function будущее() {
    const l = записи().filter(x => x.d > сегодня());
    return l.length ? `<div class="rounded-2xl bg-amber-50 text-amber-900 p-4 mb-3"><b>⚠ Уже назначены новые цены</b>${l.map(x => `<div class="text-sm">С ${дата(x.d)}: ${x.т}</div>`).join('')}</div>` : '';
}
// История: что изменилось с каждой даты
function записи() {
    const по = {}, добавить = (d, т, x) => { const z = по[d] = по[d] || { d, l: [], кто: '', когда: '' }; z.l.push(т); if (x.created_at > z.когда) { z.когда = x.created_at; z.кто = x.author || ''; } };
    D.history.forEach((h, i) => { const п = D.history[i + 1];
        Object.keys(НАЗВАНИЕ).forEach(k => { if (h[k] != null && Number(h[k]) !== Number(п?.[k] ?? NaN)) добавить(h.effective_date, `${НАЗВАНИЕ[k].toLowerCase()} ${inr(h[k])}`, h); }); });
    D.room_history.forEach(x => { const r = D.rooms.find(y => y.service_id === x.service_id); if (r) добавить(x.effective_date, `${e(номер(r))} ${сумма(x.price)}`, x); });
    return Object.values(по).sort((a, b) => b.d.localeCompare(a.d)).map(x => ({ ...x, т: x.l.join(', ') }));
}
const история = () => `<div class="divide-y divide-base-300 mt-2">${записи().map(x => `<div class="py-2"><b>С ${дата(x.d)}</b><div>${x.т}</div>${x.кто ? `<div class="text-sm">${e(x.кто)}, ${new Date(x.когда).toLocaleDateString('ru-RU')}</div>` : ''}</div>`).join('')}</div>`;

async function сохранить(btn) {
    const l = изменено();
    const пусто = Object.keys(НАЗВАНИЕ).find(k => число(k) == null && (было[k] != null || k !== 'coupon_price'));
    if (пусто) { Layout.showNotification(`${имя(пусто)}: впишите цену`, 'warning'); поле(пусто).focus(); return; }
    if (l.some(k => число(k) < 0)) { Layout.showNotification('Цена не может быть меньше нуля', 'warning'); return; }
    if (с < сегодня() && !confirm(`Дата уже прошла: ${дата(с)}. Поставить цены задним числом?`)) return;
    btn.disabled = true;
    const p = { effective_date: с, room_prices: D.rooms.filter(r => l.includes(r.service_id)).map(r => ({ service_id: r.service_id, price: число(r.service_id) })) };
    Object.keys(НАЗВАНИЕ).forEach(k => { if (число(k) != null) p[k] = число(k); });
    const res = await FinUtils.rpc('fin_set_stay_tariffs', p);
    if (!res?.ok) { FinUtils.handleResult(res); btn.disabled = false; return; }
    Layout.showNotification(с > сегодня() ? `Сохранено, начнёт действовать с ${дата(с)}` : 'Сохранено', 'success');
    с = сегодня();
    await загрузить();
}

function init() {
    const el = коробка();
    el.addEventListener('input', ev => { if (ev.target.dataset.k) обновить(); });
    el.addEventListener('change', async ev => {
        if (ev.target.id !== 'trfDate' || !ev.target.value) return;
        // цены на другую дату могли быть другими: вписанное сохраняем, сравниваем с ними
        const вписано = Object.fromEntries(изменено().map(k => [k, поле(k).value]));
        с = ev.target.value;
        await загрузить();
        Object.entries(вписано).forEach(([k, v]) => { поле(k).value = v; });
        обновить();
    });
    el.addEventListener('click', ev => { if (ev.target.id === 'trfSave') сохранить(ev.target); });
    window.addEventListener('beforeunload', ev => { if (изменено().length) ev.preventDefault(); });
    загрузить();
}

window.Tariffs = { init };
})();
