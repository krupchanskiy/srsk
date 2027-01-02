// ==================== ФИНАНСЫ: ОПЛАТА ГРУППОЙ ====================
// Группа — стороннее мероприятие с бронью в шахматке (ВГ, 28.09.2026). Платит
// организатор: он собирает со всех и платит одной суммой. Окно (ВГ, 28.12.2026) — кто платит,
// общие цены, время и питание группы, затем номера карточками; всё по тарифам и формуле кухни
// (eating_detail), своё — в номере или у человека. Лист хранится (fin_group_sheets), на карточку
// организатора идут итоги по блокам — fin_group_save пересчитывает только изменившиеся.
// Оплата — окно FinPay. Сводка организатору — копия текстом или PDF.
(function() {
'use strict';

const e = str => Layout.escapeHtml(str);
const round2 = v => Math.round(v * 100) / 100;
// суммы — в записи языка окна (en/hi — индийская: ₹2,15,000)
const inr = v => деньги(v);
// в таблице и сводке — коротко «01.10», год — только в заголовке сводки
const дата = s => s ? `${s.slice(8, 10)}.${s.slice(5, 7)}` : '…';
const датаГод = s => DateUtils.formatShort(DateUtils.parseDate(s));
const днейМежду = (a, b) => Math.round((DateUtils.parseDate(b) - DateUtils.parseDate(a)) / 864e5);

let ret = null;           // событие
let payer = null;         // {id, name} — организатор, если уже выбран
let retPrices = {};        // цены мероприятия за сутки (855): price_room2/4, price_extra_bed, price_breakfast, price_lunch
let выбран = null;         // {id?, name, phone, email} — организатор выбран в окне, ещё не начислено
let баланс = null;         // карточка организатора: остаток, оплачено
let начислено = null;      // ₹ — итог последнего начисления (null — не начисляли)
let режим = 'people';      // питание группы: people | request | self (1007)
let заявки = [];           // заявки на питание без события на эти даты — на выбор
let общие = {};            // общие цены: r2, r4, bed, b, l
let нольОк = new Set();    // места, за номер которых не берём, — подтверждено
let ui = {};               // что раскрыто и отмечено в окне
let lines = [];           // строки листа
let removed = 0;          // мест из прошлого листа больше нет в шахматке
let dirty = false;        // есть несохранённые правки
let draft = false;        // лист сохранён черновиком, но не начислен (ВГ, 02.10)
let tariff = null;
let rooms = [];           // цены номеров по услугам CRM (здание × вместимость), из «Тарифов»
let bookings = [];        // брони события: мест в брони / в шахматке
let advances = [];        // аванс группы: «Предоплата/Аванс» на событие без человека (ВГ, 02.10)
let payerKey = null;      // организатор выбран из строки списка — карточка заведётся при сохранении
let безПозднего = false;  // группе поздний выезд до 19:00 не начисляем — общая договорённость (ВГ 16.12)
let focusResident = null; // место, с карточки которого пришли из шахматки — подсвечено (ВГ 12.12)
const ПРИЧИНА = 'за счёт ШРСК', ПРЕЖНЯЯ_ПРИЧИНА = 'за счёт ашрама';

// Питание по умолчанию, когда в шахматке оно было выключено: как у кухни без времени
// приезда — в день заезда без завтрака, в день выезда без обеда (ранний/поздний — с ними)
// Не питается — как в шахматке: has_meals = false или сняты обе галочки «Завтрак» и «Обед»
// (места групповой брони Дикши: has_meals пусто, галочки сняты). Иначе одни — «выключено»,
// другие — «0 × цена» (ВГ, 22.10; галочки отдаёт fin_group_get, миграция 732)
const неПитается = p => p.has_meals === false || (p.breakfast === false && p.lunch === false);

function питаниеПоДатам(p) {
    const out = [];
    if (!p.check_out) return out;
    for (let d = DateUtils.parseDate(p.check_in); d <= DateUtils.parseDate(p.check_out); d.setDate(d.getDate() + 1)) {
        const iso = DateUtils.toISO(d);
        out.push({ d: iso, b: iso !== p.check_in || !!p.early_checkin, l: iso !== p.check_out || !!p.late_checkout });
    }
    return out;
}

// Имена из заметки брони («Devadeva\nKarunamayi…»): в шахматке места без имён
function именаБрони(notes) {
    return (notes || '').split(/\n|\s{2,}|,/).map(x => x.trim()).filter(Boolean);
}

// ==================== РАСЧЁТ ====================
// Даты и ночи — только из шахматки (ВГ, 03.10): по еде не судим, уехал ли человек — бывает,
// живёт и питается сам. Снятые приёмы в любые дни, и в последние, — пропуски питания
// (деньги и кухня), шахматку окно не трогает. Уехал раньше — выезд правят в шахматке.
// Прежнее правило «сняты последние дни = ранний выезд» (29.09, мигр. 593) убрано

// Доля номера за ночь — целыми рупиями, сумма долей = цена номера (ВГ, 02.10: без «хвостиков»
// вроде ₹5 499,99): ₹5 500 на троих = 1 834 + 1 833 + 1 833, лишняя рупия — первым в номере
function доля(l) {
    if (!(l.people > 0)) return 0;
    const база = Math.floor(l.roomPrice / l.people);
    const остаток = Math.round(l.roomPrice - база * l.people);
    if (!остаток) return база;
    if (l.roomPrice !== Math.round(l.roomPrice)) return round2(l.roomPrice / l.people);   // цена с пайсами — как раньше
    const соседи = lines.filter(x => x.place && !x.extraBed && ключКомнаты(x) === ключКомнаты(l)
        && x.roomPrice === l.roomPrice && x.people === l.people);
    const i = соседи.indexOf(l);
    return база + (i >= 0 && i < остаток ? 1 : 0);
}

// Сколько приёмов k ('b' | 'l') в этот день у строки: место — 1, запись «Разового
// питания» — людей в ней, а «По дням» — своё число дня (bn / ln, миграция 640)
const приёмов = (l, m, k) => m?.[k] ? (m[k + 'n'] ?? l.persons) : 0;

// Питание строки входит в счёт: по людям — все, по заявке — только заявка, сами — никто
const считаемЕду = l => режим === 'people' || (режим === 'request' && !!l.eater);
const еда = l => считаемЕду(l) ? l.meals : [];

function расчёт(l) {
    // на доп. кровати — цена доп. кровати за ночь, иначе номер ÷ жильцов
    const заНочь = l.extraBed ? round2(l.extraBedPrice) : доля(l);
    const завтраков = еда(l).reduce((a, m) => a + приёмов(l, m, 'b'), 0);
    const обедов = еда(l).reduce((a, m) => a + приёмов(l, m, 'l'), 0);
    // поздний выезд (731): доля суток по времени выезда × цена ночи; договорённость — своя сумма.
    // Входит в проживание — так же считает сервер (fin_group_save: ночи × цена ночи + late_fee)
    const фактор = l.place?.room_id && l.place.check_out && l.nights > 0 ? FinAgreement.lateFactor(l.depTime) : 0;
    // галочка группы «поздний выезд не начислять»: ½ суток (14:00–19:00) прощаем, после 19:00 — сутки, как обычно
    const поздний = безПозднего && фактор < 1 ? 0 : фактор;
    const доплатаРасчёт = Math.round(поздний * заНочь);
    const дог = договор(l, 'late_fee');
    const доплата = дог ? round2(Number(дог.value)) : доплатаРасчёт;
    const проживание = round2(l.nights * заНочь + доплата);
    const питание = round2(завтраков * l.bPrice + обедов * l.lPrice);
    const доп = round2(Number(l.extra) || 0);
    // выезд после 19:00 — целые сутки: показываем «19 суток», а не «18 + доплата» (ВГ 18.11).
    // В листе и на сервере по-прежнему ночи + late_fee; договорная доплата — с плюсом, как была
    const полные = поздний === 1 && !дог;
    const суток = l.nights + (полные ? 1 : 0);
    return { заНочь, завтраков, обедов, поздний, доплатаРасчёт, доплата, проживание, питание, доп, полные, суток, итого: round2(проживание + питание + доп) };
}

// ==================== ДОГОВОРЁННОСТЬ (731) ====================
// Делитель и доплата за поздний выезд: своё значение вместо расчётного. Хранится по месту и переживает
// «Пересчитать» / «Как в шахматке». До начисления ждёт в строке (l.pend: {calc, value, comment} или
// null — снять), в базу уходит вместе с начислением
const договор = (l, k) => l.pend && k in l.pend ? l.pend[k] : l.ag?.[k] || null;
const делительРасчёт = l => Math.max(1, l.fresh.people
    - lines.filter(x => x !== l && x.place && x.extraBed && соседи(x, l)).length);
const ПОЛЯ = {
    people: { field: 'people', calc: делительРасчёт },
    lateFee: { field: 'late_fee', calc: l => расчёт(l).доплатаРасчёт }
};
ПОЛЯ.late_fee = ПОЛЯ.lateFee;

// Время выезда поменяли в окне — приёмы дня выезда как у кухни: после 9:00 позавтракал, после 14:00 пообедал
function питаниеДняВыезда(l) {
    const d = l.place?.check_out;
    if (!d || l.place.late_checkout) return;
    const h = l.depTime ? parseInt(l.depTime, 10) : null;
    const b = h === null ? true : h >= ArrivalTime.BH, lu = h !== null && h >= ArrivalTime.LH;
    for (const list of [l.meals, l.base, l.fresh.meals]) {
        const m = (list || []).find(x => x.d === d);
        if (m) { m.b = b; m.l = lu; }
    }
}

// Время приезда поменяли — приёмы дня заезда как у кухни: до 9:00 успел на завтрак, до 14:00 — на обед
function питаниеДняЗаезда(l) {
    const d = l.place?.check_in;
    if (!d) return;
    const h = l.arrTime ? parseInt(l.arrTime, 10) : null;
    const b = h !== null && h < ArrivalTime.BH, lu = h === null || h < ArrivalTime.LH;
    for (const list of [l.meals, l.base, l.fresh.meals]) {
        const m = (list || []).find(x => x.d === d);
        if (m) { m.b = b; m.l = lu; }
    }
}

// Время выезда/приезда и «номер целиком» мест из шахматки (в данных события их нет);
// частями — длинный список id не влезает в адрес
async function времяВыезда(ids) {
    const out = new Map();
    for (let i = 0; i < ids.length; i += 150) {
        const { data } = await Layout.db.from('residents').select('id, departure_time, arrival_time, whole_room').in('id', ids.slice(i, i + 150));
        for (const r of data || []) out.set(r.id, r);
    }
    return out;
}

// Платит сам (ВГ, 02.10): место остаётся в группе, сумма — на его карточке, не организатору
const вСчётГруппы = l => l.included && !l.selfPay;
const сами = () => lines.filter(l => l.included && l.selfPay);
// Аванс в ₹ — по курсу ретрита (фаза 2), а не по курсу дня прихода: деньги в своей валюте,
// курс только для сравнения с начислением группы
const авансВРупиях = x => x.currency === 'INR' ? Number(x.amount) || 0
    : (Number(x.amount) || 0) * (Number(FinParticipants.rates()[x.currency]) || 0);
const авансИтого = () => round2(advances.reduce((a, x) => a + авансВРупиях(x), 0));
// ещё на событии; перенесённый «Начислить» на карточку организатора (moved, 630) уже в её остатке
const авансНаСобытии = () => round2(advances.filter(x => !x.moved).reduce((a, x) => a + авансВРупиях(x), 0));

// Пропущенные приёмы строки: по шахматке был, в окне снят. База — питание из шахматки
// без прежних пропусков (они тоже отсюда)
function пропущено(l, k) {
    const база = l.base || l.fresh.meals;
    return l.meals.filter(m => !m[k] && база.find(x => x.d === m.d)?.[k]).map(m => m.d);
}

function итоги(list = lines.filter(вСчётГруппы)) {
    return list.reduce((a, l) => {
        const r = расчёт(l);
        a.проживание += r.проживание; a.питание += r.питание; a.доп += r.доп;
        a.завтраков += r.завтраков; a.обедов += r.обедов;
        return a;
    }, { проживание: 0, питание: 0, доп: 0, завтраков: 0, обедов: 0 });
}

// ==================== ЗАГРУЗКА ====================
async function open(focus = null) {
    const modal = document.getElementById('groupChargeModal');
    ret = null;
    document.getElementById('grBox').innerHTML = '<div class="py-16 text-center"><span class="loading loading-spinner loading-md"></span></div>';
    if (!modal.open) modal.showModal();
    // из onclick приходит событие — берём только id места
    if (!await подготовить(typeof focus === 'string' ? focus : null)) { modal.close(); return; }
    render();
    modal.querySelector('.modal-box').scrollTop = 0;
    if (focusResident) показать('#grBox [data-focus]'); else document.getElementById('grTitle').focus({ preventScroll: true });
}
async function подготовить(focus = null) {
    focusResident = focus;
    if (!await загрузить()) return false;
    const l = focusResident && lines.find(x => x.resident_id === focusResident);
    if (l) { ui.openR = l.place.room_id ? ключКомнаты(l) : 'eat'; ui.openP = l.key; }
    return true;
}

// вид = true — окно остаётся как было раскрыто (после начисления)
async function загрузить(вид = false) {
    const retreatId = FinParticipants.currentRetreat();
    if (!retreatId) return false;
    const [{ data: trf }, { data, error }, { data: rc }] = await Promise.all([
        Layout.db.rpc('fin_get_stay_tariffs', { p_on: DateUtils.toISO(new Date()) }),
        Layout.db.rpc('fin_group_get', { p_retreat: retreatId }),
        // Цены мероприятия за сутки (855) — вместо общего тарифа, где заданы; питание группы (1007)
        Layout.db.from('retreats').select('contact_vaishnava_id, price_room2, price_room4, price_extra_bed, price_breakfast, price_lunch, meals_mode, meals_self')
            .eq('id', retreatId).maybeSingle()
    ]);
    if (error) { Layout.handleError(error, 'Группа'); return false; }
    tariff = trf?.current;
    rooms = trf?.rooms || [];
    if (!tariff) { Layout.showNotification('Сначала заведите тарифы (Гости без события → Тарифы)', 'warning'); return false; }
    ret = data.retreat;
    payer = data.payer;
    retPrices = rc || {};
    const p = data.sheet?.prices || {}, t = data.sheet?.totals;
    advances = data.advances || [];
    payerKey = null; выбран = null; dirty = false; draft = !!data.sheet?.draft;
    начислено = t ? round2((Number(t.accommodation) || 0) + (Number(t.meals) || 0) + (Number(t.extra) || 0)) : null;
    безПозднего = !!p.no_late;
    // не выбрано: питаются сами — по карточке ретрита; заявка есть, а у мест питания нет — по заявке
    const места = data.places || [];
    режим = rc?.meals_mode || (rc?.meals_self ? 'self' : (data.eaters || []).length && места.every(неПитается) ? 'request' : 'people');
    if (!вид) ui = { pay: false, price: начислено === null || draft, more: false, days: new Set(), openR: null, openP: null, flt: 'all', q: '', sel: new Set(), selMode: false, own: new Set() };
    else if (начислено !== null) ui.price = false;
    await buildLines(data);
    await загрузитьНазвания();
    // подтверждённое «не берём»; у начисленного раньше нулевые цены уже были решены
    нольОк = new Set(p.zero_ok || []);
    if (начислено !== null && !draft) lines.filter(l => l.place?.room_id && !(l.roomPrice > 0) && !l.isNew).forEach(l => нольОк.add(l.resident_id));
    if (!payer) {
        // организатор из строки списка или из поиска, выбранный в черновике
        payerKey = (data.sheet?.lines || []).find(l => l.org && lines.some(x => x.key === l.key))?.key || null;
        if (!payerKey) выбран = draft && p.draft_payer || null;
        // не выбран — подставляем контактное лицо мероприятия (ВГ 04.12, 853)
        if (!payerKey && !выбран && rc?.contact_vaishnava_id) {
            const { data: v } = await Layout.db.from('vaishnavas')
                .select('id, spiritual_name, first_name, last_name').eq('id', rc.contact_vaishnava_id).maybeSingle();
            if (v) выбран = { id: v.id, name: v.spiritual_name || `${v.first_name || ''} ${v.last_name || ''}`.trim() };
        }
    }
    fillPrices(data.sheet?.prices);
    await Promise.all([загрузитьБаланс(), режим === 'request' ? загрузитьЗаявки() : null]);
    renderBail();
    return true;
}

// Строки из шахматки + сохранённые правки. Если даты места в шахматке поменялись
// (уехал раньше) — ночи и питание заново из шахматки, цены и имя остаются
async function buildLines(data) {
    const saved = new Map((data.sheet?.lines || []).map(l => [l.key, l]));
    // «Бхадур» и другое временное жильё у группы не считаем: гостиницу оплачивает она сама (ВГ, 28.12).
    // Место остаётся как «живёт не у нас»; уже начисленное за такой номер не теряем
    const зд = [...new Set((data.places || []).map(p => p.building_id).filter(Boolean))];
    const { data: врем } = зд.length ? await Layout.db.from('buildings').select('id').eq('is_temporary', true).in('id', зд) : { data: [] };
    const чужие = new Set((врем || []).map(b => b.id));
    const places = (data.places || []).map(p => {
        const s = saved.get('r:' + p.resident_id);
        return чужие.has(p.building_id) && !(Number(s?.nights) * Number(s?.night_price) > 0) ? { ...p, room_id: null, booking_name: p.booking_name || p.building } : p;
    });
    const eaters = data.eaters || [];
    const дни = [...places.map(p => p.check_in), ...places.map(p => p.check_out), ...eaters.map(g => g.start_date), ...eaters.map(g => g.end_date)]
        .filter(Boolean).sort();
    const поДням = new Map();
    if (дни.length) {
        // постранично: за длинный период у всех гостей больше 1000 строк
        const ed = [];
        for (let off = 0; ; off += 1000) {
            const { data } = await Layout.db.rpc('eating_detail', { p_from: дни[0], p_to: дни[дни.length - 1] })
                .order('d').order('ref_id').range(off, off + 999);
            ed.push(...(data || []));
            if (!data || data.length < 1000) break;
        }
        for (const r of ed) {
            if (!поДням.has(r.ref_id)) поДням.set(r.ref_id, []);
            const дни = поДням.get(r.ref_id);
            if (r.kind !== 'group') { дни.push({ d: r.d, b: !!r.breakfast, l: !!r.lunch }); continue; }
            // запись «Разового питания»: у «По дням» (640) завтрак и обед — отдельные строки
            // со своим числом; bn/ln — сколько завтраков/обедов в этот день
            let m = дни.find(x => x.d === r.d);
            if (!m) { m = { d: r.d, b: false, l: false }; дни.push(m); }
            if (r.breakfast) { m.b = true; m.bn = Number(r.people) || 0; }
            if (r.lunch) { m.l = true; m.ln = Number(r.people) || 0; }
        }
        поДням.forEach(a => a.sort((x, y) => x.d.localeCompare(y.d)));
    }
    const ключи = new Set();
    bookings = data.bookings || [];
    const именаПоБрони = new Map();
    lines = [];
    for (const p of places) {
        // имя из заметки брони — по порядку мест брони; правится в строке. Только если имён
        // ровно столько, сколько мест: иначе в заметке описание («Махарадж и двое слуг»)
        if (p.booking_id && !именаПоБрони.has(p.booking_id)) {
            const имена = именаБрони(p.booking_notes);
            const мест = places.filter(x => x.booking_id === p.booking_id).length;
            именаПоБрони.set(p.booking_id, имена.length === мест ? имена : []);
        }
        const изБрони = !p.name && p.booking_id ? именаПоБрони.get(p.booking_id).shift() : null;
        const key = 'r:' + p.resident_id;
        ключи.add(key);
        // Место без номера (живёт сам, ест с нами — ВГ, 29.09): только питание, без ночей и цены номера
        const тип = p.room_id ? FinGuests.типНомера(p, rooms) : null;
        const s = saved.get(key);
        // питание включили здесь и сохранили черновиком — в шахматке оно ещё выключено
        const mealsOn = !!s?.has_meals && неПитается(p) && режим === 'people';
        const fresh = {
            nights: p.room_id && p.check_out ? Math.max(днейМежду(p.check_in, p.check_out), 0) : 0,
            people: Math.max(Number(p.roommates) || 1, 1),
            meals: mealsOn ? питаниеПоДатам(p) : неПитается(p) ? [] : (поДням.get(p.resident_id) || []).map(m => ({ ...m }))
        };
        // база для пропусков: шахматка без прежних пропусков этого места
        const base = fresh.meals.map(m => {
            const sk = (p.skips || []).find(x => x.d === m.d);
            return { d: m.d, b: m.b || !!sk?.b, l: m.l || !!sk?.l };
        });
        const тотЖе = s && s.check_in === p.check_in && s.check_out === p.check_out;
        lines.push({
            key, place: p, resident_id: p.resident_id, persons: 1, base,
            selfPay: !!s?.self_pay,
            label: s?.label || p.name || изБрони || '',
            included: s ? s.included !== false : true,
            excludeReason: s?.exclude_reason || '',
            mealsOn,          // питание включили здесь — уйдёт в шахматку
            // цена номера — по зданию и вместимости, как в прайсе ретритов (FinGuests.типНомера);
            // меньшая вместимость типа = доп. кровать; цена не задана — вписать вручную
            roomType: тип,
            roomPrice: s ? Number(s.room_price) : p.room_id ? ценаНомера(тип, p) : 0,
            // место на временной доп. кровати мероприятия (854) — галочка сама, пока лист не сохранён
            extraBed: s ? !!s.extra_bed : !!p.extra_bed,
            extraBedPrice: s?.extra_bed_price != null ? Number(s.extra_bed_price) : Number(retPrices.price_extra_bed ?? tariff.extra_bed_price) || 0,
            bPrice: s ? Number(s.b_price) : Number(retPrices.price_breakfast ?? tariff.breakfast_price),
            lPrice: s ? Number(s.l_price) : Number(retPrices.price_lunch ?? tariff.lunch_price),
            extra: s ? Number(s.extra) || 0 : 0,
            nights: тотЖе ? Number(s.nights) : fresh.nights,
            people: тотЖе ? Number(s.people) : fresh.people,
            meals: тотЖе && s.meals?.length ? s.meals.map(m => ({ ...m })) : fresh.meals.map(m => ({ ...m })),
            fresh,
            changed: !!s && !тотЖе, isNew: !s, pend: s?.pend || {}, selfPayer: s?.self_payer_id || null
        });
    }
    for (const g of eaters) {
        const key = 'g:' + g.meal_group_id;
        ключи.add(key);
        const s = saved.get(key);
        const fresh = { nights: 0, people: 1, meals: (поДням.get(g.meal_group_id) || []).map(m => ({ ...m })) };
        const тотЖе = s && s.check_in === g.start_date && s.check_out === g.end_date;
        // числа дня у «По дням» — всегда свежие из «Разового питания»; в листе хранятся только галочки
        const свежие = new Map(fresh.meals.map(m => [m.d, m]));
        const сЧислами = m => { const f = свежие.get(m.d); const x = { ...m };
            delete x.bn; delete x.ln;
            if (f?.bn != null) x.bn = f.bn;
            if (f?.ln != null) x.ln = f.ln;
            return x; };
        lines.push({
            key, eater: g, meal_group_id: g.meal_group_id, persons: Number(g.people_count) || 1,
            label: s?.label || g.name || '',
            included: s ? s.included !== false : true,
            excludeReason: s?.exclude_reason || '',
            roomPrice: 0, nights: 0, people: 1,
            bPrice: s ? Number(s.b_price) : Number(retPrices.price_breakfast ?? tariff.breakfast_price),
            lPrice: s ? Number(s.l_price) : Number(retPrices.price_lunch ?? tariff.lunch_price),
            extra: s ? Number(s.extra) || 0 : 0,
            meals: тотЖе && Array.isArray(s.meals) ? s.meals.map(сЧислами) : fresh.meals.map(m => ({ ...m })),
            fresh,
            changed: !!s && !тотЖе
        });
    }
    // договорённости (731) и время выезда — у мест; в черновике время могло быть поправлено в окне
    const места = lines.filter(l => l.place);
    const [ag, вр] = await Promise.all([FinAgreement.load(места.map(l => l.resident_id)), времяВыезда(места.map(l => l.resident_id))]);
    for (const l of места) {
        l.ag = ag[l.resident_id] || {};
        const мв = вр.get(l.resident_id) || {};
        l.depTimeSaved = мв.departure_time ? мв.departure_time.slice(0, 5) : '';
        l.arrTimeSaved = мв.arrival_time ? мв.arrival_time.slice(0, 5) : '';
        l.wholeRoom = !!мв.whole_room;
        const s = saved.get(l.key);
        l.depTime = s && 'departure_time' in s ? (s.departure_time || '') : l.depTimeSaved;
        l.arrTime = s && 'arrival_time' in s ? (s.arrival_time || '') : l.arrTimeSaved;
        const дог = договор(l, 'people');
        if (дог) l.people = Number(дог.value);
    }
    // кто на доп. кровати (отметка из шахматки), платит за неё сам: номер делят остальные (ВГ 02.01)
    for (const l of места) if (!договор(l, 'people') && (l.isNew || l.changed)) l.people = делительРасчёт(l);
    removed = [...saved.keys()].filter(k => !ключи.has(k)).length;
    if (removed || lines.some(l => l.changed)) dirty = true;
}

// ==================== ОРГАНИЗАТОР ====================
// Организатор — строка списка: он живёт с группой (ВГ, 02.10)
const строкаОрганизатора = () => payerKey ? lines.find(l => l.key === payerKey)
    : payer ? lines.find(l => l.place?.vaishnava_id && l.place.vaishnava_id === payer.id) : null;
const имяПлательщика = () => payer?.name || (payerKey ? строкаОрганизатора()?.label : выбран?.name) || '';
const idПлательщика = () => payer?.id || (payerKey ? строкаОрганизатора()?.place?.vaishnava_id : выбран?.id) || null;
const естьПлательщик = () => !!(payer || payerKey || выбран);

// Остаток его карточки: уже оплаченное, зачтённый залог, перенесённый аванс
async function загрузитьБаланс() {
    const id = idПлательщика();
    баланс = null;
    if (!id) return;
    const { data } = await Layout.db.rpc('fin_get_participant_balance', { p_participant: id, p_retreat: ret.id });
    баланс = data || null;
}

// Залог мероприятия (887): зачесть — организатору (начисленный плательщик или контактное лицо).
// Блок живёт в своём узле и переставляется в окно при каждой перерисовке — без лишних запросов
const залогУзел = document.createElement('div');
залогУзел.className = 'mt-3 empty:hidden';
function renderBail() {
    FinBail.render(залогУзел, { retreatId: ret.id, payerId: idПлательщика(), payerName: имяПлательщика(),
        onChange: async () => {
            await FinParticipants.reload();
            const { data } = await Layout.db.rpc('fin_group_get', { p_retreat: ret.id });
            if (data) advances = data.advances || advances;
            await загрузитьБаланс();
            renderBail(); render();
        } });
}

function сменитьПлательщика(новый) {
    payer = null; payerKey = null; выбран = null;
    if (новый?.key) { payerKey = новый.key; lines.find(l => l.key === новый.key).selfPay = false; }
    else выбран = новый;
    ui.pay = false; dirty = true;
    загрузитьБаланс().then(() => { renderBail(); render(); });
}

// ==================== КУРС СОБЫТИЯ ====================
async function saveRates() {
    const новые = [...document.querySelectorAll('#grBox [data-rate]')].map(x => ({ c: x.dataset.rate, v: Number(x.value) }))
        .filter(x => x.v > 0 && x.v !== Number(FinParticipants.rates()[x.c]));
    if (!новые.length) { Layout.showNotification('Курс не изменился', 'info'); return; }
    const objectId = await FinParticipants.ensureObjectId();
    if (!objectId) return;
    for (const x of новые) {
        const res = await FinUtils.rpc('fin_save_exchange_rate', {
            object_id: objectId, effective_date: DateUtils.toISO(new Date()), from_currency: x.c, rate: x.v });
        if (!FinUtils.handleResult(res)) return;
    }
    await FinParticipants.reloadRates();
    render();
}

// ==================== НОМЕРА ====================
// Номер — одна группа строк на тех, кто жил в нём одновременно; даты у каждого в его строке.
// Соседи с разными заездами — одна шапка, а «стык в стык» (одни выехали, другие в тот же день
// заехали) — разные шапки: это разные люди в разное время (ВГ, 22.10; раньше — номер + период, 28.09)
// Без номера — по брони: места одной групповой брони вместе, разные брони не сливаются
const номерСтроки = l => l.place.room_id || 'b:' + (l.place.booking_id || l.key);
let ключи = { lines: null, map: null };
function ключКомнаты(l) {
    if (!l.place) return l.key;
    if (ключи.lines !== lines || ключи.map.size !== lines.length) {
        // по номеру: заезды по порядку, пока следующий заезжает раньше выезда группы — она та же
        const map = new Map(), поНомеру = new Map();
        for (const x of lines) {
            if (!x.place) { map.set(x, x.key); continue; }
            const k = номерСтроки(x);
            if (!поНомеру.has(k)) поНомеру.set(k, []);
            поНомеру.get(k).push(x);
        }
        for (const [k, list] of поНомеру) {
            let начало = null, конец = null;
            for (const x of [...list].sort((a, b) => a.place.check_in.localeCompare(b.place.check_in))) {
                if (начало === null || (конец !== '' && x.place.check_in >= конец)) { начало = x.place.check_in; конец = x.place.check_out || ''; }
                else if (конец !== '' && (!x.place.check_out || x.place.check_out > конец)) конец = x.place.check_out || '';
                map.set(x, `${k}|${начало}`);
            }
        }
        ключи = { lines, map };
    }
    return ключи.map.get(l) ?? номерСтроки(l);
}
// Соседи — тот же номер и живут в нём одновременно (для доп. кровати и делителя)
const соседи = (x, l) => ключКомнаты(x) === ключКомнаты(l)
    && (!l.place.check_out || x.place.check_in < l.place.check_out) && (!x.place.check_out || l.place.check_in < x.place.check_out);
// Период группы строк: от первого заезда до последнего выезда (без выезда — «…»)
function периодГруппы(list) {
    const c = l => l.place ? [l.place.check_in, l.place.check_out] : [l.eater.start_date, l.eater.end_date];
    const from = list.map(l => c(l)[0]).sort()[0];
    const to = list.some(l => !c(l)[1]) ? null : list.map(l => c(l)[1]).sort().pop();
    return { from, to };
}
const текстПериода = п => `${дата(п.from)}–${п.to ? дата(п.to) : '…'}`;

// Карточки окна: номера, а все, кто живёт не у нас, — одной карточкой «Только питание».
// Питание по заявке или своё — в номерах одно проживание, заявка показана в блоке питания
function комнатыОкна() {
    const out = [];
    for (const l of lines) {
        const h = !!l.place?.room_id;
        if (!h && режим !== 'people' && !(l.place && Number(l.extra))) continue;
        const k = h ? ключКомнаты(l) : 'eat';
        let g = out.find(x => x.k === k);
        if (!g) { g = { k, eat: !h, lines: [] }; out.push(g); }
        g.lines.push(l);
    }
    return out.sort((a, b) => a.eat - b.eat);
}
const строкиОкна = () => комнатыОкна().flatMap(g => g.lines);
const безЦены = g => !g.eat && g.lines.some(l => l.included && l.nights > 0 && !l.extraBed && !(l.roomPrice > 0) && !нольОк.has(l.resident_id));

// ==================== ОБЩИЕ ЦЕНЫ И ВРЕМЯ ====================
// Цена номера за сутки: цена мероприятия (855) по типу — до 2 мест или больше; иначе прайс по зданию
function ценаНомера(тип, p) {
    const мест = Number(тип?.capacity ?? p?.capacity) || 2;
    const своя = мест <= 2 ? retPrices.price_room2 : retPrices.price_room4;
    return своя != null ? Number(своя) : Number(тип?.price) || 0;
}
// 3-местный номер с ценой 2-местного — это «2-местный + доп. кровать», как в расчёте (ВГ, 31.12)
const местность = (мест, тип) => Number(тип?.capacity) < Number(мест) ? `${тип.capacity}-местный + доп. кровать` : `${мест}-местный`;
const типМест = x => Number(x.roomType?.capacity ?? x.place?.capacity) || 2;
const частое = arr => {
    const n = new Map();
    arr.forEach(v => n.set(v, (n.get(v) || 0) + 1));
    return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
};
// Общая цена → строки, которых она касается, и поле строки
const ЦЕНЫ = {
    r2: { поле: 'roomPrice', чьи: () => lines.filter(x => x.place?.room_id && !x.extraBed && типМест(x) <= 2) },
    r4: { поле: 'roomPrice', чьи: () => lines.filter(x => x.place?.room_id && !x.extraBed && типМест(x) > 2) },
    bed: { поле: 'extraBedPrice', чьи: () => lines.filter(x => x.place?.room_id && x.extraBed) },
    b: { поле: 'bPrice', чьи: () => lines },
    l: { поле: 'lPrice', чьи: () => lines }
};
function fillPrices(saved) {
    общие = {};
    for (const [k, ц] of Object.entries(ЦЕНЫ)) {
        const v = saved?.[k] ?? частое(ц.чьи().map(x => x[ц.поле]).filter(x => x > 0));
        общие[k] = v == null ? null : Number(v);
    }
    if (общие.bed == null) общие.bed = Number(retPrices.price_extra_bed ?? tariff.extra_bed_price) || null;
    if (общие.b == null) общие.b = Number(retPrices.price_breakfast ?? tariff.breakfast_price);
    if (общие.l == null) общие.l = Number(retPrices.price_lunch ?? tariff.lunch_price);
}
const prices = () => ({ ...общие, no_late: безПозднего, zero_ok: [...нольОк] });

// Меняется у всех, у кого стояла прежняя общая; отличающиеся считаются отдельными
function общаяЦена(k, v) {
    const ц = ЦЕНЫ[k], было = общие[k];
    for (const x of ц.чьи()) if (x[ц.поле] === было || !(x[ц.поле] > 0) && !нольОк.has(x.resident_id)) x[ц.поле] = v;
    if (k === 'bed') lines.filter(x => x.place && !x.extraBed).forEach(x => { x.extraBedPrice = v; });
    общие[k] = v;
}
const отдельные = k => общие[k] == null ? [] : ЦЕНЫ[k].чьи().filter(x => x[ЦЕНЫ[k].поле] !== общие[k]
    && (x[ЦЕНЫ[k].поле] > 0 || !x.place?.room_id || нольОк.has(x.resident_id)));   // без цены — отдельное предупреждение
function общаяВсем() {
    for (const k of Object.keys(ЦЕНЫ)) for (const x of отдельные(k)) x[ЦЕНЫ[k].поле] = общие[k];
}

// Общее время приезда/выезда группы (ВГ 18.11): у тех, у кого дата заезда / выезда — общая
// дата группы (самая частая). Кто приехал раньше, уезжает позже или со своим временем — не меняется
function общееВремя() {
    const места = lines.filter(l => l.place);
    const заезд = частое(места.map(l => l.place.check_in)), выезд = частое(места.map(l => l.place.check_out).filter(Boolean));
    const приезжают = места.filter(l => l.place.check_in === заезд), уезжают = места.filter(l => выезд && l.place.check_out === выезд);
    const arr = частое(приезжают.map(l => l.arrTime || '')) || '', dep = частое(уезжают.map(l => l.depTime || '')) || '';
    const свои = места.filter(l => (l.arrTime && l.arrTime !== arr) || (l.depTime && l.depTime !== dep)).length;
    return { заезд, выезд, приезжают, уезжают, arr, dep, свои };
}
function поставитьПриезд(list, t) {
    if (ArrivalTime.isNight(t)) {
        Layout.showNotification('Ночной приезд (до 6:00) — заезд накануне: поменяйте дату в шахматке', 'warning'); return false;
    }
    for (const l of list) { l.arrTime = t; питаниеДняЗаезда(l); }
    return true;
}
function поставитьВыезд(list, t) {
    // выезд в 01:00 ночью — это уже следующий день: при выезде 30-го он считается утром 30-го, без доплаты
    if (t && ArrivalTime.isNight(t) && !confirm(`Выезд до 6:00 считается ночью ${list[0]?.place.check_out ? дата(list[0].place.check_out) : 'дня выезда'} — без доплаты и без питания в этот день.\n\n`
        + 'Если уезжают в ночь на следующий день — впишите 23:30 (доплата — сутки) или передвиньте выезд в шахматке на день позже.\n\nВсё равно поставить?')) return false;
    for (const l of list) { l.depTime = t; питаниеДняВыезда(l); }
    return true;
}

function freshAll(list) {
    for (const l of list) {
        if (l.place) {
            if (l.arrTime !== l.arrTimeSaved) { l.arrTime = l.arrTimeSaved; питаниеДняЗаезда(l); }
            if (l.depTime !== l.depTimeSaved) { l.depTime = l.depTimeSaved; питаниеДняВыезда(l); }
        }
        l.nights = l.fresh.nights;
        l.people = договор(l, 'people') ? Number(договор(l, 'people').value) : l.place ? делительРасчёт(l) : l.fresh.people;   // договорённость остаётся
        l.meals = l.fresh.meals.map(m => ({ ...m }));
        l.changed = false;
    }
}

// ==================== РЕЖИМ ПИТАНИЯ (1007) ====================
// people — по людям в шахматке, request — по заявке, self — питаются сами. Выбор общий с карточкой ретрита
const едятВШахматке = () => lines.filter(l => l.place && !неПитается(l.place) && l.fresh.meals.some(m => m.b || m.l));
async function сменитьРежим(новый) {
    if (новый === режим) return;
    const едят = едятВШахматке().length;
    if (новый === 'self' && !confirm(`Группа будет питаться сама. Питание не начислится, и кухня перестанет считать этих людей (${едят} чел.).\n\nПродолжить?`)) return;
    if (режим === 'self' && новый === 'people' && !confirm('Питание снова включится у всех мест группы: кухня начнёт их считать.\n\nПродолжить?')) return;
    const { error } = await Layout.db.from('retreats').update({ meals_mode: новый }).eq('id', ret.id).select('id');
    if (error) { Layout.handleError(error, 'Питание группы'); return; }
    if (новый === 'request' && едят) await снятьПитание();
    режим = новый; dirty = true;
    await перечитать(true);
    Layout.showNotification('Выбор записан и в карточку ретрита', 'success');
}
// Питание по заявке: у мест его снимаем, иначе кухня посчитает людей дважды — поимённо и в заявке
async function снятьПитание() {
    const l = едятВШахматке();
    if (!l.length || !confirm(`В шахматке питание стоит ещё у ${l.length} чел. Кухня посчитает их дважды: поимённо и по заявке.\n\nСнять у них питание в шахматке?`)) return false;
    const ids = l.map(x => x.resident_id);
    for (let i = 0; i < ids.length; i += 100) {
        const { error } = await Layout.db.from('residents').update({ breakfast: false, lunch: false }).in('id', ids.slice(i, i + 100));
        if (error) { Layout.handleError(error, 'Питание в шахматке'); return false; }
    }
    return true;
}
// Шахматка или заявка поменялись, пока окно открыто: свежие данные, вписанное остаётся
async function перечитать(питаниеЗаново = false) {
    const { data, error } = await Layout.db.rpc('fin_group_get', { p_retreat: ret.id });
    if (error) { Layout.handleError(error, 'Группа'); return; }
    const свои = lines.map(l => { const o = вЧерновик(l); if (питаниеЗаново) { delete o.meals; delete o.has_meals; } return o; });
    advances = data.advances || [];
    await buildLines({ ...data, sheet: { ...(data.sheet || {}), lines: свои } });
    if (режим === 'request') await загрузитьЗаявки();
    render();
}
// Заявка ещё не выбрана — ищем заявки без события на эти даты
async function загрузитьЗаявки() {
    заявки = [];
    if (lines.some(l => l.eater)) return;
    const п = датыГруппы();
    const { data } = await Layout.db.from('meal_groups').select('id, name, start_date, end_date, people_count')
        .is('retreat_id', null).is('pay_group_id', null).lte('start_date', п.to).gte('end_date', п.from).order('start_date');
    заявки = data || [];
}
function датыГруппы() {
    const места = lines.filter(l => l.place);
    const п = места.length ? периодГруппы(места) : { from: ret.start_date, to: ret.end_date };
    return { from: п.from, to: п.to || ret.end_date };
}
async function взятьЗаявку(id) {
    const { error } = await Layout.db.from('meal_groups').update({ retreat_id: ret.id }).eq('id', id).select('id');
    if (error) { Layout.handleError(error, 'Заявка'); return; }
    dirty = true;
    await перечитать();
}
function новаяЗаявка() {
    // числа — сколько людей в шахматке в этот день; питание уже снято — по датам проживания
    const п = датыГруппы(), дни = new Map(), места = lines.filter(l => l.place), едят = едятВШахматке().length;
    for (const l of места) for (const m of едят ? l.fresh.meals : l.fresh.meals.length ? l.fresh.meals.map(x => ({ d: x.d, b: x.d !== l.place.check_in, l: x.d !== l.place.check_out })) : []) {
        const x = дни.get(m.d) || { d: m.d, b: 0, l: 0 };
        x.b += m.b ? 1 : 0; x.l += m.l ? 1 : 0;
        дни.set(m.d, x);
    }
    MealGroupEditor.open(null, { byDay: true, days: [...дни.values()], onSaved: () => { dirty = true; return перечитать(); },
        defaults: { name: ret.name, start_date: п.from, end_date: п.to, retreat_id: ret.id, people_count: lines.filter(l => l.place).length || 1 } });
}
async function править(id) {
    const { data, error } = await Layout.db.from('meal_groups').select('*').eq('id', id).maybeSingle();
    if (error || !data) { Layout.handleError(error || new Error('Заявка не найдена'), 'Заявка'); return; }
    MealGroupEditor.open(data, { onSaved: () => { dirty = true; return перечитать(); } });
}

// ==================== ВИД ====================
const svg = (d, c = 'w-5 h-5') => `<svg class="${c} inline-block shrink-0" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="${d}"/></svg>`;
const I = { x: svg('M6 6l12 12M18 6L6 18'), dn: svg('M6 9l6 6 6-6'), up: svg('M6 15l6-6 6 6'), home: svg('M3 11l9-8 9 8M5 10v10h14V10'),
    food: svg('M7 3v7a2 2 0 01-4 0V3m2 9v9M17 3c-2 2-3 5-3 8h3m0-8v18'), man: svg('M12 12a4 4 0 100-8 4 4 0 000 8zm-8 9a8 8 0 0116 0'),
    doc: svg('M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6') };
const м = v => `<span class="whitespace-nowrap tabular-nums">${v < 0 ? '− ' : ''}${inr(Math.abs(v))}</span>`;
const склон = (n, ...f) => { const a = n % 10, b = n % 100; return `${n} ${a === 1 && b !== 11 ? f[0] : a > 1 && a < 5 && (b < 12 || b > 14) ? f[1] : f[2]}`; };
const чел = n => язык === 'ru' ? склон(n, 'человек', 'человека', 'человек') : язык === 'en' ? `${n} ${n === 1 ? 'guest' : 'guests'}` : `${n} लोग`;
const ноч = n => язык === 'ru' ? склон(n, 'ночь', 'ночи', 'ночей') : язык === 'en' ? `${n} ${n === 1 ? 'night' : 'nights'}` : `${n} रातें`;
const сут = n => язык === 'ru' ? `${n} суток` : язык === 'en' ? `${n} days` : `${n} दिन`;
const поле = (подпись, html, x = '') => `<label class="text-sm ${x}"><span class="block mb-1">${подпись}</span>${html}</label>`;
const число = (attr, v, w = 'w-28', step = 50) => `<input type="number" min="0" step="${step}" inputmode="decimal" class="input input-bordered ${w} h-11" ${attr} value="${v ?? ''}">`;
const время = (attr, v) => `<input type="time" step="900" class="input input-bordered w-32 h-11" ${attr} value="${e(v || '')}">`;
const ссылка = (a, т, v = '') => `<button type="button" class="btn btn-ghost btn-sm h-10 text-primary" data-a="${a}" data-v="${e(v)}">${т}</button>`;
const блок = (ic, т, справа, html) => `<section class="rounded-2xl border border-base-300 bg-base-100 p-3 sm:p-4 mb-3">
    <div class="flex flex-wrap items-center gap-2 justify-between"><h3 class="font-semibold text-lg flex items-center gap-2">${ic}<span>${т}</span></h3>${справа || ''}</div>${html}</section>`;
const имя = l => l.label || (l.eater ? 'Заявка на питание' : 'Без имени');
const здание = p => `${имяНаЯзыке(названия?.здания.get(p.building_id), p.building || '')} №${p.room || '—'}`;

// ---------- 1. Кто платит ----------
function плательщикHtml() {
    const есть = естьПлательщик(), l = строкаОрганизатора(), правка = ui.pay || !есть;
    const людей = lines.filter(x => вСчётГруппы(x) && x.place).length;
    const форма = !правка ? '' : `<div class="mt-3 rounded-xl bg-base-200 p-3">
        ${поле('Кто-то из группы', `<select class="select select-bordered w-full" data-k="org"><option value="">Выберите имя</option>${lines.filter(x => x.place && x.label)
            .sort((a, b) => a.label.localeCompare(b.label, 'ru')).map(x => `<option value="${x.key}" ${x === l ? 'selected' : ''}>${e(x.label)}</option>`).join('')}</select>`, 'block')}
        <div class="text-sm mt-3 mb-1">Или живёт отдельно</div>
        <div class="grid sm:grid-cols-3 gap-2">
            <div class="relative"><input class="input input-bordered w-full" id="grNpName" placeholder="Имя: найдём карточку или заведём" autocomplete="off"><input type="hidden" id="grPayerId"></div>
            <input class="input input-bordered w-full" id="grNpPhone" placeholder="Телефон, необязательно"><input type="email" class="input input-bordered w-full" id="grNpEmail" placeholder="Почта, необязательно"></div>
        <div class="flex justify-end gap-2 mt-3">${есть ? '<button type="button" class="btn btn-ghost" data-a="pay">Отмена</button>' : ''}<button type="button" class="btn btn-primary" data-a="np">Выбрать</button></div></div>`;
    const аванс = авансИтого();
    const деньги = аванс ? `<div class="rounded-xl bg-green-50 px-3 py-2 mt-3 flex flex-wrap items-center justify-between gap-x-3"><span><span>Предоплата</span> ${advances.map(x =>
        [дата(x.date), x.currency !== 'INR' ? FinUtils.fmtMoney(x.amount, x.currency) : '', e(x.account || '')].filter(Boolean).join(', ')).join('; ')}</span><b class="text-lg">${м(аванс)}</b></div>` : '';
    return блок(I.man, 'Кто платит', есть && !ui.pay ? ссылка('pay', 'Сменить') : '', (есть
        ? `<div class="mt-1 text-xl font-semibold">${e(имяПлательщика() || 'Без имени')}</div><div class="text-sm text-base-content/70"><span>${l ? 'Живёт с группой.' : 'Живёт отдельно.'}</span>
            <span>Платит за</span> ${чел(людей)}${режим === 'request' ? ' <span>и питание по заявке</span>' : ''}${payer?.phone || выбран?.phone ? `, ${e(payer?.phone || выбран.phone)}` : ''}</div>`
        : '<p class="mt-1">Выберите того, кто платит за всю группу. Расчёт можно сделать и без него.</p>') + форма + деньги + '<div data-bail-slot></div>');
}

// ---------- 2. Цены, время, питание ----------
const чейНабор = k => k === 'all' ? lines.filter(l => l.included && считаемЕду(l)) : k === 'sel'
    ? комнатыОкна().filter(g => ui.sel.has(g.k)).flatMap(g => g.lines) : [lines[Number(k)]];
const база = (l, d) => (l.base || l.fresh.meals).find(m => m.d === d);
// Дни группы, номера или одного человека: нажатие снимает приём или возвращает его
function сетка(k) {
    const L = чейНабор(k), один = L.length === 1 && !L[0].eater;
    const дни = [...new Set(L.flatMap(l => l.meals.map(m => m.d)))].sort();
    if (!дни.length) return '<div class="text-sm">Дней с питанием нет.</div>';
    const долго = дни.length > 8, открыто = !долго || ui.days.has(k);
    const клетки = !открыто ? '' : `<div class="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2">${дни.map(d => `<div class="rounded-xl border border-base-300 bg-base-100 p-2">
        <div class="font-medium text-sm mb-1">${деньНед(d)}</div>${['b', 'l'].map(q => {
            const n = L.reduce((a, l) => a + приёмов(l, l.meals.find(m => m.d === d), q), 0), мог = L.reduce((a, l) => a + приёмов(l, база(l, d), q), 0);
            const т = q === 'b' ? 'Завтрак' : 'Обед';
            if (!n && !мог && L[0].eater && L.length === 1) return `<div class="min-h-10 rounded-lg px-2 flex items-center justify-between gap-1 mt-1 bg-base-200 text-base-content/70"><span>${т}</span><span>нет</span></div>`;
            const cl = !n ? (мог ? 'bg-red-50 text-red-800' : 'bg-base-200 text-base-content/70') : n < мог ? 'bg-amber-50 text-amber-900' : 'bg-green-50 text-green-900';
            return `<button type="button" class="w-full min-h-10 rounded-lg px-2 flex items-center justify-between gap-1 mt-1 ${cl}" data-a="meal" data-v="${k}|${d}|${q}" aria-pressed="${n > 0}"><span class="${!n && мог ? 'line-through' : ''}">${т}</span>${один ? '' : `<b>${n || (мог ? 0 : 'нет')}</b>`}</button>`;
        }).join('')}</div>`).join('')}</div>`;
    return клетки + (долго ? `<div class="${открыто ? 'mt-1' : ''} -ml-3">${ссылка('days', открыто ? 'Свернуть дни' : `Показать по дням, ${дни.length} дн.`, k)}</div>` : '');
}
const РЕЖИМЫ = [['people', 'По людям в шахматке'], ['request', 'По заявке'], ['self', 'Питаются сами']];
function питаниеHtml() {
    const верх = `<div class="font-medium mt-5 mb-2 flex items-center gap-2">${I.food}<span>Питание</span></div>
        <div class="flex flex-wrap gap-2" role="group" aria-label="Питание группы">${РЕЖИМЫ.map(([k, т]) => `<button type="button" class="btn btn-sm h-10 ${режим === k ? 'btn-neutral' : ''}" data-a="mode" data-v="${k}" aria-pressed="${режим === k}">${т}</button>`).join('')}</div>
        <div class="text-sm text-base-content/70 mt-2 mb-3">Выбор общий с карточкой ретрита: поменяете здесь, поменяется и там.</div>`;
    if (режим === 'self') return верх + '<div class="rounded-xl bg-base-200 px-3 py-2">Группа питается сама, питание не начисляем.</div>';
    const s = итоги(), всего = `<div class="flex flex-wrap justify-between gap-x-3 mt-2"><span><span>Завтраков</span> ${s.завтраков}, <span>обедов</span> ${s.обедов}</span><b>${м(s.питание)}</b></div>`;
    if (режим === 'request') {
        const Е = lines.filter(l => l.eater), дважды = едятВШахматке().length;
        const повтор = дважды ? `<div class="rounded-xl bg-amber-50 text-amber-900 p-3 mb-3"><div class="font-medium">⚠ Кухня считает людей дважды</div><div class="text-sm"><span>В шахматке питание стоит ещё у</span> ${чел(дважды)}. <span>В счёт группы оно не входит, но кухня готовит и на них, и по заявке.</span></div><button type="button" class="btn bg-white mt-2" data-a="clear">Снять питание в шахматке</button></div>` : '';
        if (!Е.length) return верх + повтор + `<div class="rounded-xl bg-amber-50 text-amber-900 p-3" id="grReq"><div class="font-medium">⚠ Заявка не выбрана</div>
            <div class="text-sm">${заявки.length ? 'Выберите заявку на эти даты или создайте новую.' : 'Заявок на эти даты нет. Создайте новую, числа по дням увидит и кухня.'}</div>
            <div class="flex flex-wrap gap-2 mt-2">${заявки.map(z => `<button type="button" class="btn bg-white h-auto min-h-11 py-2 max-w-full whitespace-normal shrink" data-a="take" data-v="${z.id}">${e(z.name)}, ${дата(z.start_date)}–${дата(z.end_date)}, <span>до</span> ${чел(z.people_count)}</button>`).join('')}
            <button type="button" class="btn btn-primary" data-a="newReq">Создать заявку</button></div></div>`;
        return верх + повтор + Е.map(l => `<div class="rounded-xl border border-base-300 px-3 mb-2">${человекHtml(l, Е.length === 1)}</div>`).join('') + всего
            + `<div class="flex flex-wrap items-center gap-x-2 mt-1"><span class="text-sm text-base-content/70">Числа взяты из заявки, по людям питание не считаем. Нажмите на завтрак или обед, если за него не берём.</span>${ссылка('newReq', 'Ещё одна заявка')}</div>`;
    }
    const выкл = lines.filter(l => l.place && неПитается(l.place) && !l.mealsOn && l.included), вкл = едятВШахматке().length, Е = lines.filter(l => l.eater && l.included);
    const дней = new Set(чейНабор('all').flatMap(l => l.meals.map(m => m.d))).size, естьСетка = дней > 0 && (дней <= 8 || ui.days.has('all'));   // подсказка — только когда дни на экране
    return верх + (выкл.length ? `<div class="rounded-xl bg-base-200 p-3 mb-3 flex flex-wrap items-center gap-2"><span class="mr-auto"><span>Без питания в шахматке:</span> ${чел(выкл.length)}</span><button type="button" class="btn btn-sm h-10 bg-white" data-a="mealsAll">Включить всем</button></div>` : '')
        + (Е.length && вкл ? `<div class="text-sm rounded-xl bg-base-200 px-3 py-2 mb-3">Кроме людей в шахматке посчитана и заявка на питание: ${Е.map(l => e(имя(l))).join(', ')}. <span>В ней должны быть только те, кто живёт не у нас.</span></div>` : '')
        + сетка('all') + всего + (!естьСетка ? '' : '<div class="text-sm text-base-content/70 mt-1">Нажмите на завтрак или обед, если вся группа его пропустила. Отдельного человека отметьте в его строке.</div>');
}
function ценыHtml() {
    const в = общееВремя(), естьНомера = lines.some(l => l.place?.room_id);
    const номера = new Set([...отдельные('r2'), ...отдельные('r4')].map(ключКомнаты)).size;
    const еда = режим === 'self' ? 0 : new Set([...отдельные('b'), ...отдельные('l')].filter(считаемЕду)).size, кровати = отдельные('bed').length;
    // видно и в свёрнутом блоке: у кого-то цена не общая (ВГ 29.12.2026)
    const отдельно = номера || еда || кровати ? `<div class="text-sm mt-2 flex flex-wrap items-center gap-x-2"><span><span>Цена поставлена отдельно:</span> ${[номера ? `<span>номеров</span> ${номера}` : '', кровати ? `<span>доп. кроватей</span> ${кровати}` : '', еда ? `<span>питание</span> ${еда}` : ''].filter(Boolean).join(', ')}. <span>Общая их не меняет.</span></span>${ссылка('allPrice', 'Поставить общую всем')}</div>` : '';
    if (!ui.price) return блок(I.home, 'Цены и питание', ссылка('price', 'Изменить'), `<div class="text-base-content/80 mt-1">${[
        общие.r2 && ЦЕНЫ.r2.чьи().length ? `<span>2-местный</span> ${м(общие.r2)}` : '', общие.r4 && ЦЕНЫ.r4.чьи().length ? `<span>4-местный</span> ${м(общие.r4)}` : '',
        ...(режим === 'self' ? ['<span>питаются сами</span>'] : [`<span>завтрак</span> ${м(общие.b)}`, `<span>обед</span> ${м(общие.l)}`]), режим === 'request' ? '<span>питание по заявке</span>' : '',
        в.arr ? `<span>приезд</span> ${в.arr}` : '', в.dep ? `<span>выезд</span> ${в.dep}` : ''].filter(Boolean).join(', ')}</div>${отдельно}`);
    const ц = (k, т) => поле(т, число(`data-k="pr" data-p="${k}"`, общие[k], 'w-full text-lg font-semibold'));
    const r2 = ЦЕНЫ.r2.чьи().length, r4 = ЦЕНЫ.r4.чьи().length;
    const курсы = FinParticipants.rates(), валюты = FinUtils.refs.currencies.filter(c => c.is_active !== false && c.code !== 'INR');
    return блок(I.home, 'Цены и питание', ссылка('price', 'Свернуть'), `
        <div class="grid grid-cols-2 sm:grid-cols-5 gap-3 mt-3 items-end">${естьНомера ? (r2 || !r4 ? ц('r2', '2-местный, ₹ в сутки') : '') + (r4 ? ц('r4', '4-местный, ₹ в сутки') : '') + ц('bed', 'Доп. кровать, ₹ в сутки') : ''}${режим === 'self' ? '' : ц('b', 'Завтрак, ₹') + ц('l', 'Обед, ₹')}</div>
        ${отдельно}
        ${в.заезд ? `<div class="flex flex-wrap items-end gap-3 mt-4">${поле(`<span>Приезд</span> ${дата(в.заезд)}`, время('data-k="arrAll"', в.arr))}${в.выезд ? поле(`<span>Выезд</span> ${дата(в.выезд)}`, время('data-k="depAll"', в.dep)) : ''}
        <label class="flex items-center gap-2 min-h-11 cursor-pointer"><input type="checkbox" class="checkbox" data-k="noLate" ${безПозднего ? 'checked' : ''}><span>Не брать доплату за поздний выезд, если уехали до 19:00</span></label></div>
        <div class="text-sm text-base-content/70 mt-1"><span>Время общее для тех, кто приезжает и уезжает в эти дни.</span>${в.свои ? ` <span>Своё время:</span> ${чел(в.свои)}, <span>общее его не меняет.</span>` : ''}</div>` : ''}
        ${питаниеHtml()}
        <div class="mt-2 -ml-3">${ссылка('more', ui.more ? 'Скрыть' : 'Курс и возврат к шахматке')}</div>
        ${ui.more ? `<div class="rounded-xl bg-base-200 p-3"><div class="text-sm mb-2">Курс для этой группы. Пока его не меняли, действует общий.</div>
            <div class="flex flex-wrap gap-3 items-center">${валюты.map(c => `<label class="flex items-center gap-2">1 ${e(c.symbol)} = ${число(`data-rate="${c.code}"`, курсы[c.code] ? Number(курсы[c.code]) : '', 'w-24', 0.0001)} ₹ <span class="text-sm text-base-content/70">${!курсы[c.code] ? 'не задан' : FinParticipants.rateIsOwn(c.code) ? 'свой' : 'общий'}</span></label>`).join('')}<button type="button" class="btn" data-a="rates">Сохранить курс</button></div>
            <button type="button" class="btn mt-3" data-a="fresh">Вернуть ночи, время и питание как в шахматке</button></div>` : ''}`);
}

// ---------- 3. Номера и гости ----------
const ФИЛЬТРЫ = { all: ['Все', () => true], chk: ['Проверить', g => безЦены(g) || g.lines.some(l => l.included && l.changed)],
    noname: ['Без имени', g => g.lines.some(l => l.included && l.place && !l.label)],
    self: ['Платят сами', g => g.lines.some(l => l.selfPay && l.included)], off: ['Не начисляем', g => g.lines.some(l => !l.included)] };
// Договорённость (731): своё вместо расчётного. Записывается при начислении, с комментарием
function договорHtml(l, k, attr) {
    const п = l.pend?.[k], д = l.ag?.[k];
    if (п) return `<div class="basis-full flex flex-wrap items-center gap-2 text-sm"><input type="text" class="input input-bordered h-11 flex-1 min-w-[200px]" ${attr} value="${e(п.comment || '')}" placeholder="О чём договорились, необязательно"><span><span>По расчёту</span> ${k === 'people' ? п.calc : м(п.calc)}</span></div>`;
    if (п !== null && д) return `<div class="basis-full text-sm flex flex-wrap items-center gap-x-2"><span>Договорились ${д.at ? DateUtils.formatShort(new Date(д.at)) : ''}${д.by ? `, ${e(д.by)}` : ''}${д.comment ? `: ${e(д.comment)}` : ''}</span></div>`;
    return '';
}
function человекHtml(l, всегда = false) {
    const i = lines.indexOf(l), r = расчёт(l), p = l.place, h = !!p?.room_id, открыт = всегда || ui.openP === l.key, орг = строкаОрганизатора() === l;
    const п = периодГруппы([l]), прочие = h && lines.some(x => x !== l && x.place && ключКомнаты(x) === ключКомнаты(l) && (x.place.check_in !== p.check_in || x.place.check_out !== p.check_out));
    const f = k => `data-f="${i}" data-k="${k}"`;
    const чипы = [!l.included ? `<span>Не начисляем:</span> ${e(причина(l.excludeReason))}` : '', l.selfPay && l.included ? '<span>Платит сам</span>' : '', орг ? '<span>Платит за группу</span>' : '',
        !h || прочие ? текстПериода(п) : '', !h && p?.booking_name ? e(p.booking_name) : '', h && l.extraBed ? '<span>Доп. кровать</span>' : '',
        l.included && r.доплата ? `<span>Поздний выезд</span> ${м(r.доплата)}` : '', l.mealsOn ? '<span>Питание включим и в шахматке</span>' : '', режим === 'people' && p && неПитается(p) && !l.mealsOn ? '<span>Без питания</span>' : '',
        l.changed ? '<span class="text-amber-800">Даты в шахматке изменились, пересчитано</span>' : ''].filter(Boolean).join(', ');
    const фокус = focusResident && l.resident_id === focusResident;
    const шапка = `<span class="flex-1 min-w-0"><span class="font-medium ${l.label ? '' : 'text-amber-800'}">${e(имя(l))}</span>${чипы ? `<span class="block text-sm text-base-content/70">${чипы}</span>` : ''}</span><span class="font-semibold ${l.included ? '' : 'line-through opacity-50'}">${м(r.итого)}</span>`;
    const ночи = r.полные ? поле('Суток', число(f('nightsFull'), r.суток, 'w-20', 1)) : поле('Ночей', число(f('nights'), l.nights, 'w-20', 1));
    return `<div class="py-1 ${всегда ? '' : 'border-t border-base-300 first:border-0'} ${фокус ? 'bg-warning/20 rounded-xl px-2' : ''}" ${фокус ? 'data-focus' : ''}>${всегда ? `<div class="flex items-center gap-3 min-h-12">${шапка}</div>`
        : `<button type="button" class="w-full text-left flex items-center gap-3 min-h-12" data-a="openP" data-v="${l.key}" aria-expanded="${открыт}">${шапка}${открыт ? I.up : I.dn}</button>`}
    ${!открыт ? '' : `<div class="${всегда ? 'pb-2' : 'rounded-xl bg-base-200 p-3 mb-2'}">
        ${l.eater ? '' : `<div class="grid sm:grid-cols-2 gap-3 items-end">${поле('Имя', `<input type="text" class="input input-bordered w-full" ${f('label')} value="${e(l.label)}">`)}
            ${поле('Кто платит', `<select class="select select-bordered w-full" data-who="${i}"><option value="group">Организатор, вместе со всеми</option><option value="self" ${l.selfPay ? 'selected' : ''}>Платит сам</option><option value="org" ${орг ? 'selected' : ''}>Он платит за группу</option></select>`)}</div>`}
        ${!h ? '' : `<div class="font-medium mt-4 mb-2 flex items-center gap-2">${I.home}<span>Проживание</span> <span class="font-normal text-sm">${текстПериода(п)}</span><span class="ml-auto">${м(r.проживание)}</span></div>
        <div class="text-sm mb-2">${e(формула(l, r))}</div>
        <div class="flex flex-wrap items-end gap-3">${ночи}${p.check_out ? поле('Приезд', время(f('arrTime'), l.arrTime)) + поле('Выезд', время(f('depTime'), l.depTime)) : ''}
            ${(r.доплатаРасчёт > 0 || договор(l, 'late_fee')) ? поле('За поздний выезд, ₹', число(f('lateFee'), r.доплата)) + (договор(l, 'late_fee') ? ссылка('calc', 'Вернуть по расчёту', `${i}|lateFee`) : '') + договорHtml(l, 'late_fee', `data-cmt="${i}|late_fee"`) : ''}
            ${l.extraBed ? поле('Доп. кровать, ₹ в сутки', число(f('extraBedPrice'), l.extraBedPrice)) : ''}
            ${ui.own.has(l.key) && !l.extraBed ? поле('Цена номера для него, ₹', число(f('roomPrice'), l.roomPrice)) + поле('Делим на', число(f('people'), l.people, 'w-20', 1)) + договорHtml(l, 'people', `data-cmt="${i}|people"`) : ''}</div>
        <div class="flex flex-wrap items-center gap-x-4"><label class="flex items-center gap-2 min-h-11 cursor-pointer"><input type="checkbox" class="checkbox" data-bed="${i}" ${l.extraBed ? 'checked' : ''}><span>Спит на доп. кровати</span></label>
            ${l.extraBed || ui.own.has(l.key) ? '' : ссылка('own', 'Другая цена номера для него', l.key)}</div>`}
        ${!считаемЕду(l) ? '' : `${всегда ? '' : `<div class="font-medium mt-3 mb-2 flex items-center gap-2">${I.food}<span>Питание</span><span class="ml-auto">${м(r.питание)}</span></div>`}
            ${p && неПитается(p) && !l.mealsOn ? `<div class="flex flex-wrap items-center gap-2"><span>В шахматке стоит «без питания».</span><button type="button" class="btn btn-sm h-10 bg-white" data-a="mealOn" data-v="${i}">Включить питание</button></div>` : сетка(String(i))}
            ${l.eater ? `<div class="-ml-3">${ссылка('editReq', 'Изменить числа, их увидит и кухня', l.meal_group_id)}</div>` : ''}`}
        <div class="flex flex-wrap items-end gap-3 mt-3">${считаемЕду(l) ? поле('Завтрак, ₹', число(f('bPrice'), l.bPrice, 'w-24', 10)) + поле('Обед, ₹', число(f('lPrice'), l.lPrice, 'w-24', 10)) : ''}
            ${поле('Дополнительно, ₹', число(f('extra'), l.extra || '', 'w-28', 10))}
            <label class="flex items-center gap-2 min-h-11 cursor-pointer"><input type="checkbox" class="checkbox" data-off="${i}" ${l.included ? '' : 'checked'}><span>Не начислять</span></label>
            ${l.included ? '' : поле('Почему', `<input type="text" class="input input-bordered w-full" ${f('excludeReason')} value="${e(l.excludeReason)}">`, 'flex-1 min-w-[180px]')}
            <button type="button" class="btn btn-ghost btn-sm h-10 ml-auto" data-a="freshP" data-v="${i}">${l.eater ? 'Как в заявке' : 'Как в шахматке'}</button></div></div>`}</div>`;
}
// «4 ночи × (₹ 3 500 ÷ 2 = ₹ 1 750) = ₹ 7 000» — откуда взялась сумма проживания
function формула(l, r) {
    if (!l.nights && !r.доплата) return '';
    const a = `${r.полные ? сут(r.суток) : ноч(l.nights)} × ${!l.extraBed && l.people > 1 ? `(${inr(l.roomPrice)} ÷ ${l.people} = ${inr(r.заНочь)})` : inr(r.заНочь)}`;
    return `${a}${r.доплата && !r.полные ? ` + ${inr(r.доплата)}` : ''} = ${inr(r.проживание)}`;
}
function номерHtml(g) {
    const открыт = ui.openR === g.k, l0 = g.lines[0], p = l0.place, z = безЦены(g);
    const сумма = list => list.reduce((a, l) => a + расчёт(l).итого, 0);
    const вГруппе = сумма(g.lines.filter(вСчётГруппы)), сам = g.lines.filter(l => l.selfPay && l.included), сумСам = сумма(сам), нет = g.lines.every(l => !l.included);
    const п = периодГруппы(g.lines), делят = g.lines.filter(l => !l.extraBed), л = делят[0] || l0;
    const сутки = !g.eat && g.lines.every(l => расчёт(l).полные), ночей = Math.max(днейМежду(п.from, п.to || п.from), 0);
    const разные = new Set(делят.map(l => `${l.roomPrice}|${l.people}`)).size > 1;
    const свояЦена = делят.some(l => (общие[типМест(l) <= 2 ? 'r2' : 'r4'] ?? l.roomPrice) !== l.roomPrice);
    const делитель = делят.some(l => договор(l, 'people'));
    const людей = g.lines.reduce((a, l) => a + (l.persons || 1), 0);
    return `<div class="rounded-xl border ${z ? 'border-amber-400' : 'border-base-300'} mb-2 bg-base-100"><div class="flex items-center">
        ${ui.selMode ? `<label class="pl-3 pr-1 min-h-12 flex items-center cursor-pointer"><input type="checkbox" class="checkbox" data-sel="${g.k}" ${ui.sel.has(g.k) ? 'checked' : ''} aria-label="${e(g.eat ? 'Только питание' : здание(p))}"></label>` : ''}
        <button type="button" class="flex-1 min-w-0 text-left flex items-center gap-3 p-3" data-a="openR" data-v="${g.k}" aria-expanded="${открыт}"><span class="flex-1 min-w-0">
            <span class="flex flex-wrap items-baseline gap-x-2"><b>${g.eat ? 'Только питание' : e(здание(p))}</b><span class="text-sm text-base-content/70">${g.eat ? текстПериода(п) : `<span>${местность(p.capacity, g.lines.find(l => l.roomType)?.roomType)}</span>, ${текстПериода(п)}, ${сутки ? сут(ночей + 1) : ноч(ночей)}`}</span></span>
            <span class="block text-sm truncate">${g.eat ? `<span>Живут не у нас,</span> ${чел(людей)}` : g.lines.map(l => `<span>${e(имя(l))}</span>`).join(', ')}</span>
            ${z ? '<span class="block text-sm font-medium text-amber-800">⚠ Нет цены номера</span>' : ''}
            ${сам.length ? `<span class="block text-sm text-base-content/70"><span>Платит сам</span>${вГруппе ? `: ${м(сумСам)}` : ''}</span>` : ''}</span>
            <b class="text-lg ${нет ? 'line-through opacity-50' : ''}">${м(нет ? сумма(g.lines) : вГруппе || сумСам)}</b>${открыт ? I.up : I.dn}</button></div>
        ${!открыт ? '' : `<div class="px-3 pb-3">${g.eat ? '' : `<div class="flex flex-wrap items-end gap-3 rounded-xl bg-base-200 p-3 mb-2">
            ${поле('Цена номера, ₹ в сутки', число(`data-room="${g.k}" data-k="price"`, л.roomPrice || '', 'w-32 text-lg font-semibold'))}${поле('Делим на', число(`data-room="${g.k}" data-k="div"`, л.people, 'w-20', 1))}
            <span class="min-h-11 flex items-center">${разные ? 'У людей в номере цена разная, она в их строках' : `<span><span>С человека</span> ${м(доля(л))} <span>в сутки</span></span>`}</span>
            ${свояЦена || делитель ? ссылка('roomCommon', 'Вернуть общую цену', g.k) : ''}${договорHtml(л, 'people', `data-rcmt="${g.k}"`)}</div>`}${g.lines.map(l => человекHtml(l)).join('')}</div>`}</div>`;
}
function выборHtml() {
    const все = комнатыОкна(), n = ui.sel.size;
    return `<div class="rounded-xl bg-base-200 p-3 mb-3"><div class="flex flex-wrap items-center gap-2"><b class="mr-auto"><span>Выбрано</span>: ${n}</b>
        <button type="button" class="btn btn-sm h-10 bg-white" data-a="selAll">${n === все.length ? 'Снять все' : 'Выбрать все'}</button><button type="button" class="btn btn-sm h-10 btn-ghost" data-a="selMode">Закончить</button></div>
        ${!n ? '<div class="text-sm mt-1">Отметьте номера, и здесь появятся цена, время, питание и кто платит.</div>' : `
        <div class="flex flex-wrap items-end gap-2 mt-3">${поле('Цена номера, ₹', число('id="grSelRoom"', '', 'w-28'))}${режим === 'people' ? поле('Завтрак, ₹', число('id="grSelB"', '', 'w-24', 10)) + поле('Обед, ₹', число('id="grSelL"', '', 'w-24', 10)) : ''}
            ${поле('Приезд', время('id="grSelArr"', ''))}${поле('Выезд', время('id="grSelDep"', ''))}<button type="button" class="btn btn-primary" data-a="bulkSet">Поставить</button></div>
        <div class="flex flex-wrap gap-2 mt-3">${[['self', 'Платят сами'], ['grp', 'Платит организатор'], ['off', 'Не начислять'], ['on', 'Начислять'], ['fresh', 'Как в шахматке']].map(([k, т]) => `<button type="button" class="btn btn-sm h-10 bg-white" data-a="bulk" data-v="${k}">${т}</button>`).join('')}</div>
        ${режим === 'people' ? `<div class="text-sm mt-3 mb-2">Питание выбранных</div>${сетка('sel')}` : ''}`}</div>`;
}
// Брони события, у которых мест в шахматке меньше, чем в брони: мест нет вовсе (удалены или
// бронь заведена без мест), кухня этих людей не считает, и начислить их нельзя (ВГ, 29.09)
function безМестHtml() {
    const б = bookings.filter(b => Number(b.placed) < Number(b.beds));
    return !б.length ? '' : `<div class="rounded-xl bg-amber-50 text-amber-900 p-3 mt-2"><div class="font-medium"><span>⚠ Есть бронь, а мест в шахматке не хватает:</span> ${б.reduce((a, b) => a + b.beds - b.placed, 0)}</div>
        <div class="text-sm">Этих людей не видит кухня, и начислить за них нельзя. Поставьте их в шахматку или отмените лишнюю бронь в «Бронированиях».</div>
        <ul class="text-sm list-disc ml-5 mt-1">${б.map(b => `<li>${e(b.name || 'Бронь')}, ${дата(b.check_in)}–${дата(b.check_out)}, <span>в брони</span> ${b.beds}, <span>в шахматке</span> ${b.placed}${именаБрони(b.notes).length ? ` (${e(именаБрони(b.notes).join(', '))})` : ''}</li>`).join('')}</ul></div>`;
}
function номераHtml() {
    const все = комнатыОкна(), z = все.filter(безЦены), q = ui.q.trim().toLowerCase();
    if (!ФИЛЬТРЫ[ui.flt] || (ui.flt !== 'all' && !все.some(ФИЛЬТРЫ[ui.flt][1]))) ui.flt = 'all';
    const вид = все.filter(g => ФИЛЬТРЫ[ui.flt][1](g) && (!q || `${g.eat ? '' : здание(g.lines[0].place)} ${g.lines.map(l => `${l.label} ${l.place?.booking_name || ''}`).join(' ')}`.toLowerCase().includes(q)));
    return блок(I.home, 'Номера и гости', ui.selMode || !все.length ? '' : ссылка('selMode', 'Изменить несколько'), `
        ${z.length ? `<div class="rounded-xl bg-amber-50 text-amber-900 p-3 mt-2" id="grZero"><div class="font-medium"><span>⚠ Нет цены:</span> ${z.map(g => e(здание(g.lines[0].place))).join(', ')}</div><div class="text-sm">Проживание посчитано по нулевой цене. Впишите цену или подтвердите, что за эти номера не берём.</div>
            <div class="flex flex-wrap items-center gap-2 mt-2">${число('id="grZeroPrice" placeholder="₹ в сутки"', '', 'w-36 bg-white')}<button type="button" class="btn btn-primary" data-a="zeroSet">Поставить всем</button><button type="button" class="btn bg-white" data-a="zeroOk">Не берём</button></div></div>` : ''}
        ${безМестHtml()}
        ${removed ? `<div class="text-sm rounded-xl bg-base-200 px-3 py-2 mt-2"><span>Мест, которых больше нет в шахматке:</span> ${removed}. <span>В новом расчёте их нет.</span></div>` : ''}
        ${все.length ? `<div class="flex flex-wrap items-center gap-2 my-3"><input type="search" class="input input-bordered w-full sm:w-56 h-11" placeholder="Имя или номер" id="grFind" value="${e(ui.q)}"><div class="flex flex-wrap gap-1">${Object.entries(ФИЛЬТРЫ).map(([k, [т, f]]) => {
            const n = все.filter(f).length;
            return (k !== 'all' && !n) || (k === 'noname' && n === все.length) ? '' : `<button type="button" class="btn btn-sm h-10 ${ui.flt === k ? 'btn-neutral' : 'btn-ghost'}" data-a="flt" data-v="${k}"><span>${т}</span> ${n}</button>`; }).join('')}</div></div>` : ''}
        ${ui.selMode ? выборHtml() : ''}${вид.map(номерHtml).join('') || `<div class="py-6 text-center">${все.length ? 'Никого не нашли' : 'В шахматке нет мест этого события'}</div>`}
        <div class="text-sm text-base-content/70 mt-3">${режим === 'request' ? 'Здесь только проживание. Питание всей группы, и тех, кто живёт не у нас, посчитано по заявке.' : режим === 'self' ? 'Здесь только проживание.' : 'Кто живёт не у нас, но ест с группой, собран в строке «Только питание». Чужие гостиницы не считаем.'}
            <a class="link" href="../placement/timeline.html" target="_blank">Добавить человека в шахматке</a></div>`);
}

// ---------- Низ и окно ----------
const всегоГруппы = () => { const s = итоги(); return round2(s.проживание + s.питание + s.доп); };
const изменилось = () => начислено === null || Math.abs(всегоГруппы() - начислено) > 0.009;
const неНачислено = () => dirty || draft || начислено === null;
// Остаток к оплате: карточка организатора + разница расчёта − аванс, который ещё на событии
function кОплате() {
    const cur = баланс?.currency || 'INR', курс = cur === 'INR' ? 1 : Number(FinParticipants.rates()[cur]) || 0;
    return round2(всегоГруппы() - (начислено || 0) + (Number(баланс?.net) || 0) * курс - авансНаСобытии());
}
function низHtml() {
    const s = итоги(), всего = всегоГруппы(), ост = кОплате(), сам = сами(), сумСам = round2(сам.reduce((a, l) => a + расчёт(l).итого, 0)), аванс = авансИтого();
    const прочее = round2(всего - аванс - ост), новое = неНачислено();
    // платить нечего (предоплата больше расчёта) — главной становится «Начислить» (ВГ, 31.12)
    const главная = 'btn-primary w-full md:w-auto order-first md:order-none';
    return `<div class="fin-foot"><div class="flex flex-wrap lg:flex-nowrap items-end justify-between gap-3"><div class="min-w-0 lg:flex-1">
        <div class="text-sm"><span>Проживание</span> ${м(s.проживание)}${режим === 'self' ? '' : `, <span>питание</span> ${м(s.питание)}`}${s.доп ? `, <span>дополнительно</span> ${м(s.доп)}` : ''}</div>
        <div class="text-2xl font-bold"><span>${ост < -0.009 ? 'Лишнее' : 'К оплате'}</span> ${м(Math.abs(ост))}</div>
        <div class="text-sm">${начислено !== null && изменилось() ? `<span>Было начислено</span> ${м(начислено)}, <span>станет</span> ${м(всего)}` : `<span>Всего</span> ${м(всего)}`}${аванс ? `, <span>предоплата</span> ${м(аванс)}` : ''}${прочее > 0.009 ? `, <span>оплачено</span> ${м(прочее)}` : прочее < -0.009 ? `, <span>другие начисления на его карточке</span> ${м(-прочее)}` : ''}${сам.length ? `. <span>Сами платят</span> ${м(сумСам)}` : ''}</div>
        ${dirty ? '<div class="text-sm font-medium text-amber-800">Есть несохранённые правки</div>' : draft ? '<div class="text-sm">Черновик сохранён, эти суммы ещё не начислены</div>' : ''}</div>
        <div class="flex flex-wrap gap-2 w-full lg:w-auto shrink-0">
            <button type="button" class="btn btn-ghost flex-1 md:flex-none" data-a="draft" title="Сохранить всё, что вписано, и вернуться позже. Организатору ничего не начислится">Черновик</button>
            ${новое ? `<button type="button" class="btn ${ост > 0.009 ? 'flex-1 md:flex-none' : главная}" data-a="charge">${начислено !== null ? 'Пересчитать' : ост > 0.009 ? 'Только начислить' : 'Начислить'}</button>` : ''}
            ${ост > 0.009 ? `<button type="button" class="btn ${главная}" data-a="payNow">${!новое && !авансНаСобытии() ? 'Принять оплату' : начислено !== null ? 'Пересчитать и принять оплату' : 'Начислить и принять оплату'}</button>` : ''}
            ${ост < -0.009 ? `<button type="button" class="btn ${новое ? 'flex-1 md:flex-none' : главная}" data-a="refund">${!новое ? 'Вернуть лишнее' : начислено !== null ? 'Пересчитать и вернуть лишнее' : 'Начислить и вернуть лишнее'}</button>` : ''}</div></div></div>`;
}
function окноHtml() {
    const людей = lines.filter(l => l.place).length, поЗаявке = режим === 'request' ? Math.max(0, ...lines.filter(l => l.eater).map(l => l.persons)) : 0;
    return `<div class="win-x"><button type="button" class="btn btn-square bg-base-100 border-base-300" data-a="close" aria-label="Закрыть">${I.x}</button></div>
        <div class="fin-top flex flex-wrap items-start justify-between gap-2" style="padding-right:4rem"><div><h2 class="text-xl font-bold" id="grTitle" tabindex="-1">${e(имяНаЯзыке(названия?.событие, ret.name))}</h2>
            <div class="text-sm text-base-content/70">${датаЯз(ret.start_date).replace(' г.', '')} – ${датаЯз(ret.end_date).replace(' г.', '')}, ${чел(людей)}${поЗаявке ? `, <span>по заявке до</span> ${чел(поЗаявке)}` : ''}, <span>${начислено !== null && !неНачислено() ? 'начислено' : draft ? 'черновик сохранён' : начислено !== null ? 'начислено, есть правки' : 'ещё не начислено'}</span></div></div>
            <div class="flex flex-wrap gap-2"><div class="join" role="group" aria-label="Язык">${Object.entries({ ru: 'Рус', en: 'Eng', hi: 'हिन्दी' }).map(([k, v]) => `<button type="button" class="btn btn-sm h-10 join-item ${язык === k ? 'btn-neutral' : ''}" data-gr-lang="${k}" aria-pressed="${язык === k}">${v}</button>`).join('')}</div>
            <button type="button" class="btn btn-sm h-10" data-a="sum">${I.doc}<span>${неНачислено() ? 'Предварительный расчёт' : 'Сводка'}</span></button></div></div>
        <div class="fin-mid">${плательщикHtml()}${ценыHtml()}${номераHtml()}</div>${низHtml()}`;
}
// Перерисовка: прокрутка, курсор и место в поле поиска остаются
function render() {
    const box = document.getElementById('grBox'), win = box?.parentElement;
    if (!box || !ret) return;
    const y = win.scrollTop, a = document.activeElement, внутри = box.contains(a);
    const приметы = внутри && ['data-a', 'data-v', 'data-f', 'data-k', 'data-p', 'data-room', 'data-who', 'data-off', 'data-bed', 'data-sel', 'data-cmt', 'data-rcmt', 'id']
        .filter(n => a.hasAttribute(n)).map(n => `[${n}="${CSS.escape(a.getAttribute(n))}"]`).join('');
    const pos = внутри && a.type === 'search' ? a.selectionStart : null;
    box.innerHTML = окноHtml();
    box.querySelector('[data-bail-slot]').append(залогУзел);
    if (document.getElementById('grNpName')) FinUtils.attachPersonSearch(document.getElementById('grNpName'), document.getElementById('grPayerId'));
    перевести(box);
    win.scrollTop = y;
    const el = приметы && box.querySelector(приметы);
    if (el) { el.focus({ preventScroll: true }); if (pos !== null) el.setSelectionRange(pos, pos); }
}
const показать = sel => setTimeout(() => document.querySelector(sel)?.scrollIntoView({ block: 'center' }), 0);

// ==================== СОХРАНЕНИЕ ====================
function готово() {
    const стоп = (т, sel) => { render(); Layout.showNotification(т, 'warning'); if (sel) показать(sel); return false; };
    const открыть = l => { ui.flt = 'all'; ui.q = ''; ui.openR = l.place?.room_id ? ключКомнаты(l) : 'eat'; ui.openP = l.key; };
    if (комнатыОкна().some(безЦены)) return стоп('Сначала решите, что делать с номерами без цены', '#grZero');
    if (режим === 'request' && !lines.some(l => l.eater)) { ui.price = true; return стоп('Выберите заявку на питание', '#grReq'); }
    const безПричины = lines.find(l => !l.included && !(l.excludeReason || '').trim());
    if (безПричины) { открыть(безПричины); return стоп(`Укажите, почему не начисляем: ${имя(безПричины)}`, `[data-a="openP"][data-v="${безПричины.key}"]`); }
    const безИмени = lines.find(l => (l.selfPay || l.key === payerKey) && !l.place?.vaishnava_id && !(l.label || '').trim());
    if (безИмени) { открыть(безИмени); return стоп('Впишите имя тому, кто платит сам или за группу: без имени карточку не завести', `[data-a="openP"][data-v="${безИмени.key}"]`); }
    if (!естьПлательщик()) { ui.pay = true; return стоп('Выберите, кто платит за группу', '#grNpName'); }
    return true;
}
// Договорённости записываются вместе с начислением: в черновике они только в листе
async function записатьДоговорённости() {
    for (const l of lines) for (const [k, п] of Object.entries(l.pend || {})) {
        const res = await FinUtils.rpc('fin_stay_agreement_set', п ? { resident_id: l.resident_id, field: k, calc_value: п.calc, value: п.value, comment: (п.comment || '').trim() || null }
            : { resident_id: l.resident_id, field: k, value: null });
        if (!res?.ok) { Layout.showNotification(res?.error?.message || 'Ошибка', 'error'); return false; }
        l.ag = res.result?.[l.resident_id] || {};
        delete l.pend[k];
    }
    return true;
}
async function save() {
    if (!готово() || !await записатьДоговорённости()) return null;
    const payload = { retreat_id: ret.id, lines: lines.map(toLine), prices: prices() };
    if (payerKey) payload.payer_resident_id = lines.find(l => l.key === payerKey).resident_id;
    else if (!payer && выбран.id) payload.payer_id = выбран.id;
    // достаточно имени: кто придёт платить за группу — не важно (ВГ, 02.10)
    else if (!payer) payload.new_person = { spiritual_name: выбран.name, phone: выбран.phone || '', email: выбран.email || '' };
    const res = await FinUtils.rpc('fin_group_save', payload);
    if (!res?.ok) { Layout.showNotification(res?.error?.message || 'Ошибка', 'error'); return null; }
    const r = res.result;
    Layout.showNotification((r.changed.length || r.self_pay ? 'Начислено' : 'Сохранено, суммы не изменились') + (r.self_pay ? `. Платят сами: ${r.self_pay}, на их карточках` : ''), 'success');
    dirty = false; draft = false;
    await FinParticipants.reload();
    return r;
}
async function начислить() {
    if (!await save()) return;
    await загрузить(true);
}
async function начислитьИПринять() {
    // аванс, пришедший после начисления, переносится на карточку организатора тем же пересчётом
    if (неНачислено() || авансНаСобытии()) { if (!await save()) return; await загрузить(true); }
    принятьОплату();
}
// Окно оплаты — то же, что у гостей: плательщик и, по желанию, те, кто платит сам
function принятьОплату() {
    if (баланс && баланс.system !== 'settlement_currency') {   // событие старой системы расчёта — прежняя форма
        закрытьОкно(); FinParticipants.openCardById(payer.id); return;
    }
    закрытьОкно();
    FinPay.open([payer.id], { событие: событие() });
}
const событие = () => ({ имя: ret.name, даты: `${датаГод(ret.start_date)} – ${датаГод(ret.end_date)}`,
    сами: сами().map(l => ({ id: l.selfPayer || l.place?.vaishnava_id, name: l.label })).filter(x => x.id),
    расчёт: () => open(), сводка: async () => { await подготовить(); openSummary(); } });
// Счёт организатора или того, кто платит сам: начислено, заплачено, вернуть лишнее (ВГ, 31.12)
async function счёт(id) { if (await подготовить()) await FinPay.open([id], { счёт: true, событие: событие() }); }
// Уехали раньше и т. п. (ВГ 29.12): лишнее отдаём плательщику группы возвратом по этому же событию
async function вернутьЛишнее() {
    if (неНачислено() || авансНаСобытии()) { if (!await save()) return; await загрузить(true); }
    await FinParticipants.refundFor(payer.id, async () => { await загрузить(true); render(); });
}
const закрытьОкно = () => document.getElementById('groupChargeModal').close();

// Черновик (ВГ, 02.10): правки по ходу переговоров — только в лист. На карточку, в шахматку
// и кухне ничего не уходит, это делает «Начислить»
async function saveDraft() {
    const res = await FinUtils.rpc('fin_group_save_draft', { retreat_id: ret.id, lines: lines.map(вЧерновик),
        prices: { ...prices(), ...(выбран ? { draft_payer: выбран } : {}) } });
    if (!res?.ok) { Layout.showNotification(res?.error?.message || 'Ошибка', 'error'); return; }
    dirty = false; draft = true;
    Layout.showNotification('Всё вписанное сохранено. Можно закрыть и продолжить позже, ничего не начислено', 'success');
    render();
    FinParticipants.reloadGroup?.();
}
// Строка черновика: то же, что уходит в начисление, + ещё не записанные договорённости и организатор
function вЧерновик(l) {
    const o = toLine(l);
    o.meals = l.meals;
    if (l.key === payerKey) o.org = true;
    if (l.pend && Object.keys(l.pend).length) o.pend = l.pend;
    if (l.selfPayer) o.self_payer_id = l.selfPayer;
    return o;
}

function toLine(l) {
    const r = расчёт(l);
    const o = {
        key: l.key, label: l.label || null, nights: l.nights, room_price: l.roomPrice, people: l.people,
        extra_bed: !!l.extraBed, extra_bed_price: l.extraBed ? l.extraBedPrice : null,
        night_price: r.заНочь, late_fee: r.доплата,
        breakfasts: r.завтраков, lunches: r.обедов, b_price: l.bPrice, l_price: l.lPrice, extra: Number(l.extra) || 0,
        meals: l.meals, persons: l.persons,
        included: l.included, exclude_reason: l.included ? null : (l.excludeReason || '').trim() || null,
        self_pay: !!l.selfPay
    };
    if (l.mealsOn && режим === 'people') o.has_meals = true;
    if (l.place && l.depTime !== l.depTimeSaved) o.departure_time = l.depTime || null;
    if (l.place && l.arrTime !== l.arrTimeSaved) o.arrival_time = l.arrTime || null;
    if (l.place) {
        Object.assign(o, { resident_id: l.resident_id, check_in: l.place.check_in, check_out: l.place.check_out });
        // питание по заявке или своё — в шахматку о приёмах ничего не уходит
        if (режим !== 'people') return o;
        // пропущенные приёмы → кухня (края проживания сервер отбросит: это ранний заезд / поздний выезд)
        const дни = new Map();
        for (const k of ['b', 'l']) for (const d of пропущено(l, k)) дни.set(d, { ...(дни.get(d) || { d, b: false, l: false }), [k]: true });
        o.skips = [...дни.values()];
        // края питания → шахматка, только если дни заезда/выезда есть в расчёте
        const first = l.meals[0], last = l.meals[l.meals.length - 1];
        if (first && first.d === l.place.check_in) o.early_checkin = !!first.b;
        if (last && last.d === l.place.check_out) o.late_checkout = !!last.l;
    } else {
        Object.assign(o, { meal_group_id: l.meal_group_id, check_in: l.eater.start_date, check_out: l.eater.end_date });
    }
    return o;
}

// ==================== СВОДКА ОРГАНИЗАТОРУ ====================
// Лист для организатора (ВГ, 02.10): договорные цены, проживание по типам номеров, питание,
// итог, аванс, к оплате; затем гости по номерам с именами. Русский / English / हिन्दी, печать на А4
const СЛОВА = {
    ru: { org: 'Организатор', rates: 'Договорные цены', perNight: 'сутки', breakfast: 'Завтрак', lunch: 'Обед', extraBed: 'Доп. кровать',
          stay: 'Проживание', rooms: 'Номеров', guests: 'Гостей', nights: 'Ночей', amount: 'Сумма', meals: 'Питание', count: 'Кол-во', price: 'Цена',
          breakfasts: 'Завтраки', lunches: 'Обеды', noB: 'без завтрака', noL: 'без обеда', noBL: 'без питания', people: n => `${n} чел.`,
          extra: 'Дополнительно', total: 'Итого', totalGroup: 'Итого за группу', self: 'Оплачивают самостоятельно (в сумму не входит)',
          advance: 'Предоплата', due: 'К оплате', other: 'Другие начисления', overpaid: 'Лишнее', paidFull: 'Оплачено полностью', charged: 'Начислено',
          paid: 'Оплачено', left: 'Осталось оплатить', currency: 'Валюта расчёта', rate: 'курс', notCharged: 'Не начисляем',
          byRoom: 'Гости по номерам', room: 'Номер', dates: 'Даты', noId: 'Гость (без документа)', mealsOnly: 'только питание',
          selfMark: 'платит сам', ashram: 'за счёт ШРСК', roomType: n => `${n}-местный номер`, inCur: 'В валюте расчёта',
          detail: 'Подробно по каждому гостю', byGuest: 'По каждому гостю', viewFull: 'Подробный', viewShort: 'Краткий', mealsByDay: 'Питание по дням', mealsDaily: 'Приёмы пищи по дням', date: 'Дата', guest: 'Гость', perNightShort: 'ноч.', B: 'З', L: 'О',
          legend: 'З — завтрак, О — обед; пусто — гостя в этот день нет, «–» — был, но не ел',
          bail: 'Залог', bailHeld: 'держим', bailApplied: 'зачтено в оплату', bailRetained: 'удержано', bailReturned: 'возвращено',
          prelim: 'Предварительный расчёт', prelimNote: 'Ещё не начислено, сумма может измениться' },
    en: { org: 'Organizer', rates: 'Agreed rates', perNight: 'night', breakfast: 'Breakfast', lunch: 'Lunch', extraBed: 'Extra bed',
          stay: 'Accommodation', rooms: 'Rooms', guests: 'Guests', nights: 'Nights', amount: 'Amount', meals: 'Meals', count: 'Count', price: 'Price',
          breakfasts: 'Breakfasts', lunches: 'Lunches', noB: 'no breakfast', noL: 'no lunch', noBL: 'no meals', people: n => `${n} guest${n === 1 ? '' : 's'}`,
          extra: 'Additional', total: 'Total', totalGroup: 'Group total', self: 'Paying individually (not included)',
          advance: 'Prepayment', due: 'Amount due', other: 'Other charges', overpaid: 'Overpaid', paidFull: 'Paid in full', charged: 'Charged',
          paid: 'Paid', left: 'Balance due', currency: 'Settlement currency', rate: 'rate', notCharged: 'Not charged',
          byRoom: 'Guests by room', room: 'Room', dates: 'Dates', noId: 'Guest (no ID provided)', mealsOnly: 'meals only',
          selfMark: 'pays individually', ashram: "at SRSK's expense",
          detail: 'Details by guest', byGuest: 'By guest', viewFull: 'Detailed', viewShort: 'Short', mealsByDay: 'Meals by day', mealsDaily: 'Meals per day', date: 'Date', guest: 'Guest', perNightShort: 'nights', B: 'B', L: 'L',
          legend: 'B — breakfast, L — lunch; blank — guest not here that day, “–” — here but no meals',
          roomType: n => ({ 1: 'Single room', 2: 'Double room', 3: 'Triple room', 4: 'Quad room' })[n] || `${n}-bed room`, inCur: 'In settlement currency',
          bail: 'Security deposit', bailHeld: 'held', bailApplied: 'applied to payment', bailRetained: 'retained', bailReturned: 'returned',
          prelim: 'Preliminary estimate', prelimNote: 'Not charged yet, the amount may change' },
    hi: { org: 'आयोजक', rates: 'तय दरें', perNight: 'रात', breakfast: 'नाश्ता', lunch: 'दोपहर का भोजन', extraBed: 'अतिरिक्त बिस्तर',
          stay: 'आवास', rooms: 'कमरे', guests: 'मेहमान', nights: 'रातें', amount: 'राशि', meals: 'भोजन', count: 'संख्या', price: 'दर',
          breakfasts: 'नाश्ते', lunches: 'दोपहर के भोजन', noB: 'नाश्ता नहीं', noL: 'दोपहर का भोजन नहीं', noBL: 'भोजन नहीं', people: n => `${n} मेहमान`,
          extra: 'अतिरिक्त', total: 'कुल', totalGroup: 'समूह का कुल', self: 'व्यक्तिगत भुगतान (कुल में शामिल नहीं)',
          advance: 'अग्रिम भुगतान', due: 'देय राशि', other: 'अन्य शुल्क', overpaid: 'अधिक भुगतान', paidFull: 'पूर्ण भुगतान हो गया', charged: 'प्रभारित',
          paid: 'भुगतान किया', left: 'शेष देय', currency: 'भुगतान मुद्रा', rate: 'दर', notCharged: 'शुल्क नहीं लिया गया',
          byRoom: 'कमरेवार मेहमान', room: 'कमरा', dates: 'तिथियाँ', noId: 'अतिथि (पहचान पत्र नहीं दिया)', mealsOnly: 'केवल भोजन',
          selfMark: 'स्वयं भुगतान', ashram: 'SRSK के खर्च पर', roomType: n => `${n} बिस्तर वाला कमरा`, inCur: 'भुगतान मुद्रा में',
          detail: 'हर अतिथि का विवरण', byGuest: 'प्रति अतिथि', viewFull: 'विस्तृत', viewShort: 'संक्षिप्त', mealsByDay: 'दिनवार भोजन', mealsDaily: 'प्रतिदिन भोजन', date: 'तिथि', guest: 'अतिथि', perNightShort: 'रातें', B: 'ना', L: 'भो',
          legend: 'ना — नाश्ता, भो — दोपहर का भोजन; खाली — उस दिन अतिथि नहीं, «–» — थे पर भोजन नहीं',
          bail: 'जमानत राशि', bailHeld: 'रखी है', bailApplied: 'भुगतान में समायोजित', bailRetained: 'रोकी गई', bailReturned: 'लौटाई गई',
          prelim: 'प्रारंभिक गणना', prelimNote: 'अभी शुल्क नहीं लगा, राशि बदल सकती है' }
};
const ЛОКАЛЬ = { ru: 'ru-RU', en: 'en-GB', hi: 'hi-IN' };
let язык = 'ru';
let вид = 'full';     // сводка: подробная (с сеткой по дням) или краткая — только деньги по людям (ВГ, 03.10)
let названия = null;   // событие и здания на трёх языках — для сводки

// Дни, когда кто-то из списка не ел, и сколько человек: {d, b, l} — число пропустивших
function пропуски(list) {
    const без = new Map();
    for (const l of list.filter(считаемЕду)) for (const f of l.base || l.fresh.meals) {
        const m = l.meals.find(x => x.d === f.d);
        const x = без.get(f.d) || { d: f.d, b: 0, l: 0 };
        if (f.b && !m?.b) x.b += приёмов(l, f, 'b');
        if (f.l && !m?.l) x.l += приёмов(l, f, 'l');
        без.set(f.d, x);
    }
    return [...без.values()].filter(x => x.b || x.l).sort((a, b) => a.d.localeCompare(b.d));
}

// Приёмы пищи группы по дням (ВГ, 03.10): сколько завтраков и обедов в каждый день —
// тот же счёт, что в итогах (место × приём, у записи «Разового питания» — × людей)
function приёмыПоДням(list) {
    const дни = new Map();
    for (const l of list) for (const m of еда(l)) {
        const x = дни.get(m.d) || { d: m.d, b: 0, l: 0 };
        x.b += приёмов(l, m, 'b');
        x.l += приёмов(l, m, 'l');
        дни.set(m.d, x);
    }
    return [...дни.values()].filter(x => x.b || x.l).sort((a, b) => a.d.localeCompare(b.d));
}

async function загрузитьНазвания() {
    if (названия?.ret === ret.id) return;
    const зд = [...new Set(lines.map(l => l.place?.building_id).filter(Boolean))];
    const [{ data: r }, { data: b }] = await Promise.all([
        Layout.db.from('retreats').select('name_ru, name_en, name_hi').eq('id', ret.id),
        зд.length ? Layout.db.from('buildings').select('id, name_ru, name_en, name_hi').in('id', зд) : Promise.resolve({ data: [] })
    ]);
    названия = { ret: ret.id, событие: r?.[0] || {}, здания: new Map((b || []).map(x => [x.id, x])) };
}

async function summaryData() {
    await загрузитьНазвания();
    const залог = FinBail.summary(await FinBail.load(ret.id));
    const группа = lines.filter(вСчётГруппы);
    // проживание по типам номеров: тип — по прайсу (3-местный = 2-местный + доп. кровать)
    const типы = new Map();
    for (const l of группа.filter(x => x.place?.room_id)) {
        const k = l.extraBed ? 'extra' : String(типМест(l));
        const t = типы.get(k) || { k, cap: l.extraBed ? null : типМест(l), номера: new Set(), гостей: 0, ночи: new Set(), сумма: 0, цены: new Set() };
        t.номера.add(l.place.room_id); t.гостей += 1; t.ночи.add(расчёт(l).суток); t.сумма += расчёт(l).проживание;
        t.цены.add(l.extraBed ? l.extraBedPrice : l.roomPrice);
        типы.set(k, t);
    }
    const s = итоги();
    // гости по номерам — все места события, с пометками «платит сам» и «не начисляем»
    const комнаты = [];
    for (const l of lines) {
        const k = ключКомнаты(l);
        let g = комнаты.find(x => x.k === k);
        if (!g) { g = { k, l0: l, люди: [], сумма: 0 }; комнаты.push(g); }
        g.люди.push(l);
        if (вСчётГруппы(l)) g.сумма += расчёт(l).итого;
    }
    await загрузитьБаланс();
    const bal = payer ? баланс : null;
    const cur = bal?.system === 'settlement_currency' ? bal.currency : 'INR';
    const rate = cur === 'INR' ? 1 : Number(FinParticipants.rates()[cur]) || null;
    const сум = k => Object.values(bal?.blocks || {}).reduce((a, b) => a + (Number(b[k]) || 0), 0);
    // оплачено — всё, что погасило карточку (и общими платежами), кроме перенесённого аванса:
    // иначе «Начислено − Аванс − Оплачено» не сходится с остатком
    const перенесено = round2(авансИтого() - авансНаСобытии());
    const перенесеноВал = cur === 'INR' ? перенесено : rate ? round2(перенесено / rate) : 0;
    return { типы: [...типы.values()].sort((a, b) => (a.cap ?? 99) - (b.cap ?? 99)), s, всего: round2(s.проживание + s.питание + s.доп),
             пропуски: пропуски(группа), поДням: приёмыПоДням(группа), комнаты,
             исключены: lines.filter(l => !l.included), сам: сами(),
             bal, cur, rate, начислено: сум('charged'), оплачено: Math.max(round2(сум('charged') - (Number(bal?.net) || 0) - перенесеноВал), 0),
             остаток: Number(bal?.net) || 0, аванс: авансИтого(), авансНаСобытии: авансНаСобытии(), цены: prices(), залог };
}

// Аванс события — в ₹. Перенесённый уже в остатке карточки; вычитаем только тот, что ещё на событии
const вВалюте = (d, inrSum) => d.cur === 'INR' ? inrSum : d.rate ? round2(inrSum / d.rate) : 0;
const остаток = d => round2(d.остаток - вВалюте(d, d.авансНаСобытии));

// Залог одной строкой: «Залог 20 000 ₹: зачтено в оплату 15 000 ₹, …, держим 3 000 ₹» (887)
function строкиЗалога(d) {
    const T = СЛОВА[язык];
    return Object.entries(d.залог || {}).map(([c, s]) => {
        const всего = round2(s.held + s.applied + s.retained + s.returned);
        const части = [[T.bailApplied, s.applied], [T.bailRetained, s.retained], [T.bailReturned, s.returned], [T.bailHeld, s.held]]
            .filter(([, v]) => v > 0.004).map(([k, v]) => `${k} ${деньги(v, c)}`);
        return [`${T.bail} ${деньги(всего, c)}`, части.join(', ')];
    });
}

// Деньги и даты на языке сводки: по-русски как везде, en/hi — индийская запись (₹2,15,000)
const деньги = (v, cur = 'INR') => язык === 'ru' || cur !== 'INR' ? FinUtils.fmtMoney(v, cur)
    : '₹' + Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const деньНед = s => DateUtils.parseDate(s).toLocaleDateString(ЛОКАЛЬ[язык], { day: 'numeric', month: 'short', weekday: 'short' });
const датаЯз = s => DateUtils.parseDate(s).toLocaleDateString(ЛОКАЛЬ[язык], { day: 'numeric', month: 'short', year: 'numeric' });
const имяНаЯзыке = (o, ru) => (язык !== 'ru' && o?.['name_' + язык]) || ru;
function имяКомнаты(l) {
    const T = СЛОВА[язык], p = l.place;
    if (p?.room_id) return `${имяНаЯзыке(названия.здания.get(p.building_id), p.building || '')} №${p.room || '—'}`;
    return p ? `${p.booking_name || T.mealsOnly}` : (l.label || T.mealsOnly);
}
const имяГостя = l => l.label || (l.eater ? СЛОВА[язык].people(l.persons) : СЛОВА[язык].noId);

// ==================== ЯЗЫК ОКНА ====================
// Окно начисления — тоже на трёх языках, чтобы показать группе по месту (ВГ, 03.10).
// Разметка пишется по-русски; после отрисовки текст, подсказки и плейсхолдеры
// переводятся по словарю. Исходник узла запоминается — обратно на русский без перерисовки.
// Имена гостей и причины — в полях ввода, их не трогаем
const ОКНО = {
    'Кто платит': ['Who pays', 'भुगतान कौन करेगा'], 'Сменить': ['Change', 'बदलें'], 'Без имени': ['No name', 'बिना नाम'],
    'Живёт с группой.': ['Stays with the group.', 'समूह के साथ ठहरे हैं।'], 'Живёт отдельно.': ['Stays elsewhere.', 'अलग ठहरे हैं।'],
    'Платит за': ['Pays for', 'भुगतान करते हैं:'], 'и питание по заявке': ['and the meal request', 'और अनुरोध का भोजन'],
    'Выберите того, кто платит за всю группу. Расчёт можно сделать и без него.': ['Choose who pays for the whole group. You can calculate without it too.', 'चुनें कि पूरे समूह का भुगतान कौन करेगा। गणना इसके बिना भी हो सकती है।'],
    'Кто-то из группы': ['Someone from the group', 'समूह में से कोई'], 'Выберите имя': ['Choose a name', 'नाम चुनें'], 'Или живёт отдельно': ['Or stays elsewhere', 'या अलग ठहरे हैं'],
    'Имя: найдём карточку или заведём': ['Name: we find or create a card', 'नाम: कार्ड खोजेंगे या बनाएँगे'], 'Телефон, необязательно': ['Phone, optional', 'फ़ोन, वैकल्पिक'], 'Почта, необязательно': ['Email, optional', 'ईमेल, वैकल्पिक'],
    'Отмена': ['Cancel', 'रद्द करें'], 'Выбрать': ['Choose', 'चुनें'], 'Предоплата': ['Prepayment', 'अग्रिम भुगतान'], 'предоплата': ['prepayment', 'अग्रिम भुगतान'],
    'Цены и питание': ['Prices and meals', 'दरें और भोजन'], 'Изменить': ['Change', 'बदलें'], 'Свернуть': ['Collapse', 'समेटें'],
    '2-местный': ['double room', '2 बिस्तर का कमरा'], '4-местный': ['quad room', '4 बिस्तर का कमरा'], 'питаются сами': ['own meals', 'भोजन स्वयं'],
    'завтрак': ['breakfast', 'नाश्ता'], 'обед': ['lunch', 'दोपहर का भोजन'], 'питание по заявке': ['meals by request', 'अनुरोध के अनुसार भोजन'], 'приезд': ['arrival', 'आगमन'], 'выезд': ['departure', 'प्रस्थान'],
    '2-местный, ₹ в сутки': ['Double, ₹ per night', '2 बिस्तर, ₹ प्रति रात'], '4-местный, ₹ в сутки': ['Quad, ₹ per night', '4 बिस्तर, ₹ प्रति रात'], 'Доп. кровать, ₹ в сутки': ['Extra bed, ₹ per night', 'अतिरिक्त बिस्तर, ₹ प्रति रात'],
    'Завтрак, ₹': ['Breakfast, ₹', 'नाश्ता, ₹'], 'Обед, ₹': ['Lunch, ₹', 'दोपहर का भोजन, ₹'],
    'Цена поставлена отдельно:': ['Priced separately:', 'अलग दर:'], 'номеров': ['rooms', 'कमरे'], 'доп. кроватей': ['extra beds', 'अतिरिक्त बिस्तर'], 'питание': ['meals', 'भोजन'],
    'Общая их не меняет.': ['The common price does not change them.', 'सामान्य दर इन्हें नहीं बदलती।'], 'Поставить общую всем': ['Set the common price for all', 'सबके लिए सामान्य दर'],
    'Приезд': ['Arrival', 'आगमन'], 'Выезд': ['Departure', 'प्रस्थान'], 'Не брать доплату за поздний выезд, если уехали до 19:00': ['No late departure charge if they left before 19:00', '19:00 से पहले प्रस्थान का शुल्क नहीं'],
    'Время общее для тех, кто приезжает и уезжает в эти дни.': ['The time applies to those arriving and leaving on these days.', 'समय इन दिनों आने और जाने वालों के लिए है।'],
    'Своё время:': ['Own time:', 'अपना समय:'], 'общее его не меняет.': ['the common time does not change it.', 'सामान्य समय इसे नहीं बदलता।'],
    'Питание': ['Meals', 'भोजन'], 'Питание группы': ['Group meals', 'समूह का भोजन'], 'По людям в шахматке': ['By people in the room chart', 'चार्ट के लोगों के अनुसार'], 'По заявке': ['By request', 'अनुरोध के अनुसार'], 'Питаются сами': ['Own meals', 'भोजन स्वयं'],
    'Выбор общий с карточкой ретрита: поменяете здесь, поменяется и там.': ['Shared with the event card: a change here changes it there.', 'कार्यक्रम कार्ड के साथ साझा: यहाँ बदलने पर वहाँ भी बदलेगा।'],
    'Группа питается сама, питание не начисляем.': ['The group arranges its own meals, nothing is charged.', 'समूह अपने भोजन का प्रबंध स्वयं करता है, शुल्क नहीं।'],
    'Завтраков': ['Breakfasts', 'नाश्ते'], 'обедов': ['lunches', 'दोपहर के भोजन'], 'Завтрак': ['Breakfast', 'नाश्ता'], 'Обед': ['Lunch', 'दोपहर का भोजन'], 'нет': ['none', 'नहीं'],
    '⚠ Кухня считает людей дважды': ['⚠ The kitchen counts people twice', '⚠ रसोई लोगों को दो बार गिन रही है'], 'В шахматке питание стоит ещё у': ['Meals are still on in the room chart for', 'चार्ट में भोजन अभी चालू है:'],
    'В счёт группы оно не входит, но кухня готовит и на них, и по заявке.': ['Not in the group bill, but the kitchen cooks for them and for the request.', 'समूह के बिल में नहीं, पर रसोई इनके लिए और अनुरोध के लिए दोनों पकाती है।'],
    'Снять питание в шахматке': ['Turn meals off in the room chart', 'चार्ट में भोजन बंद करें'],
    '⚠ Заявка не выбрана': ['⚠ No request chosen', '⚠ अनुरोध नहीं चुना गया'], 'Выберите заявку на эти даты или создайте новую.': ['Choose a request for these dates or create one.', 'इन तिथियों का अनुरोध चुनें या नया बनाएँ।'],
    'Заявок на эти даты нет. Создайте новую, числа по дням увидит и кухня.': ['No requests for these dates. Create one, the kitchen will see the daily numbers too.', 'इन तिथियों का कोई अनुरोध नहीं। नया बनाएँ, रसोई भी दैनिक संख्या देखेगी।'],
    'Создать заявку': ['Create a request', 'अनुरोध बनाएँ'], 'Ещё одна заявка': ['Another request', 'एक और अनुरोध'], 'до': ['up to', 'अधिकतम'], 'Заявка на питание': ['Meal request', 'भोजन अनुरोध'],
    'Числа взяты из заявки, по людям питание не считаем. Нажмите на завтрак или обед, если за него не берём.': ['Numbers come from the request, not from individual guests. Tap a breakfast or lunch if it is not charged.', 'संख्याएँ अनुरोध से हैं, लोगों से नहीं। जिसका शुल्क नहीं लेना, उस नाश्ते या भोजन पर दबाएँ।'],
    'Без питания в шахматке:': ['Without meals in the room chart:', 'चार्ट में बिना भोजन:'], 'Включить всем': ['Turn on for all', 'सबके लिए चालू करें'],
    'В ней должны быть только те, кто живёт не у нас.': ['It should include only those who stay elsewhere.', 'इसमें केवल वे हों जो कहीं और ठहरे हैं।'],
    'Нажмите на завтрак или обед, если вся группа его пропустила. Отдельного человека отметьте в его строке.': ['Tap a breakfast or lunch if the whole group missed it. Mark one person in their own row.', 'यदि पूरे समूह ने नाश्ता या भोजन छोड़ा, तो उस पर दबाएँ। एक व्यक्ति को उसकी पंक्ति में चिह्नित करें।'],
    'Дней с питанием нет.': ['No days with meals.', 'भोजन के दिन नहीं हैं।'], 'Свернуть дни': ['Hide days', 'दिन छिपाएँ'],
    'Скрыть': ['Hide', 'छिपाएँ'], 'Курс и возврат к шахматке': ['Exchange rate and reset to room chart', 'विनिमय दर और चार्ट पर लौटना'], 'Курс для этой группы. Пока его не меняли, действует общий.': ['Rate for this group. Until changed, the general one applies.', 'इस समूह की दर। बदलने तक सामान्य दर लागू।'],
    'не задан': ['not set', 'तय नहीं'], 'свой': ['own', 'अपनी'], 'общий': ['general', 'सामान्य'], 'Сохранить курс': ['Save rate', 'दर सहेजें'], 'Вернуть ночи, время и питание как в шахматке': ['Reset nights, times and meals to the room chart', 'रातें, समय और भोजन चार्ट के अनुसार लौटाएँ'],
    'Все': ['All', 'सभी'], 'Проверить': ['To check', 'जाँचें'], 'Платят сами': ['Pay themselves', 'स्वयं भुगतान'], 'Не начисляем': ['Not charged', 'शुल्क नहीं'], 'Не начисляем:': ['Not charged:', 'शुल्क नहीं:'],
    'О чём договорились, необязательно': ['What was agreed, optional', 'क्या तय हुआ, वैकल्पिक'], 'По расчёту': ['By calculation', 'गणना के अनुसार'], 'Платит сам': ['Pays individually', 'स्वयं भुगतान'], 'Платит за группу': ['Pays for the group', 'समूह का भुगतान करते हैं'],
    'Доп. кровать': ['Extra bed', 'अतिरिक्त बिस्तर'], 'Поздний выезд': ['Late departure', 'देर से प्रस्थान'], 'Питание включим и в шахматке': ['Meals will be turned on in the room chart too', 'भोजन चार्ट में भी चालू होगा'], 'Без питания': ['No meals', 'बिना भोजन'],
    'Даты в шахматке изменились, пересчитано': ['Dates in the room chart changed, recalculated', 'चार्ट में तिथियाँ बदलीं, दोबारा गिना गया'],
    'Суток': ['Days', 'दिन'], 'Ночей': ['Nights', 'रातें'], 'Имя': ['Name', 'नाम'], 'Организатор, вместе со всеми': ['Organizer, with everyone', 'आयोजक, सबके साथ'], 'Он платит за группу': ['Pays for the group', 'समूह का भुगतान करते हैं'],
    'Проживание': ['Accommodation', 'आवास'], 'За поздний выезд, ₹': ['Late departure, ₹', 'देर से प्रस्थान, ₹'], 'Вернуть по расчёту': ['Reset to calculated', 'गणना पर लौटाएँ'], 'Цена номера для него, ₹': ['Room price for this guest, ₹', 'इनके लिए कमरे की दर, ₹'], 'Делим на': ['Split by', 'कितनों में बाँटें'],
    'Спит на доп. кровати': ['Sleeps on the extra bed', 'अतिरिक्त बिस्तर पर सोते हैं'], 'Другая цена номера для него': ['Different room price for this guest', 'इनके लिए अलग दर'],
    'В шахматке стоит «без питания».': ['The room chart says “no meals”.', 'चार्ट में «बिना भोजन» है।'], 'Включить питание': ['Turn meals on', 'भोजन चालू करें'], 'Изменить числа, их увидит и кухня': ['Change numbers, the kitchen will see them', 'संख्या बदलें, रसोई भी देखेगी'],
    'Дополнительно, ₹': ['Additional, ₹', 'अतिरिक्त, ₹'], 'Не начислять': ['Do not charge', 'शुल्क न लगाएँ'], 'Почему': ['Why', 'क्यों'], 'Как в заявке': ['As in the request', 'अनुरोध के अनुसार'], 'Как в шахматке': ['As in the room chart', 'चार्ट के अनुसार'],
    'Только питание': ['Meals only', 'केवल भोजन'], 'Живут не у нас,': ['Stay elsewhere,', 'कहीं और ठहरे हैं,'], '⚠ Нет цены номера': ['⚠ No room price', '⚠ कमरे की दर नहीं'], 'Цена номера, ₹ в сутки': ['Room price, ₹ per night', 'कमरे की दर, ₹ प्रति रात'],
    'У людей в номере цена разная, она в их строках': ['Guests in this room have different prices, see their rows', 'इस कमरे में दरें अलग हैं, उनकी पंक्तियाँ देखें'], 'С человека': ['Per person', 'प्रति व्यक्ति'], 'в сутки': ['per night', 'प्रति रात'], 'Вернуть общую цену': ['Reset to the common price', 'सामान्य दर पर लौटाएँ'],
    'Выбрано': ['Selected', 'चुने गए'], 'Снять все': ['Clear all', 'सब हटाएँ'], 'Выбрать все': ['Select all', 'सब चुनें'], 'Закончить': ['Done', 'समाप्त'], 'Отметьте номера, и здесь появятся цена, время, питание и кто платит.': ['Tick rooms to change price, time, meals and who pays.', 'कमरे चुनें, यहाँ दर, समय, भोजन और भुगतानकर्ता दिखेंगे।'],
    'Цена номера, ₹': ['Room price, ₹', 'कमरे की दर, ₹'], 'Поставить': ['Set', 'लगाएँ'], 'Платит организатор': ['Organizer pays', 'आयोजक भुगतान करेंगे'], 'Начислять': ['Charge', 'शुल्क लगाएँ'], 'Питание выбранных': ['Meals of the selected', 'चुने हुओं का भोजन'],
    '⚠ Есть бронь, а мест в шахматке не хватает:': ['⚠ Booked, but places are missing in the room chart:', '⚠ बुकिंग है, पर चार्ट में स्थान कम हैं:'],
    'Этих людей не видит кухня, и начислить за них нельзя. Поставьте их в шахматку или отмените лишнюю бронь в «Бронированиях».': ['The kitchen does not see these people and they cannot be charged. Put them in the room chart or cancel the extra booking in “Bookings”.', 'रसोई इन्हें नहीं देखती और शुल्क नहीं लग सकता। इन्हें चार्ट में रखें या «बुकिंग» में अतिरिक्त बुकिंग रद्द करें।'],
    'Бронь': ['Booking', 'बुकिंग'], 'в брони': ['booked', 'बुकिंग में'], 'в шахматке': ['in the chart', 'चार्ट में'],
    'Номера и гости': ['Rooms and guests', 'कमरे और मेहमान'], 'Изменить несколько': ['Change several', 'कई बदलें'], '⚠ Нет цены:': ['⚠ No price:', '⚠ दर नहीं:'],
    'Проживание посчитано по нулевой цене. Впишите цену или подтвердите, что за эти номера не берём.': ['Accommodation is counted at zero. Enter a price or confirm these rooms are free.', 'आवास शून्य दर पर गिना गया है। दर लिखें या पुष्टि करें कि इन कमरों का शुल्क नहीं।'],
    '₹ в сутки': ['₹ per night', '₹ प्रति रात'], 'Поставить всем': ['Set for all', 'सब पर लगाएँ'], 'Не берём': ['No charge', 'शुल्क नहीं'], 'Мест, которых больше нет в шахматке:': ['Places no longer in the room chart:', 'चार्ट में अब नहीं रहे स्थान:'], 'В новом расчёте их нет.': ['Not in the new calculation.', 'नई गणना में नहीं हैं।'],
    'Имя или номер': ['Name or room', 'नाम या कमरा'], 'Никого не нашли': ['Nobody found', 'कोई नहीं मिला'], 'В шахматке нет мест этого события': ['No places for this event in the room chart', 'चार्ट में इस कार्यक्रम के स्थान नहीं हैं'],
    'Здесь только проживание. Питание всей группы, и тех, кто живёт не у нас, посчитано по заявке.': ['Accommodation only. Meals of the whole group, including those staying elsewhere, are counted by the request.', 'यहाँ केवल आवास है। पूरे समूह का भोजन, कहीं और ठहरे लोगों सहित, अनुरोध के अनुसार गिना गया है।'], 'Здесь только проживание.': ['Accommodation only.', 'यहाँ केवल आवास है।'],
    'Кто живёт не у нас, но ест с группой, собран в строке «Только питание». Чужие гостиницы не считаем.': ['Those who stay elsewhere but eat with the group are under “Meals only”. Other hotels are not charged.', 'जो कहीं और ठहरे हैं पर समूह के साथ खाते हैं, वे «केवल भोजन» में हैं। दूसरे होटल नहीं गिनते।'], 'Добавить человека в шахматке': ['Add a person in the room chart', 'चार्ट में व्यक्ति जोड़ें'],
    'Начислить': ['Charge', 'शुल्क लगाएँ'], 'Начислить и вернуть лишнее': ['Charge and refund the excess', 'शुल्क लगाएँ और अतिरिक्त राशि लौटाएँ'],
    'Вернуть лишнее': ['Refund the excess', 'अतिरिक्त राशि लौटाएँ'], 'Пересчитать и вернуть лишнее': ['Recalculate and refund the excess', 'पुनर्गणना करें और अतिरिक्त राशि लौटाएँ'],
    'дополнительно': ['additional', 'अतिरिक्त'], 'Лишнее': ['Overpaid', 'अधिक भुगतान'], 'К оплате': ['Amount due', 'देय राशि'], 'Было начислено': ['Was charged', 'पहले शुल्क'], 'станет': ['will be', 'अब होगा'], 'Всего': ['Total', 'कुल'], 'оплачено': ['paid', 'भुगतान किया'],
    'другие начисления на его карточке': ['other charges on their card', 'उनके कार्ड पर अन्य शुल्क'], 'Сами платят': ['Paying themselves', 'स्वयं भुगतान'], 'Есть несохранённые правки': ['Unsaved changes', 'असहेजे बदलाव'], 'Черновик сохранён, эти суммы ещё не начислены': ['Draft saved, these amounts are not charged yet', 'मसौदा सहेजा गया, ये राशियाँ अभी नहीं लगीं'],
    'Черновик': ['Draft', 'मसौदा'], 'Сохранить всё, что вписано, и вернуться позже. Организатору ничего не начислится': ['Save everything and return later. Nothing is charged to the organizer', 'सब सहेजें और बाद में लौटें। आयोजक पर शुल्क नहीं लगेगा'],
    'Пересчитать': ['Recalculate', 'दोबारा गणना'], 'Только начислить': ['Charge only', 'केवल शुल्क लगाएँ'], 'Принять оплату': ['Take payment', 'भुगतान लें'], 'Пересчитать и принять оплату': ['Recalculate and take payment', 'दोबारा गणना कर भुगतान लें'], 'Начислить и принять оплату': ['Charge and take payment', 'शुल्क लगाकर भुगतान लें'],
    'Закрыть': ['Close', 'बंद करें'], 'Язык': ['Language', 'भाषा'], 'по заявке до': ['by request up to', 'अनुरोध से अधिकतम'], 'начислено': ['charged', 'शुल्क लगा'], 'черновик сохранён': ['draft saved', 'मसौदा सहेजा गया'], 'начислено, есть правки': ['charged, with changes', 'शुल्क लगा, बदलाव हैं'], 'ещё не начислено': ['not charged yet', 'अभी शुल्क नहीं लगा'],
    'Предварительный расчёт': ['Preliminary estimate', 'प्रारंभिक गणना'], 'Сводка': ['Summary', 'सारांश'],
    'Залог': ['Deposit', 'जमानत राशि'], 'держим': ['held', 'रखी है'], 'весь залог разобран': ['the whole deposit is settled', 'पूरी जमानत निपटाई गई'], 'Зачесть в оплату': ['Apply to payment', 'भुगतान में जोड़ें'], 'Удержать': ['Retain', 'रोकें'], 'Вернуть': ['Return', 'लौटाएँ'], 'Сначала назначьте организатора': ['Choose the organizer first', 'पहले आयोजक चुनें'],
    'Залог — не доход: держим до конца мероприятия, потом зачитываем в оплату, удерживаем за ущерб или возвращаем': ['A deposit is not income: held until the event ends, then applied to payment, retained for damage or returned', 'जमानत आय नहीं है: कार्यक्रम के अंत तक रखते हैं, फिर भुगतान में जोड़ते, क्षति हेतु रोकते या लौटाते हैं'],
};
// Строки с числами и именами — по шаблонам; замены внутри строки (длинные — первыми)
const ОКНО_ШАБЛОНЫ = [
    [/^Показать по дням, (\d+) дн\.$/, ['Show by day, $1 days', 'दिनवार दिखाएँ, $1 दिन']],
    [/^(\d+)-местный \+ доп\. кровать$/, ['$1-bed + extra bed', '$1 बिस्तर + अतिरिक्त बिस्तर']],
    [/^(\d+)-местный$/, ['$1-bed', '$1 बिस्तर']],
    [/^Кроме людей в шахматке посчитана и заявка на питание: (.*)\.$/, ['Besides people in the chart, a meal request is counted: $1.', 'चार्ट के लोगों के अलावा भोजन अनुरोध भी गिना गया: $1।']],
    [/^Договорились/, ['Agreed', 'तय हुआ']],
];

// '· питание' / 'Курс:' / '(общий)' — знаки по краям не мешают словарю
function перевод(ru) {
    if (язык === 'ru') return ru;
    const i = язык === 'en' ? 0 : 1;
    const цел = ОКНО[ru.trim().replace(/\s+/g, ' ')];
    if (цел) return ru.replace(/\S[\s\S]*\S|\S/, цел[i]);
    const m = ru.match(/^(\s*[·(]?\s*)([\s\S]*?)(\s*[:)·]?\s*)$/);
    const ядро = m[2].replace(/\s+/g, ' ');
    if (ОКНО[ядро]) return m[1] + ОКНО[ядро][i] + m[3];
    if (ret && ядро === ret.name) return m[1] + имяНаЯзыке(названия?.событие, ret.name) + m[3];
    const [, до, текст, после] = ru.match(/^(\s*)([\s\S]*?)(\s*)$/);
    let out = текст.replace(/\s+/g, ' '), было = out;
    for (const [re, t] of ОКНО_ШАБЛОНЫ) out = out.replace(re, t[i]);
    if (ret && out.includes(ret.name)) out = out.split(ret.name).join(имяНаЯзыке(названия?.событие, ret.name));
    return out === было ? ru : до + out + после;
}

const исходныйТекст = new WeakMap();   // узел → русский текст
const исходныеАтриб = new WeakMap();   // элемент → {title, placeholder} по-русски
function перевести(root) {
    if (!root) return;
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
        if (!n.nodeValue.trim() || n.parentElement.closest('#grTitle, option[value^="r:"], style, script')) continue;
        if (!исходныйТекст.has(n)) исходныйТекст.set(n, n.nodeValue);
        const t = перевод(исходныйТекст.get(n));
        if (n.nodeValue !== t) n.nodeValue = t;
    }
    for (const el of root.querySelectorAll('[aria-label]')) el.setAttribute('aria-label', перевод(el.getAttribute('aria-label')));
    for (const el of root.querySelectorAll('[title], [placeholder]')) {
        if (!исходныеАтриб.has(el)) исходныеАтриб.set(el, { title: el.getAttribute('title'), placeholder: el.getAttribute('placeholder') });
        const a = исходныеАтриб.get(el);
        if (a.title) el.setAttribute('title', перевод(a.title));
        if (a.placeholder) el.setAttribute('placeholder', перевод(a.placeholder));
    }
}

const причина = r => [ПРИЧИНА, ПРЕЖНЯЯ_ПРИЧИНА].includes((r || '').trim()) ? СЛОВА[язык].ashram : r || '';

function summaryHtml(d) {
    const T = СЛОВА[язык], m = v => деньги(v, d.cur);
    const R = 'class="r"';
    const пр = x => x.b && x.b === x.l ? `${T.noBL}: ${T.people(x.b)}`
        : [x.b ? `${T.noB}: ${T.people(x.b)}` : '', x.l ? `${T.noL}: ${T.people(x.l)}` : ''].filter(Boolean).join(', ');
    const ставки = [
        ...[['r2', 2], ['r4', 4]].filter(([k]) => d.цены[k]).map(([k, n]) => [T.roomType(n), `${деньги(d.цены[k])} / ${T.perNight}`]),
        ...(d.цены.b ? [[T.breakfast, деньги(d.цены.b)]] : []), ...(d.цены.l ? [[T.lunch, деньги(d.цены.l)]] : [])
    ];
    const строкиИтога = [];
    строкиИтога.push([`<b>${d.сам.length ? T.totalGroup : T.total}</b>`, `<b>${деньги(d.всего)}</b>`]);
    if (d.сам.length) строкиИтога.push([`<span class="mute">${T.self}: ${e(d.сам.map(l => `${имяГостя(l)} ${деньги(расчёт(l).итого)}`).join(', '))}</span>`, '']);
    if (d.cur !== 'INR') строкиИтога.push([`${T.currency}: ${d.cur}${d.rate ? `, ${T.rate} 1 ${FinUtils.symbol(d.cur)} = ${d.rate.toLocaleString(ЛОКАЛЬ[язык], { maximumFractionDigits: 4 })} ₹` : ''}`, d.rate ? m(round2(d.всего / d.rate)) : '—']);
    if (d.bal && !неНачислено()) {
        строкиИтога.push([T.charged, m(d.начислено)]);
        if (d.аванс) строкиИтога.push([T.advance, '− ' + m(вВалюте(d, d.аванс))]);
        if (d.оплачено) строкиИтога.push([T.paid, '− ' + m(d.оплачено)]);
        const o = остаток(d);
        строкиИтога.push([`<b>${o > 0 ? T.left : o < 0 ? T.overpaid : T.paidFull}</b>`, `<b>${o ? m(Math.abs(o)) : ''}</b>`]);
    } else if (d.аванс || Math.abs(d.всего - кОплате()) > 0.009) {
        const o = кОплате(), иное = round2(d.всего - d.аванс - o);
        if (d.аванс) строкиИтога.push([T.advance, '− ' + деньги(d.аванс)]);
        if (Math.abs(иное) > 0.009) строкиИтога.push(иное > 0 ? [T.paid, '− ' + деньги(иное)] : [T.other, деньги(-иное)]);
        строкиИтога.push([`<b>${o > 0 ? T.due : o < 0 ? T.overpaid : T.paidFull}</b>`, `<b>${o ? деньги(Math.abs(o)) : ''}</b>`]);
    }
    const событие = имяНаЯзыке(названия.событие, ret.name);
    return `<div class="sheet">
        ${неНачислено() ? `<div class="prelim"><b>${T.prelim}.</b> ${T.prelimNote}</div>` : ''}<h2>${e(событие)}</h2>
        <div class="mute">${датаЯз(ret.start_date)} – ${датаЯз(ret.end_date)}${имяПлательщика() ? ` · ${T.org}: ${e(имяПлательщика())}` : ''}</div>
        ${ставки.length ? `<h3>${T.rates}</h3><table class="t narrow">${ставки.map(([a, b]) => `<tr><td>${a}</td><td ${R}>${b}</td></tr>`).join('')}</table>` : ''}
        ${d.типы.length ? `<h3>${T.stay}</h3><table class="t">
            <tr><th></th><th ${R}>${T.rooms}</th><th ${R}>${T.guests}</th><th ${R}>${T.nights}</th><th ${R}>${T.amount}</th></tr>
            ${d.типы.map(t => `<tr><td>${t.cap ? T.roomType(t.cap) : T.extraBed}</td><td ${R}>${t.cap ? t.номера.size : ''}</td><td ${R}>${t.гостей}</td>
                <td ${R}>${[...t.ночи].sort((a, b) => a - b).join('/')}</td><td ${R}>${деньги(round2(t.сумма))}</td></tr>`).join('')}
            <tr class="sub"><td>${T.total}</td><td></td><td></td><td></td><td ${R}>${деньги(d.s.проживание)}</td></tr></table>` : ''}
        ${d.s.завтраков || d.s.обедов ? `<h3>${T.meals}</h3><table class="t">
            <tr><th></th><th ${R}>${T.count}</th><th ${R}>${T.price}</th><th ${R}>${T.amount}</th></tr>
            ${поЦенам('b').map(x => `<tr><td>${T.breakfasts}</td><td ${R}>${x.n}</td><td ${R}>${деньги(x.p)}</td><td ${R}>${деньги(round2(x.n * x.p))}</td></tr>`).join('')}
            ${поЦенам('l').map(x => `<tr><td>${T.lunches}</td><td ${R}>${x.n}</td><td ${R}>${деньги(x.p)}</td><td ${R}>${деньги(round2(x.n * x.p))}</td></tr>`).join('')}
            <tr class="sub"><td>${T.total}</td><td></td><td></td><td ${R}>${деньги(d.s.питание)}</td></tr></table>
            ${d.пропуски.length ? `<div class="small mute">${d.пропуски.map(x => `${дата(x.d)} — ${пр(x)}`).join('; ')}</div>` : ''}
            ${d.поДням.length && !однаЗаписьПитания() ? `<h3>${T.mealsDaily}</h3><table class="t narrow">
                <thead><tr><th>${T.date}</th><th ${R}>${T.breakfasts}</th><th ${R}>${T.lunches}</th></tr></thead>
                ${d.поДням.map(x => `<tr><td>${дата(x.d)}</td><td ${R}>${x.b}</td><td ${R}>${x.l}</td></tr>`).join('')}
                <tr class="sub"><td>${T.total}</td><td ${R}>${d.s.завтраков}</td><td ${R}>${d.s.обедов}</td></tr></table>` : ''}` : ''}
        ${d.s.доп ? `<table class="t narrow"><tr><td>${T.extra}</td><td ${R}>${деньги(d.s.доп)}</td></tr></table>` : ''}
        <table class="t narrow total">${строкиИтога.map(([a, b]) => `<tr><td>${a}</td><td ${R}>${b}</td></tr>`).join('')}</table>
        ${строкиЗалога(d).map(([a, b]) => `<div class="small">${a}: ${b}</div>`).join('')}
        ${d.исключены.length ? `<div class="small"><b>${T.notCharged}:</b> ${d.исключены.map(l => `${e(имяГостя(l))} — ${e(причина(l.excludeReason))}`).join('; ')}</div>` : ''}
        ${подробно(d)}
        ${записиПоДням()}
    </div>`;
}
// Подробно по каждому гостю (ВГ, 03.10): по номерам — каждый человек, ночи × цена за ночь,
// сетка по дням (завтрак / обед), завтраки и обеды × цена, сумма питания, итог.
// Все места события, «платит сам» и «не начисляем» — с пометкой, в сумму номера не входят
// Отчёт полный, листов — сколько нужно (ВГ, 03.10); ограничение только по ширине А4:
// до 10 дней — дни колонками в той же таблице, дольше — отдельные таблицы «Питание по дням»
// по 10 дней, в каждой все гости. Шапки таблиц повторяются на каждом листе (thead)
const ДНЕЙ_В_СЕТКЕ = 10;
const елХотьРаз = l => еда(l).some(m => m.b || m.l);
// В сетке по дням — только люди, которые хоть раз ели: питание «Разовым» — своей таблицей
// ниже, а пустые строки с прочерками на десятки листов организатору не нужны (ВГ, 22.10)
const вСетке = l => !l.eater && елХотьРаз(l);
// «Приёмы пищи по дням» в сводке повторяют таблицу записи, если всё питание — одна запись «Разового»
const однаЗаписьПитания = () => { const е = lines.filter(елХотьРаз); return е.length === 1 && е[0].eater; };
function днейСводки() {
    return [...new Set(lines.filter(вСетке).flatMap(l => l.meals.map(m => m.d)))].sort();
}
// приёмы одного дня: «З О» / «З» / «О» / «–» (был, не ел) / '' (не было)
function приёмыДня(l, d) {
    const T = СЛОВА[язык], m = l.meals.find(x => x.d === d);
    if (!m) return '';
    // у записи «Разового питания» — сколько приёмов в этот день
    if (l.eater) return [m.b ? `${T.B} ${приёмов(l, m, 'b')}` : '', m.l ? `${T.L} ${приёмов(l, m, 'l')}` : ''].filter(Boolean).join(' ') || '–';
    return [m.b ? T.B : '', m.l ? T.L : ''].filter(Boolean).join(' ') || '–';
}
// Записи «Разового питания» — по дням: завтраки и обеды × цена, сумма дня (ВГ, 22.10).
// Питание считали отдельно от проживания — на бумаге видно, из чего сложилась сумма
function записиПоДням() {
    const T = СЛОВА[язык], R = 'class="r"';
    return lines.filter(l => l.eater && елХотьРаз(l)).map(l => {
        const r = расчёт(l);
        const дни = l.meals.filter(m => m.b || m.l);
        return `<h3>${T.mealsByDay} · ${e(имяКомнаты(l))}${пометкаГостя(l)}</h3>
            <table class="t narrow rooms">
                <thead><tr><th>${T.date}</th><th ${R}>${T.breakfasts}</th><th ${R}>${T.lunches}</th><th ${R}>${T.amount}</th></tr></thead>
                ${дни.map(m => { const b = приёмов(l, m, 'b'), n = приёмов(l, m, 'l');
                    return `<tr><td>${дата(m.d)}</td><td ${R}>${b || ''}</td><td ${R}>${n || ''}</td><td ${R}>${деньги(round2(b * l.bPrice + n * l.lPrice))}</td></tr>`; }).join('')}
                <tr class="sub"><td>${T.total}</td><td ${R}>${r.завтраков} × ${деньги(l.bPrice)}</td><td ${R}>${r.обедов} × ${деньги(l.lPrice)}</td><td ${R}>${деньги(r.питание)}</td></tr>
            </table>`;
    }).join('');
}
const периодКомнаты = g => текстПериода(периодГруппы(g.люди));
const пометкаГостя = l => { const T = СЛОВА[язык];
    return l.selfPay ? ` <i class="mute">(${T.selfMark})</i>` : !l.included ? ` <i class="mute">(${e(причина(l.excludeReason))})</i>` : ''; };

// Краткая (ВГ, 03.10): по каждому человеку — за номер, завтраки и обеды (сколько × цена = сумма),
// питание всего и общая сумма; без сетки по дням
function кратко(d) {
    const T = СЛОВА[язык], R = 'class="r"';
    const естьДоп = lines.some(l => Number(l.extra));
    const колонок = 8 + (естьДоп ? 1 : 0);
    const строка = l => {
        const r = расчёт(l), h = !!l.place?.room_id;
        return `<tr class="${l.included ? '' : 'off'}"><td class="pl">${e(имяГостя(l))}${пометкаГостя(l)}</td>
            <td ${R}>${h ? `${r.суток} × ${деньги(r.заНочь)}` : ''}</td><td ${R}>${h ? деньги(r.проживание) : ''}</td>
            <td ${R}>${r.завтраков ? `${r.завтраков} × ${деньги(l.bPrice)}` : ''}</td><td ${R}>${r.завтраков ? деньги(round2(r.завтраков * l.bPrice)) : ''}</td>
            <td ${R}>${r.обедов ? `${r.обедов} × ${деньги(l.lPrice)}` : ''}</td><td ${R}>${r.обедов ? деньги(round2(r.обедов * l.lPrice)) : ''}</td>
            <td ${R}>${r.питание ? деньги(r.питание) : ''}</td>${естьДоп ? `<td ${R}>${r.доп ? деньги(r.доп) : ''}</td>` : ''}
            <td ${R}><b>${деньги(r.итого)}</b></td></tr>`;
    };
    return `<h3>${T.byGuest}</h3>
        <table class="t rooms">
            <thead><tr><th>${T.room} / ${T.guest}</th><th ${R}>${T.nights}</th><th ${R}>${T.stay}</th>
                <th ${R}>${T.breakfasts}</th><th ${R}>${T.amount}</th><th ${R}>${T.lunches}</th><th ${R}>${T.amount}</th>
                <th ${R}>${T.meals}</th>${естьДоп ? `<th ${R}>${T.extra}</th>` : ''}<th ${R}>${T.total}</th></tr></thead>
            ${d.комнаты.map(g => `<tr class="room"><td colspan="${колонок - 1}">${e(имяКомнаты(g.l0))} <span class="mute">· ${периодКомнаты(g)}</span></td>
                    <td ${R}>${g.сумма ? деньги(round2(g.сумма)) : ''}</td></tr>` + g.люди.map(строка).join('')).join('')}
        </table>`;
}

function подробно(d) {
    if (вид === 'short') return кратко(d);
    const T = СЛОВА[язык], R = 'class="r"';
    const дни = днейСводки();
    const вместе = дни.length <= ДНЕЙ_В_СЕТКЕ;   // дни — колонками в таблице сумм
    const колДни = вместе ? дни : [];
    const естьДоп = lines.some(l => Number(l.extra));
    const колонок = 7 + колДни.length + (естьДоп ? 1 : 0);
    const строка = l => {
        const r = расчёт(l), h = !!l.place?.room_id;
        return `<tr class="${l.included ? '' : 'off'}"><td class="pl">${e(имяГостя(l))}${пометкаГостя(l)}</td>
            <td ${R}>${h ? `${r.суток} × ${деньги(r.заНочь)}` : ''}</td><td ${R}>${h ? деньги(r.проживание) : ''}</td>
            ${колДни.map(x => `<td class="c">${вСетке(l) ? приёмыДня(l, x) : ''}</td>`).join('')}
            <td ${R}>${r.завтраков ? `${r.завтраков} × ${деньги(l.bPrice)}` : ''}</td><td ${R}>${r.обедов ? `${r.обедов} × ${деньги(l.lPrice)}` : ''}</td>
            <td ${R}>${r.питание ? деньги(r.питание) : ''}</td>${естьДоп ? `<td ${R}>${r.доп ? деньги(r.доп) : ''}</td>` : ''}
            <td ${R}><b>${деньги(r.итого)}</b></td></tr>`;
    };
    let html = `<h3>${T.detail}</h3>
        <table class="t rooms">
            <thead><tr><th>${T.room} / ${T.guest}</th><th ${R}>${T.nights}</th><th ${R}>${T.stay}</th>
                ${колДни.map(x => `<th class="c">${дата(x)}</th>`).join('')}
                <th ${R}>${T.breakfasts}</th><th ${R}>${T.lunches}</th><th ${R}>${T.meals}</th>${естьДоп ? `<th ${R}>${T.extra}</th>` : ''}<th ${R}>${T.total}</th></tr></thead>
            ${d.комнаты.map(g => `<tr class="room"><td colspan="${колонок - 1}">${e(имяКомнаты(g.l0))} <span class="mute">· ${периодКомнаты(g)}</span></td>
                    <td ${R}>${g.сумма ? деньги(round2(g.сумма)) : ''}</td></tr>` + g.люди.map(строка).join('')).join('')}
        </table>`;
    // длинное событие: сетка по дням — отдельными таблицами по 10 дней
    if (!вместе) for (let i = 0; i < дни.length; i += ДНЕЙ_В_СЕТКЕ) {
        const часть = дни.slice(i, i + ДНЕЙ_В_СЕТКЕ);
        html += `<h3>${T.mealsByDay} · ${дата(часть[0])}–${дата(часть[часть.length - 1])}</h3>
            <table class="t rooms">
                <thead><tr><th>${T.room} / ${T.guest}</th>${часть.map(x => `<th class="c">${дата(x)}</th>`).join('')}</tr></thead>
                ${d.комнаты.filter(g => g.люди.some(вСетке)).map(g => `<tr class="room"><td colspan="${часть.length + 1}">${e(имяКомнаты(g.l0))} <span class="mute">· ${периодКомнаты(g)}</span></td></tr>`
                    + g.люди.filter(вСетке).map(l => `<tr class="${l.included ? '' : 'off'}"><td class="pl">${e(имяГостя(l))}${пометкаГостя(l)}</td>
                        ${часть.map(x => `<td class="c">${приёмыДня(l, x)}</td>`).join('')}</tr>`).join('')).join('')}
            </table>`;
    }
    return html + (дни.length ? `<div class="small mute">${T.legend}</div>` : '');
}

// Завтраки или обеды группы, разложенные по ценам: своя цена у части людей видна отдельной строкой (ВГ 29.12.2026)
function поЦенам(k) {
    const по = new Map();
    for (const l of lines.filter(вСчётГруппы)) {
        const n = расчёт(l)[k === 'b' ? 'завтраков' : 'обедов'], p = k === 'b' ? l.bPrice : l.lPrice;
        if (n) по.set(p, (по.get(p) || 0) + n);
    }
    return [...по].map(([p, n]) => ({ p, n })).sort((a, b) => b.n - a.n);
}

// Те же стили — в окне и при печати: на А4 помещается лист, гости по номерам — следом
const СТИЛЬ = `.sheet{font:12px/1.4 system-ui,'Noto Sans','Noto Sans Devanagari',sans-serif;color:#111}
    .sheet h2{font-size:18px;margin:0 0 2px}.sheet h3{font-size:12px;text-transform:uppercase;letter-spacing:.5px;margin:12px 0 4px;opacity:.75}
    .sheet .t{border-collapse:collapse;width:100%}.sheet .t.narrow{max-width:420px}.sheet .t td,.sheet .t th{border-bottom:1px solid #e5e5e5;padding:3px 6px;text-align:left;vertical-align:top}
    .sheet .t th{font-size:10px;text-transform:uppercase;opacity:.7;font-weight:600}.sheet .r{text-align:right!important;white-space:nowrap}.sheet .nw{white-space:nowrap}
    .sheet .sub td{font-weight:600}.sheet .total{margin-top:12px}.sheet .total td{font-size:13px}.sheet .mute{opacity:.65}.sheet .small{font-size:11px;margin-top:4px}
    .sheet .rooms td{font-size:11px}.sheet .rooms tr{break-inside:avoid}.sheet .rooms th{font-size:9px}.sheet .rooms .c{text-align:center;white-space:nowrap}
    .sheet .rooms tr.room td{background:#f3f4f6;font-weight:600;border-top:1px solid #d1d5db}.sheet .rooms .pl{padding-left:14px}.sheet .rooms tr.off td{opacity:.55}
    .sheet thead{display:table-header-group}.sheet .rooms tr.room{break-after:avoid}.sheet .prelim{border:1px solid #b45309;background:#fffbeb;border-radius:8px;padding:6px 10px;margin-bottom:8px;font-size:13px}`;

// На бумаге текст — только чёрный (ВГ, 03.10): серое лазерный принтер печатает точками, шрифт размыт.
// Линии остаются серыми — чёрные слишком пестрят. Строки номеров — жирным и на сером фоне, как в PDF
// (print-color-adjust: иначе браузер фон на печать не выводит)
const ПЕЧАТЬ = `@media print{.sheet *{color:#000!important;opacity:1!important;background:none!important}
    .sheet .t th{font-weight:700;font-size:10px}.sheet h3{font-weight:700}
    .sheet .rooms tr.room td{font-weight:700;background:#e5e7eb!important;-webkit-print-color-adjust:exact;print-color-adjust:exact}}`;

async function openSummary() {
    const d = await summaryData();
    document.getElementById('grSummaryBody').innerHTML = `<style>${СТИЛЬ}</style>
        <div class="join mb-3 no-print">${Object.entries({ ru: 'Русский', en: 'English', hi: 'हिन्दी' }).map(([k, v]) =>
            `<button type="button" class="btn btn-sm join-item ${язык === k ? 'btn-active' : ''}" data-gr-lang="${k}">${v}</button>`).join('')}</div>
        <div class="join mb-3 ml-2 no-print">${['full', 'short'].map(k =>
            `<button type="button" class="btn btn-sm join-item ${вид === k ? 'btn-active' : ''}" data-gr-view="${k}">${СЛОВА[язык][k === 'full' ? 'viewFull' : 'viewShort']}</button>`).join('')}</div>
        <div id="grSummarySheet">${summaryHtml(d)}</div>`;
    document.getElementById('grSummaryText').value = summaryText(d);
    const modal = document.getElementById('groupSummaryModal');
    перевести(modal.querySelector('.modal-action'));
    if (!modal.open) modal.showModal();
}

// Текстом — то же самое для мессенджера
function summaryText(d) {
    const T = СЛОВА[язык], m = v => деньги(v, d.cur);
    const out = [...(неНачислено() ? [`${T.prelim}. ${T.prelimNote}`] : []), `${имяНаЯзыке(названия.событие, ret.name)} · ${датаЯз(ret.start_date)} – ${датаЯз(ret.end_date)}`];
    if (имяПлательщика()) out.push(`${T.org}: ${имяПлательщика()}`);
    const ставки = [...[['r2', 2], ['r4', 4]].filter(([k]) => d.цены[k]).map(([k, n]) => `${T.roomType(n)} ${деньги(d.цены[k])}/${T.perNight}`),
        ...(d.цены.b ? [`${T.breakfast} ${деньги(d.цены.b)}`] : []), ...(d.цены.l ? [`${T.lunch} ${деньги(d.цены.l)}`] : [])];
    if (ставки.length) out.push('', `${T.rates}: ${ставки.join(' · ')}`);
    if (d.типы.length) {
        out.push('', `${T.stay}:`);
        d.типы.forEach(t => out.push(`• ${t.cap ? `${T.roomType(t.cap)} × ${t.номера.size}` : T.extraBed} — ${T.people(t.гостей)}, ${T.nights.toLowerCase()}: ${[...t.ночи].join('/')} — ${деньги(round2(t.сумма))}`));
    }
    if (d.s.завтраков || d.s.обедов) {
        out.push('', `${T.meals}:`);
        поЦенам('b').forEach(x => out.push(`• ${T.breakfasts}: ${x.n} × ${деньги(x.p)} = ${деньги(round2(x.n * x.p))}`));
        поЦенам('l').forEach(x => out.push(`• ${T.lunches}: ${x.n} × ${деньги(x.p)} = ${деньги(round2(x.n * x.p))}`));
        d.пропуски.forEach(x => out.push(`  ${дата(x.d)}: ${x.b ? `${T.noB} ${T.people(x.b)}` : ''}${x.b && x.l ? ', ' : ''}${x.l ? `${T.noL} ${T.people(x.l)}` : ''}`));
        if (!однаЗаписьПитания()) {
            out.push('', `${T.mealsDaily}:`);
            d.поДням.forEach(x => out.push(`• ${дата(x.d)}: ${T.breakfasts.toLowerCase()} ${x.b}, ${T.lunches.toLowerCase()} ${x.l}`));
        }
    }
    if (d.s.доп) out.push(`${T.extra}: ${деньги(d.s.доп)}`);
    out.push('', `${d.сам.length ? T.totalGroup : T.total}: ${деньги(d.всего)}`);
    if (d.сам.length) out.push(`${T.self}: ${d.сам.map(l => `${имяГостя(l)} ${деньги(расчёт(l).итого)}`).join(', ')}`);
    if (d.cur !== 'INR' && d.rate) out.push(`${T.inCur} (1 ${FinUtils.symbol(d.cur)} = ${d.rate.toLocaleString(ЛОКАЛЬ[язык])} ₹): ${m(round2(d.всего / d.rate))}`);
    if (d.bal && !неНачислено()) {
        if (d.аванс) out.push(`${T.advance}: ${m(вВалюте(d, d.аванс))}`);
        out.push(`${T.paid}: ${m(d.оплачено)}`);
        const o = остаток(d);
        out.push(o > 0 ? `${T.left}: ${m(o)}` : o < 0 ? `${T.overpaid}: ${m(-o)}` : T.paidFull);
    } else if (d.аванс || Math.abs(d.всего - кОплате()) > 0.009) {
        const o = кОплате(), иное = round2(d.всего - d.аванс - o);
        if (d.аванс) out.push(`${T.advance}: − ${деньги(d.аванс)}`);
        if (Math.abs(иное) > 0.009) out.push(иное > 0 ? `${T.paid}: − ${деньги(иное)}` : `${T.other}: ${деньги(-иное)}`);
        out.push(o > 0 ? `${T.due}: ${деньги(o)}` : o < 0 ? `${T.overpaid}: ${деньги(-o)}` : T.paidFull);
    }
    строкиЗалога(d).forEach(([a, b]) => out.push(`${a}: ${b}`));
    if (d.исключены.length) out.push('', `${T.notCharged}: ${d.исключены.map(l => `${имяГостя(l)} — ${причина(l.excludeReason)}`).join('; ')}`);
    out.push('', `${вид === 'short' ? T.byGuest : T.detail}:`);
    d.комнаты.forEach(g => {
        out.push('', `${имяКомнаты(g.l0)} · ${периодКомнаты(g)}${g.сумма ? ` — ${деньги(round2(g.сумма))}` : ''}`);
        g.люди.forEach(l => {
            const r = расчёт(l), части = [];
            if (l.place?.room_id) части.push(`${T.stay.toLowerCase()} ${r.суток} × ${деньги(r.заНочь)} = ${деньги(r.проживание)}`);
            if (r.завтраков) части.push(`${T.breakfasts.toLowerCase()} ${r.завтраков} × ${деньги(l.bPrice)} = ${деньги(round2(r.завтраков * l.bPrice))}`);
            if (r.обедов) части.push(`${T.lunches.toLowerCase()} ${r.обедов} × ${деньги(l.lPrice)} = ${деньги(round2(r.обедов * l.lPrice))}`);
            if (r.завтраков && r.обедов) части.push(`${T.meals.toLowerCase()} ${деньги(r.питание)}`);
            if (r.доп) части.push(`${T.extra.toLowerCase()} ${деньги(r.доп)}`);
            const пометка = l.selfPay ? ` (${T.selfMark})` : !l.included ? ` (${причина(l.excludeReason)})` : '';
            out.push(`• ${имяГостя(l)}${пометка}: ${части.join('; ')} — ${T.total.toLowerCase()} ${деньги(r.итого)}`);
            if (вид === 'full' && елХотьРаз(l)) out.push(`  ${l.meals.map(m => `${дата(m.d)} ${приёмыДня(l, m.d)}`).join(', ')}`);
        });
    });
    if (вид === 'full' && днейСводки().length) out.push('', T.legend);
    return out.join('\n');
}

async function copySummary() {
    const ok = await FinUtils.copyText(document.getElementById('grSummaryText').value);
    Layout.showNotification(ok ? 'Скопировано' : 'Не удалось скопировать', ok ? 'success' : 'error');
}

// PDF — через печать браузера («Сохранить как PDF»), лист А4
// Печать — в невидимой рамке на этой же странице (ВГ, 03.10): новая вкладка за окном печати
// показывала «кашу» (тёмная тема браузера, полосы) и уводила со страницы
function printSummary() {
    document.getElementById('grPrintFrame')?.remove();
    const f = document.createElement('iframe');
    f.id = 'grPrintFrame';
    f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    document.body.appendChild(f);
    const w = f.contentWindow;
    const имя = имяНаЯзыке(названия?.событие, ret.name);
    w.document.open();
    w.document.write(`<!doctype html><html lang="${язык}"><head><meta charset="utf-8"><title>${e(имя)}</title>
        <meta name="color-scheme" content="light">
        <link href="https://fonts.googleapis.com/css2?family=Noto+Sans:wght@400;600&family=Noto+Sans+Devanagari:wght@400;600&display=swap" rel="stylesheet">
        <style>@page{size:A4;margin:12mm}html,body{margin:0;background:#fff;color:#000;color-scheme:light}.no-print{display:none}${СТИЛЬ}${ПЕЧАТЬ}</style></head>
        <body>${document.getElementById('grSummarySheet').innerHTML}</body></html>`);
    w.document.close();
    // шрифт хинди — дождаться загрузки, иначе печать уйдёт квадратиками
    (w.document.fonts?.ready || Promise.resolve()).then(() => { w.focus(); w.print(); });
}

// ==================== СОБЫТИЯ ====================
// Своё значение вместо расчётного: ждёт начисления, равно расчётному — договорённость снимается
function договориться(l, k, value) {
    const calc = ПОЛЯ[k].calc(l), было = l.pend?.[k];
    l.pend = l.pend || {};
    if (value === calc) { if (l.ag?.[k]) l.pend[k] = null; else delete l.pend[k]; }
    else if (l.ag?.[k] && Number(l.ag[k].value) === value) delete l.pend[k];
    else l.pend[k] = { calc, value, comment: было?.comment || '' };
    if (k === 'people') l.people = value;
}
function доставка(l, вкл) {
    // место на доп. кровати платит цену доп. кровати, остальные делят номер между собой
    l.extraBed = вкл;
    for (const x of lines.filter(x => x !== l && x.place && соседи(x, l) && !x.extraBed && !договор(x, 'people'))) x.people = Math.max(1, x.people + (вкл ? -1 : 1));
}
const строкиНомера = k => lines.filter(l => l.place?.room_id && ключКомнаты(l) === k);
const неНачислять = (l, нет) => { l.included = !нет; if (нет && !l.excludeReason) l.excludeReason = ПРИЧИНА; };

const ДЕЙСТВИЯ = {
    close, draft: saveDraft, charge: начислить, payNow: начислитьИПринять, refund: вернутьЛишнее, sum: () => openSummary(),
    pay: () => { ui.pay = !ui.pay; }, price: () => { ui.price = !ui.price; }, more: () => { ui.more = !ui.more; },
    np: () => {
        const id = document.getElementById('grPayerId').value, name = document.getElementById('grNpName').value.trim();
        if (!name) { Layout.showNotification('Впишите имя или выберите из группы', 'warning'); return false; }
        сменитьПлательщика({ id: id || null, name, phone: document.getElementById('grNpPhone').value.trim(), email: document.getElementById('grNpEmail').value.trim() });
        return false;
    },
    rates: () => { saveRates(); return false; },
    allPrice: () => { общаяВсем(); dirty = true; },
    fresh: () => { freshAll(lines); dirty = true; Layout.showNotification('Ночи, время и питание взяты из шахматки', 'info'); },
    freshP: v => { freshAll([lines[v]]); dirty = true; },
    mode: v => { сменитьРежим(v); return false; },
    clear: () => { снятьПитание().then(ок => ок && перечитать(true)); return false; },
    take: v => { взятьЗаявку(v); return false; }, newReq: () => { новаяЗаявка(); return false; }, editReq: v => { править(v); return false; },
    days: v => { ui.days.has(v) ? ui.days.delete(v) : ui.days.add(v); },
    meal: v => {
        const [k, d, q] = v.split('|'), L = чейНабор(k), дни = L.map(l => [l, l.meals.find(m => m.d === d)]).filter(x => x[1]);
        const ели = дни.some(([, m]) => m[q]);
        // вернуть — тем, кому приём положен по шахматке; никому не положен — поставить всем
        const положено = дни.some(([l]) => база(l, d)?.[q]);
        for (const [l, m] of дни) m[q] = ели ? false : положено ? !!база(l, d)?.[q] : !l.eater;
        dirty = true;
    },
    mealOn: v => { включитьПитание([lines[v]]); },
    mealsAll: () => { включитьПитание(lines.filter(l => l.place && неПитается(l.place) && !l.mealsOn && l.included)); },
    flt: v => { ui.flt = v; }, openR: v => { ui.openR = ui.openR === v ? null : v; ui.openP = null; }, openP: v => { ui.openP = ui.openP === v ? null : v; },
    own: v => { ui.own.add(v); },
    calc: v => { const [i, k] = v.split('|'); договориться(lines[i], ПОЛЯ[k].field, ПОЛЯ[k].calc(lines[i])); dirty = true; },
    roomCommon: k => {
        for (const l of строкиНомера(k).filter(x => !x.extraBed)) {
            l.roomPrice = общие[типМест(l) <= 2 ? 'r2' : 'r4'] ?? ценаНомера(l.roomType, l.place);
            договориться(l, 'people', делительРасчёт(l));
        }
        dirty = true;
    },
    selMode: () => { ui.selMode = !ui.selMode; ui.sel.clear(); },
    selAll: () => { const g = комнатыОкна(); ui.sel = ui.sel.size === g.length ? new Set() : new Set(g.map(x => x.k)); },
    bulkSet: () => {
        const v = id => { const x = document.getElementById(id)?.value; return x === '' || x == null ? null : x; }, L = чейНабор('sel'), места = L.filter(l => l.place);
        const [р, b, об, arr, dep] = ['grSelRoom', 'grSelB', 'grSelL', 'grSelArr', 'grSelDep'].map(v);
        if ([р, b, об, arr, dep].every(x => x === null)) { Layout.showNotification('Впишите цену или время', 'warning'); return false; }
        if (arr && !поставитьПриезд(места, arr)) return false;
        if (dep && !поставитьВыезд(места.filter(l => l.place.check_out), dep)) return false;
        for (const l of L) {
            if (р !== null && l.place?.room_id) l.roomPrice = Number(р);
            if (b !== null) l.bPrice = Number(b);
            if (об !== null) l.lPrice = Number(об);
        }
        dirty = true; Layout.showNotification('Готово', 'success');
    },
    bulk: v => {
        const L = чейНабор('sel');
        if (v === 'fresh') freshAll(L);
        else for (const l of L) {
            if (v === 'off' || v === 'on') неНачислять(l, v === 'off');
            else if (l.place && строкаОрганизатора() !== l) l.selfPay = v === 'self';
        }
        dirty = true; Layout.showNotification('Готово', 'success');
    },
    zeroSet: () => {
        const v = Number(document.getElementById('grZeroPrice').value);
        if (!(v > 0)) { Layout.showNotification('Впишите цену', 'warning'); return false; }
        комнатыОкна().filter(безЦены).flatMap(g => g.lines).filter(l => !l.extraBed && !(l.roomPrice > 0)).forEach(l => { l.roomPrice = v; });
        dirty = true;
    },
    zeroOk: () => { комнатыОкна().filter(безЦены).flatMap(g => g.lines).forEach(l => нольОк.add(l.resident_id)); dirty = true; }
};
function включитьПитание(L) {
    for (const l of L) { l.mealsOn = true; l.meals = питаниеПоДатам(l.place); l.fresh.meals = l.meals.map(m => ({ ...m })); l.base = l.meals.map(m => ({ ...m })); }
    dirty = true;
}

// Правка поля. false — перерисовывать не нужно
function правка(el) {
    const d = el.dataset, n = Math.max(0, Number(el.value) || 0);
    if (d.k === 'org') { if (el.value) сменитьПлательщика({ key: el.value }); return false; }
    if (d.k === 'pr') { общаяЦена(d.p, el.value === '' ? null : n); }
    else if (d.k === 'arrAll') { const о = общееВремя(); if (!поставитьПриезд(о.приезжают.filter(l => (l.arrTime || '') === о.arr), el.value)) return true; }
    else if (d.k === 'depAll') { const о = общееВремя(); if (!поставитьВыезд(о.уезжают.filter(l => (l.depTime || '') === о.dep), el.value)) return true; }
    else if (d.k === 'noLate') безПозднего = el.checked;
    else if (d.sel) { el.checked ? ui.sel.add(d.sel) : ui.sel.delete(d.sel); return true; }
    else if (d.bed !== undefined) доставка(lines[d.bed], el.checked);
    else if (d.off !== undefined) неНачислять(lines[d.off], el.checked);
    else if (d.who !== undefined) {
        // кто платит за строку: в группе / организатор (живёт с группой) / сам (ВГ, 02.10)
        const l = lines[d.who], был = строкаОрганизатора() === l;
        if (el.value === 'org') { сменитьПлательщика({ key: l.key }); return false; }
        l.selfPay = el.value === 'self';
        if (был) { payer = null; payerKey = null; выбран = null; баланс = null; }
    } else if (d.cmt) { const [i, k] = d.cmt.split('|'); lines[i].pend[k].comment = el.value; }
    else if (d.rcmt) строкиНомера(d.rcmt).forEach(l => { if (l.pend?.people) l.pend.people.comment = el.value; });
    else if (d.room) {
        for (const l of строкиНомера(d.room).filter(x => !x.extraBed)) {
            if (d.k === 'price') l.roomPrice = n; else договориться(l, 'people', Math.max(1, Math.round(n)));
        }
    } else if (d.f !== undefined) {
        const l = lines[d.f], k = d.k;
        if (k === 'people') договориться(l, 'people', Math.max(1, Math.round(n)));
        else if (k === 'lateFee') договориться(l, 'late_fee', n);
        else if (k === 'nightsFull') l.nights = Math.max(n - 1, 0);
        else if (k === 'depTime') { if (!поставитьВыезд([l], el.value)) return true; }
        else if (k === 'arrTime') { if (!поставитьПриезд([l], el.value)) return true; }
        else l[k] = k === 'label' || k === 'excludeReason' ? el.value.trim() : n;
    } else return false;
    dirty = true;
    return true;
}

// Пока палец или кнопка мыши нажаты, окно не перерисовываем: иначе нажатие сразу после
// ввода в поле попало бы в уже заменённую кнопку
let нажато = false, ждёт = false;
function отложенно() { if (нажато) ждёт = true; else setTimeout(render, 0); }

function init() {
    const modal = document.getElementById('groupChargeModal');
    if (!modal) return;
    modal.addEventListener('pointerdown', () => { нажато = true; }, true);
    for (const t of ['pointerup', 'pointercancel']) document.addEventListener(t, () => {
        нажато = false;
        if (ждёт) { ждёт = false; setTimeout(render, 30); }
    }, true);
    // закрыть с несохранёнными правками — только осознанно
    modal.addEventListener('cancel', ev => { if (ev.target === modal && dirty && !confirm('Правки не сохранены. Закрыть?')) ev.preventDefault(); });
    modal.addEventListener('click', async ev => {
        const lg = ev.target.closest('[data-gr-lang]');
        if (lg) { язык = lg.dataset.grLang; FinLang.поставить(язык); render(); return; }
        const b = ev.target.closest('[data-a]');
        if (!b || !ret || b.disabled) return;
        ждёт = false;
        const итог = ДЕЙСТВИЯ[b.dataset.a](b.dataset.v);
        if (итог instanceof Promise) { b.disabled = true; try { await итог; } finally { b.disabled = false; } }
        else if (итог !== false) render();
    });
    modal.addEventListener('change', ev => { if (ret && правка(ev.target)) отложенно(); });
    modal.addEventListener('input', ev => { if (ev.target.id === 'grFind') { ui.q = ev.target.value; render(); } });
    // язык сводки: Русский / English / हिन्दी
    document.getElementById('groupSummaryModal')?.addEventListener('click', ev => {
        const b = ev.target.closest('[data-gr-lang]');
        if (b) { язык = b.dataset.grLang; FinLang.поставить(язык); openSummary(); render(); }
        const v = ev.target.closest('[data-gr-view]');
        if (v) { вид = v.dataset.grView; openSummary(); }
    });
}

function close() {
    if (dirty && !confirm('Правки не сохранены. Закрыть?')) return false;
    закрытьОкно();
    return false;
}

// Сводка с карточки группы на странице — без открытия расчёта
async function сводка() { if (await подготовить()) openSummary(); }

window.FinGroup = { счёт, open, close, openSummary, copySummary, printSummary, сводка, оплата: async () => { if (await подготовить()) { if (авансНаСобытии()) open(); else принятьОплату(); } } };
init();
})();
