// Общий вход в портал: менеджер отвечает, кто кем приходится (1027). Работает на «Задачах» и в сделке.
// Ответ сразу связывает карточки: семья — связь, тот же человек — слить, не родня — отдельный вход.
window.CrmSharedLogin = (function () {
'use strict';

const LANG = localStorage.getItem('srsk_lang') || 'ru';
const TEXTS = {
    "Ответить, кто кем": ["Say who is who", "बताएँ कौन किसका है"],
    "Кто кем приходится?": ["Who is who?", "कौन किसका क्या है?"],
    "У них одна почта для входа в портал гостя. Ответ сразу свяжет карточки, и вопрос закроется.": ["They share one email for the guest portal. Your answer links their cards at once and closes the question.", "गेस्ट पोर्टल के लिए इनका एक ही ईमेल है। आपका उत्तर कार्ड तुरंत जोड़ देगा और प्रश्न बंद हो जाएगा।"],
    "Чья это почта?": ["Whose email is it?", "यह ईमेल किसका है?"],
    "Кем приходятся остальные?": ["Who are the others to this person?", "बाकी लोग इनके क्या लगते हैं?"],
    "Выберите": ["Choose", "चुनें"],
    "супруг или супруга": ["spouse", "पति या पत्नी"],
    "ребёнок": ["child", "बच्चा"],
    "родитель": ["parent", "माता या पिता"],
    "брат или сестра": ["sibling", "भाई या बहन"],
    "другой родственник": ["another relative", "अन्य रिश्तेदार"],
    "это тот же человек, слить карточки": ["the same person, merge the cards", "यह वही व्यक्ति है, कार्ड मिलाएँ"],
    "не родня, нужен свой вход": ["not family, needs a separate login", "रिश्तेदार नहीं, अलग लॉगिन चाहिए"],
    "Слить карточки нельзя будет отменить.": ["Merging cards cannot be undone.", "कार्ड मिलाना वापस नहीं हो सकता।"],
    "Этому человеку понадобится своя почта: впишите её в карточку.": ["This person will need their own email: add it to their card.", "इस व्यक्ति को अपना ईमेल चाहिए: उसे कार्ड में लिखें।"],
    "Комментарий, если нужен": ["Comment, if needed", "टिप्पणी, यदि ज़रूरी हो"],
    "Сохранить ответ": ["Save the answer", "उत्तर सहेजें"],
    "Пока не узнали": ["Not known yet", "अभी पता नहीं"],
    "Почему пока не узнали? Вопрос вернётся при следующей заявке или брони.": ["Why is it not known yet? The question will return with the next request or booking.", "अभी क्यों पता नहीं? अगले अनुरोध या बुकिंग पर प्रश्न फिर आएगा।"],
    "Ответьте про каждого человека": ["Answer for each person", "हर व्यक्ति के बारे में उत्तर दें"],
    "Закрыть": ["Close", "बंद करें"],
    "Записано": ["Saved", "सहेजा गया"],
    "тел.": ["tel.", "फ़ोन"],
    "родился(ась)": ["born", "जन्म"]
};
const T = s => LANG !== 'ru' && TEXTS[s]?.[LANG === 'hi' ? 1 : 0] || s;
const e = s => Layout.escapeHtml(s == null ? '' : String(s));
const RELATIONS = { spouse: 'супруг или супруга', child: 'ребёнок', parent: 'родитель', sibling: 'брат или сестра', relative: 'другой родственник', same: 'это тот же человек, слить карточки', other: 'не родня, нужен свой вход' };

let open = new Map(), task = null, done = null, main = null, answers = {};

// Открытые вопросы: номер задачи → люди. Без права «Дубли и семьи» база отдаёт пусто
async function load() {
    const { data, error } = await Layout.db.rpc('crm_shared_login_open');
    if (error) console.warn('Общие входы:', error.message);
    open = new Map((data || []).map(x => [x.task, x.people]));
}

const button = id => open.has(id)
    ? `<button type="button" class="btn btn-sm btn-primary mt-2" onclick="CrmSharedLogin.ask('${id}')">${T('Ответить, кто кем')}</button>` : '';

function dialog() {
    let d = document.getElementById('sharedLoginDialog');
    if (d) return d;
    d = document.createElement('dialog');
    d.id = 'sharedLoginDialog';
    d.className = 'modal';
    d.innerHTML = `<div class="modal-box max-w-lg"></div><form method="dialog" class="modal-backdrop"><button>close</button></form>`;
    document.body.append(d);
    d.addEventListener('change', ev => {
        if (ev.target.name === 'slMain') { main = ev.target.value; answers = {}; draw(); }
        else if (ev.target.dataset.person) { answers[ev.target.dataset.person] = ev.target.value; draw(); }
    });
    d.addEventListener('click', ev => {
        const a = ev.target.closest('[data-sl]')?.dataset.sl;
        if (a === 'close') d.close();
        if (a === 'save') save(false);
        if (a === 'later') save(true);
    });
    return d;
}

function draw() {
    const people = open.get(task), comment = document.getElementById('slComment')?.value || '';
    const about = p => [p.passport_name, p.phone && `${T('тел.')} ${p.phone}`, p.birth_date && `${T('родился(ась)')} ${DateUtils.formatDisplay(DateUtils.parseDate(p.birth_date))}`].filter(Boolean).map(e).join(', ');
    const has = v => people.some(p => p.id !== main && answers[p.id] === v);
    dialog().querySelector('.modal-box').innerHTML = `
        <button type="button" class="btn btn-sm btn-circle btn-ghost absolute right-2 top-2" data-sl="close" aria-label="${T('Закрыть')}">✕</button>
        <h3 class="font-bold text-lg pr-8">${T('Кто кем приходится?')}</h3>
        <p class="text-sm text-base-content/70 mt-1">${T('У них одна почта для входа в портал гостя. Ответ сразу свяжет карточки, и вопрос закроется.')}</p>
        <div class="font-semibold mt-4 mb-1">${T('Чья это почта?')}</div>
        ${people.map(p => `<label class="flex items-start gap-3 py-2 cursor-pointer">
            <input type="radio" name="slMain" class="radio radio-primary radio-sm mt-0.5" value="${p.id}" ${p.id === main ? 'checked' : ''}>
            <span><span class="font-medium">${e(p.name)}</span><span class="block text-sm text-base-content/70">${about(p)}</span></span></label>`).join('')}
        ${main ? `<div class="font-semibold mt-4 mb-1">${T('Кем приходятся остальные?')}</div>
        ${people.filter(p => p.id !== main).map(p => `<label class="block py-2"><span class="font-medium">${e(p.name)}</span>
            <select class="select select-bordered w-full mt-1" data-person="${p.id}">
                <option value="">${T('Выберите')}</option>${Object.entries(RELATIONS).map(([k, v]) => `<option value="${k}" ${answers[p.id] === k ? 'selected' : ''}>${T(v)}</option>`).join('')}
            </select></label>`).join('')}
        ${has('same') ? `<p class="text-sm text-amber-700">⚠ ${T('Слить карточки нельзя будет отменить.')}</p>` : ''}
        ${has('other') ? `<p class="text-sm text-amber-700">⚠ ${T('Этому человеку понадобится своя почта: впишите её в карточку.')}</p>` : ''}` : ''}
        <textarea id="slComment" class="textarea textarea-bordered w-full mt-3" rows="2" aria-label="${T('Комментарий, если нужен')}" placeholder="${T('Комментарий, если нужен')}">${e(comment)}</textarea>
        <p id="slError" class="text-sm text-error mt-2 hidden" role="alert"></p>
        <div class="flex flex-wrap justify-between gap-2 mt-4">
            <button type="button" class="btn btn-ghost" data-sl="later">${T('Пока не узнали')}</button>
            <button type="button" class="btn btn-primary" data-sl="save">${T('Сохранить ответ')}</button>
        </div>`;
}

function fail(text) {
    const box = document.getElementById('slError');
    box.textContent = text;
    box.classList.remove('hidden');
}

async function save(later) {
    const comment = document.getElementById('slComment').value.trim();
    if (later && !comment) {
        fail(T('Почему пока не узнали? Вопрос вернётся при следующей заявке или брони.'));
        document.getElementById('slComment').focus();
        return;
    }
    if (!later && (!main || open.get(task).some(p => p.id !== main && !answers[p.id]))) { fail(T('Ответьте про каждого человека')); return; }
    const buttons = dialog().querySelectorAll('[data-sl]');
    buttons.forEach(b => { b.disabled = true; });
    const { error } = await Layout.db.rpc('crm_shared_login_answer', { p_task: task, p_main: later ? null : main, p_people: later ? null : answers, p_comment: comment || null });
    buttons.forEach(b => { b.disabled = false; });
    if (error) { fail(error.message); return; }
    dialog().close();
    Layout.showNotification(T('Записано'), 'success');
    await load();
    await done?.();
}

function ask(id) {
    task = id; main = null; answers = {};
    document.getElementById('slComment')?.remove();
    draw();
    dialog().showModal();
}

return { load, button, ask, has: id => open.has(id), onDone: f => { done = f; } };
})();
