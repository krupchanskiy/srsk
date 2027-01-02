// ==================== ФИНАНСЫ: ВХОДЯЩИЕ ====================
// Согласование операций департаментов: pending → approved/disputed.
// Инвариант 4: согласование не влияет на деньги; disputed требует причины.
(function() {
'use strict';

const t = key => Layout.t(key);
const e = str => Layout.escapeHtml(str);

let currentTab = 'pending';
let opsById = {};
let chatDrafts = [];   // заявки из чатов текущей выдачи — нужны модалке статей
let departments = [];  // справочник для выбора департамента-получателя
// Кафе — по коду, а не по названию: департамент можно переименовать в справочнике
const isCafeDept = id => !!id && departments.find(d => d.id === id)?.code === 'cafe';

async function loadUnpostedCount() {
    // Платежи, подтверждённые в CRM, но не разнесённые в финмодуль
    const { count } = await Layout.db.from('fin_v_unposted_crm_payments')
        .select('*', { count: 'exact', head: true });
    const el = document.getElementById('unpostedTabCount');
    el.textContent = count || 0;
    el.classList.toggle('badge-error', (count || 0) > 0);
    el.classList.toggle('badge-ghost', (count || 0) === 0);
}

async function loadChatDraftsCount() {
    // Заявки из чатов департаментов, ждущие проведения
    const { count } = await Layout.db.from('fin_v_chat_drafts')
        .select('*', { count: 'exact', head: true });
    const el = document.getElementById('chatDraftsTabCount');
    el.textContent = count || 0;
    el.classList.toggle('badge-warning', (count || 0) > 0);
    el.classList.toggle('badge-ghost', (count || 0) === 0);
}

async function loadUnfinishedCount() {
    const { count } = await Layout.db.from('fin_v_chat_drafts_unfinished')
        .select('*', { count: 'exact', head: true });
    const el = document.getElementById('unfinishedTabCount');
    if (!el) return;
    el.textContent = count || 0;
    el.classList.toggle('badge-warning', (count || 0) > 0);
    el.classList.toggle('badge-ghost', (count || 0) === 0);
}

async function loadReceiptsCount() {
    const { count } = await Layout.db.from('fin_v_tg_receipts')
        .select('id', { count: 'exact', head: true })
        .eq('is_receipt', true).eq('receipt_status', 'new');
    const el = document.getElementById('receiptsTabCount');
    el.textContent = count || 0;
    el.classList.toggle('badge-warning', (count || 0) > 0);
    el.classList.toggle('badge-ghost', (count || 0) === 0);
}

// ==================== ПОСТУПЛЕНИЯ ИЗ ЧАТОВ (760) ====================
// Что написали в чате о получении денег. Приход проводится обычной формой ДДС
// (?receipt=id) — здесь только список и отметки.
const receiptFilter = { status: 'new', department: '', search: '' };
let receiptRows = [];

function receiptLink(r) {
    if (!r.message_id) return '';
    const chat = String(r.chat_id).replace(/^-100/, '');
    const url = `https://t.me/c/${chat}/${r.topic_id ? r.topic_id + '/' : ''}${r.message_id}`;
    return `<a class="link link-hover text-xs" href="${e(url)}" target="_blank" rel="noopener">открыть в чате</a>`;
}

// Перед суммой вплотную стоит ещё число — возможно, прочитан только хвост: «8 310» → 310;
// или сумма прочитана из «6.799» как тысячи — тоже показать человеку.
// Возвращает этот кусок текста. Та же проверка — в tg-webhook (карточка бота).
function suspiciousAmount(rawText, amount) {
    if (!rawText || !amount || orderFields(rawText)) return null;
    const text = rawText.replace(/\d{1,2}[./]\d{1,2}[./]\d{2,4}|\d{4}-\d{2}-\d{2}|\d{1,2}:\d{2}(?::\d{2})?|(?:\d{1,2}-)?\d{1,2}[./]\d{1,2}(?![\d./])/g, ' ');
    const m = text.match(new RegExp(`\\d+[^\\p{L}\\d\\n\\r%]{1,2}${Math.trunc(amount)}(?!\\d)`, 'u'));
    if (m) return m[0];
    const th = [...text.matchAll(/(?<![\d.,])\d{1,3}(?:[.,]\d{2,3})*[.,]\d{3}(?!\d)/g)]
        .find(x => x[0].replace(/[.,]/g, '') === String(Math.trunc(amount)));
    return th ? th[0] : null;
}

// Другие суммы в том же сообщении: «15000 з/п Алене\n1500 такси» — бот спросил «какая
// сумма?», выбрали 1500, а 15 000 так и не попали в учёт (ВГ 19.11.2026). Заявка
// проводит одну сумму, поэтому прямо говорим, что остальное — отдельной заявкой.
// Числа-количества, даты и время («300шт», «5 кг», «28/09», «14:30») не считаются;
// числа, приклеенные к буквам (рейс «AI2026»), и годы («зима 2027») — тоже.
// Если сумма написана рядом с валютой («8718 рупий на 300 стаканчиков») — она указана
// явно, прочие числа считаем количеством и не тревожим. Та же проверка — в tg-webhook.
const CUR_WORDS = '[₹₽$€]|usd|eur|inr|rub|rs|руб\\p{L}*|рупи\\p{L}*|долл\\p{L}*|евро';
const QTY_UNITS = 'шт|штук\\p{L}*|кг|килограмм\\p{L}*|гр|грамм\\p{L}*|г|л|литр\\p{L}*|мл|м|см|мм|метр\\p{L}*|'
    + 'упак\\p{L}*|пач\\p{L}*|банк\\p{L}*|короб\\p{L}*|бутыл\\p{L}*|мешк\\p{L}*|мешок|пар[аы]?|'
    + 'компл\\p{L}*|чел\\p{L}*|person\\p{L}*|pax|дн\\p{L}*|день|раз\\p{L}*|год\\p{L}*|%|процент\\p{L}*|дюжин\\p{L}*';
const NUM = '\\d{1,3}(?:[.,]\\d{2,3})*[.,]\\d{3}(?!\\d)|\\d[\\d \\u00A0\\u2000-\\u200A\\u202F\\u205F\\u3000]{0,9}\\d|\\d';
const AMT = `(${NUM})(?:[.,](\\d{1,2}))?(?![\\d])`;
function otherAmounts(rawText, amount) {
    if (!rawText || !amount || orderFields(rawText)) return [];
    const blank = m => ' '.repeat(m.length);
    const text = rawText
        .replace(/\d{1,2}[./]\d{1,2}[./]\d{2,4}|\d{4}-\d{2}-\d{2}|\d{1,2}:\d{2}(?::\d{2})?|(?:\d{1,2}-)?\d{1,2}\/\d{1,2}(?![\d/])/g, blank)
        .replace(/(?<![\d.,])(?:0?[1-9]|[12]\d|3[01])\.(?:0?[1-9]|1[0-2])(?=[ \t\u00A0\u2000-\u200A\u202F\u205F\u3000]+\d)/g, blank)
        .replace(new RegExp(`(?:${NUM})(?:[.,]\\d{1,2})?[ \\t]*(?:${QTY_UNITS})(?![\\p{L}])`, 'giu'), blank);
    const val = m => parseFloat(m[1].replace(/[\s.,]/g, '') + (m[2] ? '.' + m[2] : ''));
    const withCur = [...text.matchAll(new RegExp(`${AMT}\\s*(?:${CUR_WORDS})(?![\\p{L}])`, 'giu'))];
    if (withCur.some(m => val(m) === amount)) return [];
    const nums = [...text.matchAll(new RegExp(`(?<![\\p{L}\\d.,])${AMT}`, 'gu'))]
        .map(val)
        .filter(n => Number.isFinite(n) && n >= 100 && n !== amount && !(n >= 2020 && n <= 2039));
    return [...new Set(nums)];
}

// ==================== ПОХОЖИЕ ЗАЯВКИ (ВГ, 11.12.2026) ====================
// Автор пишет исправление новой заявкой («добавить 4000») — и иногда второй раз
// то же самое. Одно совпадение суммы не годится: такси почти всегда ₹ 3 500.
// Поэтому в том же чате за 90 дней ищем:
//  • ту же сумму с почти тем же текстом (сходство слов ≥ 90%) — проверено на истории:
//    ловит «Бакалея 40775» дважды, не ловит поездки с другой датой/человеком;
//  • суммы из текста («вместо 83 283») — среди проведённых заявок и в текстах
//    прежних исправлений той же траты.
// Проводить не мешаем: показываем и переспрашиваем перед проведением.
const SIMILAR_DAYS = 90;
const SIMILAR_TEXT = 0.9;
let similarByDraft = {};

function textTokens(text) {
    return new Set(((text || '').toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || []).filter(w => !/^\d{3,}$/.test(w)));
}

function textSimilarity(a, b) {
    const ta = textTokens(a), tb = textTokens(b);
    const union = new Set([...ta, ...tb]).size;
    return union ? [...ta].filter(w => tb.has(w)).length / union : 0;
}

// Заказ от бота SRSK Curator (ВГ, 31.12.2026): строки «Заказал / Отдел / Сумма /
// Заказ №N / Выполнил / Статья». Тот же разбор — в tg-webhook.
function orderFields(text) {
    const f = {};
    let key = "";
    for (const line of String(text ?? "").split(/\r?\n/)) {
        const m = line.match(/^\s*(Заказал|Отдел|Сумма|Заказ|Выполнил|Статья)\s*(№\s*\d+)?\s*:\s*(.*)$/i);
        if (m) { key = m[1].toLowerCase(); f[key] = [m[2], m[3]].filter(Boolean).join(" ").trim(); }
        else if (key && line.trim()) f[key] += " " + line.trim();
    }
    return "заказ" in f && "выполнил" in f && "отдел" in f ? f : null;
}
// Статью подсказываем по самому заказу, а не по именам и отделам вокруг него
const guessText = d => orderFields(d?.raw_text)?.['заказ'] || d?.raw_text;

async function loadSimilarDrafts(drafts) {
    similarByDraft = {};
    if (!drafts.length) return;
    const chats = [...new Set(drafts.map(d => d.chat_id).filter(Boolean))];
    if (!chats.length) return;
    const since = new Date(Math.min(...drafts.map(d => new Date(d.created_at).getTime())) - SIMILAR_DAYS * 864e5);
    const { data, error } = await Layout.db.from('tg_drafts')
        .select('id, amount, currency, status, created_at, resolved_at, raw_text, chat_id, note, operation_id, author_vaishnava_id')
        .in('status', ['posted', 'pending']).in('chat_id', chats)
        .gte('created_at', since.toISOString()).limit(5000);
    if (error) { console.warn('Похожие заявки:', error); return; }
    for (const d of drafts) {
        const own = [Number(d.amount), Number(d.amount_original)].filter(n => n > 0);
        const mentioned = otherAmounts(d.raw_text, Number(d.amount)).filter(n => !own.includes(n));
        const near = (data || []).filter(x => x.id !== d.id && x.chat_id === d.chat_id && x.currency === d.currency
            && Math.abs(new Date(x.created_at) - new Date(d.created_at)) <= SIMILAR_DAYS * 864e5);
        const same = near.filter(x => own.includes(Number(x.amount)) && textSimilarity(x.raw_text, d.raw_text) >= SIMILAR_TEXT);
        const fromText = mentioned.length ? near.filter(x => x.status === 'posted' && !same.includes(x)
            && (mentioned.includes(Number(x.amount))
                || otherAmounts(x.raw_text, Number(x.amount)).some(n => mentioned.includes(n)))) : [];
        if (same.length || fromText.length) similarByDraft[d.id] = { same, fromText };
    }
    // Кто писал похожие сообщения — чтобы было видно, чьё это сообщение
    const ids = [...new Set(Object.values(similarByDraft).flatMap(s => [...s.same, ...s.fromText])
        .map(x => x.author_vaishnava_id).filter(Boolean))];
    if (ids.length) {
        const { data: people } = await Layout.db.from('vaishnavas')
            .select('id, spiritual_name, first_name, last_name').in('id', ids);
        similarAuthors = Object.fromEntries((people || []).map(v =>
            [v.id, v.spiritual_name || `${v.first_name || ''} ${v.last_name || ''}`.trim()]));
    }
}
let similarAuthors = {};

// Похожее сообщение целиком (ВГ, 11.12.2026): исходный текст из чата как есть,
// кто и когда написал, проведено или висит, пояснение — и ссылка на операцию
function similarLine(x, cur) {
    const sent = DateUtils.formatDateTime(new Date(x.created_at));
    const status = x.status === 'posted'
        ? `<span class="badge badge-success badge-sm">проведено${x.resolved_at ? ' ' + DateUtils.formatShort(new Date(x.resolved_at)) : ''}</span>`
        : `<span class="badge badge-ghost badge-sm">ещё висит</span>`;
    const author = similarAuthors[x.author_vaishnava_id];
    const open = x.status === 'posted' && x.operation_id
        ? `<a class="link text-xs" href="dds.html?op=${x.operation_id}" target="_blank" rel="noopener">Открыть операцию</a>` : '';
    return `<div class="bg-base-100 text-base-content rounded p-2 mt-2 w-full">
        <div class="flex flex-wrap items-center gap-2 text-xs">
            <span class="font-mono font-semibold text-sm">${FinUtils.fmtMoney(x.amount, cur)}</span>
            ${status}
            <span class="opacity-70">${sent}${author ? ' · ' + e(author) : ''}</span>
            <span class="ml-auto">${open}</span>
        </div>
        <div class="whitespace-pre-line mt-1">${e(x.raw_text || '')}</div>
        ${x.note ? `<div class="text-xs mt-1"><span class="font-medium">Пояснение:</span> ${e(x.note)}</div>` : ''}
    </div>`;
}

function similarDraftsHtml(d) {
    const s = similarByDraft[d.id];
    if (!s) return '';
    const cur = d.currency || 'INR';
    return `<div class="alert alert-warning py-2 mt-2 text-sm block">
        <div class="font-medium">⚠ Похоже на повтор — в этом чате уже есть такие сообщения:</div>
        ${[...s.same, ...s.fromText].sort((a, b) => a.created_at.localeCompare(b.created_at)).map(x => similarLine(x, cur)).join('')}
    </div>`;
}

// Перед проведением — ещё раз спросить, если такая же сумма уже есть
function confirmSimilar(d) {
    const s = d && similarByDraft[d.id];
    const hits = s ? [...s.same, ...s.fromText] : [];
    if (!hits.length) return true;
    const lines = hits.map(x => `• ${FinUtils.fmtMoney(x.amount, d.currency || 'INR')} — ${x.status === 'posted' ? 'уже проведено' : 'ещё висит'} ${DateUtils.formatShort(new Date(x.status === 'posted' && x.resolved_at ? x.resolved_at : x.created_at))}`).join('\n');
    return confirm(`Похоже на повтор — в этом чате уже есть:\n${lines}\n\nЭто точно новая трата? Провести всё равно?`);
}

function amountDoubtHtml(d) {
    // Сумму уже исправил человек (806) — предупреждения бота больше ни к чему
    if (d.amount_original != null) return `
        <div class="text-sm mt-2">Сумма исправлена: было ${FinUtils.fmtMoney(d.amount_original, d.currency || 'INR')}, стало ${FinUtils.fmtMoney(d.amount, d.currency || 'INR')}.</div>`;
    const others = otherAmounts(d.raw_text, Number(d.amount));
    const othersHtml = others.length ? `
        <div class="alert alert-warning py-2 mt-2 text-sm">
            <span>В сообщении есть ещё ${others.length > 1 ? 'суммы' : 'сумма'} ${others.map(n => FinUtils.fmtMoney(n, d.currency || 'INR')).join(', ')} — в эту заявку ${others.length > 1 ? 'они не входят' : 'она не входит'}, проводится только ${FinUtils.fmtMoney(d.amount, d.currency || 'INR')}. Если это отдельная трата — проведите её отдельно.</span>
        </div>` : '';
    return othersHtml + amountDoubtOnlyHtml(d);
}

function amountDoubtOnlyHtml(d) {
    const doubt = suspiciousAmount(d.raw_text, Number(d.amount));
    return doubt ? `
        <div class="alert alert-warning py-2 mt-2 text-sm">
            <span>Проверьте сумму: в сообщении «${e(doubt)}», прочитано ${FinUtils.fmtMoney(d.amount, d.currency || 'INR')}.</span>
            ${d.kind ? `<button class="btn btn-sm" data-action="edit-amount">Исправить сумму</button>` : ''}
        </div>` : '';
}

// Заявку с сомнительной суммой молча не проводим. Неверную сумму исправляют
// кнопкой у суммы (806); исправленную человеком больше не переспрашиваем.
function confirmDraftAmount(d) {
    const doubt = d && d.amount_original == null && suspiciousAmount(d.raw_text, Number(d.amount));
    return !doubt || confirm(`В сообщении «${doubt}», прочитано ${FinUtils.fmtMoney(d.amount, d.currency || 'INR')}.\n\nСумма верна? Если нет — нажмите «Отмена» и исправьте сумму (✎ рядом с суммой).`);
}

// Не ошиблись ли валютой: в сообщении названа другая, либо своих денег в этой валюте у отдела нет.
// Не запрет: бывает и так, но молча не проводим. Исправленную человеком валюту не переспрашиваем.
const CURRENCY_WORDS = [['USD', /[$]|usd|долл/i, 'доллары'], ['EUR', /[€]|eur|евро/i, 'евро'], ['RUB', /[₽]|руб|rub/i, 'рубли'], ['INR', /[₹]|рупи|inr|\brs\b/i, 'рупии']];

function currencyDoubt(d) {
    if (!d?.currency || /валюта исправлена/.test(d.note || '')) return '';
    const name = CURRENCY_WORDS.find(c => c[0] === d.currency)?.[2] || d.currency;
    const named = CURRENCY_WORDS.filter(c => c[1].test(d.raw_text || ''));
    if (named.length && !named.some(c => c[0] === d.currency)) return `в сообщении названы ${named.map(c => c[2]).join(', ')}, а в заявке — ${name}`;
    if (d.currency === 'INR' || !d.department_id || d.source_account_id) return '';
    const has = FinUtils.refs.accounts.some(a => a.department_id === d.department_id && a.currency_code === d.currency && Number(a.balance) > 0);
    return has ? '' : `заявка в другой валюте (${name}), а таких денег у «${d.department}» сейчас нет`;
}

function currencyDoubtHtml(d) {
    const doubt = currencyDoubt(d);
    return doubt ? `
        <div class="alert alert-warning py-2 mt-2 text-sm">
            <span>⚠ Проверьте валюту: ${e(doubt)}.</span>
            ${d.source_account_id ? '' : '<button class="btn btn-sm" data-action="edit-amount">Исправить валюту</button>'}
        </div>` : '';
}

function confirmCurrency(d) {
    const doubt = currencyDoubt(d);
    return !doubt || confirm(`Проверьте валюту: ${doubt}.\n\nВсё верно, провести ${FinUtils.fmtMoney(d.amount, d.currency)}? Если нет — нажмите «Отмена» и исправьте валюту (✎ рядом с суммой).`);
}

// Исправить сумму и валюту заявки до проведения (806, 1024): старая сумма остаётся в
// amount_original, в пояснение дописывается «сумма исправлена: … → …»
function openAmountEdit(id) {
    const d = chatDrafts.find(x => x.id === id);
    if (!d) return;
    document.getElementById('amountDraftId').value = id;
    document.getElementById('amountInfo').textContent = d.raw_text || '';
    const cur = document.getElementById('amountCurrency');
    cur.innerHTML = FinUtils.refs.currencies.map(c => `<option value="${e(c.code)}">${e(c.code)}</option>`).join('');
    cur.value = d.currency || '';
    // Счёт уже выбран в этой валюте — менять её отдельно нельзя
    cur.disabled = !!d.source_account_id;
    document.getElementById('amountWas').textContent = d.amount_original != null
        ? `Бот прочитал ${FinUtils.fmtMoney(d.amount_original, d.currency || 'INR')}` : '';
    const input = document.getElementById('amountValue');
    input.value = d.amount;
    document.getElementById('amountModal').showModal();
    input.select();
}

async function submitAmountEdit(ev) {
    ev.preventDefault();
    const { data, error } = await Layout.db.rpc('tg_set_draft_amount', {
        p_id: document.getElementById('amountDraftId').value,
        p_amount: Number(document.getElementById('amountValue').value),
        p_currency: document.getElementById('amountCurrency').value || null
    });
    if (error) { Layout.handleError(error, 'Исправить сумму'); return; }
    if (!data?.ok) { Layout.showNotification(data?.error || t('error'), 'error'); return; }
    document.getElementById('amountModal').close();
    Layout.showNotification(t('fin_saved'), 'success');
    await loadList();
}

function receiptCardHtml(r) {
    const when = new Date(r.received_at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    const category = r.suggest_category_code === 'murti' ? 'Касса Магазин → Мурти'
        : FinUtils.refs.categories.find(c => c.code === r.suggest_category_code)?.name;
    const money = r.amount && r.currency ? FinUtils.fmtMoney(r.amount, r.currency)
        : '<span class="badge badge-warning badge-sm">сумма или валюта не распознаны</span>';
    const actions = !r.is_receipt
        ? `<button class="btn btn-outline btn-sm" data-action="receipt-mark">Это поступление</button>`
        : r.receipt_status === 'new'
        ? `<button class="btn ${r.suggest_category_code ? 'btn-success' : 'btn-outline'} btn-sm" data-action="receipt-post">Провести</button>
           <button class="btn ${r.suggest_category_code ? 'btn-outline' : 'btn-success'} btn-sm" data-action="receipt-participant">От участника</button>
           <button class="btn btn-outline btn-sm" data-action="receipt-linked">Уже внесено</button>
           <button class="btn btn-ghost btn-sm" data-action="receipt-dismiss">Не поступление</button>`
        : r.receipt_status === 'dismissed'
        ? `<button class="btn btn-ghost btn-sm" data-action="receipt-restore">Вернуть</button>`
        // Приход отсторнирован — сам в «новые» не возвращается (837): обычно его уже перепровели
        : r.op_reversed
        ? `<span class="badge badge-warning badge-sm">приход отсторнирован</span>
           <a class="btn btn-ghost btn-sm" href="dds.html?op=${r.operation_id}">Открыть приход</a>
           <button class="btn btn-outline btn-sm" data-action="receipt-restore">Вернуть в новые</button>`
        : r.operation_id ? `<a class="btn btn-ghost btn-sm" href="dds.html?op=${r.operation_id}">Открыть приход</a>` : '';
    // Куда лягут деньги: касса ДДС у департамента или его подотчёт — видно и правится сразу
    const account = r.is_receipt && r.receipt_status === 'new' ? `
        <label class="flex flex-wrap items-center gap-2 mt-2 text-sm">
            <span class="font-medium">На счёт:</span>
            <select class="select select-bordered select-sm max-w-full" data-receipt-account>
                ${r.cash_account_id ? '' : '<option value="">— выберите счёт —</option>'}
                ${FinUtils.accountOptions(r.cash_account_id, r.currency ? a => a.currency_code === r.currency : null)}
            </select>
        </label>` : '';
    const similar = r.similar_operation_id ? `
        <div class="alert alert-warning py-2 mt-2 text-sm">
            <span>Похоже, уже внесено: ${e(r.similar_date.split('-').reverse().join('.'))}
            ${e([r.similar_category, r.similar_comment].filter(Boolean).join(' · '))}.
            <a class="link" href="dds.html?op=${r.similar_operation_id}" target="_blank" rel="noopener">Посмотреть</a></span>
        </div>` : '';
    return `
    <div class="card bg-base-100 shadow-sm" data-receipt="${r.id}">
        <div class="card-body py-4">
            <div class="flex flex-wrap items-center gap-3">
                <span class="badge badge-ghost badge-sm">${e(r.department || '—')}</span>
                <span class="font-mono font-semibold">${money}</span>
                ${category ? `<span class="badge badge-outline badge-sm">${e(category)}</span>` : ''}
                <div class="ml-auto flex flex-wrap gap-2">${actions}</div>
            </div>
            <div class="mt-1">${e(r.raw_text)}</div>
            ${amountDoubtHtml(r)}
            ${account}
            <div class="text-xs opacity-70 flex flex-wrap gap-3 mt-1">
                <span>${e(when)}</span><span>${e(r.author || '')}</span>${receiptLink(r)}
            </div>
            ${similar}
        </div>
    </div>`;
}

function renderReceiptList() {
    const box = document.getElementById('receiptRows');
    const q = receiptFilter.search.toLowerCase();
    const rows = receiptRows.filter(r => !q || (r.raw_text || '').toLowerCase().includes(q) || (r.author || '').toLowerCase().includes(q));
    const totals = {};
    rows.filter(r => r.receipt_status === 'new' && r.is_receipt && r.amount && r.currency)
        .forEach(r => { totals[r.currency] = (totals[r.currency] || 0) + Number(r.amount); });
    const warn = document.getElementById('receiptWarn');
    const count = rows.filter(r => r.receipt_status === 'new' && r.is_receipt).length;
    warn.classList.toggle('hidden', !count);
    warn.innerHTML = `<span>⚠ Не внесено в кассу: ${count} · ${Object.entries(totals).map(([c, s]) => FinUtils.fmtMoney(s, c)).join(' · ')}</span>`;
    box.innerHTML = rows.length ? rows.map(receiptCardHtml).join('')
        : `<div class="text-center py-14 opacity-70">Сообщений нет</div>`;
}

async function loadReceipts() {
    const list = document.getElementById('inboxList');
    if (!document.getElementById('receiptRows')) {
        const depts = departments.map(d =>
            `<option value="${d.id}" ${d.id === receiptFilter.department ? 'selected' : ''}>${e(d.name)}</option>`).join('');
        const statuses = [['new', 'Не внесено'], ['done', 'Внесено'], ['dismissed', 'Не поступления'], ['all', 'Все сообщения']];
        list.innerHTML = `
            <div class="flex flex-wrap gap-2 mb-1">
                <select id="receiptStatus" class="select select-bordered select-sm" aria-label="Что показать">
                    ${statuses.map(([v, n]) => `<option value="${v}" ${v === receiptFilter.status ? 'selected' : ''}>${n}</option>`).join('')}
                </select>
                <select id="receiptDept" class="select select-bordered select-sm" aria-label="Департамент">
                    <option value="">Все департаменты</option>${depts}
                </select>
                <input id="receiptSearch" type="search" class="input input-bordered input-sm w-64 max-w-full"
                       placeholder="Поиск по тексту и автору" value="${e(receiptFilter.search)}">
            </div>
            <div id="receiptWarn" class="alert alert-warning py-2 hidden"></div>
            <div id="receiptRows" class="space-y-3"></div>`;
        document.getElementById('receiptStatus').addEventListener('change', ev => { receiptFilter.status = ev.target.value; loadReceipts(); });
        document.getElementById('receiptDept').addEventListener('change', ev => { receiptFilter.department = ev.target.value; loadReceipts(); });
        document.getElementById('receiptSearch').addEventListener('input', Layout.debounce(ev => {
            receiptFilter.search = ev.target.value.trim();
            renderReceiptList();
        }, 200));
    }
    let q = Layout.db.from('fin_v_tg_receipts').select('*')
        .order('received_at', { ascending: receiptFilter.status === 'new' }).limit(500);
    if (receiptFilter.department) q = q.eq('department_id', receiptFilter.department);
    if (receiptFilter.status === 'new') q = q.eq('is_receipt', true).eq('receipt_status', 'new');
    else if (receiptFilter.status === 'done') q = q.eq('is_receipt', true).in('receipt_status', ['posted', 'linked']);
    else if (receiptFilter.status === 'dismissed') q = q.eq('receipt_status', 'dismissed');
    const { data, error } = await q;
    if (error) { Layout.handleError(error, 'Поступления'); return; }
    receiptRows = data || [];
    renderReceiptList();
    await loadCounts();
}

async function setReceipt(id, status, operationId) {
    const { data, error } = await Layout.db.rpc('fin_tg_receipt_set', {
        p_id: Number(id), p_status: status, p_operation: operationId || null });
    if (error) { Layout.handleError(error, 'Поступления'); return; }
    if (!data?.ok) { Layout.showNotification(data?.error || 'Ошибка', 'error'); return; }
    await loadReceipts();
}

function receiptAction(id, action) {
    const r = receiptRows.find(x => String(x.id) === String(id));
    if (!r) return;
    if (action === 'receipt-post' || action === 'receipt-participant') {
        const account = document.querySelector(`[data-receipt="${id}"] [data-receipt-account]`)?.value;
        if (!account) { Layout.showNotification('Выберите счёт, на который легли деньги', 'error'); return; }
        const page = action === 'receipt-post' ? 'dds' : 'participants';
        location.href = `${page}.html?receipt=${id}&account=${account}`;
    }
    else if (action === 'receipt-dismiss') setReceipt(id, 'dismissed');
    else if (action === 'receipt-restore' || action === 'receipt-mark') setReceipt(id, 'new');
    else if (action === 'receipt-linked') {
        const text = r.similar_operation_id
            ? `Привязать к приходу от ${r.similar_date.split('-').reverse().join('.')}:${[r.similar_category, r.similar_comment].filter(Boolean).join(' · ')}?`
            : 'Похожего прихода не нашлось. Всё равно отметить как внесённое?';
        if (confirm(text)) setReceipt(id, 'linked', r.similar_operation_id);
    }
}

async function loadCounts() {
    await loadReceiptsCount();
    const { data } = await Layout.db.from('fin_v_operations')
        .select('operation_id, approval')
        .in('approval', ['pending', 'disputed']);
    const pending = (data || []).filter(o => o.approval === 'pending').length;
    const disputed = (data || []).filter(o => o.approval === 'disputed').length;
    document.getElementById('pendingTabCount').textContent = pending;
    document.getElementById('disputedTabCount').textContent = disputed;
    await loadUnpostedCount();
    await loadChatDraftsCount();
    await loadUnfinishedCount();
}

// Заявка, на которой диалог с ботом оборвался. Действие тут не за казначеем,
// поэтому кнопок проведения нет — только видно, кому напомнить и чего не хватает.
function unfinishedCardHtml(d) {
    return `
    <div class="card bg-base-100 shadow-sm border-l-4 border-base-300">
        <div class="card-body py-3">
            <div class="flex flex-wrap items-center gap-3">
                <span class="badge badge-ghost badge-sm">${e(d.department)}</span>
                <span class="font-mono font-semibold">${FinUtils.fmtMoney(d.amount, d.currency || 'INR')}</span>
                ${d.purpose ? `<span class="truncate max-w-md">${e(d.purpose)}</span>` : ''}
                <span class="badge badge-warning badge-sm">${t('fin_unfinished_' + d.missing)}</span>
                <span class="ml-auto text-xs opacity-60">${t('fin_unfinished_days')}: ${d.days_waiting}</span>
            </div>
            <div class="text-xs opacity-60 mt-1">${e([d.author, d.raw_text].filter(Boolean).join(' · '))}</div>
        </div>
    </div>`;
}

// Карточка заявки из чата департамента: тип, сумма, автор, исходный текст.
// «Провести» создаёт настоящий расход/перевод; «Отклонить» закрывает заявку.
function chatDraftCardHtml(d) {
    const isTransfer = d.kind === 'transfer';
    const head = isTransfer
        ? `${t('fin_chat_transfer')} → ${e(d.target_department || '—')}`
        : t('fin_chat_expense') + (isAccountsChatExpense(d) ? ` → ${e(d.target_department)}` : '');
    const onDate = d.occurred_on && d.occurred_on !== (d.created_at || '').slice(0, 10)
        ? `<span class="badge badge-warning badge-sm">${DateUtils.formatShort(DateUtils.parseDate(d.occurred_on))}</span>` : '';
    // Когда пришло сообщение в чат (created_at — настоящий timestamp, new Date безопасен)
    const sentAt = d.created_at
        ? `<span class="whitespace-nowrap opacity-70" title="Когда пришло сообщение">${DateUtils.formatDateTime(new Date(d.created_at))}</span>` : '';
    return `
    <div class="card bg-base-100 shadow-sm border-l-4 border-warning" data-draft="${d.id}">
        <div class="card-body py-4">
            <div class="flex flex-wrap items-center gap-3">
                ${sentAt}
                <span class="badge badge-ghost badge-sm">${e(d.department)}</span>
                ${onDate}
                <span class="font-medium">${head}</span>
                <button class="btn btn-ghost btn-sm px-1 font-mono font-semibold" data-action="edit-amount" title="Исправить сумму или валюту">${FinUtils.fmtMoney(d.amount, d.currency)} <span class="opacity-60">✎</span></button>
                ${d.category ? `<span class="badge badge-outline badge-sm">${e(d.category)}</span>` : ''}
                ${!isTransfer && FinUtils.isCapitalCandidate(FinUtils.refs.categories.find(c => c.name === d.category)?.code, d.amount, d.currency)
                    ? `<span class="badge badge-warning badge-sm" title="Техника на годы — «Капитальное оборудование»: исправить через «Разбить»">⚠ возможно, капитальное?</span>` : ''}
                ${d.source_account ? `<span class="badge badge-outline badge-sm">${t('fin_from')}: ${e(d.source_account)}</span>` : ''}
                ${d.purpose ? `<span class="truncate max-w-md">${e(d.purpose)}</span>` : ''}
                <div class="ml-auto flex gap-2">
                    ${isTransfer
                      ? `<button class="btn btn-outline btn-sm" data-action="refine-draft">${t('fin_refine')}</button>`
                      : `<button class="btn btn-outline btn-sm" data-action="split-draft">${t('fin_split')}</button>`}
                    <button class="btn btn-success btn-sm" data-action="post-draft">${t('fin_post_draft')}</button>
                    <button class="btn btn-ghost btn-sm" data-action="dismiss-draft">${t('fin_dismiss_draft')}</button>
                </div>
            </div>
            <div class="text-xs opacity-60 mt-1">${e([d.author, d.raw_text].filter(Boolean).join(' · '))}</div>
            ${similarDraftsHtml(d)}
            ${amountDoubtHtml(d)}
            ${currencyDoubtHtml(d)}
            ${d.note ? `<div class="text-xs mt-1"><span class="font-medium">${Layout.translations?.['fin_draft_note'] ? t('fin_draft_note') : 'Пояснение'}:</span> ${e(d.note)}</div>` : ''}
        </div>
    </div>`;
}

// Карточка неразнесённого платежа: сумма, дата, причина сбоя, ссылка на сделку.
// Действия нет — платёж чинится либо в CRM (сменить счёт/валюту), либо
// перезаходом подтверждения; здесь только видимость проблемы.
function unpostedCardHtml(p) {
    return `
    <div class="card bg-base-100 shadow-sm border-l-4 border-error">
        <div class="card-body py-4">
            <div class="flex flex-wrap items-center gap-3">
                <span class="whitespace-nowrap opacity-70">${DateUtils.formatShort(DateUtils.parseDate((p.received_at || '').slice(0,10)))}</span>
                <span class="font-mono font-semibold">${FinUtils.fmtMoney(p.amount, p.currency)}</span>
                <span class="badge badge-ghost badge-sm">${e(p.payment_method || '—')}</span>
                <span class="text-error truncate max-w-md">${e(p.last_error_message || p.last_error_code || '')}</span>
                <a href="../crm/deal.html?id=${p.deal_id}" class="btn btn-ghost btn-sm ml-auto">${t('fin_open_deal')}</a>
            </div>
        </div>
    </div>`;
}

function opCardHtml(op) {
    const isPending = op.approval === 'pending';
    return `
    <div class="card bg-base-100 shadow-sm cursor-pointer" data-op="${op.operation_id}" tabindex="0" title="${t('fin_expand_details')}">
        <div class="card-body py-4">
            <div class="flex flex-wrap items-center gap-3">
                <span class="whitespace-nowrap opacity-70">${DateUtils.formatShort(DateUtils.parseDate(op.occurred_on))}</span>
                <span class="font-medium">${e(FinUtils.typeLabel(op.type))}</span>
                <span class="font-mono font-semibold">${FinUtils.fmtAmountsByCurrencyColored(op.amounts_by_currency)}</span>
                ${op.has_attachments ? `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="w-4 h-4 opacity-60"><path stroke-linecap="round" stroke-linejoin="round" d="M18.375 12.739l-7.693 7.693a4.5 4.5 0 01-6.364-6.364l10.94-10.94A3 3 0 1119.5 7.372L8.552 18.32m.009-.01l-.01.01m5.699-9.941l-7.81 7.81a1.5 1.5 0 002.112 2.13"/></svg>` : ''}
                <span class="opacity-60 truncate max-w-md">${e([op.payer_name, op.comment].filter(Boolean).join(' · '))}</span>
                <div class="ml-auto flex gap-2">
                    <button class="btn btn-success btn-sm" data-action="approve" data-expected="${op.approval}">${t('fin_approve')}</button>
                    ${isPending
                        ? `<button class="btn btn-outline btn-error btn-sm" data-action="dispute" data-expected="pending">${t('fin_dispute')}</button>`
                        : `<button class="btn btn-outline btn-sm" data-action="repending" data-expected="disputed">${t('fin_return_pending')}</button>`}
                    <button class="btn btn-ghost btn-sm text-error" data-action="reverse">${t('fin_reverse')}</button>
                </div>
            </div>
            ${op.approval === 'disputed' && op.reason ? `<div class="text-sm text-error mt-1">${t('fin_dispute_reason')}: ${e(op.reason)}</div>` : ''}
            <div class="details-slot hidden mt-2 border-t border-base-200 pt-2 text-sm"></div>
        </div>
    </div>`;
}

async function loadList() {
    const list = document.getElementById('inboxList');
    list.innerHTML = `<div class="text-center py-8"><span class="loading loading-spinner loading-md"></span></div>`;

    if (currentTab === 'receipts') {
        await loadReceipts();
        return;
    }

    if (currentTab === 'unposted') {
        const { data, error } = await Layout.db.from('fin_v_unposted_crm_payments')
            .select('*').order('received_at', { ascending: false }).limit(200);
        if (error) { Layout.handleError(error, 'Входящие'); return; }
        if (!data?.length) {
            const icon = '<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-12 h-12 mx-auto"><path stroke-linecap="round" stroke-linejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>';
            list.innerHTML = `<div class="text-center py-14">
                <div class="fin-icon-chip mx-auto mb-3" style="width:3.5rem;height:3.5rem">${icon}</div>
                <div class="opacity-70">${t('fin_no_unposted')}</div>
            </div>`;
            await loadCounts();
            return;
        }
        list.innerHTML = data.map(unpostedCardHtml).join('');
        await loadCounts();
        return;
    }

    if (currentTab === 'chat_drafts') {
        const { data, error } = await Layout.db.from('fin_v_chat_drafts')
            .select('*').order('created_at', { ascending: true }).limit(200);
        if (error) { Layout.handleError(error, 'Входящие'); return; }
        chatDrafts = data || [];   // модалка статей берёт заявку отсюда
        if (!data?.length) {
            const icon = '<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-12 h-12 mx-auto"><path stroke-linecap="round" stroke-linejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>';
            list.innerHTML = `<div class="text-center py-14">
                <div class="fin-icon-chip mx-auto mb-3" style="width:3.5rem;height:3.5rem">${icon}</div>
                <div class="opacity-70">${t('fin_no_chat_drafts')}</div>
            </div>`;
            await loadCounts();
            return;
        }
        await loadSimilarDrafts(chatDrafts);
        list.innerHTML = data.map(chatDraftCardHtml).join('');
        await loadCounts();
        return;
    }

    // Бот спросил — человек не ответил. Такие заявки не ждут казначея, они ждут
    // автора, но раньше их не видел никто: в «Входящих» показывались только pending.
    if (currentTab === 'unfinished') {
        const { data, error } = await Layout.db.from('fin_v_chat_drafts_unfinished')
            .select('*').order('days_waiting', { ascending: false }).limit(200);
        if (error) { Layout.handleError(error, 'Входящие'); return; }
        list.innerHTML = data?.length
            ? data.map(unfinishedCardHtml).join('')
            : `<div class="text-center py-14 opacity-70">${t('fin_no_unfinished')}</div>`;
        await loadCounts();
        return;
    }

    const { data, error } = await Layout.db.from('fin_v_operations')
        .select('*')
        .eq('approval', currentTab)
        .order('created_at', { ascending: false })
        .limit(200);
    if (error) { Layout.handleError(error, 'Входящие'); return; }
    opsById = Object.fromEntries((data || []).map(op => [op.operation_id, op]));
    if (!data?.length) {
        // Пустое «Входящих» — хорошая новость: всё согласовано
        const icon = '<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-12 h-12 mx-auto"><path stroke-linecap="round" stroke-linejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>';
        list.innerHTML = `<div class="text-center py-14">
            <div class="fin-icon-chip mx-auto mb-3" style="width:3.5rem;height:3.5rem">${icon}</div>
            <div class="opacity-70">${t(currentTab === 'pending' ? 'fin_no_pending' : 'fin_no_disputed')}</div>
        </div>`;
        await loadCounts();
        return;
    }
    list.innerHTML = data.map(opCardHtml).join('');
    await loadCounts();
}

// Разворот: проводки + вложения
async function toggleDetails(card, opId) {
    const slot = card.querySelector('.details-slot');
    if (!slot.classList.contains('hidden')) { slot.classList.add('hidden'); return; }
    slot.classList.remove('hidden');
    slot.innerHTML = `<span class="loading loading-spinner loading-sm"></span>`;
    const [{ data: postings }, { data: atts }] = await Promise.all([
        Layout.db.from('fin_v_account_ledger').select('*').eq('operation_id', opId).order('ledger_seq'),
        Layout.db.from('fin_v_attachments').select('*').eq('parent_type', 'operation').eq('parent_id', opId)
    ]);
    slot.innerHTML = (postings || []).map(p => `
        <div class="flex flex-wrap gap-3 py-0.5">
            <span class="font-medium">${e(p.account_name)}</span>
            <span class="font-mono ${Number(p.signed_amount) < 0 ? 'text-error' : 'text-success'}">${FinUtils.fmtMoney(p.signed_amount, p.currency_code)}</span>
            ${p.category_name ? `<span class="opacity-70">${e(p.category_name)}</span>` : ''}
            ${p.cost_center_name ? `<span class="badge badge-ghost badge-sm">${e(p.cost_center_name)}</span>` : ''}
            ${p.object_name ? `<span class="opacity-70">${e(p.object_name)}</span>` : ''}
            ${p.contractor_name ? `<span class="opacity-70">${e(p.contractor_name)}</span>` : ''}
        </div>`).join('') + FinUtils.attachmentsHtml(atts || []);
}

async function setApproval(opId, expected, target, reason) {
    const res = await FinUtils.rpc('fin_set_approval', {
        operation_id: opId,
        expected_approval: expected,
        target_approval: target,
        reason: reason || null,
        audit_request_id: FinUtils.newRequestId()
    });
    if (FinUtils.handleResult(res)) await loadList();
    else if (res?.error?.code === 'approval_state_conflict') await loadList();
}

function openDispute(opId) {
    const op = opsById[opId];
    document.getElementById('disputeOpId').value = opId;
    document.getElementById('disputeExpected').value = op.approval;
    document.getElementById('disputeInfo').textContent =
        `${FinUtils.typeLabel(op.type)} · ${FinUtils.fmtAmountsByCurrency(op.amounts_by_currency)}`;
    document.getElementById('disputeReason').value = '';
    document.getElementById('disputeModal').showModal();
}

async function submitDispute(ev) {
    ev.preventDefault();
    await setApproval(
        document.getElementById('disputeOpId').value,
        document.getElementById('disputeExpected').value,
        'disputed',
        document.getElementById('disputeReason').value
    );
    document.getElementById('disputeModal').close();
}

function openReversal(opId) {
    const op = opsById[opId];
    document.getElementById('revOpId').value = opId;
    document.getElementById('revInfo').textContent =
        `${FinUtils.typeLabel(op.type)} · ${DateUtils.formatShort(DateUtils.parseDate(op.occurred_on))} · ${FinUtils.fmtAmountsByCurrency(op.amounts_by_currency)}`;
    document.getElementById('revReason').value = '';
    document.getElementById('reversalModal').showModal();
}

async function submitReversal(ev) {
    ev.preventDefault();
    const res = await FinUtils.rpc('fin_create_reversal', {
        request_id: FinUtils.newRequestId(),
        original_operation_id: document.getElementById('revOpId').value,
        occurred_on_policy: 'same_as_original',
        occurred_on: null,
        reason: document.getElementById('revReason').value
    });
    if (FinUtils.handleResult(res)) {
        document.getElementById('reversalModal').close();
        await loadList();
    }
}

// Расход из чата счетов ИП (мигр. 800): у заявки нет своего департамента,
// департамент, за который платит ИП, выбран в боте (target_department_id)
const isAccountsChatExpense = d => !!d && d.kind === 'expense' && !d.department_id && !!d.target_department_id;

// Провести заявку из чата: fin-админ создаёт настоящий расход/перевод,
// на исходное сообщение в чате бот ставит 👍
// Выдача департаменту, у которого несколько держателей наличных (Зелёные, Кафе), —
// сначала выбрать, кому именно отданы деньги, иначе в /баланс они «не привязано» (689)
async function postDraft(id) {
    const draft = chatDrafts.find(d => d.id === id);
    if (isAccountsChatExpense(draft)) { openSplit(id); return; }
    // «Уточнить» спросит про валюту сама, когда там нажмут «Провести»
    const viaRefine = draft?.kind === 'transfer' && orderFields(draft.raw_text);
    if (!viaRefine && !confirmCurrency(draft)) return;
    if (!confirmDraftAmount(draft)) return;
    if (!confirmSimilar(draft)) return;
    // Заказ куратора уже оплачен: проводим через «Уточнить», где стоит «уже потрачено»
    if (viaRefine) { openRefine(id); return; }
    if (draft?.kind === 'transfer' && draft.target_department_id) {
        const holders = await loadHolders(draft.target_department_id);
        if (!holders) return;
        // у департамента со сдачей спрашиваем и при одном держателе: ему или на сдачу
        if (holders.length > 1 || (holders.length && isFloatDept(draft.target_department_id))) { openHolderPick(draft, holders); return; }
    }
    await callPostDraft(id, null);
}

// Активные держатели наличных департамента; null — ошибка уже показана
async function loadHolders(deptId) {
    const { data, error } = await Layout.db.from('fin_department_holders')
        .select('vaishnava_id, nickname, vaishnavas(spiritual_name, first_name, last_name)')
        .eq('department_id', deptId).eq('is_active', true);
    if (error) { Layout.handleError(error, t('fin_post_draft')); return null; }
    return data;
}

function holderName(h) {
    const v = h.vaishnavas || {};
    const name = v.spiritual_name || `${v.first_name || ''} ${v.last_name || ''}`.trim();
    return name + (h.nickname ? ` (${h.nickname})` : '');
}

// Размен в кассу кафе: деньги на Кафе, но ни на кого из держателей —
// это остаток без держателя, его потом возвращает приход «Касса кафе» (693)
const FLOAT_PICK = 'float';
// Кафе — по постоянному id (696): переименование департамента не ломает пункт
const CAFE_DEPT_ID = '4b2b3528-abd8-42de-ad35-935029c29340';
// «Выдано на сдачу» — у департаментов с признаком change_float: Кафе и Магазин (709)
let floatDeptIds = new Set();
const isFloatDept = id => !!id && floatDeptIds.has(id);
const floatLabelHtml = id => `Выдано на сдачу <span class="opacity-60">(${id === CAFE_DEPT_ID ? 'касса 2 этажа, ' : ''}ни на кого)</span>`;

// «На сдачу» / «размен» в тексте выдачи Кафе или Магазину (ВГ, 19.11): это не деньги
// на человека, а сдача в кассу — пункт «Выдано на сдачу» отмечаем сами, а берутся
// они из кассы ДДС, что стоит у отдела-отправителя (Нитья → «Касса ДДС у ГХ»).
const FLOAT_WORDS = /сдач|размен/i;
const isFloatDraft = d => !!d && d.kind === 'transfer' && isFloatDept(d.target_department_id)
    && FLOAT_WORDS.test(d.raw_text || '');

// Касса ДДС у отдела чата в валюте заявки — только если источник ещё не выбран и касса ровно одна.
// Берём из справочника счетов (там есть cashbox_department_id), чтобы окно «Уточнить»
// могло сразу показать её выбранной, а не «свой подотчёт».
function floatCashbox(draft) {
    if (!isFloatDraft(draft) || draft.source_account_id || !draft.department_id) return null;
    const boxes = FinUtils.refs.accounts.filter(a => a.is_active && a.kind === 'real'
        && a.cashbox_department_id === draft.department_id && a.currency_code === draft.currency);
    return boxes.length === 1 ? boxes[0] : null;
}

// autoSource = false — источник уже выбран руками в окне уточнения, кассу не подставляем
async function callPostDraft(id, targetHolder, autoSource = true) {
    const params = { p_id: id };
    if (targetHolder === FLOAT_PICK) {
        Object.assign(params, { p_rows: null, p_no_holder: true });
        const box = autoSource ? floatCashbox(chatDrafts.find(d => d.id === id)) : null;
        if (box) params.p_source_account = box.account_id;
    }
    else if (targetHolder) Object.assign(params, { p_rows: null, p_target_holder: targetHolder });
    const { data, error } = await Layout.db.rpc('tg_post_draft', params);
    if (error) { Layout.handleError(error, t('fin_post_draft')); return false; }
    if (data?.ok) { Layout.showNotification(t('fin_saved'), 'success'); await loadList(); return true; }
    Layout.showNotification(data?.error || t('error'), 'error');
    return false;
}

async function openHolderPick(draft, holders) {
    document.getElementById('holderDraftId').value = draft.id;
    // «на сдачу» / «размен» — пункт сдачи отмечен сразу, касса-источник видна в шапке
    const float = isFloatDraft(draft);
    const box = float ? floatCashbox(draft) : null;
    document.getElementById('holderInfo').textContent =
        `«${draft.target_department || ''}» · ${FinUtils.fmtMoney(draft.amount, draft.currency)} · ${draft.raw_text || ''}`
        + (box ? ` · откуда: ${box.name}` : '');
    // Никого не отмечаем заранее — выбор осознанный (кроме явной «сдачи»)
    document.getElementById('holderList').innerHTML = holders.map(h => {
        return `<label class="label cursor-pointer justify-start gap-3 py-1">
            <input type="radio" name="holderPick" class="radio radio-sm" value="${h.vaishnava_id}" required>
            <span class="label-text">${e(holderName(h))}</span>
        </label>`;
    }).join('') + (isFloatDept(draft.target_department_id) ? `<label class="label cursor-pointer justify-start gap-3 py-1">
            <input type="radio" name="holderPick" class="radio radio-sm" value="${FLOAT_PICK}" required ${float ? 'checked' : ''}>
            <span class="label-text">${floatLabelHtml(draft.target_department_id)}</span>
        </label>` : '');
    document.getElementById('holderModal').showModal();
}

async function submitHolderPick(ev) {
    ev.preventDefault();
    const holder = document.querySelector('input[name="holderPick"]:checked')?.value;
    if (!holder) return;
    if (await callPostDraft(document.getElementById('holderDraftId').value, holder)) {
        document.getElementById('holderModal').close();
    }
}

// ==================== СТАТЬИ ЗАЯВКИ (замечание ВГ, 26.07.2026) ====================
// Одна строка с другой статьёй — «поменять статью», несколько — «разбить чек».
// Отдельной правки статьи нет намеренно: два пути к одному результату только
// путают. Сумма строк обязана сойтись с суммой заявки — иначе в учёт попадёт
// не то, что человек написал в чате, и расхождение всплывёт только на сверке.
let splitDraft = null;

// Привязка строки к зарплатной ведомости (438/448): необязательное поле,
// появляется только для статьи «Оплата труда» — позволяет отметить, что
// этот конкретный расход ещё и выплата такому-то сотруднику, без создания
// отдельного перевода в самой ведомости (см. 448_tg_post_draft_payroll_link.sql)
let payrollPositionsCache = {};

function isLaborCategory(catId) {
    return FinUtils.refs.categories.find(c => c.id === catId)?.code === 'dept_labor';
}

async function getPayrollPositions(deptId) {
    if (!deptId) return [];
    if (!payrollPositionsCache[deptId]) {
        const { data } = await Layout.db.from('fin_v_payroll_positions')
            .select('id, employee_name, position_title')
            .eq('department_id', deptId).eq('is_current', true).order('employee_name');
        payrollPositionsCache[deptId] = data || [];
    }
    return payrollPositionsCache[deptId];
}

function payrollOptionsHtml(list, selected) {
    return `<option value="">${t('fin_payroll_link_none')}</option>` + list.map(p =>
        `<option value="${p.id}" ${p.id === selected ? 'selected' : ''}>${e(p.employee_name)} — ${e(p.position_title)}</option>`
    ).join('');
}

// ==================== МЕСЯЦ ОПЛАТЫ ТРУДА (ВГ, 28.11.2026) ====================
// У строки «Оплата труда» — за какой месяц платим. Сервер (мигр. 837) ставит его
// выплате в ведомости или пишет «— за <месяц>» в комментарий разовой оплаты.
// Окно как в ДДС (мигр. 834): 10 месяцев назад … следующий от даты расхода.
function draftDateISO(d) {
    return d?.occurred_on || (d?.created_at || '').slice(0, 10) || FinUtils.todayISO();
}

function laborMonthOptionsHtml(dateISO, selected) {
    const d0 = DateUtils.parseDate(dateISO);
    let html = `<option value="">За какой месяц?</option>`;
    for (let i = 1; i >= -10; i--) {
        const d = new Date(d0.getFullYear(), d0.getMonth() + i, 1);
        const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        const name = d.toLocaleDateString('ru-RU', { month: 'long' });
        html += `<option value="${k}" ${k === selected ? 'selected' : ''}>за ${name} ${d.getFullYear()}</option>`;
    }
    return html;
}

// Самый старый месяц позиции, где начислено больше, чем разложено выплатами (как в ДДС)
async function oldestUnpaidMonthOfPosition(posId) {
    const [acc, pay] = await Promise.all([
        Layout.db.from('fin_v_payroll_accruals').select('period, amount').eq('position_id', posId),
        Layout.db.from('fin_v_payroll_payments').select('is_reversed, periods').eq('position_id', posId)
    ]);
    const m = new Map();
    for (const a of acc.data || []) m.set(a.period.slice(0, 7), (m.get(a.period.slice(0, 7)) || 0) + Number(a.amount));
    for (const p of pay.data || []) {
        if (p.is_reversed) continue;
        for (const x of p.periods || []) m.set(x.period.slice(0, 7), (m.get(x.period.slice(0, 7)) || 0) - Number(x.amount));
    }
    return [...m.keys()].sort().find(k => m.get(k) > 0.005) || null;
}

// Показать/спрятать месяц вместе с полем ведомости; выбран сотрудник, а месяц
// ещё не трогали — подставить его самый старый неоплаченный
async function syncLaborMonthField(monthSel, show, payrollSel, draft) {
    monthSel.classList.toggle('hidden', !show);
    monthSel.required = show;
    if (!show) return;
    const dateISO = draftDateISO(draft);
    let chosen = monthSel.value;
    if (!monthSel.dataset.touched && payrollSel.value) chosen = await oldestUnpaidMonthOfPosition(payrollSel.value) || chosen;
    monthSel.innerHTML = laborMonthOptionsHtml(dateISO, chosen);
}

function laborPeriod(monthSel) {
    return !monthSel.classList.contains('hidden') && monthSel.value ? `${monthSel.value}-01` : null;
}

function outCategoryOptions(selected) {
    return FinUtils.refs.categories
        .filter(c => c.is_active && c.direction === 'out' && (c.id === selected || !FinUtils.isRefundCategory(c.id)))
        .map(c => `<option value="${c.id}" ${c.id === selected ? 'selected' : ''}>${e(c.name)}</option>`)
        .join('');
}

// «В долг человеку» в списке департаментов: не расход, а долг на имя — «Счета → Должники» (1022)
const SPLIT_DEBT = 'debt';
function rowIsDebt(row) { return row.querySelector('[data-split-dept]').value === SPLIT_DEBT; }

// Департаменты, кроме автора заявки: передавать самому себе нечего, сервер
// такую строку и не примет.
function deptOptions(selected) {
    return `<option value="">${t('fin_split_dept_own')}</option><option value="${SPLIT_DEBT}">В долг человеку…</option>` + departments
        .filter(d => d.id !== splitDraft?.department_id)
        .map(d => `<option value="${d.id}" ${d.id === selected ? 'selected' : ''}>${e(d.name)}</option>`)
        .join('');
}

function splitRowHtml(amount, categoryId, objectId, deptId) {
    return `<div class="flex flex-col gap-1 border-b border-base-200 pb-2" data-split-row data-object-auto="1">
        <div class="flex items-center gap-2 min-w-0">
            <input type="number" class="input input-bordered input-sm w-24 shrink-0 font-mono" step="0.01" min="0.01"
                   value="${amount ?? ''}" data-split-amount>
            <select class="select select-bordered select-sm flex-1 min-w-0" data-split-cat required><option value="">— выберите статью —</option>${outCategoryOptions(categoryId)}</select>
            <select class="select select-bordered select-sm flex-1 min-w-0" data-split-object>${FinUtils.objectOptions(objectId)}</select>
            <button type="button" class="btn btn-ghost btn-sm shrink-0 text-error" data-split-remove
                    aria-label="${t('delete')}">✕</button>
        </div>
        <div class="flex items-center gap-2 pl-1 min-w-0">
            <label class="input input-bordered input-sm flex items-center gap-1 w-24 shrink-0 px-2 ${splitByShares ? '' : 'hidden'}" data-split-share-box>
                <input type="number" class="w-full min-w-0 font-mono" step="1" min="1" value="1" data-split-share aria-label="Сколько долей">
                <span class="text-xs opacity-70">долей</span>
            </label>
            <select class="select select-bordered select-sm flex-1 min-w-0" data-split-dept
                    title="${t('fin_split_dept_hint')}">${deptOptions(deptId)}</select>
            <!-- Галочку показываем всегда: раньше она возникала из ниоткуда при
                 выборе департамента, и о такой возможности не знали (ВГ, 05.08.2026) -->
            <label class="label cursor-pointer gap-2 opacity-40" data-split-expense-box
                   title="${t('fin_split_as_expense_hint')}">
                <input type="checkbox" class="checkbox checkbox-sm" ${debtDeptName(deptId) ? '' : 'checked'} disabled data-split-as-expense>
                <span class="label-text text-sm">${t('fin_split_as_expense')}</span>
            </label>
            <select class="select select-bordered select-sm flex-1 min-w-0 hidden" data-split-payroll
                    title="${t('fin_payroll_link_title')}"><option value="">${t('fin_payroll_link_none')}</option></select>
            <select class="select select-bordered select-sm flex-1 min-w-0 hidden" data-split-month
                    title="За какой месяц оплата труда"></select>
        </div>
        <div class="hidden pl-1" data-split-debtor>
            <div><input type="text" class="input input-bordered input-sm w-full" placeholder="Кто должен вернуть: начните вводить имя"
                aria-label="Кто должен вернуть" autocomplete="off" data-split-person><input type="hidden" data-split-debtor-id></div>
            <div class="text-xs opacity-70 mt-1">Не расход: сумма повиснет на человеке в «Счета → Должники», пока не вернёт.</div>
        </div>
        <div class="text-xs text-warning hidden" data-split-warn>⚠️ ${t('fin_split_no_expense_warn')}</div>
        <div class="text-xs text-warning hidden" data-split-debt></div>
        <div class="text-xs bg-amber-50 border border-amber-300 text-amber-900 rounded px-2 py-1 hidden" data-retreat-note></div>
    </div>`;
}

// Департамент выбран — показываем галочку; галочка снята — говорим, чем это
// обернётся: у получателя повиснет остаток, которого нет в кассе.
function syncRowState(row) {
    const dept = row.querySelector('[data-split-dept]').value;
    const box = row.querySelector('[data-split-expense-box]');
    const asExpense = row.querySelector('[data-split-as-expense]');
    // В долг: вместо статьи и ретрита — человек
    const loan = rowIsDebt(row);
    const cat = row.querySelector('[data-split-cat]');
    row.classList.toggle('split-loan', loan);
    cat.required = !loan;
    [cat, row.querySelector('[data-split-object]'), box].forEach(x => x.classList.toggle('hidden', loan));
    const debtor = row.querySelector('[data-split-debtor]');
    debtor.classList.toggle('hidden', !loan);
    if (loan && !debtor.dataset.ready) {
        debtor.dataset.ready = '1';
        FinUtils.attachPersonSearch(debtor.querySelector('[data-split-person]'), debtor.querySelector('[data-split-debtor-id]'));
    }
    if (loan) {
        row.querySelector('[data-split-warn]').classList.add('hidden');
        row.querySelector('[data-split-debt]').classList.add('hidden');
        hideRetreatNote(row);
        return;
    }
    // без департамента галочка бессмысленна — гасим, но не прячем
    box.classList.toggle('opacity-40', !dept);
    asExpense.disabled = !dept;
    // Завод/Стройка: без галочки остаток у них — это и есть их долг, общее
    // предупреждение не нужно; с галочкой — говорим, что долг пропадёт
    const debt = debtDeptName(dept);
    row.querySelector('[data-split-warn]').classList.toggle('hidden', !dept || asExpense.checked || !!debt);
    const debtBox = row.querySelector('[data-split-debt]');
    debtBox.classList.toggle('hidden', !debt);
    if (debt) debtBox.textContent = asExpense.checked
        ? `⚠️ «Уже потрачено» — долг ${debtGen(debt)} перед ШРСК не появится, будто ${debt === 'Завод' ? 'завод потратил' : 'стройка потратила'} свои деньги.`
        : `Долг ${debtGen(debt)} перед ШРСК: деньги останутся на счёте «${debt}».`;
}
function debtGen(name) { return name === 'Завод' ? 'завода' : 'стройки'; }

// Строка «Оплата труда» — подгружаем позиции ведомости того департамента,
// за кем в итоге числится расход (свой, если поле пусто)
async function syncSplitPayrollField(row) {
    const sel = row.querySelector('[data-split-payroll]');
    const catId = row.querySelector('[data-split-cat]').value;
    const show = isLaborCategory(catId) && !rowIsDebt(row);
    sel.classList.toggle('hidden', !show);
    if (show) {
        const deptId = row.querySelector('[data-split-dept]').value || splitDraft?.department_id;
        sel.innerHTML = payrollOptionsHtml(await getPayrollPositions(deptId), sel.value);
    }
    await syncLaborMonthField(row.querySelector('[data-split-month]'), show, sel, splitDraft);
}

// Делим поровну в целых рупиях, остаток отдаём последней строке: иначе на
// 1000/3 сумма строк не сойдётся с заявкой и сервер откажет (правило ВГ:
// «копейки можно округлять до целых, главное чтобы сошлась итоговая сумма»).
function splitEvenly() {
    const rows = [...document.querySelectorAll('[data-split-row]')];
    if (!rows.length) return;
    setSplitByShares(false);
    const total = Math.round(splitTotal());
    const base = Math.floor(total / rows.length);
    rows.forEach((r, i) => {
        const amount = i === rows.length - 1 ? total - base * (rows.length - 1) : base;
        r.querySelector('[data-split-amount]').value = amount;
    });
    renderRemainder();
}

// По долям (ВГ, 02.01.2027): 4 билета — Кафе 2 доли, ретрит 1, ещё кому-то 1;
// суммы считаются сами. Вписали сумму руками — доли выключаются.
let splitByShares = false;
function setSplitByShares(on) {
    splitByShares = on;
    document.querySelectorAll('[data-split-share-box]').forEach(b => b.classList.toggle('hidden', !on));
    document.getElementById('splitShares').classList.toggle('btn-active', on);
}
function splitShareOf(row) {
    return Math.max(0, Math.floor(Number(row.querySelector('[data-split-share]').value) || 0));
}
// Целые рупии, остаток — последней строке с долей (то же правило, что в «Поровну»)
function applyShares() {
    if (!splitByShares) return;
    const rows = [...document.querySelectorAll('[data-split-row]')];
    const total = splitTotal();
    const withShare = rows.filter(r => splitShareOf(r) > 0);
    const all = withShare.reduce((n, r) => n + splitShareOf(r), 0);
    let left = total;
    rows.forEach(r => {
        const share = splitShareOf(r);
        const amount = !share ? '' : r === withShare[withShare.length - 1]
            ? Math.round(left * 100) / 100 : Math.floor(total * share / all);
        left -= Number(amount);
        r.querySelector('[data-split-amount]').value = amount;
    });
}

// Сумма заявки в окне «Статьи расхода» — её можно заменить на любую (ВГ, 11.12.2026)
function splitTotal() {
    return Math.round(Number(document.getElementById('splitTotal').value) * 100) / 100 || 0;
}

function splitTotalChanged() {
    return splitTotal() !== Math.round(Number(splitDraft.amount) * 100) / 100;
}

// «Бот прочитал …» — рядом с полем суммы, чтобы было видно, что меняем
function renderSplitTotalWas() {
    const cur = splitDraft.currency || 'INR';
    const bot = splitDraft.amount_original ?? splitDraft.amount;
    const el = document.getElementById('splitTotalWas');
    if (splitTotalChanged() && splitTotal() > 0)
        el.innerHTML = `<span class="text-warning-content bg-warning/30 rounded px-1">Бот прочитал ${FinUtils.fmtMoney(bot, cur)} — проведётся ${FinUtils.fmtMoney(splitTotal(), cur)}, пометка останется</span>`;
    else if (splitDraft.amount_original != null)
        el.innerHTML = `<span class="opacity-70">Бот прочитал ${FinUtils.fmtMoney(bot, cur)}</span>`;
    else el.innerHTML = '';
}

function renderRemainder() {
    applyShares();
    const total = splitTotal();
    const amounts = [...document.querySelectorAll('[data-split-amount]')].map(i => Number(i.value) || 0);
    const sum = amounts.reduce((acc, n) => acc + n, 0);
    const left = Math.round((total - sum) * 100) / 100;
    const el = document.getElementById('splitRemainder');
    const ok = left === 0 && total > 0;
    // Одна строка с другой суммой — скорее всего, это и есть верная сумма заявки
    const one = amounts.length === 1 && amounts[0] > 0 && !ok ? amounts[0] : null;
    el.innerHTML = ok
        ? `<span class="text-success">${t('fin_split_ok')}</span>`
        : `<span class="text-error">${t('fin_split_left')}: ${FinUtils.fmtMoney(left, splitDraft.currency)}</span>`
          + (one ? ` <button type="button" class="btn btn-outline btn-xs ml-2" data-split-set-total="${one}">Сделать суммой заявки ${FinUtils.fmtMoney(one, splitDraft.currency)}</button>` : '');
    const shares = splitByShares ? [...document.querySelectorAll('[data-split-row]')].reduce((n, r) => n + splitShareOf(r), 0) : 0;
    if (shares) el.innerHTML += `<div class="opacity-70">Всего долей: ${shares}, одна доля — ${FinUtils.fmtMoney(Math.round(total / shares * 100) / 100, splitDraft.currency)}</div>`;
    document.getElementById('splitSubmit').disabled = !ok;
    renderSplitTotalWas();
}

// Поставить новую сумму заявки; одну строку подтягиваем за ней
function setSplitTotal(amount) {
    document.getElementById('splitTotal').value = amount;
    const rows = document.querySelectorAll('[data-split-amount]');
    if (rows.length === 1) rows[0].value = amount;
    renderRemainder();
}

// Найденные в сообщении суммы — кнопками: одним нажатием сделать любую суммой заявки
function splitAmountPicksHtml(d) {
    const others = d.amount_original == null ? otherAmounts(d.raw_text, Number(d.amount)) : [];
    return `<div class="flex flex-wrap items-center gap-2 mt-2 text-sm">
        ${others.map(n => `<button type="button" class="btn btn-outline btn-sm" data-split-set-total="${n}">Провести ${FinUtils.fmtMoney(n, d.currency || 'INR')}</button>`).join('')}
        <button type="button" class="btn btn-ghost btn-sm" data-split-focus-total>${others.length ? 'Другая сумма…' : 'Исправить сумму'}</button>
    </div>`;
}

// Слово «ретрит» в заявке — ставим ретрит, который шёл в дату заявки, и жёлтой
// плашкой просим проверить (ВГ, 11.12.2026). Без слова — ничего не подставляем:
// ретрит идёт почти всегда, и хозяйственные траты уходили бы в него.
// Берём все открытые ретриты, а не только «для кафе» — Ретрит Художников тоже.
const RETREAT_WORD = /ретрит|retreat|паломнич/i;
function draftHasRetreatWord(d) {
    return RETREAT_WORD.test(`${d?.raw_text || ''} ${d?.purpose || ''} ${d?.note || ''}`);
}
// Чат Завода: «художники» — трата ретрита художников; без этого слова — Мастерская,
// ретрит не ставим (ВГ, 25.12.2026)
// В заказе куратора решает строка «Отдел»: «Художники» — ретрит, «Мастерская» — нет (ВГ, 31.12.2026)
function draftIsForArtists(d) {
    return departments.find(x => x.id === d?.department_id)?.name === 'Завод'
        && /художник/i.test(orderFields(d?.raw_text)?.['отдел'] ?? `${d?.raw_text || ''} ${d?.purpose || ''} ${d?.note || ''}`);
}
let allRetreatRanges = null;
async function loadAllRetreatRanges() {
    if (!allRetreatRanges) {
        const { data } = await Layout.db.from('retreats').select('id, start_date, end_date');
        const byId = new Map((data || []).map(r => [r.id, r]));
        allRetreatRanges = FinUtils.refs.objects
            .filter(o => o.retreat_id && !o.is_closed && byId.has(o.retreat_id))
            .map(o => ({ object_id: o.id, name: o.display_name, ...byId.get(o.retreat_id) }));
    }
    return allRetreatRanges;
}
async function retreatsOnDate(dateStr) {
    const ranges = await loadAllRetreatRanges();
    const day = (dateStr || '').slice(0, 10);
    if (!day) return [];
    // идущие в этот день, самый поздно начавшийся — первым
    return ranges.filter(r => r.start_date <= day && day <= r.end_date)
        .sort((a, b) => b.start_date.localeCompare(a.start_date));
}
// Ретрит художников на дату; закупка до начала или после конца — ближайший по датам
async function artistsRetreat(dateStr) {
    const day = DateUtils.parseDate((dateStr || '').slice(0, 10));
    const gap = x => Math.max(DateUtils.parseDate(x.start_date) - day, day - DateUtils.parseDate(x.end_date), 0);
    return (await loadAllRetreatRanges()).filter(x => /художник/i.test(x.name || '')).sort((a, b) => gap(a) - gap(b))[0];
}
function draftDay(d) { return (d?.occurred_on || d?.created_at || '').slice(0, 10); }
// Ставит ретрит по слову; true — если поставил (дальше кафе-подсказка не нужна)
async function suggestRetreatByWord(row, draft, selAttr) {
    const note = row.querySelector('[data-retreat-note]');
    note.classList.add('hidden');
    const forArtists = draftIsForArtists(draft);
    if (!forArtists && !draftHasRetreatWord(draft)) return false;
    const artists = forArtists ? await artistsRetreat(draftDay(draft)) : null;
    const list = artists ? [] : await retreatsOnDate(draftDay(draft));
    const sel = row.querySelector(selAttr);
    if (row.dataset.objectAuto === '0') return true;   // уже выбрали руками — не трогаем
    if (artists) {
        FinUtils.setObjectValue(sel, artists.object_id);
        note.textContent = `⚠ Поставлен «${artists.name}» (${DateUtils.formatRange(artists.start_date, artists.end_date)}) — в заявке Завода есть слово «художники». Проверьте, что трата для них.`;
        note.classList.remove('hidden');
        return true;
    }
    if (!list.length) {
        note.textContent = '⚠ В тексте есть «ретрит», но в эту дату ретрит не шёл — выберите сами, если трата для ретрита.';
        note.classList.remove('hidden');
        return true;
    }
    FinUtils.setObjectValue(sel, list[0].object_id);
    const others = list.slice(1).map(r => `«${r.name}»`).join(', ');
    note.textContent = `⚠ Поставлен ретрит «${list[0].name}» — в тексте есть слово «ретрит». Будьте внимательны: проверьте, что трата именно для него.`
        + (others ? ` В эти дни шли ещё: ${others}.` : '');
    note.classList.remove('hidden');
    return true;
}
function hideRetreatNote(row) { row.querySelector('[data-retreat-note]')?.classList.add('hidden'); }

// Ретрит для строки кафе подсказываем по дате заявки — своя (без выбора в
// data-split-dept) строка кафе, если сама заявка из чата департамента «Кафе»
function rowIsCafe(row) {
    const deptSelect = row.querySelector('[data-split-dept]');
    return isCafeDept(deptSelect.value || splitDraft?.department_id);
}

async function maybeSuggestSplitObject(row) {
    if (!row || !splitDraft || rowIsDebt(row)) return;
    if (await suggestRetreatByWord(row, splitDraft, '[data-split-object]')) return;
    if (row.dataset.objectAuto === '0' || !rowIsCafe(row)) return;
    const dateStr = (splitDraft.created_at || '').slice(0, 10);
    const objId = await FinUtils.nearestRetreatObject(dateStr);
    if (objId) FinUtils.setObjectValue(row.querySelector('[data-split-object]'), objId);
}

function openSplit(id) {
    splitDraft = chatDrafts.find(d => d.id === id);
    if (!splitDraft) return;
    document.getElementById('splitDraftId').value = id;
    document.getElementById('splitInfo').textContent = splitDraft.purpose || splitDraft.raw_text || '';
    document.getElementById('splitTotal').value = splitDraft.amount;
    document.getElementById('splitTotalCur').textContent = splitDraft.currency || '';
    // «Есть ещё сумма» — и здесь: в этом окне как раз пытались дописать вторую трату строкой.
    // Кнопка «Исправить сумму» из карточки здесь не работает — вместо неё свои кнопки.
    document.getElementById('splitOthers').innerHTML = similarDraftsHtml(splitDraft) +
        (amountDoubtHtml(splitDraft) + currencyDoubtHtml(splitDraft)).replace(/<button[^>]*data-action="edit-amount"[^>]*>.*?<\/button>/g, '')
        + splitAmountPicksHtml(splitDraft);
    // Откуда списываем: свой подотчёт первым и назван прямо, кассы — ниже
    const ownAcc = FinUtils.refs.accounts.find(a => a.department_id === splitDraft.department_id
        && a.kind === 'custodial' && a.currency_code === splitDraft.currency && a.is_active);
    document.getElementById('splitSource').innerHTML =
        `<option value="">${ownAcc ? e(ownAcc.name) + ' — ' + t('fin_split_own_account') : t('fin_split_dept_own')}</option>` +
        FinUtils.accountOptions(splitDraft.source_account_id,
                                a => a.currency_code === splitDraft.currency
                                     && a.account_id !== ownAcc?.account_id);
    setSplitByShares(false);
    // Стартуем с одной строки на всю сумму: самый частый случай — просто
    // поправить статью, а не делить.
    document.getElementById('splitRows').innerHTML =
        splitRowHtml(splitDraft.amount, splitDraft.category_id || null, null,
                     isAccountsChatExpense(splitDraft) ? splitDraft.target_department_id : null);
    document.getElementById('splitNote').value = splitDraft.note || '';
    renderRemainder();
    document.querySelectorAll('#splitRows [data-split-row]').forEach(syncRowState);
    document.querySelectorAll('#splitRows [data-split-row]').forEach(maybeSuggestSplitObject);
    document.querySelectorAll('#splitRows [data-split-row]').forEach(syncSplitPayrollField);
    document.getElementById('splitRows').dataset.currency = splitDraft.currency || 'INR';
    delete document.getElementById('splitRows').dataset.guessId;
    FinUtils.refreshCategoryHints(document.getElementById('splitRows'));
    document.getElementById('splitModal').showModal();
    suggestSplitCategory(splitDraft);
}

// Статья не выбрана в чате — подсказываем по словам заявки (925); если человек
// уже успел выбрать сам, не трогаем
async function suggestSplitCategory(draft) {
    const g = await FinUtils.guessCategory(guessText(draft), draft.department_id);
    const sel = document.querySelector('#splitRows [data-split-row] [data-split-cat]');
    if (!g || !sel || splitDraft !== draft) return;
    FinUtils.offerCategory(document.getElementById('splitRows'), g, sel);
}

async function submitSplit(ev) {
    ev.preventDefault();
    // Сумму поставил человек — переспрашивать «верна ли сумма» незачем
    if (!splitTotalChanged() && !confirmDraftAmount(splitDraft)) return;
    if (!confirmCurrency(splitDraft)) return;
    if (!confirmSimilar(splitDraft)) return;
    const noName = [...document.querySelectorAll('[data-split-row]')].find(r => rowIsDebt(r) && !r.querySelector('[data-split-debtor-id]').value);
    if (noName) {
        Layout.showNotification('Выберите из списка, кто должен вернуть деньги', 'error');
        noName.querySelector('[data-split-person]').focus();
        return;
    }
    // Завод/Стройка с «уже потрачено» — ещё раз спрашиваем перед проведением
    const debtSpent = [...document.querySelectorAll('[data-split-row]')]
        .map(r => r.querySelector('[data-split-as-expense]').checked && debtDeptName(r.querySelector('[data-split-dept]').value))
        .filter(Boolean);
    for (const name of new Set(debtSpent)) {
        if (!confirm(`Провести как расход «${name}»?\n\nДолг ${debtGen(name)} перед ШРСК на эту сумму НЕ появится.`)) return;
    }
    if (!await FinUtils.checkFutureObject([...document.querySelectorAll('[data-split-row]:not(.split-loan) [data-split-object]')], draftDay(splitDraft))) return;
    const rows = [...document.querySelectorAll('[data-split-row]')].map(r => {
        if (rowIsDebt(r)) return {
            amount: Number(r.querySelector('[data-split-amount]').value),
            debtor_id: r.querySelector('[data-split-debtor-id]').value
        };
        const dept = r.querySelector('[data-split-dept]').value || null;
        return {
            amount: Number(r.querySelector('[data-split-amount]').value),
            category_id: r.querySelector('[data-split-cat]').value,
            object_id: r.querySelector('[data-split-object]').value || null,
            department_id: dept,
            as_expense: dept ? r.querySelector('[data-split-as-expense]').checked : null,
            payroll_position_id: r.querySelector('[data-split-payroll]').value || null,
            period: laborPeriod(r.querySelector('[data-split-month]'))
        };
    });
    const draftId = document.getElementById('splitDraftId').value;
    let note = document.getElementById('splitNote').value;
    // Новая сумма заявки: сначала исправляем её (806 — старая сумма в amount_original),
    // и отметку «сумма исправлена: … → …» переносим в пояснение — иначе p_note её затрёт
    if (splitTotalChanged()) {
        const { data: sa, error: se } = await Layout.db.rpc('tg_set_draft_amount', { p_id: draftId, p_amount: splitTotal() });
        if (se) { Layout.handleError(se, 'Исправить сумму'); return; }
        if (!sa?.ok) { Layout.showNotification(sa?.error || t('error'), 'error'); return; }
        const { data: fresh } = await Layout.db.from('tg_drafts').select('amount, amount_original, note').eq('id', draftId);
        if (fresh?.[0]) {
            Object.assign(splitDraft, fresh[0]);
            const mark = (fresh[0].note || '').match(/сумма исправлена: [^·]*/)?.[0]?.trim();
            note = [note.replace(/( · )?сумма исправлена: [^·]*/g, '').trim(), mark].filter(Boolean).join(' · ');
            document.getElementById('splitNote').value = note;
        }
    }
    const { data, error } = await Layout.db.rpc('tg_post_draft', {
        p_id: draftId,
        p_rows: rows,
        p_source_account: document.getElementById('splitSource').value || null,
        p_note: note
    });
    if (error) { Layout.handleError(error, t('fin_post_draft')); return; }
    if (data?.ok) {
        document.getElementById('splitModal').close();
        Layout.showNotification(t('fin_saved'), 'success');
        await loadList();
    } else Layout.showNotification(data?.error || t('error'), 'error');
}

// ==================== УТОЧНЕНИЕ ВЫДАЧИ (замечание ВГ, 01.08.2026) ====================
// Бот угадывает получателя по тексту сообщения и ошибается. Раньше при ошибке
// заявку оставалось только отклонить и просить переписать; теперь получателя и
// счёт-источник правит казначей. Сумма и текст заявки неприкосновенны.
//
// «Уже потрачено» — несколько строк (ВГ, сен 2026): выдача на руки могла
// разойтись сразу по нескольким статьям/ретритам (закупка на стыке двух
// ретритов) — та же механика, что в «Разбить» (openSplit), но без выбора
// департамента в строке: получатель уже зафиксирован в refineTarget.
let refineDraft = null;

// «Никому — потратил сам» (ВГ, 14.10.2026): получатель в тексте указан по ошибке,
// деньги никуда не передавались — заявка проводится расходом автора на ретрит/статью
const REFINE_SELF = 'self';

function refineIsSelf() {
    return document.getElementById('refineTarget').value === REFINE_SELF;
}

// За кем в итоге числится расход: получатель или сам автор заявки
function refineCostDept() {
    return refineIsSelf() ? refineDraft?.department_id : document.getElementById('refineTarget').value;
}

function refineTargetIsCafe() {
    return isCafeDept(refineCostDept());
}

// Держатель получателя — прямо в окне уточнения (ВГ, 15.10.2026): раньше выбор
// всплывал только после «Сохранить» → «Провести», и его не находили.
// Выбран держатель — «Сохранить» сразу проводит; «выберу потом» — только сохраняет.
let refineHolders = [];

async function loadRefineHolders() {
    const deptId = refineIsSelf() ? null : document.getElementById('refineTarget').value;
    refineHolders = (deptId && await loadHolders(deptId)) || [];
    // ответ мог прийти, когда получателя уже сменили
    if (deptId !== (refineIsSelf() ? null : document.getElementById('refineTarget').value)) return;
    document.getElementById('refineHolder').innerHTML = `<option value="">— выберу потом</option>` +
        refineHolders.map(h => `<option value="${h.vaishnava_id}">${e(holderName(h))}</option>`).join('') +
        (isFloatDept(deptId) ? `<option value="${FLOAT_PICK}" ${FLOAT_WORDS.test(refineDraft?.raw_text || '') ? 'selected' : ''}>Выдано на сдачу (${deptId === CAFE_DEPT_ID ? 'касса 2 этажа, ' : ''}ни на кого)</option>` : '');
    syncRefineSpent();
}

// «Уже потрачено» держателя не получает: приход и расход гасятся
function refineHolderShown() {
    const deptId = refineIsSelf() ? null : document.getElementById('refineTarget').value;
    return (refineHolders.length > 1 || (refineHolders.length && isFloatDept(deptId))) && !document.getElementById('refineSpent').checked;
}

// Подсказка статьи по тексту заявки («выдано Уше 1600₹ зп» → Оплата труда).
// Порядок важен: первое совпавшее правило побеждает. Ошибку казначей поправит
// в списке, задача — не заставлять его каждый раз выбирать с нуля.
const CATEGORY_GUESS_RULES = [
    [/зп|зарплат|оплат[аы] труда|жаловань|оклад/, 'dept_labor'],
    [/лектор|лекци/, 'lecture_fee'],
    // Стаканчик, в котором продаётся десерт/мусс, и коробочки — упаковка.
    // Голое «стаканчики» — одноразовая посуда как самое частое; в Гест-хаусе
    // это бывают металлические (инвентарь), казначей поправит (ВГ, сен 2026)
    [/стакан[^.]*(десерт|мусс|сладост)|(десерт|мусс)[^.]*стакан|коробоч/, 'packaging'],
    [/стакан|одноразов/, 'disposable_tableware'],
    [/аренд/, 'dept_rent'],
    [/такси/, 'taxi'],
    [/бензин|топлив|дизел/, 'fuel'],
    [/билет/, 'tickets'],
    [/виз[аыу]/, 'visa'],
    [/доставк/, 'delivery'],
    [/ремонт|цемент|стройматериал/, 'dept_repair'],
    [/краск|кист|пл[её]нк|канцеляр/, 'dept_supplies'],
    [/электричеств|(^|[^а-яё])(вода|воду|газ)([^а-яё]|$)/, 'dept_utilities'],
    // Названия продуктов — «Продукты» (ВГ, 21.09.2026: «киноа» — это продукты).
    // Слово ищем с начала, чтобы «мука» не находилась в «Мукунда», а «рис» в «рискнули».
    [/(?<![а-яё])(?:продукт|овощ|фрукт|молок|молоч|круп|бакале|киноа|рис(?![а-яё])|мук[аиуе](?![а-яё])|сахар|соль|специ|орех|изюм|чай(?![а-яё])|кофе|дахи|пюре|творог|панир|сыр(?![а-яё])|сливк|сгущ|банан|манго|яблок|ананас|лимон|шпинат|картоф|помидор|томат|огурц|морков|св[её]кл|капуст|баклажан|горох|нут(?![а-яё])|чечевиц|фасол|м[её]д(?![а-яё])|агар|крахмал|ваниль|какао|кокос|финик|чиа|хмель|каркад|сок(?![а-яё])|соки)/, 'dept_food'],
    [/гирлянд/, 'garlands_flowers'],
    [/цвет[ыоа]/, 'flowers'],
    [/уборк/, 'dept_household'],
    [/удобрен/, 'fertilizers'],
    [/семен|семена|семян/, 'seeds'],
    [/хозтовар|расходник/, 'dept_household'],
    [/прасад/, 'prasad']
];

// Словарь статей в базе (925) точнее старых правил ниже; старые остаются для
// оплаты труда и гонораров (им нужна ведомость и «Кафе → за ретрит»)
const SPECIAL_GUESS = ['dept_labor', 'retreat_fee', 'lecture_fee'];
async function suggestRefineCategory(draft) {
    const sel = document.querySelector('#refineRows [data-refine-row] [data-refine-cat]');
    if (!sel) return;
    const before = sel.value;
    const code = FinUtils.refs.categories.find(c => c.id === before)?.code;
    if (SPECIAL_GUESS.includes(code)) return;
    const g = await FinUtils.guessCategory(guessText(draft), refineCostDept());
    if (!g || refineDraft !== draft || sel.value !== before) return;
    FinUtils.offerCategory(document.getElementById('refineRows'), g, sel);
}

// Кафе платит людям за конкретный ретрит, а не оклад: там «зп» — это
// «Гонорар за ретрит», а не «Оплата труда» (решение ВГ, 21.09.2026)
function guessCategoryId(text, forCafe) {
    const low = (text || '').toLowerCase();
    const rule = CATEGORY_GUESS_RULES.find(([re]) => re.test(low));
    if (!rule) return null;
    const code = forCafe && rule[1] === 'dept_labor' ? 'retreat_fee' : rule[1];
    return FinUtils.refs.categories.find(c => c.is_active && c.direction === 'out' && c.code === code)?.id || null;
}

// Позиция ведомости: имя из текста заявки ищем среди сотрудников получателя.
// Подставляем только однозначное совпадение — двойников не угадываем.
function guessPayrollPositionId(text, list) {
    // «…, заказчик Сундарарупа пр.» — это тот, кто заказал покупку, а не получатель
    // оплаты: всё после слова «заказчик» в поиске имени не участвует (ВГ, 21.09.2026)
    const src = (text || '').toLowerCase().replace(/заказчик.*$/s, ' ');
    // Слова про деньги и общие «духовные» слова именем не считаются: иначе «рупий»
    // совпадало с «рупа» из «Сундара рупа дас», а «дас» — с любым «дас»
    const stop = /^(дас|даса|даси|деви|прабху|матаджи|рупи.*|руб.*|долл.*|евро)$/;
    const tokens = str => str.split(/[^а-яёa-z]+/).filter(w => w.length >= 3 && !stop.test(w));
    const common = (x, y) => { let i = 0; while (i < x.length && i < y.length && x[i] === y[i]) i++; return i; };
    const words = tokens(src);
    // длинное имя — совпадение минимум в 5 букв (падежи: Сундара/Сундару);
    // короткое («Уша») — слово той же длины и не короче на одну букву (Уша/Уше/Ушу),
    // чтобы «ушки» не принимались за Ушу
    const hits = list.filter(p => tokens((p.employee_name || '').toLowerCase())
        .some(n => words.some(w => n.length >= 5
            ? common(n, w) >= 5
            : w.length <= n.length && common(n, w) >= n.length - 1)));
    return hits.length === 1 ? hits[0].id : null;
}

// Нет слов-подсказок, но имя из заявки есть в ведомости получателя — это
// оплата труда (ВГ, сен 2026). Незнакомого человека не трогаем: казначей сам
// заведёт его в ведомость или проведёт как гонорар.
async function guessLaborByPayroll(row) {
    if (!row || !refineDraft) return;
    const catSel = row.querySelector('[data-refine-cat]');
    if (catSel.value || orderFields(refineDraft.raw_text)) return;   // в заказе куратора имя — это заказчик
    const list = await getPayrollPositions(refineCostDept());
    if (!guessPayrollPositionId(refineDraft.raw_text, list)) return;
    const labor = FinUtils.refs.categories.find(c => c.is_active && c.direction === 'out' && c.code === 'dept_labor');
    if (!labor) return;
    catSel.value = labor.id;
    await syncRefinePayrollField(row);
}

function refineRowHtml(amount, categoryId, objectId) {
    return `<div class="flex flex-wrap items-center gap-2" data-refine-row data-object-auto="1">
        <input type="number" class="input input-bordered input-sm w-24 shrink-0 font-mono" step="0.01" min="0.01"
               value="${amount ?? ''}" data-refine-amount>
        <select class="select select-bordered select-sm flex-1 min-w-0" data-refine-cat><option value="">—</option>${outCategoryOptions(categoryId)}</select>
        <select class="select select-bordered select-sm flex-1 min-w-0" data-refine-object>${FinUtils.objectOptions(objectId)}</select>
        <select class="select select-bordered select-sm flex-1 min-w-0 hidden" data-refine-payroll
                title="${t('fin_payroll_link_title')}"><option value="">${t('fin_payroll_link_none')}</option></select>
        <select class="select select-bordered select-sm flex-1 min-w-0 hidden" data-refine-month
                title="За какой месяц оплата труда"></select>
        <button type="button" class="btn btn-ghost btn-sm shrink-0 text-error" data-refine-remove aria-label="${t('delete')}">✕</button>
        <div class="basis-full text-xs bg-amber-50 border border-amber-300 text-amber-900 rounded px-2 py-1 hidden" data-retreat-note></div>
    </div>`;
}

function refineRows() {
    return [...document.querySelectorAll('#refineRows [data-refine-row]')];
}

// Строка «Оплата труда» — подгружаем позиции ведомости департамента-получателя
// (refineTarget уже зафиксирован для всех строк сразу, в отличие от «Разбить»)
async function syncRefinePayrollField(row) {
    const sel = row.querySelector('[data-refine-payroll]');
    const catId = row.querySelector('[data-refine-cat]').value;
    const show = isLaborCategory(catId);
    sel.classList.toggle('hidden', !show);
    if (show) {
        const list = await getPayrollPositions(refineCostDept());
        const chosen = sel.value || guessPayrollPositionId(refineDraft?.raw_text, list);
        sel.innerHTML = payrollOptionsHtml(list, chosen);
    }
    // месяц нужен только когда «уже потрачено» — иначе строки не проводятся
    const monthShown = show && document.getElementById('refineSpent').checked;
    await syncLaborMonthField(row.querySelector('[data-refine-month]'), monthShown, sel, refineDraft);
}

function syncAllRefinePayrollFields() {
    refineRows().forEach(syncRefinePayrollField);
}

// Сумма строк обязана сойтись с суммой заявки — иначе кнопка «Сохранить»
// заблокирована (та же логика, что в renderRemainder для «Разбить»)
function renderRefineRemainder() {
    const box = document.getElementById('refineRemainder');
    if (!refineDraft) return;
    const sum = refineRows().reduce((s, r) => s + (Number(r.querySelector('[data-refine-amount]').value) || 0), 0);
    const left = Math.round((Number(refineDraft.amount) - sum) * 100) / 100;
    const ok = left === 0;
    box.className = `text-xs ${ok ? 'text-success' : 'text-error'}`;
    box.textContent = ok ? t('fin_split_ok') : `${t('fin_split_left')}: ${FinUtils.fmtMoney(left, refineDraft.currency)}`;
    document.getElementById('refineSubmit').disabled = document.getElementById('refineSpent').checked && !ok;
}

// Ретрит подсказываем по дате заявки для каждой строки отдельно — только когда
// деньги выданы кафе и отмечены как уже потраченные
async function maybeSuggestRefineObject(row) {
    if (!row || !refineDraft) return;
    if (!document.getElementById('refineSpent').checked) { hideRetreatNote(row); return; }
    if (await suggestRetreatByWord(row, refineDraft, '[data-refine-object]')) return;
    if (row.dataset.objectAuto === '0' || !refineTargetIsCafe()) return;
    const dateStr = (refineDraft.created_at || '').slice(0, 10);
    const objId = await FinUtils.nearestRetreatObject(dateStr);
    if (objId) FinUtils.setObjectValue(row.querySelector('[data-refine-object]'), objId);
}

function suggestAllRefineRows() {
    refineRows().forEach(maybeSuggestRefineObject);
}

function openRefine(id) {
    refineDraft = chatDrafts.find(d => d.id === id);
    if (!refineDraft) return;
    document.getElementById('refineDraftId').value = id;
    document.getElementById('refineInfo').textContent =
        `${FinUtils.fmtMoney(refineDraft.amount, refineDraft.currency)} · ${refineDraft.raw_text || ''}`;
    // Казначей пишет «выдал …» в чате департамента — это выдача САМОМУ этому департаменту
    // (бот ставит получателем департамент чата), поэтому его оставляем в списке.
    // У департаментов получатель себя исключён (ВГ, 21.09.2026).
    const selfTarget = refineDraft.target_department_id === refineDraft.department_id;
    document.getElementById('refineTarget').innerHTML =
        `<option value="">—</option>` +
        `<option value="${REFINE_SELF}">${Layout.translations?.['fin_refine_self_spent'] ? t('fin_refine_self_spent') : 'Никому — потратил сам'}</option>` +
        departments
            .filter(d => selfTarget || d.id !== refineDraft.department_id)
            .map(d => `<option value="${d.id}" ${d.id === refineDraft.target_department_id ? 'selected' : ''}>${e(d.name)}</option>`)
            .join('');
    // счета только в валюте заявки: иначе сервер откажет уже после нажатия.
    // Пустая опция = подотчёт департамента-заявителя; называем его прямо,
    // чтобы казначей не выбирал кассу вслепую (просьба ВГ 03.08.2026).
    const ownAcc = FinUtils.refs.accounts.find(a => a.department_id === refineDraft.department_id
        && a.kind === 'custodial' && a.currency_code === refineDraft.currency && a.is_active);
    document.getElementById('refineSource').innerHTML =
        `<option value="">${ownAcc ? e(ownAcc.name) + ' — ' + t('fin_split_own_account') : t('fin_split_dept_own')}</option>` +
        // «на сдачу» / «размен» — сразу касса ДДС отдела-отправителя, а не его подотчёт (ВГ, 19.11)
        FinUtils.accountOptions(refineDraft.source_account_id || floatCashbox(refineDraft)?.account_id,
                                a => a.currency_code === refineDraft.currency
                                     && a.account_id !== ownAcc?.account_id);
    // Стартуем с одной строки на всю сумму — самый частый случай, дробят редко
    document.getElementById('refineRows').innerHTML = refineRowHtml(refineDraft.amount, guessCategoryId(guessText(refineDraft), refineTargetIsCafe()), null);
    // заказ куратора уже оплачен — «уже потрачено» сразу; Завод и Стройка — долг, без галочки
    document.getElementById('refineSpent').checked = !!orderFields(refineDraft.raw_text) && !debtDeptName(refineDraft.target_department_id);
    document.getElementById('refineNote').value = refineDraft.note || '';
    refineHolders = [];
    loadRefineHolders();
    syncRefineSpent();
    renderRefineRemainder();
    suggestAllRefineRows();
    syncAllRefinePayrollFields();
    refineRows().forEach(guessLaborByPayroll);
    document.getElementById('refineRows').dataset.currency = refineDraft.currency || 'INR';
    delete document.getElementById('refineRows').dataset.guessId;
    FinUtils.refreshCategoryHints(document.getElementById('refineRows'));
    document.getElementById('refineModal').showModal();
    suggestRefineCategory(refineDraft);
}

// Завод и Стройка — отдельные хозяйства: всё, что ШРСК за них платит, — их долг
// перед ШРСК, а не расход. «Уже потрачено» этот долг гасит, поэтому сначала
// предупреждаем, а перед проведением ещё раз спрашиваем (ВГ, 20.11.2026)
const DEBT_DEPT_NAMES = ['Завод', 'Стройка'];
function debtDeptName(deptId) {
    const d = departments.find(x => x.id === deptId);
    return d && DEBT_DEPT_NAMES.includes(d.name) ? d.name : null;
}
function warnDebtDeptSpent(name) {
    return confirm(`⚠ ${name} — отдельное хозяйство. То, что ШРСК платит за ${name === 'Завод' ? 'завод' : 'стройку'}, — `
        + `долг ${name === 'Завод' ? 'завода' : 'стройки'} перед ШРСК.\n\n`
        + `Без галочки деньги останутся на счёте «${name}» как долг. С галочкой «Уже потрачено» `
        + `долг пропадёт — будто ${name === 'Завод' ? 'завод' : 'стройка'} потратил${name === 'Завод' ? '' : 'а'} свои деньги.\n\n`
        + `Всё равно отметить «Уже потрачено»?`);
}
// Галочку ставят или меняют получателя при стоящей галочке — предупреждение;
// «Отмена» снимает галочку
function checkDebtDeptSpent() {
    const box = document.getElementById('refineSpent');
    const name = !refineIsSelf() && box.checked && debtDeptName(document.getElementById('refineTarget').value);
    if (name && !warnDebtDeptSpent(name)) {
        box.checked = false;
        syncRefineSpent();
    }
}

// «Уже потрачено» — деньги ушли из рук в руки и тут же были израсходованы:
// нужны статья и, если это трата события, ретрит — в каждой строке.
function syncRefineSpent() {
    // «потратил сам» без строк провести нечего — галочка обязательна
    const spentBox = document.getElementById('refineSpent');
    if (refineIsSelf()) spentBox.checked = true;
    spentBox.disabled = refineIsSelf();
    const spent = spentBox.checked;
    document.getElementById('refineSpentFields').classList.toggle('hidden', !spent);
    refineRows().forEach(r => { r.querySelector('[data-refine-cat]').required = spent; });
    document.getElementById('refineHolderWrap').classList.toggle('hidden', !refineHolderShown());
    const posting = spent || (refineHolderShown() && document.getElementById('refineHolder').value);
    document.getElementById('refineSubmit').textContent = posting ? t('fin_post_draft') : t('save');
    renderRefineRemainder();
}

async function submitRefine(ev) {
    ev.preventDefault();
    const id = document.getElementById('refineDraftId').value;
    const spent = document.getElementById('refineSpent').checked;
    if ((spent || (refineHolderShown() && document.getElementById('refineHolder').value))
        && !(confirmDraftAmount(refineDraft) && confirmCurrency(refineDraft))) return;
    const debtName = spent && !refineIsSelf() && debtDeptName(document.getElementById('refineTarget').value);
    if (debtName && !confirm(`Провести ${FinUtils.fmtMoney(refineDraft.amount, refineDraft.currency)} как расход «${debtName}»?\n\n`
        + `Долг ${debtName === 'Завод' ? 'завода' : 'стройки'} перед ШРСК на эту сумму НЕ появится.`)) return;

    if (spent && !await FinUtils.checkFutureObject(refineRows().map(r => r.querySelector('[data-refine-object]')), draftDay(refineDraft))) return;

    const self = refineIsSelf();
    const { data, error } = await Layout.db.rpc('tg_refine_draft', {
        p_id: id,
        p_target_department: self ? null : (document.getElementById('refineTarget').value || null),
        p_source_account: document.getElementById('refineSource').value || null,
        p_note: document.getElementById('refineNote').value,
        p_self_spent: self
    });
    if (error) { Layout.handleError(error, t('fin_refine')); return; }
    if (!data?.ok) { Layout.showNotification(data?.error || t('error'), 'error'); return; }

    // Держатель выбран — проводим сразу, без второго окна
    const holder = refineHolderShown() && document.getElementById('refineHolder').value;
    if (!spent && holder) {
        if (await callPostDraft(id, holder, !document.getElementById('refineSource').value)) document.getElementById('refineModal').close();
        else await loadList();   // уточнение сохранилось, проведение — нет
        return;
    }

    // Без галочки уточнение только сохраняется — проводит казначей отдельно,
    // посмотрев на исправленную карточку.
    if (spent) {
        const rows = refineRows().map(r => ({
            amount: Number(r.querySelector('[data-refine-amount]').value),
            category_id: r.querySelector('[data-refine-cat]').value,
            object_id: r.querySelector('[data-refine-object]').value || null,
            payroll_position_id: r.querySelector('[data-refine-payroll]').value || null,
            period: laborPeriod(r.querySelector('[data-refine-month]'))
        }));
        const res = await Layout.db.rpc('tg_post_draft', { p_id: id, p_rows: rows });
        if (res.error) { Layout.handleError(res.error, t('fin_post_draft')); return; }
        if (!res.data?.ok) { Layout.showNotification(res.data?.error || t('error'), 'error'); return; }
    }

    document.getElementById('refineModal').close();
    if (spent) {
        Layout.showNotification(t('fin_saved'), 'success');
    } else {
        // Сохранили только получателя/счёт — деньги не проведены, заявка осталась в списке.
        // Зелёное «Сохранено» тут вводило в заблуждение (ВГ, 21.09.2026): казалось, что
        // выдача проведена. Запасной текст — пока перевод не заведён в базе.
        const msg = Layout.translations?.['fin_refine_saved_pending']
            ? t('fin_refine_saved_pending')
            : '⚠️ Уточнение сохранено, но деньги ещё НЕ проведены — нажмите «Провести» в строке заявки';
        Layout.showNotification(msg, 'warning');
    }
    await loadList();
}

async function dismissDraft(id) {
    // Автор заявки увидит отказ в своём чате, поэтому спрашиваем причину: без неё
    // человек не поймёт, переписать заявку или деньги уже учли иначе.
    // Запасной текст на случай, если кэш переводов ещё не обновился.
    const label = Layout.translations?.['fin_dismiss_reason_prompt']
        ? t('fin_dismiss_reason_prompt')
        : 'Причина отказа (необязательно) — её увидит автор в чате';
    const reason = prompt(label);
    if (reason === null) return;   // передумал

    const { data, error } = await Layout.db.rpc('tg_dismiss_draft', { p_id: id, p_reason: reason || null });
    if (error) { Layout.handleError(error, t('fin_dismiss_draft')); return; }
    if (data?.ok) await loadList();
}

// ==================== INIT ====================
async function init() {
    await Layout.init({ module: 'finance', menuId: 'fin_inbox', itemId: 'fin_inbox' });
    await FinUtils.loadRefs();

    const { data: depts } = await Layout.db.from('fin_v_departments').select('id, name, code').order('name');
    departments = depts || [];
    const { data: fd } = await Layout.db.from('fin_departments').select('id').eq('change_float', true);
    floatDeptIds = new Set((fd || []).map(d => d.id));

    document.querySelectorAll('[data-tab]').forEach(tab =>
        tab.addEventListener('click', () => {
            document.querySelectorAll('[data-tab]').forEach(x => x.classList.remove('tab-active'));
            tab.classList.add('tab-active');
            currentTab = tab.dataset.tab;
            loadList();
        }));

    document.getElementById('disputeForm').addEventListener('submit', submitDispute);
    document.getElementById('splitForm').addEventListener('submit', submitSplit);
    document.getElementById('refineForm').addEventListener('submit', submitRefine);
    document.getElementById('amountForm').addEventListener('submit', submitAmountEdit);
    document.getElementById('refineSpent').addEventListener('change', syncRefineSpent);
    document.getElementById('refineSpent').addEventListener('change', checkDebtDeptSpent);
    document.getElementById('refineSpent').addEventListener('change', suggestAllRefineRows);
    document.getElementById('refineSpent').addEventListener('change', syncAllRefinePayrollFields);
    document.getElementById('refineTarget').addEventListener('change', syncRefineSpent);
    document.getElementById('refineTarget').addEventListener('change', checkDebtDeptSpent);
    document.getElementById('refineTarget').addEventListener('change', loadRefineHolders);
    document.getElementById('refineHolder').addEventListener('change', syncRefineSpent);
    document.getElementById('refineTarget').addEventListener('change', suggestAllRefineRows);
    document.getElementById('refineTarget').addEventListener('change', syncAllRefinePayrollFields);
    document.getElementById('refineTarget').addEventListener('change', () => refineRows().forEach(guessLaborByPayroll));
    document.getElementById('refineAddRow').addEventListener('click', () => {
        const spent = document.getElementById('refineSpent').checked;
        const prevCat = document.querySelector('#refineRows [data-refine-row]:last-child [data-refine-cat]')?.value || null;
        document.getElementById('refineRows').insertAdjacentHTML('beforeend', refineRowHtml(null, prevCat, null));
        const row = document.querySelector('#refineRows [data-refine-row]:last-child');
        row.querySelector('[data-refine-cat]').required = spent;
        renderRefineRemainder();
        maybeSuggestRefineObject(row);
        syncRefinePayrollField(row);
    });
    document.getElementById('refineRows').addEventListener('input', renderRefineRemainder);
    document.getElementById('refineRows').addEventListener('change', ev => {
        const row = ev.target.closest('[data-refine-row]');
        if (!row) return;
        if (ev.target.matches('[data-refine-object]')) { row.dataset.objectAuto = '0'; hideRetreatNote(row); }
        else if (ev.target.matches('[data-refine-cat]')) syncRefinePayrollField(row);
        else if (ev.target.matches('[data-refine-payroll]')) syncRefinePayrollField(row);
        else if (ev.target.matches('[data-refine-month]')) ev.target.dataset.touched = '1';
    });
    document.getElementById('refineRows').addEventListener('click', ev => {
        const rm = ev.target.closest('[data-refine-remove]');
        if (!rm) return;
        // последнюю строку не удаляем: пустой список нечего проводить
        if (refineRows().length > 1) rm.closest('[data-refine-row]').remove();
        renderRefineRemainder();
    });
    document.getElementById('splitEven').addEventListener('click', splitEvenly);
    document.getElementById('splitShares').addEventListener('click', () => {
        setSplitByShares(!splitByShares);
        renderRemainder();
    });
    document.getElementById('splitAddRow').addEventListener('click', () => {
        // Новая строка наследует статью последней: разбивка — это одна трата,
        // и статья у неё почти всегда общая (ВГ, 21.09.2026). Раньше подставлялась
        // первая в списке («Аренда»). Поменять статью в строке по-прежнему можно.
        const prevCat = document.querySelector('#splitRows [data-split-row]:last-child [data-split-cat]')?.value || null;
        document.getElementById('splitRows').insertAdjacentHTML('beforeend', splitRowHtml(null, prevCat));
        renderRemainder();
        const row = document.querySelector('#splitRows [data-split-row]:last-child');
        maybeSuggestSplitObject(row);
        syncSplitPayrollField(row);
    });
    document.getElementById('splitRows').addEventListener('input', ev => {
        if (ev.target.matches('[data-split-amount]')) setSplitByShares(false);
        renderRemainder();
    });
    // Новая сумма заявки: одна строка идёт следом, несколько — делят сами
    document.getElementById('splitTotal').addEventListener('input', () => {
        const rows = document.querySelectorAll('[data-split-amount]');
        if (rows.length === 1) rows[0].value = document.getElementById('splitTotal').value;
        renderRemainder();
    });
    ['splitOthers', 'splitRemainder'].forEach(id => document.getElementById(id).addEventListener('click', ev => {
        const set = ev.target.closest('[data-split-set-total]');
        if (set) { setSplitTotal(Number(set.dataset.splitSetTotal)); return; }
        if (ev.target.closest('[data-split-focus-total]')) document.getElementById('splitTotal').select();
    }));
    document.getElementById('splitRows').addEventListener('change', ev => {
        const row = ev.target.closest('[data-split-row]');
        if (!row) return;
        const asExpense = row.querySelector('[data-split-as-expense]');
        const debt = debtDeptName(row.querySelector('[data-split-dept]').value);
        // Завод/Стройка — по умолчанию без «уже потрачено» (их долг); остальным галочка как была
        if (ev.target.matches('[data-split-dept]')) asExpense.checked = !debt;
        else if (ev.target === asExpense && asExpense.checked && debt && !warnDebtDeptSpent(debt)) asExpense.checked = false;
        syncRowState(row);
        if (ev.target.matches('[data-split-object]')) { row.dataset.objectAuto = '0'; hideRetreatNote(row); }
        else if (ev.target.matches('[data-split-dept]')) { maybeSuggestSplitObject(row); syncSplitPayrollField(row); }
        else if (ev.target.matches('[data-split-cat]')) syncSplitPayrollField(row);
        else if (ev.target.matches('[data-split-payroll]')) syncSplitPayrollField(row);
        else if (ev.target.matches('[data-split-month]')) ev.target.dataset.touched = '1';
    });
    document.getElementById('splitRows').addEventListener('click', ev => {
        const rm = ev.target.closest('[data-split-remove]');
        if (!rm) return;
        // последнюю строку не удаляем: пустой список нечего проводить
        if (document.querySelectorAll('[data-split-row]').length > 1) rm.closest('[data-split-row]').remove();
        renderRemainder();
    });
    document.getElementById('reversalForm').addEventListener('submit', submitReversal);
    document.getElementById('holderForm').addEventListener('submit', submitHolderPick);

    document.getElementById('inboxList').addEventListener('click', ev => {
        const att = ev.target.closest('[data-attachment-path]');
        if (att) { FinUtils.openAttachment(att.dataset.attachmentPath); return; }
        const btn = ev.target.closest('[data-action]');
        const receiptCard = ev.target.closest('[data-receipt]');
        if (receiptCard) {
            if (btn) receiptAction(receiptCard.dataset.receipt, btn.dataset.action);
            return;
        }
        // Заявки из чатов — своя карточка (data-draft), без разворота деталей
        const draftCard = ev.target.closest('[data-draft]');
        if (draftCard && btn) {
            const id = draftCard.dataset.draft;
            if (btn.dataset.action === 'post-draft') postDraft(id);
            else if (btn.dataset.action === 'split-draft') openSplit(id);
            else if (btn.dataset.action === 'refine-draft') openRefine(id);
            else if (btn.dataset.action === 'dismiss-draft') dismissDraft(id);
            else if (btn.dataset.action === 'edit-amount') openAmountEdit(id);
            return;
        }
        const card = ev.target.closest('[data-op]');
        if (!card) return;
        const opId = card.dataset.op;
        if (!btn) { toggleDetails(card, opId); return; }
        switch (btn.dataset.action) {
            case 'approve': setApproval(opId, btn.dataset.expected, 'approved'); break;
            case 'repending': setApproval(opId, btn.dataset.expected, 'pending'); break;
            case 'dispute': openDispute(opId); break;
            case 'reverse': openReversal(opId); break;
        }
    });
    // Enter/Space на карточке — разворот (не перехватываем фокус на кнопках)
    document.getElementById('inboxList').addEventListener('keydown', ev => {
        if (ev.key !== 'Enter' && ev.key !== ' ') return;
        if (ev.target.closest('[data-action]')) return;
        const card = ev.target.closest('[data-op]');
        if (card) { ev.preventDefault(); toggleDetails(card, card.dataset.op); }
    });

    // Раньше распознавался только ?tab=disputed, поэтому ссылка ?tab=unposted
    // из сигнальной карточки на главной молча открывала «Не проверено».
    const params = new URLSearchParams(window.location.search);
    const wanted = params.get('tab');
    if (wanted && wanted !== 'pending' && document.querySelector(`[data-tab="${wanted}"]`)) {
        document.querySelector('[data-tab="pending"]').classList.remove('tab-active');
        document.querySelector(`[data-tab="${wanted}"]`).classList.add('tab-active');
        currentTab = wanted;
    }
    await loadList();
}

init();
})();
