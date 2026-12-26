// Шахматка: «Кто заезжает» — панель справа с заездами по дням (ВГ 25.12.2026).
// Сегодня и ближайшая неделя, внутри дня — по времени заезда; время вписывается в обычном окне дат,
// потому что от него зависит прасад. Подключается перед pages/timeline.js.
const TimelineArrivals = (() => {
    const tf = (key, fallback) => { const v = Layout.t(key); return !v || v === key ? fallback : v; };
    const fill = (s, o) => s.replace(/\{(\w+)\}/g, (m, k) => o[k] ?? m);
    const e = s => Layout.escapeHtml(s ?? '');
    const people = n => Layout.pluralize(n, { ru: ['человек', 'человека', 'человек'], en: ['person', 'people'], hi: 'लोग' });
    const plus = (iso, n) => DateUtils.toISO(DateUtils.addDays(DateUtils.parseDate(iso), n));
    const hum = iso => {
        const d = DateUtils.parseDate(iso);
        return `${d.getDate()} ${(DateUtils.monthNames[DateUtils.getLang()] || DateUtils.monthNames.ru)[d.getMonth()]}`;
    };
    const wd = iso => (DateUtils.dayNamesShort[DateUtils.getLang()] || DateUtils.dayNamesShort.ru)[DateUtils.parseDate(iso).getDay()];
    const WHO = 'id, room_id, booking_id, retreat_id, status, check_in, check_out, arrival_time, arrived_at, continues_from, guest_name, vaishnavas(first_name, last_name, spiritual_name), bookings(name, contact_name), resident_children(guest_name, vaishnavas(first_name, last_name, spiritual_name))';
    const nameOf = r => (r.vaishnavas ? getVaishnavName(r.vaishnavas, '') : '') || r.guest_name
        || r.bookings?.name || r.bookings?.contact_name || tf('timeline_no_name', 'Без имени');
    // Без времени — в конце дня; ночной приезд (до 6:00) — это уже ночь после этого дня
    const order = r => !r.arrival_time ? '99' : (ArrivalTime.isNight(r.arrival_time) ? '3' : '1') + r.arrival_time;
    const roomNo = r => parseInt(roomPlaceMap.get(r.room_id)?.room) || 0;
    const byTime = (a, b) => order(a).localeCompare(order(b)) || roomNo(a) - roomNo(b);
    let days = 7;

    const label = r => {
        const kids = (r.resident_children || []).map(k => (k.vaishnavas ? getVaishnavName(k.vaishnavas, '') : '') || k.guest_name).filter(Boolean);
        return nameOf(r) + (kids.length ? ` + ${kids.join(', ')}` : '');
    };
    // Одинаковые места брони без имён — «Группа × 3»
    function names(list) {
        const seats = new Map();
        list.forEach(r => seats.set(label(r), (seats.get(label(r)) || 0) + 1));
        return [...seats].map(([n, k]) => k > 1 ? `${n} × ${k}` : n);
    }
    const count = list => list.reduce((n, r) => n + 1 + (r.resident_children || []).length, 0);

    async function load() {
        const today = DateUtils.todayAshramISO(), last = plus(today, days - 1);
        const { data, error } = await Layout.db.from('residents').select(WHO)
            .in('status', ['booked', 'confirmed']).not('room_id', 'is', null)
            .is('continues_from', null).is('moved_from', null)   // продление и переезд — не заезд
            .gte('check_in', today).lte('check_in', last).order('check_in').order('id');
        if (error) return { error };
        const roomIds = [...new Set(data.map(r => r.room_id))];
        // Кто будет в этих номерах, когда приедут новые
        if (!roomIds.length) return { today, data, near: [], dirty: new Set() };
        const [near, left, tasks] = await Promise.all([
            Layout.db.from('residents').select(WHO)
                .in('room_id', roomIds).in('status', ['booked', 'confirmed'])
                .lt('check_in', last).or(`check_out.is.null,check_out.gt.${today}`),
            // Не убрано — по тому же правилу, что в «Уборке»: выехали или назначено, а отметки нет
            Layout.db.from('residents').select('id, room_id').in('room_id', roomIds).eq('status', 'checked_out')
                .lte('check_out', today).not('cleaning_done', 'is', true).not('cleaning_skipped', 'is', true),
            Layout.db.from('room_cleanings').select('room_id').in('room_id', roomIds)
                .eq('type', 'cleaning').eq('completed', false).lte('start_date', today)
        ]);
        const goesOn = new Set((near.data || []).map(r => r.continues_from).filter(Boolean));
        const dirty = new Set([...(left.data || []).filter(r => !goesOn.has(r.id)), ...(tasks.data || [])].map(r => r.room_id));
        return { today, data, near: near.data || [], dirty, error: near.error || left.error || tasks.error };
    }

    // Левая колонка строки: время, «Время не указано» (нажать — вписать) или «уже заехали»
    function timeCell(r, d) {
        const tm = r.arrival_time, inside = r.arrived_at ? `<span class="arr-in">${e(tf('arr_arrived', 'уже заехали'))}</span>` : '';
        if (tm) return `<b>~${tm.slice(0, 5)}</b>${ArrivalTime.isNight(tm) ? `<span>${e(tf('arrival_night_suffix', '(ночью, на следующий день)'))}</span>` : ''}${inside}`;
        if (inside) return inside;
        const none = e(tf('arr_no_time', 'Время не указано'));
        return canEditTimeline() ? `<button type="button" class="arr-link" data-arr-time="${r.id}" data-date="${d}" title="${e(tf('arr_set_time', 'Указать'))}">${none}</button>` : `<span>${none}</span>`;
    }

    function roomCard(d, list, near, dirty) {
        const room = roomPlaceMap.get(list[0].room_id) || {}, st = roomStatusMap.get(list[0].room_id);
        list.sort(byTime);
        // Одна строка — один человек: время слева, имя справа, между именами ничего (ВГ 26.12)
        const rows = new Map();
        list.forEach(r => {
            const k = `${r.arrival_time || ''}|${!!r.arrived_at}|${label(r)}`;
            rows.set(k, [...(rows.get(k) || []), r]);
        });
        const out = [...new Set(list.map(r => r.check_out ? hum(r.check_out) : ''))].filter(Boolean);
        const events = [...new Set(list.map(r => r.retreat_id))].map(id => allRetreats.find(x => x.id === id)).filter(Boolean).map(x => Layout.getName(x));
        const mates = near.filter(r => r.room_id === list[0].room_id && r.check_in < d && (!r.check_out || r.check_out > d));
        const alarm = !st || list.every(r => r.arrived_at) ? '' : ['maintenance', 'mothballed'].includes(st.status) ? roomStatusName(st.status)
            : st.status === 'dirty' || dirty.has(list[0].room_id) ? tf('arr_not_clean', 'Номер ещё не убран') : '';
        return `<div class="arr-room">
            <button type="button" class="arr-name" data-arr-open="${list[0].id}" data-date="${d}">${e(room.building)}, № ${e(room.room)}</button>
            <ul class="arr-list">${[...rows.values()].map(who => `<li><div class="arr-time">${timeCell(who[0], d)}</div><div>${e(names(who)[0])}</div></li>`).join('')}</ul>
            <small>${e(people(count(list)))}${out.length ? ', ' + e(fill(tf('arr_until', 'до {d}'), { d: out.join(', ') })) : ''}${events.length ? '. ' + e(events.join(', ')) : ''}</small>
            ${mates.length ? `<small>${e(fill(tf('arr_mates', 'Соседи по номеру: {n}'), { n: names(mates).join(', ') }))}</small>` : ''}
            ${alarm ? `<small class="arr-alarm">${e(alarm)}</small>` : ''}</div>`;
    }

    async function render() {
        const box = document.getElementById('arrivalsBody');
        const { today, data, near, dirty, error } = await load();
        if (error) { Layout.handleError(error, tf('arr_title', 'Кто заезжает')); return; }
        const noTime = count(data.filter(r => !r.arrival_time && !r.arrived_at));
        box.innerHTML = `<p class="arr-hint">${e(hum(today))} – ${e(hum(plus(today, days - 1)))}: ${e(people(count(data)))}${noTime ? `. ${e(fill(tf('arr_no_time_count', 'Без времени заезда: {n}'), { n: noTime }))}` : ''}</p>
            ${Array.from({ length: days }, (_, i) => plus(today, i)).map((d, i) => {
                const list = data.filter(r => r.check_in === d).sort(byTime), rooms = new Map();
                list.forEach(r => rooms.set(r.room_id, [...(rooms.get(r.room_id) || []), r]));
                const mark = i === 0 ? tf('today', 'Сегодня') : i === 1 ? tf('arr_tomorrow', 'Завтра') : '';
                return `<section class="arr-day ${i ? '' : 'on'}"><h4>${mark ? `${e(mark)}, ` : ''}${e(hum(d))}, ${e(wd(d))}<span>${list.length ? e(people(count(list))) : e(tf('arr_none', 'заездов нет'))}</span></h4>
                    ${[...rooms.values()].map(r => roomCard(d, r, near, dirty)).join('')}</section>`;
            }).join('')}
            <button type="button" class="btn btn-sm w-full" data-arr-more>${e(tf('arr_more', 'Показать ещё неделю'))}</button>`;
    }

    async function onClick(ev) {
        const dlg = document.getElementById('arrivalsPanel');
        const b = ev.target.closest('button');
        if (ev.target === dlg || (b && 'arrClose' in b.dataset)) return dlg.close();
        if (!b) return;
        if ('arrMore' in b.dataset) { days += 7; return render(); }
        const id = b.dataset.arrOpen || b.dataset.arrTime;
        if (!id) return;
        dlg.close();
        await openStayAlert(id, b.dataset.date);   // шахматка встаёт на день заезда и открывает карточку
        if (b.dataset.arrTime && currentResident?.rawData?.id === id) showEditDatesScreen();
    }

    async function open() {
        const dlg = document.getElementById('arrivalsPanel');
        if (!dlg._delegated) { dlg._delegated = true; dlg.addEventListener('click', onClick); }
        days = 7;
        document.getElementById('arrivalsBody').innerHTML = '<span class="loading loading-spinner"></span>';
        dlg.showModal();
        await render();
    }

    return { open };
})();
