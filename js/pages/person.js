// Профиль вайшнава
// Управление данными персоны, регистрациями на ретриты

const t = key => Layout.t(key);
const e = str => Layout.escapeHtml(str);
let person = null;
let registrations = [];
let personDeals = [];        // сделки CRM человека — итог по ретриту в «Истории ретритов»
let retreatBalances = {};    // retreat_id -> баланс из фин. журнала
let children = [];
let departments = [];
let teamMembers = [];
let spiritualTeachers = [];
let buildings = [];
let residentCategories = [];
let permanentResident = null;
let isEditMode = false;

const today = DateUtils.toISO(new Date());

// Страны
const COUNTRIES = [
    { code: 'RU', ru: 'Россия', en: 'Russia', hi: 'रूस' },
    { code: 'IN', ru: 'Индия', en: 'India', hi: 'भारत' },
    { code: 'UA', ru: 'Украина', en: 'Ukraine', hi: 'यूक्रेन' },
    { code: 'BY', ru: 'Беларусь', en: 'Belarus', hi: 'बेलारूस' },
    { code: 'KZ', ru: 'Казахстан', en: 'Kazakhstan', hi: 'कजाखस्तान' },
    { code: 'UZ', ru: 'Узбекистан', en: 'Uzbekistan', hi: 'उज़्बेकिस्तान' },
    { code: 'DE', ru: 'Германия', en: 'Germany', hi: 'जर्मनी' },
    { code: 'US', ru: 'США', en: 'USA', hi: 'अमेरिका' },
    { code: 'IL', ru: 'Израиль', en: 'Israel', hi: 'इज़राइल' },
    { code: 'GB', ru: 'Великобритания', en: 'United Kingdom', hi: 'यूनाइटेड किंगडम' }
];

async function init() {
    await Layout.init({ module: 'housing', menuId: 'vaishnavas', itemId: 'vaishnavas_all' });

    const params = new URLSearchParams(window.location.search);
    const personId = params.get('id');

    if (!personId) {
        window.location.href = 'index.html';
        return;
    }

    Layout.showLoader();
    // Сначала загружаем справочники, чтобы select'ы были заполнены
    await Promise.all([
        loadDepartments(),
        loadBuildingsAndRooms(),
        loadResidentCategories()
    ]);
    populateCountriesList();
    // Потом загружаем человека (renderPerson установит значения в select'ы)
    await loadPerson(personId);
    // Параллельно загружаем историю, размещение и детей
    await Promise.all([
        loadRegistrations(personId),
        loadPermanentResident(personId),
        loadChildren(personId),
        loadFamily(personId),
        loadDeptHistory(personId),
        loadStayHistory(personId),
        loadDuplicates(personId)
    ]);
    Layout.hideLoader();

    // Пришли с «Прасада» по значку «⚠ без департамента» / «⚠ без даты рождения» — сразу правка на нужном поле
    const editField = { department: 'editDepartment', birth_date: 'editBirthDate' }[params.get('edit')];
    if (editField && canEditProfile()) {
        enterEditMode();
        const select = document.getElementById(editField);
        select.scrollIntoView({ block: 'center' });
        select.focus();
    }
}

async function loadPerson(personId) {
    const { data, error } = await Layout.db
        .from('vaishnavas')
        .select('*, departments:fin_departments!vaishnavas_department_id_fkey(id, name_ru:name, color), senior:vaishnavas!senior_id(id, spiritual_name, first_name, last_name), parent:vaishnavas!parent_id(id, spiritual_name, first_name, last_name)')
        .eq('id', personId)
        .maybeSingle();

    if (error || !data) {
        console.error('Error loading person:', error);
        window.location.href = 'index.html';
        return;
    }

    person = data;
    await Promise.all([loadPassport(), loadForm3()]);
    renderPerson();
    applyEditPermissions();
}

// Номер паспорта — в vaishnava_documents, видят только суперпользователи (Form III, ВГ 16.11)
let passportNumber = null;
async function loadPassport() {
    passportNumber = null;
    if (!window.currentUser?.is_superuser) return;
    const { data } = await Layout.db.from('vaishnava_documents')
        .select('passport_number').eq('vaishnava_id', person.id).maybeSingle();
    passportNumber = data?.passport_number || null;
}

// Анкеты Form III человека: номер, заезд, подача, выезд (только суперпользователи)
let form3Entries = [];
async function loadForm3() {
    form3Entries = [];
    if (!window.currentUser?.is_superuser) return;
    const { data, error } = await Layout.db.from('form3_entries')
        .select('id, form3_id, arrival_date, expected_checkout, submitted_at, checkout_marked_at')
        .eq('vaishnava_id', person.id).order('arrival_date', { ascending: false });
    if (error) { Layout.handleError(error, 'Form III'); return; }
    form3Entries = data || [];
}

function renderForm3() {
    const block = document.getElementById('form3Block');
    block.classList.toggle('hidden', !window.currentUser?.is_superuser);
    if (!window.currentUser?.is_superuser) return;
    const fmt = iso => iso ? DateUtils.parseDate(iso.slice(0, 10)).toLocaleDateString('ru-RU') : '—';
    const rows = form3Entries.map(en => `<div class="flex flex-wrap items-center gap-2">
        ${en.form3_id
            ? `<span class="font-mono font-semibold">${Layout.escapeHtml(en.form3_id)}</span>`
            : '<span class="opacity-60">не подана</span>'}
        <span class="opacity-70">заезд ${fmt(en.arrival_date)}${en.expected_checkout ? ' → ' + fmt(en.expected_checkout) : ''}</span>
        ${en.checkout_marked_at ? '<span class="badge badge-sm">выезд отмечен</span>' : (en.form3_id ? '<span class="badge badge-sm badge-warning">выезд не отмечен</span>' : '')}
        <button type="button" class="btn btn-xs btn-ghost" data-form3-edit="${en.id}">${en.form3_id ? 'изменить' : 'вписать номер'}</button>
    </div>`).join('');
    document.getElementById('form3List').innerHTML = (rows || '<div class="opacity-60">анкет нет</div>') +
        `<div class="flex gap-2 mt-1"><button type="button" class="btn btn-xs btn-outline" data-form3-add>+ Добавить анкету</button>
         <span class="btn btn-xs btn-ghost btn-circle cursor-help" title="Вписали номер анкеты — потом в разделе Form III нажмите «Синхронизировать с порталом»: паспорт, виза и фото подтянутся с портала">?</span>
         <a class="btn btn-xs btn-ghost" href="../reception/form3.html">Раздел Form III</a></div>`;
}

function askForm3Id(current) {
    const id = prompt('Номер анкеты Form III с портала (например 161126HACGQH):', current || '');
    if (id == null) return null;
    const v = id.trim().toUpperCase();
    if (v && !/^[0-9A-Z]{8,20}$/.test(v)) { Layout.showNotification('Номер анкеты выглядит неверно', 'error'); return null; }
    return v;
}

document.addEventListener('click', async (ev) => {
    const edit = ev.target.closest('[data-form3-edit]');
    const add = ev.target.closest('[data-form3-add]');
    if (!edit && !add) return;
    let error;
    if (edit) {
        const en = form3Entries.find(x => x.id === edit.dataset.form3Edit);
        const id = askForm3Id(en?.form3_id);
        if (id == null) return;
        ({ error } = await Layout.db.from('form3_entries').update({
            form3_id: id || null,
            submitted_at: id ? (en.submitted_at || new Date().toISOString()) : null,
            submitted_by: id ? window.currentUser.vaishnava_id : null,
            updated_at: new Date().toISOString()
        }).eq('id', en.id));
    } else {
        const id = askForm3Id('');
        if (!id) return;
        const arr = prompt('Дата заезда по анкете (ДД.ММ.ГГГГ):');
        const m = arr && arr.trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
        if (!m) { Layout.showNotification('Дата нужна в виде ДД.ММ.ГГГГ', 'error'); return; }
        const iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
        ({ error } = await Layout.db.from('form3_entries').insert({
            vaishnava_id: person.id, form3_id: id, arrival_date: iso,
            submitted_at: new Date().toISOString(), submitted_by: window.currentUser.vaishnava_id
        }));
    }
    if (error) { Layout.handleError(error, 'Form III'); return; }
    await loadForm3();
    renderForm3();
});

// Проверка прав на редактирование профиля
function canEditProfile() {
    if (!person || !window.currentUser) return false;
    const isOwnProfile = person.id === window.currentUser.vaishnava_id;
    if (isOwnProfile) {
        return window.hasPermission && window.hasPermission('edit_own_profile');
    } else {
        return window.hasPermission && window.hasPermission('edit_vaishnava');
    }
}

function applyEditPermissions() {
    // Если авторизация ещё не завершилась — ждём событие authReady
    if (!window.currentUser) {
        window.addEventListener('authReady', () => applyEditPermissions(), { once: true });
        return;
    }
    const canEdit = canEditProfile();
    const editBtn = document.getElementById('editPersonBtn');
    const deleteBtn = document.getElementById('deletePersonBtn');

    if (editBtn) editBtn.style.display = canEdit ? '' : 'none';
    // Удаление доступно только с правом edit_vaishnava (не своего профиля)
    const canDelete = window.hasPermission && window.hasPermission('edit_vaishnava');
    if (deleteBtn) deleteBtn.style.display = canDelete ? '' : 'none';

    // Кнопка приглашения: показать если нет аккаунта и есть права manage_users
    updateInviteButton();
}

async function loadDepartments() {
    const [deptData, teamRes, teachersRes, knownTeachersRes] = await Promise.all([
        // Департаменты — из Финансов → Справочники; без кэша, чтобы переименование было видно сразу
        Layout.db.from('fin_departments').select('id, name_ru:name, color, for_people').order('name')
            .then(({ data, error }) => { if (error) console.error('Error loading departments:', error); return data; }),
        Utils.fetchAll((from, to) => Layout.db.from('vaishnavas').select('id, spiritual_name, first_name, last_name')
            .in('status', ['team', 'volunteer']).eq('is_deleted', false).order('spiritual_name').range(from, to)),
        Utils.fetchAll((from, to) => Layout.db.from('vaishnavas').select('spiritual_teacher')
            .not('spiritual_teacher', 'is', null).eq('is_deleted', false).range(from, to)),
        Layout.db.from('spiritual_teachers').select('name_ru, name_en').order('sort_order')
    ]);
    departments = deptData || [];
    teamMembers = teamRes.data || [];
    // Объединяем известных гуру + уникальные из БД вайшнавов
    const knownGurus = (knownTeachersRes.data || []).map(t => Layout.currentLang === 'en' ? t.name_en : t.name_ru);
    const customTeachers = (teachersRes.data || []).map(v => v.spiritual_teacher).filter(Boolean);
    spiritualTeachers = [...new Set([...knownGurus, ...customTeachers])];
    populateDepartmentsSelect();
    populateSeniorsSelect();
}

async function loadRegistrations(personId) {
    const { data } = await Layout.db
        .from('retreat_registrations')
        .select(`
            *,
            retreats(id, name_ru, name_en, name_hi, start_date, end_date),
            guest_transfers(*),
            guest_accommodations(*)
        `)
        .eq('vaishnava_id', personId)
        .eq('is_deleted', false)
        .order('created_at', { ascending: false });
    registrations = data || [];

    // Load residents (actual accommodation) for each registration
    if (registrations.length > 0) {
        const retreatIds = registrations.map(r => r.retreat_id).filter(Boolean);
        if (retreatIds.length > 0) {
            const { data: residentsData } = await Layout.db
                .from('residents')
                .select('id, retreat_id, room_id, check_in, check_out, status, has_meals, breakfast, lunch, meal_start_date, meal_end_date, category_id, resident_categories:category_id(id, slug, color, name_ru, name_en, name_hi), rooms(number, buildings(name_ru, name_en, name_hi))')
                .eq('vaishnava_id', personId)
                .in('retreat_id', retreatIds)
                .in('status', ['confirmed', 'checked_out'])
                .order('check_in');

            // Брони ретрита: у человека их может быть несколько (переезд, повторный приезд) —
            // показываем все. reg.resident — главная: текущая, иначе ближайшая, иначе последняя
            if (residentsData) {
                const today = DateUtils.toISO(new Date());
                registrations.forEach(reg => {
                    reg.residents = residentsData.filter(res => res.retreat_id === reg.retreat_id);
                    const active = reg.residents.filter(res => res.status === 'confirmed');
                    reg.resident = active.find(res => res.check_in <= today && (!res.check_out || res.check_out >= today))
                        || active.find(res => res.check_in > today)
                        || reg.residents[reg.residents.length - 1] || null;
                });
            }

            // Особые потребности — из сделок CRM (ТЗ 2.3)
            const { data: deals } = await Layout.db.from('crm_deals')
                .select('retreat_id, special_needs')
                .eq('vaishnava_id', personId).in('retreat_id', retreatIds)
                .neq('status', 'cancelled').not('special_needs', 'is', null);
            (deals || []).forEach(d => {
                const needs = d.special_needs?.trim();
                if (!needs) return;
                const reg = registrations.find(r => r.retreat_id === d.retreat_id);
                if (reg) reg.special_needs = needs;
            });
        }
    }

    await loadPersonDeals(personId);
    renderRegistrations();
    toggleTeamSections();
}

// Сделки не удаляются (только уходят с канбана) — карточка человека показывает
// их итог: стадия, условия, деньги, отказ, ссылка на переписку
async function loadPersonDeals(personId) {
    const { data } = await Layout.db.from('crm_deals')
        .select('id, retreat_id, status, cancellation_reason, cancellation_note, reason:cancellation_reason_id(name_ru, name_en, name_hi), checklist_accommodation, checklist_meals, manager:manager_id(spiritual_name, first_name, last_name), retreats!crm_deals_retreat_id_fkey(id, name_ru, name_en, name_hi, start_date, end_date), crm_communications(count), promises:crm_communications(summary, due_date, created_at, type)')
        .eq('vaishnava_id', personId)
        .eq('promises.type', 'payment_promise')
        .order('created_at', { ascending: false });
    personDeals = data || [];

    // Деньги — из фин. журнала, как в «Участниках и оплатах»; без фин. прав не показываем
    retreatBalances = {};
    if (!window.hasPermission?.('fin_admin') && !window.hasPermission?.('fin_observer')) return;
    const ids = [...new Set([...registrations, ...personDeals].map(x => x.retreat_id).filter(Boolean))];
    const res = await Promise.all(ids.map(rid =>
        Layout.db.rpc('fin_get_participant_balance', { p_participant: personId, p_retreat: rid })));
    res.forEach((r, i) => { if (!r.error && r.data) retreatBalances[ids[i]] = r.data; });
    await loadPersonLoan(personId);
}

// Взято в долг у ШРСК и ещё не возвращено (1022) — «Счета → Должники»
async function loadPersonLoan(personId) {
    const { data } = await Layout.db.rpc('fin_debtors', { p_person: personId });
    const sums = {};
    (data || []).forEach(r => { sums[r.currency_code] = Math.round(((sums[r.currency_code] || 0) + Number(r.amount)) * 100) / 100; });
    const debt = Object.entries(sums).filter(([, v]) => v > 0).map(([c, v]) => formatDealMoney(v, c)).join(' · ');
    const el = document.getElementById('loanBanner');
    el.classList.toggle('hidden', !debt);
    el.textContent = debt ? `Взято в долг у ШРСК, ещё не возвращено: ${debt}` : '';
}

function formatDealMoney(amount, currency) {
    const symbols = { INR: '₹', RUB: '₽', USD: '$', EUR: '€' };
    const n = Number(amount || 0).toLocaleString('ru-RU', { maximumFractionDigits: 0 });
    return `${symbols[currency] || currency || ''} ${n}`;
}

// Блок «Сделка» для ретрита: стадия CRM, менеджер, условия, деньги, причина отказа
function renderDealSummary(retreatId) {
    const deal = personDeals.find(d => d.retreat_id === retreatId);
    const bal = retreatBalances[retreatId];
    if (!deal && !bal) return '';
    const rows = [];

    if (deal) {
        const stages = { lead: 'Заявка', working: 'В работе', invoiced: 'Выставлен счёт', booked: 'Оплачена бронь', checklist: 'Чек лист', ready: 'Готов', completed: 'Завершён', cancelled: 'Отменён' };
        const manager = deal.manager ? (deal.manager.spiritual_name || `${deal.manager.first_name || ''} ${deal.manager.last_name || ''}`.trim()) : '';
        rows.push(`<div><span class="opacity-60">Стадия:</span> <span class="${deal.status === 'cancelled' ? 'text-error' : ''}">${stages[deal.status] || e(deal.status)}</span>${manager ? ` <span class="opacity-60">· менеджер</span> ${e(manager)}` : ''}</div>`);

        if (deal.status === 'cancelled') {
            const reasons = { changed_mind: 'передумал', financial: 'финансы', visa: 'виза', health: 'здоровье', rescheduled: 'перенёс', no_response: 'не отвечает', other: 'другое' };
            // причина живёт в справочнике (cancellation_reason_id, мигр. 675);
            // текстовое поле — от старых отказов, читаем его только как запасное
            const причина = deal.reason ? e(Layout.getName(deal.reason))
                : deal.cancellation_reason ? (reasons[deal.cancellation_reason] || e(deal.cancellation_reason))
                : '<span class="text-warning">не указана</span>';
            rows.push(`<div><span class="opacity-60">Причина отказа:</span> ${причина}${
                deal.cancellation_note ? ` <span class="opacity-60">—</span> ${e(deal.cancellation_note)}` : ''}</div>`);
        } else {
            const acc = { guest_house: 'Гостевой дом ШРСК', staff_house: 'Служебные дома ШРСК', partner_hotel: 'Отель-партнёр', self: 'Сам организует' };
            const meals = { in_ashram: 'В ашраме', self: 'Сам' };
            const parts = [];
            if (acc[deal.checklist_accommodation]) parts.push(`<span class="opacity-60">проживание:</span> ${acc[deal.checklist_accommodation]}`);
            if (meals[deal.checklist_meals]) parts.push(`<span class="opacity-60">питание:</span> ${meals[deal.checklist_meals]}`);
            if (parts.length) rows.push(`<div>${parts.join(' · ')}</div>`);
        }
    }

    if (bal) {
        const cur = bal.currency;
        const blocks = Object.values(bal.blocks || {});
        const charged = blocks.reduce((s, b) => s + Number(b.charged || 0), 0) + Number(bal.general_charged || 0);
        const paid = blocks.reduce((s, b) => s + Number(b.paid || 0), 0) + Number(bal.general_paid || 0);
        const net = Number(bal.net || 0);
        let result = '<span class="text-success">рассчитан полностью</span>';
        if (net > 0.5) result = `<span class="text-error font-medium">долг ${formatDealMoney(net, cur)}</span>`;
        else if (net < -0.5) result = `<span class="text-warning font-medium">аванс ${formatDealMoney(-net, cur)}</span>`;
        if (charged > 0.5 || paid > 0.5 || Math.abs(net) > 0.5) {
            rows.push(`<div><span class="opacity-60">Начислено</span> ${formatDealMoney(charged, cur)} · <span class="opacity-60">оплачено</span> ${formatDealMoney(paid, cur)} · ${result}</div>`);
        }
    }

    // Договорённость об оплате (674) — последняя запись менеджера
    const promise = (deal?.promises || []).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    if (promise) {
        rows.push(`<div><span class="opacity-60">Договорённость об оплате:</span> ${e(promise.summary)}${promise.due_date ? ` <span class="opacity-60">· деньги к</span> ${formatDate(promise.due_date)}` : ''}</div>`);
    }

    if (deal) {
        const comms = deal.crm_communications?.[0]?.count || 0;
        rows.push(`<div><a class="link link-primary" href="../crm/deal.html?id=${deal.id}" onclick="event.stopPropagation()">Открыть сделку${comms ? ` · переписка (${comms})` : ''} →</a></div>`);
    }

    return `
        <div class="detail-section">
            <div class="detail-label">📑 Сделка</div>
            <div class="text-sm space-y-1">${rows.join('')}</div>
        </div>
    `;
}

function renderPerson() {
    if (!person) return;

    const fullName = [person.first_name, person.last_name].filter(Boolean).join(' ') || t('no_name');
    const initials = (person.first_name?.[0] || '') + (person.last_name?.[0] || '');

    // Breadcrumb
    document.getElementById('breadcrumbName').textContent = person.spiritual_name || fullName;

    // View mode - Name
    if (person.spiritual_name) {
        document.getElementById('viewName').textContent = person.spiritual_name;
        document.getElementById('viewSecondaryName').textContent = fullName !== t('no_name') ? fullName : '';
    } else {
        document.getElementById('viewName').textContent = fullName;
        document.getElementById('viewSecondaryName').textContent = '';
    }
    // Черновая карточка (842) — пометка у имени, пока нет паспорта и гражданства
    if (person.is_draft) {
        const tt = (k, f) => { const v = t(k); return !v || v === k ? f : v; };
        document.getElementById('viewName').insertAdjacentHTML('beforeend',
            ` <span class="badge badge-ghost align-middle" title="${Layout.escapeHtml(tt('vaishnavas_draft_hint', ''))}">${Layout.escapeHtml(tt('vaishnavas_draft_badge', 'черновая'))}</span>`);
    }

    // Edit mode - Name
    document.getElementById('editFirstName').value = person.first_name || '';
    document.getElementById('editLastName').value = person.last_name || '';
    document.getElementById('editSpiritualName').value = person.spiritual_name || '';

    // Avatar
    const avatarEl = document.getElementById('personAvatar');
    const deletePhotoBtn = document.getElementById('deletePhotoBtn');
    if (person.photo_url) {
        if (avatarEl && avatarEl.tagName !== 'IMG') {
            const img = document.createElement('img');
            img.src = person.photo_url;
            img.alt = '';
            img.className = 'person-avatar-lg object-cover';
            img.id = 'personAvatar';
            avatarEl.replaceWith(img);
        } else if (avatarEl.tagName === 'IMG') {
            avatarEl.src = person.photo_url;
        }
        deletePhotoBtn.classList.remove('hidden');
    } else {
        if (avatarEl && avatarEl.tagName === 'IMG') {
            const div = document.createElement('div');
            div.className = 'person-avatar-lg';
            div.id = 'personAvatar';
            div.textContent = initials.toUpperCase() || '?';
            avatarEl.replaceWith(div);
        } else if (avatarEl) {
            avatarEl.textContent = initials.toUpperCase() || '?';
        }
        deletePhotoBtn.classList.add('hidden');
    }
    renderFrroPhoto();

    // Badges
    const badgesEl = document.getElementById('personBadges');
    let badges = [];
    const status = personStatus();
    badges.push(`<span class="badge ${STATUS_BADGE[status]}">${statusLabel(status)}</span>`);
    if (status !== 'guest' && person.departments) {
        const dept = person.departments;
        const c = Utils.safeColor(dept.color);
        badges.push(`<span class="badge" style="background-color: ${c}20; color: ${c}; border-color: ${c}">${Layout.getName(dept)}</span>`);
    }
    badgesEl.innerHTML = badges.join('');

    // Contact info - view
    renderViewPhone();
    renderViewEmail();
    renderViewTelegram();
    document.getElementById('viewCountry').textContent = getCountryName(person.country) || person.country || '—';
    document.getElementById('viewCity').textContent = person.city || '—';

    // Contact info - edit
    document.getElementById('editPhone').value = person.phone || '';
    document.getElementById('editHasWhatsapp').checked = person.has_whatsapp || false;
    document.getElementById('editEmail').value = person.email || '';
    document.getElementById('editTelegram').value = person.telegram || '';
    document.getElementById('editCountry').value = getCountryName(person.country) || '';
    document.getElementById('editCity').value = person.city || '';

    // Personal info - view
    document.getElementById('viewGender').textContent = person.gender ? t(person.gender) : '—';
    document.getElementById('viewBirthDate').textContent = person.birth_date ? formatDate(person.birth_date) : '—';
    renderChildConfirmed();
    document.getElementById('viewIndiaExperience').textContent = person.india_experience || '—';
    document.getElementById('viewSpiritualTeacher').textContent = person.spiritual_teacher || '—';

    // Personal info - edit
    document.getElementById('editGender').value = person.gender || '';
    document.getElementById('editBirthDate').value = person.birth_date || '';
    document.getElementById('editChildConfirmed').checked = !!person.child_confirmed_at;
    document.getElementById('editIndiaExperience').value = person.india_experience || '';
    document.getElementById('editSpiritualTeacher').value = person.spiritual_teacher || '';

    // Team section
    editStatus = personStatus();
    renderStatusPicker();
    document.getElementById('viewDepartment').textContent = person.departments ? Layout.getName(person.departments) : '—';
    document.getElementById('editDepartment').value = person.department_id || '';
    document.getElementById('deptFromWrap').classList.add('hidden');
    document.getElementById('viewService').textContent = person.service || '—';
    document.getElementById('editService').value = person.service || '';
    const seniorName = person.senior ? getVaishnavName(person.senior) : '—';
    document.getElementById('viewSenior').textContent = seniorName;
    document.getElementById('editSenior').value = person.senior_id || '';
    populateSeniorsSelect(); // Обновляем список старших
    if (person.senior_id) document.getElementById('editSenior').value = person.senior_id;
    document.getElementById('passportBlock').classList.toggle('hidden', !window.currentUser?.is_superuser);
    document.getElementById('viewPassport').textContent = passportNumber || '—';
    document.getElementById('editPassport').value = passportNumber || '';
    renderForm3();

    // Виза
    const visaTypes = { tourist: t('person_visa_tourist'), business: t('person_visa_business'), volunteer: t('person_visa_volunteer'), religious: t('person_visa_religious'), other: t('person_visa_other') };
    document.getElementById('viewVisaType').textContent = person.visa_type ? (visaTypes[person.visa_type] || '—') : '—';
    document.getElementById('editVisaType').value = person.visa_type || '';
    document.getElementById('viewVisaExpiry').textContent = person.visa_expiry ? formatDate(person.visa_expiry) : '—';
    document.getElementById('editVisaExpiry').value = person.visa_expiry || '';

    // Индийский телефон
    document.getElementById('viewIndianPhone').textContent = person.indian_phone ? '+91 ' + person.indian_phone : '—';
    document.getElementById('editIndianPhone').value = person.indian_phone || '';
    document.getElementById('editIndianPhoneWhatsapp').checked = person.indian_phone_whatsapp || false;
    document.getElementById('viewIndianPhoneWhatsapp').classList.toggle('hidden', !person.indian_phone_whatsapp);

    const statusBadge = document.getElementById('teamBadgeView');
    statusBadge.className = `badge view-only ${STATUS_BADGE[personStatus()]}`;
    statusBadge.textContent = statusLabel(personStatus());

    // Show/hide team-specific sections
    toggleTeamSections();
    renderIncompleteBanner();

    // Notes
    document.getElementById('viewNotes').textContent = person.notes || '—';
    document.getElementById('editNotes').value = person.notes || '';

    // Parent section
    const parentSection = document.getElementById('parentSection');
    if (person.parent_id && person.parent) {
        parentSection.classList.remove('hidden');
        const parentLink = document.getElementById('parentLink');
        parentLink.textContent = getVaishnavName(person.parent);
        parentLink.href = `person.html?id=${person.parent.id}`;
    } else {
        parentSection.classList.add('hidden');
    }

    // Hide children section if this person IS a child
    document.getElementById('childrenSection').style.display = person.parent_id ? 'none' : 'block';
}

// Статус человека: Гость / Волонтёр / Команда (vaishnavas.status, ВГ 02.10).
// is_team_member база держит сама: = (status = 'team')
const STATUS_BADGE = { guest: 'badge-ghost', volunteer: 'badge-warning', team: 'badge-success' };
let editStatus = 'guest';

function tr(key, fallback) {
    const v = t(key);
    return v === key ? fallback : v;
}

function statusLabel(status) {
    const fallback = { guest: 'Гость', volunteer: 'Волонтёр', team: 'Команда' }[status];
    return tr('person_status_' + status, fallback);
}

function personStatus() {
    return person?.status || (person?.is_team_member ? 'team' : 'guest');
}

// Менять статус может админ и не в своём профиле
function canAssignStatus() {
    return person?.id !== window.currentUser?.vaishnava_id && !!window.hasPermission?.('edit_vaishnava');
}

function renderStatusPicker() {
    const picker = document.getElementById('statusPicker');
    picker.querySelectorAll('[data-status]').forEach(btn => {
        const active = btn.dataset.status === editStatus;
        btn.classList.toggle('btn-active', active);
        btn.classList.toggle('btn-neutral', active);
    });
    if (!picker._delegated) {
        picker._delegated = true;
        picker.addEventListener('click', (ev) => {
            const btn = ev.target.closest('[data-status]');
            if (!btn) return;
            editStatus = btn.dataset.status;
            renderStatusPicker();
            toggleTeamSections();
        });
    }
}

function toggleTeamSections() {
    const status = isEditMode ? editStatus : personStatus();
    const serving = status !== 'guest';
    const canAssign = isEditMode && canAssignStatus();

    // Гостю блок служения не нужен; админ в правке видит его ради переключателя статуса
    document.getElementById('teamSection').style.display = serving || canAssign ? 'block' : 'none';
    document.getElementById('statusPickerWrap').style.display = canAssign ? '' : 'none';
    document.getElementById('serviceFields').style.display = serving ? '' : 'none';
    // Суперпользователю — и у гостя-иностранца: паспорт и Form III (ВГ 16.11)
    const foreignForSuper = window.currentUser?.is_superuser && person?.citizenship !== 'IND';
    document.getElementById('docsSection').style.display = serving || foreignForSuper ? 'block' : 'none';
}

function renderViewPhone() {
    const el = document.getElementById('viewPhone');
    if (person.phone) {
        const waNumber = person.phone.replace(/[^\d+]/g, '').replace(/^\+/, '');
        const waLink = person.has_whatsapp
            ? ` <a href="https://wa.me/${waNumber}" target="_blank" class="text-green-500" title="WhatsApp"><svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4 inline" viewBox="0 0 24 24" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg></a>`
            : '';
        el.innerHTML = `${e(person.phone)}${waLink}`;
    } else {
        el.textContent = '—';
    }
}

function renderViewEmail() {
    const el = document.getElementById('viewEmail');
    if (person.email) {
        el.innerHTML = `<a href="mailto:${e(person.email)}" class="link link-primary">${e(person.email)}</a>`;
    } else {
        el.textContent = '—';
    }
}

function renderViewTelegram() {
    const el = document.getElementById('viewTelegram');
    if (person.telegram) {
        const tgUsername = person.telegram.replace(/^@/, '');
        el.innerHTML = `<a href="https://t.me/${e(tgUsername)}" target="_blank" class="link link-primary">${e(person.telegram)}</a>`;
    } else {
        el.textContent = '—';
    }
    renderTgLinkBox();
}

// Привязка Telegram к боту @SRSKteambot (для записи расходов из чатов).
// Кнопка доступна на своём профиле или при праве edit_vaishnava.
async function renderTgLinkBox() {
    const box = document.getElementById('tgLinkBox');
    if (!box) return;
    box.innerHTML = '';
    const own = window.currentUser?.vaishnava_id === person.id;
    if (!own && !window.hasPermission?.('edit_vaishnava')) return;

    const { data: linked } = await Layout.db.rpc('tg_is_linked', { p_vaishnava: person.id });
    if (linked) {
        box.innerHTML = `<span class="text-success text-sm inline-flex items-center gap-1">
            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="w-4 h-4"><path stroke-linecap="round" stroke-linejoin="round" d="M4.5 12.75l6 6 9-13.5"/></svg>
            ${e(Layout.t('tg_linked'))}</span>`;
        return;
    }
    box.innerHTML = `<button id="tgLinkBtn" class="btn btn-xs btn-outline gap-1">
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" class="w-4 h-4"><path d="M9.78 18.65l.28-4.23 7.68-6.92c.34-.31-.07-.46-.52-.19L7.74 13.3 3.64 12c-.88-.25-.89-.86.2-1.3l15.97-6.16c.73-.33 1.43.18 1.15 1.3l-2.72 12.81c-.19.91-.74 1.13-1.5.71l-4.15-3.06-2 1.94c-.23.23-.42.42-.86.42z"/></svg>
        ${e(Layout.t('tg_link_btn'))}</button>`;
    document.getElementById('tgLinkBtn').addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        btn.disabled = true;
        const { data: token, error } = await Layout.db.rpc('tg_gen_link_token', { p_vaishnava: person.id });
        if (error || !token) { Layout.handleError(error, Layout.t('tg_link_btn')); btn.disabled = false; return; }
        window.open(`https://t.me/SRSKteambot?start=${token}`, '_blank');
        box.innerHTML = `<span class="text-sm opacity-70">${e(Layout.t('tg_link_open'))}</span>`;
    });
}

function getCountryName(code) {
    if (!code) return null;
    const country = COUNTRIES.find(c => c.code === code || c.ru === code || c.en === code);
    if (country) {
        return country[Layout.currentLang] || country.ru;
    }
    return code;
}

function normalizeCountry(input) {
    if (!input) return null;
    const inputLower = input.toLowerCase().trim();
    for (const country of COUNTRIES) {
        if (country.ru.toLowerCase() === inputLower ||
            country.en.toLowerCase() === inputLower ||
            country.code.toLowerCase() === inputLower) {
            return country.code;
        }
    }
    return input;
}

function populateCountriesList() {
    const datalist = document.getElementById('countriesList');
    const lang = Layout.currentLang;
    datalist.innerHTML = COUNTRIES.map(c => `<option value="${c[lang] || c.ru}">`).join('');
}

function populateDepartmentsSelect() {
    const select = document.getElementById('editDepartment');
    // личные счета (галочка «показывать у людей» снята) не предлагаем, но текущий оставляем
    select.innerHTML = '<option value="">—</option>' +
        departments.filter(d => d.for_people || d.id === person?.department_id)
            .map(d => `<option value="${d.id}">${Layout.getName(d)}</option>`).join('');
    // Сменили департамент — спрашиваем, с какого числа: прошлое питание остаётся на прежнем
    select.onchange = () => {
        const changed = (select.value || null) !== (person?.department_id || null);
        document.getElementById('deptFromWrap').classList.toggle('hidden', !changed);
        const input = document.getElementById('editDeptFrom');
        input.max = DateUtils.toISO(new Date());
        if (changed && !input.value) input.value = input.max;
    };
}

// История департаментов: кто где служил и с какого по какое число (vaishnava_departments)
async function loadDeptHistory(personId) {
    const box = document.getElementById('deptHistory');
    const { data, error } = await Layout.db.from('vaishnava_departments')
        .select('date_from, date_to, departments:fin_departments!vaishnava_departments_department_id_fkey(name_ru:name)')
        .eq('vaishnava_id', personId).order('date_from', { ascending: false, nullsFirst: false });
    if (error) { console.error('Error loading department history:', error); return; }
    // одна строка «с начала по сей день» — истории нет, показывать нечего
    const list = (data || []).filter(h => h.date_from || h.date_to);
    box.classList.toggle('hidden', !list.length);
    if (!list.length) return;
    const fmt = d => DateUtils.formatDisplay(d);
    box.innerHTML = `<div class="font-medium">${Layout.escapeHtml(t('dept_history'))}</div>` + (data || []).map(h =>
        `<div>${Layout.escapeHtml(Layout.getName(h.departments || {}) || '—')}: ${h.date_from ? fmt(h.date_from) : Layout.escapeHtml(t('dept_since_start'))} — ${h.date_to ? fmt(h.date_to) : Layout.escapeHtml(t('dept_till_now'))}</div>`).join('');
}

function populateSeniorsSelect() {
    const select = document.getElementById('editSenior');
    // Исключаем текущего человека из списка
    const currentId = person?.id;
    const filtered = teamMembers.filter(m => m.id !== currentId);
    select.innerHTML = '<option value="">—</option>' +
        filtered.map(m => {
            return `<option value="${m.id}">${getVaishnavName(m)}</option>`;
        }).join('');
}

// ===== Автокомплит духовного учителя =====
function searchSpiritualTeachers(query) {
    const suggestionsEl = document.getElementById('spiritualTeacherSuggestions');
    if (!query || query.length < 2) {
        suggestionsEl.classList.add('hidden');
        return;
    }
    const q = query.toLowerCase();
    const matches = spiritualTeachers.filter(t => t.toLowerCase().includes(q)).slice(0, 8);
    if (matches.length === 0) {
        suggestionsEl.classList.add('hidden');
        return;
    }
    suggestionsEl.innerHTML = matches.map(t =>
        `<div class="px-3 py-2 hover:bg-base-200 cursor-pointer" data-action="select-teacher" data-teacher-name="${e(t)}">${e(t)}</div>`
    ).join('');
    suggestionsEl.classList.remove('hidden');
}

function showSpiritualTeacherSuggestions() {
    const query = document.getElementById('editSpiritualTeacher').value;
    if (query.length >= 2) {
        searchSpiritualTeachers(query);
    }
}

function selectSpiritualTeacher(name) {
    document.getElementById('editSpiritualTeacher').value = name;
    document.getElementById('spiritualTeacherSuggestions').classList.add('hidden');
}

// Делегирование кликов на подсказках духовного учителя
document.getElementById('spiritualTeacherSuggestions').addEventListener('click', ev => {
    const el = ev.target.closest('[data-action="select-teacher"]');
    if (el) selectSpiritualTeacher(el.dataset.teacherName);
});

// Закрытие подсказок при клике вне
document.addEventListener('click', (e) => {
    const suggestions = document.getElementById('spiritualTeacherSuggestions');
    const input = document.getElementById('editSpiritualTeacher');
    if (suggestions && !suggestions.contains(e.target) && e.target !== input) {
        suggestions.classList.add('hidden');
    }
});

function formatDate(dateStr) {
    if (!dateStr) return '—';
    const date = DateUtils.parseDate(dateStr);
    return date.toLocaleDateString(Layout.currentLang === 'hi' ? 'hi-IN' : Layout.currentLang === 'en' ? 'en-US' : 'ru-RU', {
        day: 'numeric', month: 'short', year: 'numeric'
    });
}

function formatFlightDateTime(datetime, fallbackNotes) {
    if (!datetime) return fallbackNotes || '';
    // БД хранит локальное время как UTC в TIMESTAMPTZ — убираем таймзону
    const date = new Date(datetime.slice(0, 16));
    const day = date.getDate();
    const month = DateUtils.monthNamesShort.ru[date.getMonth()];
    const hours = date.getHours().toString().padStart(2, '0');
    const minutes = date.getMinutes().toString().padStart(2, '0');
    return `${day} ${month}, ${hours}:${minutes}`;
}

// ==================== GUEST PORTAL ====================

function openGuestPortal() {
    if (person?.id) {
        // Используем относительный путь от vaishnavas/
        window.open(`../guest-portal/index.html?view=${person.id}`, '_blank');
    }
}

// ==================== INVITE ====================

function updateInviteButton() {
    const dropdown = document.getElementById('inviteDropdown');
    if (!dropdown) return;

    const canInvite = person && !person.user_id &&
        window.hasPermission && window.hasPermission('manage_users');
    dropdown.style.display = canInvite ? '' : 'none';

    if (!canInvite) return;

    const hasEmail = !!person.email;
    const emailOption = document.getElementById('inviteEmailOption');
    const linkOption = document.getElementById('inviteLinkOption');

    if (emailOption) {
        const anchor = emailOption.querySelector('a');
        if (hasEmail) {
            anchor.classList.remove('opacity-40', 'pointer-events-none');
            anchor.removeAttribute('title');
        } else {
            anchor.classList.add('opacity-40', 'pointer-events-none');
            anchor.title = t('email_required_for_invite');
        }
    }
    if (linkOption) {
        const anchor = linkOption.querySelector('a');
        if (hasEmail) {
            anchor.classList.remove('opacity-40', 'pointer-events-none');
            anchor.removeAttribute('title');
        } else {
            anchor.classList.add('opacity-40', 'pointer-events-none');
            anchor.title = t('email_required_for_invite');
        }
    }
}

function setInviteLoading(loading) {
    const label = document.querySelector('#inviteDropdown > label');
    if (!label) return;
    if (loading) {
        label._originalHtml = label.innerHTML;
        label.innerHTML = '<span class="loading loading-spinner loading-sm"></span>';
        label.classList.add('btn-disabled');
    } else {
        label.innerHTML = label._originalHtml || '';
        label.classList.remove('btn-disabled');
    }
    document.activeElement?.blur();
}

async function sendInviteEmail() {
    if (!person?.email || !person?.id) return;

    setInviteLoading(true);
    try {
        const { data: { session } } = await Layout.db.auth.getSession();
        if (!session) {
            Layout.showNotification(t('session_expired'), 'error');
            return;
        }

        const response = await fetch(
            `${window.CONFIG.SUPABASE_URL}/functions/v1/send-invite`,
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${session.access_token}`
                },
                body: JSON.stringify({ email: person.email, vaishnavId: person.id, mode: 'email' })
            }
        );

        const result = await response.json();

        if (!response.ok) {
            if (result.alreadyHasAccount) {
                Layout.showNotification(t('already_has_account'), 'info');
                await loadPerson(person.id);
            } else {
                throw new Error(result.error || 'Ошибка отправки');
            }
            return;
        }

        Layout.showNotification(t('invite_sent') + ' ' + e(person.email), 'success');
    } catch (err) {
        console.error('Send invite error:', err);
        Layout.showNotification(err.message, 'error');
    } finally {
        setInviteLoading(false);
    }
}

async function copyInviteLink() {
    if (!person?.email || !person?.id) return;

    setInviteLoading(true);
    try {
        const { data: { session } } = await Layout.db.auth.getSession();
        if (!session) {
            Layout.showNotification(t('session_expired'), 'error');
            return;
        }

        const response = await fetch(
            `${window.CONFIG.SUPABASE_URL}/functions/v1/send-invite`,
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${session.access_token}`
                },
                body: JSON.stringify({ email: person.email, vaishnavId: person.id, mode: 'link' })
            }
        );

        const result = await response.json();

        if (!response.ok) {
            if (result.alreadyHasAccount) {
                Layout.showNotification(t('already_has_account'), 'info');
                await loadPerson(person.id);
            } else {
                throw new Error(result.error || 'Ошибка');
            }
            return;
        }

        if (result.url) {
            await navigator.clipboard.writeText(result.url);
            Layout.showNotification(t('invite_link_copied'), 'success');
        }
    } catch (err) {
        console.error('Copy invite link error:', err);
        Layout.showNotification(err.message, 'error');
    } finally {
        setInviteLoading(false);
    }
}

// ==================== EDIT MODE ====================

function enterEditMode() {
    if (!canEditProfile()) {
        Layout.showNotification(t('no_permission'), 'error');
        return;
    }
    isEditMode = true;
    document.getElementById('profileContainer').classList.remove('view-mode');
    document.getElementById('profileContainer').classList.add('edit-mode');
    toggleTeamSections();
    document.getElementById('editFirstName').focus();
}

function cancelEdit() {
    isEditMode = false;
    document.getElementById('profileContainer').classList.remove('edit-mode');
    document.getElementById('profileContainer').classList.add('view-mode');
    renderPerson();
}

async function savePerson() {
    if (!person) return;

    const saveBtn = document.querySelector('.edit-only.btn-primary');
    if (saveBtn) saveBtn.classList.add('loading');

    const updateData = {
        first_name: document.getElementById('editFirstName').value || null,
        last_name: document.getElementById('editLastName').value || null,
        spiritual_name: document.getElementById('editSpiritualName').value || null,
        phone: document.getElementById('editPhone').value || null,
        has_whatsapp: document.getElementById('editHasWhatsapp').checked,
        email: document.getElementById('editEmail').value || null,
        telegram: document.getElementById('editTelegram').value || null,
        country: normalizeCountry(document.getElementById('editCountry').value),
        city: document.getElementById('editCity').value || null,
        gender: document.getElementById('editGender').value || null,
        birth_date: document.getElementById('editBirthDate').value || null,
        india_experience: document.getElementById('editIndiaExperience').value || null,
        spiritual_teacher: document.getElementById('editSpiritualTeacher').value || null,
        department_id: document.getElementById('editDepartment').value || null,
        service: document.getElementById('editService').value || null,
        senior_id: document.getElementById('editSenior').value || null,
        visa_type: document.getElementById('editVisaType').value || null,
        visa_expiry: document.getElementById('editVisaExpiry').value || null,
        indian_phone: document.getElementById('editIndianPhone').value || null,
        indian_phone_whatsapp: document.getElementById('editIndianPhoneWhatsapp').checked,
        notes: document.getElementById('editNotes').value || null
    };

    if (canAssignStatus()) updateData.status = editStatus;

    if (!updateData.first_name && !updateData.spiritual_name) {
        Layout.showNotification(t('name_or_spiritual_required'), 'warning');
        if (saveBtn) saveBtn.classList.remove('loading');
        return;
    }

    // Ребёнок (мигр. 651): детская дата без отметки — вопрос «Это ребёнок?»; «Нет» — исправить дату
    const childBox = document.getElementById('editChildConfirmed');
    const age = updateData.birth_date ? DateUtils.calculateAge(updateData.birth_date) : null;
    // child_confirmed_by без даты — отметку сняли вручную, больше не спрашиваем (978)
    if (age != null && age < 14 && !childBox.checked && !person.child_confirmed_at && !person.child_confirmed_by) {
        if (!confirm(t('child_confirm_q').replace('{age}', Layout.pluralize(age, { ru: ['год', 'года', 'лет'] })))) {
            if (saveBtn) saveBtn.classList.remove('loading');
            document.getElementById('editBirthDate').focus();
            return;
        }
        childBox.checked = true;
    }
    if (childBox.checked !== !!person.child_confirmed_at) {
        const { error: childError } = await Layout.db.rpc('vaishnava_set_child_confirmed',
            { p_vaishnava: person.id, p_confirmed: childBox.checked });
        if (childError) {
            if (saveBtn) saveBtn.classList.remove('loading');
            Layout.handleError(childError, t('child_confirmed'));
            return;
        }
    }

    // Перевод в другой департамент — с указанной даты, история сохраняется
    if (updateData.department_id !== (person.department_id || null)) {
        const from = document.getElementById('editDeptFrom').value || DateUtils.toISO(new Date());
        const { error: deptError } = await Layout.db.rpc('set_vaishnava_department',
            { p_vaishnava: person.id, p_department: updateData.department_id, p_from: from });
        if (deptError) {
            if (saveBtn) saveBtn.classList.remove('loading');
            Layout.handleError(deptError, t('department'));
            return;
        }
        document.getElementById('editDeptFrom').value = '';
    }

    const { data, error } = await Layout.db
        .from('vaishnavas')
        .update(updateData)
        .eq('id', person.id)
        .select('*, departments:fin_departments!vaishnavas_department_id_fkey(id, name_ru:name, color), senior:vaishnavas!senior_id(id, spiritual_name, first_name, last_name), parent:vaishnavas!parent_id(id, spiritual_name, first_name, last_name)')
        .maybeSingle();

    if (saveBtn) saveBtn.classList.remove('loading');

    if (error || !data) {
        console.error('Error saving:', error);
        Layout.showNotification(t('error_saving'), 'error');
        return;
    }

    if (window.currentUser?.is_superuser) {
        const newPassport = document.getElementById('editPassport').value.trim().toUpperCase().replace(/\s/g, '') || null;
        if (newPassport !== passportNumber) {
            const { error: docError } = await Layout.db.from('vaishnava_documents').upsert({
                vaishnava_id: person.id, passport_number: newPassport,
                updated_at: new Date().toISOString(), updated_by: window.currentUser.vaishnava_id || null
            });
            if (docError) Layout.handleError(docError, t('passport'));
            else passportNumber = newPassport;
        }
    }

    person = data;
    loadDeptHistory(person.id);
    isEditMode = false;
    document.getElementById('profileContainer').classList.remove('edit-mode');
    document.getElementById('profileContainer').classList.add('view-mode');
    renderPerson();

    // Открыт с «Прасада» ради департамента или даты рождения — сохранили, вкладку закрываем:
    // «Прасад» сам перечитает данные, когда к нему вернутся
    if (['department', 'birth_date'].includes(new URLSearchParams(window.location.search).get('edit')) && window.opener) {
        Layout.showNotification(t('saved'), 'success');
        setTimeout(() => window.close(), 800);
    }
}

async function deletePerson() {
    // Удаление требует права edit_vaishnava
    if (!window.hasPermission || !window.hasPermission('edit_vaishnava')) {
        Layout.showNotification(t('no_permission'), 'error');
        return;
    }

    const confirmed = await ModalUtils.confirm(t('confirm_delete'));
    if (!confirmed) return;

    const { error } = await Layout.db
        .from('vaishnavas')
        .update({ is_deleted: true })
        .eq('id', person.id);

    if (error) {
        console.error('Error deleting:', error);
        // Сторож в БД (миграция 237): человека с непогашенным долгом удалить
        // нельзя — сначала долг переносят на основную запись или гасят
        if ((error.message || '').includes('has_unpaid_debt')) {
            Layout.showNotification(t('person_delete_has_debt'), 'error');
        } else {
            Layout.showNotification(t('error_deleting'), 'error');
        }
        return;
    }

    window.location.href = 'index.html';
}

// ==================== ADD TO RETREAT ====================

let availableRetreats = [];

async function loadAvailableRetreats() {
    const today = DateUtils.toISO(new Date());

    // Загружаем ретриты: либо с открытой регистрацией, либо будущие/текущие
    const { data, error } = await Layout.db
        .from('retreats')
        .select('id, name_ru, name_en, name_hi, start_date, end_date')
        .or(`registration_open.eq.true,end_date.gte.${today}`)
        .order('start_date', { ascending: true });

    if (error) {
        console.error('Error loading retreats:', error);
        return [];
    }

    availableRetreats = data || [];
    return availableRetreats;
}

async function openAddRetreatModal() {
    // Загружаем ретриты если ещё не загружены
    if (availableRetreats.length === 0) {
        await loadAvailableRetreats();
    }

    const select = document.getElementById('retreatSelect');

    // Фильтруем ретриты, на которые человек уже зарегистрирован
    const registeredRetreatIds = registrations.map(r => r.retreat_id);
    const unregisteredRetreats = availableRetreats.filter(r => !registeredRetreatIds.includes(r.id));

    // Заполняем select
    select.innerHTML = '<option value="">' + t('select_retreat') + '</option>';
    unregisteredRetreats.forEach(retreat => {
        const option = document.createElement('option');
        option.value = retreat.id;
        option.textContent = `${Layout.getName(retreat)} (${formatDate(retreat.start_date)} — ${formatDate(retreat.end_date)})`;
        select.appendChild(option);
    });

    // Сбрасываем форму
    document.getElementById('retreatStatusSelect').value = 'guest';
    document.getElementById('retreatOrgNotes').value = '';

    document.getElementById('addRetreatModal').showModal();
}

function closeAddRetreatModal() {
    document.getElementById('addRetreatModal').close();
}

async function saveRetreatRegistration(event) {
    event.preventDefault();

    const retreatId = document.getElementById('retreatSelect').value;
    const status = document.getElementById('retreatStatusSelect').value;
    const orgNotes = document.getElementById('retreatOrgNotes').value.trim() || null;

    if (!retreatId) {
        Layout.showNotification(t('select_retreat'), 'warning');
        return;
    }

    const data = {
        retreat_id: retreatId,
        vaishnava_id: person.id,
        status: status,
        org_notes: orgNotes
    };

    const { error } = await Layout.db
        .from('retreat_registrations')
        .insert(data);

    if (error) {
        console.error('Error saving registration:', error);
        Layout.showNotification(t('error_saving') + ': ' + error.message, 'error');
        return;
    }

    closeAddRetreatModal();
    await loadRegistrations(person.id);
}

// ==================== BUILDINGS & ROOMS ====================

async function loadBuildingsAndRooms() {
    buildings = await Cache.getOrLoad('buildings_with_rooms', async () => {
        const { data, error } = await Layout.db
            .from('buildings')
            .select('*, rooms(*), building_rental_periods(date_from, date_to)')
            .eq('is_active', true)
            .order('sort_order');
        if (error) { console.error('Error loading buildings:', error); return null; }
        return data;
    }, 3600000) || [];
    await RoomRepair.refresh(buildings);
}

async function loadResidentCategories() {
    residentCategories = await Cache.getOrLoad('resident_categories', async () => {
        const { data, error } = await Layout.db
            .from('resident_categories')
            .select('id, slug, name_ru, name_en, name_hi, color, sort_order')
            .lt('sort_order', 999)
            .order('sort_order');
        if (error) { console.error('Error loading categories:', error); return []; }
        return data || [];
    }, 5 * 60 * 1000);
}

// ==================== PERMANENT RESIDENT ====================

async function loadPermanentResident(personId) {
    const { data } = await Layout.db
        .from('residents')
        .select('id, room_id, category_id, check_in, check_out, has_meals, breakfast, lunch, meal_start_date, meal_end_date, resident_categories:category_id(id, slug, color, name_ru, name_en, name_hi), rooms(number, buildings(name_ru, name_en, name_hi))')
        .eq('vaishnava_id', personId)
        .is('retreat_id', null)
        .eq('status', 'confirmed')
        .maybeSingle();

    permanentResident = data || null;
    renderPermanentResident();
    toggleTeamSections();
}

function renderPermanentResident() {
    const section = document.getElementById('currentAccommodationSection');
    const content = document.getElementById('currentAccommodationContent');
    if (!section || !content) return;

    if (!permanentResident) {
        section.classList.add('hidden');
        return;
    }

    section.classList.remove('hidden');

    const res = permanentResident;
    const cat = res.resident_categories;
    const roomInfo = res.rooms
        ? `${res.rooms.buildings ? Layout.getName(res.rooms.buildings) + ', ' : ''}${res.rooms.number}`
        : t('self_accommodation');

    const catOptionsHtml = residentCategories.map(c =>
        `<option value="${c.id}" ${c.id === res.category_id ? 'selected' : ''}>${Layout.getName(c)}</option>`
    ).join('');

    const isPermanent = res.check_out >= '2099-01-01';

    content.innerHTML = `
        <div class="flex flex-col gap-3">
            <div class="flex items-center gap-2">
                <span class="opacity-60 text-sm">${t('person_room')}:</span>
                <span class="font-medium ${res.room_id ? 'text-success' : 'text-error'}">${roomInfo}</span>
            </div>
            <div class="grid grid-cols-2 gap-3">
                <div>
                    <span class="opacity-60 text-xs">${t('person_check_in')}</span>
                    <input type="date" class="input input-bordered input-sm w-full" id="permResCheckIn" value="${res.check_in || ''}" onchange="savePermanentResidentDates()" />
                </div>
                <div>
                    <span class="opacity-60 text-xs">${t('person_check_out')}</span>
                    <div class="flex items-center gap-2">
                        <input type="date" class="input input-bordered input-sm flex-1" id="permResCheckOut" value="${isPermanent ? '' : (res.check_out || '')}" ${isPermanent ? 'disabled' : ''} onchange="savePermanentResidentDates()" />
                        <label class="flex items-center gap-1 cursor-pointer whitespace-nowrap">
                            <input type="checkbox" class="checkbox checkbox-xs" id="permResPermanent" ${isPermanent ? 'checked' : ''} onchange="togglePermanentResidentCheckout(this.checked)" />
                            <span class="text-xs opacity-60">${t('person_permanent')}</span>
                        </label>
                    </div>
                </div>
            </div>
            <div class="flex items-center gap-2">
                <span class="opacity-60 text-sm" data-i18n="category">${t('category')}</span>
                ${cat ? (() => { const c = Utils.safeColor(cat.color); return `<span class="badge badge-sm" style="background-color: ${c}20; color: ${c}; border-color: ${c}">${Layout.getName(cat)}</span>`; })() : ''}
                <select class="select select-xs select-bordered" id="permanentResidentCategory" onchange="changePermanentResidentCategory(this.value)">
                    ${catOptionsHtml}
                </select>
            </div>
            <div class="flex flex-col gap-2">
                <div class="flex items-center gap-3 flex-wrap">
                    <span class="opacity-60 text-sm">${t('meal_type')}</span>
                    <label class="flex items-center gap-2 cursor-pointer">
                        <input type="checkbox" class="checkbox checkbox-sm checkbox-success" id="permResMeals" ${res.has_meals ? 'checked' : ''} onchange="changePermanentResidentMeals(this.checked)" />
                        <span class="text-sm">${t('meal_type_prasad')}</span>
                    </label>
                    <div class="flex items-center gap-3 ${res.has_meals ? '' : 'hidden'}" id="permResMealCheckboxes">
                        <label class="flex items-center gap-1 cursor-pointer">
                            <input type="checkbox" class="checkbox checkbox-xs" ${res.breakfast !== false ? 'checked' : ''} onchange="changePermanentResidentMealDetail('breakfast', this.checked)" />
                            <span class="text-xs">${t('breakfast')}</span>
                        </label>
                        <label class="flex items-center gap-1 cursor-pointer">
                            <input type="checkbox" class="checkbox checkbox-xs" ${res.lunch !== false ? 'checked' : ''} onchange="changePermanentResidentMealDetail('lunch', this.checked)" />
                            <span class="text-xs">${t('lunch')}</span>
                        </label>
                    </div>
                </div>
                <div class="flex items-center gap-2 ${res.has_meals ? '' : 'hidden'}" id="permResMealDates">
                    <span class="opacity-60 text-xs">${t('person_meal_period')}</span>
                    <input type="date" class="input input-bordered input-xs" id="permResMealStart" value="${res.meal_start_date || res.check_in || ''}" onchange="savePermanentResidentMealDates()" />
                    <span class="opacity-60 text-xs">—</span>
                    <input type="date" class="input input-bordered input-xs" id="permResMealEnd" value="${res.meal_end_date || res.check_out || ''}" onchange="savePermanentResidentMealDates()" />
                </div>
            </div>
        </div>
    `;
}

function togglePermanentResidentCheckout(isPermanent) {
    const checkOutInput = document.getElementById('permResCheckOut');
    if (isPermanent) {
        checkOutInput.value = '';
        checkOutInput.disabled = true;
    } else {
        checkOutInput.disabled = false;
        checkOutInput.focus();
    }
    savePermanentResidentDates();
}

async function savePermanentResidentDates() {
    if (!permanentResident?.id) return;

    const checkIn = document.getElementById('permResCheckIn').value || null;
    const isPermanent = document.getElementById('permResPermanent').checked;
    const checkOut = isPermanent ? '2099-12-31' : (document.getElementById('permResCheckOut').value || null);

    if (!checkIn) return;

    try {
        const { error } = await Layout.db
            .from('residents')
            .update({ check_in: checkIn, check_out: checkOut })
            .eq('id', permanentResident.id);
        if (error) throw error;

        permanentResident.check_in = checkIn;
        permanentResident.check_out = checkOut;
    } catch (err) {
        console.error('Error saving dates:', err);
        Layout.showNotification(t('error_saving') + ': ' + err.message, 'error');
    }
}

async function changePermanentResidentCategory(categoryId) {
    if (!permanentResident?.id || !categoryId) return;

    try {
        const { error } = await Layout.db
            .from('residents')
            .update({ category_id: categoryId })
            .eq('id', permanentResident.id);
        if (error) throw error;

        await loadPermanentResident(person.id);
    } catch (err) {
        console.error('Error changing category:', err);
        Layout.showNotification(t('error_saving') + ': ' + err.message, 'error');
    }
}

async function changePermanentResidentMeals(hasMeals) {
    if (!permanentResident?.id) return;

    try {
        const { error } = await Layout.db
            .from('residents')
            .update({ has_meals: hasMeals })
            .eq('id', permanentResident.id);
        if (error) throw error;

        permanentResident.has_meals = hasMeals;
        document.getElementById('permResMealCheckboxes')?.classList.toggle('hidden', !hasMeals);
        document.getElementById('permResMealDates')?.classList.toggle('hidden', !hasMeals);
    } catch (err) {
        console.error('Error changing meals:', err);
        Layout.showNotification(t('error_saving') + ': ' + err.message, 'error');
    }
}

async function changePermanentResidentMealDetail(field, checked) {
    if (!permanentResident?.id) return;

    try {
        const { error } = await Layout.db
            .from('residents')
            .update({ [field]: checked })
            .eq('id', permanentResident.id);
        if (error) throw error;

        permanentResident[field] = checked;
    } catch (err) {
        console.error('Error changing meal detail:', err);
        Layout.showNotification(t('error_saving') + ': ' + err.message, 'error');
    }
}

async function savePermanentResidentMealDates() {
    if (!permanentResident?.id) return;

    const mealStart = document.getElementById('permResMealStart').value || null;
    const mealEnd = document.getElementById('permResMealEnd').value || null;

    try {
        const { error } = await Layout.db
            .from('residents')
            .update({ meal_start_date: mealStart, meal_end_date: mealEnd })
            .eq('id', permanentResident.id);
        if (error) throw error;

        permanentResident.meal_start_date = mealStart;
        permanentResident.meal_end_date = mealEnd;
    } catch (err) {
        console.error('Error saving meal dates:', err);
        Layout.showNotification(t('error_saving') + ': ' + err.message, 'error');
    }
}

// ==================== REGISTRATION STATUS ====================

async function updateRegistrationStatus(registrationId, newStatus, selectElement) {
    const reg = registrations.find(r => r.id === registrationId);
    const oldStatus = reg?.status;

    try {
        const { error } = await Layout.db
            .from('retreat_registrations')
            .update({ status: newStatus })
            .eq('id', registrationId);

        if (error) throw error;

        // Update local data
        if (reg) reg.status = newStatus;

        // Update select element class
        if (selectElement) {
            selectElement.className = selectElement.className.replace(/status-\w+/, `status-${newStatus}`);
        }

        // Update badge
        renderRegistrations();
    } catch (err) {
        console.error('Error updating status:', err);
        Layout.showNotification(t('update_status_error') + ': ' + err.message, 'error');
        if (selectElement && oldStatus) {
            selectElement.value = oldStatus;
        }
    }
}

async function changeResidentDate(residentId, field, value) {
    if (!residentId || !field || !value) return;

    try {
        const { error } = await Layout.db
            .from('residents')
            .update({ [field]: value })
            .eq('id', residentId);
        if (error) throw error;

        // Обновить локальные данные и синхронизировать обратно в регистрацию
        // Даты брони переносятся в регистрацию, только если бронь у ретрита одна:
        // при нескольких бронях даты одной не равны датам участия в ретрите
        for (const reg of registrations) {
            const res = reg.residents?.find(x => x.id === residentId);
            if (res) {
                res[field] = value;
                if (reg.residents.length === 1) await syncResidentDateToRegistration(reg, field, value);
                break;
            }
        }
    } catch (err) {
        console.error('Error saving date:', err);
        Layout.showNotification(t('error_saving') + ': ' + err.message, 'error');
    }
}

// Синхронизация дат размещения обратно в регистрацию и трансферы
async function syncResidentDateToRegistration(reg, field, newDateValue) {
    const transfers = reg.guest_transfers || [];

    if (field === 'check_in') {
        const oldArrivalDate = reg.arrival_datetime?.slice(0, 10);
        // Обновить arrival_datetime (сохраняем время, меняем дату)
        if (reg.arrival_datetime && oldArrivalDate !== newDateValue) {
            const timePart = reg.arrival_datetime.slice(10, 16); // T03:50
            const newDt = newDateValue + timePart;
            // База отклоняет невозможные даты (миграция 609) — не молчим
            const { error } = await Layout.db.from('retreat_registrations')
                .update({ arrival_datetime: newDt })
                .eq('id', reg.id);
            if (error) { Layout.showNotification(error.message, 'error'); return; }
            reg.arrival_datetime = newDt;
        }
        // Обновить рейс прилёта (сдвиг на ту же дельту дней)
        const arrival = transfers.find(t => t.direction === 'arrival');
        if (arrival?.flight_datetime && oldArrivalDate && oldArrivalDate !== newDateValue) {
            const daysDelta = (DateUtils.parseDate(newDateValue) - DateUtils.parseDate(oldArrivalDate)) / 86400000;
            const oldFlightDt = DateUtils.parseDate(arrival.flight_datetime.slice(0, 10));
            const newFlightDate = DateUtils.toISO(new Date(oldFlightDt.getTime() + daysDelta * 86400000));
            const flightTime = arrival.flight_datetime.slice(10, 16);
            const newFlightDt = newFlightDate + flightTime;
            const { error } = await Layout.db.from('guest_transfers')
                .update({ flight_datetime: newFlightDt })
                .eq('id', arrival.id);
            if (error) { Layout.showNotification(error.message, 'error'); return; }
            arrival.flight_datetime = newFlightDt;
        }
    }

    if (field === 'check_out') {
        const oldDepartureDate = reg.departure_datetime?.slice(0, 10);
        // Обновить departure_datetime (сохраняем время, меняем дату)
        if (reg.departure_datetime && oldDepartureDate !== newDateValue) {
            const timePart = reg.departure_datetime.slice(10, 16);
            const newDt = newDateValue + timePart;
            const { error } = await Layout.db.from('retreat_registrations')
                .update({ departure_datetime: newDt })
                .eq('id', reg.id);
            if (error) { Layout.showNotification(error.message, 'error'); return; }
            reg.departure_datetime = newDt;
        }
        // Обновить рейс вылета (сдвиг на ту же дельту дней)
        const departure = transfers.find(t => t.direction === 'departure');
        if (departure?.flight_datetime && oldDepartureDate && oldDepartureDate !== newDateValue) {
            const daysDelta = (DateUtils.parseDate(newDateValue) - DateUtils.parseDate(oldDepartureDate)) / 86400000;
            const oldFlightDt = DateUtils.parseDate(departure.flight_datetime.slice(0, 10));
            const newFlightDate = DateUtils.toISO(new Date(oldFlightDt.getTime() + daysDelta * 86400000));
            const flightTime = departure.flight_datetime.slice(10, 16);
            const newFlightDt = newFlightDate + flightTime;
            const { error } = await Layout.db.from('guest_transfers')
                .update({ flight_datetime: newFlightDt })
                .eq('id', departure.id);
            if (error) { Layout.showNotification(error.message, 'error'); return; }
            departure.flight_datetime = newFlightDt;
        }
    }

    // Перерисовать секцию регистраций чтобы отобразить новые даты
    renderRegistrations();
}

async function changeResidentCategory(residentId, categoryId) {
    if (!residentId || !categoryId) return;

    try {
        const { error } = await Layout.db
            .from('residents')
            .update({ category_id: categoryId })
            .eq('id', residentId);
        if (error) throw error;

        await loadRegistrations(person.id);
    } catch (err) {
        console.error('Error changing category:', err);
        Layout.showNotification(t('error_saving') + ': ' + err.message, 'error');
    }
}

async function changeResidentMeals(residentId, hasMeals) {
    if (!residentId) return;

    try {
        const { error } = await Layout.db
            .from('residents')
            .update({ has_meals: hasMeals })
            .eq('id', residentId);
        if (error) throw error;

        // Обновить локальные данные без полной перезагрузки
        for (const reg of registrations) {
            const res = reg.residents?.find(x => x.id === residentId);
            if (res) { res.has_meals = hasMeals; break; }
        }
    } catch (err) {
        console.error('Error changing meals:', err);
        Layout.showNotification(t('error_saving') + ': ' + err.message, 'error');
    }
}

async function changeResidentMealDetail(residentId, field, checked) {
    if (!residentId || !field) return;

    try {
        const { error } = await Layout.db
            .from('residents')
            .update({ [field]: checked })
            .eq('id', residentId);
        if (error) throw error;

        for (const reg of registrations) {
            const res = reg.residents?.find(x => x.id === residentId);
            if (res) { res[field] = checked; break; }
        }
    } catch (err) {
        console.error('Error changing meal detail:', err);
        Layout.showNotification(t('error_saving') + ': ' + err.message, 'error');
    }
}

async function changeResidentMealDate(residentId, field, value) {
    if (!residentId || !field) return;
    const dateValue = value || null;

    try {
        const { error } = await Layout.db
            .from('residents')
            .update({ [field]: dateValue })
            .eq('id', residentId);
        if (error) throw error;

        for (const reg of registrations) {
            const res = reg.residents?.find(x => x.id === residentId);
            if (res) { res[field] = dateValue; break; }
        }
    } catch (err) {
        console.error('Error saving meal date:', err);
        Layout.showNotification(t('error_saving') + ': ' + err.message, 'error');
    }
}

// ==================== EDIT REGISTRATION ====================

function toggleDirectArrival(checked) {
    document.getElementById('customArrivalBlock').classList.toggle('hidden', checked);
    document.getElementById('calcArrivalBlock').classList.toggle('hidden', !checked);
    if (checked) updateCalcArrival();
}
function toggleDirectDeparture(checked) {
    document.getElementById('customDepartureBlock').classList.toggle('hidden', checked);
    document.getElementById('calcDepartureBlock').classList.toggle('hidden', !checked);
    if (checked) updateCalcDeparture();
}

// Сдвигает datetime значение на N часов (локальное время).
// .slice(0,16) убирает таймзону из TIMESTAMPTZ, т.к. БД хранит локальное время как UTC.
function addHoursToDatetime(datetimeStr, hours) {
    if (!datetimeStr) return null;
    const d = new Date(datetimeStr.slice(0, 16));
    d.setHours(d.getHours() + hours);
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Форматирует datetime в читаемый вид: "12 фев, 14:30"
// .slice(0,16) убирает таймзону из TIMESTAMPTZ.
function formatDatetimeShort(datetimeStr) {
    if (!datetimeStr) return '—';
    const d = new Date(datetimeStr.slice(0, 16));
    const months = DateUtils.monthNamesShort.ru;
    const pad = n => String(n).padStart(2, '0');
    return `${d.getDate()} ${months[d.getMonth()]}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Пересчитать расчётное время приезда (рейс + 4ч) и синхронизировать
function updateCalcArrival() {
    const flightVal = document.getElementById('editArrivalDatetime').value;
    const calc = addHoursToDatetime(flightVal, 4);
    document.getElementById('calcArrivalTime').textContent = formatDatetimeShort(calc);
    // Синхронизируем «Время приезда в ШРСК» при изменении рейса
    if (calc) {
        document.getElementById('editArrivalAtAshram').value = calc;
    }
}

// Пересчитать расчётное время отъезда (рейс − 7ч) и синхронизировать
function updateCalcDeparture() {
    const flightVal = document.getElementById('editDepartureDatetime').value;
    const calc = addHoursToDatetime(flightVal, -7);
    document.getElementById('calcDepartureTime').textContent = formatDatetimeShort(calc);
    // Синхронизируем «Время отъезда из ШРСК» при изменении рейса
    if (calc) {
        document.getElementById('editDepartureFromAshram').value = calc;
    }
}

let currentEditRegId = null;

function openEditRegModal(registrationId) {
    const reg = registrations.find(r => r.id === registrationId);
    if (!reg) return;

    currentEditRegId = registrationId;
    document.getElementById('editRegId').value = registrationId;
    document.getElementById('editRegPersonName').textContent = person ? getVaishnavName(person) : '';

    // Статус
    document.getElementById('editRegStatus').value = reg.status || 'guest';

    // Питание
    document.getElementById('editMealType').value = reg.meal_type || '';

    // Трансферы
    const transfers = reg.guest_transfers || [];
    const arrival = transfers.find(t => t.direction === 'arrival');
    const departure = transfers.find(t => t.direction === 'departure');
    const arrivalRetreat = transfers.find(t => t.direction === 'arrival_retreat');
    const departureRetreat = transfers.find(t => t.direction === 'departure_retreat');

    // Прилёт
    document.getElementById('editArrivalDatetime').value = arrival?.flight_datetime ? arrival.flight_datetime.slice(0, 16) : '';
    document.getElementById('editArrivalFlight').value = arrival?.flight_number || '';
    document.getElementById('editArrivalTransfer').value = arrival?.needs_transfer || '';
    document.getElementById('editArrivalNotes').value = arrival?.notes || '';

    // Вылет
    document.getElementById('editDepartureDatetime').value = departure?.flight_datetime ? departure.flight_datetime.slice(0, 16) : '';
    document.getElementById('editDepartureFlight').value = departure?.flight_number || '';
    document.getElementById('editDepartureTransfer').value = departure?.needs_transfer || '';
    document.getElementById('editDepartureNotes').value = departure?.notes || '';

    // Прямой приезд/отъезд
    document.getElementById('editDirectArrival').checked = reg.direct_arrival !== false;
    toggleDirectArrival(reg.direct_arrival !== false);
    document.getElementById('editArrivalAtAshram').value = reg.arrival_datetime ? reg.arrival_datetime.slice(0, 16) : '';
    document.getElementById('editArrivalRetreatTransfer').value = arrivalRetreat?.needs_transfer || '';
    document.getElementById('editDirectDeparture').checked = reg.direct_departure !== false;
    toggleDirectDeparture(reg.direct_departure !== false);
    document.getElementById('editDepartureFromAshram').value = reg.departure_datetime ? reg.departure_datetime.slice(0, 16) : '';
    document.getElementById('editDepartureRetreatTransfer').value = departureRetreat?.needs_transfer || '';

    // Остальные поля
    document.getElementById('editAccommodationWishes').value = reg.accommodation_wishes || '';
    document.getElementById('editCompanions').value = reg.companions || '';
    document.getElementById('editExtendedStay').value = reg.extended_stay || '';
    document.getElementById('editPaymentNotes').value = reg.payment_notes || '';
    document.getElementById('editOrgNotes').value = reg.org_notes || '';
    document.getElementById('editGuestQuestions').value = reg.guest_questions || '';

    // Плашки дат — от прошлой регистрации не тянем
    editRegModal.querySelectorAll('.date-guard-msg').forEach(el => el.classList.add('hidden'));
    editRegModal.showModal();
}

async function saveRegistration() {
    const regId = currentEditRegId;
    if (!regId) return;

    const reg = registrations.find(r => r.id === regId);
    if (!reg) return;

    try {
        // Обновляем регистрацию
        const directArrival = document.getElementById('editDirectArrival').checked;
        const directDeparture = document.getElementById('editDirectDeparture').checked;

        const regData = {
            status: document.getElementById('editRegStatus').value,
            meal_type: document.getElementById('editMealType').value || null,
            direct_arrival: directArrival,
            direct_departure: directDeparture,
            arrival_datetime: directArrival
                ? addHoursToDatetime(document.getElementById('editArrivalDatetime').value, 4)
                : (document.getElementById('editArrivalAtAshram').value || null),
            departure_datetime: directDeparture
                ? addHoursToDatetime(document.getElementById('editDepartureDatetime').value, -7)
                : (document.getElementById('editDepartureFromAshram').value || null),
            accommodation_wishes: document.getElementById('editAccommodationWishes').value || null,
            companions: document.getElementById('editCompanions').value || null,
            extended_stay: document.getElementById('editExtendedStay').value || null,
            payment_notes: document.getElementById('editPaymentNotes').value || null,
            org_notes: document.getElementById('editOrgNotes').value || null,
            guest_questions: document.getElementById('editGuestQuestions').value || null
        };

        // Рейсы против дат ретрита (ВГ 02.10.2026, js/date-guard.js) — только изменённые
        {
            const oldFlight = dir => (reg.guest_transfers || []).find(t => t.direction === dir)?.flight_datetime || null;
            const ok = await DateGuard.confirmFlights(reg.retreats, {
                arrFlight: document.getElementById('editArrivalDatetime').value || null,
                depFlight: document.getElementById('editDepartureDatetime').value || null,
                arrStay: regData.arrival_datetime, depStay: regData.departure_datetime
            }, {
                arrFlight: oldFlight('arrival'), depFlight: oldFlight('departure'),
                arrStay: reg.arrival_datetime, depStay: reg.departure_datetime
            }, directArrival, directDeparture);
            if (!ok) return;
        }

        // Автоперенос дат в другой ретрит или предупреждение
        const retreat = reg.retreats;
        const origArrival = regData.arrival_datetime;
        const origDeparture = regData.departure_datetime;
        if (retreat) {
            const moveResult = await Utils.checkAndMoveDatesAcrossRetreats({
                db: Layout.db, registrationId: regId, vaishnavId: reg.vaishnava_id,
                retreat, arrivalDatetime: regData.arrival_datetime, departureDatetime: regData.departure_datetime,
                originalArrival: reg.arrival_datetime ?? null, originalDeparture: reg.departure_datetime ?? null
            });
            if (moveResult.blocked) { Layout.showNotification(moveResult.blocked, 'error'); return; }
            if (moveResult.warnings.length && !confirm(moveResult.warnings.join('\n') + '\n\n' + t('person_save_anyway'))) return;
            if (moveResult.clearedDeparture) regData.departure_datetime = null;
            if (moveResult.clearedArrival) regData.arrival_datetime = null;
            moveResult.notifications.forEach(n => Layout.showNotification(n, 'info'));
        }

        const { error: regError } = await Layout.db
            .from('retreat_registrations')
            .update(regData)
            .eq('id', regId);

        if (regError) throw regError;

        // Синхронизируем residents.check_in/check_out (fallback: arrival_datetime → flight → ретрит)
        if (reg.resident?.id && reg.residents?.length === 1 && reg.resident.status === 'confirmed') {
            const arrivalFlightDt = document.getElementById('editArrivalDatetime').value;
            const departureFlightDt = document.getElementById('editDepartureDatetime').value;
            const computedCheckIn = origArrival?.slice(0, 10)
                || arrivalFlightDt?.slice(0, 10)
                || retreat?.start_date;
            const computedCheckOut = origDeparture?.slice(0, 10)
                || departureFlightDt?.slice(0, 10)
                || retreat?.end_date;
            const resUpdate = {};
            if (computedCheckIn) resUpdate.check_in = computedCheckIn;
            if (computedCheckOut) resUpdate.check_out = computedCheckOut;
            if (Object.keys(resUpdate).length > 0) {
                await Layout.db.from('residents').update(resUpdate).eq('id', reg.resident.id);
            }
        }

        // Обновляем/создаём трансферы
        const transfers = reg.guest_transfers || [];
        const arrival = transfers.find(t => t.direction === 'arrival');
        const departure = transfers.find(t => t.direction === 'departure');
        const arrivalRetreat = transfers.find(t => t.direction === 'arrival_retreat');
        const departureRetreat = transfers.find(t => t.direction === 'departure_retreat');

        // Прилёт (аэропорт)
        const arrivalData = {
            registration_id: regId,
            direction: 'arrival',
            flight_datetime: document.getElementById('editArrivalDatetime').value || null,
            flight_number: document.getElementById('editArrivalFlight').value || null,
            needs_transfer: document.getElementById('editArrivalTransfer').value || null,
            notes: document.getElementById('editArrivalNotes').value || null
        };

        if (arrival) {
            await Layout.db.from('guest_transfers').update(arrivalData).eq('id', arrival.id);
        } else if (arrivalData.flight_datetime || arrivalData.flight_number || arrivalData.needs_transfer || arrivalData.notes) {
            await Layout.db.from('guest_transfers').insert(arrivalData);
        }

        // Трансфер приезд на ретрит (если не сразу из аэропорта)
        if (!directArrival) {
            const arrivalRetreatData = {
                registration_id: regId,
                direction: 'arrival_retreat',
                flight_datetime: document.getElementById('editArrivalAtAshram').value || null,
                needs_transfer: document.getElementById('editArrivalRetreatTransfer').value || null
            };
            if (arrivalRetreat) {
                await Layout.db.from('guest_transfers').update(arrivalRetreatData).eq('id', arrivalRetreat.id);
            } else if (arrivalRetreatData.flight_datetime || arrivalRetreatData.needs_transfer) {
                await Layout.db.from('guest_transfers').insert(arrivalRetreatData);
            }
        } else if (arrivalRetreat) {
            // Переключили на "сразу на ретрит" — удаляем запись arrival_retreat
            await Layout.db.from('guest_transfers').delete().eq('id', arrivalRetreat.id);
        }

        // Вылет (аэропорт)
        const departureData = {
            registration_id: regId,
            direction: 'departure',
            flight_datetime: document.getElementById('editDepartureDatetime').value || null,
            flight_number: document.getElementById('editDepartureFlight').value || null,
            needs_transfer: document.getElementById('editDepartureTransfer').value || null,
            notes: document.getElementById('editDepartureNotes').value || null
        };

        if (departure) {
            await Layout.db.from('guest_transfers').update(departureData).eq('id', departure.id);
        } else if (departureData.flight_datetime || departureData.flight_number || departureData.needs_transfer || departureData.notes) {
            await Layout.db.from('guest_transfers').insert(departureData);
        }

        // Трансфер отъезд с ретрита (если не сразу в аэропорт)
        if (!directDeparture) {
            const departureRetreatData = {
                registration_id: regId,
                direction: 'departure_retreat',
                flight_datetime: document.getElementById('editDepartureFromAshram').value || null,
                needs_transfer: document.getElementById('editDepartureRetreatTransfer').value || null
            };
            if (departureRetreat) {
                await Layout.db.from('guest_transfers').update(departureRetreatData).eq('id', departureRetreat.id);
            } else if (departureRetreatData.flight_datetime || departureRetreatData.needs_transfer) {
                await Layout.db.from('guest_transfers').insert(departureRetreatData);
            }
        } else if (departureRetreat) {
            // Переключили на "сразу в аэропорт" — удаляем запись departure_retreat
            await Layout.db.from('guest_transfers').delete().eq('id', departureRetreat.id);
        }

        // Перезагружаем данные
        await loadRegistrations(person.id);
        renderRegistrations();

        editRegModal.close();
    } catch (err) {
        console.error('Error saving registration:', err);
        Layout.showNotification(t('error_saving') + ': ' + err.message, 'error');
    }
}

async function deleteRegistration(registrationId) {
    const reg = registrations.find(r => r.id === registrationId);
    if (!reg) return;

    const retreat = reg.retreats;
    const retreatName = retreat ? Layout.getName(retreat) : t('person_retreat_fallback');
    if (!confirm(t('person_confirm_delete_registration') + ` «${retreatName}»?`)) return;

    try {
        // Удалить трансферы
        await Layout.db.from('guest_transfers').delete().eq('registration_id', registrationId);
        // Удалить размещение
        await Layout.db.from('residents').delete().eq('vaishnava_id', person.id).eq('retreat_id', reg.retreat_id);
        // Удалить регистрацию
        const { error } = await Layout.db.from('retreat_registrations').delete().eq('id', registrationId);
        if (error) throw error;

        await loadRegistrations(person.id);
        renderRegistrations();
        Layout.showNotification(t('person_registration_deleted'), 'success');
    } catch (err) {
        console.error('Error deleting registration:', err);
        Layout.showNotification(t('error_deleting') + ': ' + err.message, 'error');
    }
}

// ==================== PLACEMENT ====================

let currentPlacementRegId = null;

function openPlacementModal(registrationId) {
    const reg = registrations.find(r => r.id === registrationId);
    if (!reg) return;

    currentPlacementRegId = registrationId;

    const modal = document.getElementById('placementModal');
    const retreatInfo = document.getElementById('placementRetreatInfo');

    // Show retreat info
    const retreat = reg.retreats;
    retreatInfo.innerHTML = `
        <div class="font-medium">${retreat ? Layout.getName(retreat) : '—'}</div>
        ${reg.accommodation_wishes ? `<div class="text-sm opacity-60 mt-1">${reg.accommodation_wishes}</div>` : ''}
    `;

    // Даты заезда/выезда: arrival/departure → рейс → ретрит
    const arrivalFlight = (reg.guest_transfers || []).find(t => t.direction === 'arrival');
    const departureFlight = (reg.guest_transfers || []).find(t => t.direction === 'departure');

    const checkIn = reg.arrival_datetime?.slice(0, 10)
        || arrivalFlight?.flight_datetime?.slice(0, 10)
        || retreat?.start_date || '';
    const checkOut = reg.departure_datetime?.slice(0, 10)
        || departureFlight?.flight_datetime?.slice(0, 10)
        || retreat?.end_date || '';

    document.getElementById('placementCheckIn').value = checkIn;
    document.getElementById('placementCheckOut').value = checkOut;

    modal.showModal();
    updateRoomsList();
}

async function updateRoomsList() {
    const roomsList = document.getElementById('roomsList');
    const checkIn = document.getElementById('placementCheckIn').value;
    const checkOut = document.getElementById('placementCheckOut').value;

    if (!checkIn || !checkOut) {
        roomsList.innerHTML = '<div class="text-center py-4 opacity-50">' + t('person_specify_dates') + '</div>';
        return;
    }

    roomsList.innerHTML = '<div class="text-center py-4"><span class="loading loading-spinner"></span></div>';

    // Load occupancy for the date range from multiple sources
    const [residentsRes, accommodationsRes] = await Promise.all([
        // Заселённые гости (residents)
        Layout.db.from('residents')
            .select('room_id')
            .eq('status', 'confirmed')
            .lte('check_in', checkOut)
            .gte('check_out', checkIn),
        // Бронирования гостей ретритов (guest_accommodations)
        Layout.db.from('guest_accommodations')
            .select('room_id')
            .not('room_id', 'is', null)
            .lte('check_in_date', checkOut)
            .gte('check_out_date', checkIn)
    ]);

    if (residentsRes.error) {
        console.error('Error loading residents:', residentsRes.error);
    }
    if (accommodationsRes.error) {
        console.error('Error loading accommodations:', accommodationsRes.error);
    }

    // Count occupancy per room from all sources
    const roomOccupancy = {};
    (residentsRes.data || []).forEach(r => {
        if (r.room_id) roomOccupancy[r.room_id] = (roomOccupancy[r.room_id] || 0) + 1;
    });
    (accommodationsRes.data || []).forEach(r => {
        if (r.room_id) roomOccupancy[r.room_id] = (roomOccupancy[r.room_id] || 0) + 1;
    });

    // Фильтруем временные здания по датам
    const availableBuildings = buildings.filter(b => {
        // Постоянные — всегда, временные без периодов — всегда, остальные —
        // если какой-то период аренды пересекается с датами заезда/выезда
        return Utils.buildingAvailable(b, checkIn, checkOut);
    });

    // Опция "Самостоятельное размещение"
    let html = `
        <div class="mb-3">
            <button type="button" class="btn btn-outline btn-error w-full gap-2" data-action="select-self-accommodation">
                <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
                </svg>
                ${t('self_accommodation')}
            </button>
            <div class="text-xs opacity-50 text-center mt-1">${t('person_guest_outside')}</div>
        </div>
    `;

    if (availableBuildings.length === 0) {
        roomsList.innerHTML = html + '<div class="text-center py-4 opacity-50">' + t('person_no_buildings') + '</div>';
        return;
    }
    availableBuildings.forEach(building => {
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
                <div class="grid grid-cols-4 sm:grid-cols-6 gap-1 p-2">`;

        const inRepair = rooms.filter(r => RoomRepair.closed(r, checkIn));
        rooms.filter(r => !inRepair.includes(r)).forEach(room => {
            const occupied = roomOccupancy[room.id] || 0;
            const capacity = room.capacity || 1;
            const isFull = occupied >= capacity;

            let btnClass, label, disabled;

            if (isFull) {
                btnClass = 'btn-disabled bg-red-100 text-red-400';
                label = `${room.number} <span class="text-xs">${occupied}/${capacity}</span>`;
                disabled = true;
            } else if (occupied > 0) {
                btnClass = 'btn-outline btn-warning';
                label = `${room.number} <span class="text-xs">${occupied}/${capacity}</span>`;
                disabled = false;
            } else {
                btnClass = 'btn-outline btn-success';
                label = room.number;
                disabled = false;
            }

            html += `<button type="button" class="btn btn-sm ${btnClass}"
                ${disabled ? 'disabled' : `data-action="select-room" data-id="${room.id}" data-building-id="${building.id}"`}>
                ${label}
            </button>`;
        });

        html += `</div>${RoomRepair.note(inRepair)}</div></div>`;
    });

    roomsList.innerHTML = html || '<div class="text-center py-4 opacity-50">' + t('person_no_rooms') + '</div>';

    // Делегирование кликов в списке комнат
    if (!roomsList._delegated) {
        roomsList._delegated = true;
        roomsList.addEventListener('click', ev => {
            const btn = ev.target.closest('[data-action]');
            if (!btn) return;
            switch (btn.dataset.action) {
                case 'select-room': selectRoom(btn.dataset.id, btn.dataset.buildingId); break;
                case 'select-self-accommodation': selectSelfAccommodation(); break;
            }
        });
    }
}

async function selectRoom(roomId, buildingId) {
    const building = buildings.find(b => b.id === buildingId);
    const room = building?.rooms?.find(r => r.id === roomId);
    if (!room) return;

    const reg = registrations.find(r => r.id === currentPlacementRegId);
    if (!reg) return;

    const checkIn = document.getElementById('placementCheckIn').value;
    const checkOut = document.getElementById('placementCheckOut').value;

    const data = {
        vaishnava_id: person.id,
        retreat_id: reg.retreat_id,
        room_id: roomId,
        check_in: checkIn || null,
        check_out: checkOut || null,
        status: 'confirmed'
    };

    try {
        // Check if resident already exists for this person and retreat
        const { data: existing } = await Layout.db
            .from('residents')
            .select('id')
            .eq('vaishnava_id', person.id)
            .eq('retreat_id', reg.retreat_id)
            .maybeSingle();

        if (existing) {
            const { error } = await Layout.db
                .from('residents')
                .update(data)
                .eq('id', existing.id);
            if (error) throw error;
        } else {
            const { error } = await Layout.db
                .from('residents')
                .insert(data);
            if (error) throw error;
        }

        document.getElementById('placementModal').close();
        await loadRegistrations(person.id);
        Layout.showNotification(t('person_placement_saved'), 'success');
    } catch (err) {
        console.error('Error saving placement:', err);
        Layout.showNotification(t('placement_error') + ': ' + err.message, 'error');
    }
}

async function selectSelfAccommodation() {
    const reg = registrations.find(r => r.id === currentPlacementRegId);
    if (!reg) return;

    const checkIn = document.getElementById('placementCheckIn').value;
    const checkOut = document.getElementById('placementCheckOut').value;

    const data = {
        vaishnava_id: person.id,
        retreat_id: reg.retreat_id,
        room_id: null, // NULL означает самостоятельное размещение
        check_in: checkIn || null,
        check_out: checkOut || null,
        status: 'confirmed'
    };

    try {
        // Check if resident already exists for this person and retreat
        const { data: existing } = await Layout.db
            .from('residents')
            .select('id')
            .eq('vaishnava_id', person.id)
            .eq('retreat_id', reg.retreat_id)
            .maybeSingle();

        if (existing) {
            const { error } = await Layout.db
                .from('residents')
                .update(data)
                .eq('id', existing.id);
            if (error) throw error;
        } else {
            const { error } = await Layout.db
                .from('residents')
                .insert(data);
            if (error) throw error;
        }

        document.getElementById('placementModal').close();
        await loadRegistrations(person.id);
        Layout.showNotification(t('person_self_accommodation_saved'), 'success');
    } catch (err) {
        console.error('Error saving self accommodation:', err);
        Layout.showNotification(t('placement_error') + ': ' + err.message, 'error');
    }
}

// ==================== REGISTRATIONS ====================

function renderRegistrations() {
    const container = document.getElementById('registrationsList');
    const emptyState = document.getElementById('emptyRegistrations');
    const countBadge = document.getElementById('retreatsCount');

    // Сделки без регистрации (отказ, заявка в работе) — тоже история человека
    const dealsOnly = personDeals.filter(d => d.retreats && !registrations.some(r => r.retreat_id === d.retreat_id));
    countBadge.textContent = registrations.length + dealsOnly.length;

    if (registrations.length === 0 && dealsOnly.length === 0) {
        container.innerHTML = '';
        emptyState.classList.remove('hidden');
        return;
    }

    emptyState.classList.add('hidden');

    // Делегирование кликов и change-событий в списке ретритных регистраций
    if (!container._delegated) {
        container._delegated = true;
        container.addEventListener('click', ev => {
            const btn = ev.target.closest('[data-action]');
            if (!btn) return;
            ev.stopPropagation();
            const id = btn.dataset.id;
            switch (btn.dataset.action) {
                case 'toggle-expanded': btn.classList.toggle('expanded'); break;
                case 'open-placement-modal': openPlacementModal(id); break;
                case 'open-edit-reg-modal': openEditRegModal(id); break;
                case 'delete-registration': deleteRegistration(id); break;
            }
        });
        container.addEventListener('change', ev => {
            const target = ev.target.closest('[data-action]');
            if (!target) return;
            ev.stopPropagation();
            if (target.dataset.action === 'update-registration-status') {
                updateRegistrationStatus(target.dataset.id, target.value, target);
            } else if (target.dataset.action === 'change-category') {
                changeResidentCategory(target.dataset.residentId, target.value);
            } else if (target.dataset.action === 'change-resident-dates') {
                changeResidentDate(target.dataset.residentId, target.dataset.field, target.value);
            } else if (target.dataset.action === 'change-meals') {
                changeResidentMeals(target.dataset.residentId, target.checked);
                document.querySelector(`[data-meal-details="${target.dataset.residentId}"]`)?.classList.toggle('hidden', !target.checked);
            } else if (target.dataset.action === 'change-meal-detail') {
                changeResidentMealDetail(target.dataset.residentId, target.dataset.field, target.checked);
            } else if (target.dataset.action === 'change-meal-date') {
                changeResidentMealDate(target.dataset.residentId, target.dataset.field, target.value);
            }
        });
    }

    container.innerHTML = registrations.map(reg => {
        const retreat = reg.retreats;
        const statusClass = `status-${reg.status}`;
        const statusLabel = t(`status_${reg.status}`) || reg.status;
        const transfers = reg.guest_transfers || [];
        const arrival = transfers.find(t => t.direction === 'arrival');
        const departure = transfers.find(t => t.direction === 'departure');
        const arrivalRetreat = transfers.find(t => t.direction === 'arrival_retreat');
        const departureRetreat = transfers.find(t => t.direction === 'departure_retreat');

        // Check if there's any detail to show
        const hasDetails = arrival || departure || arrivalRetreat || departureRetreat || reg.arrival_datetime || reg.departure_datetime || reg.resident || reg.guest_accommodations?.[0] || reg.accommodation_wishes || reg.companions || reg.payment_notes || reg.org_notes || reg.extended_stay || reg.guest_questions || reg.special_needs;

        // Build details HTML
        let detailsHtml = renderDealSummary(reg.retreat_id);

        if (arrival) {
            const arrivalTime = formatFlightDateTime(arrival.flight_datetime, arrival.notes);
            const ashramArrival = reg.arrival_datetime
                ? formatDatetimeShort(reg.arrival_datetime)
                : (arrival.flight_datetime ? formatDatetimeShort(addHoursToDatetime(arrival.flight_datetime, 4)) : null);
            detailsHtml += `
                <div class="detail-section">
                    <div class="detail-label">✈️ ${t('person_arrival')}</div>
                    <div class="text-sm space-y-1">
                        ${arrivalTime ? `<div><span class="opacity-60">${t('person_flight')}:</span> ${arrivalTime}${arrival.flight_number ? ` (${arrival.flight_number})` : ''}</div>` : ''}
                        ${ashramArrival ? `<div><span class="opacity-60">${t('person_arrival_at_srsk')}:</span> ${ashramArrival}</div>` : ''}
                        <div><span class="opacity-60">${t('person_transfer')}:</span> ${arrival.needs_transfer === 'yes' ? '✅ ' + t('person_transfer_needed') : arrival.needs_transfer === 'no' ? '❌ ' + t('person_transfer_not_needed') : arrival.needs_transfer || '—'}</div>
                    </div>
                </div>
            `;
        }

        if (arrivalRetreat) {
            detailsHtml += `
                <div class="detail-section">
                    <div class="detail-label">🚐 ${t('person_transfer_to_retreat')}</div>
                    <div class="text-sm space-y-1">
                        ${arrivalRetreat.flight_datetime ? `<div><span class="opacity-60">${t('person_arrival_short')}:</span> ${formatDatetimeShort(arrivalRetreat.flight_datetime)}</div>` : ''}
                        <div><span class="opacity-60">${t('person_transfer')}:</span> ${arrivalRetreat.needs_transfer === 'yes' ? '✅ ' + t('person_transfer_needed') : arrivalRetreat.needs_transfer === 'no' ? '❌ ' + t('person_transfer_not_needed') : '—'}</div>
                    </div>
                </div>
            `;
        }

        if (departure) {
            const departureTime = formatFlightDateTime(departure.flight_datetime, departure.notes);
            const ashramDeparture = reg.departure_datetime
                ? formatDatetimeShort(reg.departure_datetime)
                : (departure.flight_datetime ? formatDatetimeShort(addHoursToDatetime(departure.flight_datetime, -7)) : null);
            detailsHtml += `
                <div class="detail-section">
                    <div class="detail-label">✈️ ${t('person_departure')}</div>
                    <div class="text-sm space-y-1">
                        ${departureTime ? `<div><span class="opacity-60">${t('person_flight')}:</span> ${departureTime}${departure.flight_number ? ` (${departure.flight_number})` : ''}</div>` : ''}
                        ${ashramDeparture ? `<div><span class="opacity-60">${t('person_departure_from_srsk')}:</span> ${ashramDeparture}</div>` : ''}
                        <div><span class="opacity-60">${t('person_transfer')}:</span> ${departure.needs_transfer === 'yes' ? '✅ ' + t('person_transfer_needed') : departure.needs_transfer === 'no' ? '❌ ' + t('person_transfer_not_needed') : departure.needs_transfer || '—'}</div>
                    </div>
                </div>
            `;
        }

        if (departureRetreat) {
            detailsHtml += `
                <div class="detail-section">
                    <div class="detail-label">🚐 ${t('person_transfer_from_retreat')}</div>
                    <div class="text-sm space-y-1">
                        ${departureRetreat.flight_datetime ? `<div><span class="opacity-60">${t('person_departure_short')}:</span> ${formatDatetimeShort(departureRetreat.flight_datetime)}</div>` : ''}
                        <div><span class="opacity-60">${t('person_transfer')}:</span> ${departureRetreat.needs_transfer === 'yes' ? '✅ ' + t('person_transfer_needed') : departureRetreat.needs_transfer === 'no' ? '❌ ' + t('person_transfer_not_needed') : '—'}</div>
                    </div>
                </div>
            `;
        }

        // Размещение: все брони ретрита (из residents) или guest_accommodations для старых данных
        const stays = reg.residents || [];
        const accommodation = reg.guest_accommodations?.[0];

        if (stays.length) {
            const today = DateUtils.toISO(new Date());
            for (const resident of stays) {
                // Несколько броней — у каждой заголовок: где и в каком статусе
                if (stays.length > 1) {
                    const place = !resident.room_id ? t('self_accommodation')
                        : resident.rooms ? `${resident.rooms.buildings ? Layout.getName(resident.rooms.buildings) + ', ' : ''}${resident.rooms.number || ''}` : '';
                    const state = resident.status === 'checked_out' || (resident.check_out && resident.check_out < today)
                        ? (Layout.t('person_stay_left') === 'person_stay_left' ? 'выехал(а)' : Layout.t('person_stay_left'))
                        : resident.check_in > today
                            ? (Layout.t('expected_guests') === 'expected_guests' ? 'ожидается' : Layout.t('expected_guests').toLowerCase())
                            : (Layout.t('person_stay_now') === 'person_stay_now' ? 'живёт сейчас' : Layout.t('person_stay_now'));
                    detailsHtml += `<div class="mt-3 pt-2 border-t border-base-300 text-sm font-semibold">${e(place)} · ${formatDate(resident.check_in)} — ${formatDate(resident.check_out)} <span class="font-normal opacity-60">· ${e(state)}</span></div>`;
                }
                // Self-accommodation (NULL room_id)
                if (!resident.room_id) {
                    detailsHtml += `
                        <div class="detail-section">
                            <div class="detail-label">🏠 ${t('person_accommodation')}</div>
                            <div class="text-sm font-medium text-error bg-error/20 px-2 py-1 rounded inline-block">${t('self_accommodation')}</div>
                        </div>
                    `;
                } else if (resident.rooms) {
                    // Regular accommodation
                    const buildingName = resident.rooms.buildings ? Layout.getName(resident.rooms.buildings) : '';
                    const roomNumber = resident.rooms.number || '';
                    detailsHtml += `
                        <div class="detail-section">
                            <div class="detail-label">🏠 ${t('person_accommodation')}</div>
                            <div class="text-sm font-medium text-success">${buildingName ? buildingName + ', ' : ''}${roomNumber}</div>
                        </div>
                    `;
                }
                // Даты заезда/выезда для ретритного resident
                detailsHtml += `
                    <div class="detail-section">
                        <div class="detail-label">📅 ${t('person_stay_dates')}</div>
                        <div class="grid grid-cols-2 gap-2" style="max-width: 320px;">
                            <div>
                                <span class="text-xs opacity-60">${t('person_check_in')}</span>
                                <input type="date" class="input input-bordered input-xs w-full" value="${resident.check_in || ''}" data-action="change-resident-dates" data-resident-id="${resident.id}" data-field="check_in" />
                            </div>
                            <div>
                                <span class="text-xs opacity-60">${t('person_check_out')}</span>
                                <input type="date" class="input input-bordered input-xs w-full" value="${resident.check_out || ''}" data-action="change-resident-dates" data-resident-id="${resident.id}" data-field="check_out" />
                            </div>
                        </div>
                    </div>
                `;
                const cat = resident.resident_categories;
                const catOptionsHtml = residentCategories.map(c =>
                    `<option value="${c.id}" ${c.id === resident.category_id ? 'selected' : ''}>${Layout.getName(c)}</option>`
                ).join('');
                detailsHtml += `
                    <div class="detail-section">
                        <div class="detail-label" data-i18n="category">${t('category')}</div>
                        <div class="flex items-center gap-2">
                            ${cat ? (() => { const c = Utils.safeColor(cat.color); return `<span class="badge badge-sm" style="background-color: ${c}20; color: ${c}; border-color: ${c}">${Layout.getName(cat)}</span>`; })() : ''}
                            <select class="select select-xs select-bordered" data-action="change-category" data-resident-id="${resident.id}">
                                ${catOptionsHtml}
                            </select>
                        </div>
                    </div>
                `;
                detailsHtml += `
                    <div class="detail-section">
                        <div class="detail-label">${t('meal_type')}</div>
                        <label class="flex items-center gap-2 cursor-pointer">
                            <input type="checkbox" class="checkbox checkbox-xs checkbox-success" data-action="change-meals" data-resident-id="${resident.id}" ${resident.has_meals ? 'checked' : ''} />
                            <span class="text-sm">${t('meal_type_prasad')}</span>
                        </label>
                        <div data-meal-details="${resident.id}" class="${resident.has_meals ? '' : 'hidden'}">
                            <div class="flex items-center gap-3 mt-1">
                                <label class="flex items-center gap-1 cursor-pointer">
                                    <input type="checkbox" class="checkbox checkbox-xs" data-action="change-meal-detail" data-resident-id="${resident.id}" data-field="breakfast" ${resident.breakfast !== false ? 'checked' : ''} />
                                    <span class="text-xs">${t('breakfast')}</span>
                                </label>
                                <label class="flex items-center gap-1 cursor-pointer">
                                    <input type="checkbox" class="checkbox checkbox-xs" data-action="change-meal-detail" data-resident-id="${resident.id}" data-field="lunch" ${resident.lunch !== false ? 'checked' : ''} />
                                    <span class="text-xs">${t('lunch')}</span>
                                </label>
                            </div>
                            <div class="flex items-center gap-2 mt-1">
                                <span class="opacity-60 text-xs">${t('person_meal_period')}</span>
                                <input type="date" class="input input-bordered input-xs" data-action="change-meal-date" data-resident-id="${resident.id}" data-field="meal_start_date" value="${resident.meal_start_date || resident.check_in || ''}" />
                                <span class="opacity-60 text-xs">—</span>
                                <input type="date" class="input input-bordered input-xs" data-action="change-meal-date" data-resident-id="${resident.id}" data-field="meal_end_date" value="${resident.meal_end_date || resident.check_out || ''}" />
                            </div>
                        </div>
                    </div>
                `;
            }
        } else if (accommodation?.room_number) {
            // Legacy accommodation data
            detailsHtml += `
                <div class="detail-section">
                    <div class="detail-label">🏠 ${t('person_accommodation')}</div>
                    <div class="text-sm font-medium text-success">${accommodation.building_name ? accommodation.building_name + ', ' : ''}${accommodation.room_number}</div>
                </div>
            `;
        }

        if (reg.companions) {
            detailsHtml += `
                <div class="detail-section">
                    <div class="detail-label">👨‍👩‍👧 ${t('person_companions')}</div>
                    <div class="text-sm">${reg.companions}</div>
                </div>
            `;
        }

        if (reg.accommodation_wishes) {
            detailsHtml += `
                <div class="detail-section">
                    <div class="detail-label">🏨 ${t('person_accommodation_wishes')}</div>
                    <div class="text-sm">${reg.accommodation_wishes}</div>
                </div>
            `;
        }

        if (reg.special_needs) {
            detailsHtml += `
                <div class="detail-section">
                    <div class="detail-label">${t('special_needs_col')}</div>
                    <div class="text-sm text-amber-700 font-medium whitespace-pre-line">${e(reg.special_needs)}</div>
                </div>
            `;
        }

        if (reg.extended_stay) {
            detailsHtml += `
                <div class="detail-section">
                    <div class="detail-label">📅 ${t('person_after_retreat')}</div>
                    <div class="text-sm whitespace-pre-line">${reg.extended_stay}</div>
                </div>
            `;
        }

        if (reg.meal_type) {
            const mealTypeLabels = {
                'prasad': t('meal_type_prasad'),
                'self': t('meal_type_self'),
                'child': t('meal_type_child')
            };
            detailsHtml += `
                <div class="detail-section">
                    <div class="detail-label">🍽️ ${t('meal_type')}</div>
                    <div class="text-sm">${mealTypeLabels[reg.meal_type] || reg.meal_type}</div>
                </div>
            `;
        }

        if (reg.payment_notes) {
            detailsHtml += `
                <div class="detail-section">
                    <div class="detail-label">💳 ${t('person_payment')}</div>
                    <div class="text-sm">${e(reg.payment_notes)}</div>
                </div>
            `;
        }

        if (reg.org_notes) {
            detailsHtml += `
                <div class="detail-section">
                    <div class="detail-label">📋 ${t('person_org_notes')}</div>
                    <div class="text-sm whitespace-pre-line">${e(reg.org_notes)}</div>
                </div>
            `;
        }

        if (reg.guest_questions) {
            detailsHtml += `
                <div class="detail-section">
                    <div class="detail-label">❓ ${t('person_questions')}</div>
                    <div class="text-sm whitespace-pre-line">${e(reg.guest_questions)}</div>
                </div>
            `;
        }

        const regDateStr = reg.registration_date ? `<span class="text-xs opacity-40 ml-2">${t('person_registered_short')} ${formatDate(reg.registration_date)}</span>` : '';

        // Actions section
        const actionsHtml = `
            <div class="detail-section border-t pt-3 mt-3 flex items-center gap-3 flex-wrap">
                <select class="select select-xs status-${reg.status}" style="min-width: 0; padding-right: 1.5rem;" data-action="update-registration-status" data-id="${reg.id}">
                    <option value="guest" ${reg.status === 'guest' ? 'selected' : ''}>${t('status_guest')}</option>
                    <option value="team" ${reg.status === 'team' ? 'selected' : ''}>${t('status_team')}</option>
                    <option value="cancelled" ${reg.status === 'cancelled' ? 'selected' : ''}>${t('status_cancelled')}</option>
                </select>
                <button class="btn btn-xs btn-outline gap-1" data-action="open-placement-modal" data-id="${reg.id}">
                    <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
                    </svg>
                    ${t('person_check_in_btn')}
                </button>
                <button class="btn btn-xs btn-ghost gap-1" data-action="open-edit-reg-modal" data-id="${reg.id}">
                    <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                    </svg>
                    ${t('edit')}
                </button>
                <button class="btn btn-xs btn-ghost text-error gap-1 ml-auto" data-action="delete-registration" data-id="${reg.id}">
                    <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                    ${t('delete')}
                </button>
            </div>
        `;

        return `
            <div class="retreat-card border rounded-lg p-3 expanded" data-action="toggle-expanded">
                <div class="flex items-center justify-between">
                    <div class="flex-1 min-w-0">
                        <div class="font-medium">${retreat ? Layout.getName(retreat) : '—'}${regDateStr}</div>
                        ${retreat ? `<div class="text-sm opacity-60">${formatDate(retreat.start_date)} — ${formatDate(retreat.end_date)}</div>` : ''}
                    </div>
                    <div class="flex items-center gap-2">
                        <span class="badge ${statusClass}">${statusLabel}</span>
                        <svg class="chevron w-4 h-4 opacity-40" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"/></svg>
                    </div>
                </div>
                <div class="details">${detailsHtml}${actionsHtml}</div>
            </div>
        `;
    }).join('') + dealsOnly.map(d => `
            <div class="retreat-card border rounded-lg p-3" data-action="toggle-expanded">
                <div class="flex items-center justify-between">
                    <div class="flex-1 min-w-0">
                        <div class="font-medium">${Layout.getName(d.retreats)}</div>
                        <div class="text-sm opacity-60">${formatDate(d.retreats.start_date)} — ${formatDate(d.retreats.end_date)}</div>
                    </div>
                    <div class="flex items-center gap-2">
                        <span class="badge ${d.status === 'cancelled' ? 'status-cancelled' : ''}">${d.status === 'cancelled' ? 'Отменён' : 'Сделка в CRM'}</span>
                        <svg class="chevron w-4 h-4 opacity-40" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"/></svg>
                    </div>
                </div>
                <div class="details">${renderDealSummary(d.retreat_id)}</div>
            </div>
        `).join('');
}

// «Ребёнок подтверждён» (мигр. 651): рядом с датой рождения — галочка, кто и когда
async function renderChildConfirmed() {
    const el = document.getElementById('viewBirthDate');
    if (!person.child_confirmed_at) return;
    const mark = document.createElement('span');
    mark.className = 'badge badge-success badge-sm ml-2';
    mark.textContent = '✓ ' + t('child_confirmed');
    el.appendChild(mark);
    const when = formatDate(person.child_confirmed_at.slice(0, 10));
    mark.title = when;
    if (person.child_confirmed_by) {
        const { data } = await Layout.db.from('vaishnavas')
            .select('spiritual_name, first_name, last_name').eq('user_id', person.child_confirmed_by).maybeSingle();
        if (data) mark.title = `${getVaishnavName(data, '')} · ${when}`;
    }
}

// ==================== CHILDREN ====================

async function loadChildren(personId) {
    const { data } = await Layout.db
        .from('vaishnavas')
        .select('id, first_name, last_name, spiritual_name, gender, birth_date, photo_url')
        .eq('parent_id', personId)
        .eq('is_deleted', false)
        .order('birth_date', { ascending: true });
    children = data || [];
    renderChildren();
}

function renderChildren() {
    const container = document.getElementById('childrenList');
    const emptyState = document.getElementById('emptyChildren');
    const countBadge = document.getElementById('childrenCount');

    countBadge.textContent = children.length;

    if (children.length === 0) {
        container.innerHTML = '';
        emptyState.classList.remove('hidden');
        return;
    }

    emptyState.classList.add('hidden');

    if (!container._delegated) {
        container._delegated = true;
        container.addEventListener('click', ev => {
            const el = ev.target.closest('[data-action]');
            if (!el) return;
            switch (el.dataset.action) {
                case 'open-child': window.location.href = `person.html?id=${el.dataset.id}`; break;
                case 'edit-child': openAddChildModal(el.dataset.id); break;
            }
        });
    }

    container.innerHTML = children.map(child => {
        const name = getVaishnavName(child);
        const age = child.birth_date ? DateUtils.calculateAge(child.birth_date) : null;
        const genderIcon = child.gender === 'male' ? '👦' : child.gender === 'female' ? '👧' : '👶';
        const ageStr = age !== null ? `${age} ${t('years_short')}` : '';
        const initials = (child.first_name?.[0] || '') + (child.last_name?.[0] || '');

        return `
            <div class="flex items-center gap-3 p-2 rounded-lg hover:bg-base-200 cursor-pointer" data-action="open-child" data-id="${child.id}">
                ${child.photo_url
                    ? `<img src="${e(child.photo_url)}" class="w-10 h-10 rounded-full object-cover" alt="">`
                    : `<div class="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center text-sm font-medium">${initials.toUpperCase() || '?'}</div>`
                }
                <div class="flex-1 min-w-0">
                    <div class="font-medium truncate">${e(name)}</div>
                    <div class="text-xs opacity-60">${genderIcon} ${ageStr}</div>
                </div>
                <button class="btn btn-ghost btn-xs btn-circle" data-action="edit-child" data-id="${child.id}" title="${t('edit')}">
                    <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                    </svg>
                </button>
            </div>
        `;
    }).join('');
}

function openAddChildModal(childId = null) {
    const form = document.getElementById('addChildForm');
    form.reset();
    document.getElementById('editChildId').value = '';

    if (childId) {
        const child = children.find(c => c.id === childId);
        if (child) {
            document.getElementById('editChildId').value = child.id;
            document.getElementById('childFirstName').value = child.first_name || '';
            document.getElementById('childLastName').value = child.last_name || '';
            document.getElementById('childGender').value = child.gender || '';
            document.getElementById('childBirthDate').value = child.birth_date || '';
        }
        document.getElementById('childModalTitle').textContent = t('edit_child');
    } else {
        document.getElementById('childModalTitle').textContent = t('add_child');
    }

    document.getElementById('addChildModal').showModal();
}

async function saveChild(event) {
    event.preventDefault();

    const childId = document.getElementById('editChildId').value;
    const childData = {
        first_name: document.getElementById('childFirstName').value || null,
        last_name: document.getElementById('childLastName').value || null,
        gender: document.getElementById('childGender').value || null,
        birth_date: document.getElementById('childBirthDate').value || null,
        parent_id: person.id
    };

    if (!childData.first_name) {
        Layout.showNotification(t('name_required'), 'warning');
        return;
    }

    let result;
    if (childId) {
        result = await Layout.db.from('vaishnavas').update(childData).eq('id', childId);
    } else {
        result = await Layout.db.from('vaishnavas').insert(childData);
    }

    if (result.error) {
        console.error('Error saving child:', result.error);
        Layout.showNotification(t('error_saving'), 'error');
        return;
    }

    document.getElementById('addChildModal').close();
    await loadChildren(person.id);
    Layout.showNotification(childId ? t('child_updated') : t('child_added'), 'success');
}

async function makeIndependent() {
    if (!person?.parent_id) return;

    const confirmed = confirm(t('person_confirm_make_independent'));
    if (!confirmed) return;

    const { error } = await Layout.db
        .from('vaishnavas')
        .update({ parent_id: null })
        .eq('id', person.id);

    if (error) {
        console.error('Error making independent:', error);
        Layout.showNotification(t('error_saving'), 'error');
        return;
    }

    person.parent_id = null;
    person.parent = null;
    renderPerson();
    Layout.showNotification(t('person_now_independent'), 'success');
}

// ==================== PHOTO ====================

// Фото для FRRO (мигр. 877, ВГ 08.12): паспортное, в закрытом хранилище. Видят сам человек и суперпользователи —
// миниатюра «FRRO» рядом с аватаром; нет личного фото — оно же в аватаре. Остальным — заглушка, как и было.
let frroPhotoUrl = null;
async function renderFrroPhoto() {
    const box = document.getElementById('frroPhoto');
    frroPhotoUrl = null;
    if (box) { box.classList.add('hidden'); box.replaceChildren(); }
    const me = window.currentUser;
    if (!person?.form3_photo_path || !(me?.is_superuser || me?.vaishnava_id === person.id)) return;
    const { data, error } = await Layout.db.storage.from('form3-photos').createSignedUrl(person.form3_photo_path, 3600);
    if (error || !data?.signedUrl) return;
    frroPhotoUrl = data.signedUrl;
    if (box) {
        const img = document.createElement('img');
        img.src = frroPhotoUrl;
        img.alt = '';
        img.className = 'w-12 h-14 object-cover rounded cursor-pointer';
        img.onclick = () => Layout.openPhotoModal(frroPhotoUrl);
        const cap = document.createElement('div');
        cap.className = 'text-[10px] text-center leading-tight';
        cap.textContent = 'фото для FRRO';
        box.title = me?.vaishnava_id === person.id
            ? 'Это фото подано в FRRO. Его видите вы и администраторы'
            : 'Фото, поданное в FRRO. Видят только сам человек и суперпользователи';
        box.append(img, cap);
        box.classList.remove('hidden');
    }
    if (!person.photo_url) {
        const avatarEl = document.getElementById('personAvatar');
        if (avatarEl && avatarEl.tagName !== 'IMG') {
            const img = document.createElement('img');
            img.src = frroPhotoUrl;
            img.alt = '';
            img.className = 'person-avatar-lg object-cover';
            img.id = 'personAvatar';
            avatarEl.replaceWith(img);
        }
    }
}

function onAvatarClick() {
    if (isEditMode) {
        document.getElementById('photoInput').click();
    } else if (person?.photo_url || frroPhotoUrl) {
        Layout.openPhotoModal(person.photo_url || frroPhotoUrl);
    }
}

async function deletePhoto() {
    if (!person || !person.photo_url) return;
    const confirmed = await ModalUtils.confirm(t('person_confirm_delete_photo'));
    if (!confirmed) return;

    try {
        if (person.photo_url.includes('vaishnava-photos')) {
            const oldPath = person.photo_url.split('/vaishnava-photos/')[1];
            if (oldPath) {
                await Layout.db.storage.from('vaishnava-photos').remove([oldPath]);
            }
        }

        await Layout.db.from('vaishnavas').update({ photo_url: null }).eq('id', person.id);
        person.photo_url = null;
        renderPerson();
    } catch (err) {
        console.error('Delete photo error:', err);
        Layout.showNotification(t('error_deleting'), 'error');
    }
}

let cropper = null;

function uploadPhoto(input) {
    const file = input.files?.[0];
    if (!file || !person) return;

    if (file.size > 10 * 1024 * 1024) {
        Layout.showNotification(t('person_file_too_large'), 'warning');
        input.value = '';
        return;
    }

    const reader = new FileReader();
    reader.onload = function(e) {
        const cropImage = document.getElementById('cropImage');
        cropImage.src = e.target.result;

        if (cropper) { cropper.destroy(); cropper = null; }

        document.getElementById('cropModal').showModal();

        cropImage.onload = function() {
            cropper = new Cropper(cropImage, {
                aspectRatio: 1,
                viewMode: 2,
                dragMode: 'move',
                autoCropArea: 0.9,
                restore: false,
                guides: true,
                center: true,
                highlight: false,
                cropBoxMovable: true,
                cropBoxResizable: false,
                toggleDragModeOnDblclick: false,
                preview: '#cropPreview',
                ready: () => document.getElementById('zoomRange').value = 1,
                zoom: (e) => {
                    if (e.detail.ratio > 3) { e.preventDefault(); cropper.zoomTo(3); }
                    if (e.detail.ratio < 0.1) { e.preventDefault(); cropper.zoomTo(0.1); }
                    document.getElementById('zoomRange').value = e.detail.ratio;
                }
            });
        };
    };
    reader.readAsDataURL(file);
    input.value = '';
}

function handleZoomRange(value) {
    if (cropper) cropper.zoomTo(parseFloat(value));
}

function closeCropModal() {
    document.getElementById('cropModal').close();
    if (cropper) { cropper.destroy(); cropper = null; }
}

async function saveCroppedPhoto() {
    if (!cropper || !person) return;

    const wrapper = document.querySelector('.avatar-wrapper');
    const overlay = document.getElementById('avatarOverlay');

    const canvas = cropper.getCroppedCanvas({ width: 300, height: 300, imageSmoothingEnabled: true, imageSmoothingQuality: 'high' });

    closeCropModal();

    wrapper.classList.add('avatar-uploading');
    overlay.innerHTML = '<span class="loading loading-spinner loading-md text-white"></span>';

    try {
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9));
        const fileName = `${person.id}_${Date.now()}.jpg`;

        if (person.photo_url && person.photo_url.includes('vaishnava-photos')) {
            const oldPath = person.photo_url.split('/vaishnava-photos/')[1];
            if (oldPath) await Layout.db.storage.from('vaishnava-photos').remove([oldPath]);
        }

        const { error: uploadError } = await Layout.db.storage
            .from('vaishnava-photos')
            .upload(fileName, blob, { contentType: 'image/jpeg', cacheControl: '3600', upsert: true });

        if (uploadError) throw uploadError;

        const { data: { publicUrl } } = Layout.db.storage.from('vaishnava-photos').getPublicUrl(fileName);

        await Layout.db.from('vaishnavas').update({ photo_url: publicUrl }).eq('id', person.id);

        person.photo_url = publicUrl;
        renderPerson();

    } catch (err) {
        console.error('Upload error:', err);
        Layout.showNotification(t('person_upload_error'), 'error');
    } finally {
        wrapper.classList.remove('avatar-uploading');
        overlay.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" /><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" /></svg>`;
    }
}

window.onLanguageChange = function(lang) {
    populateCountriesList();
    populateDepartmentsSelect();
    renderPerson();
    renderRegistrations();
    renderStayHistory();
    renderDuplicatesBanner();
    renderChildren();
    Layout.updateAllTranslations();
};

// ==================== СЕМЬЯ (этап 7 интеграции финмодуля) ====================
// Постоянные связи для общего доступа к финансовым итогам в Guest Portal.
// Одна строка на пару; relation = «кем relative приходится vaishnava»,
// при показе с другой стороны child/parent инвертируются.
let familyLinks = [];

function familyName(p) {
    return p?.spiritual_name || `${p?.first_name || ''} ${p?.last_name || ''}`.trim() || '—';
}

function invertRelation(rel) {
    return rel === 'child' ? 'parent' : rel === 'parent' ? 'child' : rel;
}

async function loadFamily(personId) {
    const { data, error } = await Layout.db
        .from('family_links')
        .select(`id, vaishnava_id, relative_id, relation, full_details,
            va:vaishnavas!family_links_vaishnava_id_fkey(id, spiritual_name, first_name, last_name),
            rel:vaishnavas!family_links_relative_id_fkey(id, spiritual_name, first_name, last_name)`)
        .or(`vaishnava_id.eq.${personId},relative_id.eq.${personId}`);
    if (error) { console.error('Семья:', error); return; }
    familyLinks = (data || []).map(l => {
        const outgoing = l.vaishnava_id === personId;
        return {
            id: l.id,
            other: outgoing ? l.rel : l.va,
            relation: outgoing ? l.relation : invertRelation(l.relation),
            fullDetails: l.full_details
        };
    });
    renderFamily();
}

// Дубли и семья: edit_vaishnava или узкое право менеджера CRM manage_duplicates (мигр. 840)
function canManageDuplicates() {
    return !!(window.hasPermission?.('edit_vaishnava') || window.hasPermission?.('manage_duplicates'));
}

function renderFamily() {
    const list = document.getElementById('familyList');
    const empty = document.getElementById('emptyFamily');
    const canEdit = canManageDuplicates();
    document.getElementById('familyAddBtn')?.classList.toggle('hidden', !canEdit);
    empty.classList.toggle('hidden', familyLinks.length > 0);
    list.innerHTML = familyLinks.map(l => `
        <div class="flex items-center justify-between border border-base-300 rounded-lg px-3 py-2">
            <div>
                <a href="person.html?id=${l.other?.id}" class="link link-primary font-medium">${e(familyName(l.other))}</a>
                <span class="text-sm opacity-60 ml-2">${t('family_rel_' + l.relation)}</span>
            </div>
            <div class="flex items-center gap-3">
                ${canEdit ? `<label class="label cursor-pointer gap-2 py-0" title="${t('family_full_details_hint')}">
                    <span class="label-text text-xs opacity-70">${t('family_full_details')}</span>
                    <input type="checkbox" class="toggle toggle-xs toggle-primary" data-action="toggle-family-details" data-link-id="${l.id}" ${l.fullDetails ? 'checked' : ''}>
                </label>
                <button class="btn btn-ghost btn-xs text-error" data-action="remove-family-link" data-link-id="${l.id}" title="${t('delete')}">
                    <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg>
                </button>` : ''}
            </div>
        </div>`).join('');
}

function openAddFamilyModal() {
    document.getElementById('familySearch').value = '';
    document.getElementById('familyRelativeId').value = '';
    const box = document.getElementById('familySearchResults');
    box.innerHTML = '';   // не оставляем прошлые результаты в скрытом боксе
    box.classList.add('hidden');
    document.getElementById('addFamilyModal').showModal();
}

async function familySearchInput() {
    const q = document.getElementById('familySearch').value.trim();
    const box = document.getElementById('familySearchResults');
    document.getElementById('familyRelativeId').value = '';
    if (q.length < 2) { box.classList.add('hidden'); return; }
    const { data } = await Layout.db.from('vaishnavas')
        .select('id, spiritual_name, first_name, last_name')
        .or(`spiritual_name.ilike.%${q}%,first_name.ilike.%${q}%,last_name.ilike.%${q}%`)
        .eq('is_deleted', false)
        .neq('id', person.id)
        .limit(8);
    const linked = new Set(familyLinks.map(l => l.other?.id));
    const rows = (data || []).filter(v => !linked.has(v.id));
    box.innerHTML = rows.map(v =>
        `<div class="px-3 py-2 cursor-pointer hover:bg-base-200" data-action="pick-family-person" data-person-id="${v.id}" data-person-name="${e(familyName(v))}">${e(familyName(v))}</div>`
    ).join('') || `<div class="px-3 py-2 opacity-60">—</div>`;
    box.classList.remove('hidden');
}

async function saveFamilyLink() {
    const relativeId = document.getElementById('familyRelativeId').value;
    if (!relativeId) {
        Layout.showNotification(t('family_relation') + ': ' + t('search'), 'warning');
        return;
    }
    const { error } = await Layout.db.from('family_links').insert({
        vaishnava_id: person.id,
        relative_id: relativeId,
        relation: document.getElementById('familyRelation').value,
        created_by: window.currentUser?.vaishnava_id || null
    });
    if (error) { Layout.handleError(error, 'Семья'); return; }
    document.getElementById('addFamilyModal').close();
    Layout.showNotification(t('saved'), 'success');
    await Promise.all([loadFamily(person.id), loadDuplicates(person.id)]);   // семья — уже не «возможно, одно лицо»
}

async function removeFamilyLink(linkId) {
    if (!confirm(t('family_remove_confirm'))) return;
    const { error } = await Layout.db.from('family_links').delete().eq('id', linkId);
    if (error) { Layout.handleError(error, 'Семья'); return; }
    await loadFamily(person.id);
}

// Полная детализация: обе стороны связи видят строки друг друга в портале
async function toggleFamilyDetails(linkId, on) {
    const { error } = await Layout.db.from('family_links')
        .update({ full_details: on }).eq('id', linkId);
    if (error) { Layout.handleError(error, 'Семья'); await loadFamily(person.id); return; }
    const link = familyLinks.find(l => l.id === linkId);
    if (link) link.fullDetails = on;
    Layout.showNotification(t('saved'), 'success');
}

// ==================== НЕПОЛНАЯ КАРТОЧКА, «ВОЗМОЖНО, ОДНО ЛИЦО», ИСТОРИЯ ПРОЖИВАНИЯ (ВГ 02.10) ====================

const MISSING_FIELD_INPUT = { phone: 'editPhone', email: 'editEmail', telegram: 'editTelegram', birth: 'editBirthDate' };
const WARNING_ICON = '<svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>';
const PEOPLE_ICON = '<svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" /></svg>';

// ⚠ Неполная карточка: нет телефона, почты, Телеграма или года рождения. Клик — сразу на поле
function renderIncompleteBanner() {
    const banner = document.getElementById('incompleteBanner');
    const missing = VaishnavasUtils.missingContacts(person);
    banner.classList.toggle('hidden', missing.length === 0);
    if (!missing.length) return;
    const canEdit = canEditProfile();
    const items = missing.map(k => canEdit
        ? `<button type="button" class="link font-medium" data-action="fill-missing" data-field="${k}">${e(VaishnavasUtils.missingLabel(k))}</button>`
        : `<span class="font-medium">${e(VaishnavasUtils.missingLabel(k))}</span>`).join(', ');
    const text = canEdit
        ? tr('person_incomplete_hint', 'Не хватает: {list}. Нажмите, чтобы дополнить').replace('{list}', items)
        : items;
    banner.innerHTML = `${WARNING_ICON}<div><b>${e(tr('person_incomplete', 'Неполная карточка'))}</b> — ${text}</div>`;
}

function fillMissing(field) {
    if (!isEditMode) enterEditMode();
    const input = document.getElementById(MISSING_FIELD_INPUT[field]);
    if (!input) return;
    input.scrollIntoView({ block: 'center' });
    input.focus();
}

// «Возможно, одно лицо»: похожее имя, тот же телефон или почта (vaishnava_duplicates)
let duplicates = [];

async function loadDuplicates(personId) {
    duplicates = [];
    const { data, error } = await Layout.db.rpc('vaishnava_duplicates', { p_id: personId });
    if (error || !data?.length) { renderDuplicatesBanner(); return; }
    const others = data.map(d => d.a_id === personId
        ? { id: d.b_id, reason: d.reason, signedIn: d.b_signed_in }
        : { id: d.a_id, reason: d.reason, signedIn: d.a_signed_in });
    const { data: people } = await Layout.db.from('vaishnavas')
        .select('id, spiritual_name, first_name, last_name, created_at')
        .in('id', others.map(o => o.id));
    duplicates = others
        .map(o => ({ ...o, person: (people || []).find(p => p.id === o.id) }))
        .filter(o => o.person);
    renderDuplicatesBanner();
}

function renderDuplicatesBanner() {
    const banner = document.getElementById('duplicatesBanner');
    banner.classList.toggle('hidden', duplicates.length === 0);
    if (!duplicates.length) return;
    const canMerge = canManageDuplicates();
    const reasons = {
        login: tr('person_dup_reason_login', 'один вход в портал'),
        name: tr('person_dup_reason_name', 'похожее имя'),
        phone: tr('person_dup_reason_phone', 'тот же телефон'),
        email: tr('person_dup_reason_email', 'та же почта')
    };
    const rows = duplicates.map(d => {
        const created = formatDate(d.person.created_at.slice(0, 10));
        const meta = [reasons[d.reason], d.signedIn ? tr('person_dup_has_login', 'входил на сайт') : null, created]
            .filter(Boolean).join(' · ');
        // Общий вход: один человек → слить, семья → связь, разные → разделить вход
        const buttons = !canMerge ? '' : d.reason === 'login' ? `
            <button type="button" class="btn btn-xs btn-primary" data-action="merge-dup" data-id="${d.id}">${e(tr('person_same_merge', 'Один человек — слить'))}</button>
            <button type="button" class="btn btn-xs btn-outline" data-action="family-dup" data-id="${d.id}">${e(tr('person_dup_family', 'Семья…'))}</button>
            <button type="button" class="btn btn-xs btn-ghost" data-action="split-login" data-id="${d.id}">${e(tr('person_not_same', 'Это разные люди'))}</button>` : `
            <button type="button" class="btn btn-xs btn-primary" data-action="merge-dup" data-id="${d.id}">${e(tr('person_merge', 'Слить'))}</button>
            <button type="button" class="btn btn-xs btn-ghost" data-action="not-dup" data-id="${d.id}">${e(tr('person_not_same', 'Это разные люди'))}</button>`;
        return `<div class="flex flex-wrap items-center gap-2">
            <a class="link font-medium" href="person.html?id=${d.id}">${e(getVaishnavName(d.person))}</a>
            <span class="text-xs opacity-70">${e(meta)}</span>${buttons}
        </div>`;
    }).join('');
    banner.className = 'alert alert-info mb-4 items-start';
    banner.innerHTML = `${PEOPLE_ICON}<div class="space-y-1"><b>${e(tr('person_maybe_same', 'Возможно, одно лицо'))}</b>${rows}</div>`;
}

async function mergeDuplicate(otherId) {
    const dup = duplicates.find(d => d.id === otherId);
    if (!dup) return;
    const message = tr('person_merge_confirm', 'Слить карточки «{a}» и «{b}»? Останется карточка, с которой входили на сайт, пустые поля дополнятся из второй, брони, оплаты и история перейдут к ней. Отменить нельзя.')
        .replace('{a}', getVaishnavName(person)).replace('{b}', getVaishnavName(dup.person));
    if (!await ModalUtils.confirm(message)) return;
    const { data, error } = await Layout.db.rpc('vaishnava_merge', { p_main: person.id, p_dup: otherId });
    if (error) { Layout.handleError(error, tr('person_merge', 'Слить')); return; }
    if (!data?.ok) { Layout.showNotification(data?.error || t('error_saving'), 'error'); return; }
    Layout.showNotification(tr('person_merged', 'Карточки слиты'), 'success');
    // осталась вторая карточка (с неё входили на сайт) — переходим на неё
    if (data.main !== person.id) window.location.href = `person.html?id=${data.main}`;
    else window.location.reload();
}

// Общий вход, но это семья: открыть «Добавить в семью» уже с этим человеком
function familyFromDuplicate(otherId) {
    const dup = duplicates.find(d => d.id === otherId);
    if (!dup) return;
    openAddFamilyModal();
    document.getElementById('familySearch').value = getVaishnavName(dup.person);
    document.getElementById('familyRelativeId').value = dup.id;
}

// Общий вход, разные люди: спросить, чей вход, второго отвязать (vaishnava_split_login)
function openSplitLogin(otherId) {
    const dup = duplicates.find(d => d.id === otherId);
    if (!dup) return;
    const choice = (id, name) =>
        `<button type="button" class="btn btn-outline justify-start" data-action="split-login-keep" data-keep="${id}" data-other="${id === person.id ? dup.id : person.id}">${e(tr('person_split_keep', 'Вход — у {name}').replace('{name}', name))}</button>`;
    document.getElementById('splitLoginChoices').innerHTML =
        choice(person.id, getVaishnavName(person)) + choice(dup.id, getVaishnavName(dup.person));
    document.getElementById('splitLoginModal').showModal();
}

async function splitLogin(keepId, otherId) {
    const { data, error } = await Layout.db.rpc('vaishnava_split_login', { p_keep: keepId, p_other: otherId });
    if (error) { Layout.handleError(error, tr('person_not_same', 'Это разные люди')); return; }
    if (!data?.ok) { Layout.showNotification(data?.error || t('error_saving'), 'error'); return; }
    document.getElementById('splitLoginModal').close();
    Layout.showNotification(tr('person_split_done', 'Вход разделён'), 'success');
    await loadDuplicates(person.id);
}

async function markNotDuplicate(otherId) {
    const { error } = await Layout.db.rpc('vaishnava_mark_not_duplicate', { p_a: person.id, p_b: otherId });
    if (error) { Layout.handleError(error, tr('person_not_same', 'Это разные люди')); return; }
    duplicates = duplicates.filter(d => d.id !== otherId);
    renderDuplicatesBanner();
}

// История проживания: все места человека в шахматке, новые сверху; 3 последних, остальное — по кнопке
let stayHistory = [];
let stayHistoryExpanded = false;
const STAY_HISTORY_SHORT = 3;

async function loadStayHistory(personId) {
    const { data, error } = await Layout.db
        .from('residents')
        .select('id, check_in, check_out, notes, room_id, rooms(number, buildings(name_ru, name_en, name_hi)), retreats(name_ru, name_en, name_hi), resident_categories:category_id(name_ru, name_en, name_hi, color), departments:department_id(name_ru:name, color)')
        .eq('vaishnava_id', personId)
        .neq('status', 'cancelled')
        .order('check_in', { ascending: false });
    if (error) console.error('Error loading stay history:', error);
    stayHistory = data || [];
    renderStayHistory();
}

function renderStayHistory() {
    const list = document.getElementById('stayHistoryList');
    if (!stayHistory.length) {
        list.innerHTML = `<p class="text-sm opacity-60">${e(tr('person_stay_history_empty', 'В шахматке проживаний нет'))}</p>`;
        return;
    }
    const shown = stayHistoryExpanded ? stayHistory : stayHistory.slice(0, STAY_HISTORY_SHORT);
    const rows = shown.map(r => {
        const isNow = r.check_in <= today && r.check_out >= today;
        const until = r.check_out >= '2099-01-01' ? t('person_permanent') : formatDate(r.check_out);
        const room = r.rooms
            ? `${r.rooms.buildings ? Layout.getName(r.rooms.buildings) + ', ' : ''}${r.rooms.number}`
            : t('self_accommodation');
        const event = r.retreats ? Layout.getName(r.retreats) : tr('person_no_event', 'без события');
        const cat = r.resident_categories;
        const catBadge = cat
            ? (() => { const c = Utils.safeColor(cat.color); return `<span class="badge badge-sm" style="background-color: ${c}20; color: ${c}; border-color: ${c}">${e(Layout.getName(cat))}</span>`; })()
            : '';
        const dept = r.departments ? `<span class="text-xs opacity-70">${e(Layout.getName(r.departments))}</span>` : '';
        const notes = r.notes ? `<div class="text-xs opacity-60 mt-1">${e(r.notes)}</div>` : '';
        return `<div class="border-l-4 pl-3 py-1 ${isNow ? 'border-success' : 'border-base-300'}">
            <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <span class="font-medium">${formatDate(r.check_in)} — ${until}</span>
                <span>${e(room)}</span>
                <span class="opacity-70">${e(event)}</span>
                ${catBadge}${dept}
            </div>${notes}
        </div>`;
    }).join('');
    const toggle = stayHistory.length > STAY_HISTORY_SHORT
        ? `<button type="button" class="btn btn-ghost btn-xs mt-1" data-action="toggle-stay-history">${stayHistoryExpanded
            ? e(tr('person_hide', 'Свернуть'))
            : `${e(tr('person_show_all', 'Показать все'))} (${stayHistory.length})`}</button>`
        : '';
    list.innerHTML = rows + toggle;
}

// Делегирование кликов для секций детей, родителя и семьи
document.addEventListener('click', ev => {
    const el = ev.target.closest('[data-action]');
    if (!el) {
        // клик мимо результатов поиска — прячем выпадашку
        if (!ev.target.closest('#familySearchResults, #familySearch')) {
            document.getElementById('familySearchResults')?.classList.add('hidden');
        }
        return;
    }
    switch (el.dataset.action) {
        case 'open-add-child-modal': openAddChildModal(); break;
        case 'fill-missing': fillMissing(el.dataset.field); break;
        case 'merge-dup': mergeDuplicate(el.dataset.id); break;
        case 'not-dup': markNotDuplicate(el.dataset.id); break;
        case 'family-dup': familyFromDuplicate(el.dataset.id); break;
        case 'split-login': openSplitLogin(el.dataset.id); break;
        case 'split-login-keep': splitLogin(el.dataset.keep, el.dataset.other); break;
        case 'toggle-stay-history': stayHistoryExpanded = !stayHistoryExpanded; renderStayHistory(); break;
        case 'make-independent': makeIndependent(); break;
        case 'open-add-family-modal': openAddFamilyModal(); break;
        case 'save-family-link': saveFamilyLink(); break;
        case 'remove-family-link': removeFamilyLink(el.dataset.linkId); break;
        case 'toggle-family-details': toggleFamilyDetails(el.dataset.linkId, el.checked); break;
        case 'pick-family-person':
            document.getElementById('familySearch').value = el.dataset.personName;
            document.getElementById('familyRelativeId').value = el.dataset.personId;
            document.getElementById('familySearchResults').classList.add('hidden');
            break;
    }
});

document.getElementById('familySearch')?.addEventListener('input',
    Layout.debounce(familySearchInput, 300));

init();

// Плашка «проверьте месяц и год» сразу при вводе даты (ВГ 02.10.2026, js/date-guard.js)
{
    const getRetreat = async () => {
        const r = registrations.find(x => x.id === currentEditRegId)?.retreats;
        return r ? (await DateGuard.retreat(r.id)) || r : null;
    };
    [
        ['editArrivalDatetime', 'arrival', 'Прилёт'],
        ['editDepartureDatetime', 'departure', 'Вылет'],
        ['editArrivalAtAshram', 'arrival', 'Приезд в ШРСК'],
        ['editDepartureFromAshram', 'departure', 'Выезд из ШРСК']
    ].forEach(([id, kind, label]) => DateGuard.bind(document.getElementById(id), kind, label, getRetreat));
}
