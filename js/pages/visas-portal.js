// ==================== ВИЗЫ: ЗАКЛАДКА ДЛЯ ПОРТАЛА E-FRRO ====================
// Одна закладка: на странице входа вписывает логин и пароль, в заявке заполняет открытый шаг из анкеты.
// Капчу, файлы, оплату и кнопки «Login», «Save & Continue», «Submit» нажимает человек.
// Имена полей — из страниц портала (23.12.2026). Функция bm уезжает в закладку целиком: снаружи ничего не брать.
const VisaPortal = (() => {
    function bm() {
        (async () => {
            if (location.hostname !== 'indianfrro.gov.in') { alert('Эта закладка работает только на портале e-FRRO.'); return; }
            const KEY = 'srsk_efrro_fill';
            const sleep = ms => new Promise(r => setTimeout(r, ms));
            const shown = x => x.getClientRects().length > 0 && getComputedStyle(x).visibility === 'visible';
            const see = sel => [...document.querySelectorAll(sel)].find(x => shown(x) && !x.disabled);
            const put = (el, v) => {
                el.focus();
                const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
                Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
                ['input', 'change', 'blur'].forEach(n => el.dispatchEvent(new Event(n, { bubbles: true })));
            };

            // Из буфера; пароль — только в памяти страницы, анкета — до закрытия вкладки портала
            let fresh = null;
            try { fresh = JSON.parse(await navigator.clipboard.readText()); } catch (err) { /* в буфере не наше */ }
            if (fresh && fresh.srsk_efrro) {
                window.__srskEfrro = fresh.password ? { login: fresh.login, password: fresh.password } : null;
                if (fresh.data) sessionStorage.setItem(KEY, JSON.stringify({ who: fresh.who, service: fresh.service, data: fresh.data }));
                else sessionStorage.removeItem(KEY);
                if (!fresh.password) try { await navigator.clipboard.writeText(''); } catch (err) { /* буфер не очистился */ }
            }

            // ---------- вход ----------
            const form = () => see('app-registrationform');
            const nameBox = () => see('input[placeholder="username" i]');
            if (!form() && (see('input[type=password]') || nameBox())) {
                const d = window.__srskEfrro;
                if (!d) { alert('Логина и пароля нет. В ШРСК нажмите «Войти на портал» у человека или войдите сами.'); return; }
                if (!see('input[type=password]')) {
                    put(nameBox(), d.login);
                    await sleep(400);
                    const next = [...document.querySelectorAll('button')].find(b => shown(b) && /^\s*next\s*$/i.test(b.innerText));
                    if (next && !next.disabled) next.click();
                    for (let i = 0; i < 40 && !see('input[type=password]'); i++) await sleep(300);
                }
                const p = see('input[type=password]');
                if (!p) { alert('Логин вписан. Когда появится поле пароля, нажмите закладку ещё раз.'); return; }
                put(p, d.password);
                delete window.__srskEfrro;
                try { await navigator.clipboard.writeText(''); } catch (err) { /* буфер не очистился */ }
                return;
            }

            // ---------- заявка ----------
            let pack = null;
            try { pack = JSON.parse(sessionStorage.getItem(KEY)); } catch (err) { /* нет данных */ }
            if (!pack) { alert('Нет данных анкеты. В ШРСК нажмите «Заполнить заявку» у человека, потом закладку здесь.'); return; }
            if (!form()) { alert('Откройте заявку на портале (New Application или черновик) и нажмите закладку ещё раз.\n\nБуду заполнять: ' + pack.who); return; }
            if (window.__srskFilling) return;
            window.__srskFilling = true;
            for (let i = 0; i < 100 && document.querySelector('.overlay'); i++) await sleep(200);   // шаг ещё грузится
            await sleep(300);
            try { await fill(pack); } finally { window.__srskFilling = false; }

            async function fill({ who, service, data: d }) {
                const key = s => (s || '').toUpperCase().replace(/[^A-ZА-ЯЁ0-9]/g, '');
                const done = [], manual = [], changed = [];
                // Слова людей → как это может называться в списке портала. Не нашлось — человек выбирает сам
                const SAME = [
                    ['RUSSIA', 'RUSSIAN', 'RUSSIAN FEDERATION', 'RF', 'OF RUSSIA', 'РОССИЯ'], ['LATVIA', 'LATVIAN', 'LATVIJA', 'LATVIJAS'],
                    ['BY BIRTH', 'BIRTH'], ['BY NATURALIZATION', 'NATURALIZATION', 'BY NATURALISATION', 'NATURALISATION'], ['BY AIR', 'AIR'],
                    ['MOTHER', 'MAMA', 'МАМА', 'МАТЬ'], ['FATHER', 'ПАПА', 'ОТЕЦ'], ['SISTER', 'СЕСТРА'], ['BROTHER', 'БРАТ'], ['FRIEND', 'ДРУГ'],
                    ['MOTHER IN LAW', 'ТЕЩА'], ['HINDU', 'HINDUISM']
                ].map(g => g.map(key));
                const variants = (k, v) => {
                    if (k === 'visa_type' && /EMPLOY/i.test(v)) return ['EMPLOYMENTVISA', 'EMPLOYMENT'];
                    if (k === 'visa_type' && /ENTRY/i.test(v)) return ['ENTRYVISA', 'ENTRYXVISA', 'ENTRYX', 'ENTRY'];
                    if (k === 'visa_subtype') v = v.replace(/Х/gi, 'X').replace(/Е/gi, 'E');   // кириллица вместо латиницы
                    return SAME.find(g => g.includes(key(v))) || [key(v)];
                };
                const choose = (list, k, v, any) => {
                    const w = variants(k, v), t = x => key(x.textContent);
                    const only = f => { const l = list.filter(f); return l.length === 1 ? l[0] : null; };
                    return list.find(x => w.includes(t(x))) || only(x => w.some(q => t(x).startsWith(q))) || (any && only(x => w.some(q => t(x).includes(q)))) || null;
                };
                const field = (tag, n) => [...document.querySelectorAll(tag.split(',').map(x => x + '[formcontrolname="' + n + '"]').join())].find(shown);
                const date = v => /^\d{4}-\d{2}-\d{2}$/.test(v) ? v.slice(8) + '/' + v.slice(5, 7) + '/' + v.slice(0, 4) : null;

                const text = (n, k, label, how) => {
                    const x = field('input,textarea', n);
                    if (!x || !d[k]) return;
                    let v = d[k].trim();
                    if (how === 'date') { v = date(v); if (!v) { manual.push(label + ': дата «' + d[k] + '» не распознана'); return; } }
                    else if (how === 'phone') v = v.replace(/\D/g, '');
                    else if (how !== 'mail') v = v.toUpperCase();
                    // Знаки, которые портал отвергает: в именах и городах только буквы и точка, в номерах — буквы и цифры
                    const bad = { abc: /[^A-Z. ]+/g, code: /[^A-Z0-9]+/g, addr: /[^A-Z0-9./:(), -]+/g, short: /[^A-Z0-9 -]+/g }[how];
                    if (/[А-ЯЁ]/i.test(v)) { manual.push(label + ': в анкете кириллица «' + v + '»'); return; }
                    if (bad) {
                        const clean = v.replace(bad, how === 'code' ? '' : ' ').replace(/\s+/g, ' ').trim();
                        if (!clean) { manual.push(label + ': портал не примет «' + v + '»'); return; }
                        if (clean !== v && how !== 'code') changed.push(label + ': в анкете «' + v + '», портал принимает только «' + clean + '»');
                        v = clean;
                    }
                    if (x.maxLength > 0 && v.length > x.maxLength) { manual.push(label + ': длиннее ' + x.maxLength + ' знаков, сократите: ' + v); return; }
                    const was = x.value.trim();
                    if (was.toUpperCase() === v.toUpperCase()) { done.push(label); return; }
                    if (x.disabled) { manual.push(label + ': портал не даёт изменить, в анкете ' + v); return; }
                    put(x, v);
                    if (was) changed.push(label + ': было «' + was + '», стало «' + v + '»');
                    done.push(label);
                };
                const select = async (n, k, label, any) => {
                    const x = field('mat-select', n);
                    if (!x || !d[k]) return;
                    const val = x.querySelector('.mat-select-value-text'), was = val ? val.textContent.trim() : '';
                    if (was && variants(k, d[k]).includes(key(was))) { done.push(label); return; }
                    if (x.getAttribute('aria-disabled') === 'true') { manual.push(label + ': портал не даёт изменить, в анкете ' + d[k]); return; }
                    const close = async () => { const b = [...document.querySelectorAll('.cdk-overlay-backdrop')].pop(); if (b) b.click(); await sleep(300); };
                    // Города, подтипы и аэропорты портал догружает: пустой список закрываем и открываем заново
                    let o = null;
                    for (let i = 0; i < 20 && !o; i++) {
                        for (let j = 0; j < 75 && document.querySelector('.overlay'); j++) await sleep(200);   // портал грузит
                        if (x.getAttribute('aria-expanded') !== 'true') (x.querySelector('.mat-select-trigger') || x).click();
                        await sleep(200);
                        const own = document.getElementById(x.id + '-panel');
                        o = own && choose([...own.querySelectorAll('mat-option:not(.mat-option-disabled)')], k, d[k], any);
                        if (!o && i % 5 === 4 && x.getAttribute('aria-expanded') === 'true') await close();
                    }
                    if (!o) {
                        if (x.getAttribute('aria-expanded') === 'true') await close();
                        manual.push(label + ': выберите сами, в анкете «' + d[k] + '»');
                        return;
                    }
                    const now = o.textContent.trim();
                    if (o.getAttribute('aria-selected') === 'true') await close(); else o.click();
                    await sleep(350);
                    if (was && was !== now && !/^-/.test(was)) changed.push(label + ': было «' + was + '», стало «' + now + '»');
                    done.push(label);
                };
                const press = async (group, k, label) => {
                    const o = choose([...group.querySelectorAll('mat-radio-button')], k, d[k], true);
                    if (!o) { manual.push(label + ': выберите сами, в анкете «' + d[k] + '»'); return; }
                    if (!o.classList.contains('mat-radio-checked')) {
                        const i = o.querySelector('input');
                        if (i.disabled) { manual.push(label + ': портал не даёт изменить, в анкете «' + d[k] + '»'); return; }
                        i.click();
                        await sleep(350);
                    }
                    done.push(label);
                };
                const radio = async (n, k, label) => { const x = field('mat-radio-group', n); if (x && d[k]) await press(x, k, label); };

                // Чужой кабинет или чужая заявка — сначала спросить
                const pass = v => (v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
                const alien = [];
                const cab = pass(sessionStorage.getItem('PassportNo'));
                if (cab && cab !== 'NULL' && cab !== 'UNDEFINED' && d.passport_number && cab !== pass(d.passport_number)) alien.push('кабинет открыт на паспорт ' + cab + ', в анкете ' + pass(d.passport_number));
                [['surname', 'surname', 'фамилия'], ['given_name', 'given_name', 'имя'], ['passport_no', 'passport_number', 'паспорт']].forEach(([n, k, t]) => {
                    const x = field('input', n);
                    if (x && x.value.trim() && d[k] && pass(x.value) !== pass(d[k])) alien.push(t + ' на портале ' + x.value.trim() + ', в анкете ' + d[k]);
                });
                if (alien.length && !confirm('Проверьте, тот ли это человек.\n\nЗаполняю: ' + who + '\n• ' + alien.join('\n• ') + '\n\nВсё равно заполнить?')) return;

                // 1. Basic Details. Порядок важен: ответ про диппаспорт загружает услуги, гражданство сбрасывает штат
                text('surname', 'surname', 'Surname', 'abc');
                text('given_name', 'given_name', 'Given Name', 'abc');
                await select('gender', 'gender', 'Gender');
                await radio('applyFromMissionFlag', 'to_mission', 'Indian Missions Abroad');
                await radio('isdiplomatic_pspt_flag', 'diplomatic', 'Diplomatic passport');
                for (let i = 0; i < 15 && field('mat-radio-group', 'isdiplomatic_pspt_flag') && !document.querySelector('app-basic-details mat-checkbox'); i++) await sleep(200);
                await select('nationality', 'nationality', 'Present Nationality');
                await select('state', 'frro_state', 'FRRO State');
                await select('district', 'frro_city', 'FRRO City');
                if (field('mat-select', 'nationality') && service) {
                    let boxes = [];
                    for (let i = 0; i < 15 && !boxes.length; i++) { boxes = [...document.querySelectorAll('app-basic-details mat-checkbox')].filter(shown); if (!boxes.length) await sleep(200); }
                    const on = b => b.classList.contains('mat-checkbox-checked'), box = boxes.find(b => key(b.textContent) === key(service));
                    boxes.filter(b => on(b) && b !== box).forEach(b => manual.push('Services: отмечено лишнее «' + b.textContent.trim() + '»?'));
                    if (!box || (!on(box) && box.querySelector('input').disabled)) manual.push('Services: отметьте «' + service + '»');
                    else { if (!on(box)) { box.querySelector('input').click(); await sleep(400); } done.push('Services: ' + service); }
                }
                await select('frro_fro_code', 'frro_city', 'FRRO/FRO', true);
                await radio('new_born_child_flag', 'newborn', 'Newly born child');
                await radio('category', 'refugee', 'Refugee');
                await radio('passport_surrender_flag', 'surrendered', 'Surrendered Indian passport');

                // 2. Personal Details
                text('father_name', 'father_name', "Father's Name", 'abc');
                text('mother_name', 'mother_name', "Mother's Name", 'abc');
                text('spouse_name', 'spouse_name', "Spouse's Name", 'abc');
                text('date_of_birth', 'birth_date', 'Date of Birth', 'date');
                text('place_of_birth', 'birth_place', 'Place of Birth', 'short');
                await select('birth_country', 'birth_country', 'Birth Country');
                await select('present_nationality', 'nationality', 'Present Nationality');
                await select('manner_acq_nalty', 'acquired_by', 'Manner of acquiring nationality');
                text('date_of_acq_present_nalty', 'acquired_on', 'Date of acquiring nationality', 'date');
                await select('previous_nationality', 'prev_nationality', 'Previous Nationality');
                await radio('dualNatFlag', 'dual', 'Dual Nationality');
                await radio('servedmilitaryFlag', 'military', 'Military');
                await select('category', 'category', 'Category');
                await radio('wheindorg', 'indian_origin', 'Indian Origin');
                await select('religion', 'religion', 'Religion');

                // 3. Passport, Visa & Arrival. Подтип — после типа, аэропорт — после способа приезда
                text('passport_no', 'passport_number', 'Passport Number', 'code');
                await select('passport_country_of_issue', 'passport_country', 'Passport: Country');
                text('passport_place_of_issue', 'passport_place', 'Passport: Place', 'abc');
                text('passport_date_of_issue', 'passport_issued', 'Passport: Date of Issue', 'date');
                text('passport_expiry_date', 'passport_expiry', 'Passport: Expiry', 'date');
                text('visa_no', 'visa_number', 'Visa Number', 'code');
                await select('visa_country_of_issue', 'visa_country', 'Visa: Country');
                text('visa_place_of_issue', 'visa_place', 'Visa: Place');
                text('visa_date_of_issue', 'visa_issued', 'Visa: Date of Issue', 'date');
                text('visa_expiry_date', 'visa_expiry', 'Visa: Expiry', 'date');
                await select('valid_for_no_of_entry', 'visa_entries', 'Valid for');
                await select('visa_type', 'visa_type', 'Visa Type');
                await select('visa_subtype', 'visa_subtype', 'Visa Subtype');
                text('visa_spl_endor', 'visa_endorsement', 'Special Endorsement');
                text('place_of_embarkation', 'board_place', 'Embarkation: Place', 'abc');
                text('city_of_embarkation', 'board_city', 'Embarkation: City', 'abc');
                await select('country_of_embarkation', 'board_country', 'Embarkation: Country');
                text('date_of_arrival_in_india', 'arrival_date', 'Date of Arrival', 'date');
                await select('mode_of_journey', 'mode', 'Mode of Journey');
                await select('place_of_arrival_in_india', 'arrival_place', 'Place of Arrival', true);
                text('carrier_code', 'flight', 'Flight Number', 'short');
                await select('purpose_of_visit', 'purpose', 'Purpose of visit');

                // 4. Address Details
                text('address_outside_india', 'home_address', 'Address outside India', 'addr');
                text('city_outside_india', 'home_city', 'City outside India', 'abc');
                await select('country_outside_india', 'home_country', 'Country outside India');
                text('address_in_india_longstay', 'in_address', 'Address in India', 'addr');
                await select('state_in_india_longstay_display', 'in_state', 'State in India');
                await select('city_district_in_india_longstay_display', 'in_city', 'City in India');
                text('pincode_in_india_longstay', 'in_pin', 'Pincode');
                text('telephone_in_india_longstay', 'in_phone', 'Phone in India', 'phone');
                text('mobile_no_in_india_longstay', 'in_mobile', 'Mobile in India', 'phone');
                text('address_in_india_any_other', 'other_address', 'Other address', 'addr');
                await select('state_in_india_any_other', 'other_state', 'Other address: State');
                await select('city_district_in_india_any_other', 'other_city', 'Other address: City');
                text('pincode_in_india_any_other', 'other_pin', 'Other address: Pincode');
                text('telephone_in_india_any_other', 'other_phone', 'Other address: Phone', 'phone');
                text('e_mail_id', 'email', 'Email', 'mail');
                await select('profession_occupation', 'profession', 'Profession');
                text('e_i_b_name', 'org_name', 'Organization: Name', 'abc');
                text('e_i_b_address', 'org_address', 'Organization: Address', 'addr');
                await select('e_i_b_state', 'org_state', 'Organization: State');
                await select('e_i_b_city_district', 'org_city', 'Organization: City');
                text('e_i_b_phone', 'org_phone', 'Organization: Phone', 'phone');
                text('e_i_b_e_mail_id', 'org_email', 'Organization: Email', 'mail');
                text('epfo_id', 'org_epfo', 'EPFO ID', 'code');
                text('establishment_id', 'org_establishment', 'Establishment ID');
                text('emergency_contact_person_name', 'em_name', 'Emergency: Name');
                await select('emergency_contact_country_code', 'em_country', 'Emergency: Country');
                await select('emergency_contact_relationship', 'em_relation', 'Emergency: Relationship');
                text('emergency_contact_address', 'em_address', 'Emergency: Address');
                text('emergency_contact_city', 'em_city', 'Emergency: City');
                text('emergency_contact_telephone', 'em_phone', 'Emergency: Phone', 'phone');

                // 5. Registration & Accompanying: строки таблиц добавляет человек
                if (field('mat-radio-group', 'previous_regn_flag')) {
                    await radio('previous_regn_flag', 'prev_reg', 'Registered Previously');
                    if (/^y/i.test(d.prev_reg || '')) manual.push('Прошлые регистрации, добавьте строкой: ' + (d.prev_reg_details || 'в анкете нет'));
                }
                if (field('mat-radio-group', 'accompany_flag')) {
                    await radio('accompany_flag', 'accompany', 'Accompanying');
                    if (d.accompanying) manual.push('Сопровождающие, добавьте строкой: ' + d.accompanying);
                }

                // 6. Service Details: имена групп портал придумывает сам, вопрос узнаём по ответу
                await radio('cur_reg_flag', 'reg_current', 'Registered in current FRRO');
                if (d.q1) for (const g of [...document.querySelectorAll('app-service-details mat-radio-group')].filter(shown)) {
                    if (g.getAttribute('formcontrolname') !== 'cur_reg_flag' && choose([...g.querySelectorAll('mat-radio-button')], 'q1', d.q1, true)) await press(g, 'q1', 'Q1');
                }

                await sleep(500);
                // Что портал всё ещё считает незаполненным или неверным
                const label = x => {
                    const f = x.closest('mat-form-field'), l = f ? f.querySelector('mat-label, label') : (x.parentElement.querySelector('label, mat-label') || x.parentElement);
                    return (l ? l.textContent : x.getAttribute('formcontrolname')).replace(/\s+/g, ' ').replace(/\*/g, '').trim().slice(0, 90);
                };
                const left = [...new Set([...document.querySelectorAll('app-registrationform input.ng-invalid, app-registrationform textarea.ng-invalid, app-registrationform mat-select.ng-invalid, app-registrationform mat-radio-group.ng-invalid')]
                    .filter(shown).map(x => label(x) + (x.value ? ': портал не принимает «' + x.value + '»' : '')))];
                report(who, done, changed, manual, left);
            }

            function report(who, done, changed, manual, left) {
                const old = document.getElementById('srsk-efrro-note');
                if (old) old.remove();
                const box = document.createElement('div');
                box.id = 'srsk-efrro-note';
                box.style.cssText = 'position:fixed;top:12px;right:12px;z-index:2147483000;width:380px;max-width:calc(100vw - 24px);max-height:80vh;overflow:auto;background:#fff;color:#111;border:2px solid #374151;border-radius:12px;padding:14px 16px;font:14px/1.45 Arial,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.3)';
                const add = (tag, t, css) => { const x = document.createElement(tag); x.textContent = t; if (css) x.style.cssText = css; box.appendChild(x); return x; };
                add('button', '×', 'position:absolute;top:6px;right:10px;border:0;background:none;font-size:24px;line-height:1;cursor:pointer').onclick = () => box.remove();
                add('div', who, 'font-weight:700;font-size:16px;padding-right:24px');
                const part = (title, list, color) => {
                    if (!list.length) return;
                    add('div', title, 'font-weight:700;margin-top:10px;color:' + color);
                    list.forEach(t => add('div', '• ' + t, 'overflow-wrap:anywhere'));
                };
                if (!done.length && !manual.length) add('div', 'На этом шаге закладке заполнять нечего.', 'margin-top:8px');
                part('Сделайте сами', manual, '#b91c1c');
                part('Портал ждёт', left, '#b45309');
                part('Заменено', changed, '#1d4ed8');
                if (done.length) add('div', 'Заполнено полей: ' + done.length, 'font-weight:700;margin-top:10px;color:#047857');
                add('div', 'Сверьте, нажмите «Save & Continue», на следующем шаге — закладку ещё раз.', 'margin-top:10px');
                document.body.appendChild(box);
            }
        })();
    }

    return { bm, href: () => 'javascript:' + encodeURIComponent('(' + bm.toString() + ')()') };
})();
