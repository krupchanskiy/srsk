// Контакты брони (ВГ 27.12.2026, мигр. 997): «Контакт гостя» и «Кто договаривался от нас» с каналом.
// Общее для окна брони в шахматке, окна группы (js/group-booking.js) и «Бронирований».
//   BookingContact.fill(whoSel, viaSel, { by, via })  — by не передан → текущий пользователь
//   BookingContact.handledText(whoSel, viaSel)        — «Ванамали Гопал дас · WhatsApp» для свёрнутой строки
//   BookingContact.phoneHtml / telegramHtml / viaHtml — ссылки для карточки
const BookingContact = (() => {
    const tr = (key, fallback) => { const v = Layout.t(key); return !v || v === key ? fallback : v; };
    const e = s => Layout.escapeHtml(s ?? '');
    const VIA = { whatsapp: 'WhatsApp', telegram: 'Телеграм', phone: 'Звонок', email: 'Почта', in_person: 'Лично' };
    const COLS = 'id, spiritual_name, first_name, last_name';
    const nameOf = v => v ? (v.spiritual_name || `${v.first_name || ''} ${v.last_name || ''}`).trim() : '';
    const viaLabel = via => VIA[via] ? tr('booking_via_' + via, VIA[via]) : '';

    // Команда и менеджеры CRM (у них отметки «команда» может не быть)
    let staff = null;
    async function loadStaff() {
        if (staff) return staff;
        const [team, crm] = await Promise.all([
            Layout.db.from('vaishnavas').select(COLS).eq('is_team_member', true).eq('is_deleted', false),
            Layout.db.from('crm_manager_queue').select('manager_id').eq('is_active', true)
        ]);
        if (team.error) throw team.error;
        const list = team.data || [];
        await addMissing(list, (crm.data || []).map(m => m.manager_id));
        return staff = list;
    }
    async function addMissing(list, ids) {
        const need = [...new Set(ids)].filter(id => id && !list.some(v => v.id === id));
        if (!need.length) return;
        const { data } = await Layout.db.from('vaishnavas').select(COLS).in('id', need);
        list.push(...(data || []));
    }

    async function fill(whoSel, viaSel, { by, via } = {}) {
        const me = window.currentUser?.vaishnava_id || '';
        const want = by === undefined ? me : (by || '');
        viaSel.innerHTML = '<option value="">—</option>'
            + Object.keys(VIA).map(k => `<option value="${k}">${e(viaLabel(k))}</option>`).join('');
        viaSel.value = via || '';
        // Выбранный — в списке сразу: сохранят раньше, чем придёт команда, — человек не потеряется
        whoSel.innerHTML = '<option value="">—</option>'
            + (want ? `<option value="${e(want)}">${e(want === me ? window.currentUser.name : '…')}</option>` : '');
        whoSel.value = want;
        try {
            const list = await loadStaff();
            const cur = whoSel.value;
            await addMissing(list, [cur, me]);
            const now = whoSel.value;   // окно могли открыть уже на другой брони
            if (now && !list.some(v => v.id === now)) return;
            whoSel.innerHTML = '<option value="">—</option>' + list.slice()
                .sort((a, b) => nameOf(a).localeCompare(nameOf(b), 'ru'))
                .map(v => `<option value="${v.id}">${e(nameOf(v))}</option>`).join('');
            whoSel.value = now;
        } catch (err) { console.warn('Кто договаривался:', err); }
    }

    const picked = sel => sel.value ? sel.selectedOptions[0]?.textContent || '' : '';
    const handledText = (whoSel, viaSel) => [picked(whoSel), picked(viaSel)].filter(Boolean).join(' · ');

    // Гость уже уехал — о пустом контакте не предупреждаем (ВГ 27.12)
    const isPast = checkOut => !!checkOut && checkOut < DateUtils.toISO(new Date());

    // ---------- ссылки ----------
    // «8 926 …» — российский номер, для ссылок нужен код страны; без кода страны (10 цифр) чат не открыть
    const digits = p => String(p || '').replace(/\D/g, '').replace(/^8(\d{10})$/, '7$1');
    const link = (href, text) => `<a class="link" href="${e(href)}" target="_blank" rel="noopener">${e(text)}</a>`;
    // Телеграм пишут как @имя, имя, ссылку или телефон
    function telegramHref(tg) {
        const s = String(tg || '').trim();
        const name = s.replace(/^(https?:\/\/)?(www\.)?(t\.me|telegram\.me)\//i, '').replace(/^@/, '');
        if (/^[a-z]\w{3,}$/i.test(name)) return 'https://t.me/' + name;
        return /^\+?[\d\s()-]{11,}$/.test(name) ? 'https://t.me/+' + digits(name) : null;
    }
    const phoneHtml = p => digits(p).length >= 7 ? `<a class="link" href="tel:${digits(p).length > 10 ? '+' : ''}${digits(p)}">${e(p)}</a>` : e(p);
    const telegramHtml = tg => telegramHref(tg) ? link(telegramHref(tg), tg) : e(tg);
    // Канал — ссылкой в чат с гостем, если есть куда писать
    function viaHtml(via, phone, tg) {
        const d = digits(phone);
        const href = via === 'whatsapp' && d.length >= 11 ? 'https://wa.me/' + d
            : via === 'telegram' ? telegramHref(tg) || (d.length >= 11 ? 'https://t.me/+' + d : null) : null;
        return href ? link(href, viaLabel(via)) : e(viaLabel(via));
    }

    // Кто договаривался — для карточки «Бронирований»: в ответе get_booking_details этих полей нет
    async function load(bookingId) {
        const { data: b, error } = await Layout.db.from('bookings')
            .select('contact_telegram, handled_by, contact_via').eq('id', bookingId).maybeSingle();
        if (error || !b) return {};
        const { data: v } = b.handled_by
            ? await Layout.db.from('vaishnavas').select(COLS).eq('id', b.handled_by).maybeSingle() : {};
        return { ...b, handled_name: nameOf(v) };
    }

    return { tr, isPast, fill, handledText, viaLabel, phoneHtml, telegramHtml, viaHtml, load };
})();
