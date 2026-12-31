// ==================== АНКЕТА ПО ССЫЛКЕ (миграция 951) ====================
// Открывают люди без входа в ШРСК. Вопросы и ветки — VisaCommon.FORMS.
(async () => {
    const { FORMS, REGISTER, prepare, fileName, kb } = VisaCommon;
    const kind = new URLSearchParams(location.search).get('f') === 'visa' ? 'visa' : 'registration';
    const form = FORMS[kind], code = location.hash.slice(1);
    const ALL = form.sections.flatMap(s => s[1]);
    const box = document.getElementById('box');
    const DRAFT = 'srsk_visa_form_' + kind;
    const e = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    document.getElementById('title').textContent = document.title = form.title;

    // Анкете не нужен вход: чужая сессия ШРСК в этом браузере не используется
    const db = window.supabase.createClient(window.CONFIG.SUPABASE_URL, window.CONFIG.SUPABASE_ANON_KEY,
        { auth: { persistSession: false, autoRefreshToken: false, storageKey: 'srsk-visa-form' } });
    const { data: opened, error } = await db.rpc('visa_form_open', { p_code: code });
    if (error || !opened) {
        box.innerHTML = `<div class="alert alert-warning mt-4">${error ? 'Нет связи. Обновите страницу.' : 'Ссылка не работает. Попросите новую у того, кто её прислал.'}</div>`;
        return;
    }

    // Черновик живёт только в этой вкладке; пароль и файлы в него не попадают
    let D = {}, id = crypto.randomUUID();
    try { D = JSON.parse(sessionStorage.getItem(DRAFT) || '{}'); } catch (err) { D = {}; }
    const PASSPORT_NOTE = 'Прикреплять не нужно. В первый же день по приезде передайте паспорт Ванамали Гопалу: он сделает скан, оформит форму C и подаст на регистрацию. На регистрацию без штрафа даётся всего 14 дней со дня въезда.';
    const files = {}, uploaded = {};
    const shown = f => !f[3].show || f[3].show(D);
    const keep = () => { const { _password, ...rest } = D; try { sessionStorage.setItem(DRAFT, JSON.stringify(rest)); } catch (err) { /* без черновика */ } };
    const rowsOf = k => Array.isArray(D[k]) && D[k].length ? D[k] : [[]];

    function input([k, ru, , o]) {
        const v = D[k] || '', id = 'f_' + k;
        if (o.t === 'yesno') return `<div class="flex gap-6" role="radiogroup" aria-label="${e(ru)}">${[['Yes', 'Да'], ['No', 'Нет']].map(([x, t]) =>
            `<label class="flex items-center gap-2 py-2 cursor-pointer"><input type="radio" class="radio" name="${id}" data-k="${k}" value="${x}" ${v === x ? 'checked' : ''}>${t}</label>`).join('')}</div>`;
        if (o.t === 'select') return `<select id="${id}" data-k="${k}" class="select select-bordered w-full"><option value="">Выберите</option>${o.opts.map(([x, t]) => `<option value="${e(x)}" ${v === x ? 'selected' : ''}>${e(t)}</option>`).join('')}</select>`;
        if (o.t === 'file') return `<input id="${id}" type="file" data-file="${k}" ${o.many ? 'multiple' : ''} accept="${k === 'photo' ? 'image/*' : 'image/*,application/pdf'}" class="file-input file-input-bordered w-full">
            <div class="text-sm mt-1" data-files="${k}">${fileList(k)}</div>
            ${o.req ? `<label class="flex items-center gap-2 py-2 cursor-pointer text-sm"><input type="checkbox" class="checkbox checkbox-sm" data-later="${k}" ${D['_later_' + k] ? 'checked' : ''}>Не получается прикрепить — пришлю позже Ванамали Гопалу в личку в Телеграме</label>` : ''}`;
        if (o.t === 'passport') return `<p>${PASSPORT_NOTE}</p>`;
        if (o.t === 'register') return `<ol class="list-decimal pl-5 space-y-1 my-2"><li>Откройте страницу регистрации и впишите свою почту. Индийский номер не обязателен.</li>
                <li>Нажмите «Get OTP» и введите код, который пришлёт сайт.</li><li>Придумайте пароль и запишите его. Логин придумывать не нужно, это ваша почта.</li>
                <li>Вернитесь сюда, выберите выше «Да» и впишите логин (вашу почту) и пароль.</li></ol>
            <a class="btn btn-primary btn-sm" href="${REGISTER}" target="_blank" rel="noopener">Открыть регистрацию e-FRRO</a>
            <p class="text-sm mt-2">Не закрывайте эту вкладку, ответы в ней сохранятся. Если сейчас не получается, отправьте анкету так, а логин и пароль пришлите потом Ванамали Гопалу лично.</p>`;
        if (o.t === 'rows') return `<div class="space-y-3">${rowsOf(k).map((r, i) => `<div class="border border-base-300 rounded-lg p-3 grid sm:grid-cols-2 gap-2">
                ${o.cols.map((c, j) => `<label class="text-sm">${e(c)}<input class="input input-bordered w-full uppercase" data-row="${k}" data-i="${i}" data-j="${j}" value="${e(r[j])}"></label>`).join('')}
                ${rowsOf(k).length > 1 ? `<button type="button" class="btn btn-ghost btn-sm justify-self-start" data-del="${k}" data-i="${i}">Убрать</button>` : ''}</div>`).join('')}
            <button type="button" class="btn btn-sm btn-outline" data-add="${k}">+ Ещё</button></div>`;
        const type = { date: 'date', email: 'email', password: 'password' }[o.t] || 'text';
        return `<input id="${id}" type="${type}" data-k="${k}" value="${e(v)}" ${o.t === 'date' ? 'max="2099-12-31"' : 'maxlength="500"'} autocomplete="off" class="input input-bordered w-full ${o.any || o.t ? '' : 'uppercase'}">`;
    }
    const fileList = k => (files[k] || []).map(f => `${e(f.name)} · ${kb(f.size)}`).join('<br>');

    const field = f => `<div data-wrap="${f[0]}" ${shown(f) ? '' : 'hidden'}>
        <label class="font-medium" for="f_${f[0]}">${e(f[1])}${f[3].req ? ' <span class="text-error">*</span>' : ''}</label>
        <div class="text-sm opacity-70">${e([f[2], f[3].hint].filter(Boolean).join(' · '))}</div>
        <div data-in="${f[0]}">${input(f)}</div><div class="text-error text-sm" data-err="${f[0]}"></div></div>`;

    function render() {
        box.innerHTML = `<p class="mb-4">Пишите латинскими буквами, как в загранпаспорте. Поля со <span class="text-error">*</span> обязательны.</p>
            <form novalidate class="space-y-4">${form.sections.map(([t, list], i) => `<section class="bg-base-100 rounded-lg p-4 space-y-4">
                <h2 class="text-lg font-semibold">${i + 1}. ${e(t)}</h2>${list.map(field).join('')}</section>`).join('')}
            <div class="text-error" id="formErr" role="alert"></div>
            <button class="btn btn-primary w-full" id="send">Отправить</button></form>`;
        box.querySelector('form').addEventListener('submit', submit);
    }
    const branches = () => ALL.forEach(f => { box.querySelector(`[data-wrap="${f[0]}"]`).hidden = !shown(f); });
    const redraw = k => { box.querySelector(`[data-in="${k}"]`).innerHTML = input(ALL.find(f => f[0] === k)); };

    box.addEventListener('input', ev => {
        const t = ev.target;
        if (t.dataset.k) D[t.dataset.k] = t.value;
        else if (t.dataset.row) {
            const rows = rowsOf(t.dataset.row).map(r => [...r]);
            rows[t.dataset.i][t.dataset.j] = t.value; D[t.dataset.row] = rows;
        } else if (t.dataset.file) {
            files[t.dataset.file] = [...t.files]; delete uploaded[t.dataset.file];
            if (t.files.length && D['_later_' + t.dataset.file]) { delete D['_later_' + t.dataset.file]; box.querySelector(`[data-later="${t.dataset.file}"]`).checked = false; }
            box.querySelector(`[data-files="${t.dataset.file}"]`).innerHTML = fileList(t.dataset.file);
        } else if (t.dataset.later) {
            const k = t.dataset.later;   // отметили «позже» — файл, который не открылся, больше не мешает отправить
            D['_later_' + k] = t.checked ? 'Yes' : ''; delete files[k]; delete uploaded[k]; redraw(k);
        } else return;
        const err = box.querySelector(`[data-err="${t.dataset.k || t.dataset.row || t.dataset.file || t.dataset.later}"]`);
        if (err) err.textContent = '';
        keep(); branches();
    });
    box.addEventListener('click', ev => {
        const { add, del, i } = ev.target.dataset;
        if (add) { D[add] = [...rowsOf(add), []]; redraw(add); keep(); }
        if (del) { D[del] = rowsOf(del).filter((r, n) => n !== Number(i)); redraw(del); keep(); }
    });

    const clean = s => (s || '').replace(/\s+/g, ' ').trim();
    const rowsText = f => rowsOf(f[0]).filter(r => r.some(clean)).map(r => f[3].cols.map((c, j) => clean(r[j]).toUpperCase()).join(' | ')).join('\n');

    function check(f) {
        const [k, , , o] = f;
        const v = o.t === 'rows' ? rowsText(f) : o.t === 'file' ? (files[k]?.length || D['_later_' + k] ? 'x' : '') : clean(D[k]);
        if (!v) return o.req ? (o.t === 'yesno' || o.t === 'select' ? 'Выберите ответ' : o.t === 'file' ? 'Добавьте файл или отметьте «пришлю позже»' : 'Заполните поле') : '';
        if (o.full && rowsOf(k).some(r => r.some(clean) && o.cols.some((c, j) => !clean(r[j])))) return 'Заполните строку до конца';
        if (!o.any && !['file', 'password'].includes(o.t) && /[а-яё]/i.test(v)) return 'Напишите латинскими буквами';
        if (o.t === 'email' && !/^\S+@\S+\.\S+$/.test(v)) return 'Проверьте почту';
        if (o.t === 'date' && !/^(19|20)\d{2}-\d{2}-\d{2}$/.test(v)) return 'Проверьте дату';
        const today = new Date().toLocaleDateString('sv-SE');   // ГГГГ-ММ-ДД по местному времени
        if (/^(birth_date|passport_issued|passport2_issued|visa_issued|last_visa_issued|acquired_on|arrival_date)$/.test(k) && v > today) return 'Дата ещё не наступила';
        if (k === 'passport_expiry' && v < today) return 'Паспорт уже не действует, проверьте дату';
        return '';
    }

    async function submit(ev) {
        ev.preventDefault();
        const btn = document.getElementById('send'), errBox = document.getElementById('formErr');
        if (btn.disabled) return;
        errBox.textContent = '';
        const live = ALL.filter(shown);
        const bad = live.filter(f => { const m = check(f); box.querySelector(`[data-err="${f[0]}"]`).textContent = m; return m; });
        if (bad.length) {
            errBox.textContent = `Проверьте поля: ${bad.map(f => f[1]).join(', ')}`;
            box.querySelector(`[data-wrap="${bad[0][0]}"]`).scrollIntoView({ behavior: 'smooth', block: 'center' });
            return;
        }
        btn.disabled = true; btn.textContent = 'Отправляем…';
        try {
            const data = {};
            for (const f of live) {
                const [k, , , o] = f;
                if (k[0] === '_' || o.t === 'file') continue;
                const v = o.t === 'rows' ? rowsText(f) : o.t || o.any ? clean(D[k]) : clean(D[k]).toUpperCase();
                if (v) data[k] = v;
            }
            if (data.email) data.email = data.email.toLowerCase();
            if (D._em_same === 'Yes') Object.assign(data, { em_address: data.home_address, em_city: data.home_city, em_country: data.home_country });
            const later = live.filter(x => x[3].t === 'file' && !files[x[0]]?.length && D['_later_' + x[0]]).map(x => x[0]);
            if (D._photo_sent === 'Yes') later.push('photo');   // раздел проверит, есть ли фото на самом деле
            if (later.length) data.files_later = later.join(',');
            for (const f of live.filter(x => x[3].t === 'file' && files[x[0]]?.length)) {
                const k = f[0], type = f[3].upload || k;
                if (uploaded[k]) continue;   // уже загружено прошлой попыткой
                const done = [];
                const blobs = await prepare(files[k], type).catch(err => { throw new Error(err.message + (f[3].req ? '. Не получается — отметьте под файлом «пришлю позже»' : '')); });
                for (const [i, blob] of blobs.entries()) {
                    const ext = type === 'photo' ? 'jpg' : 'pdf', path = `form/${code}/${id}/${crypto.randomUUID()}.${ext}`;
                    const up = await db.storage.from('visa-files').upload(path, blob, { contentType: ext === 'jpg' ? 'image/jpeg' : 'application/pdf' });
                    if (up.error) throw new Error(`Файл «${f[1]}» не загрузился. Нажмите «Отправить» ещё раз${f[3].req ? ' или отметьте под файлом «пришлю позже»' : ''}`);
                    done.push({ type, path, name: fileName(data, type, ext, i + 1) });
                }
                uploaded[k] = done;
            }
            const cabinet = D._cabinet === 'Yes';
            const { error } = await db.rpc('visa_form_submit', { p_code: code, p_kind: kind, p_id: id, p_data: data,
                p_login: cabinet ? D._login : null, p_password: cabinet ? D._password : null, p_files: Object.values(uploaded).flat() });
            if (/bad_file/.test(error?.message)) Object.keys(uploaded).forEach(k => delete uploaded[k]);   // вкладка ждала дольше 2 дней, файлы убраны — загрузятся заново
            if (error) throw new Error(/form_closed/.test(error.message) ? 'Ссылку закрыли. Попросите новую.' : 'Анкета не отправилась. Проверьте связь и нажмите «Отправить» ещё раз');
            sessionStorage.removeItem(DRAFT); D = {};
            box.innerHTML = '<div class="alert alert-success mt-4">Анкета отправлена. Спасибо! Страницу можно закрыть.</div>'
                + (kind === 'registration' && !cabinet ? `<p class="mt-4"><b>Осталось зарегистрироваться на сайте e-FRRO</b> и прислать логин и пароль Ванамали Гопалу лично. Без них мы не сможем подать заявку.</p><a class="btn btn-primary btn-sm mt-2" href="${REGISTER}" target="_blank" rel="noopener">Открыть регистрацию e-FRRO</a>` : '')
                + (kind === 'registration' ? '<p class="mt-4"><b>Передайте паспорт с визой и штампом въезда Ванамали Гопалу в первый же день по приезде.</b> На регистрацию без штрафа даётся всего 14 дней со дня въезда.</p>' : '')
                + (live.some(x => x[3].req && later.includes(x[0])) ? '<p class="mt-4">Файлы, которых не было в анкете, отправьте Ванамали Гопалу в личку в Телеграме. Лучше как файл, а не как фото: так не портится качество.</p>' : '');
            scrollTo(0, 0);
        } catch (err) {
            errBox.textContent = err.message; btn.disabled = false; btn.textContent = 'Отправить';
        }
    }
    render();
})();
