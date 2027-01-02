// Шахматка проживания — Timeline Module
// Вынесено из placement/timeline.html

// Конфигурация
const DAYS_TO_SHOW = 90; // 3 месяца
const CELL_WIDTH = 24;   // ширина половины дня
const t = key => Layout.t(key);
const e = str => Layout.escapeHtml(str);

// Состояние сворачивания
const collapsedBuildings = new Set();
const collapsedRooms = new Set();

// Данные из БД
let timelineData = {
    retreats: [],
    buildings: []
};

// Справочники для форм
let categories = [];
let vaishnavas = [];
let departments = [];         // справочник департаментов (ВГ 02.10: у волонтёра и команды — обязательно)

// Хранилище гостей для кликов
let guestsMap = new Map();

// Хранилище уборок для кликов
let cleaningsMap = new Map();

// Даты Экадаши (загружаются из holidays)
let ekadashiDays = new Set();

// Фактическое время прибытия/отъезда из retreat_registrations
let retreatTimesMap = new Map();
const SELF_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.5 20.118a7.5 7.5 0 0115 0"/></svg>';
// Есть примечание у брони или места — значок «записка», текст в подсказке плашки (ТЗ 01.10, п. 6)
const NOTE_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:inline;margin-left:3px;vertical-align:-1px"><path d="M8 10h8M8 14h5M21 12a9 9 0 01-13.5 7.8L3 21l1.2-4.5A9 9 0 1121 12z"/></svg>';
// «Платят вместе» (1006, ВГ 28.12): у гостя без события в группе вместо человечка — двое и «G» («G1», «G2»)
const GROUP_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="13" height="11" viewBox="0 0 26 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12.75 7a3.5 3.5 0 11-7 0 3.5 3.5 0 017 0zM2 20a7.25 7.25 0 0114.5 0M17 3.8a3.3 3.3 0 010 6.4M19.5 13.6A6.8 6.8 0 0124 20"/></svg>';
let payGroups = new Map();         // id визита → { group_id, label, name, members, stays }
async function loadPayGroups() {
    payGroups = new Map();
    const { data, error } = await Layout.db.rpc('fin_pay_group_marks');
    if (!error) for (const g of (data || [])) for (const id of (g.stays || [])) payGroups.set(id, g);
    // питание группы по заявке (1007) — подпись «Питание по заявке» вместо «сам»
    const { data: заявки } = await Layout.db.from('meal_groups').select('pay_group_id, start_date, end_date').not('pay_group_id', 'is', null);
    for (const g of new Set(payGroups.values())) g.requests = (заявки || []).filter(z => z.pay_group_id === g.group_id);
}
// Гость без события: только у них пометка группы, у ретритных — буквы ретрита
const noEventGuest = res => !res.retreat_id && res.category_id === GUEST_CATEGORY_ID;
function payGroupMark(res) {
    const g = noEventGuest(res) && payGroups.get(res.id);
    if (!g) return '';
    const payer = g.members.find(m => m.is_payer)?.name;
    const title = [g.name, `${tf('timeline_pay_together', 'Платят вместе')}: ${g.members.length}`,
        payer ? `${tf('timeline_pay_payer', 'Главный, кто платит')}: ${payer}` : ''].filter(Boolean).join(' · ');
    return `<span class="self-mark pay-group" title="${Layout.escapeHtml(title)}">${GROUP_ICON}<b>${Layout.escapeHtml(g.label)}</b></span>`;
}
const GUEST_CATEGORY_ID = '6ad3bfdd-cb95-453a-b589-986717615736'; // resident_categories: «Гость»
let extraBedRetreat = null;  // мероприятие с «Доп. кроватями» в видимом периоде (854)
let allRetreats = [];         // для выбора ретрита при заселении (наши и сторонние мероприятия)
let retreatTags = new Map();  // retreat_id → { tag, name } только для ретритов, пересекающихся с другими в периоде
let creditorsSet = new Set(); // `${vaishnava_id}_${retreat_id}` — ашрам должен участнику (переплата при начисленной карточке)
let debtorsSet = new Set();   // `${vaishnava_id}_${retreat_id}` — участники с долгом по финмодулю
// Ключ финмодуля: у гостя без события вместо ретрита — служебный контейнер «Гости без события»
const finKey = res => res.vaishnava_id ? `${res.vaishnava_id}_${res.retreat_id || 'no-event'}` : null;
// Карточка в Финансах: гость без события открывается по визиту — начисление или оплата
const finHref = res => res.retreat_id
    ? `../finance/participants.html?retreat=${res.retreat_id}&open=${res.vaishnava_id}&from=timeline`
    : `../finance/participants.html?guests=1&visit=${res.id}&from=timeline`;
let uncharged = new Set();         // id визитов «гость без события»: начался, а не начислено и не «без оплаты»
// Значок $: красный — долг, зелёный — мы должны, серый — гость без события, которому ничего не начислено
function balanceBadge(res, hasDebt, hasCredit) {
    const kind = hasDebt ? 'debt' : hasCredit ? 'credit' : uncharged.has(res.id) ? 'uncharged' : '';
    if (!kind) return '';
    const title = kind === 'debt' ? t('timeline_has_debt') : kind === 'credit' ? t('timeline_we_owe') : tf('timeline_not_charged', 'Не начислено и не оплачено');
    return `<span class="balance-badge ${kind}" title="${Layout.escapeHtml(title)}" data-action="open-finance" data-href="${finHref(res)}">$</span>`;
}
// Значок $ на строке групповой брони (ВГ 03.10): если хоть у одного места долг или «не начислено» —
// тот же значок у группы, с числом таких мест; клик ведёт к первому такому месту.
// Важнее долг, потом «не начислено», потом «мы должны»
function groupBalanceBadge(seats) {
    const kindOf = r => debtorsSet.has(finKey(r)) ? 'debt' : creditorsSet.has(finKey(r)) ? 'credit' : uncharged.has(r.id) ? 'uncharged' : '';
    const kind = ['debt', 'uncharged', 'credit'].find(k => seats.some(r => kindOf(r) === k));
    if (!kind) return '';
    const hit = seats.filter(r => kindOf(r) === kind);
    const label = kind === 'debt' ? t('timeline_has_debt') : kind === 'credit' ? t('timeline_we_owe') : tf('timeline_not_charged', 'Не начислено и не оплачено');
    const title = `${label}: ${hit.length} ${tf('timeline_of', 'из')} ${seats.length}`;
    return `<span class="balance-badge ${kind}" title="${Layout.escapeHtml(title)}" data-action="open-finance" data-href="${finHref(hit[0])}">$</span>`;
}
let selfAccommodated = [];        // проживающие без номера: живут вне территории, в сетку не попадают
let selfStays = [];               // группа «Самостоятельное проживание» внизу шахматки
let mealStrips = [];             // питание группы по событию из «Разового питания» — полосой в «Самостоятельном проживании»
const expandedSelfGroups = new Set(); // раскрытые групповые брони без номера (по умолчанию свёрнуты)
const SEAT_FORMS = { ru: ['место', 'места', 'мест'], en: ['seat', 'seats'], hi: 'स्थान' };
const SELF_GROUP_ID = '__self';   // её ключ в collapsedBuildings: гости
const SELF_TEAM_ID = '__self_team';   // …и команда с волонтёрами — отдельным блоком (ВГ, 29.09)
const SELF_BLOCKS = [['guests', SELF_GROUP_ID], ['team', SELF_TEAM_ID]];
// Команда и волонтёры живут сами, но служат и едят с нами — их видно отдельно от гостей.
// slug обязателен в выборке resident_categories: без него все уходили в блок гостей (ВГ, 01.10)
function selfKind(res) {
    const cat = res.resident_categories || categories.find(c => c.id === res.category_id);
    return ['team', 'volunteer', 'retreat_volunteer', 'shrsk_volunteer', 'visiting_volunteer'].includes(cat?.slug) ? 'team' : 'guests';
}
let periodRetreats = [];          // ретриты показанного периода — для «Сам организует» из CRM
let periodResidents = [];         // все проживания периода — чтобы не дублировать людей из CRM
let cancelledDealsSet = new Set(); // `${vaishnava_id}_${retreat_id}` — все сделки человека по ретриту отменены
let specialNeedsMap = new Map();   // `${vaishnava_id}_${retreat_id}` — особые потребности из CRM
let mealSkipsMap = new Map();      // resident_id → Map(d → {b, l}) — пропуски питания (отлучки, мигр. 627)
let roomPlaceMap = new Map();      // room_id → «Здание №N» — строка «переехал» в окне проживания (849)

// Флаг права на редактирование таймлайна
const canEditTimeline = () => window.hasPermission?.('edit_timeline') ?? false;

// Статус номера (мигр. 902, ВГ 18.12): Готов · Не убран · Ремонт (со сроком, мигр. 1000) · Консервация.
// Место после выезда само «не убрано» (residents.needs_cleaning), снимается вручную
let roomStatusMap = new Map();     // room_id → { status, number, at, by, dirtyResIds: Set, dirtyWholeIds: Set }
const ROOM_STATUS_ICON = {
    active: 'M9 12.75 11.25 15 15 9.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
    dirty: 'M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.286 6.857L21 12l-5.714 2.143L13 21l-2.286-6.857L5 12l5.714-2.143L13 3z',
    maintenance: 'M21.75 6.75a4.5 4.5 0 0 1-4.884 4.484c-1.076-.091-2.264.071-2.95.904l-7.152 8.684a2.548 2.548 0 1 1-3.586-3.586l8.684-7.152c.833-.686.995-1.874.904-2.95a4.5 4.5 0 0 1 6.336-4.486l-3.276 3.276a3.004 3.004 0 0 0 2.25 2.25l3.276-3.276c.256.565.398 1.192.398 1.852Z',
    mothballed: 'M16.5 10.5V6.75a4.5 4.5 0 1 0-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 0 0 2.25-2.25v-6.75a2.25 2.25 0 0 0-2.25-2.25H6.75a2.25 2.25 0 0 0-2.25 2.25v6.75a2.25 2.25 0 0 0 2.25 2.25Z'
};
const ROOM_STATUSES = ['active', 'dirty', 'maintenance', 'mothballed'];
// Подпись под номером (ВГ 18.12); у готового — только галочка
const roomStatusLabel = st => tf('timeline_room_st_label_' + st, { dirty: 'на уборке', maintenance: 'на ремонте', mothballed: 'на консервации' }[st]);
const roomStatusIcon = (st, size = 13) => `<svg class="room-st-icon" width="${size}" height="${size}" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="${ROOM_STATUS_ICON[st]}"/></svg>`;
const roomStatusName = st => tf('room_status_' + st, { active: 'Готов', dirty: 'Не убран', maintenance: 'Ремонт', mothballed: 'Консервация' }[st]);

// Базовая дата (сегодня минус 2 дня)
let baseDate = new Date();
baseDate.setHours(0, 0, 0, 0);
baseDate.setDate(baseDate.getDate() - 2);

// Индекс сегодняшнего дня относительно baseDate
const TODAY_INDEX = 2;

// Преобразовать дату в dayIndex относительно baseDate
// День вне всех периодов аренды временного здания (периодов нет — «доступно всегда»)
function внеАренды(building, dayIndex) {
    return building.isTemporary && building.rentalRanges.length > 0
        && !building.rentalRanges.some(([от, до]) => dayIndex >= от && dayIndex <= до);
}

function dateToDayIndex(dateStr) {
    const date = DateUtils.parseDate(dateStr);
    date.setHours(0, 0, 0, 0);
    const diff = date - baseDate;
    return Math.floor(diff / (1000 * 60 * 60 * 24));
}

const AWAY_X = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5"><path stroke-linecap="round" d="M6 6l12 12M18 6L6 18"/></svg>';

// Пропуск питания на полосе гостя: снятый завтрак — крестик в первой половине дня, обед — во второй.
// Если в этот день человек не ест совсем (снятый приём + тот, что он и так не ест), — крестик
// на весь день (ВГ 08.10). Номер остаётся за человеком, кухня его не считает (resident_meal_skips, мигр. 627)
function awayHatchHtml(res, startCol, spanCells) {
    const skips = res && mealSkipsMap.get(res.id);
    if (!skips) return '';
    // Короткое проживание (до 5 дней) — без крестиков (ВГ 01.12): у приехавших на пару дней
    // одни и те же приёмы то сняты пропусками, то нет — крестики путали. Кухня считает по-прежнему
    if (res.check_in && res.check_out
        && (DateUtils.parseDate(res.check_out) - DateUtils.parseDate(res.check_in)) / 864e5 <= 5) return '';
    const eatsB = res.has_meals !== false && res.breakfast !== false;
    const eatsL = res.has_meals !== false && res.lunch !== false;
    const label = {
        day: tf('timeline_not_eating', 'Не ест'),
        b: tf('timeline_not_eating_breakfast', 'Не ест завтрак'),
        l: tf('timeline_not_eating_lunch', 'Не ест обед')
    };
    const mark = (from, to, title) => {
        from = Math.max(0, from); to = Math.min(spanCells - 1, to);
        if (from > to) return '';
        return `<span class="away-hatch" style="left: ${from * CELL_WIDTH - 1}px; width: ${(to - from + 1) * CELL_WIDTH}px;" title="${e(title)}">${AWAY_X}</span>`;
    };
    let html = '';
    for (const [d, sk] of skips) {
        const day = dateToDayIndex(d) * 2 - startCol;
        if ((sk.b || !eatsB) && (sk.l || !eatsL)) { html += mark(day, day + 1, label.day); continue; }
        if (sk.b) html += mark(day, day, label.b);
        if (sk.l) html += mark(day + 1, day + 1, label.l);
    }
    return html;
}

// Буквенная метка ретрита в полосе гостя: «(СР) Иван». Нужна только там, где ретриты идут
// одновременно, — иначе непонятно, кто к какому относится; у непересекающихся метки нет.
// Буквы — свои из карточки ретрита (short_name), иначе первые буквы двух первых слов названия
// (без предлогов и годов); при совпадении у пересекающихся
// ретритов добавляется номер.
const TAG_STOPWORDS = new Set(['для', 'и', 'в', 'на', 'с', 'по', 'of', 'the', 'for', 'and', 'in']);
function retreatInitials(name) {
    const words = (name || '').split(/[\s\-–—.,:()]+/).filter(w => w && !/^\d+$/.test(w) && !TAG_STOPWORDS.has(w.toLowerCase()));
    return words.slice(0, 2).map(w => w[0]).join('').toUpperCase();
}

function computeRetreatTags(list) {
    const overlaps = (a, b) => a.start_date <= b.end_date && a.end_date >= b.start_date;
    const inOverlap = list.filter(r => list.some(o => o.id !== r.id && overlaps(r, o)));
    const used = new Map();
    const tags = new Map();
    inOverlap.forEach(r => {
        const name = Layout.getName(r);
        let tag = r.short_name?.trim() || retreatInitials(name) || '?';
        const n = (used.get(tag) || 0) + 1;
        used.set(tag, n);
        if (n > 1) tag += n;
        tags.set(r.id, { tag, name });
    });
    return tags;
}

// Загрузка данных из БД
async function loadTimelineData() {
    const endDate = new Date(baseDate);
    endDate.setDate(endDate.getDate() + DAYS_TO_SHOW);
    const startDateStr = formatDateYMD(baseDate);
    const endDateStr = formatDateYMD(endDate);

    // Урезанный кэш зданий (только названия — его раньше клала страница Бронирований)
    // ломал порядок: временные здания вставали перед Гостевым домом. Такой — выбрасываем
    const кэшЗданий = Cache.get('buildings');
    if (кэшЗданий && кэшЗданий.some(b => !('is_temporary' in b))) Cache.invalidate('buildings');

    // Загружаем параллельно
    const [buildingsData, roomsRes, residentsRes, retreatsRes, cleaningsRes, holidaysRes, skipsRes] = await Promise.all([
        Cache.getOrLoad('buildings', async () => {
            const { data, error } = await Layout.db.from('buildings')
                .select('*, building_types(id, slug, color, name_ru, name_en, name_hi), building_rental_periods(date_from, date_to)')
                .eq('is_active', true)
                .order('sort_order');
            if (error) { console.error('Error loading buildings:', error); return null; }
            return data;
        }),
        Layout.db.from('rooms')
            .select('id, number, floor, building_id, capacity, status, repair_until, status_changed_at, status_changed_by, plan_x, plan_y, plan_width, plan_height, room_types(slug)')
            .eq('is_active', true)
            .order('building_id')
            .order('floor')
            .order('number'),
        Layout.db.from('residents')
            .select(`*,
                resident_categories(id, slug, name_ru, name_en, name_hi, color),
                vaishnavas(id, first_name, last_name, spiritual_name, service, citizenship),
                bookings(id, name, contact_name, contact_phone, contact_telegram, contact_email, handled_by, contact_via, notes),
                resident_children(id, vaishnava_id, guest_name, birth_date,
                    vaishnavas(id, first_name, last_name, spiritual_name, birth_date))`)
            .in('status', ['confirmed', 'checked_out', 'booked'])
            .lte('check_in', endDateStr)
            .or(`check_out.is.null,check_out.gte.${startDateStr}`),
        Layout.db.from('retreats')
            .select('id, name_ru, name_en, name_hi, short_name, start_date, end_date, color, is_external')
            .lte('start_date', endDateStr)
            .gte('end_date', startDateStr)
            .order('start_date'),
        Layout.db.from('room_cleanings')
            .select('id, room_id, start_date, end_date, type, completed, completed_at')
            .eq('skipped', false)
            .lte('start_date', endDateStr)
            .gte('end_date', startDateStr),
        Layout.db.from('holidays')
            .select('date')
            .eq('type', 'ekadashi')
            .gte('date', startDateStr)
            .lte('date', endDateStr),
        Layout.db.from('resident_meal_skips')
            .select('resident_id, d, breakfast, lunch')
            .gte('d', startDateStr)
            .lte('d', endDateStr)
    ]);
    // Статус номера — только у наших зданий: внешние гостиницы убирают сами (ВГ 24.12)
    const внешниеЗдания = new Set((buildingsData || []).filter(b => b.is_temporary).map(b => b.id));
    await loadRoomStatuses((roomsRes.data || []).filter(r => !внешниеЗдания.has(r.building_id)));
    mealSkipsMap = new Map();
    for (const sk of (skipsRes.data || [])) {
        if (!mealSkipsMap.has(sk.resident_id)) mealSkipsMap.set(sk.resident_id, new Map());
        mealSkipsMap.get(sk.resident_id).set(sk.d, { b: sk.breakfast, l: sk.lunch });
    }

    if (roomsRes.error) console.error('Error loading rooms:', roomsRes.error);
    if (residentsRes.error) console.error('Error loading residents:', residentsRes.error);
    if (retreatsRes.error) console.error('Error loading retreats:', retreatsRes.error);
    if (cleaningsRes.error) console.error('Error loading cleanings:', cleaningsRes.error);
    if (holidaysRes.error) console.error('Error loading holidays:', holidaysRes.error);

    let buildings = buildingsData || [];
    const rooms = roomsRes.data || [];
    const residents = residentsRes.data || [];
    selfAccommodated = residents.filter(r => !r.room_id);
    periodResidents = residents;
    const bName = new Map((buildingsData || []).map(b => [b.id, Layout.getName(b)]));
    roomPlaceMap = new Map(rooms.map(r => [r.id, { building: bName.get(r.building_id) || '', room: r.number }]));
    const retreats = retreatsRes.data || [];
    periodRetreats = retreats;
    retreatTags = computeRetreatTags(retreats);
    // Для выбора при брони/заселении нужны не только ретриты просматриваемого периода:
    // бронируют и на будущие, а прошедшие — через «Архив / все ретриты…». Ретритов
    // немного, берём все; что показать в списке, решает retreatFitsDates.
    // fact_end — фактическое окончание (миграции 603, 605): внутренний ретрит идёт, пока живут
    // его люди; обычный — не дольше конца + 3 дня.
    const [{ data: selectableRetreats }, { data: factEnds }] = await Promise.all([
        Layout.db.from('retreats')
            .select('id, name_ru, name_en, name_hi, short_name, start_date, end_date, color, is_external, contact_vaishnava_id, meals_self, meals_mode, no_names, extra_beds')
            .order('start_date'),
        Layout.db.from('retreat_fact_end').select('retreat_id, fact_end, is_internal')
    ]);
    const factEndMap = new Map((factEnds || []).map(f => [f.retreat_id, f]));
    allRetreats = (selectableRetreats || retreats).map(r => ({ ...r,
        fact_end: factEndMap.get(r.id)?.fact_end || r.end_date,
        is_internal: !!factEndMap.get(r.id)?.is_internal }));
    // Самостоятельное проживание — отдельной группой внизу шахматки: без номера + «Сам организует»
    // из CRM. Раскрыта, если в периоде кто-то есть, свёрнута — если никого
    const fromCrm = await loadCrmSelfAccommodated().catch(err => {
        console.error('CRM self accommodation:', err);
        return [];
    });
    // Сверху питающиеся, ниже не питающиеся, внутри — по алфавиту
    const selfName = r => (r.vaishnavas ? getVaishnavName(r.vaishnavas, '') : '') || r.guest_name || r.bookings?.name || '';
    selfStays = [...selfAccommodated, ...fromCrm].sort((a, b) =>
        (a.has_meals === false) - (b.has_meals === false)
        || selfName(a).localeCompare(selfName(b), 'ru'));
    // Питание группы по событию (ВГ, 08.10.2026): запись «Разового питания» с ретритом и дольше
    // 3 дней — полосой в «Самостоятельном проживании — гости»; клик — то же окно, что на странице
    const { data: mg, error: mgErr } = await Layout.db.from('meal_groups')
        .select('*')
        .not('retreat_id', 'is', null)
        .lte('start_date', endDateStr)
        .gte('end_date', startDateStr)
        .order('start_date');
    if (mgErr) console.error('meal_groups:', mgErr);
    const днейВЗаписи = g => Math.round((DateUtils.parseDate(g.end_date) - DateUtils.parseDate(g.start_date)) / 86400000) + 1;
    mealStrips = (mg || []).filter(g => днейВЗаписи(g) > 3);
    // числа по дням — для раскрытой полосы (строки «Завтраки» / «Обеды»)
    const byDayIds = mealStrips.filter(g => g.by_day).map(g => g.id);
    const { data: mgd, error: mgdErr } = byDayIds.length
        ? await Layout.db.from('meal_group_days').select('group_id, d, breakfast, lunch, note').in('group_id', byDayIds)
        : { data: [] };
    if (mgdErr) console.error('meal_group_days:', mgdErr);
    for (const g of mealStrips) g.days = new Map();
    for (const r of mgd || []) mealStrips.find(g => g.id === r.group_id)?.days.set(r.d, { b: r.breakfast, l: r.lunch, note: r.note });
    for (const [kind, id] of SELF_BLOCKS) {
        if (selfStays.some(r => selfKind(r) === kind) || (kind === 'guests' && mealStrips.length)) collapsedBuildings.delete(id);
        else collapsedBuildings.add(id);
    }
    const cleanings = cleaningsRes.data || [];

    // Строим Set dayIndex-ов для Экадаши
    ekadashiDays = new Set(
        (holidaysRes.data || []).map(h => dateToDayIndex(h.date))
    );

    // Загружаем фактическое время прибытия/отъезда из регистраций
    const residentRetreatIds = [...new Set(residents.filter(r => r.retreat_id).map(r => r.retreat_id))];
    retreatTimesMap = new Map();
    if (residentRetreatIds.length > 0) {
        const { data: regTimes } = await Layout.db
            .from('retreat_registrations')
            .select('vaishnava_id, retreat_id, arrival_datetime, departure_datetime')
            .in('retreat_id', residentRetreatIds)
            .eq('is_deleted', false);
        for (const reg of (regTimes || [])) {
            if (reg.vaishnava_id) {
                retreatTimesMap.set(`${reg.vaishnava_id}_${reg.retreat_id}`, {
                    arrival: reg.arrival_datetime,
                    departure: reg.departure_datetime
                });
            }
        }
    }

    // Должники по финмодулю: только флаг «есть долг», без сумм (fin_retreat_debtors
    // отдаёт список id; детали — в финмодуле по его собственным правам)
    debtorsSet = new Set();
    creditorsSet = new Set();
    await Promise.all(residentRetreatIds.map(async rid => {
        const [debtors, creditors] = await Promise.all([
            Layout.db.rpc('fin_retreat_debtors', { p_retreat: rid }),
            Layout.db.rpc('fin_retreat_creditors', { p_retreat: rid })
        ]);
        // нет прав/сбой — шахматка работает без значка
        if (!debtors.error) for (const row of (debtors.data || [])) debtorsSet.add(`${row.participant_id}_${rid}`);
        if (!creditors.error) for (const row of (creditors.data || [])) creditorsSet.add(`${row.participant_id}_${rid}`);
    }));
    // Гости без события (ВГ, 29.09): долг ведётся в служебном контейнере, флаги — отдельной функцией
    if (residents.some(r => r.vaishnava_id && !r.retreat_id)) {
        const { data, error } = await Layout.db.rpc('fin_no_event_debt_flags');
        if (!error) for (const row of (data || [])) (row.is_debt ? debtorsSet : creditorsSet).add(`${row.participant_id}_no-event`);
    }
    // Серый $: гость без события живёт, а не начислено и не отмечено «без оплаты» (ВГ, 01.10)
    uncharged = new Set();
    if (residents.some(r => !r.retreat_id)) {
        const { data, error } = await Layout.db.rpc('fin_no_event_uncharged');
        if (!error) for (const row of (data || [])) uncharged.add(row.resident_id);
        await loadPayGroups();
    }

    // Сделка отменена, а бронь в шахматке осталась: сами не снимаем (иначе не заметим, что место
    // освободилось), а вешаем красную плашку «Отмена» — снять бронь руками. Если у человека есть
    // другая, живая сделка по тому же ретриту, это не отмена.
    cancelledDealsSet = new Set();
    if (residentRetreatIds.length) {
        // выжимка сделок: полный CRM открыт только CRM и финансам (миграция 269)
        const { data: dealRows } = await Layout.db.from('crm_v_deals_brief')
            .select('vaishnava_id, retreat_id, status')
            .in('retreat_id', residentRetreatIds)
            .not('vaishnava_id', 'is', null);
        const alive = new Set();
        for (const d of (dealRows || [])) {
            const key = `${d.vaishnava_id}_${d.retreat_id}`;
            if (d.status === 'cancelled') cancelledDealsSet.add(key); else alive.add(key);
        }
        alive.forEach(key => cancelledDealsSet.delete(key));
    }

    // Особые потребности из сделок CRM (доп. подушка, обогреватель…) — значок
    // на баре, детали по клику в карточке (ТЗ 2.3)
    specialNeedsMap = new Map();
    if (residentRetreatIds.length) {
        const { data: нужды } = await Layout.db.from('crm_v_deals_brief')
            .select('vaishnava_id, retreat_id, special_needs')
            .in('retreat_id', residentRetreatIds).neq('status', 'cancelled')
            .not('special_needs', 'is', null);
        for (const d of (нужды || [])) {
            if (d.special_needs?.trim()) specialNeedsMap.set(`${d.vaishnava_id}_${d.retreat_id}`, d.special_needs.trim());
        }
    }

    // Внешние (временные) здания — только когда в них кто-то живёт или забронирован
    // в показанном периоде; нет записей — здание пропадает из списка (ВГ, 29.09).
    // Поставить первую бронь во внешнее здание — через «Перенос» или Бронирования
    const зданиеНомера = new Map(rooms.map(r => [r.id, r.building_id]));
    const занятыеЗдания = new Set(residents.filter(r => r.room_id).map(r => зданиеНомера.get(r.room_id)));
    buildings = buildings.filter(b => !b.is_temporary || занятыеЗдания.has(b.id));

    // Сортируем: сначала постоянные, потом временные (внутри — по sort_order)
    buildings.sort((a, b) => (a.is_temporary ? 1 : 0) - (b.is_temporary ? 1 : 0) || (a.sort_order || 0) - (b.sort_order || 0));

    // Очищаем хранилища
    guestsMap.clear();
    cleaningsMap.clear();

    // Преобразуем ретриты
    timelineData.retreats = retreats.map(r => {
        const rawStartDay = dateToDayIndex(r.start_date);
        const rawEndDay = dateToDayIndex(r.end_date);
        return {
            name: Layout.getName(r),
            color: r.color,
            dates: DateUtils.formatRange(r.start_date, r.end_date),
            startDay: Math.max(0, rawStartDay),
            endDay: Math.min(DAYS_TO_SHOW - 1, rawEndDay),
            rawStartDay,
            rawEndDay
        };
    }).filter(r => r.rawStartDay <= DAYS_TO_SHOW - 1 && r.rawEndDay >= 0);

    // Предварительные брони и планы из «Расписания» (мигр. 817) — в той же полосе, штриховкой / пунктиром,
    // чтобы ресепшен видел «здесь, возможно, группа». База отдаёт их только тем, у кого есть право на планы.
    const { data: plansData } = await Layout.db.from('retreat_plans')
        .select('id, title, start_date, end_date, status, confirm_by, people_count, rooms_count')
        .eq('kind', 'event').in('status', ['plan', 'tentative'])
        .lte('start_date', endDateStr).gte('end_date', startDateStr);
    for (const p of plansData || []) {
        const rawStartDay = dateToDayIndex(p.start_date), rawEndDay = dateToDayIndex(p.end_date);
        const extra = [p.status === 'tentative' ? tf('rc_status_tentative', 'Предварительно') : tf('rc_status_plan', 'План'),
            p.confirm_by ? `${tf('rc_confirm_by', 'подтвердить до')} ${p.confirm_by.slice(8, 10)}.${p.confirm_by.slice(5, 7)}` : '',
            p.rooms_count ? `${p.rooms_count} ${tf('rc_rooms', 'номеров').toLowerCase()}` : '',
            p.people_count ? `${p.people_count} ${tf('rc_people', 'людей').toLowerCase()}` : ''].filter(Boolean).join(', ');
        timelineData.retreats.push({
            name: p.title, planStatus: p.status, dates: `${DateUtils.formatRange(p.start_date, p.end_date)} · ${extra}`,
            startDay: Math.max(0, rawStartDay), endDay: Math.min(DAYS_TO_SHOW - 1, rawEndDay), rawStartDay, rawEndDay
        });
    }
    timelineData.retreats = timelineData.retreats.filter(r => r.rawStartDay <= DAYS_TO_SHOW - 1 && r.rawEndDay >= 0);

    // Группируем комнаты по зданиям
    const roomsByBuilding = {};
    rooms.forEach(room => {
        if (!roomsByBuilding[room.building_id]) {
            roomsByBuilding[room.building_id] = [];
        }
        roomsByBuilding[room.building_id].push(room);
    });

    // Сортируем номера числовым способом (1, 2, 3, 10, 11, а не 1, 10, 11, 2, 3)
    Object.values(roomsByBuilding).forEach(roomList => {
        roomList.sort((a, b) => {
            // Сначала по этажу
            if (a.floor !== b.floor) return (a.floor || 0) - (b.floor || 0);
            // Потом по номеру (натуральная сортировка)
            return a.number.localeCompare(b.number, undefined, { numeric: true });
        });
    });

    // Группируем резидентов по комнатам (исключаем самостоятельное размещение)
    const residentsByRoom = {};
    residents.forEach(res => {
        // Skip self-accommodation (NULL room_id)
        if (!res.room_id) return;

        if (!residentsByRoom[res.room_id]) {
            residentsByRoom[res.room_id] = [];
        }
        residentsByRoom[res.room_id].push(res);
    });

    // Группируем ручные уборки по комнатам
    const cleaningsByRoom = {};
    cleanings.forEach(c => {
        if (!cleaningsByRoom[c.room_id]) {
            cleaningsByRoom[c.room_id] = [];
        }
        cleaningsByRoom[c.room_id].push(c);
    });

    // Формируем структуру данных
    timelineData.buildings = buildings.map(building => {
        const buildingRooms = roomsByBuilding[building.id] || [];

        return {
            id: building.id,
            name: Layout.getName(building),
            isTemporary: building.is_temporary || false,
            // Периоды аренды в индексах дней (мигр. 723); старый кэш — по охвату
            rentalRanges: (building.building_rental_periods
                ?? (building.available_from && building.available_until
                    ? [{ date_from: building.available_from, date_to: building.available_until }] : []))
                .map(p => [dateToDayIndex(p.date_from), dateToDayIndex(p.date_to)]),
            rooms: buildingRooms.map(room => {
                const capacity = room.capacity || 1;
                const roomResidents = residentsByRoom[room.id] || [];

                // Создаём виртуальные места. В номере «Два плюс один» последнее место —
                // доп. кровать (ВГ 09.10): места заполняются сверху, третий встаёт на неё
                const hasExtraBed = room.room_types?.slug === 'doubleplus' && capacity > 1;
                const beds = [];
                for (let i = 0; i < capacity; i++) {
                    beds.push({
                        name: capacity === 1 ? '' : `${i + 1}`,
                        roomId: room.id,
                        bedIndex: i,
                        isExtra: hasExtraBed && i === capacity - 1,
                        guests: []
                    });
                }
                // Временная доп. кровать мероприятия (854): строка есть, только пока на ней кто-то стоит
                const tempExtraBed = roomResidents.some(r => r.extra_bed)
                    ? { name: '', roomId: room.id, bedIndex: capacity, isExtra: true, isTempExtra: true, guests: [] }
                    : null;
                const regularBeds = beds.slice();
                if (tempExtraBed) beds.push(tempExtraBed);

                // Массив уборок на уровне комнаты
                const roomCleaningsList = [];

                // Распределяем резидентов по местам
                // Сортируем по дате заселения
                // При одинаковом заезде — сначала кто живёт дольше: короткий приезд ложится ниже,
                // на «Доп. кровать» номера «2+1» (ВГ 04.12: на 1 день должна быть доп. кровать)
                roomResidents.sort((a, b) => DateUtils.parseDate(a.check_in) - DateUtils.parseDate(b.check_in)
                    || (b.check_out || '9999-12-31').localeCompare(a.check_out || '9999-12-31'));

                // «Остаётся как гость с …» (844): продолжение встык к первой части — одна полоса
                const { contByPred, predByCont } = stayPairs(roomResidents);
                const bedOf = new Map();

                roomResidents.forEach(res => {
                    const startDay = Math.max(0, dateToDayIndex(res.check_in));
                    const endDay = res.check_out
                        ? Math.min(DAYS_TO_SHOW - 1, dateToDayIndex(res.check_out))
                        : DAYS_TO_SHOW - 1;

                    if (startDay > DAYS_TO_SHOW - 1 || endDay < 0) return;

                    // Получаем имя резидента
                    let guestName = res.guest_name || '';
                    if (res.vaishnavas) {
                        guestName = getVaishnavFullName(res.vaishnavas, '');
                    }
                    // Если это бронирование - показываем название брони или имя контакта
                    if (!guestName && res.bookings) {
                        guestName = res.bookings.name || res.bookings.contact_name || '';
                    }
                    // Мероприятие «без списка имён» (853): место без брони подписано мероприятием
                    if (!guestName && res.retreat_id) {
                        const nr = allRetreats.find(r => r.id === res.retreat_id);
                        if (nr?.no_names) guestName = nr.short_name || Layout.getName(nr);
                    }

                    // Определяем, это бронирование или заселение.
                    // Бронь = гость ещё не отмечен приехавшим («Заселить» не нажимали).
                    // Раньше признаком было пустое имя — из-за этого бронь с именем
                    // выглядела заселением и теряла кнопку «Заселить» (03.08.2026).
                    const isBooking = res.status === 'booked' || !res.arrived_at;

                    // Получаем цвет категории
                    const category = res.resident_categories;
                    const color = category?.color || '#3b82f6';
                    // Делаем border темнее
                    const border = color;

                    // Ранний заезд = обе половины дня заезда (startHalf = 0)
                    // Обычный заезд = только вторая половина (startHalf = 1)
                    // Поздний выезд = обе половины дня выезда (endHalf = 1)
                    // Обычный выезд = только первая половина (endHalf = 0)
                    let startHalf = res.early_checkin === true ? 0 : 1;
                    let endHalf = res.late_checkout === true ? 1 : 0;

                    // Время у места (670) — как у кухни: до 9:00 — с утра, после 14:00 — весь день отъезда
                    // ночной приезд (раньше 6:00) — заезд накануне, номер занят с вечера: вторая половина дня
                    // Время указано — полоса и уборка по нему: галочки значат лишь завтрак/обед в крайний день (ВГ 29.12)
                    if (res.arrival_time) startHalf = !ArrivalTime.isNight(res.arrival_time)
                        && parseInt(res.arrival_time) < ArrivalTime.BH ? 0 : 1;
                    if (res.departure_time) endHalf = parseInt(res.departure_time) >= ArrivalTime.LH ? 1 : 0;

                    // Уточняем по фактическому времени из регистрации на ретрит (время у места сильнее)
                    if (res.vaishnava_id && res.retreat_id && !res.arrival_time && !res.departure_time) {
                        const regTimes = retreatTimesMap.get(`${res.vaishnava_id}_${res.retreat_id}`);
                        if (regTimes) {
                            if (!res.early_checkin && regTimes.arrival) {
                                const hour = new Date(regTimes.arrival.slice(0, 16)).getHours();
                                if (hour < 10) startHalf = 0;
                            }
                            if (!res.late_checkout && regTimes.departure) {
                                const hour = new Date(regTimes.departure.slice(0, 16)).getHours();
                                if (hour >= 13) endHalf = 1;
                            }
                        }
                    }

                    // Стык двух частей — середина дня перехода: утро у первой, вечер у продолжения
                    const contPart = contByPred.get(res.id);
                    const predPart = predByCont.get(res.id);
                    if (contPart) endHalf = 0;
                    if (predPart) startHalf = 1;
                    // Заезд раньше видимого периода — полоса идёт от самого левого края. Иначе она
                    // начиналась с вечера первого дня и занимала место продолжения «гостем» (844),
                    // и оно пряталось на другой строке (Нитая Чаран, 03.12)
                    if (dateToDayIndex(res.check_in) < 0) startHalf = 0;

                    // Если заезд и выезд в один день, корректируем чтобы span был минимум 1
                    if (startDay === endDay && startHalf > endHalf) {
                        // Показываем хотя бы одну половину
                        endHalf = startHalf;
                    }

                    const guest = {
                        id: res.id,
                        name: guestName || '—',
                        // Департамент места (ВГ 02.10) — на плашке «Имя · Кухня» и в поиске
                        dept: isStaffCategory(res.category_id) ? departmentName(res.department_id) : '',
                        // Примечание брони или места — значок на плашке, текст в подсказке (ТЗ 01.10, п. 6)
                        note: res.notes || res.bookings?.notes || '',
                        startDay,
                        startHalf,
                        endDay,
                        endHalf,
                        color,
                        border,
                        isBooking,
                        retreatTag: res.retreat_id ? (retreatTags.get(res.retreat_id) || null) : null,
                        // Гость без события: обычный «Гость» без ретрита. Команда, волонтёры и важные
                        // гости и так выделены своими категориями. В шахматке — точечная рамка.
                        isSelf: !res.retreat_id && res.category_id === GUEST_CATEGORY_ID,
                        isCheckedOut: res.status === 'checked_out',
                        joinRight: !!contPart,
                        joinLeft: !!predPart,
                        // Первая часть за левым краем — у продолжения пишем и имя
                        predHidden: !!predPart && dateToDayIndex(res.check_in) <= 0,
                        // Уже выселенных не помечаем: прожил — значит, приезжал
                        isDealCancelled: !!(res.vaishnava_id && res.retreat_id && res.status !== 'checked_out'
                            && cancelledDealsSet.has(`${res.vaishnava_id}_${res.retreat_id}`)),
                        hasDebt: debtorsSet.has(finKey(res)),
                        hasCredit: creditorsSet.has(finKey(res)),
                        specialNeeds: (res.vaishnava_id && res.retreat_id
                            && specialNeedsMap.get(`${res.vaishnava_id}_${res.retreat_id}`)) || null,
                        // Сырые данные для модалки
                        rawData: res
                    };

                    // Уборка после выезда (не для временных зданий)
                    // Обычный выезд (endHalf=0): уборка со второй половины дня выезда
                    // Поздний выезд (endHalf=1): уборка с первой половины СЛЕДУЮЩЕГО дня
                    // ВАЖНО: уборка создаётся только если нет пересекающихся проживаний с более поздним выездом
                    let cleaningEntry = null;
                    const hasOthersStayingLonger = roomResidents.some(other => {
                        if (other.id === res.id) return false;
                        // Проверяем пересечение периодов проживания
                        const overlaps = other.check_in < res.check_out &&
                                         (other.check_out === null || other.check_out > res.check_in);
                        // И что другой выезжает позже
                        const staysLonger = other.check_out === null || other.check_out > res.check_out;
                        return overlaps && staysLonger;
                    });
                    if (res.check_out && !building.isTemporary && !hasOthersStayingLonger && !contPart) {
                        let cleaningStartDay, cleaningStartHalf, cleaningEndDay, cleaningEndHalf;

                        if (endHalf === 0) {
                            // Обычный выезд — уборка начинается во второй половине дня выезда
                            cleaningStartDay = endDay;
                            cleaningStartHalf = 1;
                            cleaningEndDay = endDay + 1;
                            cleaningEndHalf = 0;
                        } else {
                            // Поздний выезд — уборка начинается на следующий день
                            cleaningStartDay = endDay + 1;
                            cleaningStartHalf = 0;
                            cleaningEndDay = endDay + 1;
                            cleaningEndHalf = 1;
                        }

                        // Если уборка попадает в диапазон отображения — показываем (выполненные тоже, но не удалённые)
                        if (cleaningStartDay < DAYS_TO_SHOW && !res.cleaning_skipped) {
                            const autoCleaningId = 'cleaning-' + res.id;
                            cleaningEntry = {
                                id: autoCleaningId,
                                cleaningId: autoCleaningId,
                                residentId: res.id, // для обновления cleaning_done
                                name: '<svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.286 6.857L21 12l-5.714 2.143L13 21l-2.286-6.857L5 12l5.714-2.143L13 3z"/></svg>',
                                startDay: cleaningStartDay,
                                startHalf: cleaningStartHalf,
                                endDay: Math.min(cleaningEndDay, DAYS_TO_SHOW - 1),
                                endHalf: cleaningEndDay >= DAYS_TO_SHOW ? 1 : cleaningEndHalf,
                                isCleaning: true,
                                isAutoCleaning: true,
                                isCompleted: res.cleaning_done || false,
                                rawData: {
                                    room_id: room.id,
                                    start_date: formatDateYMD(getDateForDay(cleaningStartDay)),
                                    end_date: formatDateYMD(getDateForDay(cleaningEndDay))
                                }
                            };
                        }
                    }

                    // Ищем свободное место для этого периода
                    let placed = false;
                    let placedBed = null;
                    const predBed = predPart && bedOf.get(predPart.id);
                    // На доп. кровати — только её строка, остальные — только основные места (854)
                    const pool = res.extra_bed && tempExtraBed ? [tempExtraBed] : regularBeds;
                    for (const bed of (predBed && pool.includes(predBed) ? [predBed, ...pool.filter(b => b !== predBed)] : pool)) {
                        const hasOverlap = bed.guests.some(g => {
                            if (g.isCleaning) return false; // Уборка не блокирует
                            const gStart = g.startDay * 2 + g.startHalf;
                            const gEnd = g.endDay * 2 + g.endHalf;
                            const rStart = guest.startDay * 2 + guest.startHalf;
                            const rEnd = guest.endDay * 2 + guest.endHalf;
                            return !(rEnd < gStart || rStart > gEnd);
                        });

                        if (!hasOverlap) {
                            bed.guests.push(guest);
                            // Сохраняем в хранилище с контекстом
                            guestsMap.set(guest.id, { ...guest, buildingName: Layout.getName(building), roomName: room.number });
                            placedBed = bed;
                            placed = true;
                            break;
                        }
                    }

                    // Если чисто свободного места нет — на кровать с наименьшим пересечением (в полуднях).
                    // Раньше клали всех на первую: при смене жильцов в один день (старые выезжают
                    // после 14:00, новые заезжают днём) новые плашки ложились друг на друга и
                    // пропадали из вида (ГД №1 и №22, 16.11.2026)
                    if (!placed && pool.length > 0) {
                        const rS = guest.startDay * 2 + guest.startHalf, rE = guest.endDay * 2 + guest.endHalf;
                        const пересечение = bed => bed.guests.reduce((sum, g) => g.isCleaning ? sum
                            : sum + Math.max(0, Math.min(rE, g.endDay * 2 + g.endHalf) - Math.max(rS, g.startDay * 2 + g.startHalf) + 1), 0);
                        placedBed = pool.reduce((best, bed) => пересечение(bed) < пересечение(best) ? bed : best, pool[0]);
                        // Кто-то на этом месте начинается в той же половине дня — плашка спряталась бы
                        // под ним (рисуется одна на клетку). Начинаем её с первой свободной половины
                        // (ранний заезд Екатерины Малыгиной, пока четверо ещё уезжали, ГД 24, 03.12)
                        const занятоДо = placedBed.guests.filter(g => !g.isCleaning
                            && g.startDay * 2 + g.startHalf <= rS && g.endDay * 2 + g.endHalf >= rS)
                            .reduce((m, g) => Math.max(m, g.endDay * 2 + g.endHalf), -1);
                        if (занятоДо >= rS && занятоДо < rE) {
                            guest.startDay = Math.floor((занятоДо + 1) / 2);
                            guest.startHalf = (занятоДо + 1) % 2;
                        }
                        placedBed.guests.push(guest);
                        guestsMap.set(guest.id, { ...guest, buildingName: Layout.getName(building), roomName: room.number });
                    }

                    if (placedBed) bedOf.set(res.id, placedBed);

                    // Добавляем автоуборку в cleaningsMap (не в beds!)
                    if (cleaningEntry) {
                        cleaningsMap.set(cleaningEntry.id, {
                            ...cleaningEntry,
                            roomId: room.id,
                            buildingName: Layout.getName(building),
                            roomName: room.number,
                            isAuto: true,
                            residentId: res.id
                        });
                        roomCleaningsList.push(cleaningEntry);
                    }
                });

                // «Номер целиком» (724): остальные кровати номера на эти даты — штрихованная
                // полоса без клика, чтобы никого не подселили (база всё равно не даст)
                beds.flatMap(b => b.guests).filter(g => !g.isCleaning && g.rawData?.whole_room).forEach(g => {
                    const gS = g.startDay * 2 + g.startHalf, gE = g.endDay * 2 + g.endHalf;
                    beds.forEach(bed => {
                        const busy = bed.guests.some(x => !x.isCleaning
                            && !(gE < x.startDay * 2 + x.startHalf || gS > x.endDay * 2 + x.endHalf));
                        if (!busy) bed.guests.push({ id: `whole-${g.id}-${bed.bedIndex}`, isWholeShadow: true,
                            name: g.name, startDay: g.startDay, startHalf: g.startHalf, endDay: g.endDay, endHalf: g.endHalf,
                            color: g.color, rawData: {} });
                    });
                });

                // Добавляем ручные уборки
                const roomCleanings = cleaningsByRoom[room.id] || [];
                roomCleanings.forEach(c => {
                    const startDay = Math.max(0, dateToDayIndex(c.start_date));
                    const endDay = Math.min(DAYS_TO_SHOW - 1, dateToDayIndex(c.end_date));

                    if (startDay > DAYS_TO_SHOW - 1 || endDay < 0) return;

                    // Определяем половины дня:
                    // - linen: только первая половина дня (0-0)
                    // - cleaning с start_date === end_date: обе половины одного дня (0-1)
                    // - cleaning с end_date = start_date + 1: вторая половина первого + первая второго (1-0)
                    const isBedding = c.type === 'linen';
                    const sameDay = c.start_date === c.end_date;
                    let startHalf, endHalf;
                    if (isBedding) {
                        startHalf = 0;
                        endHalf = 0; // только первая половина
                    } else if (sameDay) {
                        startHalf = 0;
                        endHalf = 1;
                    } else {
                        startHalf = 1;
                        endHalf = 0;
                    }

                    // Иконка зависит от типа
                    const icon = isBedding
                        ? '<svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M4 6h16M4 10h16M4 14h16M4 18h16"/></svg>'
                        : '<svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.286 6.857L21 12l-5.714 2.143L13 21l-2.286-6.857L5 12l5.714-2.143L13 3z"/></svg>';

                    const cleaningEntry = {
                        id: 'manual-cleaning-' + c.id,
                        cleaningId: c.id,
                        name: icon,
                        type: c.type || 'cleaning',
                        startDay,
                        startHalf,
                        endDay,
                        endHalf,
                        isCleaning: true,
                        isManualCleaning: true,
                        isCompleted: c.completed || false,
                        rawData: c
                    };

                    // Сохраняем в хранилище с контекстом
                    cleaningsMap.set(c.id, {
                        ...cleaningEntry,
                        roomId: room.id,
                        buildingName: Layout.getName(building),
                        roomName: room.number
                    });

                    roomCleaningsList.push(cleaningEntry);
                });

                // Неубранные места (902): место, где лежит полоса выехавшего; не нашли — на номер
                const rst = roomStatusMap.get(room.id);
                let dirtyOrphans = 0;
                const markDirty = (bed, id) => { bed.dirty = true; (bed.dirtyIds ||= []).push(id); };
                const уехалиРаньше = [];
                rst?.dirtyResIds.forEach(id => {
                    const bed = bedOf.get(id);
                    if (rst.dirtyWholeIds.has(id)) regularBeds.forEach(b => markDirty(b, id));
                    else if (bed) markDirty(bed, id);
                    else уехалиРаньше.push(id);
                });
                // Выехал раньше видимого периода — полосы на экране нет: берём ещё не отмеченное
                // место, сначала то, где сейчас никто не живёт (Коттедж 2 №5, ВГ 25.12)
                уехалиРаньше.forEach(id => {
                    const чистые = regularBeds.filter(b => !b.dirty);
                    const bed = чистые.find(b => !b.guests.some(g => !g.isBooking && !g.isCheckedOut)) || чистые[0];
                    if (bed) markDirty(bed, id); else dirtyOrphans++;
                });

                return {
                    id: room.id,
                    name: room.number,
                    beds,
                    dirtyOrphans,
                    cleanings: roomCleaningsList // Уборки на уровне комнаты
                };
            })
        };
    }).filter(b => b.rooms.length > 0);
}

// Получить дату для дня
function getDateForDay(dayIndex) {
    const date = new Date(baseDate);
    date.setDate(baseDate.getDate() + dayIndex);
    return date;
}

// Проверка выходного
function isWeekend(dayIndex) {
    const date = getDateForDay(dayIndex);
    const day = date.getDay();
    return day === 0 || day === 6;
}

// Проверка Экадаши
function isEkadashi(dayIndex) {
    return ekadashiDays.has(dayIndex);
}

// Получить день недели
function getWeekdayName(dayIndex) {
    const days = DateUtils.dayNamesShort[Layout.currentLang] || DateUtils.dayNamesShort.ru;
    const date = getDateForDay(dayIndex);
    return days[date.getDay()];
}

// Переключить сворачивание здания
function toggleBuilding(buildingId) {
    if (collapsedBuildings.has(buildingId)) {
        collapsedBuildings.delete(buildingId);
    } else {
        collapsedBuildings.add(buildingId);
    }
    renderTable();
}

// Переключить сворачивание номера
function toggleRoom(roomId) {
    if (collapsedRooms.has(roomId)) {
        collapsedRooms.delete(roomId);
    } else {
        collapsedRooms.add(roomId);
    }
    renderTable();
}

// Свернуть все номера (здания остаются развёрнутыми)
function collapseAllRooms() {
    collapsedBuildings.clear();
    collapsedRooms.clear();
    timelineData.buildings.forEach(building => {
        building.rooms.forEach(room => {
            collapsedRooms.add(room.id);
        });
    });
    renderTable();
}

// Свернуть всё (включая здания)
function collapseAllBuildings() {
    collapsedBuildings.clear();
    collapsedRooms.clear();
    collapsedBuildings.add(SELF_GROUP_ID);
    collapsedBuildings.add(SELF_TEAM_ID);
    timelineData.buildings.forEach(building => {
        collapsedBuildings.add(building.id);
        building.rooms.forEach(room => {
            collapsedRooms.add(room.id);
        });
    });
    renderTable();
}

// Развернуть всё
function expandAll() {
    collapsedBuildings.clear();
    collapsedRooms.clear();
    renderTable();
}

// Текущий контекст модалки
let modalContext = null;

// Форматировать дату для input[type="date"]
function formatDateForInput(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

// Открыть модалку действий
function openActionModal(dayIndex, roomId, buildingName, roomName, bedName, halfIndex = 0, extraBed = false) {
    // Проверка прав на редактирование
    if (!canEditTimeline()) return;

    const checkInDate = getDateForDay(dayIndex);
    const checkOutDate = getDateForDay(dayIndex + 1);

    // Сохраняем контекст (сбрасываем флаг конвертации)
    // extraBed — место на временной доп. кровати мероприятия (854)
    modalContext = { dayIndex, halfIndex, roomId, buildingName, roomName, bedName, isConversion: false,
        extraBed, extraRetreatId: extraBed ? extraBedRetreat?.id || null : null };

    // Заполняем поля
    const location = extraBed
        ? `${buildingName} → ${roomName} → ${tf('timeline_extra_bed', 'Доп. кровать')}`
        : bedName
        ? `${buildingName} → ${roomName} → ${t('timeline_bed')} ${bedName}`
        : `${buildingName} → ${roomName}`;
    document.getElementById('modalLocation').textContent = location;
    document.getElementById('modalCheckIn').value = formatDateForInput(checkInDate);
    document.getElementById('modalCheckOut').value = formatDateForInput(checkOutDate);

    // Показываем экран выбора действия
    showActionScreen();

    // Открываем модалку
    document.getElementById('actionModal').showModal();
}

// Загрузка справочников
async function loadDictionaries() {
    const [catData, vaishnavasRes] = await Promise.all([
        // _v2: новые категории волонтёров (697) — не ждать часа старого кэша
        Cache.getOrLoad('resident_categories_v2', async () => {
            const { data, error } = await Layout.db.from('resident_categories').select('*').order('sort_order');
            if (error) { console.error('Error loading resident_categories:', error); return null; }
            return (data || []).filter(c => (c.sort_order || 0) < 999);
        }),
        Utils.fetchAll((from, to) => Layout.db.from('vaishnavas').select('id, spiritual_name, first_name, last_name, gender, phone, telegram, telegram_username, birth_date, status, parent_id, department_id, citizenship, service').eq('is_deleted', false).order('spiritual_name').range(from, to)),
        Layout.db.from('fin_departments').select('id, name_ru:name, for_people').order('name')
            .then(({ data, error }) => { if (error) console.error('departments:', error); departments = data || []; })
    ]);
    categories = catData || [];
    vaishnavas = vaishnavasRes.data || [];
    const deptOptions = '<option value="">—</option>'
        + departments.filter(d => d.for_people).map(d => `<option value="${d.id}">${e(Layout.getName(d))}</option>`).join('');
    ['bookingDepartment', 'checkinDepartment'].forEach(id => {
        const sel = document.getElementById(id);
        if (sel) sel.innerHTML = deptOptions;
    });

    // Заполняем категории
    const catSelect = document.getElementById('checkinCategory');
    catSelect.innerHTML = '<option value="">—</option>' +
        categories.map(c => `<option value="${c.id}">${Layout.getName(c)}</option>`).join('');
    const bookingCatSelect = document.getElementById('bookingCategory');
    if (bookingCatSelect) bookingCatSelect.innerHTML = catSelect.innerHTML;

    // Рендерим легенду
    renderLegend();
}

// Легенда цветов
function renderLegend() {
    const legend = document.getElementById('legend');

    // Категории заселений
    const categoriesHtml = categories.map(c => {
        const color = c.color || '#3b82f6';
        return `<div class="flex items-center gap-1 whitespace-nowrap">
            <span class="w-3 h-3 rounded shrink-0" style="background: ${color}; border: 1px solid rgba(0,0,0,0.15);"></span>
            <span class="text-xs text-gray-600">${Layout.getName(c)}</span>
        </div>`;
    }).join('');

    // Бронирования (штриховка)
    const bookingHtml = `<div class="flex items-center gap-1 whitespace-nowrap">
        <span class="w-3 h-3 rounded" style="background: repeating-linear-gradient(45deg, #9dc1f7, #9dc1f7 2px, #e3edfd 2px, #e3edfd 4px); border: 1px dashed #1e40af;"></span>
        <span class="text-xs text-gray-600">${t('timeline_booking')}</span>
    </div>`;

    // Уборка и бельё
    const cleaningHtml = `<div class="flex items-center gap-1 whitespace-nowrap">
        <span class="w-3 h-3 rounded" style="background: #9ca3af;"></span>
        <span class="text-xs text-gray-600">${t('timeline_cleaning')}</span>
    </div>
    <div class="flex items-center gap-1 whitespace-nowrap">
        <span class="w-3 h-3 rounded" style="background: #06b6d4;"></span>
        <span class="text-xs text-gray-600">${t('timeline_bedding')}</span>
    </div>
    <div class="flex items-center gap-1 whitespace-nowrap">
        <span class="w-3 h-3 rounded" style="background: #22c55e;"></span>
        <span class="text-xs text-gray-600">${t('timeline_done')}</span>
    </div>`;

    // Гость без события — человечек перед именем (компактная легенда, как у остальных)
    const selfLabelRaw = t('timeline_self_guest');
    const selfLabel = selfLabelRaw === 'timeline_self_guest' ? 'Гость без события' : selfLabelRaw;
    const selfHtml = `<div class="flex items-center gap-1 whitespace-nowrap" title="Гость без события — приехал не на ретрит и не на мероприятие">
        <span class="w-3 h-3 rounded shrink-0 flex items-center justify-center" style="background: #3b82f6; color: #fff;">${SELF_ICON}</span>
        <span class="text-xs text-gray-600">${selfLabel}</span>
    </div>`;

    // Группа, где один платит за нескольких (1006)
    const payGroupHtml = `<div class="flex items-center gap-1 whitespace-nowrap">
        <span class="h-3 px-0.5 rounded shrink-0 flex items-center justify-center gap-0.5 text-[9px] font-bold leading-none" style="background: #3b82f6; color: #fff;">${GROUP_ICON}G</span>
        <span class="text-xs text-gray-600">${e(tf('timeline_pay_together', 'Платят вместе'))}</span>
    </div>`;

    // Пропуск питания — крестик на полосе (ВГ 08.10)
    const notEatingHtml = `<div class="flex items-center gap-1 whitespace-nowrap">
        <span class="w-3 h-3 rounded shrink-0 flex items-center justify-center legend-away" style="background: #0e9f6e; color: #fff;">${AWAY_X}</span>
        <span class="text-xs text-gray-600">${e(tf('timeline_not_eating', 'Не ест'))}</span>
    </div>`;

    legend.innerHTML = categoriesHtml + selfHtml + payGroupHtml + bookingHtml + notEatingHtml + cleaningHtml;
    document.getElementById('btColorsText').textContent = tf('board_colors', 'Цвета');
}

// Переключение экранов
function showActionScreen() {
    document.getElementById('actionScreen').classList.remove('hidden');
    document.getElementById('checkinScreen').classList.add('hidden');
    document.getElementById('bookingScreen').classList.add('hidden');
    // Без номера (самостоятельное проживание): уборка, бельё и ремонт не нужны,
    // «Заселить» = человек уже здесь, заезд отмечается сразу
    const isSelf = !!modalContext?.isSelf;
    document.querySelectorAll('#actionScreen [data-room-only]').forEach(b => b.classList.toggle('hidden', isSelf));
    document.querySelectorAll('#actionScreen [data-self-guests-only]').forEach(b =>
        b.classList.toggle('hidden', !isSelf || modalContext.selfKind === 'team'));
    document.getElementById('actionCheckinLabel').textContent = isSelf
        ? tf('timeline_self_here', 'Уже здесь (заехал)') : t('timeline_checkin');
    document.getElementById('bookingChoice')?.classList.add('hidden');
}

// «Забронировать» → выбор: человек или семья (форма брони в этот номер) или группа
function toggleBookingChoice() {
    document.getElementById('bookingChoice').classList.toggle('hidden');
}

// Окно «Регистрация группы» (js/group-booking.js): даты с экрана действия, этот номер уже отмечен
function openGroupBooking(bookingId = null) {
    if (!canEditTimeline()) return;
    const opts = { onSaved: async () => { await loadTimelineData(); renderTable(); loadStayAlerts(); } };
    if (bookingId) opts.bookingId = bookingId;
    else Object.assign(opts, {
        checkIn: document.getElementById('modalCheckIn').value,
        checkOut: document.getElementById('modalCheckOut').value,
        roomId: modalContext?.roomId || null,
        selfCount: modalContext?.isSelf ? 1 : 0
    });
    document.getElementById('actionModal').close();
    document.getElementById('residentModal').close();
    GroupBooking.open(opts);
}

function showCheckinForm() {
    document.getElementById('actionScreen').classList.add('hidden');
    document.getElementById('checkinScreen').classList.remove('hidden');
    document.getElementById('bookingScreen').classList.add('hidden');

    // Копируем данные
    document.getElementById('checkinLocation').textContent =
        document.getElementById('modalLocation').textContent;
    document.getElementById('checkinDateIn').value =
        document.getElementById('modalCheckIn').value;
    document.getElementById('checkinDateOut').value =
        document.getElementById('modalCheckOut').value;

    // Сбрасываем форму
    document.getElementById('checkinForm').reset();
    ArrivalTime.fromPlace(document.getElementById('checkinArrivalTime'), document.getElementById('checkinDepartureTime'));
    delete document.querySelector('#checkinForm [data-prasad-meals]').dataset.byGroup;
    document.getElementById('checkinDateIn').value =
        document.getElementById('modalCheckIn').value;
    document.getElementById('checkinDateOut').value =
        document.getElementById('modalCheckOut').value;

    // Сбрасываем выбор вайшнава
    clearVaishnavSelection();

    // «+ Добавить» в блоке «Самостоятельное проживание» — та же форма, но без номера
    const isSelf = !!modalContext.isSelf;
    // Доп. кровать — одно место, остальным можно вписать семью
    resetCheckinPeople(!modalContext.extraBed);
    document.getElementById('checkinTitle').textContent = isSelf ? selfBlockLabel(modalContext.selfKind) : t('timeline_checkin_title');
    // Из блока команды — сразу категория «Команда», её можно сменить на «Волонтёр»
    if (isSelf && modalContext.selfKind === 'team') {
        const team = categories.find(c => c.slug === 'team');
        if (team) document.getElementById('checkinCategory').value = team.id;
    }
    // Доп. кровать (854) — сразу мероприятие с «Доп. кроватями»
    if (modalContext.extraRetreatId) {
        fillRetreatSelect(modalContext.extraRetreatId);
        document.getElementById('checkinRetreat').dataset.touched = '1';
    }
    toggleCheckinDept();
    setWholeRoomRow('checkin');
    document.getElementById('checkinSubmit').textContent = isSelf ? tf('timeline_self_add', 'Добавить') : t('timeline_checkin');
}

// Перевод с запасным русским текстом, пока ключа нет в словаре
function tf(key, fallback) {
    const v = t(key);
    return v === key ? fallback : v;
}

function selfBlockLabel(kind = 'guests') {
    return kind === 'team'
        ? tf('timeline_self_block_team', 'Самостоятельное проживание — команда и волонтёры')
        : tf('timeline_self_block_guests', 'Самостоятельное проживание — гости');
}

// Открыть форму добавления в «Самостоятельное проживание» (живёт вне ашрама, может питаться с нами)
function openSelfStayModal(kind = 'guests') {
    if (!canEditTimeline()) return;
    modalContext = { roomId: null, isSelf: true, selfKind: kind, isConversion: false };
    const today = new Date();
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const hint = tf('timeline_self_add_hint', 'без номера — живёт вне ашрама');
    document.getElementById('modalLocation').textContent = `${selfBlockLabel(kind)} (${hint})`;
    document.getElementById('modalCheckIn').value = formatDateForInput(today);
    document.getElementById('modalCheckOut').value = formatDateForInput(tomorrow);
    // Выбор, как у номера: «Уже здесь» (заезд сразу) или «Забронировать» — один человек
    // или группа местами без имён; бронь висит пунктиром, пока не отмечен заезд (ВГ, 01.10)
    showActionScreen();
    document.getElementById('actionModal').showModal();
}

// Окно проживания для записи из блока «Самостоятельное проживание»
function openSelfStay(id) {
    const res = selfStays.find(r => r.id === id && !r.fromCrm);
    if (!res) return;
    const name = (res.vaishnavas ? getVaishnavFullName(res.vaishnavas, '') : '') || res.guest_name || '—';
    openResidentModal({
        id: res.id, name: name !== '—' ? name : selfSeatName(res), isBooking: !res.arrived_at, rawData: res,
        hasDebt: debtorsSet.has(finKey(res)),
        hasCredit: creditorsSet.has(finKey(res))
    }, selfBlockLabel(selfKind(res)), '');
}

function showBookingForm() {
    document.getElementById('actionScreen').classList.add('hidden');
    document.getElementById('checkinScreen').classList.add('hidden');
    document.getElementById('bookingScreen').classList.remove('hidden');

    // Копируем данные
    document.getElementById('bookingLocation').textContent =
        document.getElementById('modalLocation').textContent;
    document.getElementById('bookingDateIn').value =
        document.getElementById('modalCheckIn').value;
    document.getElementById('bookingDateOut').value =
        document.getElementById('modalCheckOut').value;

    // Сбрасываем форму
    document.getElementById('bookingForm').reset();
    ArrivalTime.fromPlace(document.getElementById('bookingArrivalTime'), document.getElementById('bookingDepartureTime'));
    document.getElementById('bookingDateIn').value =
        document.getElementById('modalCheckIn').value;
    document.getElementById('bookingDateOut').value =
        document.getElementById('modalCheckOut').value;

    openMainCard('booking');
    // Гость и ретрит: чистый старт на каждое открытие
    const bookingRetreatSel = document.getElementById('bookingRetreat');
    if (bookingRetreatSel) delete bookingRetreatSel.dataset.touched;
    const bookingCatSel = document.getElementById('bookingCategory');
    if (bookingCatSel) { delete bookingCatSel.dataset.touched; delete bookingCatSel.dataset.auto; }
    resetBookingRetreatAuto();
    clearBookingVaishnavSelection();
    document.getElementById('bookingHandled').classList.remove('hidden');
    BookingContact.fill(document.getElementById('bookingHandledBy'), document.getElementById('bookingContactVia'))
        .then(() => refreshStayForm('booking'));
    const extraPeople = document.getElementById('bookingExtraPeople');
    if (extraPeople) extraPeople.innerHTML = '';
    resetBookingKids();
    document.getElementById('bookingServesList').innerHTML = '';
    delete document.getElementById('bookingForm').beds_count.dataset.manual;

    // Бронь без номера: группа местами без имён или один человек (ВГ, 01.10)
    const isSelf = !!modalContext?.isSelf;
    document.getElementById('bookingTitle').textContent = isSelf
        ? `${tf('timeline_booking_title', 'Бронирование')}: ${selfBlockLabel(modalContext.selfKind)}`
        : t('timeline_booking_title');
    document.getElementById('bookingSelfHint').classList.toggle('hidden', !isSelf);
    if (isSelf && modalContext.selfKind === 'team' && bookingCatSel) {
        const team = categories.find(c => c.slug === 'team');
        if (team) { bookingCatSel.value = team.id; bookingCatSel.dataset.touched = '1'; }
    }
    // Доп. кровать (854) — сразу мероприятие с «Доп. кроватями», одно место
    if (modalContext?.extraRetreatId && bookingRetreatSel) {
        fillBookingRetreatSelect(modalContext.extraRetreatId);
        bookingRetreatSel.dataset.touched = '1';
    }
    toggleBookingStaffFields();
    setBookingEditMode(false);
    setWholeRoomRow('booking');
}

// «Номер целиком» в форме: только у места в номере, не у доп. кровати мероприятия
function setWholeRoomRow(prefix, checked = false) {
    const show = !!modalContext?.roomId && !modalContext.extraBed;
    document.getElementById(prefix + 'WholeRoomRow').classList.toggle('hidden', !show);
    document.getElementById(prefix + 'Form').whole_room.checked = show && checked;
    refreshStayForm(prefix);
}

// ===== Департамент и служение в брони (ТЗ 01.10, п. 5; ВГ 02.10) =====
// Волонтёр и команда: департамент обязателен, человек обязателен — из справочника или
// вписанное имя, по которому при сохранении создаётся черновая карточка.
// приходящий волонтёр (737) живёт не у нас и платит за прасад сам, но служит в департаменте
const STAFF_CATEGORY_SLUGS = ['team', 'volunteer', 'visiting_volunteer'];
const isStaffCategory = id => STAFF_CATEGORY_SLUGS.includes(categories.find(c => c.id === id)?.slug);
const departmentName = id => { const d = id && departments.find(x => x.id === id); return d ? Layout.getName(d) : ''; };

// Что значит департамент у места: 'staff' — служит в нём (обязателен); 'payer' — гость, необязательное
// «за чей счёт прасад» (ВГ 24.12, мигр. 975); 'none' — не нужен (в ретрите прасад считает ретрит)
function deptMode(categoryId, retreatId) {
    if (isStaffCategory(categoryId)) return 'staff';
    const slug = categories.find(c => c.id === categoryId)?.slug || 'guest';
    return ['guest', 'vip'].includes(slug) && !retreatId ? 'payer' : 'none';
}

// Поле департамента под категорию. Сменился смысл поля — прежний департамент сбрасываем, чтобы
// департамент служения молча не стал плательщиком
function applyDeptMode(sel, mode, staffDefault) {
    if (sel.dataset.mode && sel.dataset.mode !== mode) { sel.value = ''; delete sel.dataset.manual; }
    sel.dataset.mode = mode;
    if (mode === 'staff' && !sel.value) sel.value = staffDefault || '';
}
const cardDepartment = id => (id && vaishnavas.find(v => v.id === id)?.department_id) || '';
const deptModeLabel = mode => mode === 'payer' ? tf('timeline_prasad_payer', 'За чей счёт прасад') : tf('department', 'Департамент');

// Роль первого человека формы: prefix — booking | checkin
function toggleRoleFields(prefix, rowId) {
    const sel = document.getElementById(prefix + 'Department');
    const row = document.getElementById(rowId);
    if (!sel || !row) return;
    const mode = deptMode(document.getElementById(prefix + 'Category')?.value, document.getElementById(prefix + 'Retreat')?.value);
    applyDeptMode(sel, mode, cardDepartment(document.getElementById(prefix + 'VaishnavId')?.value));
    row.classList.toggle('hidden', mode === 'none');
    sel.closest('.form-control').querySelector('.label-text').textContent = deptModeLabel(mode);
    document.getElementById(prefix + 'Service').closest('.form-control').classList.toggle('hidden', mode !== 'staff');
    syncPersonRoles(prefix);
}

const toggleCheckinDept = () => toggleRoleFields('checkin', 'checkinDeptRow');

function toggleBookingStaffFields() {
    toggleRoleFields('booking', 'bookingStaffFields');
    renderBookingServes();
    updateBookingNewPersonHint();
}
['booking', 'checkin'].forEach(prefix => document.getElementById(prefix + 'Department')
    ?.addEventListener('change', () => syncPersonRoles(prefix)));

// ===== Роль у каждого добавленного человека (ВГ 24.12): семья едет вместе, а служат по-разному =====
const personRoleHtml = () => `<div class="grid grid-cols-2 gap-3 mt-3" data-role="roleBox">
        <label><span class="sf-label">${e(tf('timeline_category', 'Категория'))}</span>
            <select data-role="cat" class="select select-bordered select-sm w-full">${document.getElementById('bookingCategory').innerHTML}</select></label>
        <label><span class="sf-label" data-role="deptLabel"></span>
            <select data-role="dept" class="select select-bordered select-sm w-full">${document.getElementById('bookingDepartment').innerHTML}</select></label>
        <label><span class="sf-label">${e(tf('service', 'Служение'))}</span>
            <input type="text" data-role="service" class="input input-bordered input-sm w-full" placeholder="${e(tf('timeline_service_placeholder', 'Например: повар'))}" /></label>
    </div>`;

// Карточка добавленного человека: шапка (сворачивает), имя, роль; у брони — ещё «свои даты»
function addPersonCard(prefix, extraHtml = '') {
    const row = document.createElement('div');
    row.className = 'sf-card open';
    row.dataset.personRow = '1';
    row.dataset.personCard = '1';
    row.innerHTML = `<button type="button" class="sf-head" data-action="card-toggle"></button>
        <div class="sf-body">
            <div class="relative flex gap-1">
                <input type="hidden" data-role="id" />
                <input type="text" data-role="name" class="input input-bordered input-sm w-full" autocomplete="off"
                       placeholder="${e(tf('timeline_name_or_new', 'Имя: выберите из списка или впишите новое'))}" />
                <button type="button" class="btn btn-ghost btn-sm" data-action="remove-booking-person">${e(tf('timeline_remove_person', 'Убрать'))}</button>
                <div data-role="suggestions" class="hidden absolute z-50 top-full left-0 right-8 bg-base-100 shadow-lg rounded-lg mt-1 max-h-48 overflow-y-auto border"></div>
            </div>${personRoleHtml()}${extraHtml}
        </div>`;
    // Заполненных сворачиваем в строку, пустых оставляем открытыми
    document.querySelectorAll(`[data-people="${prefix}"] [data-person-card]`).forEach(c => {
        if (c.querySelector('[data-role="name"], input[type="text"][id$="VaishnavSearch"]').value.trim()) c.classList.remove('open');
    });
    document.getElementById(prefix + 'ExtraPeople').appendChild(row);
    syncPersonRole(row, prefix);
    return row;
}

// ===== Вид карточки заселения и брони (ВГ 24.12) =====
// Строка «с какого дня завтрак и обед» — по правилам кухни (ArrivalTime.meals = eating_detail)
function mealDatesText(prefix, from, to, inEl, outEl, withTimeHint = true) {
    const form = document.getElementById(prefix + 'Form');
    const byGroup = form.querySelector('[data-by-group="1"]');
    if (!from || byGroup) return '';
    if (form.meal_type?.value === 'self' || (!form.breakfast.checked && !form.lunch.checked)) {
        return tf('timeline_meals_none', 'Кухня этого человека не считает');
    }
    const m = ArrivalTime.meals(from, to || null, ArrivalTime.get(inEl), ArrivalTime.get(outEl));
    const part = (name, on, [a, b]) => {
        if (!on) return `${name}: ${tf('timeline_meal_off', 'нет')}`;
        if (b && a > b) return `${name}: ${tf('timeline_meal_off', 'нет')}`;
        if (a === b) return `${name}: ${DateUtils.formatShort(a)}`;
        return b ? `${name}: ${DateUtils.formatShort(a)} — ${DateUtils.formatShort(b)}`
            : `${name}: ${tf('timeline_meal_from', 'с')} ${DateUtils.formatShort(a)}`;
    };
    const text = `${part(tf('breakfast', 'Завтрак'), form.breakfast.checked, m.breakfast)} · ${part(tf('lunch', 'Обед'), form.lunch.checked, m.lunch)}`;
    return text + (withTimeHint && !ArrivalTime.get(inEl).time
        ? `. ${tf('timeline_arrival_time_missing', 'Время заезда не указано')}` : '');
}

function personCardHead(card, prefix) {
    const main = !card.dataset.personRow;
    const q = role => card.querySelector(`[data-role="${role}"]`);
    const el = id => document.getElementById(prefix + id);
    const name = (main ? el('VaishnavSearch') : q('name')).value.trim();
    const catId = (main ? el('Category') : q('cat')).value;
    const deptId = (main ? el('Department') : q('dept')).value;
    const service = (main ? el('Service') : q('service')).value.trim();
    const mode = deptMode(catId, el('Retreat').value);
    const cat = categories.find(c => c.id === catId) || categories.find(c => c.slug === 'guest');
    const sub = [];
    if (mode === 'staff') sub.push(deptId ? departmentName(deptId) : tf('timeline_dept_missing', 'департамент не указан'), service);
    if (mode === 'payer' && deptId) sub.push(`${tf('timeline_prasad_payer', 'За чей счёт прасад')}: ${departmentName(deptId)}`);
    if (q('own')?.checked) {
        const t = r => ArrivalTime.get(q(r)).time;
        const d = (r, time) => q(r).value ? DateUtils.formatShort(q(r).value) + (time ? ` ~${time.slice(0, 5)}` : '') : '…';
        sub.push(`${d('in', t('arrTime'))} — ${d('out', t('depTime'))}`);
    }
    const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '?';
    card.querySelector('.sf-head').innerHTML = `<span class="sf-ava">${e(initials)}</span>
        <span class="flex-1 min-w-0"><span class="block font-medium truncate">${e(name || tf('timeline_no_name_yet', 'Имя не указано'))}</span>
            <span class="block sf-sub truncate">${e(sub.filter(Boolean).join(' · '))}</span></span>
        ${cat ? `<span class="sf-cat"><i style="background:${Utils.isValidColor(cat.color) ? cat.color : '#ccc'}"></i>${e(Layout.getName(cat))}</span>` : ''}
        <svg class="sf-chev w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7"/></svg>`;
}

// Всё, что выводится из полей: шапки людей, дни прасада, содержимое свёрнутого, итог внизу
function refreshStayForm(prefix) {
    const form = document.getElementById(prefix + 'Form');
    const people = document.querySelector(`[data-people="${prefix}"]`);
    const cards = [...people.querySelectorAll('[data-person-card]')];
    people.classList.toggle('single', cards.length === 1);
    cards.forEach(c => {
        personCardHead(c, prefix);
        const own = c.querySelector('[data-role="own"]');
        if (own) c.querySelector('[data-role="meals"]').textContent = own.checked
            ? mealDatesText(prefix, c.querySelector('[data-role="in"]').value, c.querySelector('[data-role="out"]').value,
                c.querySelector('[data-role="arrTime"]'), c.querySelector('[data-role="depTime"]'), false) : '';
    });
    const from = form.check_in.value, to = form.check_out.value;
    form.querySelector('[data-meal-dates]').textContent = mealDatesText(prefix, from, to,
        document.getElementById(prefix + 'ArrivalTime'), document.getElementById(prefix + 'DepartureTime'));

    const more = prefix === 'booking'
        ? [form.contact_name.value, form.contact_phone.value, form.contact_telegram.value, form.name.value, form.notes.value]
        : [form.notes.value];
    if (prefix === 'booking' && !document.getElementById('bookingHandled').classList.contains('hidden')) {
        const handled = BookingContact.handledText(form.handled_by, form.contact_via);
        if (handled) more.splice(3, 0, `${tf('booking_handled_by', 'Договаривался')}: ${handled}`);
        const card = vaishnavas.find(v => v.id === form.vaishnava_id.value);
        if (!BookingContact.isPast(to) && !form.contact_phone.value.trim() && !form.contact_telegram.value.trim() && !cardHasContact(card))
            more.unshift('⚠ ' + tf('booking_no_guest_contact', 'Нет контакта гостя'));
    }
    form.querySelector('.sf-more-sum').textContent = more.map(v => v.trim()).filter(Boolean).join(' · ') || tf('timeline_not_filled', 'не заполнено');

    // Мест может быть больше, чем вписанных людей — считаем места
    const n = prefix === 'booking' && !modalContext?.editResidentId
        ? Math.max(parseInt(form.beds_count.value) || 1, cards.length) : cards.length;
    const nights = from && to && to >= from
        ? Math.round((DateUtils.parseDate(to) - DateUtils.parseDate(from)) / 86400000) : null;
    form.querySelector('.sf-total').textContent = `${tf('timeline_group_people', 'Людей')}: ${n}`
        + (nights === null ? '' : ` · ${tf('timeline_nights', 'ночей')}: ${nights}`)
        + (form.whole_room.checked ? ` · ${tf('timeline_whole_room_short', 'номер целиком')}` : '');
}
['booking', 'checkin'].forEach(prefix => {
    const form = document.getElementById(prefix + 'Form');
    ['input', 'change'].forEach(type => form.addEventListener(type, () => refreshStayForm(prefix)));
    form.addEventListener('click', ev => {
        const head = ev.target.closest('[data-action="card-toggle"]');
        if (head) head.closest('[data-person-card]').classList.toggle('open');
    });
    // Незаполненное обязательное поле в свёрнутом блоке — раскрываем, иначе браузер молча не сохранит
    form.addEventListener('invalid', ev => {
        ev.target.closest('details')?.setAttribute('open', '');
        ev.target.closest('[data-person-card]')?.classList.add('open');
    }, true);
});

// Контакт свёрнут: не указан — это первый человек брони
function fillBookingContact() {
    const contact = document.getElementById('bookingContactName');
    if (contact.required && !contact.value.trim()) contact.value = document.getElementById('bookingVaishnavSearch').value.trim();
}

// Пока роль не правили руками (и она не взята из карточки), она как у первого человека
function syncPersonRole(row, prefix) {
    const cat = row.querySelector('[data-role="cat"]'), dept = row.querySelector('[data-role="dept"]');
    if (!cat) return;
    const mainCat = document.getElementById(prefix + 'Category').value;
    const mainDept = document.getElementById(prefix + 'Department').value;
    if (cat.dataset.manual !== '1') cat.value = mainCat;
    const mode = deptMode(cat.value, document.getElementById(prefix + 'Retreat')?.value);
    applyDeptMode(dept, mode, '');
    if (mode === 'staff' && dept.dataset.manual !== '1') {
        dept.value = cardDepartment(row.querySelector('[data-role="id"]').value)
            || (isStaffCategory(mainCat) ? mainDept : '') || '';
    }
    dept.closest('label').classList.toggle('hidden', mode === 'none');
    row.querySelector('[data-role="deptLabel"]').textContent = deptModeLabel(mode);
    row.querySelector('[data-role="service"]').closest('label').classList.toggle('hidden', mode !== 'staff');
}
function syncPersonRoles(prefix) {
    document.querySelectorAll(`#${prefix}ExtraPeople [data-person-row]`).forEach(row => syncPersonRole(row, prefix));
    refreshStayForm(prefix);
}

function readPersonRole(row, prefix) {
    const category_id = row.querySelector('[data-role="cat"]').value || null;
    const mode = deptMode(category_id, document.getElementById(prefix + 'Retreat')?.value);
    return {
        category_id,
        department_id: mode === 'none' ? null : (row.querySelector('[data-role="dept"]').value || null),
        service: mode === 'staff' ? (row.querySelector('[data-role="service"]').value.trim() || null) : null
    };
}

// Волонтёр или команда без департамента — назвать, у кого не указан
function rolesHaveDepartment(people) {
    const bad = people.find(p => isStaffCategory(p.category_id) && !p.department_id);
    if (!bad) return true;
    document.querySelectorAll('#actionModal [data-person-card]').forEach(c => c.classList.add('open'));
    Layout.showNotification((bad.name ? bad.name + ': ' : '')
        + tf('timeline_department_required', 'Выберите департамент: у волонтёра и команды он обязателен'), 'error');
    return false;
}

// ===== «Волонтёр ретрита» (мигр. 697, ВГ + Ачинтья Кришна 15.10) =====
// В брони отмечаются ретриты, на которые приехал служить (наши и сторонние): его питание за весь
// приезд — расход в себестоимости прасада этих ретритов. Список — ретриты в даты брони + уже отмеченные.
const categorySlug = id => categories.find(c => c.id === id)?.slug;
const isServesCategory = id => categorySlug(id) === 'retreat_volunteer';
// Список ретритов общий на бронь; нужен, если «Волонтёр ретрита» хоть кто-то из людей
const bookingHasServes = () => [document.getElementById('bookingCategory'),
    ...document.querySelectorAll('#bookingExtraPeople [data-role="cat"]')].some(s => isServesCategory(s?.value));
function renderBookingServes(selected) {
    const box = document.getElementById('bookingServesFields');
    const list = document.getElementById('bookingServesList');
    if (!box || !list) return;
    const on = bookingHasServes();
    box.classList.toggle('hidden', !on);
    if (!on && !selected) return;
    const keep = new Set(selected || [...list.querySelectorAll('input:checked')].map(i => i.value));
    const from = document.getElementById('bookingDateIn').value;
    const to = document.getElementById('bookingDateOut').value || from;
    const shown = allRetreats
        .filter(r => keep.has(r.id) || (r.start_date > '2000-01-01' && (!to || r.start_date <= to) && (!from || r.end_date >= from)))
        .sort((a, b) => a.start_date.localeCompare(b.start_date));
    list.innerHTML = shown.length
        ? shown.map(r => `<label class="flex items-center gap-2 text-sm cursor-pointer">
              <input type="checkbox" class="checkbox checkbox-sm" value="${r.id}" ${keep.has(r.id) ? 'checked' : ''}>
              <span>${e(Layout.getName(r))} <span class="opacity-60">${e(DateUtils.formatRange(r.start_date, r.end_date))}</span></span></label>`).join('')
        : `<div class="text-sm opacity-60">${e(tf('timeline_serves_none', 'В даты брони ретритов нет'))}</div>`;
}
const bookingServesIds = () => bookingHasServes()
    ? [...document.querySelectorAll('#bookingServesList input:checked')].map(i => i.value) : [];
// Ретриты не отмечены — сохранить можно, но себестоимость покажет ⚠ (решение ВГ 15.10)
function warnNoServes(categoryId, ids) {
    if (isServesCategory(categoryId) && !ids.length)
        Layout.showNotification(tf('timeline_serves_empty', 'Не отмечены ретриты волонтёра — его питание не попадёт в ретриты, в Себестоимости будет ⚠'), 'warning');
}

// Человек не выбран, но имя вписано: есть похожие в справочнике — просим выбрать,
// нет никого — предупреждаем, что заведём черновую карточку
function updateBookingNewPersonHint() {
    const hint = document.getElementById('bookingNewPersonHint');
    if (!hint) return;
    const chosen = document.getElementById('bookingVaishnavId')?.value;
    const typed = document.getElementById('bookingVaishnavSearch')?.value.trim();
    const found = !chosen && typed ? findPeople(typed) : [];
    if (chosen || !typed) hint.textContent = '';
    else if (found.length) {
        const names = found.slice(0, 3).map(v => getVaishnavFullName(v)).join(', ') + (found.length > 3 ? '…' : '');
        hint.textContent = tf('timeline_person_in_directory', 'Есть в справочнике: {names} — выберите из списка').replace('{names}', () => names);
    } else hint.textContent = tf('timeline_new_person_hint', 'Нет в справочнике — при сохранении будет заведена черновая карточка «{name}»').replace('{name}', () => typed);
    hint.classList.toggle('hidden', !hint.textContent);
}

// ===== Правка брони и проживания (ТЗ 01.10, п. 7) =====
// Кнопка «Изменить» в окне проживания открывает ту же форму «Бронирование» с заполненными
// полями: категория, человек, департамент и служение, даты, ретрит, прасад, примечания,
// название и контакт брони. Номер меняется кнопкой «Перенос» — там подбор свободных мест.
// У брони на несколько мест ретрит и прасад меняются у всех мест; роль (категория, департамент,
// служение), даты и человек — только у этого места (ВГ 24.12).
function setBookingEditMode(on, isLiving) {
    document.getElementById('bookingSubmit').textContent = on ? tf('save', 'Сохранить') : t('add_booking');
    if (on) document.getElementById('bookingTitle').textContent = isLiving
        ? tf('timeline_edit_stay', 'Изменить проживание') : tf('timeline_edit_booking', 'Изменить бронь');
    document.getElementById('bookingBedsRow').classList.toggle('hidden', on);
    // При правке — только этот человек; ещё людей добавляют только в новую бронь
    document.getElementById('bookingAddPerson')?.classList.toggle('hidden', on);
    if (on) { const extra = document.getElementById('bookingExtraPeople'); if (extra) extra.innerHTML = ''; }
    if (!on) {
        document.getElementById('bookingEditGroupHint').classList.add('hidden');
        document.getElementById('bookingContactName').required = true;
    }
}

function bookingBack() {
    if (modalContext?.editResidentId) document.getElementById('actionModal').close();
    else showActionScreen();
}

async function openBookingEdit() {
    if (!currentResident || !canEditTimeline()) return;
    const res = currentResident.rawData;
    const location = document.getElementById('residentModalLocation').textContent;
    document.getElementById('residentModal').close();

    modalContext = { roomId: res.room_id, isSelf: !res.room_id, isConversion: false,
        editResidentId: res.id, editRes: res };
    showBookingForm();
    setBookingEditMode(true, !!res.arrived_at);
    setWholeRoomRow('booking', !!res.whole_room);

    const form = document.getElementById('bookingForm');
    document.getElementById('bookingLocation').textContent = location;
    const catSel = document.getElementById('bookingCategory');
    catSel.value = res.category_id || '';
    catSel.dataset.touched = '1';
    form.name.value = res.bookings?.name || '';
    form.contact_name.value = res.bookings?.contact_name || '';
    form.contact_phone.value = res.bookings?.contact_phone || res.guest_phone || '';
    form.contact_telegram.value = res.bookings?.contact_telegram || '';
    // Контакт обязателен только у брони: у проживания без брони его негде хранить
    document.getElementById('bookingContactName').required = !!res.booking_id;
    document.getElementById('bookingHandled').classList.toggle('hidden', !res.booking_id);
    BookingContact.fill(form.handled_by, form.contact_via, { by: res.bookings?.handled_by || null, via: res.bookings?.contact_via })
        .then(() => refreshStayForm('booking'));
    document.getElementById('bookingDateIn').value = res.check_in || '';
    document.getElementById('bookingDateOut').value = res.check_out || '';
    ArrivalTime.fromPlace(document.getElementById('bookingArrivalTime'), document.getElementById('bookingDepartureTime'), res);
    form.kitchen_note.value = res.kitchen_note || '';
    // «Не питается» (has_meals = false) — галочки сняты: иначе правка любого поля
    // молча вернула бы человека в подсчёт кухни (eating_detail не считает has_meals = false)
    form.breakfast.checked = res.has_meals !== false && res.breakfast !== false;
    form.lunch.checked = res.has_meals !== false && res.lunch !== false;
    form.notes.value = (res.booking_id ? res.bookings?.notes : res.notes) || '';
    resetBookingKids(res);

    // Ретрит — как выбран, подсказка по датам не перебивает
    const retreatSel = document.getElementById('bookingRetreat');
    retreatSel.dataset.touched = '1';
    fillBookingRetreatSelect(res.retreat_id || '');

    if (res.vaishnava_id) {
        if (!vaishnavas.some(v => v.id === res.vaishnava_id) && res.vaishnavas) {
            vaishnavas.push({ id: res.vaishnava_id, ...res.vaishnavas });
        }
        selectBookingVaishnava(res.vaishnava_id);
    } else {
        document.getElementById('bookingVaishnavSearch').value = res.guest_name || '';
    }
    toggleBookingStaffFields();
    document.getElementById('bookingDepartment').value = res.department_id || '';
    document.getElementById('bookingService').value = res.vaishnavas?.service || '';
    renderBookingServes(res.serves_retreat_ids || []);

    // Бронь на несколько мест — подсказка, что меняется у всех
    const hint = document.getElementById('bookingEditGroupHint');
    hint.classList.add('hidden');
    if (res.booking_id) {
        const { count } = await Layout.db.from('residents').select('id', { count: 'exact', head: true })
            .eq('booking_id', res.booking_id).neq('status', 'cancelled');
        modalContext.bookingPlaces = count || 1;
        if (count > 1) {
            hint.textContent = (res.vaishnava_id || res.guest_name
                ? tf('timeline_edit_group_hint', 'В брони {n} мест: ретрит и прасад изменятся у всех мест; категория, департамент, служение, даты и человек — только у этого места.')
                : tf('timeline_edit_group_hint_unnamed', 'В брони {n} мест: ретрит и прасад изменятся у всех мест, категория и департамент — у всех мест без имени, даты — только у этого места.')
            ).replace('{n}', count);
            hint.classList.remove('hidden');
        }
    }
    document.getElementById('actionModal').showModal();
}

async function saveBookingEdit(form) {
    const res = modalContext.editRes;
    const checkIn = form.check_in.value;
    const checkOut = form.check_out.value || null;
    if (!checkIn) { Layout.showNotification(t('specify_checkin_date'), 'error'); return; }
    if (checkOut && checkOut < checkIn) {
        Layout.showNotification(tf('timeline_checkout_before_checkin', 'Выезд не может быть раньше заезда'), 'error');
        return;
    }
    const categoryId = form.category_id.value || null;
    const retreatId = form.retreat_id?.value || null;
    if (retreatDatesMismatch(retreatId, checkIn, checkOut)) {
        Layout.showNotification(retreatDatesMismatchText(), 'warning');
    }
    const staff = isStaffCategory(categoryId);
    // Поле скрыто (ретрит, группа…) — департамент не трогаем, пока категория прежняя
    const departmentId = deptMode(categoryId, retreatId) !== 'none' ? (form.department_id?.value || null)
        : categoryId === res.category_id ? (res.department_id || null) : null;
    const service = staff ? (form.service?.value.trim() || null) : null;
    if (staff && !departmentId) {
        Layout.showNotification(tf('timeline_department_required', 'Выберите департамент: у волонтёра и команды он обязателен'), 'error');
        return;
    }
    const typedName = document.getElementById('bookingVaishnavSearch')?.value.trim() || '';
    let vaishnavaId = form.vaishnava_id?.value || soleSamePersonId(typedName);
    if (staff && !vaishnavaId && !typedName) {
        Layout.showNotification(tf('timeline_person_required', 'Укажите человека: выберите из справочника или впишите имя — заведём черновую карточку'), 'error');
        return;
    }

    // Хватает ли мест в номере на новые даты — проверяет база (запрет накладок, 655):
    // нахлёст не сохранится, в сообщении — номер, ночь и сколько человек

    // Ночи ретрита «весь Гостевой дом» — осознанное подтверждение (668)
    const houseRow = { room_id: res.room_id, check_in: checkIn, check_out: checkOut, retreat_id: retreatId };
    if (HouseGuard.changed(houseRow, res) && !(await HouseGuard.confirmSave([houseRow]))) return;

    // Любой вписанный человек без карточки — черновая карточка (842), не «имя без карточки»
    if (staff || (!vaishnavaId && typedName)) {
        vaishnavaId = await ensurePerson(vaishnavaId, typedName, service, categoryId);
        if (!vaishnavaId) return;
    }
    const breakfast = form.breakfast.checked;
    const lunch = form.lunch.checked;
    const servesIds = bookingServesIds();
    warnNoServes(categoryId, servesIds);

    const place = {
        serves_retreat_ids: servesIds,
        vaishnava_id: vaishnavaId,
        // Имя без карточки — у гостя без справочника; у брони имя берётся из названия брони
        guest_name: vaishnavaId ? null : (typedName || null),
        category_id: categoryId,
        retreat_id: retreatId,
        department_id: departmentId,
        check_in: checkIn,
        check_out: checkOut,
        ...ArrivalTime.toPlace(document.getElementById('bookingArrivalTime'), document.getElementById('bookingDepartureTime')),
        kitchen_note: form.kitchen_note.value.trim() || null,
        breakfast,
        lunch,
        // Правят осознанно — «питается?» больше не «не указано» (случай Ананды Вардханы Свами, 02.10)
        has_meals: breakfast || lunch
    };
    if (!res.booking_id) place.notes = form.notes.value.trim() || null;
    if (!res.booking_id && form.contact_phone.value.trim()) place.guest_phone = form.contact_phone.value.trim();

    // «Номер целиком» — у всех людей брони в номере. Снимаем до новых дат, ставим после
    const wholeRoom = form.whole_room.checked;
    if (res.whole_room && !wholeRoom && !(await applyWholeRoom(res, false))) return;

    const { error } = await Layout.db.from('residents').update(place).eq('id', res.id);
    if (error) { Layout.handleError(error, tf('timeline_edit_booking', 'Изменить бронь')); return; }
    await saveBookingKids([res.id]);

    if (res.booking_id) {
        // Общее для брони — у остальных её мест
        if ((modalContext.bookingPlaces || 1) > 1) {
            const { error: grpError } = await Layout.db.from('residents')
                .update({ retreat_id: retreatId, breakfast, lunch })
                .eq('booking_id', res.booking_id).neq('id', res.id).neq('status', 'cancelled');
            if (grpError) Layout.handleError(grpError, tf('timeline_edit_booking', 'Изменить бронь'));
            // Роль у каждого своя (ВГ 24.12); одинаковая она только у мест без имени
            if (!vaishnavaId && !typedName) {
                const { error: roleError } = await Layout.db.from('residents')
                    .update({ category_id: categoryId, department_id: departmentId, serves_retreat_ids: servesIds })
                    .eq('booking_id', res.booking_id).neq('id', res.id).neq('status', 'cancelled')
                    .is('vaishnava_id', null).is('guest_name', null);
                if (roleError) Layout.handleError(roleError, tf('timeline_edit_booking', 'Изменить бронь'));
            }
        }
        // Даты брони пересчитает база по местам (миграции 583/584)
        const { error: bError } = await Layout.db.from('bookings').update({
            name: form.name.value.trim() || null,
            contact_name: form.contact_name.value.trim() || null,
            contact_phone: form.contact_phone.value.trim() || null,
            contact_telegram: form.contact_telegram.value.trim() || null,
            handled_by: form.handled_by.value || null,
            contact_via: form.contact_via.value || null,
            notes: form.notes.value.trim() || null,
            retreat_id: retreatId
        }).eq('id', res.booking_id);
        if (bError) Layout.handleError(bError, tf('timeline_edit_booking', 'Изменить бронь'));
    }
    if (wholeRoom && !res.whole_room) await applyWholeRoom({ ...res, ...place }, true, typedName);

    await offerRetreatOnAdjacent(vaishnavaId, checkIn, checkOut, retreatId);
    warnOutsideRetreat(retreatId, checkIn, checkOut);
    Layout.showNotification(tf('timeline_edit_saved', 'Изменения сохранены'), 'success');
    document.getElementById('actionModal').close();
    showActionScreen();
    await loadTimelineData();
    renderTable();
    loadStayAlerts();
}

// ===== Поиск вайшнавов =====
// Регистр, «ё», дефисы и лишние пробелы не важны: «нитья виласини» находит «Нитья-виласини»
const personKey = s => (s || '').toLowerCase().replace(/ё/g, 'е').replace(/[\s\-–—]+/g, ' ').trim();

function findPeople(query) {
    const q = personKey(query);
    if (!q) return [];
    const phone = query.trim().toLowerCase();
    return vaishnavas.filter(v => personKey(getVaishnavFullName(v)).includes(q) || (v.phone || '').toLowerCase().includes(phone));
}

// Карточки, у которых вписанное имя совпало целиком: духовное, гражданское или полное
function samePeople(typed) {
    const q = personKey(typed);
    if (!q) return [];
    return vaishnavas.filter(v => [v.spiritual_name, `${v.first_name || ''} ${v.last_name || ''}`, getVaishnavFullName(v)]
        .some(name => personKey(name) === q));
}

// Имя вписали целиком, но из списка не выбрали: карточка одна — это она и есть (ВГ 23.12).
// Одно слово («Анна») — слишком мало, чтобы решать за человека
function soleSamePersonId(typed) {
    if (!personKey(typed).includes(' ')) return null;
    const same = samePeople(typed);
    return same.length === 1 ? same[0].id : null;
}

function searchVaishnavas(query) {
    const suggestionsEl = document.getElementById('vaishnavaSuggestions');
    if (!query || query.length < 2) {
        suggestionsEl.classList.add('hidden');
        return;
    }

    const matches = findPeople(query).slice(0, 10);

    if (matches.length === 0) {
        suggestionsEl.innerHTML = `<div class="p-3 text-gray-500 text-sm">${e(tf('timeline_new_person_hint', 'Нет в справочнике — при сохранении будет заведена черновая карточка «{name}»').replace('{name}', () => query))}</div>`;
    } else {
        suggestionsEl.innerHTML = matches.map(v => {
            const name = getVaishnavFullName(v);
            const badge = v.is_team_member ? `<span class="badge badge-sm badge-primary ml-2">${t('timeline_team')}</span>` : '';
            return `<div class="p-2 hover:bg-base-200 cursor-pointer flex items-center" data-action="select-vaishnava" data-id="${v.id}">
                <span>${e(name)}</span>${badge}
            </div>`;
        }).join('');
    }
    suggestionsEl.classList.remove('hidden');
}

// Имя правят руками — прежний выбор снимаем, иначе заселим того, кого выбрали раньше
function onCheckinVaishnavInput(value) {
    const idEl = document.getElementById('checkinVaishnavId');
    // Не выбрали из списка — это имя нового человека
    document.getElementById('checkinGuestName').value = value.trim();
    if (idEl.value) {
        idEl.value = '';
        document.getElementById('guestFields').classList.remove('hidden');
        updateCheckinDest();
    }
    searchVaishnavas(value);
}

function showVaishnavaSuggestions() {
    const query = document.getElementById('checkinVaishnavSearch').value;
    if (query.length >= 2) {
        searchVaishnavas(query);
    }
}

function selectVaishnava(id) {
    const v = vaishnavas.find(v => v.id === id);
    const name = v ? getVaishnavName(v) : '';
    document.getElementById('checkinVaishnavId').value = id;
    document.getElementById('checkinVaishnavSearch').value = name;
    document.getElementById('vaishnavaSuggestions').classList.add('hidden');
    document.getElementById('clearVaishnava').classList.remove('hidden');
    // Телефон — только у нового гостя
    document.getElementById('guestFields').classList.add('hidden');
    document.getElementById('checkinGuestName').value = '';
    // Департамент — из карточки человека, если у места он не указан
    toggleCheckinDept();
    const serviceEl = document.getElementById('checkinService');
    if (serviceEl && !serviceEl.value && v?.service) serviceEl.value = v.service;
    updateCheckinDest();
    suggestRetreat();
}

// «Куда едет» при заселении (ВГ 01.12): спросить сразу, пока человек на пороге, —
// подставится при выселении и в Form III. Не спрашиваем только у граждан Индии.
function updateCheckinDest() {
    const id = document.getElementById('checkinVaishnavId').value;
    const v = id ? vaishnavas.find(x => x.id === id) : null;
    document.getElementById('checkinNextDestWrap').classList.toggle('hidden', v?.citizenship === 'IND');
}

// ==================== РЕТРИТ ПРИ ЗАСЕЛЕНИИ ====================
// Раньше шахматка вообще не связывала гостя с ретритом — отсюда 45 записей,
// где человек живёт, а система не знает, что он участник: ни долг при выезде
// не проверить, ни расселение. Теперь подставляем сами, но оставляем на выбор:
// кто-то приезжает до ретрита, а кто-то живёт в его даты волонтёром.
// Список для заселения и брони: наши ретриты и сторонние мероприятия — двумя разделами.
// Только те, что идут в даты проживания, и с датами в скобках: «Сева-ретрит» 2026 и 2027
// иначе не различить. Уже выбранный остаётся в списке, даже если даты разошлись, —
// тогда под полем предупреждение (retreatDatesMismatch), но сохранить можно.
// Конец нашего ретрита — fact_end (ВГ 01.10.2026): внутренний (художники) идёт, пока живут
// его люди — до выезда последнего; обычный — не дольше конца + 3 дня (вариант 2).
// Прошёл — ретрит больше не предлагается, но не закрывается: он в «Архиве».
// Правило списка и «Архив / все ретриты…» — общие, в js/retreat-select.js (ВГ 08.10.2026)
const retreatFitsDates = (r, from, to) => RetreatSelect.fits(r, from, to);

function retreatIdFits(id, from, to) {
    const r = allRetreats.find(x => x.id === id);
    return !!r && retreatFitsDates(r, from, to);
}

function retreatSelectHtml(selectedId, from, to, opts = {}) {
    return RetreatSelect.html(allRetreats, selectedId, from, to, opts);
}
RetreatSelect.setSource(() => allRetreats);

// Мягкое предупреждение под полем (ТЗ 01.10, п. 4): даты брони не попадают в ретрит.
// Сохранение не блокирует — выбрать прошедший ретрит из архива можно осознанно.
function showRetreatWarn(prefix) {
    const sel = document.getElementById(prefix + 'Retreat');
    const warn = document.getElementById(prefix + 'RetreatWarn');
    if (!sel || !warn) return;
    const from = document.getElementById(prefix + 'DateIn').value;
    const to = document.getElementById(prefix + 'DateOut').value || from;
    const bad = retreatDatesMismatch(sel.value, from, to);
    warn.textContent = bad ? retreatDatesMismatchText() : '';
    warn.classList.toggle('hidden', !bad);
    refreshStayForm(prefix);
}

// Пока кэш переводов у пользователя не обновился, показываем русский текст, а не имя ключа
function retreatDatesMismatchText() {
    const v = Layout.t('retreat_dates_mismatch');
    return v === 'retreat_dates_mismatch' ? 'Даты не пересекаются с датами выбранного ретрита' : v;
}

// Переезд встык (решение ВГ 25.09, случай Гокула-рани): у соседней брони того же человека,
// которая кончается в день заезда (или накануне) либо начинается в день выезда (или назавтра),
// другой ретрит или его нет — предложить поставить тот же. Молча не переносим:
// бывает законно (остался с фестиваля на следующий ретрит).
async function offerRetreatOnAdjacent(vaishnavaId, checkIn, checkOut, retreatId) {
    if (!vaishnavaId || !retreatId || !checkIn) return;
    const shift = (d, n) => { const x = DateUtils.parseDate(d); x.setDate(x.getDate() + n); return DateUtils.toISO(x); };
    const { data, error } = await Layout.db.from('residents')
        .select('id, check_in, check_out, retreat_id')
        .eq('vaishnava_id', vaishnavaId)
        .in('status', ['confirmed', 'checked_out']);
    if (error) { console.error('adjacent residents:', error); return; }
    const out = checkOut || checkIn;
    const adjacent = (data || []).filter(r => r.retreat_id !== retreatId && (
        (r.check_in < checkIn && r.check_out && r.check_out >= shift(checkIn, -1) && r.check_out <= checkIn) ||
        (r.check_in > out && r.check_in <= shift(out, 1))));
    if (!adjacent.length) return;
    const retreatLabel = id => { const r = allRetreats.find(x => x.id === id); return r ? Layout.getName(r) : '—'; };
    const noRetreat = Layout.t('timeline_adjacent_no_retreat') === 'timeline_adjacent_no_retreat' ? 'без ретрита' : Layout.t('timeline_adjacent_no_retreat');
    const q = Layout.t('timeline_adjacent_retreat_q');
    for (const r of adjacent) {
        const range = DateUtils.formatRangeShort(r.check_in, r.check_out || r.check_in);
        const cur = r.retreat_id ? `«${retreatLabel(r.retreat_id)}»` : noRetreat;
        const text = (q === 'timeline_adjacent_retreat_q'
            ? 'Соседняя бронь этого человека встык ({range}) — {cur}. Поставить и на неё «{retreat}»?'
            : q).replace('{range}', range).replace('{cur}', cur).replace('{retreat}', retreatLabel(retreatId));
        if (!confirm(text)) continue;
        const { error: upErr } = await Layout.db.from('residents').update({ retreat_id: retreatId }).eq('id', r.id);
        if (upErr) Layout.handleError(upErr, Layout.t('nav_retreats') || 'Ретрит');
    }
}

function retreatDatesMismatch(retreatId, from, to) {
    const r = retreatId && allRetreats.find(x => x.id === retreatId);
    return !!r && !retreatFitsDates(r, from, to);
}

// Вариант 2 (ВГ, 01.10.2026): пара дней до/после ретрита — осознанно часть ретрита;
// больше OUTSIDE_RETREAT_DAYS — подсказка вынести хвост в «Гости без события». Не запрет.
const OUTSIDE_RETREAT_DAYS = 3;
function outsideRetreat(retreatId, from, to) {
    const r = retreatId && allRetreats.find(x => x.id === retreatId);
    // Внутренний ретрит (художники) идёт, пока живут его люди, — хвост не выносим (ВГ 01.10)
    if (!r || !from || r.is_internal) return null;
    const днейМежду = (a, b) => Math.round((DateUtils.parseDate(b) - DateUtils.parseDate(a)) / 86400000);
    const before = Math.max(0, днейМежду(from, r.start_date));
    const after = to ? Math.max(0, днейМежду(r.end_date, to)) : 0;
    if (before <= OUTSIDE_RETREAT_DAYS && after <= OUTSIDE_RETREAT_DAYS) return null;
    return { retreat: r, before: before > OUTSIDE_RETREAT_DAYS ? before : 0, after: after > OUTSIDE_RETREAT_DAYS ? after : 0 };
}
function outsideRetreatText(o) {
    const части = [o.before ? `${o.before} ${tf('timeline_days_before', 'дн. до')}` : '', o.after ? `${o.after} ${tf('timeline_days_after', 'дн. после')}` : ''].filter(Boolean);
    return `${Layout.getName(o.retreat)}: ${части.join(', ')} — ${tf('timeline_outside_retreat_hint', 'вне дат ретрита. Вынести в «Гости без события»? Кнопка «Разделить» в окне проживания')}`;
}
// «✕» на подсказке — больше не показывать для этого проживания (только в этом браузере)
function outsideDismissed(id) { try { return localStorage.getItem('outsideRetreatOk_' + id) === '1'; } catch { return false; } }
function dismissOutside(id) { try { localStorage.setItem('outsideRetreatOk_' + id, '1'); } catch { /* приватный режим */ } }
function warnOutsideRetreat(retreatId, from, to) {
    const o = outsideRetreat(retreatId, from, to);
    if (o) Layout.showNotification(outsideRetreatText(o), 'warning');
}

// «Разделить»: часть до начала / после конца ретрита — отдельной записью «Гость» без ретрита.
// Шов кухни: в день разреза одна запись даёт завтрак (выезд без позднего), другая — обед
// (заезд без раннего) — порция ровно одна, как было.
async function splitOffRetreat(side) {
    if (!currentResident || !canEditTimeline()) return;
    const res = currentResident.rawData;
    const o = outsideRetreat(res.retreat_id, res.check_in, res.check_out);
    if (!o) return;
    const cut = side === 'before' ? o.retreat.start_date : o.retreat.end_date;
    const span = side === 'before' ? [res.check_in, cut] : [cut, res.check_out];
    const q = tf('timeline_split_confirm', 'Вынести {dates} в «Гости без события»? Ретрит останется на своих датах, хвост станет отдельным визитом — его начисление и оплата в Финансах.');
    if (!confirm(q.replace('{dates}', DateUtils.formatRange(span[0], span[1])))) return;
    const { data: row, error: rErr } = await Layout.db.from('residents').select('*').eq('id', res.id).single();
    if (rErr) { Layout.handleError(rErr, 'Разделить'); return; }
    const { id, created_at, updated_at, ...copy } = row;
    const piece = { ...copy, retreat_id: null, category_id: GUEST_CATEGORY_ID, booking_id: null,
        cleaning_done: false, cleaning_skipped: false, check_in: span[0], check_out: span[1] };
    const keep = {};
    // Время приезда и примечание поварам — у части с днём приезда, время отъезда — у части с днём отъезда (670)
    const noArrival = { early_checkin: false, arrival_time: null, keep_arrival_meal: false, kitchen_note: null };
    const noDeparture = { late_checkout: false, departure_time: null };
    if (side === 'before') {
        Object.assign(piece, noDeparture);
        Object.assign(keep, { check_in: cut }, noArrival);
    } else {
        Object.assign(piece, noArrival);
        Object.assign(keep, { check_out: cut }, noDeparture);
    }
    // Сначала укорачиваем, потом вставляем хвост: иначе на миг человек стоит
    // в двух местах сразу и база не даст сохранить (запрет накладок, 655)
    const { error: upErr } = await Layout.db.from('residents').update(keep).eq('id', res.id);
    if (upErr) { Layout.handleError(upErr, 'Разделить'); return; }
    const { error: insErr } = await Layout.db.from('residents').insert(piece);
    if (insErr) {
        const back = side === 'before'
            ? { check_in: row.check_in, early_checkin: row.early_checkin, arrival_time: row.arrival_time,
                keep_arrival_meal: row.keep_arrival_meal, kitchen_note: row.kitchen_note }
            : { check_out: row.check_out, late_checkout: row.late_checkout, departure_time: row.departure_time };
        await Layout.db.from('residents').update(back).eq('id', res.id);
        Layout.handleError(insErr, 'Разделить');
        return;
    }
    document.getElementById('residentModal').close();
    await loadTimelineData();
    renderTable();
    loadStayAlerts();
}

// Пары «первая часть → продолжение гостем» (844): продолжение начинается в день выезда первой части
function stayPairs(list) {
    const byId = new Map(list.map(r => [r.id, r]));
    const contByPred = new Map(), predByCont = new Map();
    for (const r of list) {
        const pred = r.continues_from && byId.get(r.continues_from);
        if (pred && pred.check_out === r.check_in && pred.status !== 'cancelled' && r.status !== 'cancelled') {
            contByPred.set(pred.id, r);
            predByCont.set(r.id, pred);
        }
    }
    return { contByPred, predByCont };
}
function stayPartners(res) {
    const { contByPred, predByCont } = stayPairs(periodResidents);
    return { cont: contByPred.get(res.id) || null, pred: predByCont.get(res.id) || null };
}

// «Остаётся как гость с …» (ВГ 29.11, группа БЧС): до даты — ретрит/группа как есть,
// с неё — продолжение «Гость» без ретрита, тот же номер и человек (continues_from, 844).
// Шов кухни как у «Разделить»: завтрак дня перехода — у первой части, обед — у продолжения
function showExtendScreen() {
    if (!currentResident) return;
    const res = currentResident.rawData;
    ['residentInfoScreen', 'moveScreen', 'editDatesScreen', 'checkoutScreen'].forEach(id =>
        document.getElementById(id).classList.add('hidden'));
    document.getElementById('extendScreen').classList.remove('hidden');
    document.getElementById('earlyBlock').classList.add('hidden');
    document.getElementById('extendBlock').classList.remove('hidden');
    document.getElementById('extendGuestName').textContent = currentResident.name;
    document.getElementById('extendFrom').value = res.check_out || DateUtils.todayAshramISO();
    document.getElementById('extendTo').value = '';
    document.getElementById('extendMeals').checked = true;
    // Время выезда и «куда едет» — сразу здесь: без них продолжение уходит без времени (ВГ 02.12)
    ArrivalTime.set(document.getElementById('extendDepartureTime'), {});
    document.getElementById('extendNextDestWrap').classList.toggle('hidden', !askDestination(res));
    document.getElementById('extendNextDestination').value = res.next_destination || '';
}

async function extendAsGuest() {
    if (!currentResident || !canEditTimeline()) return;
    const res = currentResident.rawData;
    const from = document.getElementById('extendFrom').value;
    const to = document.getElementById('extendTo').value;
    if (!from || from <= res.check_in || (res.check_out && from > res.check_out)) {
        Layout.showNotification(tf('timeline_extend_bad_from', 'Дата «Гость с» — после заезда и не позже нынешнего выезда {date}')
            .replace('{date}', res.check_out ? DateUtils.formatShort(res.check_out) : '—'), 'error');
        return;
    }
    if (!to || to <= from) {
        Layout.showNotification(tf('timeline_checkout_before_checkin', 'Выезд не может быть раньше заезда'), 'error');
        return;
    }
    const dep = ArrivalTime.get(document.getElementById('extendDepartureTime')).time;
    if (!dep && !confirm(tf('timeline_extend_no_time', 'Время выезда не указано — кухня и выписка не будут знать, когда человек уезжает. Продлить без времени?'))) return;
    const dest = askDestination(res) ? document.getElementById('extendNextDestination').value.trim() : '';
    const { data: row, error: rErr } = await Layout.db.from('residents').select('*').eq('id', res.id).single();
    if (rErr) { Layout.handleError(rErr, tf('timeline_extend_btn', 'Остаётся как гость')); return; }
    const { id, created_at, updated_at, ...copy } = row;
    const piece = { ...copy, retreat_id: null, category_id: GUEST_CATEGORY_ID, booking_id: null, continues_from: row.id,
        check_in: from, check_out: to, has_meals: document.getElementById('extendMeals').checked,
        early_checkin: false, arrival_time: null, keep_arrival_meal: false, kitchen_note: null,
        late_checkout: false, departure_time: dep, next_destination: dest || row.next_destination || null, notes: null,
        cleaning_done: false, cleaning_skipped: false };
    // Сначала укорачиваем, потом вставляем продолжение — иначе на миг два места сразу (655)
    const { error: upErr } = await Layout.db.from('residents')
        .update({ check_out: from, late_checkout: false, departure_time: null }).eq('id', row.id);
    if (upErr) { Layout.handleError(upErr, tf('timeline_extend_btn', 'Остаётся как гость')); return; }
    const { error: insErr } = await Layout.db.from('residents').insert(piece);
    if (insErr) {
        await Layout.db.from('residents').update({ check_out: row.check_out, late_checkout: row.late_checkout,
            departure_time: row.departure_time }).eq('id', row.id);
        Layout.handleError(insErr, tf('timeline_extend_btn', 'Остаётся как гость'));
        return;
    }
    document.getElementById('residentModal').close();
    await loadTimelineData();
    renderTable();
    loadStayAlerts();
}

// «Приехал раньше сам» (ВГ 09.12, свадьба, ГД №5/№23) — зеркало «Остаётся как гость»:
// до заезда группы — гость без события за свой счёт, с него — место группы как есть.
// Первая часть — «Гость», продолжение — место группы (continues_from, 844); одна полоса.
// Уже заселён отдельной бронью в этом номере встык — связываем с ней, начисления не теряются
function earlyLinkCandidates(res) {
    const { contByPred } = stayPairs(periodResidents);
    return periodResidents.filter(r => r.id !== res.id && r.room_id === res.room_id
        && r.check_out === res.check_in && r.status !== 'cancelled' && !contByPred.has(r.id)
        && !r.retreat_id && r.vaishnava_id
        && (!res.vaishnava_id || r.vaishnava_id === res.vaishnava_id)
        // человек ещё не стоит на другом месте этой группы
        && (res.vaishnava_id || !periodResidents.some(o => o.vaishnava_id === r.vaishnava_id
            && o.retreat_id === res.retreat_id && o.status !== 'cancelled')));
}

function showEarlyScreen() {
    if (!currentResident) return;
    const res = currentResident.rawData;
    ['residentInfoScreen', 'moveScreen', 'editDatesScreen', 'checkoutScreen'].forEach(id =>
        document.getElementById(id).classList.add('hidden'));
    document.getElementById('extendScreen').classList.remove('hidden');
    document.getElementById('extendBlock').classList.add('hidden');
    document.getElementById('earlyBlock').classList.remove('hidden');
    document.getElementById('earlyGuestName').textContent = currentResident.name;
    const cands = earlyLinkCandidates(res);
    document.getElementById('earlyLinkWrap').classList.toggle('hidden', !cands.length);
    document.getElementById('earlyLinkList').innerHTML = cands.map(r => `<label class="flex items-center gap-2 cursor-pointer text-sm">
        <input type="radio" name="earlyLink" class="radio radio-sm" value="${r.id}">
        ${Layout.escapeHtml(selfSeatName(r))} · ${DateUtils.formatShort(r.check_in)}–${DateUtils.formatShort(r.check_out)}</label>`).join('')
        + `<label class="flex items-center gap-2 cursor-pointer text-sm">
        <input type="radio" name="earlyLink" class="radio radio-sm" value="" checked>
        ${Layout.escapeHtml(tf('timeline_early_link_none', 'Нет, завести новую часть'))}</label>`;
    const toggleNew = () => document.getElementById('earlyNewWrap').classList.toggle('hidden',
        !!document.querySelector('input[name="earlyLink"]:checked')?.value);
    document.querySelectorAll('input[name="earlyLink"]').forEach(i => i.onchange = toggleNew);
    toggleNew();
    const prev = new Date(DateUtils.parseDate(res.check_in)); prev.setDate(prev.getDate() - 1);
    document.getElementById('earlyFrom').value = DateUtils.toISO(prev);
    document.getElementById('earlyGroupFrom').value = res.check_in;
    document.getElementById('earlyMeals').checked = true;
    ArrivalTime.set(document.getElementById('earlyArrivalTime'), {});
}

async function arriveEarlySelf() {
    if (!currentResident || !canEditTimeline()) return;
    const res = currentResident.rawData;
    const title = tf('timeline_early_btn', 'Приехал раньше сам');
    const linkId = document.querySelector('input[name="earlyLink"]:checked')?.value || '';
    if (linkId) {
        const first = periodResidents.find(r => r.id === linkId);
        if (!first) return;
        // Безымянное место группы получает человека из первой части
        const upd = { continues_from: first.id };
        if (!res.vaishnava_id) upd.vaishnava_id = first.vaishnava_id;
        if (first.arrived_at && !res.arrived_at) upd.arrived_at = first.arrived_at;
        const { error } = await Layout.db.from('residents').update(upd).eq('id', res.id);
        if (error) { Layout.handleError(error, title); return; }
    } else {
        const from = document.getElementById('earlyFrom').value;
        // «Группа с» можно сдвинуть позже: место группы стояло с дня приезда (ГД №5, 09.12)
        const groupFrom = document.getElementById('earlyGroupFrom').value || res.check_in;
        if (!from || from >= groupFrom) {
            Layout.showNotification(tf('timeline_early_bad_from', 'Заезд (сам) — раньше заезда группы {date}')
                .replace('{date}', DateUtils.formatShort(groupFrom)), 'error');
            return;
        }
        if (groupFrom < res.check_in || (res.check_out && groupFrom >= res.check_out)) {
            Layout.showNotification(tf('timeline_early_bad_group_from', '«Группа с» — не раньше {in} и до выезда {out}')
                .replace('{in}', DateUtils.formatShort(res.check_in)).replace('{out}', res.check_out ? DateUtils.formatShort(res.check_out) : '—'), 'error');
            return;
        }
        const arr = ArrivalTime.get(document.getElementById('earlyArrivalTime'));
        const { data: row, error: rErr } = await Layout.db.from('residents').select('*').eq('id', res.id).single();
        if (rErr) { Layout.handleError(rErr, title); return; }
        const { id, created_at, updated_at, ...copy } = row;
        // Сначала сдвигаем начало группы, потом вставляем первую часть — иначе на миг два места сразу (655)
        if (groupFrom !== row.check_in) {
            const { error: gErr } = await Layout.db.from('residents').update({ check_in: groupFrom }).eq('id', row.id);
            if (gErr) { Layout.handleError(gErr, title); return; }
        }
        const piece = { ...copy, retreat_id: null, category_id: GUEST_CATEGORY_ID, booking_id: null, continues_from: null,
            check_in: from, check_out: groupFrom, has_meals: document.getElementById('earlyMeals').checked,
            early_checkin: !!arr.legacy, arrival_time: arr.time || null, keep_arrival_meal: !!arr.keep, kitchen_note: null,
            late_checkout: false, departure_time: null, notes: null, cleaning_done: false, cleaning_skipped: false };
        const { data: ins, error: insErr } = await Layout.db.from('residents').insert(piece).select('id').single();
        if (insErr) {
            if (groupFrom !== row.check_in) await Layout.db.from('residents').update({ check_in: row.check_in }).eq('id', row.id);
            Layout.handleError(insErr, title);
            return;
        }
        // Приезд теперь у первой части: время приезда у места группы снимаем
        const { error: upErr } = await Layout.db.from('residents')
            .update({ continues_from: ins.id, early_checkin: false, arrival_time: null }).eq('id', row.id);
        if (upErr) {
            await Layout.db.from('residents').delete().eq('id', ins.id);
            if (groupFrom !== row.check_in) await Layout.db.from('residents').update({ check_in: row.check_in }).eq('id', row.id);
            Layout.handleError(upErr, title);
            return;
        }
    }
    document.getElementById('residentModal').close();
    await loadTimelineData();
    renderTable();
    loadStayAlerts();
}

// Следующий внутренний ретрит, на начало которого заходит проживание по внутреннему ретриту
function nextInternalRetreat(res) {
    const cur = res.retreat_id && allRetreats.find(x => x.id === res.retreat_id);
    if (!cur?.is_internal) return null;
    return allRetreats
        .filter(r => r.is_internal && r.id !== cur.id && r.start_date > res.check_in
            && (!res.check_out || r.start_date < res.check_out))
        .sort((a, b) => a.start_date.localeCompare(b.start_date))[0] || null;
}

// «Перевести с даты»: проживание делится на старте следующего ретрита (ВГ 01.10: не целиком),
// вторая часть — тот же номер, человек и категория, ретрит — следующий
async function moveToNextRetreat(nextId) {
    if (!currentResident || !canEditTimeline()) return;
    const res = currentResident.rawData;
    const next = allRetreats.find(r => r.id === nextId);
    if (!next) return;
    const q = tf('timeline_next_internal_confirm', 'Разделить проживание на {date}: до этой даты — «{cur}», с неё — «{next}»?')
        .replace('{date}', DateUtils.formatShort(next.start_date))
        .replace('{cur}', Layout.getName(allRetreats.find(r => r.id === res.retreat_id) || {}))
        .replace('{next}', Layout.getName(next));
    if (!confirm(q)) return;
    const { data: row, error: rErr } = await Layout.db.from('residents').select('*').eq('id', res.id).single();
    if (rErr) { Layout.handleError(rErr, 'Перевести'); return; }
    const { id, created_at, updated_at, ...copy } = row;
    const piece = { ...copy, retreat_id: next.id, check_in: next.start_date, early_checkin: false,
        arrival_time: null, keep_arrival_meal: false, kitchen_note: null,
        cleaning_done: false, cleaning_skipped: false };
    // Сначала укорачиваем, потом вставляем вторую часть — иначе на миг два места сразу (655)
    const { error: upErr } = await Layout.db.from('residents')
        .update({ check_out: next.start_date, late_checkout: false, departure_time: null }).eq('id', res.id);
    if (upErr) { Layout.handleError(upErr, 'Перевести'); return; }
    const { error: insErr } = await Layout.db.from('residents').insert(piece);
    if (insErr) {
        await Layout.db.from('residents').update({ check_out: row.check_out, late_checkout: row.late_checkout,
            departure_time: row.departure_time }).eq('id', res.id);
        Layout.handleError(insErr, 'Перевести');
        return;
    }
    document.getElementById('residentModal').close();
    await loadTimelineData();
    renderTable();
    loadStayAlerts();
}

function fillRetreatSelect(selectedId) {
    const sel = document.getElementById('checkinRetreat');
    if (sel) sel.innerHTML = retreatSelectHtml(selectedId,
        document.getElementById('checkinDateIn').value, document.getElementById('checkinDateOut').value);
    showRetreatWarn('checkin');
    applyCheckinMealGroup();
}

// Подсказать ретрит по человеку и датам: берём регистрацию, чей ретрит
// пересекается с проживанием. Если подходит несколько — не выбираем за
// человека, показываем подсказку.
async function suggestRetreat() {
    const hint = document.getElementById('checkinRetreatHint');
    const sel = document.getElementById('checkinRetreat');
    if (!sel || !hint) return;
    // казначей выбрал сам — не перебиваем, но список под новые даты обновляем
    if (sel.dataset.touched === '1') { fillRetreatSelect(sel.value); return; }

    const vId = document.getElementById('checkinVaishnavId').value;
    const from = document.getElementById('checkinDateIn').value;
    const to = document.getElementById('checkinDateOut').value || from;
    hint.textContent = '';
    if (!vId || !from) { fillRetreatSelect(''); return; }

    const { data } = await Layout.db
        .from('retreat_registrations')
        .select('retreat_id')
        .eq('vaishnava_id', vId)
        .eq('is_deleted', false)
        .not('status', 'in', '("cancelled","rejected")');

    const fits = (data || []).filter(r => retreatIdFits(r.retreat_id, from, to));

    if (fits.length === 1) {
        fillRetreatSelect(fits[0].retreat_id);
        hint.textContent = Layout.t('timeline_retreat_auto') || 'подставлено по регистрации';
    } else if (fits.length > 1) {
        fillRetreatSelect('');
        hint.textContent = Layout.t('timeline_retreat_many') || 'подходит несколько — выберите';
    } else {
        fillRetreatSelect('');
    }
}

// ===== Гость из справочника в форме бронирования =====
// Не обязателен (безымянная бронь — норма), но если выбран — бронь сразу
// привязана к человеку: заработают долг, питание и «без места».
function searchBookingVaishnavas(query) {
    const suggestionsEl = document.getElementById('bookingVaishnavaSuggestions');
    if (!query || query.length < 2) {
        suggestionsEl.classList.add('hidden');
        return;
    }
    const matches = findPeople(query).slice(0, 10);

    if (matches.length === 0) {
        suggestionsEl.innerHTML = `<div class="p-3 text-gray-500 text-sm">${t('timeline_not_found')}</div>`;
    } else {
        suggestionsEl.innerHTML = matches.map(v =>
            `<div class="p-2 hover:bg-base-200 cursor-pointer" data-action="select-booking-vaishnava" data-id="${v.id}">${e(getVaishnavFullName(v))}</div>`
        ).join('');
    }
    suggestionsEl.classList.remove('hidden');
}

// Имя правят руками — прежний выбор снимаем, иначе бронь запишется на того, кого выбрали раньше
function onBookingVaishnavInput(value) {
    const idEl = document.getElementById('bookingVaishnavId');
    if (idEl.value) {
        dropOwnContact(vaishnavas.find(v => v.id === idEl.value));
        idEl.value = '';
    }
    searchBookingVaishnavas(value);
    updateBookingNewPersonHint();
}

// Ушли из поля, вписав имя целиком, — выбираем карточку сами
function onBookingVaishnavChange(value) {
    if (document.getElementById('bookingVaishnavId').value) return;
    const id = soleSamePersonId(value);
    if (id) selectBookingVaishnava(id);
}

function selectBookingVaishnava(id) {
    const v = vaishnavas.find(v => v.id === id);
    const name = v ? getVaishnavName(v) : '';
    document.getElementById('bookingVaishnavId').value = id;
    document.getElementById('bookingVaishnavSearch').value = name;
    document.getElementById('bookingVaishnavaSuggestions').classList.add('hidden');
    document.getElementById('clearBookingVaishnava').classList.remove('hidden');
    // Контакт по умолчанию — сам гость, с телефоном и телеграмом из карточки
    const form = document.getElementById('bookingForm');
    if (form && !form.contact_name.value.trim()) {
        form.contact_name.value = name;
        if (v && !modalContext?.editResidentId) {
            if (!form.contact_phone.value.trim()) form.contact_phone.value = v.phone || '';
            if (!form.contact_telegram.value.trim()) form.contact_telegram.value = v.telegram || v.telegram_username || '';
        }
    }
    // Департамент — из карточки человека (одна база команды, ВГ 08.10); выбранный вручную не перебиваем
    toggleBookingStaffFields();
    suggestBookingRetreat();
    suggestBookingCategory(id);
}

// Категория по статусу регистрации гостя (команда / волонтёр / важный гость),
// как при заселении из «Предварительной». Выбранную вручную не перебиваем.
const BOOKING_STATUS_CATEGORY = {
    team: '10c4c929-6aaf-4b73-a15a-b7c5ab70f64b',
    volunteer: 'cdb7a43e-51a8-47cd-ac97-c6fdf4fccd5e',
    vip: 'ab57efc9-504a-4a31-93e6-6de8daa46bb7'
};

async function suggestBookingCategory(vaishnavaId) {
    const sel = document.getElementById('bookingCategory');
    const hint = document.getElementById('bookingCategoryHint');
    if (!sel || sel.dataset.touched === '1') return;
    sel.value = '';
    if (hint) hint.textContent = '';
    toggleBookingStaffFields();
    if (!vaishnavaId) return;

    const from = document.getElementById('bookingDateIn').value;
    const to = document.getElementById('bookingDateOut').value || from;
    const { data } = await Layout.db
        .from('retreat_registrations')
        .select('status, retreat_id')
        .eq('vaishnava_id', vaishnavaId)
        .eq('is_deleted', false)
        .not('status', 'in', '("cancelled","rejected")');
    const fits = (data || []).filter(r => retreatIdFits(r.retreat_id, from, to));
    let catId = fits.length ? BOOKING_STATUS_CATEGORY[fits[0].status] : null;
    let hintText = Layout.t('timeline_retreat_auto') || 'подставлено по регистрации';
    // Регистрации нет — по статусу человека в карточке (волонтёр / команда). Категорию
    // можно поменять, статус в карточке от этого не меняется (ВГ 02.10)
    if (!catId) {
        const status = vaishnavas.find(v => v.id === vaishnavaId)?.status;
        catId = BOOKING_STATUS_CATEGORY[status] || null;
        hintText = tf('timeline_category_by_status', 'по статусу в карточке');
    }
    if (catId && sel.querySelector(`option[value="${catId}"]`)) {
        sel.value = catId;
        if (hint) hint.textContent = hintText;
    }
    toggleBookingStaffFields();
}

function clearBookingVaishnavSelection() {
    // Элементов может не быть, пока браузер держит старый HTML (кэш 10 мин)
    const idEl = document.getElementById('bookingVaishnavId');
    const searchEl = document.getElementById('bookingVaishnavSearch');
    const clearBtn = document.getElementById('clearBookingVaishnava');
    if (idEl?.value) dropOwnContact(vaishnavas.find(v => v.id === idEl.value));
    if (idEl) idEl.value = '';
    if (searchEl) searchEl.value = '';
    if (clearBtn) clearBtn.classList.add('hidden');
    const sel = document.getElementById('bookingRetreat');
    if (sel) delete sel.dataset.touched;
    suggestBookingRetreat();
    const catSel = document.getElementById('bookingCategory');
    if (catSel) delete catSel.dataset.touched;
    suggestBookingCategory(null);
    updateBookingNewPersonHint();
}

// Щелчок по списку не уводит из поля — иначе раньше него сработает автовыбор по имени
document.getElementById('bookingVaishnavaSuggestions')?.addEventListener('mousedown', ev => ev.preventDefault());
document.getElementById('bookingVaishnavaSuggestions')?.addEventListener('click', ev => {
    const el = ev.target.closest('[data-action="select-booking-vaishnava"]');
    if (el) selectBookingVaishnava(el.dataset.id);
});

// ===== Несколько человек в одной брони (ВГ 02.10) =====
// Под первым «Вайшнавом» — «+ ещё человек»: каждое имя занимает своё место брони,
// число мест подтягивается под число людей. Из справочника — поиском, нет там — просто имя.
// Даты и время — как у всей брони; кто едет иначе — «Свои даты и время» (ВГ 08.10, 24.12)
function addBookingPersonRow() {
    const row = addPersonCard('booking', `
        <label class="flex items-center gap-2 mt-3 cursor-pointer text-sm">
            <input type="checkbox" data-role="own" class="checkbox checkbox-sm" />
            <span>${e(tf('timeline_own_dates', 'Свои даты и время'))}</span>
        </label>
        <div class="sf-when mt-2 hidden" data-role="ownBox">
            <div><span class="sf-label">${e(tf('check_in', 'Заезд'))}</span>
                <input type="date" data-role="in" class="input input-bordered input-sm w-full" />
                <div data-role="arrTime" data-arrival-time="in"></div></div>
            <div><span class="sf-label">${e(tf('check_out', 'Выезд'))}</span>
                <input type="date" data-role="out" class="input input-bordered input-sm w-full" />
                <div data-role="depTime" data-arrival-time="out"></div></div>
        </div>
        <div class="sf-meals" data-role="meals"></div>`);
    row.querySelector('[data-role="arrTime"]')._dateEl = row.querySelector('[data-role="in"]');
    syncBookingBeds();
    refreshStayForm('booking');
    row.querySelector('[data-role="name"]').focus();
}

// Включили «свои даты» — начинаем с общих дат и времени
function toggleOwnDates(row) {
    const form = document.getElementById('bookingForm');
    const on = row.querySelector('[data-role="own"]').checked;
    row.querySelector('[data-role="ownBox"]').classList.toggle('hidden', !on);
    if (!on) return;
    row.querySelector('[data-role="in"]').value = form.check_in.value;
    row.querySelector('[data-role="out"]').value = form.check_out.value;
    ArrivalTime.set(row.querySelector('[data-role="arrTime"]'), ArrivalTime.get(document.getElementById('bookingArrivalTime')));
    ArrivalTime.set(row.querySelector('[data-role="depTime"]'), ArrivalTime.get(document.getElementById('bookingDepartureTime')));
}

// Мест не меньше, чем людей; больше — если вписали вручную (едут ещё безымянные)
function syncBookingBeds() {
    const beds = document.getElementById('bookingForm').beds_count;
    const people = 1 + document.querySelectorAll('#bookingExtraPeople [data-person-row]').length;
    beds.value = Math.max(parseInt(beds.dataset.manual) || 1, people);
}

// Люди брони по порядку мест: первый — из поля «Вайшнав», дальше — добавленные строки
function bookingPeople() {
    const form = document.getElementById('bookingForm');
    const mainName = document.getElementById('bookingVaishnavSearch')?.value.trim() || '';
    const people = [{
        id: document.getElementById('bookingVaishnavId')?.value || soleSamePersonId(mainName),
        name: mainName,
        category_id: form.category_id?.value || null,
        department_id: deptMode(form.category_id?.value, form.retreat_id?.value) === 'none' ? null : (form.department_id?.value || null),
        service: isStaffCategory(form.category_id?.value) ? (form.service?.value.trim() || null) : null
    }];
    document.querySelectorAll('#bookingExtraPeople [data-person-row]').forEach(row => {
        const name = row.querySelector('[data-role="name"]').value.trim();
        const id = row.querySelector('[data-role="id"]').value || soleSamePersonId(name);
        // Без «своих дат» — даты и время общие (null подставит saveBooking)
        const own = row.querySelector('[data-role="own"]').checked;
        const check_in = own ? row.querySelector('[data-role="in"]').value || null : null;
        const check_out = own ? row.querySelector('[data-role="out"]').value || null : null;
        const times = own ? ArrivalTime.toPlace(row.querySelector('[data-role="arrTime"]'), row.querySelector('[data-role="depTime"]')) : null;
        // Безымянное место тоже берём, если у него свои даты или время (ВГ 08.10)
        if (id || name || own) people.push({ id, name, check_in, check_out, times, ...readPersonRole(row, 'booking') });
    });
    return people;
}

// «+ ещё человек» в форме заселения: имя и роль, даты общие (ВГ 06.12; в номер — тоже, 24.12)
function addCheckinPersonRow() {
    const row = addPersonCard('checkin');
    refreshStayForm('checkin');
    row.querySelector('[data-role="name"]').focus();
}

// Новое открытие формы: первый человек раскрыт, редкое свёрнуто
function openMainCard(prefix) {
    document.querySelector(`[data-people="${prefix}"] [data-person-card]`).classList.add('open');
    document.getElementById(prefix + 'More').open = false;
    document.querySelector('#actionModal .modal-box').scrollTop = 0;
}

function resetCheckinPeople(show) {
    openMainCard('checkin');
    const box = document.getElementById('checkinExtraPeople');
    if (box) box.innerHTML = '';
    document.getElementById('checkinAddPerson')?.classList.toggle('hidden', !show);
}

function checkinExtraPeople() {
    return [...document.querySelectorAll('#checkinExtraPeople [data-person-row]')]
        .map(row => {
            const name = row.querySelector('[data-role="name"]').value.trim();
            return { id: row.querySelector('[data-role="id"]').value || soleSamePersonId(name), name, ...readPersonRole(row, 'checkin') };
        })
        .filter(p => p.id || p.name);
}

['bookingExtraPeople', 'checkinExtraPeople'].forEach(boxId => {
    const box = document.getElementById(boxId);
    const prefix = boxId.replace('ExtraPeople', '');
    box?.addEventListener('change', ev => {
        if (['cat', 'dept'].includes(ev.target.dataset.role)) {
            ev.target.dataset.manual = '1';
            syncPersonRole(ev.target.closest('[data-person-row]'), prefix);
            if (prefix === 'booking') renderBookingServes();
        }
        if (ev.target.dataset.role === 'own') toggleOwnDates(ev.target.closest('[data-person-row]'));
    });
    box?.addEventListener('input', ev => {
        const row = ev.target.closest('[data-person-row]');
        if (!row || ev.target.dataset.role !== 'name') return;
        row.querySelector('[data-role="id"]').value = '';
        const sug = row.querySelector('[data-role="suggestions"]');
        const q = ev.target.value.trim();
        if (q.length < 2) { sug.classList.add('hidden'); return; }
        const matches = findPeople(q).slice(0, 10);
        sug.innerHTML = matches.length
            ? matches.map(v => `<div class="p-2 hover:bg-base-200 cursor-pointer" data-action="select-booking-person" data-id="${v.id}">${e(getVaishnavFullName(v))}</div>`).join('')
            : `<div class="p-3 text-gray-500 text-sm">${e(tf('timeline_not_found_new_name', 'Нет в справочнике — сохраним просто имя'))}</div>`;
        sug.classList.remove('hidden');
    });
    box?.addEventListener('click', ev => {
        const row = ev.target.closest('[data-person-row]');
        if (!row) return;
        if (ev.target.closest('[data-action="remove-booking-person"]')) { row.remove(); if (boxId === 'bookingExtraPeople') syncBookingBeds(); refreshStayForm(prefix); return; }
        const pick = ev.target.closest('[data-action="select-booking-person"]');
        if (pick) {
            const v = vaishnavas.find(x => x.id === pick.dataset.id);
            row.querySelector('[data-role="id"]').value = pick.dataset.id;
            row.querySelector('[data-role="name"]').value = v ? getVaishnavName(v) : '';
            row.querySelector('[data-role="suggestions"]').classList.add('hidden');
            // Команда или волонтёр по карточке — подставляем, выбранное вручную не перебиваем
            const cat = row.querySelector('[data-role="cat"]');
            const own = ['team', 'volunteer'].includes(v?.status) ? BOOKING_STATUS_CATEGORY[v.status] : null;
            if (own && cat.dataset.manual !== '1') { cat.value = own; cat.dataset.manual = '1'; }
            syncPersonRole(row, prefix);
            refreshStayForm(prefix);
        }
    });
    box && document.addEventListener('click', ev => {
        box.querySelectorAll('[data-person-row]').forEach(row => {
            if (!row.contains(ev.target)) row.querySelector('[data-role="suggestions"]').classList.add('hidden');
        });
    });
});

// Ретрит в форме бронирования: если выбран человек — сначала пробуем его
// регистрации (как при заселении), иначе подсказываем по пересечению дат.
async function suggestBookingRetreat() {
    const sel = document.getElementById('bookingRetreat');
    const hint = document.getElementById('bookingRetreatHint');
    if (!sel || !hint) return;
    // выбрали сами — не перебиваем, но список под новые даты обновляем
    if (sel.dataset.touched === '1') { fillBookingRetreatSelect(sel.value); return; }

    const from = document.getElementById('bookingDateIn').value;
    const to = document.getElementById('bookingDateOut').value || from;
    hint.textContent = '';

    const vId = document.getElementById('bookingVaishnavId')?.value;
    if (vId && from) {
        const { data } = await Layout.db
            .from('retreat_registrations')
            .select('retreat_id')
            .eq('vaishnava_id', vId)
            .eq('is_deleted', false)
            .not('status', 'in', '("cancelled","rejected")');
        const regFits = (data || []).filter(r => retreatIdFits(r.retreat_id, from, to));
        if (regFits.length === 1) {
            fillBookingRetreatSelect(regFits[0].retreat_id);
            hint.textContent = Layout.t('timeline_retreat_auto') || 'подставлено по регистрации';
            return;
        }
    }

    const fits = from
        ? allRetreats.filter(r => retreatFitsDates(r, from, to))
        : [];

    if (fits.length === 1) {
        fillBookingRetreatSelect(fits[0].id);
        hint.textContent = Layout.t('timeline_retreat_by_dates') || 'подставлено по датам';
    } else if (fits.length > 1) {
        fillBookingRetreatSelect('');
        hint.textContent = Layout.t('timeline_retreat_many') || 'подходит несколько — выберите';
    } else {
        fillBookingRetreatSelect('');
    }
}

function fillBookingRetreatSelect(selectedId) {
    const sel = document.getElementById('bookingRetreat');
    if (sel) sel.innerHTML = retreatSelectHtml(selectedId,
        document.getElementById('bookingDateIn').value, document.getElementById('bookingDateOut').value);
    showRetreatWarn('booking');
    applyBookingRetreat();
}

// ===== Ретрит подставляет остальное (ВГ 08.10) =====
// Стороннее мероприятие — это группа: категория «Группа», название брони — имя группы.
// Контактное лицо — из ретрита (имя, телефон, телеграм из карточки). Есть у группы
// «Разовое питание по дням» — кухня считает по нему, галочек прасада у мест нет.
// Вписанное руками не перебиваем; при правке брони ничего не подставляем.
function resetBookingRetreatAuto() {
    const form = document.getElementById('bookingForm');
    delete form.name.dataset.manual;
    delete form.contact_name.dataset.auto;
    document.getElementById('bookingContactId').value = '';
    document.getElementById('bookingContactSuggestions').classList.add('hidden');
    setBookingPrasadByGroup(null);
}

async function applyBookingRetreat() {
    // При правке брони ничего не подставляем — только питание по заявке группы
    toggleBookingStaffFields();
    if (modalContext?.editResidentId) return applyBookingMealGroup();
    const form = document.getElementById('bookingForm');
    const retreatId = form.retreat_id.value;
    const r = allRetreats.find(x => x.id === retreatId);

    const catSel = document.getElementById('bookingCategory');
    const group = categories.find(c => c.slug === 'group');
    if (group && catSel.dataset.touched !== '1') {
        if (r?.is_external) { catSel.value = group.id; catSel.dataset.auto = '1'; }
        else if (catSel.dataset.auto === '1') { catSel.value = ''; delete catSel.dataset.auto; }
        toggleBookingStaffFields();
    }

    if (form.name.dataset.manual !== '1') form.name.value = r?.is_external ? Layout.getName(r) : '';

    if (!form.contact_name.value.trim() || form.contact_name.dataset.auto === '1') {
        const v = r?.contact_vaishnava_id && vaishnavas.find(x => x.id === r.contact_vaishnava_id);
        setBookingContact(v || null);
        if (v) form.contact_name.dataset.auto = '1';
    }

    applyBookingMealGroup();
}

// Заявка «Разовое питание по дням» ретрита на эти даты (мигр. 640) — кухня считает по ней
async function findByDayMealGroup(retreatId, from, to) {
    if (!retreatId) return null;
    // Группа питается сама (мигр. 826) — галочек прасада нет, база всё равно поставит «не питается»
    if (allRetreats.find(r => r.id === retreatId)?.meals_self) return { self: true };
    if (!from) return null;
    const { data } = await Layout.db.from('meal_groups').select('id, name')
        .eq('retreat_id', retreatId).eq('by_day', true).lte('start_date', to || from).gte('end_date', from).limit(1);
    // Выбрано «По заявке» (мигр. 1007), а самой заявки на эти дни ещё нет — прасад у места всё равно не ставим
    return data?.[0] || (allRetreats.find(r => r.id === retreatId)?.meals_mode === 'request' ? { missing: true } : null);
}

// Место группы, которая ест по заявке (мигр. 1007): «по заявке», а не «сам»
const byMealRequest = res => (res.has_meals === false || (res.breakfast === false && res.lunch === false))
    && (allRetreats.find(r => r.id === res.retreat_id)?.meals_mode === 'request'
        || !!(!res.retreat_id && payGroups.get(res.id)?.requests?.some(z => z.start_date <= (res.check_out || res.check_in) && z.end_date >= res.check_in)));

async function applyBookingMealGroup() {
    const form = document.getElementById('bookingForm');
    const retreatId = form.retreat_id.value;
    const mealGroup = await findByDayMealGroup(retreatId, form.check_in.value, form.check_out.value);
    if (form.retreat_id.value === retreatId) setBookingPrasadByGroup(mealGroup);
}

// То же при заселении: у мест группы «по дням» галочек прасада нет — иначе кухня
// посчитает человека дважды (поимённо и в числе заявки)
async function applyCheckinMealGroup() {
    const form = document.getElementById('checkinForm');
    const retreatId = form.retreat_id.value;
    const mealGroup = await findByDayMealGroup(retreatId, form.check_in.value, form.check_out.value);
    if (form.retreat_id.value !== retreatId) return;
    setPrasadByGroup(mealGroup, form, form.querySelector('[data-prasad-meals]'),
        document.getElementById('checkinPrasadByGroup'), form.meal_type);
}

function setBookingPrasadByGroup(mealGroup) {
    const form = document.getElementById('bookingForm');
    setPrasadByGroup(mealGroup, form, document.getElementById('bookingPrasadChecks'),
        document.getElementById('bookingPrasadByGroup'));
}

function setPrasadByGroup(mealGroup, form, checks, note, mealTypeSel) {
    // Ушли с группы «по дням» — галочки возвращаем
    if (!mealGroup && checks.dataset.byGroup === '1') form.breakfast.checked = form.lunch.checked = true;
    if (mealGroup) form.breakfast.checked = form.lunch.checked = false;
    checks.dataset.byGroup = mealGroup ? '1' : '';
    checks.classList.toggle('hidden', !!mealGroup);
    mealTypeSel?.classList.toggle('hidden', !!mealGroup);
    note.classList.toggle('hidden', !mealGroup);
    note.innerHTML = mealGroup?.self
        ? 'Группа питается самостоятельно (отмечено в карточке ретрита) — кухня не считает, прасад не начисляется.'
        : mealGroup?.missing
        ? 'Питание группы по заявке (отмечено в карточке ретрита), но на эти дни заявки ещё нет. Заведите её в <a class="link link-primary" href="../vaishnavas/groups.html" target="_blank">«Питании по заявке»</a>, иначе кухня этих людей не посчитает.'
        : mealGroup
        ? `Питание отдельно от проживания: кухня считает по заявке «${e(mealGroup.name)}» в <a class="link link-primary" href="../vaishnavas/groups.html" target="_blank">«Питании по заявке»</a>. Лишний едок — добавьте его в числа заявки.`
        : '';
    refreshStayForm(form.id.replace('Form', ''));
}

const cardHasContact = v => !!(v && (v.phone || v.telegram || v.telegram_username));

// Гостя сняли или заменили — его контакт из брони тоже убираем
function dropOwnContact(prev) {
    const form = document.getElementById('bookingForm');
    if (!prev || form.contact_name.value !== getVaishnavName(prev)) return;
    form.contact_name.value = '';
    if (form.contact_phone.value === (prev.phone || '')) form.contact_phone.value = '';
    if (form.contact_telegram.value === (prev.telegram || prev.telegram_username || '')) form.contact_telegram.value = '';
}

// Контактное лицо: из справочника — телефон и телеграм из карточки; иначе просто имя
function setBookingContact(v) {
    const form = document.getElementById('bookingForm');
    document.getElementById('bookingContactId').value = v?.id || '';
    form.contact_name.value = v ? getVaishnavName(v) : '';
    form.contact_phone.value = v?.phone || '';
    form.contact_telegram.value = v ? (v.telegram || v.telegram_username || '') : '';
    delete form.contact_name.dataset.auto;
}

function searchBookingContact(q) {
    const form = document.getElementById('bookingForm');
    delete form.contact_name.dataset.auto;
    document.getElementById('bookingContactId').value = '';
    const box = document.getElementById('bookingContactSuggestions');
    q = q.trim().toLowerCase();
    if (q.length < 2) { box.classList.add('hidden'); return; }
    const found = vaishnavas.filter(v => getVaishnavFullName(v).toLowerCase().includes(q)).slice(0, 10);
    if (!found.length) { box.classList.add('hidden'); return; }
    box.innerHTML = found.map(v => `<div class="p-2 hover:bg-base-200 cursor-pointer" data-contact-id="${v.id}">${e(getVaishnavFullName(v))}</div>`).join('');
    box.classList.remove('hidden');
}

document.getElementById('bookingContactSuggestions')?.addEventListener('click', ev => {
    const el = ev.target.closest('[data-contact-id]');
    if (!el) return;
    setBookingContact(vaishnavas.find(v => v.id === el.dataset.contactId));
    document.getElementById('bookingContactSuggestions').classList.add('hidden');
});
document.addEventListener('click', ev => {
    const box = document.getElementById('bookingContactSuggestions');
    if (box && !box.contains(ev.target) && ev.target.id !== 'bookingContactName') box.classList.add('hidden');
});

// Контакт выбран из справочника, а у группы контакта ещё нет — предложить запомнить
async function offerRetreatContact(retreatId, contactId) {
    const r = allRetreats.find(x => x.id === retreatId);
    if (!r?.is_external || !contactId || r.contact_vaishnava_id) return;
    const v = vaishnavas.find(x => x.id === contactId);
    if (!v || !confirm(`Запомнить ${getVaishnavName(v)} как контактное лицо группы «${Layout.getName(r)}»? В следующей брони подставится само.`)) return;
    const { error } = await Layout.db.from('retreats').update({ contact_vaishnava_id: contactId }).eq('id', retreatId);
    if (error) { Layout.handleError(error, 'Контактное лицо группы'); return; }
    r.contact_vaishnava_id = contactId;
}

function clearVaishnavSelection() {
    document.getElementById('checkinVaishnavId').value = '';
    document.getElementById('checkinVaishnavSearch').value = '';
    document.getElementById('checkinGuestName').value = '';
    document.getElementById('clearVaishnava').classList.add('hidden');
    // Телефон нового гостя
    document.getElementById('guestFields').classList.remove('hidden');
    updateCheckinDest();
    const sel = document.getElementById('checkinRetreat');
    // Заселение по брони с ретритом — ретрит брони не сбрасываем при смене человека
    if (sel && !(modalContext?.isConversion && modalContext.bookingRetreatId) && !modalContext?.extraRetreatId) delete sel.dataset.touched;
    suggestRetreat();
}

// Закрытие подсказок при клике вне
document.addEventListener('click', (e) => {
    const suggestions = document.getElementById('vaishnavaSuggestions');
    const searchInput = document.getElementById('checkinVaishnavSearch');
    if (suggestions && !suggestions.contains(e.target) && e.target !== searchInput) {
        suggestions.classList.add('hidden');
    }
    const bookingSuggestions = document.getElementById('bookingVaishnavaSuggestions');
    const bookingSearch = document.getElementById('bookingVaishnavSearch');
    if (bookingSuggestions && !bookingSuggestions.contains(e.target) && e.target !== bookingSearch) {
        bookingSuggestions.classList.add('hidden');
    }
});

// Делегирование кликов на подсказках вайшнавов
document.getElementById('vaishnavaSuggestions').addEventListener('click', ev => {
    const el = ev.target.closest('[data-action="select-vaishnava"]');
    if (el) selectVaishnava(el.dataset.id);
});

// Сохранение заселения
async function saveCheckin(e) {
    e.preventDefault();
    if (!canEditTimeline()) return;
    const form = e.target;
    // Превращение брони в заселение уже переспросило в convertToCheckin
    if (!modalContext.isConversion && !roomCheckinGuard(modalContext.roomId)) return;

    if (form.check_out.value && form.check_out.value < form.check_in.value) {
        Layout.showNotification(tf('timeline_checkout_before_checkin', 'Выезд не может быть раньше заезда'), 'error');
        return;
    }
    // Даты вне ретрита — только предупреждение (ТЗ 01.10, п. 4): прошедший ретрит из архива выбирают осознанно
    if (retreatDatesMismatch(form.retreat_id?.value, form.check_in.value, form.check_out.value)) {
        Layout.showNotification(retreatDatesMismatchText(), 'warning');
    }

    const mealTypeVal = form.meal_type.value || 'prasad';
    const data = {
        room_id: modalContext.roomId,
        category_id: form.category_id.value || null,
        vaishnava_id: form.vaishnava_id.value || soleSamePersonId(form.guest_name.value),
        guest_name: form.guest_name.value || null,
        guest_phone: form.guest_phone?.value || null,
        check_in: form.check_in.value,
        check_out: form.check_out.value || null,
        // Время у места вместо галочек «ранний/поздний» (670)
        ...ArrivalTime.toPlace(document.getElementById('checkinArrivalTime'), document.getElementById('checkinDepartureTime')),
        kitchen_note: form.kitchen_note.value.trim() || null,
        // Пустое поле не стирает «куда едет», отмеченное раньше в брони
        ...(!document.getElementById('checkinNextDestWrap').classList.contains('hidden') && form.next_destination.value.trim()
            ? { next_destination: form.next_destination.value.trim() } : {}),
        // Ретрит подставляется по датам, но остаётся на выбор: без него
        // человек не считается участником — не увидим ни долг, ни расселение
        retreat_id: form.retreat_id?.value || null,
        // «Заселить» = человек на пороге: приезд фиксируется всегда.
        // Заранее место держат через «Забронировать» или расселение ретрита.
        arrived_at: new Date().toISOString(),
        meal_type: mealTypeVal,
        // Самостоятельное проживание: без номера, живёт вне ашрама
        // Без номера — живёт вне ашрама (и при вписывании имени в место брони без номера)
        has_housing: !!modalContext.roomId,
        // Питание по заявке группы «по дням» — поимённо не питается
        has_meals: mealTypeVal !== 'self' && form.querySelector('[data-prasad-meals]').dataset.byGroup !== '1',
        // Галочки «Прасад» — основа расчёта порций на кухне
        breakfast: form.breakfast?.checked ?? true,
        lunch: form.lunch?.checked ?? true,
        notes: form.notes.value || null,
        status: 'confirmed',
        // Место на временной доп. кровати мероприятия (854)
        ...(modalContext.extraBed ? { extra_bed: true } : {})
    };
    const wholeRoom = form.whole_room.checked;

    // Проверка: должен быть либо вайшнав из БД, либо имя нового гостя
    // У мероприятия «без списка имён» (853) место заселяется без имени
    const noNamesRetreat = !!allRetreats.find(r => r.id === data.retreat_id)?.no_names;
    if (!data.vaishnava_id && !data.guest_name && !noNamesRetreat) {
        alert(Layout.t('select_vaishnava_or_enter_name'));
        return;
    }
    // Волонтёр и команда — департамент обязателен, как в брони; у остальных место его не меняет
    const staff = isStaffCategory(data.category_id);
    const service = staff ? (form.service?.value.trim() || null) : null;
    if (deptMode(data.category_id, data.retreat_id) !== 'none') data.department_id = form.department_id.value || null;
    // Ещё люди (самостоятельное проживание) — те же даты и поля, каждый своей записью
    const extraPeople = modalContext.isConversion ? [] : checkinExtraPeople();
    if (!rolesHaveDepartment([data, ...extraPeople])) return;
    const chosenIds = [data.vaishnava_id, ...extraPeople.map(p => p.id)].filter(Boolean);
    if (new Set(chosenIds).size !== chosenIds.length) {
        Layout.showNotification(tf('timeline_person_twice', 'Один и тот же человек выбран дважды'), 'error');
        return;
    }
    // «Номер целиком» на нескольких людей — это одна бронь (база иначе видит «чужих»), а у брони есть выезд
    const wholeTogether = wholeRoom && extraPeople.length > 0;
    if (wholeTogether && !data.check_out) {
        Layout.showNotification(tf('timeline_whole_room_needs_checkout', 'Номер целиком на несколько человек: укажите дату выезда'), 'error');
        return;
    }
    // Ночи ретрита «весь Гостевой дом» — осознанное подтверждение (668)
    if (!(await HouseGuard.confirmSave([data]))) return;

    // Новое имя — черновая карточка (842), телефон — в неё; волонтёру и команде — служение в карточку
    if (!data.vaishnava_id && data.guest_name) {
        data.vaishnava_id = await ensurePerson(null, data.guest_name.trim(), service, data.category_id,
            data.guest_phone ? { phone: data.guest_phone } : {});
        if (!data.vaishnava_id) return;
        data.guest_name = null;
        data.guest_phone = null;
    } else if (data.vaishnava_id && service) {
        await ensurePerson(data.vaishnava_id, '', service, data.category_id);
    }
    const extraRows = [];
    for (const p of extraPeople) {
        const id = await ensurePerson(p.id, p.name, p.service, p.category_id);
        if (!id) return;
        // «Куда едет» и примечание поварам — только у первого
        extraRows.push({ ...data, vaishnava_id: id, guest_name: null, guest_phone: null, next_destination: null, kitchen_note: null,
            category_id: p.category_id || data.category_id, department_id: p.department_id });
    }

    let error;

    if (modalContext.isConversion && modalContext.residentId) {
        // «Номер целиком» — у всех людей брони в номере. Снимаем до новых дат, ставим после
        const res = modalContext.residentRes;
        if (res.whole_room && !wholeRoom && !(await applyWholeRoom(res, false))) return;
        // Конвертация брони в заселение — обновляем существующую запись
        const result = await Layout.db
            .from('residents')
            .update(data)
            .eq('id', modalContext.residentId);
        error = result.error;
        if (!error && wholeRoom && !res.whole_room) await applyWholeRoom({ ...res, ...data }, true, document.getElementById('checkinVaishnavSearch').value.trim());
    } else {
        // Новое заселение (и ещё люди, если добавлены)
        const rows = [data, ...extraRows];
        let wholeBookingId = null;
        if (wholeTogether) {
            const first = document.getElementById('checkinVaishnavSearch').value.trim() || '—';
            const { data: bk, error: bErr } = await Layout.db.from('bookings').insert({
                name: first, contact_name: first, retreat_id: data.retreat_id, notes: data.notes,
                check_in: data.check_in, check_out: data.check_out, beds_count: rows.length, status: 'confirmed'
            }).select('id').single();
            if (bErr) { Layout.handleError(bErr, Layout.t('checkin_error')); return; }
            wholeBookingId = bk.id;
        }
        const result = await Layout.db.from('residents').insert(rows.map(r => ({ ...r, whole_room: wholeRoom,
            ...(wholeBookingId ? { booking_id: wholeBookingId } : {}) })));
        error = result.error;
        // Места не встали — пустую бронь этого же сохранения убираем
        if (error && wholeBookingId) await Layout.db.from('bookings').delete().eq('id', wholeBookingId);
    }

    if (error) {
        console.error('Error saving checkin:', error);
        alert(Layout.t('checkin_error') + ': ' + error.message);
        return;
    }

    await offerRetreatOnAdjacent(data.vaishnava_id, data.check_in, data.check_out, data.retreat_id);
    warnOutsideRetreat(data.retreat_id, data.check_in, data.check_out);
    document.getElementById('actionModal').close();
    showActionScreen();
    await loadTimelineData();
    renderTable();
    loadStayAlerts();
}

// Сохранение бронирования
// Человек есть — волонтёру/команде дописываем служение, если в карточке пусто;
// нет — заводим черновую карточку (842) со статусом по категории брони: команда,
// волонтёр или гость (поле статуса — «Вайшнавы 1», мигр. 619; is_team_member
// синхронизирует триггер). null — не вышло.
async function ensurePerson(vaishnavaId, typedName, service, categoryId, extra = {}) {
    if (vaishnavaId) {
        if (service) {
            const { error } = await Layout.db.from('vaishnavas').update({ service })
                .eq('id', vaishnavaId).is('service', null);
            if (error) console.error('service:', error);
        }
        return vaishnavaId;
    }
    // Такое имя уже есть — вторую карточку не заводим
    const same = samePeople(typedName);
    if (same.length) {
        Layout.showNotification(tf('timeline_person_same_name', 'Уже есть в справочнике: {names}. Выберите человека из списка. Если это другой человек — допишите к имени отличие')
            .replace('{names}', () => same.map(v => getVaishnavFullName(v)).join(', ')), 'error');
        return null;
    }
    const status = !isStaffCategory(categoryId) ? 'guest'
        : categories.find(c => c.id === categoryId)?.slug === 'team' ? 'team' : 'volunteer';
    const { data: draft, error } = await Layout.db.from('vaishnavas')
        .insert({ ...DraftCard.fields(typedName), ...extra, service, status, is_draft: true })
        .select('id, spiritual_name, first_name, last_name, gender, phone, birth_date, status')
        .single();
    if (error) { Layout.handleError(error, tf('timeline_draft_card', 'Черновая карточка')); return null; }
    vaishnavas.push(draft);
    Layout.showNotification(tf('timeline_draft_card_created', 'Заведена черновая карточка «{name}» — дополните её, когда будут данные').replace('{name}', typedName), 'info');
    return draft.id;
}

async function saveBooking(e) {
    e.preventDefault();
    if (!canEditTimeline()) return;
    const form = e.target;
    if (modalContext?.editResidentId) return saveBookingEdit(form);

    // Люди брони — каждый на своё место; мест не меньше, чем людей
    const people = bookingPeople();
    const bedsCount = Math.max(parseInt(form.beds_count.value) || 1, people.length);

    // Создаём бронирование
    // Время у места вместо галочек «ранний/поздний» (670)
    const mainTimes = ArrivalTime.toPlace(document.getElementById('bookingArrivalTime'), document.getElementById('bookingDepartureTime'));
    const kitchenNote = form.kitchen_note.value.trim() || null;
    const bookingBreakfast = form.breakfast?.checked ?? true;
    const bookingLunch = form.lunch?.checked ?? true;
    const bookingName = form.name.value.trim() || null;

    const bookingRetreatId = form.retreat_id?.value || null;
    if (form.check_out.value && form.check_out.value < form.check_in.value) {
        Layout.showNotification(tf('timeline_checkout_before_checkin', 'Выезд не может быть раньше заезда'), 'error');
        return;
    }
    if (retreatDatesMismatch(bookingRetreatId, form.check_in.value, form.check_out.value)) {
        Layout.showNotification(retreatDatesMismatchText(), 'warning');
    }
    // Свои даты у людей брони: выезд не раньше заезда; бронь — от раннего заезда до позднего выезда
    for (const p of people) {
        p.check_in = p.check_in || form.check_in.value;
        p.check_out = p.check_out || form.check_out.value;
        if (p.check_out && p.check_out < p.check_in) {
            Layout.showNotification(`${p.name || tf('timeline_vaishnava', 'Вайшнав')}: ${tf('timeline_checkout_before_checkin', 'Выезд не может быть раньше заезда')}`, 'error');
            return;
        }
    }
    const bookingCheckIn = people.reduce((m, p) => p.check_in < m ? p.check_in : m, form.check_in.value);
    const bookingCheckOut = people.reduce((m, p) => p.check_out > m ? p.check_out : m, form.check_out.value);
    const bookingCategoryId = form.category_id?.value || null;
    const chosenIds = people.map(p => p.id).filter(Boolean);
    if (new Set(chosenIds).size !== chosenIds.length) {
        Layout.showNotification(tf('timeline_person_twice', 'Один и тот же человек выбран дважды'), 'error');
        return;
    }

    // Волонтёр и команда (ВГ 02.10): департамент обязателен; человек — из справочника,
    // а если его там нет, по вписанному имени заводим черновую карточку
    const staff = isStaffCategory(bookingCategoryId);
    if (!rolesHaveDepartment(people)) return;
    if (staff && !people[0].id && !people[0].name) {
        Layout.showNotification(tf('timeline_person_required', 'Укажите человека: выберите из справочника или впишите имя — заведём черновую карточку'), 'error');
        return;
    }
    const servesIds = bookingServesIds();
    if (bookingHasServes()) warnNoServes(categories.find(c => c.slug === 'retreat_volunteer')?.id, servesIds);

    // Ночи ретрита «весь Гостевой дом» — осознанное подтверждение (668); у людей могут быть свои даты
    const houseRows = [{ check_in: form.check_in.value, check_out: form.check_out.value }, ...people]
        .filter(p => p.check_in)
        .map(p => ({ room_id: modalContext.roomId, check_in: p.check_in, check_out: p.check_out || form.check_out.value, retreat_id: bookingRetreatId }));
    if (!(await HouseGuard.confirmSave(houseRows))) return;

    // У каждого вписанного имени — черновая карточка (842): и у команды, и у гостя
    for (const p of people) {
        if (!p.id && !p.name) continue;   // безымянное место со своими датами — карточка не нужна
        if (!isStaffCategory(p.category_id) && p.id) continue;
        p.id = await ensurePerson(p.id, p.name, p.service, p.category_id);
        if (!p.id) return;
    }
    const bookingVaishnavaId = people[0].id;

    const bookingData = {
        name: bookingName,
        contact_name: form.contact_name.value,
        contact_phone: form.contact_phone.value || null,
        contact_telegram: form.contact_telegram.value.trim() || null,
        handled_by: form.handled_by.value || null,
        contact_via: form.contact_via.value || null,
        check_in: bookingCheckIn,
        check_out: bookingCheckOut,
        beds_count: bedsCount,
        retreat_id: bookingRetreatId,
        early_checkin: mainTimes.early_checkin,
        late_checkout: mainTimes.late_checkout,
        notes: form.notes.value || null,
        status: 'confirmed'
    };

    const { data: booking, error: bookingError } = await Layout.db
        .from('bookings')
        .insert(bookingData)
        .select()
        .single();

    if (bookingError) {
        console.error('Error saving booking:', bookingError);
        alert(Layout.t('booking_error') + ': ' + bookingError.message);
        return;
    }

    // Создаём placeholder резидентов для бронирования.
    // Места по порядку — за указанными людьми, остальные безымянные.
    const residents = [];
    for (let i = 0; i < bedsCount; i++) {
        const person = people[i];
        const role = person || people[0];   // безымянные места — как у первого
        residents.push({
            room_id: modalContext.roomId,
            booking_id: booking.id,
            vaishnava_id: person?.id || null,
            guest_name: person && !person.id ? (person.name || null) : null,
            // Роль у каждого своя (ВГ 24.12); пусто — «Гость»
            category_id: role.category_id || categories.find(c => c.slug === 'guest')?.id,
            // Департамент — у каждого места; у места с человеком база пишет его в историю служения
            department_id: role.department_id,
            serves_retreat_ids: isServesCategory(role.category_id) ? servesIds : [],
            // Ретрит с брони: без него место не свяжется ни с регистрацией,
            // ни с долгом при выезде
            retreat_id: bookingRetreatId,
            check_in: person?.check_in || form.check_in.value,
            check_out: person?.check_out || form.check_out.value,
            // Время — общее, у кого «свои даты» — своё (670)
            ...(person?.times || mainTimes),
            // Примечание поварам — одно на бронь, у первого места
            kitchen_note: i === 0 ? kitchenNote : null,
            // Доп. кровать мероприятия (854) — одна на номер: первое место брони
            ...(modalContext.extraBed && i === 0 ? { extra_bed: true } : {}),
            // Одноместное расселение (724): отметка у всех мест брони
            whole_room: form.whole_room.checked,
            // Без номера — живёт вне ашрама, только питание (окно «Начислить группе» не берёт ночи)
            has_housing: !!modalContext.roomId,
            // В номере «питается?» уточняют при заселении; без номера бронь и есть питание
            has_meals: modalContext.roomId ? null : (bookingBreakfast || bookingLunch),
            // Питание считается уже с брони, не дожидаясь заселения
            breakfast: bookingBreakfast,
            lunch: bookingLunch,
            status: 'confirmed'
        });
    }

    const { data: created, error: residentsError } = await Layout.db.from('residents').insert(residents).select('id');
    if (!residentsError) await saveBookingKids((created || []).map(r => r.id));

    if (residentsError) {
        console.error('Error saving booking residents:', residentsError);
        // Места не встали (например, накладка — 655): пустую бронь этого же сохранения убираем,
        // форма остаётся открытой — поправить даты или номер и сохранить снова
        await Layout.db.from('bookings').delete().eq('id', booking.id);
        Layout.showNotification(residentsError.message, 'error');
        return;
    } else {
        await offerRetreatOnAdjacent(bookingVaishnavaId, form.check_in.value, form.check_out.value, bookingRetreatId);
        warnOutsideRetreat(bookingRetreatId, bookingCheckIn, bookingCheckOut);
        await offerRetreatContact(bookingRetreatId, document.getElementById('bookingContactId').value);
    }

    document.getElementById('actionModal').close();
    showActionScreen();
    await loadTimelineData();
    renderTable();
    loadStayAlerts();
}

// Обработчик других действий
async function handleAction(action) {
    const startDate = document.getElementById('modalCheckIn').value;
    const endDate = document.getElementById('modalCheckOut').value;

    if (action === 'cleaning' || action === 'linen') {
        // Для белья: только половина ячейки (end_date = start_date)
        const finalEndDate = action === 'linen' ? startDate : endDate;

        const { error } = await Layout.db.from('room_cleanings').insert({
            room_id: modalContext.roomId,
            start_date: startDate,
            end_date: finalEndDate,
            type: action
        });

        if (error) {
            alert(Layout.t('error') + ': ' + error.message);
            return;
        }

        document.getElementById('actionModal').close();
        await loadTimelineData();
        renderTable();
        loadStayAlerts();
        return;
    }

    if (action === 'repair') {
        // TODO: Закрытие на ремонт
        alert(Layout.t('feature_in_development'));
    }

    document.getElementById('actionModal').close();
}

// Текущий резидент для модалки
let currentResident = null;
// День, на который кликнули (для выселения)
let clickedDayIndex = null;

// Открыть модалку резидента из хранилища
function openResidentFromMap(guestId, event) {
    const guestData = guestsMap.get(guestId);
    if (!guestData) {
        console.error('Guest not found:', guestId);
        return;
    }

    // Вычисляем день клика по позиции мыши на плашке
    // Используем полудни (колонки) для точного расчёта
    if (event) {
        const bar = event.target.closest('.guest-bar');
        if (bar) {
            const rect = bar.getBoundingClientRect();
            const clickX = event.clientX - rect.left;
            const barWidth = rect.width;
            // Считаем в полуднях (колонках) для точности
            const startCol = guestData.startDay * 2 + guestData.startHalf;
            const endCol = guestData.endDay * 2 + guestData.endHalf;
            const totalCols = endCol - startCol + 1;
            const colOffset = Math.floor((clickX / barWidth) * totalCols);
            const clickedCol = startCol + colOffset;
            // Конвертируем колонку обратно в день
            clickedDayIndex = Math.floor(clickedCol / 2);
        } else {
            clickedDayIndex = guestData.endDay;
        }
    } else {
        clickedDayIndex = guestData.endDay;
    }

    openResidentModal(guestData, guestData.buildingName, guestData.roomName);
}

// Всё пребывание в номере: части подряд по continues_from. Части за краем видимого периода — из базы
async function wholeStay(res) {
    const COLS = 'id, continues_from, check_in, check_out, status, arrived_at, retreat_id, retreats(name_ru, name_en, name_hi), bookings(name)';
    const find = async (loaded, column, value) => {
        const here = periodResidents.find(loaded);
        if (here) return here;
        const { data, error } = await Layout.db.from('residents').select(COLS).eq(column, value).neq('status', 'cancelled');
        if (error) console.error('whole stay:', error);
        return data?.[0] || null;
    };
    const parts = [res];
    for (let r = res; r.continues_from;) {
        const id = r.continues_from;
        const pred = await find(x => x.id === id, 'id', id);
        if (!pred || pred.check_out !== r.check_in || parts.includes(pred)) break;
        parts.unshift(pred);
        r = pred;
    }
    for (let r = res; r.check_out;) {
        const id = r.id;
        const next = await find(x => x.continues_from === id && x.status !== 'cancelled', 'continues_from', id);
        if (!next || next.check_in !== r.check_out || parts.includes(next)) break;
        parts.push(next);
        r = next;
    }
    return parts;
}

async function renderWholeStay(res) {
    const parts = await wholeStay(res);
    const box = document.getElementById('residentWholeStay');
    // Окно уже закрыли или открыли другого человека
    if (!box || parts.length < 2 || currentResident?.rawData?.id !== res.id) return;
    const first = parts[0], last = parts[parts.length - 1];
    const status = last.status === 'checked_out' ? t('timeline_checked_out')
        : first.arrived_at ? tf('stay_status_staying', 'Проживает') : t('timeline_booking');
    const range = (a, b) => `${DateUtils.formatShort(a)} – ${b ? DateUtils.formatShort(b) : '—'}`;
    const partName = p => p.retreat_id
        ? (Layout.getName(allRetreats.find(r => r.id === p.retreat_id) || p.retreats || {}) || p.bookings?.name || '')
        : tf('timeline_guest_no_event', 'гость без события');
    box.innerHTML = `<div class="rounded-lg border border-gray-300 p-3 my-2">
        <div class="flex justify-between gap-2 font-semibold">
            <span>${e(tf('timeline_whole_stay', 'Всё пребывание'))}: ${range(first.check_in, last.check_out)}</span>
            <span>${e(status)}</span>
        </div>
        <div class="flex flex-col gap-1 mt-2">${parts.map(p => {
            const text = `<span class="whitespace-nowrap">${range(p.check_in, p.check_out)}</span><span class="text-left">${e(partName(p))}</span>`;
            const cls = 'flex gap-3 rounded px-2 py-1 text-sm';
            return p.id === res.id ? `<div class="${cls} bg-gray-200 font-medium" aria-current="true">${text}</div>`
                : guestsMap.has(p.id) ? `<button type="button" class="${cls} link" data-action="open-stay-part" data-id="${p.id}">${text}</button>`
                : `<div class="${cls}">${text}</div>`;
        }).join('')}</div>
        <div class="text-xs text-gray-600 mt-2">${e(tf('timeline_whole_stay_hint', 'Ниже — данные выделенного периода. Нажмите на другой, чтобы открыть его. «Выселить» и «Отменить выселение» действуют на всё пребывание.'))}</div>
    </div>`;
    box.querySelectorAll('[data-action="open-stay-part"]').forEach(b => b.addEventListener('click', () => openResidentFromMap(b.dataset.id)));
}

// Открыть модалку резидента
function openResidentModal(guestData, buildingName, roomName) {
    currentResident = guestData;
    const res = guestData.rawData;
    const isBooking = guestData.isBooking;
    const isCheckedOut = res.status === 'checked_out';

    // Заголовок
    let title = isBooking ? t('timeline_booking') : t('timeline_stay');
    if (isCheckedOut) title = t('timeline_checked_out');
    document.getElementById('residentModalTitle').textContent = title;

    // Локация
    document.getElementById('residentModalLocation').textContent = res.room_id
        ? `${buildingName} → ${t('timeline_room')} ${roomName}`
        : selfBlockLabel(selfKind(res));

    // Информация
    let infoHtml = '';

    // Имя (с ссылкой на профиль, если есть vaishnava_id)
    const nameLink = res.vaishnava_id
        ? `<a href="../vaishnavas/person.html?id=${res.vaishnava_id}" class="link link-primary">${guestData.name}</a>`
        : guestData.name;
    infoHtml += `<div class="flex justify-between py-1 border-b">
        <span class="text-gray-500">${t('timeline_guest')}:</span>
        <span class="font-medium">${nameLink}</span>
    </div>`;
    // Одно пребывание из частей «сам» / мероприятие (844, 883) — общие даты и периоды (ВГ 30.12)
    infoHtml += '<div id="residentWholeStay"></div>';
    // Дети без кровати — «+1» к этому месту (мигр. 650)
    infoHtml += '<div id="residentKids"></div>';

    // Особые потребности из CRM — видны при заселении, без перехода в другой раздел (ТЗ 2.3)
    {
        const нужды = res.vaishnava_id && res.retreat_id
            && specialNeedsMap.get(`${res.vaishnava_id}_${res.retreat_id}`);
        if (нужды) {
            infoHtml += `<div class="flex justify-between py-1 border-b">
                <span class="text-gray-500">${t('special_needs_col')}:</span>
                <span class="font-medium text-amber-700">${Layout.escapeHtml(нужды)}</span>
            </div>`;
        }
    }

    // Долг по финмодулю: шахматка знает только факт, суммы — в карточке финмодуля
    // (страница сама проверит права; ресепшену без fin-прав покажет отказ)
    if (guestData.hasDebt) {
        infoHtml += `<div class="flex justify-between py-1 border-b">
            <span class="text-gray-500">${t('timeline_finance_card')}:</span>
            <span class="font-medium text-error">
                ${t('timeline_has_debt')}
                <a href="${finHref(res)}" class="link link-primary ml-1">→</a>
            </span>
        </div>`;
    }

    if (!guestData.hasDebt && guestData.hasCredit) {
        infoHtml += `<div class="flex justify-between py-1 border-b">
            <span class="text-gray-500">${t('timeline_finance_card')}:</span>
            <span class="font-medium text-success">
                ${t('timeline_we_owe')}
                <a href="${finHref(res)}" class="link link-primary ml-1">→</a>
            </span>
        </div>`;
    }

    // Гость без события: начислить и принять оплату — в Финансах по этому визиту (ВГ, 29.09)
    if (!guestData.hasDebt && !guestData.hasCredit && !res.retreat_id && res.category_id === GUEST_CATEGORY_ID
        && (window.hasPermission?.('fin_admin') || window.hasPermission?.('fin_observer'))) {
        infoHtml += `<div class="flex justify-between py-1 border-b">
            <span class="text-gray-500">${t('timeline_finance_card')}:</span>
            <span>${uncharged.has(res.id) ? `<span class="text-gray-500 mr-1">${Layout.escapeHtml(tf('timeline_not_charged', 'Не начислено и не оплачено'))} ·</span>` : ''}<a href="${finHref(res)}" class="link link-primary font-medium">${Layout.escapeHtml(tf('timeline_charge_payment', 'Начисление и оплата'))} →</a></span>
        </div>`;
    }
    // Кто платит вместе и кнопка в начисление или оплату (1006)
    if (noEventGuest(res)) infoHtml += '<div id="residentPayGroup"></div>';

    // Группа (стороннее мероприятие): платит организатор за все места — из карточки любого
    // члена группы сразу в окно «Начислить группе», его строка подсвечена (ВГ 12.12)
    if (res.retreat_id && allRetreats.find(r => r.id === res.retreat_id)?.is_external
        && window.hasPermission?.('fin_admin')) {
        infoHtml += `<div class="flex justify-between py-1 border-b">
            <span class="text-gray-500">${Layout.escapeHtml(tf('timeline_group_payment', 'Оплата группы'))}:</span>
            <a href="../finance/participants.html?retreat=${res.retreat_id}&group=1&focus=${res.id}&from=timeline" class="link link-primary font-medium">${Layout.escapeHtml(tf('timeline_group_charge', 'Начислить группе и оплата'))} →</a>
        </div>`;
    }

    // Больше 3 дней до/после ретрита — подсказка вынести хвост в «Гости без события» (вариант 2, ВГ 01.10)
    {
        const o = outsideRetreat(res.retreat_id, res.check_in, res.check_out);
        if (o && !isBooking && !outsideDismissed(res.id)) {
            const кнопка = (side, n, label) => n && canEditTimeline()
                ? `<button type="button" class="btn btn-xs btn-warning btn-outline" data-action="split-retreat" data-side="${side}">${label}</button>` : '';
            infoHtml += `<div class="alert alert-warning py-2 px-3 my-2 text-sm flex flex-wrap items-center gap-2" id="outsideRetreatAlert">
                <span class="flex-1">${Layout.escapeHtml(outsideRetreatText(o))}</span>
                ${кнопка('before', o.before, tf('timeline_split_before', 'Разделить: до ретрита'))}
                ${кнопка('after', o.after, tf('timeline_split_after', 'Разделить: после ретрита'))}
                <button type="button" class="btn btn-xs btn-ghost" data-action="dismiss-outside" title="${Layout.escapeHtml(tf('close', 'Закрыть'))}">✕</button>
            </div>`;
        }
    }

    // Переезд в другой номер (849): у прежней записи — куда и с какого дня, у новой — откуда
    {
        const next = periodResidents.find(r => r.moved_from === res.id && r.status !== 'cancelled');
        const prev = res.moved_from && periodResidents.find(r => r.id === res.moved_from);
        const fill = (key, def, r, date) => {
            const p = roomPlaceMap.get(r.room_id) || {};
            return tf(key, def).replace('{date}', DateUtils.formatShort(date))
                .replace('{building}', p.building || '').replace('{room}', p.room || '');
        };
        if (next) infoHtml += `<div class="alert alert-info py-2 px-3 my-2 text-sm">${Layout.escapeHtml(fill('timeline_moved_to', 'С {date} — {building} №{room} (переехал)', next, next.check_in))}</div>`;
        if (prev) infoHtml += `<div class="alert alert-info py-2 px-3 my-2 text-sm">${Layout.escapeHtml(fill('timeline_moved_from', 'До {date} — {building} №{room} (переезд)', prev, prev.check_out))}</div>`;
    }

    // Исключения Form III (849, ВГ 02.12): не подавать прибытие / не выписывать — в исключительных случаях
    if (askDestination(res) && !isBooking) {
        const dis = canEditTimeline() ? '' : 'disabled';
        const box = (field, key, def) => `<label class="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" class="checkbox checkbox-xs" ${res[field] ? 'checked' : ''} ${dis}
                onchange="setForm3Skip('${field}', this.checked)"> ${Layout.escapeHtml(tf(key, def))}</label>`;
        infoHtml += `<div class="flex flex-wrap gap-x-4 gap-y-1 text-sm my-2">
            ${box('form3_skip_arrival', 'timeline_form3_skip_arrival', 'Не подавать прибытие в Form III')}
            ${box('form3_skip_checkout', 'timeline_form3_skip_checkout', 'Не выписывать в Form III')}</div>`;
    }

    // Проживание по внутреннему ретриту заходит на начало следующего внутреннего (летние
    // художники → зимний с 01.12) — подсказка перевести с даты его старта (ВГ 01.10, «Шахматка 8»)
    {
        const next = nextInternalRetreat(res);
        if (next && !isBooking) {
            const txt = tf('timeline_next_internal', 'С {date} идёт «{name}». Перевести проживание на него с этой даты?')
                .replace('{date}', DateUtils.formatShort(next.start_date)).replace('{name}', Layout.getName(next));
            infoHtml += `<div class="alert alert-info py-2 px-3 my-2 text-sm flex flex-wrap items-center gap-2">
                <span class="flex-1">${Layout.escapeHtml(txt)}</span>
                ${canEditTimeline() ? `<button type="button" class="btn btn-xs btn-info btn-outline" data-action="move-next-retreat" data-id="${next.id}">${Layout.escapeHtml(tf('timeline_next_internal_btn', 'Перевести с {date}').replace('{date}', DateUtils.formatShort(next.start_date)))}</button>` : ''}
            </div>`;
        }
    }

    // Категория
    if (res.resident_categories) {
        infoHtml += `<div class="flex justify-between py-1 border-b">
            <span class="text-gray-500">${t('timeline_category')}:</span>
            <span class="font-medium">${Layout.getName(res.resident_categories)}</span>
        </div>`;
    }

    // Департамент места (ВГ 02.10): виден у всех, у волонтёра и команды — обязателен;
    // меняется на месте, без пересоздания брони. Место с человеком — база пишет его
    // в историю служения на даты места (миграция 614)
    if (res.department_id || isStaffCategory(res.category_id)) {
        const control = canEditTimeline()
            ? `<select class="select select-bordered select-sm max-w-[16rem]${res.department_id ? '' : ' border-error'}" onchange="setResidentDepartment(this)">
                   <option value="">—</option>
                   ${departments.filter(d => d.for_people || d.id === res.department_id).map(d => `<option value="${d.id}" ${d.id === res.department_id ? 'selected' : ''}>${e(Layout.getName(d))}</option>`).join('')}
               </select>`
            : `<span class="font-medium">${e(departmentName(res.department_id) || '—')}</span>`;
        infoHtml += `<div class="flex justify-between items-center gap-2 py-1 border-b">
            <span class="text-gray-500">${e(deptModeLabel(isStaffCategory(res.category_id) ? 'staff' : 'payer'))}:</span>
            ${control}
        </div>`;
    }
    // «Волонтёр ретрита» (697): на какие ретриты приехал — правится кнопкой «Изменить»
    if (isServesCategory(res.category_id)) {
        const names = (res.serves_retreat_ids || []).map(id => allRetreats.find(r => r.id === id)).filter(Boolean).map(r => Layout.getName(r));
        infoHtml += `<div class="flex justify-between gap-2 py-1 border-b">
            <span class="text-gray-500">${tf('timeline_serves_short', 'Служит на ретритах')}:</span>
            <span class="font-medium text-right ${names.length ? '' : 'text-warning'}">${names.length ? e(names.join(', ')) : '⚠ ' + e(tf('timeline_serves_not_set', 'не отмечены'))}</span>
        </div>`;
    }
    if (res.vaishnavas?.service) {
        infoHtml += `<div class="flex justify-between py-1 border-b">
            <span class="text-gray-500">${tf('service', 'Служение')}:</span>
            <span class="font-medium">${e(res.vaishnavas.service)}</span>
        </div>`;
    }

    // Ретрит брони — виден всегда, при правах меняется на месте. Бронь с ретритом
    // делает человека участником (регистрацию создаёт база, миграция 524)
    if (res.vaishnava_id || res.retreat_id) {
        const known = allRetreats.find(r => r.id === res.retreat_id) || periodRetreats.find(r => r.id === res.retreat_id);
        let control;
        if (canEditTimeline()) {
            let options = retreatSelectHtml(res.retreat_id || '', res.check_in, res.check_out || res.check_in);
            if (res.retreat_id && !allRetreats.some(r => r.id === res.retreat_id)) {
                options += `<option value="${res.retreat_id}" selected>${e(known ? Layout.getName(known) : '—')}</option>`;
            }
            control = `<select class="select select-bordered select-sm max-w-[16rem]" onchange="setResidentRetreat(this)">${options}</select>`;
        } else {
            control = `<span class="font-medium">${known ? e(Layout.getName(known)) : (Layout.t('timeline_no_retreat') || '— без ретрита —')}</span>`;
        }
        infoHtml += `<div class="flex justify-between items-center gap-2 py-1 border-b">
            <span class="text-gray-500">${Layout.t('nav_retreats') || 'Ретрит'}:</span>
            ${control}
        </div>`;
    }

    // Даты
    infoHtml += `<div class="flex justify-between py-1 border-b">
        <span class="text-gray-500">${t('timeline_checkin')}:</span>
        <span class="font-medium">${formatDisplayDate(res.check_in)}${res.early_checkin ? ` (${e(ArrivalTime.legacyLabel('in').toLowerCase())})` : ''}${res.arrival_time ? ` · ${e(ArrivalTime.label(res, 'in'))}` : ''}</span>
    </div>`;
    // Плейсхолдер для времени приезда (заполняется асинхронно)
    infoHtml += `<div id="residentArrivalTime" class="hidden flex justify-between py-1 border-b">
        <span class="text-gray-500">${t('timeline_arrival_time')}:</span>
        <span class="font-medium" id="residentArrivalTimeValue"></span>
    </div>`;

    if (res.check_out) {
        infoHtml += `<div class="flex justify-between py-1 border-b">
            <span class="text-gray-500">${t('timeline_checkout')}:</span>
            <span class="font-medium">${formatDisplayDate(res.check_out)}${res.late_checkout ? ` (${e(ArrivalTime.legacyLabel('out').toLowerCase())})` : ''}${res.departure_time ? ` · ${e(ArrivalTime.label(res, 'out'))}` : ''}</span>
        </div>`;
    }
    // Номер целиком (724) — одноместное расселение: остальные места номера закрыты
    if (res.room_id && (res.whole_room || canEditTimeline())) {
        infoHtml += `<div class="flex justify-between items-center gap-2 py-1 border-b">
            <span class="text-gray-500">${e(tf('timeline_whole_room', 'Номер целиком (без подселения)'))}:</span>
            ${canEditTimeline()
                ? `<input type="checkbox" class="toggle toggle-sm toggle-primary" ${res.whole_room ? 'checked' : ''} onchange="setResidentWholeRoom(this)">`
                : `<span class="font-medium">✓</span>`}
        </div>`;
    }
    // Плейсхолдер для времени отъезда
    infoHtml += `<div id="residentDepartureTime" class="hidden flex justify-between py-1 border-b">
        <span class="text-gray-500">${t('timeline_departure_time')}:</span>
        <span class="font-medium" id="residentDepartureTimeValue"></span>
    </div>`;

    // Телефон
    if (res.guest_phone) {
        infoHtml += `<div class="flex justify-between py-1 border-b">
            <span class="text-gray-500">${t('timeline_phone')}:</span>
            <span class="font-medium">${e(res.guest_phone)}</span>
        </div>`;
    }
    // Почта, телеграм и рейсы — из «Вставить список» (мигр. 728, 729)
    for (const [val, label] of [[res.guest_email, tf('email', 'Почта')], [res.guest_telegram, 'Telegram'],
        [res.arrival_flight, tf('timeline_arrival_flight', 'Рейс прилёта')], [res.departure_flight, tf('timeline_departure_flight', 'Рейс вылета')]]) {
        if (!val) continue;
        infoHtml += `<div class="flex justify-between py-1 border-b">
            <span class="text-gray-500">${e(label)}:</span>
            <span class="font-medium">${e(val)}</span>
        </div>`;
    }

    // Питание
    if (!isBooking) {
        const mealsLabel = byMealRequest(res) ? tf('timeline_meals_by_request', 'Питание по заявке') : res.has_meals === true ? t('timeline_meals_yes') : res.has_meals === false ? t('timeline_meals_no') : t('timeline_meals_unknown');
        infoHtml += `<div class="flex justify-between py-1 border-b">
            <span class="text-gray-500">${t('timeline_meals')}:</span>
            <span class="font-medium">${mealsLabel}</span>
        </div>`;
    }

    // Питание по дням — отлучки без разрезания проживания (мигр. 627)
    if (res.has_meals !== false && res.check_out && canEditTimeline()) {
        const nSkips = mealSkipsMap.get(res.id)?.size || 0;
        infoHtml += `<div class="flex justify-between items-center gap-2 py-1 border-b">
            <span class="text-gray-500">${e(tf('timeline_meal_days', 'Питание по дням'))}${nSkips ? ` <span class="badge badge-warning badge-sm">${e(tf('timeline_meal_skipped_n', 'пропусков: {n}').replace('{n}', nSkips))}</span>` : ''}</span>
            <button class="btn btn-xs btn-outline" data-action="meal-days">${e(tf('timeline_away', 'Уезжает на время'))} / ${e(tf('edit', 'Изменить'))}</button>
        </div>`;
    }

    // Примечания
    if (res.notes) {
        infoHtml += `<div class="flex justify-between py-1 border-b">
            <span class="text-gray-500">${t('timeline_notes')}:</span>
            <span class="font-medium">${e(res.notes)}</span>
        </div>`;
    }

    // Бронирование
    if (res.bookings) {
        if (res.bookings.name) {
            infoHtml += `<div class="flex justify-between py-1 border-b">
                <span class="text-gray-500">${t('timeline_booking')}:</span>
                <span class="font-medium">${e(res.bookings.name)}</span>
            </div>`;
        }
        const b = res.bookings;
        const card = vaishnavas.find(v => v.id === res.vaishnava_id);
        // Контакт — сам гость, а в брони телефона нет: берём из его карточки
        const own = card && b.contact_name === getVaishnavName(card) ? card : null;
        const phone = b.contact_phone || own?.phone;
        const tg = b.contact_telegram || own?.telegram || own?.telegram_username;
        const contact = [e(b.contact_name || ''), phone && BookingContact.phoneHtml(phone),
            tg && BookingContact.telegramHtml(tg), b.contact_email && e(b.contact_email)].filter(Boolean).join(' · ');
        const noContact = res.status !== 'checked_out' && !BookingContact.isPast(res.check_out) && !phone && !tg && !b.contact_email
            && !res.guest_phone && !res.guest_telegram && !res.guest_email && !cardHasContact(card);
        if (contact || noContact) {
            infoHtml += `<div class="flex justify-between gap-3 py-1 border-b">
                <span class="text-gray-500 shrink-0">${e(tf('booking_guest_contact', 'Контакт гостя'))}:</span>
                <span class="font-medium text-right">${contact}${noContact
                    ? ` <span class="text-warning whitespace-nowrap">⚠ ${e(tf('booking_no_guest_contact', 'Нет контакта гостя'))}</span>` : ''}</span>
            </div>`;
        }
        if (b.handled_by || b.contact_via) {
            const who = vaishnavas.find(v => v.id === b.handled_by);
            infoHtml += `<div class="flex justify-between gap-3 py-1 border-b">
                <span class="text-gray-500 shrink-0">${e(tf('booking_handled_by', 'Договаривался'))}:</span>
                <span class="font-medium text-right">${[
                    who && `<a class="link" href="../vaishnavas/person.html?id=${who.id}">${e(getVaishnavName(who))}</a>`,
                    b.contact_via && BookingContact.viaHtml(b.contact_via, phone, tg)].filter(Boolean).join(' · ')}</span>
            </div>`;
        }
        // Примечание брони (ТЗ 01.10, п. 6): пишется в форме брони, а раньше не было видно нигде
        if (res.bookings.notes && res.bookings.notes !== res.notes) {
            infoHtml += `<div class="flex justify-between gap-3 py-1 border-b">
                <span class="text-gray-500 shrink-0">${tf('timeline_booking_notes', 'Примечание брони')}:</span>
                <span class="font-medium text-right whitespace-pre-line">${e(res.bookings.notes)}</span>
            </div>`;
        }
    }

    document.getElementById('residentInfo').innerHTML = infoHtml;
    renderWholeStay(res);
    renderKidsRow();
    renderPayGroup();
    loadResidentHistory(res);

    // Кнопки действий (только если есть права на редактирование)
    let actionsHtml = '';
    const canEdit = canEditTimeline();

    if (canEdit) {
        // Правка всех полей брони/проживания в форме «Бронирование» (ТЗ 01.10, п. 7)
        actionsHtml += `<button class="btn btn-outline" data-action="edit-booking">
            <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15.232 5.232l3.536 3.536M9 13l6.232-6.232a2.5 2.5 0 113.536 3.536L12.536 16.536A4 4 0 0110 17.5H7v-3a4 4 0 011-2.5z" />
            </svg>
            ${e(tf('edit', 'Изменить'))}
        </button>`;
        // Бронь на несколько мест — номера и места группы в окне «Регистрация группы»
        if (res.booking_id && periodResidents.filter(r => r.booking_id === res.booking_id && r.status !== 'cancelled').length > 1) {
            actionsHtml += `<button class="btn btn-outline" data-action="group-booking" data-id="${res.booking_id}">
                <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
                ${e(tf('timeline_group_rooms_btn', 'Расселение группы'))}
            </button>`;
        }
        if (isBooking) {
            // Даты прошли, а «Заселить» не нажали — жил, но не отметили (ВГ 16.11)
            if (res.check_out && res.check_out < DateUtils.todayAshramISO()) {
                actionsHtml += `<button class="btn btn-warning" data-action="past-stay-checkout">
                <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
                </svg>
                ${e(tf('timeline_past_stay_checkout', 'Жил — выселить'))}
            </button>`;
            }
            // Действия для бронирования
            actionsHtml += `<button class="btn btn-primary" data-action="convert-to-checkin">
                <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z" />
                </svg>
                ${t('timeline_checkin_action')}
            </button>`;
            actionsHtml += `<button class="btn btn-outline" data-action="show-edit-dates-screen">
                <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                </svg>
                ${t('timeline_dates')}
            </button>`;
            actionsHtml += `<button class="btn btn-info btn-outline" data-action="show-move-screen">
                <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
                </svg>
                ${t('timeline_move')}
            </button>`;
            actionsHtml += `<button class="btn btn-error btn-outline" data-action="no-show">
                <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                </svg>
                ${e(tf('timeline_no_show', 'Не приехал / отказ'))}
            </button>`;
        } else if (!isCheckedOut) {
            // Действия для заселённого гостя (не выселенного)
            actionsHtml += `<button class="btn btn-warning" data-action="checkout-resident">
                <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
                </svg>
                ${t('timeline_checkout_action')}
            </button>`;
            actionsHtml += `<button class="btn btn-outline" data-action="show-edit-dates-screen">
                <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                </svg>
                ${t('timeline_dates')}
            </button>`;
            actionsHtml += `<button class="btn btn-info btn-outline" data-action="show-move-screen">
                <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
                </svg>
                ${t('timeline_move')}
            </button>`;
            // «Переселить» с даты до даты (850): переехал в другой номер, Form III не выписывает
            actionsHtml += `<button class="btn btn-info" data-action="show-resettle-screen">
                <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
                </svg>
                ${e(tf('timeline_resettle', 'Переселить'))}
            </button>`;
        }
        // «Приехал раньше сам» (883): у места ретрита/группы в номере, ещё без первой части.
        // Слева — то, что раньше по времени (заезд), справа — «Остаётся» (ВГ 12.12); цвета разные, чтобы не путать
        if (!isCheckedOut && res.retreat_id && res.room_id && !stayPartners(res).pred) {
            actionsHtml += `<button class="btn border-emerald-400 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 hover:border-emerald-500" data-action="early-self">
                <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 17l-5-5m0 0l5-5m-5 5h12" />
                </svg>
                ${e(tf('timeline_early_btn', 'Приехал раньше сам'))}
            </button>`;
        }
        // «Остаётся как гость с …» (844): у места ретрита/группы в номере, ещё без продолжения
        if (!isCheckedOut && res.retreat_id && res.room_id && !stayPartners(res).cont) {
            actionsHtml += `<button class="btn border-violet-400 bg-violet-50 text-violet-700 hover:bg-violet-100 hover:border-violet-500" data-action="extend-guest">
                <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 7l5 5m0 0l-5 5m5-5H6" />
                </svg>
                ${e(tf('timeline_extend_btn', 'Остаётся как гость'))}
            </button>`;
        }
        // Заезд/выезд отметила ночная задача (756), а не ресепшен — «Не приехал» остаётся
        if (!isBooking && res.arrived_auto) {
            actionsHtml += `<button class="btn btn-error btn-outline" data-action="no-show">
                <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                </svg>
                ${e(tf('timeline_no_show', 'Не приехал / отказ'))}
            </button>`;
        }
        // Нажали «Заселить» по ошибке — вернуть в бронь, даты не трогаем (ВГ 04.12)
        if (!isBooking && !isCheckedOut && res.arrived_at && !res.arrived_auto) {
            // Длинная надпись: перенос внутри кнопки, иконка слева (ВГ 12.12 — текст вылезал за рамку)
            actionsHtml += `<button class="btn btn-warning btn-outline h-auto min-h-12 py-2 flex-nowrap leading-tight" data-action="undo-arrival">
                <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5 mr-1 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 10h10a5 5 0 015 5v2M3 10l5-5M3 10l5 5" />
                </svg>
                <span>${e(tf('timeline_undo_arrival', 'Отменить заезд — ещё не приехал'))}</span>
            </button>`;
        }
        // Выселили по ошибке или человек остался (ВГ 02.12, случаи единичные) — вернуть «живёт»
        if (isCheckedOut) {
            actionsHtml += `<button class="btn btn-warning btn-outline" data-action="undo-checkout">
                <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 10h10a5 5 0 015 5v2M3 10l5-5M3 10l5 5" />
                </svg>
                ${e(tf('timeline_undo_checkout', 'Отменить выселение'))}
            </button>`;
        }

        // Кнопка удаления для всех
        actionsHtml += `<button class="btn btn-error btn-outline" data-action="delete-resident">
            <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
            </svg>
            ${t('timeline_delete')}
        </button>`;
    } else {
        actionsHtml = `<p class="text-sm opacity-60">${t('timeline_view_only')}</p>`;
    }

    document.getElementById('residentActions').innerHTML = actionsHtml;

    // Показываем экран информации (сбрасываем если был на экране перемещения)
    showResidentInfoScreen();

    // Открываем модалку
    document.getElementById('residentModal').showModal();

    // Подгружаем время приезда/отъезда из retreat_registrations
    if (res.retreat_id && res.vaishnava_id) {
        loadRetreatTimes(res.retreat_id, res.vaishnava_id);
    }
}

// Подгрузка arrival/departure datetime из retreat_registrations
async function loadRetreatTimes(retreatId, vaishnavId) {
    const { data } = await Layout.db
        .from('retreat_registrations')
        .select('arrival_datetime, departure_datetime')
        .eq('retreat_id', retreatId)
        .eq('vaishnava_id', vaishnavId)
        .eq('is_deleted', false)
        .maybeSingle();

    if (!data) return;

    if (data.arrival_datetime) {
        const el = document.getElementById('residentArrivalTime');
        const val = document.getElementById('residentArrivalTimeValue');
        if (el && val) {
            val.textContent = formatTimestampShort(data.arrival_datetime);
            el.classList.remove('hidden');
        }
    }
    if (data.departure_datetime) {
        const el = document.getElementById('residentDepartureTime');
        const val = document.getElementById('residentDepartureTimeValue');
        if (el && val) {
            val.textContent = formatTimestampShort(data.departure_datetime);
            el.classList.remove('hidden');
        }
    }
}

// Форматирует TIMESTAMPTZ в читаемый вид: "7 фев, 10:35"
function formatTimestampShort(datetimeStr) {
    if (!datetimeStr) return '—';
    const d = new Date(datetimeStr.slice(0, 16));
    const months = DateUtils.monthNamesShort.ru;
    const pad = n => String(n).padStart(2, '0');
    return `${d.getDate()} ${months[d.getMonth()]}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Форматирование даты для отображения
function formatDisplayDate(dateStr) {
    const date = DateUtils.parseDate(dateStr);
    return date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' });
}

// Форматирование даты в YYYY-MM-DD без сдвига часового пояса
function formatDateYMD(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

// ── Статус номера (мигр. 902) ──────────────────────────────────────────────

async function loadRoomStatuses(rooms) {
    const dirtyRes = await Layout.db.from('residents').select('id, room_id, check_in, check_out, vaishnava_id, whole_room').eq('needs_cleaning', true);
    if (dirtyRes.error) console.error('Error loading needs_cleaning:', dirtyRes.error);
    // Кто поменял статус — по карточке пользователя
    const userIds = [...new Set(rooms.map(r => r.status_changed_by).filter(Boolean))];
    const names = new Map();
    if (userIds.length) {
        const { data } = await Layout.db.from('vaishnavas')
            .select('user_id, spiritual_name, first_name, last_name').in('user_id', userIds);
        (data || []).forEach(v => names.set(v.user_id,
            v.spiritual_name || `${v.first_name || ''} ${v.last_name || ''}`.trim()));
    }
    roomStatusMap = new Map(rooms.map(r => [r.id, {
        status: r.status || 'active', repair_until: r.repair_until, number: r.number, at: r.status_changed_at,
        by: names.get(r.status_changed_by) || '', dirtyResIds: new Set(), dirtyWholeIds: new Set()
    }]));
    const dirty = (dirtyRes.data || []).filter(r => roomStatusMap.has(r.room_id));
    if (!dirty.length) return;
    // Жил в номере один (никого другого на его даты) или снимал номер целиком — убирать весь номер
    // (ВГ 18.12). Соседей берём за всё его проживание, а не только за видимый период
    const { data: соседи, error } = await Layout.db.from('residents')
        .select('id, room_id, check_in, check_out, vaishnava_id')
        .in('room_id', [...new Set(dirty.map(r => r.room_id))])
        .in('status', ['confirmed', 'checked_out', 'booked'])
        .or(`check_out.is.null,check_out.gte.${dirty.map(r => r.check_in).sort()[0]}`);
    if (error) console.error('Error loading roommates:', error);
    dirty.forEach(r => {
        const st = roomStatusMap.get(r.room_id);
        st.dirtyResIds.add(r.id);
        const один = соседи && !соседи.some(o => o.room_id === r.room_id && o.id !== r.id
            && !(r.vaishnava_id && o.vaishnava_id === r.vaishnava_id)
            && o.check_in < (r.check_out || '9999-12-31') && (o.check_out || '9999-12-31') > r.check_in);
        if (r.whole_room || один) st.dirtyWholeIds.add(r.id);
    });
}

// Подсказка у номера: «Ремонт — с 18 дек, 14:20, Радха · не убрано мест: 1»
function roomStatusTitle(roomId, dirtyPlaces) {
    const st = roomStatusMap.get(roomId);
    if (!st) return '';
    const parts = [];
    if (st.status !== 'active') {
        let line = roomStatusName(st.status);
        if (st.at) line += ' — ' + tf('timeline_room_status_by', 'с %d, %u')
            .replace('%d', formatTimestampShort(localStamp(st.at)))
            .replace('%u', st.by || '—');
        parts.push(line);
    }
    if (st.status === 'maintenance') parts.push(RoomRepair.label(st));
    if (dirtyPlaces) parts.push(tf('timeline_room_dirty_places', 'не убрано мест: %n').replace('%n', dirtyPlaces));
    return parts.join(' · ');
}

// Время смены статуса — настоящий timestamp (now()), показываем в местном времени
function localStamp(ts) {
    const d = new Date(ts);
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function openRoomStatusModal(roomId) {
    if (!canEditTimeline()) return;
    const st = roomStatusMap.get(roomId);
    if (!st) return;
    let dlg = document.getElementById('roomStatusModal');
    if (!dlg) {
        dlg = document.createElement('dialog');
        dlg.id = 'roomStatusModal';
        dlg.className = 'modal';
        dlg.innerHTML = `<div class="modal-box max-w-xs">
            <h3 class="font-bold text-lg mb-1" id="roomStatusTitle"></h3>
            <div class="text-xs opacity-70 mb-3" id="roomStatusInfo"></div>
            <div class="flex flex-col gap-2" id="roomStatusButtons"></div>
            <div class="modal-action mt-3"><form method="dialog"><button class="btn btn-sm btn-ghost">${e(t('cancel'))}</button></form></div>
        </div><form method="dialog" class="modal-backdrop"><button>close</button></form>`;
        document.body.appendChild(dlg);
        dlg.addEventListener('click', ev => {
            const b = ev.target.closest('[data-room-status]');
            if (b) setRoomStatus(dlg.dataset.roomId, b.dataset.roomStatus);
        });
    }
    dlg.dataset.roomId = roomId;
    const dirty = st.dirtyResIds.size;
    document.getElementById('roomStatusTitle').textContent =
        `${tf('timeline_room_status_change', 'Изменить статус')}: ${t('timeline_room')} ${st.number}`;
    document.getElementById('roomStatusInfo').textContent = roomStatusTitle(roomId, dirty);
    document.getElementById('roomStatusButtons').innerHTML = ROOM_STATUSES.map(s => {
        const current = s === st.status;
        return `<button type="button" class="btn btn-sm justify-start room-st-choice room-st-${s}${current ? ' btn-active font-bold' : ''}" data-room-status="${s}">
            ${roomStatusIcon(s, 16)} ${e(roomStatusName(s))}${current ? ' ✓' : ''}</button>`;
    }).join('');
    dlg.showModal();
}

async function setRoomStatus(roomId, status) {
    const st = roomStatusMap.get(roomId);
    if (!st || !canEditTimeline()) return;
    // «Готов» при неубранных местах — тоже действие: снимает отметки с мест
    if (status === st.status && status !== 'maintenance' && !(status === 'active' && st.dirtyResIds.size)) {
        document.getElementById('roomStatusModal').close();
        return;
    }
    const q = tf('timeline_room_status_confirm', 'Номер %s: поставить «%t»?')
        .replace('%s', st.number).replace('%t', roomStatusName(status));
    // Ремонт — со сроком (ВГ 27.12): своё окно вместо вопроса, у уже ремонтируемого меняет срок
    let repairUntil = null;
    if (status === 'maintenance') {
        document.getElementById('roomStatusModal').close();
        repairUntil = await RoomRepair.ask({ id: roomId, number: st.number, repair_until: st.repair_until });
        if (!repairUntil) return;
    } else if (!confirm(q)) return;
    if (status !== st.status || repairUntil) {
        const { error } = await Layout.db.from('rooms').update({ status, repair_until: repairUntil }).eq('id', roomId);
        if (error) { Layout.handleError(error, tf('timeline_room_status_change', 'Изменить статус')); return; }
    }
    // Номер готов — значит убраны и все места
    if (status === 'active' && st.dirtyResIds.size) {
        const { error } = await Layout.db.from('residents').update({ needs_cleaning: false })
            .in('id', [...st.dirtyResIds]);
        if (error) { Layout.handleError(error, tf('timeline_room_status_change', 'Изменить статус')); return; }
    }
    document.getElementById('roomStatusModal').close();
    await loadTimelineData();
    renderTable();
}

async function markPlaceCleaned(roomId, resIds, bedLabel) {
    const st = roomStatusMap.get(roomId);
    const ids = String(resIds || '').split(',').filter(Boolean);
    if (!st || !ids.length || !canEditTimeline()) return;
    const q = tf('timeline_place_cleaned_confirm', 'Номер %s, место %b: убрано?')
        .replace('%s', st.number).replace('%b', bedLabel);
    if (!confirm(q)) return;
    const { error } = await Layout.db.from('residents').update({ needs_cleaning: false }).in('id', ids);
    if (error) { Layout.handleError(error, tf('timeline_place_dirty', 'Место не убрано')); return; }
    await loadTimelineData();
    renderTable();
}

// Заселение в неготовый номер (ВГ 18.12): бронировать можно, заселять — с подсказкой.
// Ремонт/консервация — переспросить; не убран — только напомнить
function roomCheckinGuard(roomId) {
    const st = roomStatusMap.get(roomId);
    if (!st) return true;
    if (st.status === 'maintenance' || st.status === 'mothballed') {
        return confirm(tf('timeline_checkin_room_blocked', 'Номер %s сейчас: %t. Всё равно заселить?')
            .replace('%s', st.number).replace('%t', roomStatusName(st.status)));
    }
    if (st.status === 'dirty' || st.dirtyResIds.size) {
        Layout.showNotification(tf('timeline_checkin_room_dirty', 'Номер %s ещё не убран').replace('%s', st.number), 'warning');
    }
    return true;
}

// «Жил — выселить»: бронь прошла, а «Заселить» не нажали. Заезд — день заезда 12:00,
// сразу «выселен»; даты остаются как в шахматке
async function pastStayCheckout() {
    if (!currentResident || !canEditTimeline()) return;
    const res = currentResident.rawData;
    const q = tf('timeline_past_stay_confirm', '%s: %d. Отметить «заселён» и «выселен»?')
        .replace('%s', currentResident.name)
        .replace('%d', DateUtils.formatRange(res.check_in, res.check_out));
    if (!confirm(q)) return;
    const { error } = await Layout.db.from('residents')
        .update({ status: 'checked_out', arrived_at: new Date(res.check_in + 'T12:00:00').toISOString() })
        .eq('id', res.id)
        .is('arrived_at', null);
    if (error) { Layout.handleError(error, tf('timeline_past_stay_checkout', 'Жил — выселить')); return; }
    document.getElementById('residentModal').close();
    await loadTimelineData();
    renderTable();
    loadStayAlerts();
}

// Выселить резидента — читает дату и поздний выезд из формы checkoutScreen
async function checkoutResident() {
    if (!currentResident) return;
    if (!canEditTimeline()) return;

    // Полоса из двух частей (844): выселяем продолжение, первую часть закрывает база (1017)
    const { cont, pred } = stayPartners(currentResident.rawData);
    const res = cont || currentResident.rawData;
    const firstPart = cont ? currentResident.rawData : pred;
    const checkoutDate = document.getElementById('checkoutDate').value;
    const dep = ArrivalTime.get(document.getElementById('checkoutDepartureTime'));

    if (!checkoutDate) {
        alert(Layout.t('specify_checkout_date') || 'Укажите дату выезда');
        return;
    }

    if (firstPart && !firstPart.retreat_id && checkoutDate <= res.check_in) {
        alert(tf('timeline_checkout_before_group', 'Выезд не позже {date} — до заезда группы. Выселите часть «Гость», а место группы удалите или отдайте другому.')
            .replace('{date}', DateUtils.formatShort(res.check_in)));
        return;
    }
    if (firstPart && checkoutDate <= res.check_in) {
        alert(tf('timeline_checkout_before_guest', 'Выезд не позже {date} — это ещё часть ретрита. Уберите продление (Удалить у части «Гость») или выберите дату позже.')
            .replace('{date}', DateUtils.formatShort(res.check_in)));
        return;
    }
    if (checkoutDate < res.check_in) {
        alert(Layout.t('checkout_before_checkin') || 'Дата выезда не может быть раньше заезда');
        return;
    }

    // Отмеченные «выселить вместе» — те же проверки даты, что и у самого человека
    const checkedIds = new Set([...document.querySelectorAll('#checkoutMatesList input:checked')].map(i => i.value));
    const mates = checkoutMatesList.filter(r => checkedIds.has(r.id));
    const badMate = mates.find(m => checkoutDate < m.check_in || (stayPartners(m).pred && checkoutDate <= m.check_in));
    if (badMate) {
        alert(tf('timeline_checkout_mate_bad_date', 'Дата выезда раньше заезда у: %s. Снимите галочку или выберите другую дату.').replace('%s', selfSeatName(badMate)));
        return;
    }

    // Долг по финмодулю: предупреждаем, но не блокируем — решать долг проще,
    // пока гость ещё на месте (вопрос 9 интеграционных ответов). Флаг спрашиваем
    // свежий: подсветка могла устареть с момента загрузки шахматки.
    const debtRetreat = res.retreat_id || firstPart?.retreat_id;
    if (res.vaishnava_id && debtRetreat) {
        const { data: hasDebt } = await Layout.db.rpc('fin_has_debt', {
            p_participant: res.vaishnava_id, p_retreat: debtRetreat
        });
        if (hasDebt === true && !confirm(t('timeline_debt_warning'))) return;
    }
    if (res.vaishnava_id && !res.retreat_id) {
        const { data: флаги } = await Layout.db.rpc('fin_no_event_debt_flags', { p_participant: res.vaishnava_id });
        if (флаги?.some(f => f.is_debt) && !confirm(t('timeline_debt_warning'))) return;
    }
    // Взято в долг у ШРСК и не возвращено (1022) — у самого гостя и у выселяемых вместе
    const leaving = [res, ...mates].filter(r => r.vaishnava_id);
    const { data: loans } = await Layout.db.rpc('fin_has_loan', { p_people: leaving.map(r => r.vaishnava_id) });
    if (loans?.length) {
        const who = leaving.filter(r => loans.includes(r.vaishnava_id)).map(selfSeatName).join(', ');
        if (!confirm(`${who}: брали у ШРСК в долг и ещё не вернули. Сумма — в «Финансы → Счета → Должники». Всё равно выписать?`)) return;
    }
    // Долги у выселяемых вместе — одним вопросом, с именами
    const debtors = [];
    for (const m of mates) {
        if (!m.vaishnava_id) continue;
        const mRetreat = m.retreat_id || stayPartners(m).pred?.retreat_id;
        const { data } = mRetreat
            ? await Layout.db.rpc('fin_has_debt', { p_participant: m.vaishnava_id, p_retreat: mRetreat })
            : await Layout.db.rpc('fin_no_event_debt_flags', { p_participant: m.vaishnava_id });
        if (mRetreat ? data === true : data?.some(f => f.is_debt)) debtors.push(selfSeatName(m));
    }
    if (debtors.length && !confirm(`${debtors.join(', ')}: ${t('timeline_debt_warning')}`)) return;

    // Иностранец: без времени и «куда едет» выписку на портале FRRO сделать нельзя — спрашиваем, но не держим
    const foreign = isForeign(res) || mates.some(isForeign);
    const destShown = !document.getElementById('checkoutFrroBlock').classList.contains('hidden');
    const nextDest = destShown ? (document.getElementById('checkoutNextDestination').value.trim() || null) : undefined;
    if (foreign && (!dep.time || !nextDest)) {
        const miss = [!dep.time && tf('timeline_frro_no_time', 'время отъезда'), !nextDest && tf('timeline_frro_no_dest', 'куда едет')].filter(Boolean).join(', ');
        if (!confirm(tf('timeline_frro_missing', 'Иностранец: не указано — %s. Без этого его не выписать на портале FRRO (срок — сутки после отъезда). Выселить всё равно?').replace('%s', miss))) return;
    }

    const upd = { check_out: checkoutDate, departure_time: dep.time, late_checkout: dep.legacy, status: 'checked_out' };
    if (nextDest !== undefined && askDestination(res)) upd.next_destination = nextDest;
    const { error } = await Layout.db
        .from('residents')
        .update(upd)
        .eq('id', res.id);

    if (error) {
        alert(Layout.t('error') + ': ' + error.message);
        return;
    }

    // Выселить вместе: та же дата, время и «куда едет» (ВГ 03.12); своё время, «куда едет»
    // и обед в день выезда у каждого остаются (ВГ 29.12)
    for (const m of mates) {
        const mUpd = { check_out: checkoutDate, status: 'checked_out' };
        if (!mateOwnTime(m, res)) mUpd.departure_time = dep.time;
        if (nextDest !== undefined && askDestination(m) && !mateOwnDest(m, res)) mUpd.next_destination = nextDest;
        const { error: mErr } = await Layout.db.from('residents').update(mUpd).eq('id', m.id);
        if (mErr) Layout.handleError(mErr, selfSeatName(m));
    }

    document.getElementById('residentModal').close();
    await loadTimelineData();
    renderTable();
    loadStayAlerts();
}

// Удалить резидента
// Отменить выселение (ВГ 02.12): статус обратно «живёт», даты и отметка заезда остаются.
// Выезд уже прошёл — сразу открываем «Изменить даты», иначе ночная задача выселит снова
// «Заселить» нажали раньше времени — место снова бронь (пунктир, у повара «ожидаются»), даты прежние
async function undoArrival() {
    if (!currentResident || !canEditTimeline()) return;
    const res = currentResident.rawData;
    if (!confirm(tf('timeline_undo_arrival_confirm', 'Отменить заезд «{name}»? Место снова станет бронью, даты останутся.').replace('{name}', currentResident.name))) return;
    const { error } = await Layout.db.from('residents').update({ arrived_at: null })
        .eq('id', res.id).neq('status', 'checked_out');
    if (error) { Layout.handleError(error, tf('timeline_undo_arrival', 'Отменить заезд')); return; }
    document.getElementById('residentModal').close();
    await loadTimelineData();
    renderTable();
    loadStayAlerts();
}

async function undoCheckout() {
    if (!currentResident || !canEditTimeline()) return;
    // Пребывание из двух частей: возвращаем продолжение, первую часть вернёт база (1017)
    const cont = stayPartners(currentResident.rawData).cont;
    if (cont && guestsMap.has(cont.id)) currentResident = guestsMap.get(cont.id);
    const res = currentResident.rawData;
    const today = DateUtils.todayAshramISO();
    const past = res.check_out && res.check_out < today;
    if (!confirm(tf('timeline_undo_checkout_confirm', 'Вернуть «{name}» как живущего? Выселение отменится, даты останутся.').replace('{name}', currentResident.name)
        + (past ? '\n\n' + tf('timeline_undo_checkout_past', 'Дата выезда уже прошла — после этого поправьте её в «Изменить даты».') : ''))) return;
    // Выезд прошёл — значит, его не было: время/«куда едет» того выезда убираем, иначе «Выписка» Form III
    // отправит на портал старое время с новой датой (ВГ 02.12)
    const upd = past ? { status: 'confirmed', departure_time: null, next_destination: null } : { status: 'confirmed' };
    const { error } = await Layout.db.from('residents').update(upd)
        .eq('id', res.id).eq('status', 'checked_out');
    if (error) { Layout.handleError(error, tf('timeline_undo_checkout', 'Отменить выселение')); return; }
    if (past) {
        // И в анкете Form III, пока она не выписана на портале (у не-суперпользователей RLS просто ничего не тронет)
        await Layout.db.from('form3_entries').update({ checkout_at: null, next_destination: null, updated_at: new Date().toISOString() })
            .eq('resident_id', res.id).is('checkout_marked_at', null);
        res.departure_time = null; res.next_destination = null;
    }
    res.status = 'confirmed';
    await loadTimelineData();
    renderTable();
    loadStayAlerts();
    if (past) showEditDatesScreen();
    else document.getElementById('residentModal').close();
}

async function deleteResident() {
    if (!currentResident) return;
    if (!canEditTimeline()) return;
    // Окно удаления (ВГ 16.12): «Не приехал» — если эта кнопка есть у места; регистрация на событие —
    // оставить или снять (удаление места само её не снимает)
    const есть = sel => !!document.querySelector(`#residentModal [data-action="${sel}"]`);
    const выбор = await ResidentDeleteGuard.ask({
        residentIds: [currentResident.id],
        question: `${Layout.t('confirm_delete_entry')}${currentResident.name ? ` — ${currentResident.name}` : ''}`,
        noShow: есть('no-show')
    });
    if (выбор.noShow) { showNoShowScreen(); return; }
    if (!выбор.ok) return;

    // Начисления к записи (ВГ 02.12): после удаления они теряют проживание, и на новой записи
    // того же человека загорается серый $ «не начислено», хотя оплата есть. Спросить ещё раз.
    const { data: charges } = await Layout.db.rpc('resident_charges_brief', { p_resident: currentResident.id });
    if (charges?.length) {
        const list = charges.map(c => `• ${c.description} — ${Number(c.amount).toLocaleString('ru-RU')} ${c.currency_code}`).join('\n');
        const msg = `⚠ ${tf('timeline_delete_has_charges', 'К этой записи привязаны начисления')}:\n${list}\n\n`
            + tf('timeline_delete_has_charges_hint', 'После удаления они останутся у человека без проживания, и на шахматке появится $. Лучше изменить даты этой записи, а не удалять её. Всё равно удалить?');
        if (!confirm(msg)) return;
    }

    const { error } = await Layout.db
        .from('residents')
        .delete()
        .eq('id', currentResident.id);

    if (error) {
        alert(Layout.t('error') + ': ' + error.message);
        return;
    }
    await ResidentDeleteGuard.applyRegs(выбор.regs);

    document.getElementById('residentModal').close();
    await loadTimelineData();
    renderTable();
    loadStayAlerts();
}

// Сменить департамент места прямо из окна проживания (ВГ 02.10).
// Только у этого человека (ВГ 24.12); у места без имени — у всех безымянных мест брони
async function setResidentDepartment(sel) {
    if (!currentResident || !canEditTimeline()) return;
    const res = currentResident.rawData;
    const departmentId = sel.value || null;
    if (departmentId === (res.department_id || null)) return;
    if (!departmentId && isStaffCategory(res.category_id)) {
        Layout.showNotification(tf('timeline_department_required', 'Выберите департамент: у волонтёра и команды он обязателен'), 'error');
        sel.value = res.department_id || '';
        return;
    }
    sel.disabled = true;
    const q = Layout.db.from('residents').update({ department_id: departmentId });
    const { error } = await (res.booking_id && !res.vaishnava_id && !res.guest_name
        ? q.eq('booking_id', res.booking_id).is('vaishnava_id', null).is('guest_name', null) : q.eq('id', res.id));
    sel.disabled = false;
    if (error) {
        sel.value = res.department_id || '';
        Layout.handleError(error, tf('department', 'Департамент'));
        return;
    }
    res.department_id = departmentId;
    sel.classList.toggle('border-error', !departmentId);
    Layout.showNotification(tf('timeline_department_saved', 'Департамент изменён'), 'success');
    await loadTimelineData();
    renderTable();
    loadStayAlerts();
}

// Сменить ретрит брони прямо из окна проживания
// «Номер целиком» ставится всем людям этой брони в номере — семья живёт вместе,
// а оплата делит все места номера на них (мигр. 726). Подселение потом не даст база (724)
async function setResidentWholeRoom(box) {
    if (!currentResident || !canEditTimeline()) return;
    box.disabled = true;
    const ok = await applyWholeRoom(currentResident.rawData, box.checked, currentResident.name);
    box.disabled = false;
    if (!ok) { box.checked = !box.checked; return; }
    Layout.showNotification(tf('saved', 'Сохранено'), 'success');
    await loadTimelineData();
    renderTable();
    loadStayAlerts();
}

// Записать «номер целиком»; false — не вышло или отказались объединять с соседями
async function applyWholeRoom(res, value, name) {
    // Без брони: соседи по номеру с теми же датами (семья/друзья) объединяются в одну бронь —
    // иначе база видит «чужих», а цена номера делится только на одного
    let mateIds = [];
    if (value && !res.booking_id && res.check_out) {
        const { data: mates, error: mErr } = await Layout.db.from('residents')
            .select('id, guest_name, vaishnavas(first_name, last_name, spiritual_name)')
            .eq('room_id', res.room_id).is('booking_id', null).neq('status', 'cancelled')
            .neq('id', res.id).eq('check_in', res.check_in).eq('check_out', res.check_out);
        if (mErr) { Layout.handleError(mErr, tf('timeline_whole_room', 'Номер целиком (без подселения)')); return false; }
        if (mates?.length) {
            const nameOf = r => r.vaishnavas
                ? (r.vaishnavas.spiritual_name || `${r.vaishnavas.first_name || ''} ${r.vaishnavas.last_name || ''}`.trim())
                : (r.guest_name || '—');
            const names = mates.map(nameOf).join(', ');
            if (!confirm(tf('timeline_whole_room_join', 'В номере в те же даты живут: {names}. Объединить всех в одну бронь «номер целиком»? Цена номера разделится на {n}.')
                .replace('{names}', names).replace('{n}', mates.length + 1))) {
                return false;
            }
            mateIds = mates.map(m => m.id);
        }
    }
    let error;
    if (mateIds.length) {
        const first = name || res.guest_name || '—';
        const { data: bk, error: bErr } = await Layout.db.from('bookings').insert({
            name: first, contact_name: first, retreat_id: res.retreat_id || null,
            check_in: res.check_in, check_out: res.check_out, beds_count: mateIds.length + 1, status: 'confirmed'
        }).select('id').single();
        error = bErr;
        if (!error) {
            ({ error } = await Layout.db.from('residents').update({ booking_id: bk.id, whole_room: true })
                .in('id', [res.id, ...mateIds]));
            if (error) await Layout.db.from('bookings').delete().eq('id', bk.id);
            else res.booking_id = bk.id;
        }
    } else {
        let q = Layout.db.from('residents').update({ whole_room: value }).eq('room_id', res.room_id);
        q = res.booking_id ? q.eq('booking_id', res.booking_id) : q.eq('id', res.id);
        ({ error } = await q);
    }
    if (error) {
        Layout.handleError(error, tf('timeline_whole_room', 'Номер целиком (без подселения)'));
        return false;
    }
    res.whole_room = value;
    return true;
}

async function setResidentRetreat(sel) {
    if (!currentResident || !canEditTimeline()) return;
    const res = currentResident.rawData;
    const retreatId = sel.value || null;
    if (retreatId === (res.retreat_id || null)) return;
    if (retreatId && retreatDatesMismatch(retreatId, res.check_in, res.check_out || res.check_in)
        && !confirm(retreatDatesMismatchText() + '. ' + (Layout.t('continue') || 'Продолжить?'))) {
        sel.value = res.retreat_id || '';
        return;
    }
    sel.disabled = true;
    const { error } = await Layout.db.from('residents').update({ retreat_id: retreatId }).eq('id', currentResident.id);
    sel.disabled = false;
    if (error) {
        sel.value = res.retreat_id || '';
        Layout.handleError(error, Layout.t('nav_retreats') || 'Ретрит');
        return;
    }
    res.retreat_id = retreatId;
    await offerRetreatOnAdjacent(res.vaishnava_id, res.check_in, res.check_out, retreatId);
    warnOutsideRetreat(retreatId, res.check_in, res.check_out);
    const msg = Layout.t('timeline_retreat_saved');
    Layout.showNotification(msg === 'timeline_retreat_saved' ? 'Ретрит брони изменён' : msg, 'success');
    await loadTimelineData();
    renderTable();
    loadStayAlerts();
}

// «Не приехал / отказ»: экран с тем, что произойдёт, причиной и комментарием.
// Само действие — одна функция в базе (миграция 570): бронь, регистрация и сделка
// снимаются вместе и без удаления, человек перестаёт считаться вкушающим.
let cancellationReasons = null;

async function showNoShowScreen() {
    if (!currentResident || !canEditTimeline()) return;
    const res = currentResident.rawData;

    document.getElementById('residentInfoScreen').classList.add('hidden');
    document.getElementById('noShowScreen').classList.remove('hidden');
    document.getElementById('noShowGuestName').textContent = currentResident.name;
    document.getElementById('noShowNote').value = '';
    const list = document.getElementById('noShowWill');
    list.innerHTML = '<span class="loading loading-spinner loading-sm"></span>';

    const withRetreat = res.vaishnava_id && res.retreat_id;
    const [reasonsRes, otherRes, dealsRes] = await Promise.all([
        cancellationReasons ? { data: cancellationReasons }
            : Layout.db.from('crm_cancellation_reasons').select('id, code, name_ru, name_en, name_hi').order('sort_order'),
        withRetreat ? Layout.db.from('residents').select('id', { count: 'exact', head: true })
            .eq('vaishnava_id', res.vaishnava_id).eq('retreat_id', res.retreat_id)
            .neq('id', res.id).neq('status', 'cancelled') : { count: 0 },
        withRetreat ? Layout.db.from('crm_v_deals_brief').select('status, total_paid')
            .eq('vaishnava_id', res.vaishnava_id).eq('retreat_id', res.retreat_id)
            .not('status', 'in', '(cancelled,completed)') : { data: [] }
    ]);
    cancellationReasons = reasonsRes.data || [];

    const items = [tf('timeline_no_show_booking', 'Бронь снимается (остаётся в истории)')];
    const deals = dealsRes.data || [];
    if (withRetreat) {
        if (otherRes.count) {
            items.push(tf('timeline_no_show_reg_kept', 'Регистрация остаётся — есть другая бронь на этот ретрит'));
        } else {
            items.push(tf('timeline_no_show_reg', 'Регистрация на ретрит отменяется'));
            if (deals.length) items.push(tf('timeline_no_show_deal', 'Сделка в CRM → «Отменена»'));
        }
    }
    items.push(tf('timeline_no_show_eating', 'Больше не считается вкушающим'));
    let html = items.map(s => `<li>${e(s)}</li>`).join('');
    if (!otherRes.count && deals.some(d => Number(d.total_paid) > 0)) {
        html += `<li class="text-warning font-medium">${e(tf('timeline_no_show_paid', 'По сделке оплачено — возврат или перенос оформляется в финансах'))}</li>`;
    }
    list.innerHTML = html;

    // Причина нужна только для сделки в CRM
    const showReason = withRetreat && !otherRes.count && deals.length > 0;
    document.getElementById('noShowReasonWrap').classList.toggle('hidden', !showReason);
    document.getElementById('noShowReason').innerHTML = cancellationReasons
        .map(r => `<option value="${r.id}" ${r.code === 'no_show' ? 'selected' : ''}>${e(Layout.getName(r))}</option>`).join('');
}

async function submitNoShow(btn) {
    if (!currentResident || !canEditTimeline()) return;
    const reasonWrap = document.getElementById('noShowReasonWrap');
    btn.disabled = true;
    const { error } = await Layout.db.rpc('resident_no_show', {
        p_resident_id: currentResident.id,
        p_reason_id: reasonWrap.classList.contains('hidden') ? null : (document.getElementById('noShowReason').value || null),
        p_note: document.getElementById('noShowNote').value.trim() || null
    });
    btn.disabled = false;
    if (error) {
        Layout.handleError(error, tf('timeline_no_show', 'Не приехал / отказ'));
        return;
    }
    Layout.showNotification(tf('timeline_no_show_done', 'Отмечено: не приехал'), 'success');
    document.getElementById('residentModal').close();
    await loadTimelineData();
    renderTable();
    loadStayAlerts();
}

// Показать экран информации о резиденте
function showResidentInfoScreen() {
    document.getElementById('noShowScreen').classList.add('hidden');
    document.getElementById('mealDaysScreen').classList.add('hidden');
    document.getElementById('residentInfoScreen').classList.remove('hidden');
    document.getElementById('moveScreen').classList.add('hidden');
    document.getElementById('editDatesScreen').classList.add('hidden');
    document.getElementById('checkoutScreen').classList.add('hidden');
    document.getElementById('extendScreen').classList.add('hidden');
    document.getElementById('arrivalScreen').classList.add('hidden');
}

// ==================== ДЕТИ БЕЗ КРОВАТИ ====================
// Малыш живёт с мамой (ВГ, 08.10.2026): «+1» на полосе родителя, кровать не занимает,
// номер не переполнен и в начислении не дорожает — дети лежат в resident_children (мигр. 650),
// а не в residents. Кухня — eating_detail: в дни родителя, до 7 лет не порция, без даты
// рождения — как взрослый. Номера с доп. кроватью (3/7/8 Гостевого дома) — там ребёнок
// постарше занимает обычное место, «+1» не нужен.

function kidName(k) {
    return (k.vaishnavas ? getVaishnavName(k.vaishnavas, '') : '') || k.guest_name || '—';
}

function kidsBadge(res) {
    const kids = res.resident_children || [];
    if (!kids.length) return '';
    const title = `${tf('timeline_kids_no_bed', 'Дети без кровати')}: ${kids.map(kidName).join(', ')}`;
    return `<span class="kid-badge" title="${e(title)}">+${kids.length}</span>`;
}

// Кто и когда создал/правил бронь — журнал resident_change_log пишет база (мигр. 920, ВГ 19.12).
// Имена полностью (духовное имя), все правки — в раскрывающейся «Истории изменений».
const HIST_FIELDS_RU = { room: 'номер', check_in: 'заезд', check_out: 'выезд', arrival_time: 'время заезда',
    departure_time: 'время выезда', checked_in: 'заселён', checkin_undone: 'заселение отменено', status: 'статус',
    category: 'категория', retreat: 'ретрит', person: 'гость', booking: 'бронь', whole_room: 'номер целиком',
    extra_bed: 'доп. кровать', has_meals: 'питание', notes: 'примечание', booking_name: 'название брони',
    contact_name: 'контакт', contact_phone: 'телефон контакта', booking_notes: 'примечание брони',
    handled_by: 'кто договаривался', contact_via: 'где общались' };
const histShortName = n => (n || '').trim()
    .replace(/[\s,]+((деви|дэви|devi)\s+(даси|dasi)|д\.?\s*д\.?|даса|даси|дас|д\.?|dasa|dasi|das|d\.?\s*d\.?|прабху|prabhu)$/i, '').trim();
async function loadResidentHistory(res) {
    const box = document.getElementById('residentHistory');
    if (!box) return;
    box.innerHTML = '';
    let q = Layout.db.from('resident_change_log').select('action, changes, user_id, at').order('at');
    q = res.booking_id
        ? q.or(`resident_id.eq.${res.id},and(resident_id.is.null,booking_id.eq.${res.booking_id})`)
        : q.eq('resident_id', res.id);
    const { data, error } = await q;
    if (error) { console.warn('История брони:', error); return; }
    const uids = [...new Set(data.map(r => r.user_id).filter(Boolean))];
    const names = new Map();
    if (uids.length) {
        const { data: people } = await Layout.db.from('vaishnavas')
            .select('user_id, spiritual_name, first_name, last_name').in('user_id', uids);
        // Коротко, без «дас / деви даси / дд» (ВГ 19.12): «Ванамали Гопал», «Нитья-виласини»
        (people || []).forEach(p => names.set(p.user_id, histShortName(p.spiritual_name)
            || `${p.first_name || ''} ${p.last_name || ''}`.trim()));
    }
    if (currentResident?.rawData?.id !== res.id) return; // окно уже открыто на другом месте

    const pad = n => String(n).padStart(2, '0');
    const when = iso => { const d = new Date(iso);
        return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}, ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
    const who = uid => uid ? (names.get(uid) || '—') : tf('timeline_hist_auto', 'автоматически');
    const val = (f, v) => {
        if (v === null || v === undefined || v === '') return tf('timeline_hist_empty', 'пусто');
        if (v === true) return tf('timeline_hist_yes', 'да');
        if (v === false) return tf('timeline_hist_no', 'нет');
        if (f === 'check_in' || f === 'check_out') return String(v).split('-').reverse().join('.');
        if (f === 'contact_via') return BookingContact.viaLabel(v) || String(v);
        if (f === 'status') return tf(`timeline_hist_st_${v}`, { confirmed: 'бронь', checked_out: 'выселен', cancelled: 'отменено' }[v] || v);
        return String(v);
    };
    const change = c => {
        const label = tf(`timeline_hist_f_${c.f}`, HIST_FIELDS_RU[c.f] || c.f);
        return ('o' in c || 'n' in c) ? `${e(label)}: ${e(val(c.f, c.o))} → ${e(val(c.f, c.n))}` : e(label);
    };

    const created = data.find(r => r.action === 'created');
    const edits = data.filter(r => r.action === 'updated');
    const line = (label, text) => `<div><span>${e(label)}:</span> <span class="text-gray-700">${text}</span></div>`;
    let html = created
        ? line(tf('timeline_hist_created', 'Создал'), `${e(who(created.user_id))} · ${when(created.at)}`)
        : line(tf('timeline_hist_created_at', 'Создано'), `${when(res.created_at)} (${e(tf('timeline_hist_no_author', 'автор не записывался'))})`);
    if (edits.length) {
        const last = edits[edits.length - 1];
        html += line(tf('timeline_hist_changed', 'Изменил'), `${e(who(last.user_id))} · ${when(last.at)}`);
        const items = edits.slice().reverse().map(r => `<li class="py-1 border-b last:border-0">
            <div class="text-gray-700">${when(r.at)} — ${e(who(r.user_id))}</div>
            <div>${(r.changes || []).map(change).join('<br>')}</div>
        </li>`).join('');
        html += `<details class="mt-1">
            <summary class="cursor-pointer link link-hover">${e(tf('timeline_hist_title', 'История изменений'))} (${edits.length})</summary>
            <ul class="mt-1 pl-2 max-h-60 overflow-y-auto">${items}</ul>
        </details>`;
    }
    box.innerHTML = html;
}

// В окне брони/проживания дети только видны; добавить или убрать — в «Редактировать» или при
// бронировании (ВГ 08.10: из окна легко нажать случайно)
function renderKidsRow() {
    const box = document.getElementById('residentKids');
    if (!box || !currentResident) return;
    const kids = currentResident.rawData.resident_children || [];
    if (!kids.length) { box.innerHTML = ''; return; }
    const chips = kids.map(k => `<span class="badge badge-outline">${k.vaishnava_id
        ? `<a href="../vaishnavas/person.html?id=${k.vaishnava_id}" class="link">${e(kidName(k))}</a>`
        : e(kidName(k))}</span>`).join(' ');
    box.innerHTML = `<div class="flex justify-between items-center gap-2 py-1 border-b" title="${e(tf('timeline_kid_hint', 'Живёт с родителем, кровать не занимает; кухня: до 7 лет не порция'))}">
        <span class="text-gray-500">${e(tf('timeline_kids_no_bed', 'Дети без кровати'))}:</span>
        <span class="flex flex-wrap justify-end items-center gap-1">${chips}</span>
    </div>`;
}

// ----- «Платят вместе» в окне гостя без события (1006): только деньги — место, даты и статус у каждого свои -----
const payMemberId = m => m.participant_id || m.resident_id;
let payPick = false;            // выбирают, с кем из соседей платят вместе
// Соседи по номеру или по брони на те же дни, ещё без группы. Места брони без имён не в счёт: объединять ещё некого
function payNeighbours(res) {
    const end = r => r.check_out || '9999', named = r => r.vaishnava_id || r.guest_name;
    if (!named(res)) return [];
    return periodResidents.filter(r => r.id !== res.id && named(r) && noEventGuest(r) && r.status !== 'cancelled' && !payGroups.has(r.id)
        && ((res.room_id && r.room_id === res.room_id) || (res.booking_id && r.booking_id === res.booking_id))
        && r.check_in < end(res) && res.check_in < end(r)
        && !(r.vaishnava_id && r.vaishnava_id === res.vaishnava_id));
}
function renderPayGroup(keepPick) {
    const box = document.getElementById('residentPayGroup');
    if (!box || !currentResident) return;
    if (!keepPick) payPick = false;
    const res = currentResident.rawData, g = payGroups.get(res.id);
    const admin = window.hasPermission?.('fin_admin'), fin = admin || window.hasPermission?.('fin_observer');
    const debt = debtorsSet.has(finKey(res)), free = uncharged.has(res.id);
    const go = fin && (debt || (free && admin))
        ? `<a href="${finHref(res)}" target="_blank" class="btn btn-primary btn-sm">${e(free ? tf('timeline_pay_charge', 'Начислить')
            : g ? tf('timeline_pay_accept_group', 'Принять оплату за группу') : tf('timeline_pay_accept', 'Принять оплату'))}</a>` : '';
    if (g) {
        const lead = g.members.find(m => m.is_payer);
        box.innerHTML = `<div class="py-2 border-b space-y-2">
            <div class="flex flex-wrap justify-between gap-2"><b class="flex items-center gap-1">${GROUP_ICON} ${e(g.label)} · ${e(tf('timeline_pay_together', 'Платят вместе'))}, ${g.members.length}</b><span id="payGroupDebt"></span></div>
            <div>${g.members.map(m => e(m.name || '—')).join(', ')}</div>
            ${admin ? `<label class="flex flex-wrap items-center gap-2"><span class="text-gray-500">${e(tf('timeline_pay_payer', 'Главный, кто платит'))}</span>
                <select id="payGroupLead" class="select select-bordered select-sm max-w-[14rem]">${g.members.map(m => `<option value="${payMemberId(m)}" ${m.is_payer ? 'selected' : ''}>${e(m.name || '—')}</option>`).join('')}</select></label>
            <div class="flex gap-2"><input type="text" id="payGroupName" maxlength="60" class="input input-bordered input-sm flex-1 min-w-0" aria-label="${e(tf('timeline_pay_group_name', 'Название, если нужно: Семья Патель'))}"
                placeholder="${e(tf('timeline_pay_group_name', 'Название, если нужно: Семья Патель'))}" value="${e(g.name || '')}"><button type="button" class="btn btn-sm" data-action="pay-name">${e(t('save'))}</button></div>`
            : `<div class="text-gray-500">${e(tf('timeline_pay_payer', 'Главный, кто платит'))}: ${e(lead?.name || '—')}</div>${g.name ? `<div>${e(g.name)}</div>` : ''}`}
            <div class="flex flex-wrap gap-2">${go}${admin ? `<button type="button" class="btn btn-ghost btn-sm" data-action="pay-split">${e(tf('timeline_pay_split', 'Разбить группу'))}</button>` : ''}</div>
        </div>`;
        if (fin) payGroupDebt(g);
        return;
    }
    const near = admin ? payNeighbours(res) : [];
    // из той же брони, но в другом номере — с номером
    const who = r => e(selfSeatName(r)) + (r.room_id && r.room_id !== res.room_id ? ` (№${e(String(roomPlaceMap.get(r.room_id)?.room || ''))})` : '');
    if (!near.length) { box.innerHTML = go ? `<div class="py-2 border-b">${go}</div>` : ''; return; }
    box.innerHTML = `<div class="py-2 border-b space-y-2">
        <div>${e(tf('timeline_pay_each', 'Каждый платит за себя'))}</div>
        ${payPick ? `<div class="flex flex-col gap-2">${near.map(r => `<label class="flex items-center gap-2 cursor-pointer"><input type="checkbox" class="checkbox checkbox-sm" data-pay-with="${r.id}" checked> ${who(r)}</label>`).join('')}</div>`
            : `<div class="text-gray-500">${e(tf('timeline_pay_in_room', 'В номере ещё'))}: ${near.map(who).join(', ')}</div>`}
        <div class="flex flex-wrap gap-2">${go}<button type="button" class="btn btn-outline btn-sm" data-action="pay-join">${e(tf('timeline_pay_together', 'Платят вместе'))}</button></div>
    </div>`;
}
// Один сосед — объединяем сразу; несколько — сначала отметить, с кем
function joinPayGroup(btn) {
    const res = currentResident.rawData, near = payNeighbours(res);
    if (near.length > 1 && !payPick) { payPick = true; renderPayGroup(true); return; }
    const on = new Set([...document.querySelectorAll('[data-pay-with]:checked')].map(x => x.dataset.payWith));
    const all = [res, ...(near.length > 1 ? near.filter(r => on.has(r.id)) : near)];
    if (all.length < 2) { payPick = false; renderPayGroup(); return; }
    savePayGroup({ members: [...new Set(all.map(r => r.vaishnava_id).filter(Boolean))], residents: all.filter(r => !r.vaishnava_id).map(r => r.id),
        payer_id: res.vaishnava_id || res.id }, btn);
}
async function savePayGroup(change, btn) {
    const res = currentResident.rawData, g = payGroups.get(res.id);
    if (change.split && !confirm(tf('timeline_pay_split_confirm', 'Разбить группу? Каждый будет платить отдельно. Начисления и внесённые деньги не изменятся'))) return;
    const base = g ? { members: g.members.map(m => m.participant_id).filter(Boolean), residents: g.members.map(m => m.resident_id).filter(Boolean),
        payer_id: g.members.filter(m => m.is_payer).map(payMemberId)[0] } : {};
    btn.disabled = true;
    const { data, error } = await Layout.db.rpc('fin_pay_group_save', { payload: { ...base, ...change } });
    btn.disabled = false;
    if (error || !data?.ok) { Layout.showNotification(error?.message || data?.error?.message || t('error'), 'error'); renderPayGroup(); return; }
    await loadPayGroups();
    renderPayGroup();
    renderTable();
}
// Общий долг — только тем, кому открыты финансы
let noEventRetreat = null;
async function payGroupDebt(g) {
    const ids = g.members.map(m => m.participant_id).filter(Boolean), res = currentResident;
    if (!ids.length) return;
    if (!noEventRetreat) noEventRetreat = (await Layout.db.rpc('fin_get_no_event_retreat')).data;
    const list = await Promise.all(ids.map(id => Layout.db.rpc('fin_get_participant_balance', { p_participant: id, p_retreat: noEventRetreat })));
    const el = document.getElementById('payGroupDebt');
    if (!el || currentResident !== res || list.some(x => x.error)) return;
    const sum = {};
    list.forEach(({ data }) => { const n = Number(data?.net) || 0, c = data?.currency || 'INR'; if (n > 0.005) sum[c] = (sum[c] || 0) + n; });
    const text = Object.entries(sum).map(([c, v]) => `${{ INR: '₹', USD: '$', EUR: '€', RUB: '₽' }[c] || c} ${v.toLocaleString('ru-RU', { maximumFractionDigits: 2 })}`).join(' + ');
    el.innerHTML = text ? `<span class="text-error font-medium">${e(tf('timeline_pay_group_debt', 'Долг группы'))} ${e(text)}</span>` : '';
}

// ----- Дети в форме брони: черновик, пишется в базу по «Сохранить» -----
let bookingKids = [];          // [{id?, vaishnava_id, guest_name, birth_date, label, to}] — to: номер человека брони
let bookingKidsRemoved = [];   // id убранных из уже сохранённых

function resetBookingKids(res = null) {
    bookingKids = (res?.resident_children || []).map(k => ({ id: k.id, vaishnava_id: k.vaishnava_id,
        guest_name: k.guest_name, birth_date: k.birth_date, label: kidName(k), to: 0 }));
    bookingKidsRemoved = [];
    renderBookingKids();
}

// Новая бронь на несколько человек — ребёнок к выбранному (к маме; ВГ 08.10)
function bookingKidPeople() {
    if (modalContext?.editResidentId) return [];
    return bookingPeople().map((p, i) => p.name || `${tf('timeline_bed', 'Место')} ${i + 1}`);
}

function renderBookingKids() {
    const box = document.getElementById('bookingKids');
    if (!box) return;
    const people = bookingKidPeople();
    const chips = bookingKids.map((k, i) => `<span class="badge badge-outline gap-1">${e(k.label)}${people.length > 1 ? ` <span class="opacity-60">→ ${e(people[k.to] || people[0])}</span>` : ''}
        <button type="button" class="opacity-60 hover:opacity-100" data-action="bkid-remove" data-i="${i}" title="${e(tf('timeline_kid_remove', 'Убрать ребёнка'))}">✕</button></span>`).join(' ');
    box.innerHTML = `<div class="flex flex-wrap items-center gap-1 mt-2" title="${e(tf('timeline_kid_hint', 'Живёт с родителем, кровать не занимает; кухня: до 7 лет не порция'))}">
            <span class="label-text font-medium mr-1">${e(tf('timeline_kids_no_bed', 'Дети без кровати'))}:</span>
            ${chips}
            <button type="button" class="btn btn-ghost btn-xs text-primary px-1" data-action="bkid-add">${e(tf('timeline_add_kid_no_bed', '+ ребёнок (без кровати)'))}</button>
        </div>
        <div id="bookingKidPicker" class="hidden"></div>`;
}

// Дети родителя по семейным связям и «родителю» в карточке — первыми; моложе 18 или без даты
function familyKids(parentId, links) {
    const ids = new Set(links.map(l => l.vaishnava_id === parentId ? l.relative_id : l.vaishnava_id));
    vaishnavas.forEach(v => { if (v.parent_id === parentId) ids.add(v.id); });
    const adult = new Date(); adult.setFullYear(adult.getFullYear() - 18);
    return vaishnavas
        .filter(v => ids.has(v.id) && v.id !== parentId && (!v.birth_date || DateUtils.parseDate(v.birth_date) > adult))
        .sort((a, b) => (b.birth_date || '').localeCompare(a.birth_date || ''));
}

async function showBookingKidPicker() {
    const box = document.getElementById('bookingKidPicker');
    if (!box) return;
    box.classList.remove('hidden');
    const people = bookingKidPeople();
    const toSel = people.length > 1
        ? `<label class="flex items-center gap-2"><span class="text-gray-500">${e(tf('timeline_kid_to', 'К кому'))}</span>
            <select id="bookingKidTo" class="select select-bordered select-xs">${people.map((n, i) => `<option value="${i}">${e(n)}</option>`).join('')}</select></label>`
        : '';
    // Семья — того, к кому ставим: в правке — человек этого места, в новой брони — выбранный
    const parentId = () => modalContext?.editResidentId
        ? modalContext.editRes?.vaishnava_id
        : bookingPeople()[Number(document.getElementById('bookingKidTo')?.value || 0)]?.id;
    const taken = () => new Set(bookingKids.map(k => k.vaishnava_id).filter(Boolean));
    const pick = v => `<button type="button" class="btn btn-xs" data-action="bkid-pick" data-id="${v.id}">${e(getVaishnavName(v, '—'))}${v.birth_date ? ` <span class="opacity-60">${e(DateUtils.formatShort(v.birth_date))}</span>` : ''}</button>`;
    box.innerHTML = `<div class="bg-base-200 rounded-lg p-2 my-2 space-y-2 text-sm">
        ${toSel}
        <div id="bookingKidFamily"></div>
        <input type="text" class="input input-bordered input-sm w-full" id="bookingKidSearch" placeholder="${e(tf('timeline_kid_search', 'Найти карточку ребёнка…'))}">
        <div id="bookingKidResults" class="flex flex-wrap gap-1"></div>
        <div class="text-gray-500">${e(tf('timeline_kid_no_card', 'Без карточки'))}</div>
        <div class="flex flex-wrap items-center gap-2">
            <input type="text" class="input input-bordered input-sm flex-1 min-w-[8rem]" id="bookingKidName" placeholder="${e(tf('timeline_kid_name', 'Имя ребёнка'))}">
            <input type="date" class="input input-bordered input-sm" id="bookingKidBirth" title="${e(tf('timeline_kid_birth', 'Дата рождения'))}">
            <button type="button" class="btn btn-sm btn-primary" data-action="bkid-add-named">${e(tf('add', 'Добавить'))}</button>
        </div>
    </div>`;
    const showFamily = async () => {
        const fam = document.getElementById('bookingKidFamily');
        const pid = parentId();
        if (!pid) { fam.innerHTML = ''; return; }
        const { data } = await Layout.db.from('family_links').select('vaishnava_id, relative_id')
            .or(`vaishnava_id.eq.${pid},relative_id.eq.${pid}`);
        const list = familyKids(pid, data || []).filter(v => !taken().has(v.id));
        fam.innerHTML = list.length
            ? `<div class="text-gray-500 mb-1">${e(tf('timeline_kid_family', 'Из семьи'))}</div><div class="flex flex-wrap gap-1">${list.map(pick).join('')}</div>`
            : '';
    };
    document.getElementById('bookingKidTo')?.addEventListener('change', showFamily);
    showFamily();
    const input = document.getElementById('bookingKidSearch');
    input.addEventListener('input', () => {
        const q = input.value.trim().toLowerCase();
        const list = document.getElementById('bookingKidResults');
        if (q.length < 2) { list.innerHTML = ''; return; }
        const found = vaishnavas.filter(v => !taken().has(v.id) && v.id !== parentId()
            && getVaishnavName(v, '').toLowerCase().includes(q)).slice(0, 8);
        list.innerHTML = found.length ? found.map(pick).join('') : `<span class="opacity-60">${t('timeline_not_found')}</span>`;
    });
}

function addBookingKid(row) {
    row.to = Number(document.getElementById('bookingKidTo')?.value || 0);
    bookingKids.push(row);
    renderBookingKids();
}

{
    const box = document.getElementById('bookingKids');
    box?.addEventListener('click', ev => {
        const el = ev.target.closest('[data-action]');
        if (!el) return;
        switch (el.dataset.action) {
            case 'bkid-add': showBookingKidPicker(); break;
            case 'bkid-pick': {
                const v = vaishnavas.find(x => x.id === el.dataset.id);
                addBookingKid({ vaishnava_id: el.dataset.id, guest_name: null, birth_date: null, label: v ? getVaishnavName(v, '—') : '—' });
                break;
            }
            case 'bkid-add-named': {
                // Без карточки — имя и дата рождения обязательны: по дате кухня решает, порция ли это
                const name = document.getElementById('bookingKidName')?.value.trim();
                const birth = document.getElementById('bookingKidBirth')?.value;
                if (!name || !birth) {
                    Layout.showNotification(`${tf('timeline_kid_name', 'Имя ребёнка')} · ${tf('timeline_kid_birth', 'Дата рождения')}`, 'warning');
                    return;
                }
                addBookingKid({ vaishnava_id: null, guest_name: name, birth_date: birth, label: name });
                break;
            }
            case 'bkid-remove': {
                const [k] = bookingKids.splice(Number(el.dataset.i), 1);
                if (k?.id) bookingKidsRemoved.push(k.id);
                renderBookingKids();
                break;
            }
        }
    });
}

// Запись черновика: убранные — удалить, новые — к месту (в новой брони — к месту выбранного человека)
async function saveBookingKids(residentIds) {
    if (bookingKidsRemoved.length) {
        const { error } = await Layout.db.from('resident_children').delete().in('id', bookingKidsRemoved);
        if (error) Layout.handleError(error, tf('timeline_kid_remove', 'Убрать ребёнка'));
    }
    const rows = bookingKids.filter(k => !k.id).map(k => ({
        resident_id: residentIds[k.to] || residentIds[0],
        vaishnava_id: k.vaishnava_id, guest_name: k.guest_name, birth_date: k.birth_date
    }));
    if (rows.length) {
        const { error } = await Layout.db.from('resident_children').insert(rows);
        if (error) Layout.handleError(error, tf('timeline_kids_no_bed', 'Дети без кровати'));
    }
}

// ==================== ПИТАНИЕ ПО ДНЯМ ====================
// Отлучка (ВГ, 03.10): человек живёт одной записью, номер за ним; снятые приёмы — пропуски
// resident_meal_skips, их учитывает eating_detail → кухня, Себестоимость и бот видят сами.
// База дня — что кухня считает без пропусков этого места; приёмы, которых кухня не считает
// (завтрак в день заезда и т.п.), здесь не включаются — это края проживания.
let mealDays = [];   // [{d, baseB, baseL, b, l}]

async function showMealDaysScreen() {
    if (!currentResident || !canEditTimeline()) return;
    const res = currentResident.rawData;
    document.getElementById('residentInfoScreen').classList.add('hidden');
    document.getElementById('mealDaysScreen').classList.remove('hidden');
    document.getElementById('mealDaysGuestName').textContent = currentResident.name;
    const list = document.getElementById('mealDaysList');
    list.innerHTML = `<div class="text-center py-4">${t('timeline_loading')}</div>`;
    list._scrolled = false;

    const from = res.meal_start_date || res.check_in;
    const to = res.meal_end_date || res.check_out;
    const [{ data: ed, error }, { data: sk }] = await Promise.all([
        Layout.db.rpc('eating_detail', { p_from: from, p_to: to }).eq('ref_id', res.id),
        Layout.db.from('resident_meal_skips').select('d, breakfast, lunch').eq('resident_id', res.id)
    ]);
    if (error) { Layout.handleError(error, tf('timeline_meal_days', 'Питание по дням')); return; }
    const byDay = new Map();
    for (const r of (ed || [])) {
        const x = byDay.get(r.d) || { b: false, l: false };
        byDay.set(r.d, { b: x.b || !!r.breakfast, l: x.l || !!r.lunch });
    }
    const skips = new Map((sk || []).map(x => [x.d, x]));
    mealDays = [];
    for (let d = DateUtils.parseDate(from); formatDateYMD(d) <= to; d.setDate(d.getDate() + 1)) {
        const ds = formatDateYMD(d);
        const eat = byDay.get(ds) || { b: false, l: false };
        const s = skips.get(ds);
        const baseB = eat.b || !!s?.breakfast, baseL = eat.l || !!s?.lunch;
        mealDays.push({ d: ds, baseB, baseL, b: eat.b, l: eat.l });
    }

    // Отлучка по умолчанию — с завтрашнего дня (если он внутри проживания)
    const tomorrow = new Date(); tomorrow.setHours(0, 0, 0, 0); tomorrow.setDate(tomorrow.getDate() + 1);
    let def = formatDateYMD(tomorrow);
    if (def < from) def = from;
    if (def > to) def = to;
    for (const id of ['awayFrom', 'awayTo']) {
        const el = document.getElementById(id);
        el.min = from; el.max = to; el.value = def;
    }
    renderMealDays();
}

function renderMealDays() {
    const list = document.getElementById('mealDaysList');
    const today = formatDateYMD(new Date());
    const lang = { en: 'en-GB', hi: 'hi-IN' }[localStorage.getItem('srsk_lang')] || 'ru-RU';
    const cell = (i, k, base, on) => base
        ? `<input type="checkbox" class="checkbox checkbox-sm checkbox-primary" data-meal-i="${i}" data-meal-k="${k}"${on ? ' checked' : ''}>`
        : '<span class="opacity-30">—</span>';
    list.innerHTML = `<table class="table table-xs">
        <thead class="sticky top-0 bg-base-100 z-10"><tr><th></th><th class="text-center">${e(Layout.t('breakfast'))}</th><th class="text-center">${e(Layout.t('lunch'))}</th></tr></thead>
        <tbody>${mealDays.map((m, i) => {
            const dt = DateUtils.parseDate(m.d);
            const off = (m.baseB && !m.b) || (m.baseL && !m.l);
            return `<tr class="${m.d === today ? 'bg-primary/10 font-medium' : ''}${off ? ' text-warning' : ''}" ${m.d === today ? 'data-today' : ''}>
                <td>${e(dt.toLocaleDateString(lang, { weekday: 'short' }))} ${m.d.slice(8, 10)}.${m.d.slice(5, 7)}</td>
                <td class="text-center">${cell(i, 'b', m.baseB, m.b)}</td>
                <td class="text-center">${cell(i, 'l', m.baseL, m.l)}</td>
            </tr>`;
        }).join('')}</tbody></table>`;
    if (!list._delegated) {
        list._delegated = true;
        list.addEventListener('change', ev => {
            const cb = ev.target.closest('[data-meal-i]');
            if (!cb) return;
            mealDays[+cb.dataset.mealI][cb.dataset.mealK] = cb.checked;
            renderMealDays();
        });
    }
    const todayRow = list.querySelector('[data-today]');
    if (todayRow && !list._scrolled) { list._scrolled = true; list.scrollTop = Math.max(0, todayRow.offsetTop - 60); }
}

// «Уезжает на время»: в день отъезда — что успевает съесть, в день возвращения — к чему
// успевает, дни между — без питания. Только меняет список, сохраняет кнопка «Сохранить»
function applyAway() {
    const from = document.getElementById('awayFrom').value;
    const to = document.getElementById('awayTo').value;
    if (!from || !to || to < from || from < mealDays[0]?.d || to > mealDays[mealDays.length - 1]?.d) {
        Layout.showNotification(tf('timeline_away_bad_dates', 'Даты отлучки должны быть внутри проживания'), 'warning');
        return;
    }
    const fB = document.getElementById('awayFromB').checked, fL = document.getElementById('awayFromL').checked;
    const tB = document.getElementById('awayToB').checked, tL = document.getElementById('awayToL').checked;
    for (const m of mealDays) {
        if (m.d < from || m.d > to) continue;
        let b = false, l = false;
        if (m.d === from) { b = fB; l = fL; }
        // Отъезд и возвращение в один день — ест то, что отмечено хотя бы в одной строке
        if (m.d === to) { b = from === to ? b || tB : tB; l = from === to ? l || tL : tL; }
        m.b = m.baseB && b;
        m.l = m.baseL && l;
    }
    renderMealDays();
}

async function saveMealDays(btn) {
    if (!currentResident || !mealDays.length) return;
    const skips = mealDays
        .map(m => ({ d: m.d, b: m.baseB && !m.b, l: m.baseL && !m.l }))
        .filter(s => s.b || s.l);
    btn.disabled = true;
    const { error } = await Layout.db.rpc('resident_set_meal_skips', {
        p_resident_id: currentResident.id,
        p_from: mealDays[0].d,
        p_to: mealDays[mealDays.length - 1].d,
        p_skips: skips
    });
    btn.disabled = false;
    if (error) { Layout.handleError(error, tf('timeline_meal_days', 'Питание по дням')); return; }
    Layout.showNotification(tf('timeline_meal_days_saved', 'Питание сохранено — кухня видит изменения'), 'success');
    document.getElementById('residentModal').close();
    await loadTimelineData();
    renderTable();
    loadStayAlerts();
}

// Показать экран выселения
function showCheckoutScreen() {
    if (!currentResident) return;

    document.getElementById('residentInfoScreen').classList.add('hidden');
    document.getElementById('moveScreen').classList.add('hidden');
    document.getElementById('editDatesScreen').classList.add('hidden');
    document.getElementById('extendScreen').classList.add('hidden');
    document.getElementById('checkoutScreen').classList.remove('hidden');

    document.getElementById('checkoutGuestName').textContent = currentResident.name;

    // Дата выезда — как в шахматке (ВГ 29.10); без даты — сегодня.
    // Полоса из двух частей (844) — выезд продолжения
    const res = stayPartners(currentResident.rawData).cont || currentResident.rawData;
    let defaultDate = res.check_out || DateUtils.toISO(new Date());
    if (defaultDate < res.check_in) defaultDate = res.check_in;

    document.getElementById('checkoutDate').value = defaultDate;
    // Время отъезда (670); старая галочка «Поздний выезд» — только если уже стоит
    ArrivalTime.set(document.getElementById('checkoutDepartureTime'), { time: res.departure_time, legacy: !!res.late_checkout });

    // Иностранец: «куда едет» и время — для выписки на портале FRRO (Form III, ВГ 17.11, мигр. 788)
    // гражданство не указано — тоже спрашиваем «куда едет» (может оказаться иностранцем, ВГ 29.11)
    // Соседи по номеру и группа, уезжающие в тот же день, — галочкой на каждого (ВГ 03.12)
    checkoutMatesList = checkoutMates(res, stayPartners(currentResident.rawData).pred || (res !== currentResident.rawData ? currentResident.rawData : null));
    const block = document.getElementById('checkoutFrroBlock');
    block.classList.toggle('hidden', !askDestination(res) && !checkoutMatesList.some(askDestination));
    document.getElementById('checkoutNextDestination').value = res.next_destination || '';
    document.getElementById('checkoutMatesBlock').classList.toggle('hidden', !checkoutMatesList.length);
    document.getElementById('checkoutMatesList').innerHTML = checkoutMatesList.map(r => {
        const place = r.room_id && r.room_id === res.room_id
            ? tf('timeline_checkout_mate_room', 'этот номер')
            : [r.bookings?.name ? `${tf('timeline_group', 'группа')} «${r.bookings.name}»`
                : r.booking_id && r.booking_id === res.booking_id || !payGroups.has(r.id) ? tf('timeline_checkout_mate_booking', 'та же бронь')
                : tf('timeline_pay_together', 'Платят вместе').toLowerCase(),
               r.room_id ? `№${roomPlaceMap.get(r.room_id)?.room || ''}` : ''].filter(Boolean).join(' · ');
        const own = [mateOwnTime(r, res) ? `~${r.departure_time.slice(0, 5)}` : '',
            mateOwnDest(r, res) && askDestination(r) ? `→ ${r.next_destination}` : ''].filter(Boolean).join(' ');
        return `<label class="flex items-center gap-2 cursor-pointer text-sm">
            <input type="checkbox" class="checkbox checkbox-sm" value="${e(r.id)}" checked>
            <span>${e(selfSeatName(r))} <span class="text-xs text-gray-600">${e([place, own].filter(Boolean).join(' · '))}</span></span></label>`;
    }).join('');
    document.getElementById('checkoutMatesList').onchange = updateCheckoutSubmit;
    updateCheckoutSubmit();
}

// ── Заселить вместе (ВГ 04.12): как «Выселить вместе» — номер и группа, тот же день заезда ──
let arrivalMatesList = [];
// Место можно заселить без формы: есть человек или имя, либо мероприятие «без списка имён» (853)
const canQuickArrive = r => !!(r.vaishnava_id || r.guest_name || allRetreats.find(x => x.id === r.retreat_id)?.no_names);
function arrivalMates(res) {
    return periodResidents.filter(r => r.id !== res.id && !r.arrived_at
        && ['confirmed', 'booked'].includes(r.status) && r.check_in === res.check_in && canQuickArrive(r)
        && ((res.room_id && r.room_id === res.room_id) || (res.booking_id && r.booking_id === res.booking_id)))
        .sort((a, b) => (b.room_id === res.room_id) - (a.room_id === res.room_id)
            || String(roomPlaceMap.get(a.room_id)?.room || '').localeCompare(String(roomPlaceMap.get(b.room_id)?.room || ''), 'ru', { numeric: true })
            || selfSeatName(a).localeCompare(selfSeatName(b)));
}

function showArrivalScreen(res) {
    ['residentInfoScreen', 'moveScreen', 'editDatesScreen', 'checkoutScreen', 'extendScreen'].forEach(id =>
        document.getElementById(id).classList.add('hidden'));
    document.getElementById('arrivalScreen').classList.remove('hidden');
    document.getElementById('arrivalGuestName').textContent = currentResident.name;
    const list = document.getElementById('arrivalMatesList');
    list.innerHTML = arrivalMatesList.map(r => {
        const same = r.room_id && r.room_id === res.room_id;
        const place = same ? tf('timeline_checkout_mate_room', 'этот номер')
            : [r.bookings?.name ? `${tf('timeline_group', 'группа')} «${r.bookings.name}»` : tf('timeline_checkout_mate_booking', 'та же бронь'),
               r.room_id ? `№${roomPlaceMap.get(r.room_id)?.room || ''}` : ''].filter(Boolean).join(' · ');
        return `<label class="flex items-center gap-2 cursor-pointer text-sm">
            <input type="checkbox" class="checkbox checkbox-sm" value="${e(r.id)}" data-same-room="${same ? 1 : 0}" ${same ? 'checked' : ''}>
            <span>${e(selfSeatName(r))}</span><span class="text-xs opacity-70">${e(place)}</span></label>`;
    }).join('');
    const box = document.getElementById('arrivalScreen');
    if (!box._delegated) {
        box._delegated = true;
        box.addEventListener('click', ev => {
            const kind = ev.target.closest('[data-arrival-pick]')?.dataset.arrivalPick;
            if (!kind) return;
            box.querySelectorAll('#arrivalMatesList input').forEach(i => {
                i.checked = kind === 'all' || (kind === 'room' && i.dataset.sameRoom === '1');
            });
            updateArrivalSubmit();
        });
        box.addEventListener('change', updateArrivalSubmit);
    }
    updateArrivalSubmit();
}

function updateArrivalSubmit() {
    const n = 1 + document.querySelectorAll('#arrivalMatesList input:checked').length;
    document.getElementById('arrivalSubmit').textContent = `${tf('timeline_arrival_submit', 'Заселить')} (${n})`;
}

async function arriveTogether() {
    if (!currentResident || !canEditTimeline()) return;
    const ids = [currentResident.id, ...[...document.querySelectorAll('#arrivalMatesList input:checked')].map(i => i.value)];
    // Даты — как в шахматке (ВГ 29.10): приехал позже — правят через «Даты»
    const { error } = await Layout.db.from('residents')
        .update({ status: 'confirmed', arrived_at: new Date().toISOString() })
        .in('id', ids).is('arrived_at', null);
    if (error) { alert(Layout.t('error') + ': ' + error.message); return; }
    Layout.showNotification(`${tf('timeline_arrival_done', 'Заселено')}: ${ids.length}`, 'success');
    document.getElementById('residentModal').close();
    await loadTimelineData();
    renderTable();
    loadStayAlerts();
}

// Кто уезжает вместе (ВГ 03.12): живут в этом же номере или из той же брони (группа),
// уже заехали и по шахматке выезжают в тот же день. Первые части «продолжений» (844) не берём
let checkoutMatesList = [];
function checkoutMates(res, firstPart) {
    if (!res.check_out) return [];
    const { contByPred } = stayPairs(periodResidents);
    // Номера группы: доп. кровати и места, добавленные в номер вне брони, своей брони не имеют —
    // выселяются вместе с группой, если стоят в её номерах на то же событие (ВГ 06.12, свадьба)
    const groupRooms = new Set(res.booking_id
        ? periodResidents.filter(r => r.booking_id === res.booking_id && r.room_id).map(r => r.room_id) : []);
    // «Платят вместе» (1006) — тоже группа, хотя брони у каждого свои (ВГ 29.12)
    const pay = payGroups.get(res.id)?.group_id;
    return periodResidents.filter(r => r.id !== res.id && r.id !== firstPart?.id && !contByPred.has(r.id)
        && r.status === 'confirmed' && r.arrived_at && r.check_out === res.check_out
        && ((res.room_id && r.room_id === res.room_id) || (res.booking_id && r.booking_id === res.booking_id)
            || (!r.booking_id && groupRooms.has(r.room_id) && r.retreat_id === res.retreat_id)
            || (pay && payGroups.get(r.id)?.group_id === pay)))
        .sort((a, b) => (b.room_id === res.room_id) - (a.room_id === res.room_id) || selfSeatName(a).localeCompare(selfSeatName(b)));
}

// Своё у выселяемого вместе: время или «куда едет» указаны и отличаются от того, у кого открыто окно, —
// общим значением не затираем (ВГ 29.12)
const mateOwnTime = (m, res) => !!m.departure_time && m.departure_time !== res.departure_time;
const mateOwnDest = (m, res) => !!m.next_destination && m.next_destination !== res.next_destination;

function updateCheckoutSubmit() {
    const n = 1 + document.querySelectorAll('#checkoutMatesList input:checked').length;
    document.getElementById('checkoutSubmit').textContent = t('timeline_checkout_action') + (n > 1 ? ` (${n})` : '');
}

// Иностранец = гражданство указано и не Индия (как в Form III)
function isForeign(res) {
    const c = res?.vaishnavas?.citizenship;
    return !!c && c !== 'IND';
}

// «Куда едет» в окне выселения: иностранцам и тем, у кого гражданство не указано
function askDestination(res) {
    return isForeign(res) || !res?.vaishnavas?.citizenship;
}

// Показать экран редактирования дат
function showEditDatesScreen() {
    if (!currentResident) return;

    document.getElementById('residentInfoScreen').classList.add('hidden');
    document.getElementById('moveScreen').classList.add('hidden');
    document.getElementById('editDatesScreen').classList.remove('hidden');
    document.getElementById('checkoutScreen').classList.add('hidden');
    document.getElementById('extendScreen').classList.add('hidden');

    document.getElementById('editDatesGuestName').textContent = currentResident.name;

    const res = currentResident.rawData;
    document.getElementById('editCheckIn').value = res.check_in || '';
    document.getElementById('editCheckOut').value = res.check_out || '';
    ArrivalTime.fromPlace(document.getElementById('editArrivalTime'), document.getElementById('editDepartureTime'), res);
    // «Куда едет» — как на экране выселения: иностранцу или без гражданства; узнали заранее — отмечаем здесь
    document.getElementById('editNextDestWrap').dataset.ask = askDestination(res) ? '1' : '';
    document.getElementById('editNextDestination').value = res.next_destination || '';
    loadDatesScope(res);
}

// ── Даты у нескольких сразу: человек / номер целиком / группа (ВГ 29.11.2026, мигр. 843) ──
// Номер целиком — люди этого номера с теми же заездом и выездом (едут вместе).
// Группа — места этой брони и броней с тем же названием группы, пересекающихся по датам.
// Даты и время вводятся точно и ставятся отмеченным галочкой. Отмечены сразу те, у кого
// даты как у выбранного; у кого свои — видны в списке, отмечаются вручную.
// Выехавшие не меняются; заехавшим заезд меняется тоже (ВГ 04.12).
let datesScope = { kind: 'one', room: [], group: [], groupName: '' };

const DATES_COLS = 'id, room_id, booking_id, retreat_id, status, arrived_at, check_in, check_out, arrival_time, departure_time, guest_name, rooms(number), vaishnavas(first_name, last_name, spiritual_name), bookings(name)';

function datesRow(r, base) {
    const name = (r.vaishnavas ? getVaishnavFullName(r.vaishnavas, '') : '') || r.guest_name || '';
    return {
        id: r.id, name, group: r.bookings?.name || '', room: r.rooms?.number || '', room_id: r.room_id, retreat_id: r.retreat_id,
        check_in: r.check_in, check_out: r.check_out, arrival_time: r.arrival_time, departure_time: r.departure_time,
        checkedOut: r.status === 'checked_out', arrived: !!r.arrived_at && r.status !== 'checked_out',
        checked: r.status !== 'checked_out' && r.check_in === base.check_in && r.check_out === base.check_out
    };
}

// Места без человека — «Группа · место k», как в блоке самостоятельного проживания
function sortDatesRows(rows, baseId) {
    rows.sort((a, b) => (a.id === baseId ? -1 : b.id === baseId ? 1 : 0)
        || String(a.room).localeCompare(String(b.room), 'ru', { numeric: true }) || a.name.localeCompare(b.name, 'ru'));
    let k = 0;
    rows.forEach(r => { if (!r.name) r.name = `${r.group || '—'} · ${tf('timeline_seat', 'место')} ${++k}`; });
    return rows;
}

async function loadDatesScope(res) {
    datesScope = { kind: 'one', room: [], group: [], groupName: '' };
    renderDatesScope();
    if (!canEditTimeline()) return;
    const tasks = [];
    if (res.room_id) {
        let q = Layout.db.from('residents').select(DATES_COLS)
            .eq('room_id', res.room_id).eq('check_in', res.check_in).neq('status', 'cancelled');
        q = res.check_out ? q.eq('check_out', res.check_out) : q.is('check_out', null);
        tasks.push(q.then(({ data, error }) => {
            if (error) { console.error('dates scope room:', error); return; }
            if ((data || []).length > 1) datesScope.room = sortDatesRows(data.map(r => datesRow(r, res)), res.id);
        }));
    }
    if (res.booking_id) {
        tasks.push((async () => {
            const { data: bk } = await Layout.db.from('bookings').select('id, name, check_in, check_out').eq('id', res.booking_id).single();
            let ids = [res.booking_id];
            const name = (bk?.name || '').trim();
            if (name && bk.check_in) {
                const pattern = name.replace(/[\\%_]/g, c => '\\' + c);
                const { data: same } = await Layout.db.from('bookings').select('id')
                    .ilike('name', pattern).in('status', ['active', 'confirmed'])
                    .lte('check_in', bk.check_out || bk.check_in).gte('check_out', bk.check_in);
                ids = [...new Set([...ids, ...(same || []).map(b => b.id)])];
            }
            const { data, error } = await Layout.db.from('residents').select(DATES_COLS)
                .in('booking_id', ids).neq('status', 'cancelled');
            if (error) { console.error('dates scope group:', error); return; }
            if ((data || []).length > 1) {
                datesScope.group = sortDatesRows(data.map(r => datesRow(r, res)), res.id);
                datesScope.groupName = name;
            }
        })());
    }
    await Promise.all(tasks);
    // Окно уже закрыли или открыли другого человека
    if (currentResident?.rawData?.id !== res.id) return;
    renderDatesScope();
}

function datesScopeRows() {
    return datesScope.kind === 'room' ? datesScope.room : datesScope.kind === 'group' ? datesScope.group : [];
}

function renderDatesScope() {
    const wrap = document.getElementById('editDatesScope');
    const multi = datesScope.room.length || datesScope.group.length;
    wrap.classList.toggle('hidden', !multi);
    const radio = (kind, text) => `<label class="flex items-center gap-2 cursor-pointer text-sm">
        <input type="radio" name="editDatesKind" value="${kind}" class="radio radio-sm radio-primary"${datesScope.kind === kind ? ' checked' : ''}>
        <span>${e(text)}</span></label>`;
    const ppl = n => Layout.pluralize(n, { ru: ['человек', 'человека', 'человек'], en: ['person', 'people'], hi: 'लोग' });
    wrap.innerHTML = !multi ? '' : `<div class="text-sm font-medium" data-i18n="timeline_dates_scope">${e(tf('timeline_dates_scope', 'У кого менять'))}</div>`
        + radio('one', `${tf('timeline_dates_scope_one', 'Только')} ${currentResident?.name || ''}`)
        + (datesScope.room.length ? radio('room', `${tf('timeline_dates_scope_room', 'Номер целиком — едут вместе')} (№${datesScope.room[0].room}, ${ppl(datesScope.room.length)})`) : '')
        + (datesScope.group.length ? radio('group', `${tf('timeline_dates_scope_group', 'Вся группа')}${datesScope.groupName ? ` «${datesScope.groupName}»` : ''} (${ppl(datesScope.group.length)})`) : '');
    if (!wrap._delegated) {
        wrap._delegated = true;
        wrap.addEventListener('change', ev => {
            if (ev.target.name !== 'editDatesKind') return;
            datesScope.kind = ev.target.value;
            renderDatesPeople();
        });
        // Тронули дату или время — галочка «менять» у этой стороны ставится сама
        const screen = document.getElementById('editDatesScreen');
        screen.addEventListener('input', datesFieldTouched);
        screen.addEventListener('change', datesFieldTouched);
        document.getElementById('editDatesPeople').addEventListener('change', ev => {
            const id = ev.target.dataset.dp;
            if (!id) return;
            const row = datesScopeRows().find(r => r.id === id);
            if (row) row.checked = ev.target.checked;
            renderDatesPeople();
        });
    }
    document.getElementById('editInApply').checked = false;
    document.getElementById('editOutApply').checked = false;
    renderDatesPeople();
}

function datesFieldTouched(ev) {
    // Отметку «тронули» ставим и при «Только …»: время ввели, потом выбрали «Номер целиком» — правка не теряется
    const t = ev.target;
    if (t.id === 'editInApply' || t.id === 'editOutApply') { renderDatesPeople(); return; }
    if (t.id === 'editCheckIn' || t.closest?.('#editArrivalTime')) document.getElementById('editInApply').checked = true;
    else if (t.id === 'editCheckOut' || t.closest?.('#editDepartureTime')) document.getElementById('editOutApply').checked = true;
    else return;
    renderDatesPeople();
}

// Что станет у строки: null — не меняется
function datesNewFor(row) {
    if (!row.checked || row.checkedOut) return null;
    // Заехавшим заезд тоже меняется (ВГ 04.12: приехали раньше) — видно в списке «было → станет»
    const inApply = document.getElementById('editInApply').checked;
    const outApply = document.getElementById('editOutApply').checked;
    if (!inApply && !outApply) return null;
    const times = ArrivalTime.toPlace(document.getElementById('editArrivalTime'), document.getElementById('editDepartureTime'));
    const item = { id: row.id };
    if (inApply) Object.assign(item, { check_in: document.getElementById('editCheckIn').value,
        arrival_time: times.arrival_time, keep_arrival_meal: times.keep_arrival_meal, early_checkin: times.early_checkin });
    if (outApply) Object.assign(item, { check_out: document.getElementById('editCheckOut').value || null,
        departure_time: times.departure_time, late_checkout: times.late_checkout });
    const nIn = inApply ? item.check_in : row.check_in;
    const nOut = outApply ? item.check_out : row.check_out;
    const tIn = inApply ? item.arrival_time : row.arrival_time;
    const tOut = outApply ? item.departure_time : row.departure_time;
    if (nIn === row.check_in && nOut === row.check_out && (tIn || null) === (row.arrival_time || null)
        && (tOut || null) === (row.departure_time || null)) return null;
    return { item, check_in: nIn, check_out: nOut, arrival_time: tIn, departure_time: tOut };
}

function datesLabel(ci, ti, co, to) {
    const d = x => x ? `${x.slice(8, 10)}.${x.slice(5, 7)}` : '—';
    const tm = x => x ? ` ~${x.slice(0, 5)}` : '';
    return `${d(ci)}${tm(ti)} – ${d(co)}${tm(to)}`;
}

function renderDatesPeople() {
    const box = document.getElementById('editDatesPeople');
    const multi = datesScope.kind !== 'one';
    // Галочки «менять» не показываем (ВГ 04.12): меняется то, что исправили, — они ставятся сами при правке поля
    // «Куда едет» — только у одного человека (у группы — на экране выселения)
    const dest = document.getElementById('editNextDestWrap');
    dest.classList.toggle('hidden', multi || !dest.dataset.ask);
    box.classList.toggle('hidden', !multi);
    if (!multi) { box.innerHTML = ''; return; }
    const rows = datesScopeRows();
    const outSkip = rows.filter(r => r.checkedOut);
    const changes = rows.filter(r => datesNewFor(r)).length;
    // Имена — первые пять, остальные видны в списке с пометкой
    const names = list => list.slice(0, 5).map(r => r.name).join(', ')
        + (list.length > 5 ? ` ${tf('timeline_and_more', 'и ещё')} ${list.length - 5}` : '');
    const warn = [];
    if (outSkip.length) warn.push(`${outSkip.length} ${tf('timeline_dates_out_skip', 'уже выехали — не меняются')}: ${names(outSkip)}`);
    const all = rows.filter(r => !r.checkedOut);
    box.innerHTML = `
        ${warn.length ? `<div class="alert alert-warning text-sm py-2 mb-2 block">⚠ ${warn.map(e).join('<br>⚠ ')}</div>` : ''}
        <div class="flex items-center justify-between text-sm mb-1">
            <span class="font-medium">${e(tf('timeline_dates_who', 'Кого двигаем'))}: ${rows.filter(r => r.checked && !r.checkedOut).length} / ${all.length}</span>
            <span class="text-gray-600">${e(tf('timeline_dates_changes', 'изменится мест'))}: ${changes}</span>
        </div>
        <div class="max-h-72 overflow-y-auto border rounded-lg divide-y">
        ${rows.map(r => {
            const nw = datesNewFor(r);
            const was = datesLabel(r.check_in, r.arrival_time, r.check_out, r.departure_time);
            const note = r.checkedOut ? tf('timeline_dates_note_out', 'выехал')
                : r.arrived ? tf('timeline_dates_note_arrived_v2', 'заехал') : '';
            return `<label class="flex items-start gap-2 px-2 py-1.5 ${r.checkedOut ? 'opacity-60' : 'cursor-pointer'}">
                <input type="checkbox" data-dp="${e(r.id)}" class="checkbox checkbox-sm checkbox-primary mt-0.5"${r.checked && !r.checkedOut ? ' checked' : ''}${r.checkedOut ? ' disabled' : ''}>
                <div class="flex-1 min-w-0 text-sm">
                    <div><span class="font-medium">${e(r.name)}</span>${r.room ? ` <span class="text-gray-600">· №${e(r.room)}</span>` : ''}${note ? ` <span class="badge badge-ghost badge-sm">${e(note)}</span>` : ''}</div>
                    <div class="text-xs">${nw
                        ? `<span class="line-through text-gray-600">${e(was)}</span> → <span class="font-medium text-primary">${e(datesLabel(nw.check_in, nw.arrival_time, nw.check_out, nw.departure_time))}</span>`
                        : `<span class="text-gray-600">${e(was)}</span>`}</div>
                </div>
            </label>`;
        }).join('')}
        </div>`;
}

async function saveDatesBulk() {
    const rows = datesScopeRows();
    const inApply = document.getElementById('editInApply').checked;
    if (inApply && !document.getElementById('editCheckIn').value) { alert(Layout.t('specify_checkin_date')); return; }
    const changed = rows.map(r => ({ r, nw: datesNewFor(r) })).filter(x => x.nw);
    if (!changed.length) {
        Layout.showNotification(tf('timeline_dates_nothing_v2', 'Ничего не меняется: исправьте дату или время и отметьте людей'), 'warning');
        return;
    }
    const bad = changed.filter(x => x.nw.check_out && x.nw.check_out < x.nw.check_in);
    if (bad.length) {
        alert(`${tf('timeline_checkout_before_checkin', 'Выезд не может быть раньше заезда')}: ${bad.map(x => x.r.name).join(', ')}`);
        return;
    }
    // Новые даты не пересекаются с ретритом — один вопрос на всех: снять ретрит или не сохранять
    const off = changed.filter(x => retreatDatesMismatch(x.r.retreat_id, x.nw.check_in, x.nw.check_out || x.nw.check_in));
    if (off.length) {
        const names = [...new Set(off.map(x => Layout.getName(allRetreats.find(t => t.id === x.r.retreat_id))))].join(', ');
        const text = tf('timeline_dates_retreat_clear_bulk', 'У {n} мест новые даты не пересекаются с ретритом ({retreat}): {names}. Снять ретрит с этих мест?')
            .replace('{n}', off.length).replace('{retreat}', names).replace('{names}', off.map(x => x.r.name).join(', '));
        if (!confirm(text)) return;
        off.forEach(x => { x.nw.item.clear_retreat = true; });
    }
    // Ночи ретрита «весь Гостевой дом» — осознанное подтверждение (668), одно окно на всех
    const houseRows = changed.filter(x => x.r.room_id).map(x => ({ room_id: x.r.room_id, check_in: x.nw.check_in,
        check_out: x.nw.check_out, retreat_id: x.nw.item.clear_retreat ? null : x.r.retreat_id }));
    if (houseRows.length && !(await HouseGuard.confirmSave(houseRows))) return;

    // Одна транзакция: не хватило мест где-то — не сохранится ни у кого (проверка 655)
    const { error } = await Layout.db.rpc('residents_set_dates', { p_items: changed.map(x => x.nw.item) });
    if (error) { alert(Layout.t('error') + ': ' + error.message); return; }
    Layout.showNotification(`${tf('timeline_dates_saved', 'Даты изменены')}: ${changed.length}`, 'success');
    const outside = changed.find(x => !x.nw.item.clear_retreat && outsideRetreat(x.r.retreat_id, x.nw.check_in, x.nw.check_out));
    if (outside) warnOutsideRetreat(outside.r.retreat_id, outside.nw.check_in, outside.nw.check_out);

    document.getElementById('residentModal').close();
    await loadTimelineData();
    renderTable();
    loadStayAlerts();
}

// Сохранить изменённые даты
async function saveDates() {
    if (!currentResident) return;
    if (!canEditTimeline()) return;
    if (datesScope.kind !== 'one') return saveDatesBulk();

    const checkIn = document.getElementById('editCheckIn').value;
    const checkOut = document.getElementById('editCheckOut').value;
    const times = ArrivalTime.toPlace(document.getElementById('editArrivalTime'), document.getElementById('editDepartureTime'));

    if (!checkIn) {
        alert(Layout.t('specify_checkin_date'));
        return;
    }
    // Выезд раньше заезда — бронь пропадает из шахматки и из подсчёта вкушающих
    if (checkOut && checkOut < checkIn) {
        alert(tf('timeline_checkout_before_checkin', 'Выезд не может быть раньше заезда'));
        return;
    }

    // Новые даты совсем не пересекаются с ретритом брони — ретрит уже не тот.
    // Предлагаем снять его (другой ретрит выбирается потом в окне брони), иначе не сохраняем
    const update = { check_in: checkIn, check_out: checkOut || null, ...times };
    if (document.getElementById('editNextDestWrap').dataset.ask) {
        update.next_destination = document.getElementById('editNextDestination').value.trim() || null;
    }
    const oldRetreatId = currentResident.rawData.retreat_id;
    if (retreatDatesMismatch(oldRetreatId, checkIn, checkOut || checkIn)) {
        const r = allRetreats.find(x => x.id === oldRetreatId);
        const q = Layout.t('timeline_dates_retreat_clear');
        const text = (q === 'timeline_dates_retreat_clear'
            ? 'Новые даты не пересекаются с ретритом «{retreat}» ({dates}). Снять ретрит с брони? Другой ретрит можно выбрать потом в окне брони.'
            : q).replace('{retreat}', Layout.getName(r)).replace('{dates}', DateUtils.formatRange(r.start_date, r.end_date));
        if (!confirm(text)) return;
        update.retreat_id = null;
    }

    const { error } = await Layout.db
        .from('residents')
        .update(update)
        .eq('id', currentResident.id);

    if (error) {
        alert(Layout.t('error') + ': ' + error.message);
        return;
    }
    warnOutsideRetreat(update.retreat_id === null ? null : oldRetreatId, checkIn, checkOut);

    // Даты брони — охват всех её мест, иначе список броней покажет старые даты
    const bookingId = currentResident.rawData.booking_id;
    if (bookingId) {
        const { data: beds } = await Layout.db
            .from('residents')
            .select('check_in, check_out')
            .eq('booking_id', bookingId)
            .neq('status', 'cancelled');
        if (beds?.length) {
            const ins = beds.map(b => b.check_in).filter(Boolean).sort();
            const outs = beds.map(b => b.check_out).filter(Boolean).sort();
            await Layout.db
                .from('bookings')
                .update({ check_in: ins[0], ...(outs.length ? { check_out: outs[outs.length - 1] } : {}) })
                .eq('id', bookingId);
        }
    }

    document.getElementById('residentModal').close();
    await loadTimelineData();
    renderTable();
    loadStayAlerts();
}

// Показать экран выбора номера для перемещения
// «Перенос» (mode 'whole') — всё проживание целиком в другой номер (ошиблись при заселении);
// «Переселить» (mode 'resettle', ВГ 02.12, мигр. 850) — с даты и до даты, прежний номер до даты переезда
let moveMode = 'whole';
// Соседи по номеру с теми же датами — переносятся вместе, если выбрано «Номер целиком»
let moveMates = [], moveWithRoom = false;
async function showMoveScreen(mode = 'whole') {
    if (!currentResident) return;
    moveMode = mode;
    moveMates = []; moveWithRoom = false;
    document.getElementById('moveScopeBlock').classList.add('hidden');

    document.getElementById('residentInfoScreen').classList.add('hidden');
    document.getElementById('moveScreen').classList.remove('hidden');
    document.getElementById('editDatesScreen').classList.add('hidden');
    document.getElementById('checkoutScreen').classList.add('hidden');
    document.getElementById('extendScreen').classList.add('hidden');
    document.getElementById('moveGuestName').textContent = currentResident.name;
    const resettle = mode === 'resettle';
    document.getElementById('moveTitle').textContent = resettle
        ? tf('timeline_resettle_title', 'Переселить в другой номер') : tf('timeline_move_to_room', 'Перенос в номер');
    document.getElementById('moveWholeHint').classList.toggle('hidden', resettle);
    document.getElementById('moveFromBlock').classList.toggle('hidden', !resettle);

    // Переселить: с сегодня (не раньше дня после заезда), до — прежний выезд; прошёл — пусто, впишут
    const res0 = currentResident.rawData;
    const fromEl = document.getElementById('moveFrom');
    const untilEl = document.getElementById('moveUntil');
    const dayAfter = d => DateUtils.toISO(new Date(DateUtils.parseDate(d).getTime() + 864e5));
    const today = DateUtils.todayAshramISO();
    fromEl.min = dayAfter(res0.check_in);
    fromEl.value = today > res0.check_in ? today : fromEl.min;
    untilEl.min = dayAfter(fromEl.value);
    untilEl.value = res0.check_out && res0.check_out > fromEl.value ? res0.check_out : '';
    if (!fromEl._bound) {
        fromEl._bound = true;
        fromEl.addEventListener('change', () => {
            untilEl.min = fromEl.value ? dayAfter(fromEl.value) : '';
            loadMoveRooms();
        });
        untilEl.addEventListener('change', () => loadMoveRooms());
    }
    if (!resettle) await loadMoveMates(res0);
    await loadMoveRooms();
}

async function loadMoveMates(res) {
    const block = document.getElementById('moveScopeBlock');
    if (!res.room_id) return;
    let q = Layout.db.from('residents').select('id')
        .eq('room_id', res.room_id).eq('check_in', res.check_in)
        .in('status', ['confirmed', 'booked']).neq('id', res.id);
    q = res.check_out ? q.eq('check_out', res.check_out) : q.is('check_out', null);
    const { data, error } = await q;
    if (error) { console.error('move mates:', error); return; }
    moveMates = (data || []).map(r => r.id);
    if (!moveMates.length) return;
    const ppl = n => Layout.pluralize(n, { ru: ['человек', 'человека', 'человек'], en: ['person', 'people'], hi: 'लोग' });
    const radio = (val, text, on) => `<label class="flex items-center gap-2 cursor-pointer text-sm">
        <input type="radio" name="moveKind" value="${val}" class="radio radio-sm radio-primary"${on ? ' checked' : ''}>
        <span>${e(text)}</span></label>`;
    block.innerHTML = `<div class="text-sm font-medium">${e(tf('timeline_dates_scope', 'У кого менять'))}</div>`
        + radio('one', `${tf('timeline_dates_scope_one', 'Только')} ${currentResident.name}`, true)
        + radio('room', `${tf('timeline_dates_scope_room', 'Номер целиком — едут вместе')} (№${currentResident.roomName || ''}, ${ppl(moveMates.length + 1)})`.replace('(№, ', '('), false);
    block.classList.remove('hidden');
    if (!block._bound) {
        block._bound = true;
        block.addEventListener('change', ev => {
            if (ev.target.name !== 'moveKind') return;
            moveWithRoom = ev.target.value === 'room';
            loadMoveRooms();
        });
    }
}

// Период нового номера: «Перенос» — всё проживание, «Переселить» — с/до из окна
function movePeriod() {
    const res = currentResident.rawData;
    if (moveMode !== 'resettle') return { from: res.check_in, until: res.check_out };
    return { from: document.getElementById('moveFrom').value, until: document.getElementById('moveUntil').value || null };
}

async function loadMoveRooms() {
    if (!currentResident) return;
    // Загружаем список номеров
    const roomsList = document.getElementById('roomsList');
    roomsList.innerHTML = `<div class="text-center py-4">${t('timeline_loading')}</div>`;

    const res = currentResident.rawData;
    const period = movePeriod();
    const checkIn = period.from || res.check_in;
    // Цена — только у гостей без события в номере: у ретрита и группы цена в сделке / листе группы
    document.getElementById('movePriceRow').classList.toggle('hidden', !(moveMode === 'resettle' && !res.retreat_id && res.room_id));
    const checkOut = period.until || '2099-12-31'; // если нет даты выезда

    // Получаем здания, номера и текущих резидентов
    const [buildingsData, residentsRes] = await Promise.all([
        Cache.getOrLoad('buildings_with_rooms', async () => {
            const { data, error } = await Layout.db.from('buildings')
                .select('*, rooms(*, room_types(slug)), building_rental_periods(date_from, date_to)')
                .eq('is_active', true)
                .order('sort_order');
            if (error) { console.error('Error loading buildings:', error); return null; }
            return data;
        }, 3600000),
        Layout.db
            .from('residents')
            .select('room_id, check_in, check_out, booking_id, whole_room')
            .in('status', ['confirmed', 'booked'])
            .not('id', 'in', `(${[currentResident.id, ...(moveWithRoom ? moveMates : [])].join(',')})`) // исключаем переносимых
            .eq('extra_bed', false)        // доп. кровать мероприятия (854) — сверх мест
            // Пересечение по ночам: выехавший в день заезда и заехавший в день выезда — не соседи
            .lt('check_in', checkOut)
            .or(`check_out.is.null,check_out.gt.${checkIn}`)
    ]);

    await RoomRepair.refresh(buildingsData);

    // Порядок и набор — как в сетке шахматки: сначала наши здания, потом временные,
    // и временные — только если их аренда пересекается с датами гостя
    const buildings = (buildingsData || [])
        .filter(b => !b.is_temporary || (b.available_from && Utils.buildingAvailable(b, checkIn, checkOut)))
        .sort((a, b) => (a.is_temporary ? 1 : 0) - (b.is_temporary ? 1 : 0) || (a.sort_order || 0) - (b.sort_order || 0));
    const residents = residentsRes.data || [];

    if (buildings.length === 0) {
        roomsList.innerHTML = `<div class="text-center py-4 text-gray-500">${t('timeline_no_rooms')}</div>`;
        return;
    }

    // Считаем пиковую одновременную занятость через sweep line
    const roomResidents = {};
    residents.forEach(r => {
        if (!roomResidents[r.room_id]) roomResidents[r.room_id] = [];
        roomResidents[r.room_id].push(r);
    });
    const roomOccupancy = {};
    for (const [roomId, resList] of Object.entries(roomResidents)) {
        const events = [];
        resList.forEach(r => {
            events.push({ date: r.check_in, delta: 1 });
            events.push({ date: r.check_out || '2099-12-31', delta: -1 });
        });
        // По дате, при равенстве сначала выезды (-1) потом заезды (+1)
        events.sort((a, b) => a.date.localeCompare(b.date) || a.delta - b.delta);
        let cur = 0, peak = 0;
        for (const e of events) {
            cur += e.delta;
            if (cur > peak) peak = cur;
        }
        roomOccupancy[roomId] = peak;
        // Номер снят целиком чужой бронью (724) — в эти даты занят полностью
        if (resList.some(r => r.whole_room && (!res.booking_id || r.booking_id !== res.booking_id)))
            roomOccupancy[roomId] = 999;
    }

    const currentRoomId = res.room_id;
    const need = 1 + (moveWithRoom ? moveMates.length : 0); // сколько мест нужно в новом номере

    let html = '';
    buildings.forEach(building => {
        const rooms = (building.rooms?.filter(r => r.is_active) || [])
            .sort((a, b) => {
                if (a.floor !== b.floor) return (a.floor || 0) - (b.floor || 0);
                return a.number.localeCompare(b.number, undefined, { numeric: true });
            });
        if (rooms.length === 0) return;

        html += `<div class="collapse collapse-arrow bg-base-200 rounded-lg">
            <input type="checkbox" checked />
            <div class="collapse-title font-medium py-2">${Layout.getName(building)}</div>
            <div class="collapse-content p-0">
                <div class="grid grid-cols-3 gap-1 p-2">`;

        const inRepair = rooms.filter(r => r.id !== currentRoomId && RoomRepair.closed(r, checkIn));
        rooms.filter(r => !inRepair.includes(r)).forEach(room => {
            const isCurrent = room.id === currentRoomId;
            const capacity = room.capacity || 1;
            // 999 — номер снят целиком другой бронью: показываем как полный
            const occupied = roomOccupancy[room.id] === 999 ? capacity : (roomOccupancy[room.id] || 0);
            const isFull = capacity - occupied < need;

            let btnClass, label, disabled;

            if (isCurrent) {
                btnClass = 'btn-disabled bg-gray-200';
                label = `${room.number} ←`;
                disabled = true;
            } else if (isFull) {
                btnClass = 'btn-disabled bg-red-100 text-red-400';
                label = `${room.number} (${occupied}/${capacity})`;
                disabled = true;
            } else if (occupied > 0) {
                btnClass = 'btn-outline btn-warning';
                label = `${room.number} (${occupied}/${capacity})`;
                // «Два плюс один»: свободна только доп. кровать
                if (room.room_types?.slug === 'doubleplus' && occupied === capacity - 1) {
                    label += ` · ${e(tf('timeline_extra_bed', 'Доп. кровать').toLowerCase())}`;
                }
                disabled = false;
            } else {
                btnClass = 'btn-outline btn-success';
                label = room.number;
                disabled = false;
            }

            html += `<button class="btn btn-sm ${btnClass}"
                ${disabled ? 'disabled' : `data-action="move-to-room" data-id="${room.id}"`}>
                ${label}
            </button>`;
        });

        html += `</div>${RoomRepair.note(inRepair)}</div></div>`;
    });

    roomsList.innerHTML = html;
}

// Галочки Form III у проживания (849): сохраняем сразу; у переезда — на всех частях заезда
async function setForm3Skip(field, on) {
    if (!currentResident || !canEditTimeline() || !['form3_skip_arrival', 'form3_skip_checkout'].includes(field)) return;
    const res = currentResident.rawData;
    const ids = new Set([res.id]);
    // вся цепочка переездов этого человека: назад по moved_from и вперёд по ссылкам на себя
    for (let r = res; r?.moved_from; r = periodResidents.find(x => x.id === r.moved_from)) ids.add(r.moved_from);
    for (let grew = true; grew;) {
        grew = false;
        for (const x of periodResidents) if (x.moved_from && ids.has(x.moved_from) && !ids.has(x.id)) { ids.add(x.id); grew = true; }
    }
    const { error } = await Layout.db.from('residents').update({ [field]: on }).in('id', [...ids]);
    if (error) { Layout.handleError(error, 'Form III'); return; }
    periodResidents.filter(x => ids.has(x.id)).forEach(x => { x[field] = on; });
    res[field] = on;
}

// Перенос резидента в другой номер
async function moveToRoom(newRoomId) {
    if (!currentResident) return;
    if (!canEditTimeline()) return;
    // Перенос в номер Гостевого дома на ночи ретрита «весь Гостевой дом» (668)
    const moved = currentResident.rawData || {};
    const { from, until } = movePeriod();
    if (!(await HouseGuard.confirmSave([{ room_id: newRoomId, check_in: from, check_out: until, retreat_id: moved.retreat_id }]))) return;

    // «Переселить» (849–850): до даты переезда — прежний номер, с неё — новый до «до»; Form III — один заезд
    if (moveMode === 'resettle') {
        if (!from || from <= moved.check_in) {
            Layout.showNotification(tf('timeline_move_bad_from', 'Дата переезда — после дня заезда'), 'error');
            return;
        }
        if (!until || until <= from) {
            Layout.showNotification(tf('timeline_checkout_before_checkin', 'Выезд не может быть раньше заезда'), 'error');
            return;
        }
        const room = (Cache.get?.('buildings_with_rooms') || []).flatMap(b => b.rooms || []).find(r => r.id === newRoomId);
        const q = tf('timeline_move_confirm', 'Переезд с {date} в №{room} до {until}: до этой даты — прежний номер, с неё — новый. Выписки в Form III не будет. Переселить?')
            .replace('{date}', DateUtils.formatShort(from)).replace('{room}', room?.number || '')
            .replace('{until}', DateUtils.formatShort(until));
        if (!confirm(q)) return;
        const keep = document.querySelector('input[name="movePrice"]:checked')?.value !== 'new';
        const { error: mErr } = await Layout.db.rpc('resident_move_room', {
            p_resident: currentResident.id, p_room: newRoomId, p_from: from, p_until: until, p_keep_price: keep });
        if (mErr) { Layout.handleError(mErr, tf('timeline_resettle', 'Переселить')); return; }
        document.getElementById('residentModal').close();
        await loadTimelineData();
        renderTable();
        loadStayAlerts();
        return;
    }

    const { error } = await Layout.db
        .from('residents')
        .update({ room_id: newRoomId, has_housing: true })
        .in('id', [currentResident.id, ...(moveWithRoom ? moveMates : [])]);

    if (error) {
        alert(Layout.t('error') + ': ' + error.message);
        return;
    }

    document.getElementById('residentModal').close();
    await loadTimelineData();
    renderTable();
    loadStayAlerts();
}

// === Модалка управления уборкой ===
let currentCleaning = null;

function openCleaningModal(cleaningId) {
    const cleaningData = cleaningsMap.get(cleaningId);
    if (!cleaningData) {
        console.error('Cleaning not found:', cleaningId);
        return;
    }

    currentCleaning = cleaningData;
    const raw = cleaningData.rawData;

    // Локация
    document.getElementById('cleaningModalLocation').textContent =
        `${cleaningData.buildingName} → ${t('timeline_room')} ${cleaningData.roomName}`;

    // Даты
    document.getElementById('cleaningStartDate').value = raw.start_date;
    document.getElementById('cleaningEndDate').value = raw.end_date;

    // Показываем/скрываем элементы в зависимости от статуса и прав
    const isCompleted = cleaningData.isCompleted;
    const canManageCleaning = window.hasPermission?.('manage_cleaning') ?? false;
    document.getElementById('cleaningCompletedStatus').classList.toggle('hidden', !isCompleted);
    // Скрываем действия если нет прав или уборка уже выполнена
    document.getElementById('cleaningActions').classList.toggle('hidden', isCompleted || !canManageCleaning);

    document.getElementById('cleaningModal').showModal();
}

// Уборка выполнена — помечаем как выполненную (перекрашивается в зелёный)
async function completeCleaning() {
    if (!currentCleaning) return;
    if (!window.hasPermission?.('manage_cleaning')) return;

    // Для автоуборки — ставим флаг cleaning_done в residents
    if (currentCleaning.isAuto || currentCleaning.isAutoCleaning) {
        const { error } = await Layout.db
            .from('residents')
            .update({ cleaning_done: true })
            .eq('id', currentCleaning.residentId);

        if (error) {
            alert(Layout.t('error') + ': ' + error.message);
            return;
        }

        document.getElementById('cleaningModal').close();
        await loadTimelineData();
        renderTable();
        loadStayAlerts();
        return;
    }

    // Для ручной уборки — помечаем как выполненную
    const { error } = await Layout.db
        .from('room_cleanings')
        .update({ completed: true, completed_at: new Date().toISOString() })
        .eq('id', currentCleaning.cleaningId);

    if (error) {
        alert(Layout.t('error') + ': ' + error.message);
        return;
    }

    document.getElementById('cleaningModal').close();
    await loadTimelineData();
    renderTable();
    loadStayAlerts();
}

// Продлить уборку — обновляем дату окончания (ручная) или создаём новую запись (авто)
async function extendCleaning() {
    if (!currentCleaning) return;
    if (!window.hasPermission?.('manage_cleaning')) return;

    const newEndDate = document.getElementById('cleaningEndDate').value;
    if (!newEndDate) {
        alert(Layout.t('select_new_checkout_date'));
        return;
    }

    const raw = currentCleaning.rawData;

    // Для автоуборки — создаём новую запись в room_cleanings
    if (currentCleaning.isAuto || currentCleaning.isAutoCleaning) {
        const { error } = await Layout.db
            .from('room_cleanings')
            .insert({
                room_id: raw.room_id,
                start_date: raw.start_date,
                end_date: newEndDate
            });

        if (error) {
            alert(Layout.t('error') + ': ' + error.message);
            return;
        }
    } else {
        // Для ручной уборки — обновляем существующую запись
        const { error } = await Layout.db
            .from('room_cleanings')
            .update({ end_date: newEndDate })
            .eq('id', currentCleaning.cleaningId);

        if (error) {
            alert(Layout.t('error') + ': ' + error.message);
            return;
        }
    }

    document.getElementById('cleaningModal').close();
    await loadTimelineData();
    renderTable();
    loadStayAlerts();
}

// Удалить уборку (скрыть совсем, в отличие от "Выполнена" которая делает зелёной)
async function deleteCleaning() {
    if (!currentCleaning) return;
    if (!window.hasPermission?.('manage_cleaning')) return;

    // Для автоуборки — помечаем как пропущенную (скрываем)
    if (currentCleaning.isAuto || currentCleaning.isAutoCleaning) {
        const { error } = await Layout.db
            .from('residents')
            .update({ cleaning_skipped: true })
            .eq('id', currentCleaning.residentId);

        if (error) {
            alert(Layout.t('error') + ': ' + error.message);
            return;
        }

        document.getElementById('cleaningModal').close();
        await loadTimelineData();
        renderTable();
        loadStayAlerts();
        return;
    }

    // Смена белья по графику: помечаем «не нужно», иначе график поставит её снова (мигр. 980)
    const { data: поГрафику, error: ошибкаГрафика } = await Layout.db
        .from('room_cleanings')
        .update({ completed: true, skipped: true })
        .eq('id', currentCleaning.cleaningId)
        .not('auto_date', 'is', null)
        .select('id');

    // Для ручной уборки — удаляем из БД
    const { error } = ошибкаГрафика ? { error: ошибкаГрафика } : поГрафику.length ? {} : await Layout.db
        .from('room_cleanings')
        .delete()
        .eq('id', currentCleaning.cleaningId);

    if (error) {
        alert(Layout.t('error') + ': ' + error.message);
        return;
    }

    document.getElementById('cleaningModal').close();
    await loadTimelineData();
    renderTable();
    loadStayAlerts();
}

// Превратить бронирование в заселение
async function convertToCheckin() {
    if (!currentResident) return;
    if (!canEditTimeline()) return;

    const res = currentResident.rawData;
    if (!roomCheckinGuard(res.room_id)) return;

    // Если это бронирование с уже привязанным человеком (status='booked') —
    // просто меняем статус на confirmed без открытия формы
    // Человек в броне уже назван — заселение сводится к отметке о приезде,
    // переспрашивать имя незачем.
    // Мероприятие «без списка имён» (853, ВГ 04.12): место заселяется без имени — тоже отметка
    const noNames = !!allRetreats.find(r => r.id === res.retreat_id)?.no_names;
    if (!res.arrived_at && (res.vaishnava_id || res.guest_name || noNames)) {
        // Приехали вместе (ВГ 04.12): соседи по номеру и группа с тем же заездом — одним нажатием
        arrivalMatesList = arrivalMates(res);
        if (arrivalMatesList.length) { showArrivalScreen(res); return; }
        // Даты — как в шахматке (ВГ 29.10): приехал позже — правят через «Даты»
        const update = { status: 'confirmed', arrived_at: new Date().toISOString() };
        const { error } = await Layout.db
            .from('residents')
            .update(update)
            .eq('id', currentResident.id);

        if (error) {
            alert(Layout.t('error') + ': ' + error.message);
            return;
        }

        document.getElementById('residentModal').close();
        await loadTimelineData();
        renderTable();
        loadStayAlerts();
        return;
    }

    // Закрываем модалку резидента
    document.getElementById('residentModal').close();

    // Открываем модалку заселения с предзаполненными данными
    modalContext = {
        roomId: res.room_id,
        residentId: currentResident.id,
        residentRes: res,
        isConversion: true,
        bookingRetreatId: res.retreat_id || null
    };

    // Показываем форму заселения
    document.getElementById('actionScreen').classList.add('hidden');
    document.getElementById('checkinScreen').classList.remove('hidden');
    document.getElementById('bookingScreen').classList.add('hidden');

    // Источник виден в форме (ТЗ 01.10, п. 8): «Заселение по брони: Группа …»
    const bookingName = res.bookings?.name || res.bookings?.contact_name;
    document.getElementById('checkinLocation').textContent =
        document.getElementById('residentModalLocation').textContent
        + (bookingName ? ` · ${tf('timeline_checkin_by_booking', 'Заселение по брони')}: ${bookingName}` : '');
    document.getElementById('checkinDateIn').value = res.check_in;
    document.getElementById('checkinDateOut').value = res.check_out || '';

    // Сбрасываем форму
    document.getElementById('checkinForm').reset();
    delete document.querySelector('#checkinForm [data-prasad-meals]').dataset.byGroup;
    // Даты — как в шахматке (ВГ 29.10); в форме видны и правятся
    document.getElementById('checkinDateIn').value = res.check_in;
    document.getElementById('checkinDateOut').value = res.check_out || '';

    // Время и примечание поварам — как в брони (670)
    ArrivalTime.fromPlace(document.getElementById('checkinArrivalTime'), document.getElementById('checkinDepartureTime'), res);
    document.querySelector('#checkinForm [name="kitchen_note"]').value = res.kitchen_note || '';
    document.querySelector('#checkinForm [name="next_destination"]').value = res.next_destination || '';
    // Питание перенеслось с брони: если при бронировании завтрак сняли,
    // заселение не должно втихую вернуть его обратно.
    document.querySelector('#checkinForm [name="breakfast"]').checked = res.breakfast !== false;
    document.querySelector('#checkinForm [name="lunch"]').checked = res.lunch !== false;

    clearVaishnavSelection();
    // Ретрит, категория и примечание — с брони (ТЗ 01.10, п. 8). Ставим после сброса
    // выбора вайшнава: тот пересчитывал ретрит и стирал ретрит брони — отсюда путаница.
    // «Выбран вручную», чтобы подсказка по регистрации его не перебила; поля правятся.
    const retreatSel = document.getElementById('checkinRetreat');
    fillRetreatSelect(res.retreat_id || '');
    if (res.retreat_id) retreatSel.dataset.touched = '1';
    else delete retreatSel.dataset.touched;
    const catSel = document.getElementById('checkinCategory');
    if (res.category_id && catSel?.querySelector(`option[value="${res.category_id}"]`)) catSel.value = res.category_id;
    resetCheckinPeople(false);
    toggleCheckinDept();
    document.getElementById('checkinDepartment').value = res.department_id || '';
    document.getElementById('checkinService').value = res.vaishnavas?.service || '';
    const notes = res.notes || res.bookings?.notes;
    if (notes) document.querySelector('#checkinForm [name="notes"]').value = notes;
    const hint = document.getElementById('checkinRetreatHint');
    if (hint && res.retreat_id) hint.textContent = tf('timeline_retreat_from_booking', 'из брони');
    setWholeRoomRow('checkin', !!res.whole_room);

    document.getElementById('actionModal').showModal();
}

// ==================== ПОИСК ПО ШАХМАТКЕ ====================

// Текущий запрос поиска
let _searchQuery = '';
// Найденные полосы (по одной на человека), текущая позиция и её человек — для стрелок ↑↓
let _searchMatches = [];
let _searchIndex = 0;
let _searchCurrentId = null;
// Ищем по имени и по департаменту: «кухня» подсветит всех, кто едет в Кухню, и покажет их число
const guestMatchesSearch = guest => `${guest.name} ${guest.dept || ''} ${payGroups.get(guest.rawData?.id)?.name || ''}`.toLowerCase().includes(_searchQuery);

function onTimelineSearch(query) {
    _searchQuery = query.trim().toLowerCase();
    if (_searchQuery.length < 2) {
        clearTimelineSearch();
        return;
    }

    // Собираем ID совпавших гостей
    const matchedIds = new Set();
    for (const [id, guest] of guestsMap) {
        if (guestMatchesSearch(guest)) {
            matchedIds.add(id);
        }
    }

    // Разворачиваем свёрнутые здания/комнаты, если в них есть совпадения
    let needRerender = false;
    for (const id of matchedIds) {
        const guest = guestsMap.get(id);
        if (!guest?.rawData?.room_id) continue;
        const roomId = guest.rawData.room_id;

        // Ищем building по room_id
        for (const building of timelineData.buildings) {
            const room = building.rooms.find(r => r.id === roomId);
            if (room) {
                if (collapsedBuildings.has(building.id)) {
                    collapsedBuildings.delete(building.id);
                    needRerender = true;
                }
                if (collapsedRooms.has(room.id)) {
                    collapsedRooms.delete(room.id);
                    needRerender = true;
                }
                break;
            }
        }
    }

    if (needRerender) renderTable(); // подсветит без прокрутки
    applySearchHighlight({ reset: true });
}

function applySearchHighlight(opts = {}) {
    if (!_searchQuery || _searchQuery.length < 2) return;

    const matchedIds = new Set();
    for (const [id, guest] of guestsMap) {
        if (guestMatchesSearch(guest)) {
            matchedIds.add(id);
        }
    }

    // Совпадения — по одной полосе на человека, в порядке сверху вниз (как в таблице)
    const seen = new Set();
    _searchMatches = [];
    document.querySelectorAll('.guest-bar').forEach(bar => {
        const id = bar.dataset.id;
        if (matchedIds.has(id)) {
            bar.classList.add('search-highlight');
            bar.classList.remove('search-dim', 'search-current');
            if (!seen.has(id)) { seen.add(id); _searchMatches.push(bar); }
        } else {
            bar.classList.add('search-dim');
            bar.classList.remove('search-highlight', 'search-current');
        }
    });

    // После перерисовки остаёмся на том же человеке, при новом запросе — на первом
    if (opts.reset) {
        _searchIndex = 0;
    } else if (_searchCurrentId) {
        const i = _searchMatches.findIndex(b => b.dataset.id === _searchCurrentId);
        _searchIndex = i >= 0 ? i : 0;
    }
    if (_searchIndex >= _searchMatches.length) _searchIndex = 0;

    showSearchMatch(opts.reset);
}

// Показать текущее совпадение: счётчик «2 / 6», рамка, прокрутка только таблицы
function showSearchMatch(scroll) {
    const countEl = document.getElementById('searchCount');
    const navEl = document.getElementById('searchNav');
    const total = _searchMatches.length;
    if (countEl) {
        countEl.textContent = total ? `${_searchIndex + 1} / ${total}` : '0';
        countEl.classList.remove('hidden');
    }
    if (navEl) navEl.classList.toggle('hidden', total < 2);

    document.querySelectorAll('.guest-bar.search-current').forEach(b => b.classList.remove('search-current'));
    const bar = _searchMatches[_searchIndex];
    _searchCurrentId = bar?.dataset.id || null;
    if (!bar) return;
    bar.classList.add('search-current');
    if (scroll) scrollToSearchBar(bar);
}

// Прокручиваем только контейнер шахматки: страница и строка поиска стоят на месте.
// По горизонтали — к началу полосы (а не к её середине), справа от закреплённой колонки.
function scrollToSearchBar(bar) {
    const container = document.getElementById('tableContainer');
    if (!container) return;
    // Найденный — в скрытой внешней гостинице: показать её строки, прокрутка приведёт к его датам
    const temp = bar.closest('tr')?.dataset.tempBuilding;
    if (temp) container.querySelectorAll(`tr[data-temp-building="${temp}"]`).forEach(tr => tr.classList.remove('temp-out'));
    const c = container.getBoundingClientRect();
    const b = bar.getBoundingClientRect();
    const stickyW = container.querySelector('thead th.sticky-col')?.offsetWidth || 0;
    const headH = container.querySelector('thead')?.offsetHeight || 0;
    const top = container.scrollTop + (b.top - c.top) - headH - (c.height - headH - b.height) / 2;
    const left = container.scrollLeft + (b.left - c.left) - stickyW - 40;
    container.scrollTo({ top: Math.max(0, top), left: Math.max(0, left), behavior: temp ? 'instant' : 'smooth' });
}

function stepTimelineSearch(dir) {
    const total = _searchMatches.length;
    if (!total) return;
    _searchIndex = (_searchIndex + dir + total) % total;
    showSearchMatch(true);
}

function onTimelineSearchKey(ev) {
    if (ev.key === 'Enter' || ev.key === 'ArrowDown') {
        ev.preventDefault();
        stepTimelineSearch(ev.shiftKey || ev.key === 'ArrowUp' ? -1 : 1);
    } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        stepTimelineSearch(-1);
    } else if (ev.key === 'Escape') {
        ev.target.value = '';
        clearTimelineSearch();
    }
}

function clearTimelineSearch() {
    _searchQuery = '';
    _searchMatches = [];
    _searchIndex = 0;
    _searchCurrentId = null;
    document.querySelectorAll('.guest-bar.search-highlight, .guest-bar.search-dim, .guest-bar.search-current').forEach(bar => {
        bar.classList.remove('search-highlight', 'search-dim', 'search-current');
    });
    const countEl = document.getElementById('searchCount');
    if (countEl) countEl.classList.add('hidden');
    document.getElementById('searchNav')?.classList.add('hidden');
}

// Рендер таблицы
// Рендер полосы ретритов (отдельно от таблицы)
function renderRetreats() {
    const container = document.getElementById('retreatsScroll');
    if (!container) return;

    let html = '';

    // Половинки дней (как в таблице — 2 на день)
    for (let day = 0; day < DAYS_TO_SHOW; day++) {
        html += '<div class="retreat-half day-start"></div>';
        html += '<div class="retreat-half"></div>';
    }

    // Плашки ретритов (ВГ 08.10): цвет — из настроек ретрита, без цвета — прежний зелёный.
    // Ретрит, который ни с кем не пересекается, — во всю высоту. Пересекающиеся — каждый
    // одной сплошной полосой на своей дорожке, дорожки делят высоту поровну.
    const BAND_HEIGHT = 34;
    const sorted = [...timelineData.retreats].sort((a, b) => a.startDay - b.startDay || b.endDay - a.endDay);
    const laneEnds = [];       // последний занятый день каждой дорожки
    let cluster = [], clusterEnd = -1;
    const closeCluster = () => {
        const lanes = Math.max(...cluster.map(r => r.lane)) + 1;
        cluster.forEach(r => { r.lanes = lanes; });
        cluster = []; laneEnds.length = 0;
    };
    sorted.forEach(r => {
        if (cluster.length && r.startDay > clusterEnd) closeCluster();
        let lane = laneEnds.findIndex(end => end < r.startDay);
        if (lane === -1) { lane = laneEnds.length; laneEnds.push(r.endDay); } else laneEnds[lane] = r.endDay;
        r.lane = lane;
        cluster.push(r);
        clusterEnd = Math.max(clusterEnd, r.endDay);
    });
    if (cluster.length) closeCluster();
    sorted.forEach(r => {
        // Позиция: каждая половина = 24px + 1px border, первая половина ещё +2px border-left
        // Упрощённо: startDay * (24+1+24+1) + 2 для border-left
        const left = r.startDay * CELL_WIDTH * 2 + 2; // +2 для первой границы
        const spanDays = r.endDay - r.startDay + 1;
        const width = spanDays * CELL_WIDTH * 2 - 4;
        const h = Math.floor(BAND_HEIGHT / r.lanes);
        const gap = r.lanes > 1 ? 1 : 0;
        const font = r.lanes > 1 ? 'font-size: 12px;' : '';
        const bg = r.planStatus ? '' : `background: ${Utils.safeColor(r.color, '#10b981')};`;
        const planCls = r.planStatus ? ` retreat-chip-${r.planStatus}` : '';
        html += `<div class="retreat-chip${planCls}" title="${e(r.name)} · ${e(r.dates)}" style="left: ${left}px; width: ${width}px; top: ${r.lane * h}px; height: ${h - gap}px; line-height: ${h - gap}px; ${font} ${bg}">${e(r.name)}</div>`;
    });

    // Названия месяцев на первых числах
    const monthNamesArr = DateUtils.monthNames[Layout.currentLang] || DateUtils.monthNames.ru;
    for (let day = 0; day < DAYS_TO_SHOW; day++) {
        const date = getDateForDay(day);
        if (date.getDate() === 1) {
            const left = day * CELL_WIDTH * 2 + 2;
            html += `<div class="month-label" style="left: ${left}px;">${monthNamesArr[date.getMonth()].toUpperCase()}</div>`;
        }
    }

    container.innerHTML = html;
}

// Синхронизация скролла ретритов с таблицей
function syncScroll() {
    const tableContainer = document.getElementById('tableContainer');
    const retreatsScroll = document.getElementById('retreatsScroll');
    if (!tableContainer || !retreatsScroll) return;

    tableContainer.addEventListener('scroll', () => {
        retreatsScroll.style.transform = `translateX(-${tableContainer.scrollLeft}px)`;
        updateTempBuildings();
    });
}

// Внешняя гостиница видна, только пока на экране есть даты, когда в ней кто-то живёт или забронирован
// (ВГ 24.12): загружено 3 месяца вперёд, и мартовские брони держали её строки пустыми уже в декабре.
// Долистали до этих дат — строки появляются
function updateTempBuildings() {
    const box = document.getElementById('tableContainer');
    if (!box?.clientWidth) return;
    const label = box.querySelector('thead th.sticky-col')?.offsetWidth || 0;
    const day = box.querySelector('.row-dates th.day-start')?.offsetWidth || CELL_WIDTH * 2;
    const from = box.scrollLeft / day, to = (box.scrollLeft + box.clientWidth - label) / day;
    timelineData.buildings.filter(b => b.isTemporary).forEach(b => {
        const busy = b.rooms.some(r => r.beds.some(bed => bed.guests.some(g =>
            !g.isCleaning && g.startDay < to && g.endDay + 1 > from)));
        box.querySelectorAll(`tr[data-temp-building="${b.id}"]`).forEach(tr => tr.classList.toggle('temp-out', !busy));
    });
}

function renderTable() {
    const table = document.getElementById('timelineTable');
    // Мероприятие с «Доп. кроватями» (854), идущее в видимом периоде и не закончившееся
    const visFrom = formatDateYMD(getDateForDay(Math.max(0, TODAY_INDEX)));
    const visTo = formatDateYMD(getDateForDay(DAYS_TO_SHOW - 1));
    extraBedRetreat = allRetreats.find(r => r.extra_beds && r.end_date >= visFrom && r.start_date <= visTo) || null;

    let html = '<thead>';

    // Строка с числами
    html += `<tr class="row-dates"><th class="sticky-col">
        <div class="flex gap-1">
            <button class="btn btn-xs btn-ghost opacity-60 hover:opacity-100" data-action="collapse-all-buildings" title="${t('timeline_collapse_all')}">
                <svg xmlns="http://www.w3.org/2000/svg" class="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M20 9H4m16 6H4" /></svg>
            </button>
            <button class="btn btn-xs btn-ghost opacity-60 hover:opacity-100" data-action="collapse-all-rooms" title="${t('timeline_collapse_rooms')}">
                <svg xmlns="http://www.w3.org/2000/svg" class="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M20 12H4" /></svg>
            </button>
            <button class="btn btn-xs btn-ghost opacity-60 hover:opacity-100" data-action="expand-all" title="${t('timeline_expand_all')}">
                <svg xmlns="http://www.w3.org/2000/svg" class="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4" /></svg>
            </button>
        </div>
    </th>`;
    for (let day = 0; day < DAYS_TO_SHOW; day++) {
        const date = getDateForDay(day);
        const weekend = isWeekend(day) ? 'weekend' : '';
        const today = day === TODAY_INDEX ? 'today' : '';
        const ekadashi = isEkadashi(day) ? 'ekadashi' : '';
        html += `<th colspan="2" class="day-start ${weekend} ${today} ${ekadashi}">${date.getDate()}</th>`;
    }
    html += '</tr>';

    // Строка с днями недели
    html += '<tr class="row-weekdays"><th class="sticky-col"></th>';
    for (let day = 0; day < DAYS_TO_SHOW; day++) {
        const weekend = isWeekend(day) ? 'weekend' : '';
        const today = day === TODAY_INDEX ? 'today' : '';
        const ekadashi = isEkadashi(day) ? 'ekadashi' : '';
        html += `<th colspan="2" class="day-start ${weekend} ${today} ${ekadashi}">${getWeekdayName(day)}</th>`;
    }
    html += '</tr>';

    html += '</thead><tbody>';

    // Калибровочная строка для фиксации ширины колонок
    html += '<tr class="row-calibration"><td class="sticky-col"></td>';
    for (let col = 0; col < DAYS_TO_SHOW * 2; col++) {
        html += '<td class="half-day"></td>';
    }
    html += '</tr>';

    // Здания
    timelineData.buildings.forEach(building => {
        const buildingStart = html.length;
        const buildingCollapsed = collapsedBuildings.has(building.id);
        const arrowClass = buildingCollapsed ? 'collapsed' : '';

        // Заголовок здания
        const tempBadge = building.isTemporary ? ' <span style="font-size: 10px; color: #d97706;">⏱</span>' : '';
        const tempClass = building.isTemporary ? ' temporary' : '';
        html += `<tr class="row-building${tempClass}">`;
        html += `<td class="sticky-col" data-action="toggle-building" data-id="${building.id}">`;
        html += `<span class="toggle-arrow ${arrowClass}">▼</span> ${building.name}${tempBadge}</td>`;
        for (let col = 0; col < DAYS_TO_SHOW * 2; col++) {
            const dayIndex = Math.floor(col / 2);
            const isFirstHalf = col % 2 === 0;
            const dayStart = isFirstHalf ? 'day-start' : '';

            // Для временных зданий закрашиваем ячейки вне периода аренды
            const isOutsideRental = внеАренды(building, dayIndex);

            if (isOutsideRental) {
                html += `<td class="${dayStart}" style="background: #d1d5db;"></td>`;
            } else {
                html += `<td class="${dayStart}"></td>`;
            }
        }
        html += '</tr>';

        // Номера (скрыты если здание свёрнуто)
        building.rooms.forEach(room => {
            const roomCollapsed = collapsedRooms.has(room.id);
            const roomArrowClass = roomCollapsed ? 'collapsed' : '';
            const hiddenClass = buildingCollapsed ? 'collapsed' : '';

            // Заголовок номера — показываем сводку по занятости
            const rst = roomStatusMap.get(room.id);
            const rStatus = rst?.status || 'active';
            const dirtyPlaces = room.beds.filter(b => b.dirty).length + (room.dirtyOrphans || 0);
            const stShown = rStatus === 'active' && dirtyPlaces ? 'dirty' : rStatus;
            html += `<tr class="row-room ${hiddenClass}">`;
            html += `<td class="sticky-col room-st-${stShown}" data-action="toggle-room" data-id="${room.id}" title="${e(roomStatusTitle(room.id, dirtyPlaces))}">`;
            html += `<span class="toggle-arrow ${roomArrowClass}">▼</span> ${t('timeline_room')} ${room.name}`;
            // Значок рядом с номером, справа кнопка «Действие», под номером — что с ним (ВГ 18.12)
            if (rst) html += ` <span class="room-st-mark room-st-${stShown}">${roomStatusIcon(stShown)}</span>`;
            if (rst && canEditTimeline())
                html += `<button type="button" class="room-st-action" data-action="room-status" data-room-id="${room.id}" title="${e(tf('timeline_room_status_change', 'Изменить статус'))}">${e(tf('timeline_room_action', 'Статус'))}</button>`;
            if (stShown !== 'active') html += `<div class="room-st-sub room-st-${stShown}">(${e(stShown === 'maintenance' ? RoomRepair.label(rst) : roomStatusLabel(stShown))})</div>`;
            // Мероприятие с «Доп. кроватями» в видимом периоде (854) — кнопка поставить её в номер
            // У номера «2+1» своя доп. кровать — временная не нужна
            if (extraBedRetreat && !room.beds.some(b => b.isTempExtra || b.isExtra) && canEditTimeline())
                html += ` <button type="button" class="btn btn-ghost btn-xs px-1 h-auto min-h-0 font-normal opacity-70" data-action="add-extra-bed" data-room-id="${room.id}" data-building-name="${e(building.name)}" data-room-name="${e(room.name)}" title="${e(tf('timeline_add_extra_bed', '+ доп. кровать'))}">${e(tf('timeline_add_extra_bed_short', '+ доп.'))}</button>`;
            html += `</td>`;

            // Вычисляем сегменты занятости только для свёрнутых номеров
            let segments = [];
            let totalBeds = room.beds.length;

            if (roomCollapsed) {
                const allGuests = room.beds.flatMap(bed =>
                    bed.guests.filter(g => !g.isCleaning)
                );

                let currentSegment = null;

                for (let col = 0; col < DAYS_TO_SHOW * 2; col++) {
                    const occupying = allGuests.filter(g => {
                        const gStart = g.startDay * 2 + g.startHalf;
                        const gEnd = g.endDay * 2 + g.endHalf;
                        return col >= gStart && col <= gEnd;
                    });

                    const occupiedCount = occupying.length;
                    const ids = occupying.map(g => g.id).sort().join(',');

                    if (currentSegment && currentSegment.ids === ids) {
                        currentSegment.endCol = col;
                    } else {
                        if (currentSegment && currentSegment.count > 0) {
                            segments.push(currentSegment);
                        }
                        if (occupiedCount > 0) {
                            currentSegment = {
                                startCol: col,
                                endCol: col,
                                count: occupiedCount,
                                ids: ids,
                                guests: occupying
                            };
                        } else {
                            currentSegment = null;
                        }
                    }
                }
                if (currentSegment && currentSegment.count > 0) {
                    segments.push(currentSegment);
                }
            }

            // Рендерим ячейки строки номера
            for (let col = 0; col < DAYS_TO_SHOW * 2; col++) {
                const dayIndex = Math.floor(col / 2);
                const halfIndex = col % 2;
                const isFirstHalf = halfIndex === 0;
                const dayStart = isFirstHalf ? 'day-start' : '';

                // Вне периода аренды — серым, но не запрещено: ранний заезд и
                // поздний выезд во внешнее здание бывают (ВГ 19.10)
                const isOutsideRental = внеАренды(building, dayIndex);

                html += `<td class="${dayStart}"${isOutsideRental ? ' style="background: #e5e7eb;"' : ''}>`;

                // Показываем сводку только когда номер свёрнут
                if (roomCollapsed) {
                    const segment = segments.find(s => s.startCol === col);
                    if (segment) {
                        const spanCells = segment.endCol - segment.startCol + 1;
                        const width = spanCells * CELL_WIDTH - 2;

                        const firstGuest = segment.guests[0];
                        const bgColor = firstGuest?.color || '#3b82f6';
                        const isBooking = segment.guests.some(g => g.isBooking);
                        const isCheckedOut = segment.guests.some(g => g.isCheckedOut);
                        const isPartial = segment.count < totalBeds;

                        let label = '';
                        if (totalBeds === 1) {
                            // Одноместный номер — показываем имя
                            label = firstGuest.name;
                        } else {
                            // Многоместный номер — всегда показываем дробь
                            label = `<span class="fraction">${segment.count}/${totalBeds}</span>`;
                        }

                        const bookingClass = isBooking ? 'booking' : '';
                        const checkedOutClass = isCheckedOut ? ' checked-out' : '';
                        const style = isBooking
                            ? `width: ${width}px; --bar-color: ${bgColor}; border-color: ${bgColor};`
                            : `width: ${width}px; background: ${bgColor};`;

                        html += `<div class="room-summary-bar ${bookingClass}${checkedOutClass}" style="${style}">${label}</div>`;
                    }
                }

                // Рендерим уборки на строке номера (всегда, независимо от сворачивания)
                const cleaning = (room.cleanings || []).find(c =>
                    c.startDay === dayIndex && c.startHalf === halfIndex
                );
                if (cleaning) {
                    const startCol = cleaning.startDay * 2 + cleaning.startHalf;
                    const endCol = cleaning.endDay * 2 + cleaning.endHalf;
                    const spanCells = Math.max(1, endCol - startCol + 1);
                    const width = spanCells * CELL_WIDTH - 2;
                    const completedClass = cleaning.isCompleted ? ' completed' : '';
                    const typeClass = cleaning.type === 'linen' ? ' linen' : '';
                    html += `<div class="cleaning-bar clickable${completedClass}${typeClass}" style="width: ${width}px;" data-action="open-cleaning-modal" data-id="${cleaning.cleaningId}">${cleaning.name}</div>`;
                }

                html += '</td>';
            }
            html += '</tr>';

            // Места (скрыты если здание или номер свёрнуты)
            const bedsHiddenClass = (buildingCollapsed || roomCollapsed) ? 'collapsed' : '';

            room.beds.forEach(bed => {
                const bedLabel = bed.isExtra ? e(tf('timeline_extra_bed', 'Доп. кровать'))
                    : bed.name ? `${t('timeline_bed')} ${bed.name}` : '';
                // Ремонт/консервация/«не убран» номера — и на местах; место после выезда — только своё
                const bedSt = rStatus !== 'active' ? rStatus : bed.dirty ? 'dirty' : '';
                const bedDirtyAct = bed.dirty && rStatus !== 'maintenance' && rStatus !== 'mothballed' && canEditTimeline()
                    ? ` data-action="place-cleaned" data-room-id="${room.id}" data-res-ids="${(bed.dirtyIds || []).join(',')}" data-bed-label="${e(bed.isExtra ? tf('timeline_extra_bed', 'Доп. кровать') : (bed.name || '1'))}"` : '';
                const bedTitle = bed.dirty ? ` title="${e(tf('timeline_place_dirty', 'Место не убрано после выезда'))}"` : '';
                html += `<tr class="row-bed${bed.isExtra ? ' row-extra-bed' : ''} ${bedsHiddenClass}"><td class="sticky-col${bedSt ? ' room-st-' + bedSt : ''}${bedDirtyAct ? ' clickable' : ''}"${bedDirtyAct}${bedTitle}>${bedLabel}${bed.dirty ? ' ' + roomStatusIcon('dirty', 12) : ''}</td>`;

                // Всегда рендерим все ячейки (DAYS_TO_SHOW * 2)
                for (let col = 0; col < DAYS_TO_SHOW * 2; col++) {
                    const dayIndex = Math.floor(col / 2);
                    const halfIndex = col % 2;
                    const isFirstHalf = halfIndex === 0;
                    const dayStart = isFirstHalf ? 'day-start' : '';
                    const weekend = isWeekend(dayIndex) ? 'weekend' : '';
                    const today = dayIndex === TODAY_INDEX ? 'today' : '';
                    const ekadashi = isEkadashi(dayIndex) ? 'ekadashi' : '';

                    // Вне периода аренды — серым, но заселить можно (ранний заезд, поздний выезд)
                    const isOutsideRental = внеАренды(building, dayIndex);

                    // Проверяем есть ли гость начинающийся здесь
                    const guest = bed.guests.find(g =>
                        g.startDay === dayIndex && g.startHalf === halfIndex
                    );

                    // Экранируем кавычки в именах
                    const bName = building.name.replace(/'/g, "\\'");
                    const rName = room.name.replace(/'/g, "\\'");
                    const bedName = bed.name.replace(/'/g, "\\'");

                    html += `<td class="half-day clickable ${dayStart} ${weekend} ${today} ${ekadashi}"${isOutsideRental ? ' style="background: #e5e7eb;"' : ''} data-action="open-action-modal" data-day-index="${dayIndex}" data-room-id="${room.id}" data-building-name="${bName}" data-room-name="${rName}" data-bed-name="${bedName}" data-half-index="${halfIndex}"${bed.isTempExtra ? ' data-extra-bed="1"' : ''}>`;

                    // Место закрыто «номером целиком» соседа — штриховка с подписью, клик не открывает бронь
                    if (guest?.isWholeShadow) {
                        const width = Math.max(1, guest.endDay * 2 + guest.endHalf - (guest.startDay * 2 + guest.startHalf) + 1) * CELL_WIDTH - 2;
                        const wholeLabel = tf('timeline_whole_room_short', 'номер целиком');
                        html += `<div class="guest-bar whole-room-shadow" data-action="noop" title="${e(guest.name)} · ${e(wholeLabel)}" style="width: ${width}px; background: repeating-linear-gradient(45deg, #e5e7eb 0 6px, #f3f4f6 6px 12px); border-color: ${guest.color || '#9ca3af'}; color: #374151; cursor: default;">${e(wholeLabel)}</div>`;
                    } else
                    // Если здесь начинается гость — добавляем плашку
                    // (уборки теперь рендерятся на строке номера, не на строке места)
                    if (guest && !guest.isCleaning) {
                        const startCol = guest.startDay * 2 + guest.startHalf;
                        const endCol = guest.endDay * 2 + guest.endHalf;
                        const spanCells = Math.max(1, endCol - startCol + 1);
                        const baseWidth = spanCells * CELL_WIDTH - 2; // минус отступы
                        const checkedOutClass = guest.isCheckedOut ? ' checked-out' : '';

                        const debtClass = (guest.hasDebt ? ' has-debt' : '') + (guest.isDealCancelled ? ' deal-cancelled' : '');
                        const cancelRaw = t('timeline_deal_cancelled');
                        const cancelHtml = guest.isDealCancelled
                            ? `<span class="cancel-badge" title="${e(t('timeline_deal_cancelled_hint') === 'timeline_deal_cancelled_hint' ? 'Сделка в CRM отменена — освободите место' : t('timeline_deal_cancelled_hint'))}">${e(cancelRaw === 'timeline_deal_cancelled' ? 'Отмена' : cancelRaw)}</span>`
                            : '';
                        const selfLabelRaw = t('timeline_self_guest');
                        const selfLabel = selfLabelRaw === 'timeline_self_guest' ? 'Гость без события — приехал не на ретрит и не на мероприятие' : selfLabelRaw;
                        // Место после «$» и «◆» — там же, где буквы ретрита: у гостя без ретрита вместо них человечек
                        const selfHtml = guest.isSelf
                            ? payGroupMark(guest.rawData) || `<span class="self-mark" title="${Layout.escapeHtml(selfLabel)}">${SELF_ICON}</span>`
                            : '';
                        // Значок «$»: красный — участник должен, зелёный — должны мы.
                        // Клик ведёт в финансы участника (суммы шахматке недоступны)
                        const debtDot = balanceBadge(guest.rawData, guest.hasDebt, guest.hasCredit);
                        // Бытовые потребности — не финансовый маркер: ромбик с подсказкой (ТЗ 2.3)
                        const needsDot = guest.specialNeeds ? `<span class="needs-dot" title="${Layout.escapeHtml(guest.specialNeeds)}">◆</span>` : '';
                        const tagHtml = guest.retreatTag
                            ? `<span class="retreat-tag" title="${Layout.escapeHtml(guest.retreatTag.name)}">${Layout.escapeHtml(guest.retreatTag.tag)}</span>`
                            : '';
                        // «Имя · Кухня» и значок примечания с текстом в подсказке
                        // Продолжение «гостем» (844): вместо имени — «сам с 01.12», имя на первой части
                        // Ранний приезд (883): продолжение — место группы, подпись «Свадьба с 10.12»
                        const joinDate = guest.rawData.check_in.slice(8, 10) + '.' + guest.rawData.check_in.slice(5, 7);
                        const joinRetreat = guest.rawData.retreat_id && allRetreats.find(r => r.id === guest.rawData.retreat_id);
                        const selfFrom = !guest.joinLeft ? ''
                            : !joinRetreat
                                ? e(tf('timeline_self_from', 'сам с {date}').replace('{date}', joinDate))
                                // Буквы ретрита уже на полосе — повторять название незачем
                                : guest.retreatTag ? e(tf('timeline_from_date', 'с {date}').replace('{date}', joinDate))
                                : e(tf('timeline_group_from', '{name} с {date}')
                                    .replace('{name}', joinRetreat.short_name || Layout.getName(joinRetreat)).replace('{date}', joinDate));
                        const barLabel = (guest.joinLeft ? (guest.predHidden ? e(guest.name) + ' · ' : '') + selfFrom : e(guest.name))
                            + (guest.dept ? `<span class="opacity-80"> · ${e(guest.dept)}</span>` : '')
                            + (guest.rawData?.whole_room ? `<span class="opacity-80"> · ${e(tf('timeline_whole_room_short', 'номер целиком'))}</span>` : '')
                            + (guest.note ? NOTE_ICON : '');
                        const noteTitle = guest.note ? ` title="${e(guest.note)}"` : '';
                        const awayHtml = awayHatchHtml(guest.rawData, startCol, spanCells);
                        const joinCls = (guest.joinRight ? ' join-right' : '') + (guest.joinLeft ? ' join-left' : '');
                        const width = baseWidth + (guest.joinRight ? 1 : 0) + (guest.joinLeft ? 1 : 0);
                        if (guest.isBooking) {
                            // Бронирование — штриховка
                            const bgColor = guest.color || '#3b82f6';
                            html += `<div class="guest-bar booking${checkedOutClass}${debtClass}${joinCls}" style="width: ${width}px; --bar-color: ${bgColor}; border-color: ${bgColor};" data-action="open-resident-from-map" data-id="${guest.id}"${noteTitle}>${cancelHtml}${debtDot}${needsDot}${tagHtml}${selfHtml}${barLabel}${kidsBadge(guest.rawData)}${awayHtml}</div>`;
                        } else {
                            // Обычное заселение
                            const bgColor = guest.color || '#3b82f6';
                            const borderColor = guest.border || '#facc15';
                            html += `<div class="guest-bar${checkedOutClass}${debtClass}${joinCls}" style="width: ${width}px; background: ${bgColor}; border-color: ${borderColor};" data-action="open-resident-from-map" data-id="${guest.id}"${noteTitle}>${cancelHtml}${debtDot}${needsDot}${tagHtml}${selfHtml}${barLabel}${kidsBadge(guest.rawData)}${awayHtml}</div>`;
                        }
                    }

                    html += '</td>';
                }

                html += '</tr>';
            });
        });
        if (building.isTemporary) html = html.slice(0, buildingStart)
            + html.slice(buildingStart).replaceAll('<tr class="', `<tr data-temp-building="${building.id}" class="`);
    });

    // Разделитель «Самостоятельное проживание» на всю ширину: отделяет живущих в номерах
    // от живущих вне ашрама; надпись прилеплена слева и не уезжает при прокрутке вбок
    html += `<tr class="row-self-divider"><td colspan="${DAYS_TO_SHOW * 2 + 1}"><div class="self-divider-label">${e(tf('timeline_self_block', 'Самостоятельное проживание'))}</div></td></tr>`;
    html += SELF_BLOCKS.map(([kind]) => renderSelfGroupHtml(kind)).join('');

    html += '</tbody>';
    table.innerHTML = html;
    updateTempBuildings();

    // Повторно применить подсветку поиска после перерисовки
    if (_searchQuery) applySearchHighlight();

    // Полоса ретритов — отдельный div: левый отступ = фактической ширине колонки номеров,
    // иначе при широкой колонке плашки ретритов съезжают относительно дат
    const firstCol = table.querySelector('th.sticky-col');
    const label = document.querySelector('.retreats-label');
    if (firstCol && label) {
        const w = firstCol.getBoundingClientRect().width + 'px';
        label.style.width = w;
        label.style.minWidth = w;
    }
}

// Перезагрузка данных и рендеринг
async function reload() {
    Layout.showLoader();
    await Promise.all([
        loadTimelineData(),
        loadDictionaries()
    ]);
    renderRetreats();
    renderTable();
    syncScroll();
    renderMonthPicker();
    Layout.hideLoader();
}

// Выбор месяца: от года назад до двух лет вперёд от сегодняшнего дня; текущий месяц
// шахматки (baseDate) всегда есть в списке, даже если ушли за эти границы стрелками
function renderMonthPicker() {
    const sel = document.getElementById('monthPicker');
    if (!sel) return;
    const keyOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const now = new Date();
    const keys = new Map();
    for (let i = -12; i <= 24; i++) {
        const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
        keys.set(keyOf(d), d);
    }
    const current = new Date(baseDate.getFullYear(), baseDate.getMonth(), 1);
    keys.set(keyOf(current), current);
    const locale = Layout.currentLang === 'hi' ? 'hi-IN' : Layout.currentLang === 'en' ? 'en-US' : 'ru-RU';
    sel.innerHTML = [...keys.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, d]) => {
        const month = d.toLocaleDateString(locale, { month: 'short' }).replace('.', '');
        const label = `${month} ${d.getFullYear()}`;
        return `<option value="${key}" ${key === keyOf(current) ? 'selected' : ''}>${label.charAt(0).toUpperCase() + label.slice(1)}</option>`;
    }).join('');
}

function pickMonth(value) {
    const [y, m] = value.split('-').map(Number);
    baseDate = new Date(y, m - 1, 1);
    reload().then(() => {
        const tableContainer = document.getElementById('tableContainer');
        if (tableContainer) tableContainer.scrollLeft = 0;
    });
}

// Сдвиг на месяц вперёд или назад
function shiftMonth(direction) {
    baseDate.setMonth(baseDate.getMonth() + direction);
    reload();
}

// Сброс к сегодняшнему дню
async function resetToToday() {
    baseDate = new Date();
    baseDate.setHours(0, 0, 0, 0);
    baseDate.setDate(baseDate.getDate() - 2);

    await reload();

    // Сбросить скролл к началу ПОСЛЕ перерисовки
    setTimeout(() => {
        const tableContainer = document.getElementById('tableContainer');
        if (tableContainer) {
            tableContainer.scrollLeft = 0;
        }
    }, 100);
}

// Инициализация
// ==================== ДЕЛЕГИРОВАНИЕ КЛИКОВ ====================
function setupTimelineDelegation() {
    // Окно проживания: подсказка «вне дат ретрита»
    const info = document.getElementById('residentInfo');
    if (info && !info._delegated) {
        info._delegated = true;
        info.addEventListener('click', ev => {
            const el = ev.target.closest('[data-action]');
            if (!el) return;
            if (el.dataset.action === 'split-retreat') splitOffRetreat(el.dataset.side);
            if (el.dataset.action === 'move-next-retreat') moveToNextRetreat(el.dataset.id);
            if (el.dataset.action === 'dismiss-outside' && currentResident) {
                dismissOutside(currentResident.id);
                document.getElementById('outsideRetreatAlert')?.remove();
            }
            // Кнопка «Уезжает на время / Изменить» стоит в строке «Питание по дням», не в блоке действий
            if (el.dataset.action === 'meal-days') showMealDaysScreen();
            if (el.dataset.action === 'pay-join') joinPayGroup(el);
            if (el.dataset.action === 'pay-split') savePayGroup({ split: true }, el);
            if (el.dataset.action === 'pay-name') savePayGroup({ name: document.getElementById('payGroupName').value }, el);
        });
        info.addEventListener('change', ev => {
            if (ev.target.id === 'payGroupLead') savePayGroup({ payer_id: ev.target.value }, ev.target);
        });
    }
    // Делегирование для таблицы таймлайна
    const table = document.getElementById('timelineTable');
    if (table && !table._delegated) {
        table._delegated = true;
        table.addEventListener('click', ev => {
            const el = ev.target.closest('[data-action]');
            if (!el) return;
            ev.stopPropagation();
            const { action, id } = el.dataset;
            switch (action) {
                case 'toggle-building': toggleBuilding(id); break;
                case 'toggle-room': toggleRoom(id); break;
                case 'collapse-all-buildings': collapseAllBuildings(); break;
                case 'collapse-all-rooms': collapseAllRooms(); break;
                case 'expand-all': expandAll(); break;
                case 'open-action-modal':
                    openActionModal(
                        Number(el.dataset.dayIndex),
                        el.dataset.roomId,
                        el.dataset.buildingName,
                        el.dataset.roomName,
                        el.dataset.bedName,
                        Number(el.dataset.halfIndex),
                        el.dataset.extraBed === '1'
                    );
                    break;
                case 'room-status': openRoomStatusModal(el.dataset.roomId); break;
                case 'place-cleaned': markPlaceCleaned(el.dataset.roomId, el.dataset.resIds, el.dataset.bedLabel); break;
                case 'add-extra-bed': {
                    // С первого дня мероприятия в видимом периоде, но не раньше сегодня (854)
                    const r = extraBedRetreat;
                    const day = Math.max(TODAY_INDEX, dateToDayIndex(r.start_date), 0);
                    openActionModal(day, el.dataset.roomId, el.dataset.buildingName, el.dataset.roomName, '', 0, true);
                    break;
                }
                case 'open-resident-from-map': openResidentFromMap(id, ev); break;
                case 'add-self-stay': openSelfStayModal(el.dataset.kind); break;
                case 'open-self-stay': openSelfStay(id); break;
                case 'toggle-self-group':
                    if (expandedSelfGroups.has(id)) expandedSelfGroups.delete(id); else expandedSelfGroups.add(id);
                    renderTable();
                    break;
                case 'self-group-arrived': markSelfGroupArrived(id); break;
                case 'open-meal-group': openMealGroup(id, el, ev); break;
                case 'open-meal-group-day': openMealGroup(id, el, ev, el.dataset.d); break;
                case 'open-finance':
                    window.open(el.dataset.href || `../finance/participants.html?retreat=${el.dataset.retreat}&open=${el.dataset.person}`, '_blank');
                    break;
                case 'open-cleaning-modal': openCleaningModal(id); break;
            }
        });
    }

    // Делегирование для кнопок действий с резидентом
    const residentActions = document.getElementById('residentActions');
    if (residentActions && !residentActions._delegated) {
        residentActions._delegated = true;
        residentActions.addEventListener('click', ev => {
            const btn = ev.target.closest('[data-action]');
            if (!btn) return;
            switch (btn.dataset.action) {
                case 'convert-to-checkin': convertToCheckin(); break;
                case 'edit-booking': openBookingEdit(); break;
                case 'group-booking': openGroupBooking(btn.dataset.id); break;
                case 'show-move-screen': showMoveScreen('whole'); break;
                case 'show-resettle-screen': showMoveScreen('resettle'); break;
                case 'no-show': showNoShowScreen(); break;
                case 'past-stay-checkout': pastStayCheckout(); break;
                case 'checkout-resident': showCheckoutScreen(); break;
                case 'extend-guest': showExtendScreen(); break;
                case 'early-self': showEarlyScreen(); break;
                case 'show-edit-dates-screen': showEditDatesScreen(); break;
                case 'meal-days': showMealDaysScreen(); break;
                case 'delete-resident': deleteResident(); break;
                case 'undo-checkout': undoCheckout(); break;
                case 'undo-arrival': undoArrival(); break;
            }
        });
    }

    // Делегирование для списка комнат при перемещении
    const roomsList = document.getElementById('roomsList');
    if (roomsList && !roomsList._delegated) {
        roomsList._delegated = true;
        roomsList.addEventListener('click', ev => {
            const btn = ev.target.closest('[data-action="move-to-room"]');
            if (btn) moveToRoom(btn.dataset.id);
        });
    }
}

// Люди без номера (room_id пуст): живут вне территории, но записаны на ретрит
// или в группу и питаются с нами. Сетка их не рисует, поэтому показываем списком.
// Из CRM: менеджеры ставят в чеклисте сделки «Сам организует» (checklist_accommodation = 'self'),
// и отдельно в шахматку таких людей никто не заносит. Даты и питание — из регистрации на ретрит
// (приезд/отъезд, иначе даты ретрита). Кто уже есть в шахматке на эти даты (с номером или без), не дублируем.
const REG_STATUS_CATEGORY = {
    team: '10c4c929-6aaf-4b73-a15a-b7c5ab70f64b',
    guest: GUEST_CATEGORY_ID,
    volunteer: 'cdb7a43e-51a8-47cd-ac97-c6fdf4fccd5e',
    vip: 'ab57efc9-504a-4a31-93e6-6de8daa46bb7'
};

async function loadCrmSelfAccommodated() {
    const ids = periodRetreats.map(r => r.id);
    if (!ids.length) return [];
    const { data: deals, error } = await Layout.db.from('crm_v_deals_brief')
        .select('vaishnava_id, retreat_id')
        .eq('checklist_accommodation', 'self')
        .neq('status', 'cancelled')
        .in('retreat_id', ids);
    // У сделки три ссылки на vaishnavas (гость, менеджер, рекомендатель) — связь указана явно
    if (error) console.error('CRM self accommodation:', error);
    if (error || !deals?.length) return [];

    const vIds = [...new Set(deals.map(d => d.vaishnava_id).filter(Boolean))];
    // имена гостей — отдельным запросом: выжимка сделок связей не отдаёт
    const { data: гости } = await Layout.db.from('vaishnavas')
        .select('id, first_name, last_name, spiritual_name').in('id', vIds);
    const гостьПоId = Object.fromEntries((гости || []).map(v => [v.id, v]));
    deals.forEach(d => { d.vaishnavas = гостьПоId[d.vaishnava_id] || null; });
    const { data: regs } = await Layout.db.from('retreat_registrations')
        .select('vaishnava_id, retreat_id, status, meal_type, arrival_datetime, departure_datetime')
        .in('retreat_id', ids)
        .in('vaishnava_id', vIds)
        .eq('is_deleted', false)
        .neq('status', 'cancelled');
    const regMap = new Map((regs || []).map(r => [`${r.vaishnava_id}_${r.retreat_id}`, r]));

    const seen = new Set();
    return deals.flatMap(d => {
        const key = `${d.vaishnava_id}_${d.retreat_id}`;
        const reg = regMap.get(key);
        const retreat = periodRetreats.find(r => r.id === d.retreat_id);
        if (!reg || !retreat || seen.has(key)) return [];   // без регистрации — не едет
        seen.add(key);
        const checkIn = reg.arrival_datetime?.slice(0, 10) || retreat.start_date;
        const checkOut = reg.departure_datetime?.slice(0, 10) || retreat.end_date;
        const inTimeline = periodResidents.some(r => r.vaishnava_id === d.vaishnava_id
            && r.check_in <= checkOut && (r.check_out || checkOut) >= checkIn);
        if (inTimeline) return [];
        return [{
            vaishnava_id: d.vaishnava_id,
            vaishnavas: d.vaishnavas,
            retreat_id: d.retreat_id,
            check_in: checkIn,
            check_out: checkOut,
            has_meals: reg.meal_type !== 'self',
            // цвет категории берётся при отрисовке: справочник грузится параллельно
            category_id: REG_STATUS_CATEGORY[reg.status] || GUEST_CATEGORY_ID,
            fromCrm: true
        }];
    });
}

// Группа «Самостоятельное проживание» — строки как у мест в номерах: полоса по датам с именем
// и «(питается)». Цвет свой (светлый, с полоской категории слева), чтобы не путать с заселением.
function renderSelfGroupHtml(kind) {
    const groupId = kind === 'team' ? SELF_TEAM_ID : SELF_GROUP_ID;
    const stays = selfStays.filter(r => selfKind(r) === kind);
    const collapsed = collapsedBuildings.has(groupId);
    const blockLabel = selfBlockLabel(kind);
    const canEdit = canEditTimeline();
    const crmRaw = t('timeline_self_from_crm');
    const crmHint = crmRaw === 'timeline_self_from_crm' ? 'Из сделки в CRM: «Сам организует»' : crmRaw;

    // Подблок под разделителем — «Гости: N» / «Команда: N» и «+ Добавить» в одну строку; если не
    // влезает в колонку, надпись выходит поверх серых клеток справа ровно на свою длину
    const shortLabel = kind === 'team'
        ? tf('timeline_self_sub_team', 'Команда')
        : tf('timeline_self_sub_guests', 'Гости');
    const hint = `${blockLabel}. ${tf('timeline_self_header_hint', 'Живут вне ашрама. Здесь можно добавить человека или бронь.')}`;
    let html = `<tr class="row-building row-self"><td class="sticky-col" data-action="toggle-building" data-id="${groupId}" title="${e(hint)}">`
        + `<span class="self-head"><span class="toggle-arrow ${collapsed ? 'collapsed' : ''}">▼</span> ${e(shortLabel)}: ${stays.length}`
        + (canEdit ? ` <button type="button" class="btn btn-xs btn-outline btn-primary self-add-btn" data-action="add-self-stay" data-kind="${kind}">+ ${e(tf('timeline_self_add', 'Добавить'))}</button>` : '')
        + '</span></td>';
    for (let col = 0; col < DAYS_TO_SHOW * 2; col++) html += `<td class="${col % 2 === 0 ? 'day-start' : ''}"></td>`;
    html += '</tr>';

    // Полоса по датам: [первая колонка, ширина] или null, если вне видимого периода
    const span = (from, to) => {
        let startDay = dateToDayIndex(from);
        let endDay = to ? dateToDayIndex(to) : DAYS_TO_SHOW - 1;
        if (startDay > DAYS_TO_SHOW - 1 || endDay < 0) return null;
        const startHalf = startDay < 0 ? 0 : 1;
        const endHalf = endDay > DAYS_TO_SHOW - 1 ? 1 : 0;
        startDay = Math.max(0, startDay);
        endDay = Math.min(DAYS_TO_SHOW - 1, endDay);
        const startCol = startDay * 2 + startHalf;
        return [startCol, Math.max(1, endDay * 2 + endHalf - startCol + 1) * CELL_WIDTH - 2];
    };
    const row = (labelHtml, labelTitle, startCol, bar, extraClass = '') => {
        let tr = `<tr class="row-bed ${extraClass} ${collapsed ? 'collapsed' : ''}"><td class="sticky-col text-xs truncate" title="${e(labelTitle)}">${labelHtml}</td>`;
        for (let col = 0; col < DAYS_TO_SHOW * 2; col++) {
            const dayIndex = Math.floor(col / 2);
            const cls = [col % 2 === 0 ? 'day-start' : '', isWeekend(dayIndex) ? 'weekend' : '',
                dayIndex === TODAY_INDEX ? 'today' : '', isEkadashi(dayIndex) ? 'ekadashi' : ''].join(' ');
            tr += `<td class="half-day ${cls}">${col === startCol ? bar : ''}</td>`;
        }
        return tr + '</tr>';
    };
    const mealsText = v => v === true ? t('timeline_meals_yes') : v === false ? t('timeline_meals_no') : t('timeline_meals_unknown');
    const mealsCls = v => (v === true ? ' meals-yes' : v === false ? ' meals-no' : '') + (kind === 'team' ? ' self-staff' : '');

    const stayRow = (res, seatLabel) => {
        const sp = span(res.check_in, res.check_out);
        if (!sp) return '';
        const [startCol, width] = sp;
        // Снятые приёмы пищи — крестики, как на полосах в номерах
        const awayHtml = awayHatchHtml(res, startCol, Math.round((width + 2) / CELL_WIDTH));
        const name = selfSeatName(res);
        const cat = res.resident_categories || categories.find(c => c.id === res.category_id);
        const catColor = Utils.isValidColor(cat?.color) ? cat.color : '#3b82f6';
        const retreat = res.retreat_id ? allRetreats.find(r => r.id === res.retreat_id) : null;
        const tag = res.retreat_id ? retreatTags.get(res.retreat_id) : null;
        const meals = byMealRequest(res) ? tf('timeline_meals_by_request', 'Питание по заявке') : mealsText(res.has_meals);
        // Бронь без номера: заезд ещё не отмечен — пунктиром, как бронь в номерах
        const booked = !res.fromCrm && !res.arrived_at;
        const dates = `${DateUtils.formatShort(res.check_in)} — ${res.check_out ? DateUtils.formatShort(res.check_out) : '…'}`;
        const dept = isStaffCategory(res.category_id) ? departmentName(res.department_id) : '';
        const note = res.notes || res.bookings?.notes || '';
        const title = [name, dept, cat ? Layout.getName(cat) : '', retreat ? Layout.getName(retreat) : '', dates, meals,
            booked ? t('timeline_booking') : '', res.fromCrm ? crmHint : '', note].filter(Boolean).join(' · ');
        const badge = res.fromCrm ? '' : balanceBadge(res, debtorsSet.has(finKey(res)), creditorsSet.has(finKey(res)));
        const inner = `${badge}${res.fromCrm ? '' : payGroupMark(res)}${tag && !seatLabel ? `<span class="retreat-tag">${e(tag.tag)}</span>` : ''}${e(name)}${dept ? `<span class="opacity-80"> · ${e(dept)}</span>` : ''}${note ? NOTE_ICON : ''}${kidsBadge(res)}&nbsp;<span class="opacity-70">(${e(meals.toLowerCase())})</span>`
            + (res.fromCrm ? '<span class="self-crm">CRM</span>' : '') + awayHtml;
        const cls = `guest-bar self-stay${mealsCls(res.has_meals)}${booked ? ' self-booked' : ''}`;
        const style = `width: ${width}px; --cat-color: ${catColor};`;
        // Своя запись — клик открывает окно проживания или брони (даты, заезд, «Не приехал»,
        // вписать имя в место); запись из CRM и без прав — карточка человека
        const bar = canEdit && !res.fromCrm
            ? `<div class="${cls} cursor-pointer" data-action="open-self-stay" data-id="${res.id}" style="${style}" title="${e(title)}">${inner}</div>`
            : res.vaishnava_id
            ? `<a class="${cls}" href="../vaishnavas/person.html?id=${res.vaishnava_id}" style="${style}" title="${e(title)}">${inner}</a>`
            : `<div class="${cls}" style="${style}" title="${e(title)}">${inner}</div>`;
        const label = seatLabel
            ? `<span class="self-seat-label opacity-70">${e(seatLabel)}</span>`
            : `<span class="opacity-70">${e(retreat ? Layout.getName(retreat) : '')}</span>`;
        return row(label, retreat ? Layout.getName(retreat) : '', startCol, bar);
    };

    // Питание группы по событию — сверху блока гостей: полоса на даты питания, без мелких чисел;
    // клик открывает таблицу по дням сразу на нужном дне (ВГ, 08.10.2026)
    if (kind === 'guests') for (const g of mealStrips) {
        const sp = span(g.start_date, g.end_date);
        if (!sp) continue;
        const [startCol, width] = sp;
        const retreat = allRetreats.find(r => r.id === g.retreat_id);
        const tag = retreatTags.get(g.retreat_id);
        const color = Utils.isValidColor(retreat?.color) ? retreat.color : '#8b5cf6';
        const who = g.by_day ? `${tf('mge_up_to', 'до')} ${g.people_count}` : String(g.people_count);
        const meals = g.by_day ? tf('mge_mode_days', 'По дням').toLowerCase()
            : [g.breakfast ? t('breakfast') : '', g.lunch ? t('lunch') : ''].filter(Boolean).join(', ').toLowerCase();
        const label = `${tf('mge_meals', 'Питание')}: ${g.name}`;
        const title = [label, retreat ? Layout.getName(retreat) : '', `${DateUtils.formatShort(g.start_date)} — ${DateUtils.formatShort(g.end_date)}`,
            `${who} ${tf('cost_people_short', 'чел.')}`, meals].filter(Boolean).join(' · ');
        const bar = `<div class="guest-bar self-stay meals-yes ${canEdit ? 'cursor-pointer' : ''}" ${canEdit ? `data-action="open-meal-group" data-id="${g.id}" data-start-col="${startCol}"` : ''}`
            + ` style="width: ${width}px; --cat-color: ${color};" title="${e(title)}">`
            + `${tag ? `<span class="retreat-tag">${e(tag.tag)}</span>` : ''}${e(label)} · ${e(who)}&nbsp;<span class="opacity-70">(${e(meals)})</span></div>`;
        const key = 'mg:' + g.id;
        const expanded = expandedSelfGroups.has(key);
        html += row(`<span data-action="toggle-self-group" data-id="${key}" class="cursor-pointer font-medium">`
            + `<span class="toggle-arrow ${expanded ? '' : 'collapsed'}">▼</span> ${e(label)}</span>`, title, startCol, bar);
        if (expanded) html += mealDayRows(g, canEdit);
    }

    // Групповая бронь без номера (ВГ, 01.10): одна строка «Группа X · N мест», под ней места —
    // с именами или «место k», у каждого свои даты. Кухня считает места, не строку группы
    const groups = new Map();
    for (const r of stays) if (r.booking_id && !r.fromCrm) {
        if (!groups.has(r.booking_id)) groups.set(r.booking_id, []);
        groups.get(r.booking_id).push(r);
    }
    for (const [id, seats] of groups) if (seats.length < 2) groups.delete(id);
    const done = new Set();
    stays.forEach(res => {
        const seats = res.booking_id && groups.get(res.booking_id);
        if (!seats) { html += stayRow(res); return; }
        if (done.has(res.booking_id)) return;
        done.add(res.booking_id);
        const ordered = selfBookingSeats(res.booking_id);
        const from = ordered.map(r => r.check_in).sort()[0];
        const to = ordered.some(r => !r.check_out) ? null : ordered.map(r => r.check_out).sort().pop();
        const sp = span(from, to);
        if (!sp) return;
        const [startCol, width] = sp;
        const b = res.bookings || {};
        const gname = b.name || b.contact_name || t('timeline_booking');
        const expanded = expandedSelfGroups.has(res.booking_id);
        const waiting = ordered.filter(r => !r.arrived_at).length;
        const eats = ordered.filter(r => r.has_meals !== false).length;
        const cat = res.resident_categories || categories.find(c => c.id === res.category_id);
        const catColor = Utils.isValidColor(cat?.color) ? cat.color : '#3b82f6';
        const retreat = res.retreat_id ? allRetreats.find(r => r.id === res.retreat_id) : null;
        const tag = res.retreat_id ? retreatTags.get(res.retreat_id) : null;
        const seatsText = Layout.pluralize(ordered.length, SEAT_FORMS);
        const mealsNote = eats === ordered.length ? t('timeline_meals_yes').toLowerCase()
            : `${t('timeline_meals_yes').toLowerCase()}: ${eats}`;
        const title = [gname, seatsText, retreat ? Layout.getName(retreat) : '',
            `${DateUtils.formatShort(from)} — ${to ? DateUtils.formatShort(to) : '…'}`, mealsNote,
            waiting ? `${t('timeline_booking')}: ${waiting}` : ''].filter(Boolean).join(' · ');
        const bar = `<div class="guest-bar self-stay self-group${mealsCls(eats ? true : false)}${waiting ? ' self-booked' : ''} cursor-pointer" data-action="toggle-self-group" data-id="${res.booking_id}" style="width: ${width}px; --cat-color: ${catColor};" title="${e(title)}">`
            + `${groupBalanceBadge(ordered)}${tag ? `<span class="retreat-tag">${e(tag.tag)}</span>` : ''}${e(gname)} · ${e(seatsText)}&nbsp;<span class="opacity-70">(${e(mealsNote)})</span></div>`;
        const label = `<span data-action="toggle-self-group" data-id="${res.booking_id}" class="cursor-pointer font-medium">`
            + `<span class="toggle-arrow ${expanded ? '' : 'collapsed'}">▼</span> ${e(gname)} · ${ordered.length}</span>`
            + (canEdit && waiting ? ` <button type="button" class="btn btn-xs btn-ghost text-primary px-1" data-action="self-group-arrived" data-id="${res.booking_id}" title="${e(tf('timeline_self_group_arrived_hint', 'Отметить заезд всем местам, где он ещё не отмечен'))}">${e(tf('timeline_self_group_arrived', 'Группа приехала'))}</button>` : '');
        html += row(label, title, startCol, bar);
        if (expanded) ordered.forEach((r, i) => {
            const named = (r.vaishnavas ? getVaishnavName(r.vaishnavas, '') : '') || r.guest_name;
            html += stayRow(r, named ? `${i + 1}. ${named}` : `${tf('timeline_self_seat', 'место')} ${i + 1}`);
        });
    });
    return html;
}

// Раскрытая полоса питания: строки «Завтраки» и «Обеды», в клетке дня — число (ВГ, 08.10.2026).
// День с примечанием поварам — с жёлтой меткой; клик по числу — окно на этом дне
function mealDayRows(g, canEdit) {
    const dayOf = d => g.by_day ? (g.days.get(d) || { b: 0, l: 0 })
        : { b: g.breakfast ? g.people_count : 0, l: g.lunch ? g.people_count : 0 };
    const line = (k, label) => {
        let tr = `<tr class="row-bed"><td class="sticky-col text-xs pl-6 opacity-80">${e(label)}</td>`;
        for (let col = 0; col < DAYS_TO_SHOW * 2; col++) {
            const dayIndex = Math.floor(col / 2);
            const cls = [col % 2 === 0 ? 'day-start' : '', isWeekend(dayIndex) ? 'weekend' : '',
                dayIndex === TODAY_INDEX ? 'today' : '', isEkadashi(dayIndex) ? 'ekadashi' : ''].join(' ');
            let cell = '';
            if (col % 2 === 0) {
                const dt = new Date(baseDate);
                dt.setDate(dt.getDate() + dayIndex);
                const d = DateUtils.toISO(dt);
                if (d >= g.start_date && d <= g.end_date) {
                    const v = dayOf(d);
                    const note = g.days?.get(d)?.note;
                    const n = v[k];
                    const tip = `${DateUtils.formatShort(d)} · ${label}: ${n}${note ? ' · ' + note : ''}`;
                    cell = `<div class="guest-bar self-stay meals-yes meal-day-cell${canEdit ? ' cursor-pointer' : ''}"${canEdit ? ` data-action="open-meal-group-day" data-id="${g.id}" data-d="${d}"` : ''}`
                        + ` style="width: ${CELL_WIDTH * 2 - 2}px; --cat-color: ${note ? '#f59e0b' : 'transparent'};" title="${e(tip)}">${n || ''}</div>`;
                }
            }
            tr += `<td class="half-day ${cls}">${cell}</td>`;
        }
        return tr + '</tr>';
    };
    return line('b', t('breakfast')) + line('l', t('lunch'));
}

// «Только питание группы» из «+ Добавить» гостей: группа у нас не живёт — без брони, сразу
// заявка «По дням» на даты экрана действия; ретрит окно подберёт по датам (ВГ, 03.11.2026)
function openSelfMealRequest() {
    if (!canEditTimeline()) return;
    document.getElementById('actionModal').close();
    MealGroupEditor.open(null, {
        byDay: true,
        defaults: { start_date: document.getElementById('modalCheckIn').value,
            end_date: document.getElementById('modalCheckOut').value },
        onSaved: async () => { await loadTimelineData(); renderTable(); loadStayAlerts(); }
    });
}

// Клик по полосе питания группы: окно «Питания по заявке» на том дне, куда кликнули
function openMealGroup(id, bar, ev, day = null) {
    const g = mealStrips.find(x => x.id === id);
    if (!g) return;
    let focusDate = day;
    if (!focusDate) {
        const startCol = Number(bar.dataset.startCol) || 0;
        const x = ev.clientX - bar.getBoundingClientRect().left;
        const dayIndex = Math.floor((x + (startCol % 2) * CELL_WIDTH) / (2 * CELL_WIDTH)) + Math.floor(startCol / 2);
        const d = new Date(baseDate);
        d.setDate(d.getDate() + dayIndex);
        focusDate = DateUtils.toISO(d);
    }
    MealGroupEditor.open(g, {
        focusDate,
        onSaved: async () => { await loadTimelineData(); renderTable(); loadStayAlerts(); }
    });
}

// Места брони без номера по порядку (как созданы) — для «место k» и строки группы
function selfBookingSeats(bookingId) {
    return selfStays.filter(r => r.booking_id === bookingId && !r.fromCrm)
        .sort((a, b) => (a.created_at || '').localeCompare(b.created_at || '') || a.id.localeCompare(b.id));
}

// Имя в блоке «Самостоятельное проживание»: человек, иначе «Группа X · место k»
function selfSeatName(res) {
    const name = (res.vaishnavas ? getVaishnavFullName(res.vaishnavas, '') : '') || res.guest_name;
    if (name) return name;
    const b = res.bookings;
    const gname = b ? (b.name || b.contact_name || '') : '';
    if (!res.booking_id || res.fromCrm) return gname || '—';
    const seats = selfBookingSeats(res.booking_id);
    if (seats.length < 2) return gname || '—';
    return `${gname} · ${tf('timeline_self_seat', 'место')} ${seats.findIndex(r => r.id === res.id) + 1}`;
}

// «Группа приехала»: заезд всем местам брони без номера, где он ещё не отмечен.
// Кто не приехал — потом «Не приехал / отказ» на его месте
async function markSelfGroupArrived(bookingId) {
    if (!canEditTimeline()) return;
    const seats = selfBookingSeats(bookingId).filter(r => !r.arrived_at);
    if (!seats.length) return;
    const gname = seats[0].bookings?.name || seats[0].bookings?.contact_name || '';
    const q = tf('timeline_self_group_arrived_confirm', 'Отметить заезд: %s, %n?')
        .replace('%s', gname).replace('%n', Layout.pluralize(seats.length, SEAT_FORMS));
    if (!confirm(q)) return;
    const { error } = await Layout.db.from('residents')
        .update({ status: 'confirmed', arrived_at: new Date().toISOString() })
        .in('id', seats.map(r => r.id))
        .is('arrived_at', null);
    if (error) { Layout.handleError(error, tf('timeline_self_group_arrived', 'Группа приехала')); return; }
    await loadTimelineData();
    renderTable();
    loadStayAlerts();
}

// Гость прилетает раньше начала брони или улетает позже её конца — в эти ночи ему
// негде жить. Даты рейсов заполняет менеджер в чеклисте сделки, и до сих пор они
// никак не сверялись с бронью: расхождение всплывало на ресепшене в день заезда.
async function loadUncoveredNights() {
    const banner = document.getElementById('uncoveredBanner');
    if (!banner) return;

    // Заранее это вопрос менеджера CRM (ему ставится задача), ресепшену — только
    // последние 14 дней до начала ретрита, как страховка
    const soon = new Date();
    soon.setDate(soon.getDate() + 14);
    const { data, error } = await Layout.db
        .from('v_placement_uncovered')
        .select('deal_id, guest_name, retreat_name, arrival_date, departure_date, check_in, check_out, nights_before, nights_after')
        .gte('retreat_end', formatDateYMD(new Date()))
        .lte('retreat_start', formatDateYMD(soon))
        .order('nights_before', { ascending: false })
        .order('nights_after', { ascending: false });

    // Молча выходим: шахматка важнее сигнала, ронять её из-за него нельзя
    if (error || !data?.length) return;

    document.getElementById('uncoveredSummary').textContent =
        `⚠️ ${t('timeline_uncovered_title')}: ${data.length}`;

    document.getElementById('uncoveredList').innerHTML = data.map(r => {
        const gaps = [];
        if (r.nights_before) gaps.push(`${t('timeline_uncovered_before')} ${r.nights_before}`);
        if (r.nights_after)  gaps.push(`${t('timeline_uncovered_after')} ${r.nights_after}`);
        return `<div class="py-1 border-t border-warning/20">
            <a href="../crm/deal.html?id=${r.deal_id}" class="link link-hover font-medium">${e(r.guest_name || '—')}</a>
            <span class="opacity-60"> · ${e(r.retreat_name || '')}</span>
            <div class="text-xs opacity-70">
                ${t('timeline_uncovered_flights')}: ${DateUtils.formatShort(r.arrival_date)} — ${r.departure_date ? DateUtils.formatShort(r.departure_date) : '?'}
                · ${t('timeline_uncovered_booking')}: ${DateUtils.formatShort(r.check_in)} — ${DateUtils.formatShort(r.check_out)}
            </div>
            <div class="text-xs text-warning">${e(gaps.join(' · '))}</div>
        </div>`;
    }).join('');

    banner.classList.remove('hidden');
}

// Оповещение сверху: брони без отметки заезда после даты заезда (кухня считает их съевшими)
// и заселённые без выселения после даты выезда. Клик по имени — к брони в шахматке.
const ALERT_ICON = '<svg xmlns="http://www.w3.org/2000/svg" class="w-4 h-4 inline -mt-0.5 text-warning" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v3.75m0 3.75h.008M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg>';

async function loadStayAlerts() {
    const banner = document.getElementById('stayAlertsBanner');
    if (!banner) return;
    const today = DateUtils.toISO(new Date());
    const cols = 'id, vaishnava_id, check_in, check_out, room_id, booking_id, guest_name, rooms(number), vaishnavas(first_name, last_name, spiritual_name), bookings(name, contact_name)';

    const [notArrivedRes, notOutRes, conflictsRes, houseOverlaps] = await Promise.all([
        Layout.db.from('residents').select(cols)
            .in('status', ['confirmed', 'booked']).is('arrived_at', null)
            .lt('check_in', today).order('check_in'),
        Layout.db.from('residents').select(cols)
            .eq('status', 'confirmed').not('arrived_at', 'is', null)
            .lt('check_out', today).order('check_out'),
        // Накладки (ВГ 08.10): больше людей, чем мест, и один человек в двух местах сразу — 654
        Layout.db.rpc('room_conflicts'),
        // Брони Гостевого дома на ночах ретрита «весь Гостевой дом» — висят до решения (668/669)
        HouseGuard.pending()
    ]);
    // Молча выходим: шахматка важнее сигнала
    if (notArrivedRes.error || notOutRes.error) return;
    let notArrived = notArrivedRes.data || [];

    // Переезд новой бронью: человек уже живёт по предыдущей брони с отметкой заезда — это не «не заселён»
    const ids = [...new Set(notArrived.map(r => r.vaishnava_id).filter(Boolean))];
    if (ids.length) {
        const { data: lived } = await Layout.db.from('residents')
            .select('vaishnava_id, check_in, check_out')
            .in('vaishnava_id', ids).in('status', ['confirmed', 'checked_out'])
            .not('arrived_at', 'is', null);
        notArrived = notArrived.filter(r => !(lived || []).some(l => l.vaishnava_id === r.vaishnava_id
            && l.check_in < r.check_in && (!l.check_out || l.check_out >= r.check_in)));
    }
    let notOut = notOutRes.data || [];
    // Первая часть «остаётся как гость» (844) — человек живёт дальше по продолжению, это не «не выселен»
    if (notOut.length) {
        // …и прежний номер переезда (849) — живёт дальше в новом
        const ids = notOut.map(r => r.id).join(',');
        const { data: conts } = await Layout.db.from('residents').select('continues_from, moved_from')
            .or(`continues_from.in.(${ids}),moved_from.in.(${ids})`).neq('status', 'cancelled');
        const continued = new Set((conts || []).flatMap(c => [c.continues_from, c.moved_from]).filter(Boolean));
        notOut = notOut.filter(r => !continued.has(r.id));
    }
    // Групповая бронь без номера — одной строкой «Группа X · N мест», а не N одинаковых имён
    const seatsOf = new Map();
    notArrived = notArrived.filter(r => {
        if (r.room_id || !r.booking_id || r.vaishnava_id || r.guest_name) return true;
        const first = seatsOf.get(r.booking_id);
        if (first) { first._seats++; return false; }
        r._seats = 1;
        seatsOf.set(r.booking_id, r);
        return true;
    });

    const person = (r, date, label) => {
        const name = ((r.vaishnavas ? getVaishnavName(r.vaishnavas, '') : '') || r.guest_name
            || r.bookings?.name || r.bookings?.contact_name || tf('timeline_no_name', 'Без имени'))
            + (r._seats > 1 ? ` · ${Layout.pluralize(r._seats, SEAT_FORMS)}` : '');
        const room = r.rooms?.number ? `, ${t('timeline_room')} ${e(r.rooms.number)}` : '';
        return `<a class="link link-hover font-medium" data-action="open-stay-alert" data-id="${r.id}" data-date="${date}">${e(name)}</a>`
            + `<span class="opacity-60"> (${e(label)} ${DateUtils.formatShort(date)}${room})</span>`;
    };
    const line = (title, rows, dateOf, label) => rows.length
        ? `<div>${ALERT_ICON} <span class="font-medium">${e(title)}: ${rows.length}</span> — `
            + rows.map(r => person(r, dateOf(r), label)).join(' · ') + '</div>'
        : '';

    // Накладки — красным и первыми: решать сразу (поправить даты или переставить человека)
    const conflicts = conflictsRes.error ? [] : (conflictsRes.data || []);
    const conflictLine = c => {
        const room = c.room_number ? `${e(c.building || '')} №${e(c.room_number)}` : tf('timeline_self_title', 'Самостоятельное проживание');
        const range = `${DateUtils.formatShort(c.d_from)}–${DateUtils.formatShort(c.d_to)}`;
        const what = c.kind === 'overbook'
            ? `${tf('timeline_conflict_overbook', 'Накладка')}: ${room}`
            : tf('timeline_conflict_same_person', 'Один человек в двух местах');
        const detail = c.kind === 'overbook'
            ? `${range} — ${c.peak} ${tf('timeline_conflict_people_for', 'чел. на')} ${Layout.pluralize(c.capacity, SEAT_FORMS)}`
            : range;
        return `<div class="text-error">${ALERT_ICON.replace('text-warning', 'text-error')} <span class="font-medium">${what}</span>`
            + ` <span>(${detail})</span> — `
            + `<a class="link link-hover" data-action="open-stay-alert" data-id="${c.resident_ids[0]}" data-date="${c.d_from}">${e(c.who || '')}</a></div>`;
    };

    // Пересечение с ретритом «весь Гостевой дом»: перенести даты или «Оставить как есть»
    const f = HouseGuard.fmt;
    // Коротко (ВГ 09.10): кто, номер, даты, сколько ночей / «уточните время», кнопка; примечание — ниже
    const overlapLine = o => `<div>${ALERT_ICON} <span class="font-medium">${o.kind === 'cross' ? 'Пересечение' : 'Возможно пересечение'} с «${e(Layout.getName(o.retreat))}»:</span> `
        + `<a class="link link-hover font-medium" data-action="open-stay-alert" data-id="${o.ids[0]}" data-date="${o.check_in}">${e(o.who || tf('timeline_no_name', 'Без имени'))}${o.ids.length > 1 ? ` · ${Layout.pluralize(o.ids.length, SEAT_FORMS)}` : ''}</a>`
        + ` <span class="opacity-60">(№${e(o.room)}, ${f(o.check_in)} → ${o.check_out ? f(o.check_out) : '…'})</span> — `
        + (o.kind === 'cross' ? `${HouseGuard.ruNights(o.nights)} на ретрите` : 'уточните время заезда')
        // «Всё в порядке» — аккуратная зелёная кнопка: вопрос решён, строка уходит
        + (canEditTimeline() ? ` <button class="btn btn-xs h-6 min-h-0 ml-1 gap-1 font-normal normal-case bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-300 hover:border-emerald-400" data-action="house-overlap-ok" data-ids="${o.ids.join(',')}" data-name="${e(o.who || '')}">`
            + '<svg xmlns="http://www.w3.org/2000/svg" class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg>'
            + 'Всё в порядке</button>' : '')
        + (o.note ? `<div class="pl-5 text-sm opacity-80">Примечание: ${e(o.note)}</div>` : '')
        + '</div>';

    banner.innerHTML = conflicts.map(conflictLine).join('')
        + houseOverlaps.map(overlapLine).join('')
        + line(tf('timeline_not_arrived_title', 'Не заселены'), notArrived, r => r.check_in, tf('timeline_not_arrived_since', 'заезд с'))
        + line(tf('timeline_not_checked_out_title', 'Не выселены'), notOut, r => r.check_out, tf('timeline_not_checked_out_since', 'выезд был'));
    banner.classList.toggle('hidden', !conflicts.length && !houseOverlaps.length && !notArrived.length && !notOut.length);

    if (!banner._delegated) {
        banner._delegated = true;
        banner.addEventListener('click', ev => {
            const a = ev.target.closest('[data-action="open-stay-alert"]');
            if (a) openStayAlert(a.dataset.id, a.dataset.date);
            const ok = ev.target.closest('[data-action="house-overlap-ok"]');
            if (ok) acceptHouseOverlap(ok.dataset.ids.split(','), ok.dataset.name);
        });
    }
}

// «Оставить как есть»: номер точно не понадобится ретриту — плашка больше не показывает (669)
async function acceptHouseOverlap(ids, name) {
    if (!canEditTimeline()) return;
    if (!confirm(`Всё в порядке с бронью${name ? ` «${name}»` : ''}? Предупреждение сверху пропадёт.`)) return;
    const error = await HouseGuard.accept(ids);
    if (error) { Layout.handleError(error, 'Оставить как есть'); return; }
    await loadStayAlerts();
}

// Перейти в шахматке к дате брони и открыть её окно
async function openStayAlert(id, date) {
    const d = DateUtils.parseDate(date);
    d.setDate(d.getDate() - 2);
    baseDate = d;
    await reload();
    if (guestsMap.has(id)) openResidentFromMap(id);
    else {
        const seat = selfStays.find(r => r.id === id);
        if (seat?.booking_id) { expandedSelfGroups.add(seat.booking_id); renderTable(); }
        openSelfStay(id);
    }
}

async function init() {
    await Layout.init({ module: 'housing', menuId: 'reception', itemId: 'timeline' });
    Layout.showLoader();
    // ?date=<день> без resident — открыть шахматку с этой даты (кнопка «Шахматка» в «Расписании»)
    const startParams = new URLSearchParams(location.search);
    if (startParams.get('date') && !startParams.get('resident')) {
        const d = DateUtils.parseDate(startParams.get('date'));
        if (!isNaN(d)) { d.setDate(d.getDate() - 2); baseDate = d; }
    }
    await Promise.all([
        loadTimelineData(),
        loadDictionaries()
    ]);
    renderRetreats();
    renderTable();
    syncScroll();
    renderMonthPicker();
    setupTimelineDelegation();
    Layout.hideLoader();

    loadUncoveredNights();   // не задерживает отрисовку шахматки
    loadStayAlerts();

    // ?resident=<id>&date=<заезд> — открыть это место (ссылки из ⚠ Себестоимости)
    const params = new URLSearchParams(location.search);
    if (params.get('resident') && params.get('date')) openStayAlert(params.get('resident'), params.get('date'));

    // Подписка на изменения в реальном времени
    subscribeToRealtime();
}

// Realtime: автоматическое обновление при изменениях в БД
function subscribeToRealtime() {
    const channel = Layout.db.channel('timeline-realtime');

    // Подписка на изменения в residents
    channel.on('postgres_changes',
        { event: '*', schema: 'public', table: 'residents' },
        handleRealtimeChange
    );

    // Подписка на изменения в bookings
    channel.on('postgres_changes',
        { event: '*', schema: 'public', table: 'bookings' },
        handleRealtimeChange
    );

    // Подписка на изменения в room_cleanings
    channel.on('postgres_changes',
        { event: '*', schema: 'public', table: 'room_cleanings' },
        handleRealtimeChange
    );

    channel.subscribe((status) => {
        if (status === 'SUBSCRIBED') {
            debug('Realtime: подключено к шахматке');
        }
    });
}

// Обработка изменений — перезагрузка данных с debounce
let realtimeTimeout = null;
function handleRealtimeChange(payload) {
    debug('Realtime изменение:', payload.table, payload.eventType);

    // Debounce: если несколько изменений подряд — ждём 500мс
    if (realtimeTimeout) clearTimeout(realtimeTimeout);
    realtimeTimeout = setTimeout(async () => {
        await loadTimelineData();
        renderTable();
        loadStayAlerts();
        Layout.showNotification(t('timeline_data_updated'), 'info');
    }, 500);
}

// Начислили или приняли оплату в Финансах (другая вкладка) — обновить значки долга и открытую карточку
let finTimeout = null;
window.addEventListener('storage', ev => {
    if (ev.key !== 'srsk_fin_changed') return;
    clearTimeout(finTimeout);
    finTimeout = setTimeout(async () => {
        await loadTimelineData();
        renderTable();
        const id = currentResident?.rawData?.id;
        // карточку перерисовываем, только если в ней ничего не правят
        if (!id || !document.getElementById('residentModal').open
            || document.getElementById('residentInfoScreen').classList.contains('hidden')) return;
        if (guestsMap.has(id)) {
            const g = guestsMap.get(id);
            openResidentModal(g, g.buildingName, g.roomName);
        } else openSelfStay(id);
    }, 300);
});

window.onLanguageChange = () => {
    Layout.updateAllTranslations();
    renderRetreats();
    renderTable();
    renderLegend();
};

init();
