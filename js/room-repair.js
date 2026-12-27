// Ремонт номера со сроком (мигр. 1000, ВГ 27.12): до rooms.repair_until номер в брони не предлагается,
// с этой даты — снова участвует. Консервация бронь не закрывает.
const RoomRepair = (() => {
    const tf = (key, ru) => { const v = Layout.t(key); return !v || v === key ? ru : v; };
    const e = s => Layout.escapeHtml(String(s ?? ''));
    const today = () => DateUtils.toISO(new Date());
    const fmt = d => `${d.slice(8, 10)}.${d.slice(5, 7)}`;

    // Закрыт ли номер ремонтом для заезда в день from (не указан — сегодня)
    const closed = (room, from) => room?.status === 'maintenance'
        && (!room.repair_until || (from || today()) < room.repair_until);

    // «на ремонте до 15.01» · «срок ремонта прошёл» · «срок не указан»
    function label(room) {
        if (room?.status !== 'maintenance') return '';
        if (!room.repair_until) return tf('room_repair_none', 'на ремонте, срок не указан');
        return room.repair_until <= today() ? tf('room_repair_over', 'срок ремонта прошёл')
            : tf('room_repair_till', 'на ремонте до %d').replace('%d', fmt(room.repair_until));
    }

    // Список зданий с номерами живёт в кэше до часа — статус ремонта берём из базы сейчас
    async function refresh(buildings) {
        const { data, error } = await Layout.db.from('rooms').select('id, repair_until').eq('status', 'maintenance');
        if (error) { console.error('Ремонт номеров:', error); return; }
        const until = new Map(data.map(r => [r.id, r.repair_until]));
        for (const room of (buildings || []).flatMap(b => b.rooms || [])) {
            if (until.has(room.id)) { room.status = 'maintenance'; room.repair_until = until.get(room.id); }
            else if (room.status === 'maintenance') { room.status = 'active'; room.repair_until = null; }
        }
    }

    // Строка «Не предлагаются: №5 — на ремонте до 15.01»: номер не пропадает молча
    const note = rooms => rooms.length ? `<div class="text-xs px-3 pb-2" style="color:#7c4a1e">${e(tf('room_repair_hidden', 'Не предлагаются'))}: ${
        rooms.map(r => `№${e(r.number)} — ${e(label(r))}`).join(', ')}</div>` : '';

    // Кто уже стоит в номере до этой даты — их придётся переселить
    async function people(roomId, until) {
        const { data, error } = await Layout.db.from('residents')
            .select('guest_name, check_in, check_out, vaishnavas(spiritual_name, first_name, last_name), bookings(name, contact_name)')
            .eq('room_id', roomId).in('status', ['confirmed', 'booked'])
            .lt('check_in', until).or(`check_out.is.null,check_out.gt.${today()}`).order('check_in');
        if (error) { Layout.handleError(error, 'Ремонт номера'); return []; }
        return data.map(r => {
            const v = r.vaishnavas;
            const name = v?.spiritual_name || `${v?.first_name || ''} ${v?.last_name || ''}`.trim()
                || r.guest_name || r.bookings?.name || r.bookings?.contact_name || '—';
            return `${name}, ${fmt(r.check_in)}–${r.check_out ? fmt(r.check_out) : '…'}`;
        });
    }

    // Окно «Ремонт»: возвращает дату (YYYY-MM-DD) или null, если передумали
    function ask({ id, number, repair_until }) {
        return new Promise(resolve => {
            const dlg = document.createElement('dialog');
            dlg.className = 'modal';
            const min = new Date(); min.setDate(min.getDate() + 1);
            dlg.innerHTML = `<div class="modal-box max-w-sm">
                <h3 class="font-bold text-lg mb-3">${e(tf('room_repair_title', 'Ремонт: номер %s').replace('%s', number))}</h3>
                <label class="block text-sm mb-1" for="roomRepairDate">${e(tf('room_repair_until', 'С какого дня номер снова можно занимать (примерно)'))}</label>
                <input type="date" id="roomRepairDate" class="input input-bordered w-full" min="${DateUtils.toISO(min)}" value="${e(repair_until || '')}">
                <div class="text-xs mt-2">${e(tf('room_repair_hint', 'До этого дня номер не предлагается в брони, с этого дня — снова предлагается.'))}</div>
                <div class="text-sm mt-3" data-people aria-live="polite"></div>
                <div class="modal-action">
                    <button type="button" class="btn btn-sm btn-ghost" data-no>${e(tf('cancel', 'Отмена'))}</button>
                    <button type="button" class="btn btn-sm btn-primary" data-ok>${e(tf('room_repair_save', 'Поставить ремонт'))}</button>
                </div></div>`;
            document.body.appendChild(dlg);
            const input = dlg.querySelector('input'), box = dlg.querySelector('[data-people]');
            const good = () => input.value > today();
            let result = null;
            const check = async () => {
                const d = input.value;
                if (!good()) { box.innerHTML = ''; return; }
                const list = await people(id, d);
                if (input.value !== d) return;
                box.innerHTML = list.length ? `<b>⚠ ${e(tf('room_repair_people', 'До этого дня в номере уже стоят люди, их нужно переселить:'))}</b>${
                    list.map(x => `<div>${e(x)}</div>`).join('')}` : '';
            };
            input.addEventListener('change', check);
            dlg.querySelector('[data-no]').addEventListener('click', () => dlg.close());
            dlg.querySelector('[data-ok]').addEventListener('click', () => {
                if (!good()) { box.innerHTML = `<span class="text-error">${e(tf('room_repair_need_date', 'Укажите дату позже сегодняшней'))}</span>`; input.focus(); return; }
                result = input.value;
                dlg.close();
            });
            dlg.addEventListener('close', () => { dlg.remove(); resolve(result); });
            dlg.showModal();
            check();
        });
    }

    return { closed, label, refresh, note, ask };
})();
window.RoomRepair = RoomRepair;
