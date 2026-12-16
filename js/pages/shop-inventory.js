/**
 * Инвентаризация и списания.
 *
 * Расхождений бывает два десятка, и щёлкать «за чей счёт» на каждом никто не станет —
 * поэтому решение принимается один раз для всей ведомости, а поправить можно точечно.
 * Недостача уходит в списание, излишек приходуется партией без владельца: это найденный
 * товар, и продажа из него долга владельцу не создаёт.
 */
const ShopInventory = (() => {
    const e = str => Layout.escapeHtml(str ?? '');
    const t = key => Layout.t(key);
    const { штук, деньги } = ShopUtils;
    const ПРИЧИНА = код => t('shop_reason_' + код) || код;

    let ведомость = null, строки = [], товары = [], списания = [], общийСчёт = 'us';
    let занято = false;   // сохранение и списание необратимы — второй клик недопустим
    // Инвентаризация по товару (ВГ 06.12, мигр. 868): «Сохранить» в карточке сразу ведёт
    // подсчёт в учёт — остаток исправлен, недостача списана, излишек на полке. Общих
    // «Сохранить / Провести / Удалить» нет. Ошиблись — «Исправить»: уходит разница подсчётов.
    // Набранное до «Сохранить» лежит черновиком на устройстве и переживает перезагрузку (05.12).
    let черновик = {};   // item_id → { f, r, c }: то, что набрано, но ещё не сохранено
    // сохранённые товары, открытые для ввода: 'fix' — «Исправить» (ошибка прошлого подсчёта,
    // в учёт уходит разница подсчётов), 'recount' — «Пересчитать» (новый подсчёт против учёта)
    const режим = new Map();
    const ключЧерновика = () => 'shop_inv_draft_' + ведомость.id;
    function читатьЧерновик() {
        try { черновик = JSON.parse(localStorage.getItem(ключЧерновика()) || '{}') || {}; }
        catch { черновик = {}; }
    }
    function писатьЧерновик() {
        try {
            if (Object.keys(черновик).length) localStorage.setItem(ключЧерновика(), JSON.stringify(черновик));
            else localStorage.removeItem(ключЧерновика());
        } catch { /* память браузера переполнена или закрыта — тогда как раньше, без черновика */ }
    }
    // Новые надписи: пока кэш переводов (сутки) не обновился, t() отдаёт ключ — показываем свой текст
    const ЗАПАС = {
        shop_unsaved_cards: { ru: 'Набрано, но не сохранено: %s — нажмите «Сохранить» в карточке товара. Пока не сохранено, цифры хранятся только на этом устройстве.',
            en: 'Typed but not saved: %s — press “Save” on the item card. Until saved, the numbers are kept only on this device.',
            hi: 'लिखा पर सहेजा नहीं: %s — सामान के कार्ड पर «सहेजें» दबाएँ। सहेजने तक संख्याएँ केवल इसी डिवाइस पर रहती हैं।' },
        shop_fix: { ru: 'Исправить', en: 'Correct', hi: 'सुधारें' },
        shop_clear_input: { ru: 'Очистить', en: 'Clear', hi: 'साफ़ करें' },
        shop_saved_on: { ru: 'Сохранено', en: 'Saved', hi: 'सहेजा गया' },
        shop_fix_reason: { ru: 'почему исправляете', en: 'why correcting', hi: 'सुधार का कारण' },
        shop_minus_reason: { ru: 'откуда минус', en: 'why below zero', hi: 'माइनस क्यों' },
        shop_count_hint: { ru: 'Посчитали товар — нажмите «Сохранить» в его карточке: остаток в учёте сразу станет как посчитано, недостача спишется, излишек встанет на полку. Ошиблись — «Исправить».',
            en: 'Counted an item — press “Save” on its card: stock is corrected at once, shortage written off, surplus added. Made a mistake — “Correct”.',
            hi: 'सामान गिना — उसके कार्ड पर «सहेजें» दबाएँ: स्टॉक तुरंत ठीक होगा, कमी बट्टे खाते में, अधिक शेल्फ पर। गलती हुई — «सुधारें»।' },
        shop_reason_needed: { ru: 'Есть расхождение — напишите причину', en: 'There is a difference — enter a reason', hi: 'अंतर है — कारण लिखें' },
        shop_count_saved: { ru: 'Сохранено в учёт', en: 'Saved to stock', hi: 'स्टॉक में सहेजा गया' },
        shop_recount: { ru: 'Пересчитать', en: 'Recount', hi: 'फिर से गिनें' },
        shop_never_counted: { ru: 'ещё не пересчитывали — пора', en: 'never counted — due', hi: 'अभी तक नहीं गिना — समय है' },
        shop_count_due: { ru: 'пора пересчитать', en: 'recount due', hi: 'फिर से गिनने का समय' },
        shop_days_ago: { ru: 'дн. назад', en: 'days ago', hi: 'दिन पहले' },
        shop_enter_count: { ru: 'Введите, сколько посчитали', en: 'Enter the counted quantity', hi: 'गिनी गई संख्या लिखें' },
        shop_counted_on: { ru: 'Пересчитано', en: 'Counted', hi: 'गिना गया' },
        shop_last_counted: { ru: 'Прошлый пересчёт', en: 'Last count', hi: 'पिछली गिनती' },
        shop_tab_items: { ru: 'Товары', en: 'Items', hi: 'सामान' },
        shop_tab_log: { ru: 'Журнал', en: 'Log', hi: 'लॉग' },
        shop_log_hint: { ru: 'Каждое «Сохранить», «Пересчитать» и «Исправить» по товару: что было в учёте, сколько посчитали и что ушло в учёт.',
            en: 'Every “Save”, “Recount” and “Correct”: what was in stock, what was counted and what went to stock.',
            hi: 'हर «सहेजें», «फिर से गिनें» और «सुधारें»: स्टॉक में क्या था, कितना गिना और स्टॉक में क्या गया।' },
        shop_log_when: { ru: 'Когда', en: 'When', hi: 'कब' },
        shop_log_was: { ru: 'Было', en: 'Was', hi: 'था' },
        shop_log_counted: { ru: 'Посчитано', en: 'Counted', hi: 'गिना' },
        shop_log_who: { ru: 'Кто', en: 'Who', hi: 'किसने' },
        shop_log_correction: { ru: 'исправление', en: 'correction', hi: 'सुधार' },
        shop_log_empty: { ru: 'Пока ни одного подсчёта', en: 'No counts yet', hi: 'अभी तक कोई गिनती नहीं' },
        shop_log_search: { ru: 'Найти товар', en: 'Find item', hi: 'सामान खोजें' },
        shop_log_written_off: { ru: 'списано', en: 'written off', hi: 'बट्टे खाते में' },
        shop_log_to_shelf: { ru: 'на полку', en: 'to shelf', hi: 'शेल्फ पर' },
        shop_log_matched: { ru: 'сошлось', en: 'matched', hi: 'मेल खाया' },
        shop_no_category: { ru: 'Без категории', en: 'No category', hi: 'बिना श्रेणी' },
        shop_nothing_found: { ru: 'Ничего не нашлось — проверьте категорию и поиск', en: 'Nothing found — check the category and search', hi: 'कुछ नहीं मिला — श्रेणी और खोज जाँचें' },
        shop_all_categories: { ru: 'Все категории', en: 'All categories', hi: 'सभी श्रेणियाँ' },
        shop_log_edit: { ru: 'Изменить', en: 'Edit', hi: 'बदलें' },
        shop_log_edit_title: { ru: 'Изменить подсчёт', en: 'Edit count', hi: 'गिनती बदलें' },
        shop_log_edit_hint: { ru: 'Было посчитано %s. Впишите, сколько на самом деле, — в учёт уйдёт только разница между подсчётами.',
            en: 'Counted %s. Enter the real quantity — only the difference between counts goes to stock.',
            hi: '%s गिना गया था। असली संख्या लिखें — स्टॉक में केवल गिनतियों का अंतर जाएगा।' },
    };
    const тз = key => {
        const v = t(key);
        return v !== key ? v : (ЗАПАС[key]?.[Layout.currentLang] || ЗАПАС[key]?.ru || key);
    };
    const $ = s => document.querySelector(s);
    const можно = () => !!window.hasPermission?.('shop_manage');

    async function загрузить() {
        const ответы = await Promise.all([
            Layout.db.from('shop_inventories').select('id, number, inventory_date, status, note, applied_at')
                .order('created_at', { ascending: false }).limit(1),
            Layout.db.from('shop_items').select('id, name_ru, name_en, name_hi, is_active').order('name_ru'),
            Layout.db.from('shop_writeoffs')
                .select('id, created_at, qty, reason, at_whose_cost, compensation, note, shop_items(name_ru, name_en, name_hi)')
                .is('cancelled_at', null).order('created_at', { ascending: false }).limit(15),
        ]);
        if (ShopUtils.ошибка(ответы, t('shop_err_load_inventory'))) return false;

        const [{ data: вед }, { data: тов }, { data: сп }] = ответы;
        товары = тов || [];
        списания = сп || [];
        ведомость = (вед || [])[0]?.status === 'draft' ? вед[0] : null;

        строки = [];
        if (ведомость) {
            const ответ = await Layout.db.from('shop_v_inventory_items')
                .select('*').eq('inventory_id', ведомость.id);
            if (ShopUtils.ошибка(ответ, t('shop_err_load_sheet'))) return false;
            // клетки принта (ВГ 09.12) идут подряд под его заголовком: цвет, потом размер
            const имяСорт = с => с.print_id ? Layout.getName({ name_ru: с.print_ru, name_en: с.print_en, name_hi: с.print_hi }) : Layout.getName(с);
            строки = (ответ.data || []).sort((a, b) =>
                (имяСорт(a) || '').localeCompare(имяСорт(b) || '', 'ru')
                || (a.print_id || '').localeCompare(b.print_id || '')
                || (a.color_order ?? 0) - (b.color_order ?? 0) || (a.size_order ?? 0) - (b.size_order ?? 0));
            читатьЧерновик();
            // товар убрали из ведомости или строку уже сохранили с другого устройства теми же цифрами
            for (const id of Object.keys(черновик)) {
                const стр = строки.find(с => с.item_id === id);
                if (!стр || (!черновик[id].m && совпадает(стр, черновик[id]))) delete черновик[id];
                else if (черновик[id].m && стр.applied_at) режим.set(id, черновик[id].m);
            }
            писатьЧерновик();
        }
        return true;
    }

    const дата = ts => DateUtils.formatShort(new Date(ts));
    const норм = v => (v === null || v === undefined) ? '' : String(v);
    const совпадает = (стр, ч) =>
        (норм(стр.actual_qty) === '' ? '' : String(Number(стр.actual_qty))) === (ч.f === '' ? '' : String(Number(ч.f)))
        && норм(стр.reason).trim() === норм(ч.r).trim()
        && норм(стр.at_whose_cost) === норм(ч.c);

    // Поиск и категория во вкладке «Товары» (ВГ 06.12): выбрали категорию — внутри ищем товар
    let поиск = '', катФильтр = '';
    const БЕЗ_КАТ = '__none';
    const кодКат = с => с.cat_ru || БЕЗ_КАТ;
    const имяКат = с => с.cat_ru ? Layout.getName({ name_ru: с.cat_ru, name_en: с.cat_en, name_hi: с.cat_hi }) : тз('shop_no_category');
    const мелко = v => (v || '').toLowerCase().replace(/ё/g, 'е');
    const подходит = (с, кат, иск) => (!кат || кодКат(с) === кат)
        && (!иск || [с.name_ru, с.name_en, с.name_hi].some(и => мелко(и).includes(иск)));
    const виден = с => подходит(с, катФильтр, поиск);
    function фильтровать() {
        let есть = 0;
        строки.forEach(с => {
            const tr = document.querySelector(`[data-row="${с.item_id}"]`);
            const да = виден(с);
            if (tr) tr.style.display = да ? '' : 'none';
            if (да) есть++;
        });
        document.querySelectorAll('[data-print-head]').forEach(tr => {
            tr.style.display = строки.some(с => с.print_id === tr.dataset.printHead && виден(с)) ? '' : 'none';
        });
        const нет = $('#invNone');
        if (нет) нет.style.display = есть ? 'none' : '';
    }
    // список категорий с числом: товаров (вкладка «Товары») или записей (журнал)
    function вариантыКатегорий(записи = строки, выбрано = катФильтр) {
        const кат = new Map();
        // принт — одна позиция, сколько бы у него ни было клеток
        const принты = new Set();
        let всего = 0;
        записи.forEach(с => {
            if (с.print_id) { if (принты.has(с.print_id)) return; принты.add(с.print_id); }
            всего++;
            const к = кодКат(с);
            if (!кат.has(к)) кат.set(к, { имя: имяКат(с), n: 0 });
            кат.get(к).n++;
        });
        const список = [...кат.entries()].sort((a, b) =>
            (a[0] === БЕЗ_КАТ) - (b[0] === БЕЗ_КАТ) || a[1].имя.localeCompare(b[1].имя, 'ru'));
        if (выбрано && !кат.has(выбрано)) выбрано = '';
        if (записи === строки) катФильтр = выбрано;
        return `<option value="">${тз('shop_all_categories')} (${всего})</option>` + список.map(([к, в]) =>
            `<option value="${e(к)}" ${к === выбрано ? 'selected' : ''}>${e(в.имя)} (${в.n})</option>`).join('');
    }

    function обновитьСчётчик() {
        const n = Object.keys(черновик).length;
        const плашка = $('#invUnsaved');
        if (плашка) {
            плашка.style.display = n ? '' : 'none';
            плашка.textContent = тз('shop_unsaved_cards').replace('%s', n);
        }
        const счёт = $('#invCounted');
        if (счёт) счёт.textContent = t('shop_counted_of')
            .replace('%s', строки.filter(с => с.applied_at).length).replace('%s', строки.length);
    }

    function рисоватьВедомость() {
        const действия = $('#invActions');

        if (!ведомость) {
            $('#invTitle').textContent = t('shop_sheet');
            $('#invMeta').textContent = t('shop_no_draft');
            действия.innerHTML = можно()
                ? `<button class="btn btn-sm" id="startInv" style="background: var(--current-color); color:#fff;">${
                     t('shop_start_inventory')}</button>` : '';
            $('#invBody').innerHTML = `<div class="text-sm opacity-60">${t('shop_inventory_hint')}</div>`;
            return;
        }

        $('#invTitle').textContent = `${t('shop_sheet')} №${ведомость.number}`;
        $('#invMeta').textContent = DateUtils.formatShort(DateUtils.parseDate(ведомость.inventory_date));
        // чужой товар: за чей счёт недостача — общий выбор, поправить можно в карточке
        действия.innerHTML = можно() && строки.some(с => с.has_owner) ? `
            <select class="select select-bordered select-sm" id="bulkCost" title="${t('shop_bulk_title')}">
                <option value="us" ${общийСчёт === 'us' ? 'selected' : ''}>${t('shop_bulk_us')}</option>
                <option value="owner" ${общийСчёт === 'owner' ? 'selected' : ''}>${t('shop_bulk_owner')}</option>
            </select>` : '';

        $('#invBody').innerHTML = `
            ${можно() ? `<div class="alert text-sm py-2 mb-3">${тз('shop_count_hint')}</div>` : ''}
            <div class="flex flex-col sm:flex-row gap-2 mb-3">
                <select class="select select-bordered sm:w-64" id="invCat">${вариантыКатегорий()}</select>
                <input type="search" class="input input-bordered w-full sm:w-80" id="invSearch"
                       placeholder="${e(тз('shop_log_search'))}" value="${e(поиск)}" autocomplete="off">
            </div>
            <div class="text-sm opacity-60 mb-3" id="invCounted"></div>
            <div class="alert alert-warning text-sm py-2 mb-3" id="invUnsaved" style="display:none;"></div>
            <div class="overflow-x-auto" tabindex="0">
                <table class="table table-sm stack" id="invTbl">
                    <thead><tr>
                        <th>${t('shop_item_col')}</th><th class="text-right">${t('shop_in_records')}</th>
                        <th class="text-right">${t('shop_actual')}</th><th class="text-right">${t('shop_difference')}</th>
                        <th>${t('reason')}</th><th>${t('shop_at_whose_cost')}</th><th></th>
                    </tr></thead>
                    <tbody>${строки.map((с, i) => с.print_id ? строкаПринта(с, строки[i - 1]) : рисоватьСтроку(с)).join('')}</tbody>
                </table>
            </div>
            <div class="text-center opacity-60 py-6" id="invNone" style="display:none;">${тз('shop_nothing_found')}</div>`;
        обновитьСчётчик();
        фильтровать();
    }

    // «Карточка» (ВГ 16.12): инвентаризация — сверка; добавить найденный или пришедший товар,
    // посмотреть закупки и продажи — в карточке товара. Закрыли карточку — вернулись сюда.
    const карточка = запрос => `<a class="btn btn-xs btn-outline mt-1 gap-1 font-normal" href="items.html?${запрос}&from=inventory">
        <svg xmlns="http://www.w3.org/2000/svg" class="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M2.25 12.75V12A2.25 2.25 0 0 1 4.5 9.75h15A2.25 2.25 0 0 1 21.75 12v.75m-8.69-6.44-2.12-2.12a1.5 1.5 0 0 0-1.061-.44H4.5A2.25 2.25 0 0 0 2.25 6v12a2.25 2.25 0 0 0 2.25 2.25h15A2.25 2.25 0 0 0 21.75 18V9a2.25 2.25 0 0 0-2.25-2.25h-5.379a1.5 1.5 0 0 1-1.06-.44Z"/></svg>
        ${поЯзыку({ ru: 'Карточка', en: 'Item card', hi: 'कार्ड' })}</a>`;

    // Свежесть пересчёта (ВГ 06.12): до 2 дней — зелёный, до недели — жёлтый,
    // дольше или ни разу — красный «пора пересчитать»
    function свежесть(с) {
        const когда = с.counted_at || с.last_counted_at;
        const плашка = (цвет, текст) =>
            `<span class="inline-block rounded-lg px-2 py-0.5 text-xs font-semibold leading-snug ${цвет}">${текст}</span>`;
        if (!когда) return плашка('bg-error text-error-content', тз('shop_never_counted'));
        const сегодня = new Date(); сегодня.setHours(0, 0, 0, 0);
        const день = new Date(когда); день.setHours(0, 0, 0, 0);
        const дней = Math.round((сегодня - день) / 86400000);
        const цвет = дней <= 2 ? 'bg-success text-success-content' : дней <= 7 ? 'bg-warning text-warning-content'
            : 'bg-error text-error-content';
        return плашка(цвет, `${тз('shop_counted_on')} ${дата(когда)}${
            дней > 0 ? ` · ${дней} ${тз('shop_days_ago')}` : ''}${дней > 7 ? ` · ${тз('shop_count_due')}` : ''}`);
    }

    // заголовок принта над его клетками; сами клетки считаются каждая отдельно
    // Принт в ведомости — одна строка-карточка (ВГ/продавец 10.12): считают сеткой
    // «цвет × размер», как в карточке принта; каждая клетка уходит в учёт отдельно.
    const имяПринта = с => Layout.getName({ name_ru: с.print_ru, name_en: с.print_en, name_hi: с.print_hi });
    function строкаПринта(с, пред) {
        if (пред?.print_id === с.print_id) return '';
        const клетки = строки.filter(x => x.print_id === с.print_id);
        const посчитано = клетки.filter(x => x.applied_at).length;
        const вУчёте = клетки.reduce((s, x) => s + Number(x.current_qty || 0), 0);
        // свежесть принта (продавец 12.12) — по самой давней клетке: одна не считана — «ни разу»
        const даты = клетки.map(x => x.counted_at || x.last_counted_at);
        const давняя = даты.some(д => !д) ? null : даты.sort()[0];
        return `<tr data-print-head="${с.print_id}"><td colspan="7">
            <div class="flex flex-wrap items-center gap-3">
                ${с.print_photo_url ? `<img class="w-32 h-[5.5rem] object-cover rounded-lg" src="${e(ShopUtils.миниатюра(с.print_photo_url, 256, 176))}" alt="" loading="lazy">` : ''}
                <div class="flex-1 min-w-40">
                    <div class="font-semibold">${e(имяПринта(с))}</div>
                    <div class="text-xs opacity-70">${поЯзыку({ ru: `принт · в учёте ${штук(вУчёте)} шт. · посчитано клеток ${посчитано} из ${клетки.length}`,
                        en: `print · ${штук(вУчёте)} in records · counted ${посчитано} of ${клетки.length} cells`,
                        hi: `प्रिंट · रिकॉर्ड में ${штук(вУчёте)} · ${посчитано}/${клетки.length}` })}</div>
                    <div class="mt-1">${свежесть({ counted_at: давняя })}</div>
                </div>
                ${карточка(`print=${encodeURIComponent(с.print_id)}`)}
                ${можно() ? `<button class="btn btn-sm" data-print-count="${с.print_id}" style="background: var(--current-color); color:#fff;">
                    ${поЯзыку({ ru: 'Посчитать сеткой', en: 'Count in grid', hi: 'ग्रिड में गिनें' })}</button>` : ''}
            </div></td></tr>`;
    }
    function перерисоватьПринт(id) {
        const tr = document.querySelector(`[data-print-head="${id}"]`);
        const с = строки.find(x => x.print_id === id);
        if (tr && с) tr.outerHTML = строкаПринта(с, null);
    }

    let сеткаПринта = null;      // { id, клетки: [{стр, color_id, size_id}], цвета, размеры }
    async function открытьСеткуПринта(id) {
        const ответы = await Promise.all([
            Layout.db.from('shop_items').select('id, color_id, size_id').eq('print_id', id),
            Layout.db.from('shop_colors').select('id, name_ru, name_en, name_hi, hex, sort_order').order('sort_order'),
            Layout.db.from('shop_sizes').select('id, code, sort_order').order('sort_order'),
        ]);
        if (ShopUtils.ошибка(ответы, t('shop_err_load_sheet'))) return;
        const [{ data: ит }, { data: цв }, { data: рз }] = ответы;
        const клетки = (ит || []).map(и => ({ ...и, стр: строки.find(с => с.item_id === и.id) })).filter(к => к.стр);
        const цвета = (цв || []).filter(ц => клетки.some(к => к.color_id === ц.id));
        const размеры = (рз || []).filter(р => клетки.some(к => к.size_id === р.id));
        сеткаПринта = { id, клетки };
        const заливка = hex => {
            if (!/^#[0-9a-f]{6}$/i.test(hex || '')) return '';
            const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
            return `background:${hex};color:${(0.299 * r + 0.587 * g + 0.114 * b) < 150 ? '#fff' : '#111'};`;
        };
        $('#ipTitle').textContent = имяПринта(клетки[0].стр);
        $('#ipGrid').innerHTML = `<thead><tr><th></th>${размеры.map(р => `<th class="text-center">${e(р.code)}</th>`).join('')}</tr></thead>
            <tbody>${цвета.map(ц => `<tr><td><span class="color-fill" style="${заливка(ц.hex)}">${e(Layout.getName(ц))}</span></td>${размеры.map(р => {
                const к = клетки.find(x => x.color_id === ц.id && x.size_id === р.id);
                if (!к) return '<td></td>';
                const с = к.стр;
                return `<td class="text-center align-top">
                    <input class="input input-bordered input-sm w-12 text-center nums px-1" inputmode="decimal" data-ip="${с.item_id}"
                        placeholder="${штук(с.current_qty)}" aria-label="${e(Layout.getName(с))}">
                    <div class="text-[11px] mt-0.5 ${Number(с.current_qty) < 0 ? 'text-error font-semibold' : 'opacity-60'}">${поЯзыку({ ru: 'учёт', en: 'rec.', hi: 'रिकॉर्ड' })} ${штук(с.current_qty)}</div>
                    ${с.applied_at ? `<div class="text-[11px] text-success font-semibold">✓ ${штук(с.actual_qty)}</div>` : ''}</td>`;
            }).join('')}</tr>`).join('')}</tbody>`;
        $('#ipReason').value = '';
        $('#ipHint').textContent = поЯзыку({
            ru: 'Впишите, сколько штук каждого цвета и размера на полке. Пустая клетка — не считали. ✓ — уже посчитано в этой ведомости (новая цифра будет пересчётом).',
            en: 'Enter how many of each colour and size are on the shelf. Empty = not counted. ✓ = already counted (a new number recounts).',
            hi: 'हर रंग और साइज़ की गिनती लिखें। खाली = नहीं गिना।' });
        invPrintModal.showModal();
    }

    async function сохранитьСеткуПринта() {
        if (!сеткаПринта || занято) return;
        const причина = $('#ipReason').value.trim();
        const ввод = [...document.querySelectorAll('[data-ip]')].filter(вв => вв.value.trim() !== '')
            .map(вв => ({ стр: строки.find(с => с.item_id === вв.dataset.ip), факт: вв.value.trim().replace(',', '.') }));
        if (!ввод.length) return Layout.showNotification(тз('shop_enter_count'), 'warning');
        // минус в учёте закрывается только с причиной (мигр. 881)
        if (!причина && ввод.some(x => Number(x.стр.current_qty) < 0 && Number(x.факт) !== Number(x.стр.current_qty))) {
            $('#ipReason').focus();
            return Layout.showNotification(тз('shop_minus_reason'), 'warning');
        }
        занято = true;
        $('#ipSave').setAttribute('disabled', 'disabled');
        let сохранено = 0, сРазницей = false;
        try {
            for (const { стр, факт } of ввод) {
                const { data, error } = await Layout.db.rpc('shop_count_item', { payload: {
                    item_id: стр.item_id, actual_qty: факт, reason: причина, recount: !!стр.applied_at,
                    at_whose_cost: стр.has_owner ? общийСчёт : null,
                } });
                if (error) { Layout.handleError(error, `${t('shop_err_save_sheet')}: ${Layout.getName(стр)}`); break; }
                const сейчас = new Date().toISOString();
                Object.assign(стр, { actual_qty: факт, reason: причина || null, counted_at: сейчас,
                    applied_at: стр.applied_at || сейчас, current_qty: data?.остаток ?? стр.current_qty });
                delete черновик[стр.item_id];
                if (Number(data?.разница)) сРазницей = true;
                сохранено++;
            }
        } finally {
            занято = false;
            $('#ipSave').removeAttribute('disabled');
        }
        журнал = null;
        писатьЧерновик();
        перерисоватьПринт(сеткаПринта.id);
        обновитьСчётчик();
        if (сохранено === ввод.length) invPrintModal.close();
        if (сохранено) Layout.showNotification(поЯзыку({ ru: `Посчитано клеток: ${сохранено}`, en: `Cells counted: ${сохранено}`, hi: `गिने गए: ${сохранено}` }), 'success');
        if (сРазницей) обновитьСписания();
    }

    function рисоватьСтроку(с) {
        const ч = черновик[с.item_id];
        const сохранён = !!с.applied_at;
        const правка = сохранён && режим.has(с.item_id);   // открыт «Исправить» или «Пересчитать»
        const исправление = правка && режим.get(с.item_id) === 'fix';
        const заперт = сохранён && !правка;
        const ввод = можно() && !заперт;
        const факт = ч ? (ч.f === '' ? null : ч.f) : с.actual_qty;
        const причина = ч ? ч.r : (правка ? '' : с.reason);
        const счёт = ч ? ч.c : с.at_whose_cost;
        // подсчёт и пересчёт — с учётом; исправление — с прежним подсчётом
        const база = исправление ? с.actual_qty : с.current_qty;
        const разница = заперт || факт === null || факт === '' ? null : Number(факт) - Number(база);
        const класс = разница === null ? '' : разница < 0 ? 'diff-neg' : разница > 0 ? 'diff-pos' : 'opacity-50';
        const кнопки = !можно() ? '' : заперт ? `
                <div class="flex gap-2 w-full">
                    <button class="btn flex-1 desktop:flex-none" data-recount-row="${с.item_id}"
                            style="background: var(--current-color); color:#fff;">${тз('shop_recount')}</button>
                    <button class="btn btn-outline flex-1 desktop:flex-none" data-fix-row="${с.item_id}">${тз('shop_fix')}</button>
                </div>` : `
                <div class="flex gap-2 w-full">
                    <button class="btn flex-1 desktop:flex-none" data-save-row="${с.item_id}"
                            style="background: var(--current-color); color:#fff;">${t('save')}</button>
                    ${ч || правка ? `<button class="btn btn-ghost" data-clear-row="${с.item_id}">${тз('shop_clear_input')}</button>` : ''}
                </div>`;
        return `
        <tr data-row="${с.item_id}" class="${ч ? 'bg-warning/10' : ''}" ${виден(с) ? '' : 'style="display:none;"'}>
            <td class="head" data-label="">
                <div class="flex items-center gap-3">
                    ${с.photo_url
                        ? `<a href="${e(с.photo_url)}" target="_blank" rel="noopener" class="shrink-0">
                               <img src="${e(ShopUtils.миниатюра(с.photo_url, 240))}" alt="" loading="lazy" class="w-24 h-24 rounded-lg object-cover bg-base-200"></a>`
                        : `<span class="shrink-0 w-24 h-24 rounded-lg bg-base-200"></span>`}
                    <div>
                        <div>${e(Layout.getName(с))}
                            ${с.has_owner ? `<span class="badge badge-sm badge-ghost">${t('shop_foreign')}</span>` : ''}</div>
                        <div class="font-normal mt-1">${свежесть(с)}</div>
                        ${карточка(`item=${encodeURIComponent(с.item_id)}`)}
                    </div>
                </div></td>
            <td data-label="${t('shop_in_records')}" class="text-right nums opacity-70">${штук(с.current_qty)}</td>
            <td data-label="${t('shop_actual')}" class="text-right">
                <input type="number" class="input input-bordered input-sm w-24 text-right nums"
                       data-fact="${с.item_id}" value="${факт ?? ''}" step="0.001" inputmode="decimal"
                       ${ввод ? '' : 'disabled'}></td>
            <td data-label="${t('shop_difference')}" class="text-right nums ${класс}" data-diff="${с.item_id}">
                ${разница === null ? '—' : (разница > 0 ? '+' : '') + штук(разница)}</td>
            <td data-label="${t('reason')}">
                <input type="text" class="input input-bordered input-sm w-full"
                       data-reason="${с.item_id}" value="${e(причина || '')}"
                       placeholder="${исправление ? тз('shop_fix_reason') : (Number(с.current_qty) < 0 ? тз('shop_minus_reason') : '')}"
                       ${ввод ? '' : 'disabled'}></td>
            <td data-label="${t('shop_at_whose_cost')}">
                ${с.has_owner ? `
                <select class="select select-bordered select-sm" data-cost="${с.item_id}" ${ввод ? '' : 'disabled'}>
                    <option value="">${t('shop_as_all')}</option>
                    <option value="us" ${счёт === 'us' ? 'selected' : ''}>${t('shop_compensate')}</option>
                    <option value="owner" ${счёт === 'owner' ? 'selected' : ''}>${t('shop_at_owner_cost')}</option>
                </select>` : '<span class="opacity-40">—</span>'}</td>
            <td data-label="">${кнопки}</td>
        </tr>`;
    }

    function рисоватьСписания() {
        $('#woTbl').tBodies[0].innerHTML = списания.map(с => `
            <tr>
                <td data-label="${t('shop_date')}" class="nums">${DateUtils.formatShort(new Date(с.created_at))}</td>
                <td data-label="${t('shop_item_col')}" class="head">${e(Layout.getName(с.shop_items || {}))}</td>
                <td data-label="${t('shop_qty')}" class="text-right nums">${штук(с.qty)}</td>
                <td data-label="${t('reason')}">${e(ПРИЧИНА(с.reason))}
                    ${с.note ? `<span class="opacity-60">· ${e(с.note)}</span>` : ''}</td>
                <td data-label="${t('shop_at_whose_cost')}">${
                    с.at_whose_cost === 'us' ? t('shop_our_cost') : t('shop_owner_cost')}</td>
                <td data-label="${t('shop_compensation')}" class="text-right nums">${
                    Number(с.compensation) > 0 ? деньги(с.compensation) : '—'}</td>
            </tr>`).join('') || `<tr><td colspan="6" class="text-center opacity-60 py-6">${t('shop_no_writeoffs')}</td></tr>`;
    }

    function перерисоватьСтроку(id) {
        const стр = строки.find(с => с.item_id === id);
        const tr = document.querySelector(`[data-row="${id}"]`);
        if (стр && tr) tr.outerHTML = рисоватьСтроку(стр);
    }

    // «Сохранить» в карточке: подсчёт этого товара сразу уходит в учёт
    async function сохранитьСтроку(id) {
        const стр = строки.find(с => с.item_id === id);
        if (!стр) return false;
        const поле = document.querySelector(`[data-fact="${id}"]`);
        const полеПричины = document.querySelector(`[data-reason="${id}"]`);
        const факт = поле?.value ?? '';
        const причина = (полеПричины?.value || '').trim();
        if (факт === '') { поле?.focus(); Layout.showNotification(тз('shop_enter_count'), 'warning'); return false; }
        const исправление = !!стр.applied_at && режим.get(id) === 'fix';
        // причина обязательна только при исправлении; при подсчёте — по желанию (ВГ 06.12)
        if (исправление && !причина) {
            полеПричины?.focus();
            Layout.showNotification(тз('shop_fix_reason'), 'warning');
            return false;
        }
        // минус в учёте закрывается только с причиной — она остаётся в журнале (ВГ 09.12, мигр. 881)
        if (!исправление && Number(стр.current_qty) < 0 && Number(факт) !== Number(стр.current_qty) && !причина) {
            полеПричины?.focus();
            Layout.showNotification(тз('shop_minus_reason'), 'warning');
            return false;
        }
        const { data, error } = await Layout.db.rpc('shop_count_item', { payload: {
            item_id: id, actual_qty: факт, reason: причина, recount: режим.get(id) === 'recount',
            at_whose_cost: стр.has_owner ? (document.querySelector(`[data-cost="${id}"]`)?.value || общийСчёт) : null,
        } });
        if (error) { Layout.handleError(error, t('shop_err_save_sheet')); return false; }

        const сейчас = new Date().toISOString();
        Object.assign(стр, {
            actual_qty: факт, reason: причина || null, counted_at: сейчас,
            applied_at: стр.applied_at || сейчас, current_qty: data?.остаток ?? стр.current_qty,
        });
        журнал = null;   // журнал перечитается при следующем открытии вкладки
        delete черновик[id];
        режим.delete(id);
        писатьЧерновик();
        перерисоватьСтроку(id);
        обновитьСчётчик();
        Layout.showNotification(тз('shop_count_saved'), 'success');
        if (Number(data?.разница)) обновитьСписания();
        return true;
    }

    async function обновитьСписания() {
        const ответ = await Layout.db.from('shop_writeoffs')
            .select('id, created_at, qty, reason, at_whose_cost, compensation, note, shop_items(name_ru, name_en, name_hi)')
            .is('cancelled_at', null).order('created_at', { ascending: false }).limit(15);
        if (ответ.error) return;
        списания = ответ.data || [];
        рисоватьСписания();
    }

    // Набранное в карточке — в черновик устройства, пока не нажали «Сохранить»
    function запомнитьСтроку(id) {
        const стр = строки.find(с => с.item_id === id);
        if (!стр) return;
        const ч = {
            f: document.querySelector(`[data-fact="${id}"]`)?.value ?? '',
            r: document.querySelector(`[data-reason="${id}"]`)?.value ?? '',
            c: document.querySelector(`[data-cost="${id}"]`)?.value ?? норм(стр.at_whose_cost),
            m: режим.get(id),   // режим тоже в черновике: после перезагрузки карточка откроется так же
        };
        const было = !!черновик[id];
        if (!режим.has(id) && совпадает(стр, ч)) delete черновик[id]; else черновик[id] = ч;
        const есть = !!черновик[id];
        document.querySelector(`[data-row="${id}"]`)?.classList.toggle('bg-warning/10', есть);
        // появилась/пропала кнопка «Очистить» — перерисовываем только кнопки, не поля ввода
        if (было !== есть) {
            const ячейка = document.querySelector(`[data-row="${id}"] td:last-child`);
            const tmp = document.createElement('tbody');
            tmp.innerHTML = рисоватьСтроку(стр);
            const новая = tmp.querySelector('td:last-child');
            if (ячейка && новая) ячейка.innerHTML = новая.innerHTML;
        }
        писатьЧерновик();
        обновитьСчётчик();
    }

    function открытьСписание() {
        $('#woItem').innerHTML = товары.filter(т => т.is_active)
            .map(т => `<option value="${т.id}">${e(Layout.getName(т))}</option>`).join('');
        $('#woQty').value = '';
        $('#woNote').value = '';
        woModal.showModal();
    }

    async function списать() {
        const кол = Number($('#woQty').value);
        if (!(кол > 0)) return Layout.showNotification(t('shop_enter_qty'), 'warning');
        if (занято) return;
        занято = true;
        $('#woGo')?.setAttribute('disabled', 'disabled');
        try { await отправитьСписание(кол); }
        finally { занято = false; $('#woGo')?.removeAttribute('disabled'); }
    }

    async function отправитьСписание(кол) {
        const { error } = await Layout.db.rpc('shop_writeoff', {
            payload: {
                item_id: $('#woItem').value,
                qty: кол,
                reason: $('#woReason').value,
                at_whose_cost: $('#woCost').value || null,
                note: $('#woNote').value || null,
            },
        });
        if (error) return Layout.handleError(error, t('shop_err_writeoff'));
        woModal.close();
        Layout.showNotification(t('shop_written_off'), 'success');
        await перерисовать();
    }

    // Журнал подсчётов (ВГ 06.12): каждое «Сохранить», «Пересчитать», «Исправить» —
    // было в учёте → посчитано → что ушло в учёт, причина, кто и когда
    let журнал = null;   // null — ещё не загружали (или устарел после сохранения)
    let логКат = '';     // выбранная категория журнала
    async function загрузитьЖурнал() {
        const { data, error } = await Layout.db.from('shop_inventory_log')
            .select('id, inventory_id, item_id, created_at, was_qty, counted_qty, diff, is_correction, reason, created_by, shop_items(name_ru, name_en, name_hi, photo_url, sample_photo_url, shop_categories(name_ru, name_en, name_hi))')
            .order('created_at', { ascending: false }).limit(1000);
        if (error) { Layout.handleError(error, t('shop_err_load_inventory')); return; }
        const кто = [...new Set((data || []).map(з => з.created_by).filter(Boolean))];
        const имена = {};
        if (кто.length) {
            const { data: люди } = await Layout.db.from('vaishnavas')
                .select('user_id, spiritual_name, first_name, last_name').in('user_id', кто);
            (люди || []).forEach(в => {
                имена[в.user_id] = в.spiritual_name || `${в.first_name || ''} ${в.last_name || ''}`.trim();
            });
        }
        // название и категория — плоско, как у строк ведомости: поиск и категории общие
        журнал = (data || []).map(з => {
            const и = з.shop_items || {}, к = и.shop_categories || {};
            return { ...з, кто: имена[з.created_by] || '', name_ru: и.name_ru, name_en: и.name_en, name_hi: и.name_hi,
                cat_ru: к.name_ru, cat_en: к.name_en, cat_hi: к.name_hi };
        });
        if (логКат && !журнал.some(з => кодКат(з) === логКат)) логКат = '';
        $('#logCat').innerHTML = вариантыКатегорий(журнал, логКат);
    }

    function рисоватьЖурнал() {
        $('#logHint').textContent = тз('shop_log_hint');
        [['#logThWhen', 'shop_log_when'], ['#logThWas', 'shop_log_was'], ['#logThCounted', 'shop_log_counted'],
         ['#logThWho', 'shop_log_who']].forEach(([s, k]) => { $(s).textContent = тз(k); });
        $('#logThItem').textContent = t('shop_item_col');
        $('#logThDiff').textContent = t('shop_difference');
        $('#logThReason').textContent = t('reason');
        $('#logSearch').placeholder = тз('shop_log_search');

        // «Изменить» — у последней записи товара в текущей ведомости: исправление идёт
        // от последнего подсчёта, старые записи остаются историей
        const правимые = new Set();
        if (можно() && ведомость) {
            const видели = new Set();
            (журнал || []).forEach(з => {
                if (з.inventory_id !== ведомость.id || видели.has(з.item_id)) return;
                видели.add(з.item_id);
                правимые.add(з.id);
            });
        }
        const искать = мелко(($('#logSearch').value || '').trim());
        const строкиЖ = (журнал || []).filter(з => подходит(з, логКат, искать));
        $('#logTbl').tBodies[0].innerHTML = строкиЖ.map(з => {
            const р = Number(з.diff);
            const фото = з.shop_items?.photo_url || з.shop_items?.sample_photo_url;
            const когда = new Date(з.created_at);
            return `
            <tr>
                <td data-label="${тз('shop_log_when')}" class="nums whitespace-nowrap"><span>${DateUtils.formatShort(когда)}
                    <span class="opacity-60">${String(когда.getHours()).padStart(2, '0')}:${String(когда.getMinutes()).padStart(2, '0')}</span></span></td>
                <td class="head" data-label="">
                    <div class="flex items-center gap-3">
                        ${фото ? `<img src="${e(ShopUtils.миниатюра(фото))}" alt="" loading="lazy" class="w-10 h-10 rounded object-cover bg-base-200 shrink-0">`
                               : '<span class="shrink-0 w-10 h-10 rounded bg-base-200"></span>'}
                        <div>${e(Layout.getName(з.shop_items || {}))}
                            ${з.is_correction ? `<span class="badge badge-sm badge-warning">${тз('shop_log_correction')}</span>` : ''}</div>
                    </div></td>
                <td data-label="${тз('shop_log_was')}" class="text-right nums opacity-70">${з.was_qty === null ? '—' : штук(з.was_qty)}</td>
                <td data-label="${тз('shop_log_counted')}" class="text-right nums">${штук(з.counted_qty)}</td>
                <td data-label="${t('shop_difference')}" class="text-right nums ${р < 0 ? 'diff-neg' : р > 0 ? 'diff-pos' : 'opacity-50'}">${
                    р === 0 ? тз('shop_log_matched')
                        : `<span>${р > 0 ? '+' : ''}${штук(р)} <span class="font-normal text-xs">${тз(р < 0 ? 'shop_log_written_off' : 'shop_log_to_shelf')}</span></span>`}</td>
                <td data-label="${t('reason')}">${e(з.reason || '')}</td>
                <td data-label="${тз('shop_log_who')}">${e(з.кто)}</td>
                <td data-label="">${правимые.has(з.id) ? `<button class="btn btn-sm btn-outline w-full desktop:w-auto"
                        data-log-edit="${з.id}">${тз('shop_log_edit')}</button>` : ''}</td>
            </tr>`;
        }).join('') || `<tr><td colspan="8" class="text-center opacity-60 py-6">${тз('shop_log_empty')}</td></tr>`;
    }

    // окно «Изменить подсчёт» из журнала — то же, что «Исправить» в карточке товара
    let правкаЖурнала = null;
    function открытьПравкуЖурнала(id) {
        правкаЖурнала = (журнал || []).find(з => String(з.id) === String(id));
        if (!правкаЖурнала) return;
        let окно = $('#logEditModal');
        if (!окно) {
            document.body.insertAdjacentHTML('beforeend', `
            <dialog id="logEditModal" class="modal">
                <div class="modal-box">
                    <h3 class="font-bold text-lg mb-1" id="leTitle"></h3>
                    <div class="mb-3" id="leItem"></div>
                    <p class="text-sm opacity-70 mb-4" id="leHint"></p>
                    <div class="flex flex-col gap-3">
                        <label class="form-control">
                            <div class="label py-1"><span class="label-text text-sm" id="leQtyLbl"></span></div>
                            <input type="number" class="input input-bordered nums" id="leQty" min="0" step="0.001" inputmode="decimal">
                        </label>
                        <label class="form-control">
                            <div class="label py-1"><span class="label-text text-sm" id="leReasonLbl"></span></div>
                            <input type="text" class="input input-bordered" id="leReason">
                        </label>
                    </div>
                    <div class="modal-action">
                        <button class="btn btn-ghost" id="leCancel"></button>
                        <button class="btn" id="leGo" style="background: var(--current-color); color:#fff;"></button>
                    </div>
                </div>
                <form method="dialog" class="modal-backdrop"><button>close</button></form>
            </dialog>`);
            окно = $('#logEditModal');
        }
        $('#leTitle').textContent = тз('shop_log_edit_title');
        $('#leItem').textContent = Layout.getName(правкаЖурнала.shop_items || {});
        $('#leHint').textContent = тз('shop_log_edit_hint').replace('%s', штук(правкаЖурнала.counted_qty));
        $('#leQtyLbl').textContent = тз('shop_log_counted');
        $('#leReasonLbl').textContent = тз('shop_fix_reason');
        $('#leCancel').textContent = t('cancel');
        $('#leGo').textContent = t('save');
        $('#leQty').value = Number(правкаЖурнала.counted_qty);
        $('#leReason').value = '';
        окно.showModal();
        $('#leQty').select();
    }

    async function сохранитьПравкуЖурнала() {
        const з = правкаЖурнала;
        if (!з) return;
        const факт = $('#leQty').value;
        const причина = $('#leReason').value.trim();
        if (факт === '') { $('#leQty').focus(); return Layout.showNotification(тз('shop_enter_count'), 'warning'); }
        if (!причина) { $('#leReason').focus(); return Layout.showNotification(тз('shop_fix_reason'), 'warning'); }
        const стр = строки.find(с => с.item_id === з.item_id);
        const { data, error } = await Layout.db.rpc('shop_count_item', { payload: {
            item_id: з.item_id, actual_qty: факт, reason: причина, recount: false,
            at_whose_cost: стр?.has_owner ? (стр.at_whose_cost || общийСчёт) : null,
        } });
        if (error) return Layout.handleError(error, t('shop_err_save_sheet'));
        $('#logEditModal').close();
        правкаЖурнала = null;
        Layout.showNotification(тз('shop_count_saved'), 'success');
        журнал = null;
        await перерисовать();   // остаток и карточка товара — из базы
        await загрузитьЖурнал();
        рисоватьЖурнал();
        return data;
    }

    async function показатьВкладку() {
        const лог = location.hash === '#log';
        $('#tabLog').style.display = лог ? '' : 'none';
        $('#tabItems').style.display = лог ? 'none' : '';
        document.querySelectorAll('[data-tab]').forEach(т =>
            т.classList.toggle('tab-active', т.dataset.tab === (лог ? 'log' : 'items')));
        document.querySelectorAll('[data-tab]').forEach(т => { т.textContent = тз('shop_tab_' + т.dataset.tab); });
        if (!лог) return;
        if (журнал === null) await загрузитьЖурнал();
        рисоватьЖурнал();
    }

    async function перерисовать() {
        if (!await загрузить()) return;
        рисоватьВедомость();
        рисоватьСписания();
        ShopUtils.права();
    }

    function слушать() {
        document.addEventListener('click', async ev => {
            const b = ev.target.closest('button');
            if (!b) return;
            if (b.id === 'startInv') {
                const { error } = await Layout.db.rpc('shop_create_inventory', { p_note: null });
                if (error) return Layout.handleError(error, t('shop_err_start_inv'));
                return перерисовать();
            }
            if (b.dataset.printCount) return открытьСеткуПринта(b.dataset.printCount);
            if (b.id === 'ipSave') return сохранитьСеткуПринта();
            if (b.dataset.saveRow) {
                if (занято) return;
                занято = true;
                b.setAttribute('disabled', 'disabled');
                const id = b.dataset.saveRow;
                try {
                    // после «Сохранить» курсор — в следующую карточку: считают подряд
                    if (await сохранитьСтроку(id)) {
                        let след = document.querySelector(`[data-row="${id}"]`)?.nextElementSibling;
                        while (след && след.style.display === 'none') след = след.nextElementSibling;
                        след?.querySelector('[data-fact]:not([disabled])')?.focus();
                    }
                } finally { занято = false; b.removeAttribute('disabled'); }
                return;
            }
            if (b.dataset.fixRow || b.dataset.recountRow) {
                const id = b.dataset.fixRow || b.dataset.recountRow;
                режим.set(id, b.dataset.fixRow ? 'fix' : 'recount');
                // пересчёт — с чистого листа: старую цифру не подсказываем
                if (b.dataset.recountRow) {
                    черновик[id] = { f: '', r: '', c: норм(строки.find(с => с.item_id === id)?.at_whose_cost), m: 'recount' };
                    писатьЧерновик();
                }
                перерисоватьСтроку(id);
                document.querySelector(`[data-fact="${id}"]`)?.focus();
                return;
            }
            if (b.dataset.clearRow) {
                delete черновик[b.dataset.clearRow];
                режим.delete(b.dataset.clearRow);
                писатьЧерновик();
                перерисоватьСтроку(b.dataset.clearRow);
                обновитьСчётчик();
                return;
            }
            if (b.dataset.logEdit) return открытьПравкуЖурнала(b.dataset.logEdit);
            if (b.id === 'leCancel') return $('#logEditModal').close();
            if (b.id === 'leGo') {
                if (занято) return;
                занято = true;
                b.setAttribute('disabled', 'disabled');
                try { await сохранитьПравкуЖурнала(); } finally { занято = false; b.removeAttribute('disabled'); }
                return;
            }
            if (b.id === 'newWriteoff') return открытьСписание();
            if (b.id === 'woGo') return списать();
        });

        document.addEventListener('input', ev => {
            const д = ev.target.dataset;
            const id = д.fact ?? д.reason ?? д.cost;
            if (ведомость && можно() && id) запомнитьСтроку(id);
            if (ev.target.dataset.fact === undefined) return;
            // пересчитываем только разницу, чтобы не сбить ввод
            const стр = строки.find(с => с.item_id === id);
            const ячейка = document.querySelector(`[data-diff="${id}"]`);
            if (!стр || !ячейка) return;
            const v = ev.target.value;
            if (v === '') { ячейка.textContent = '—'; ячейка.className = 'text-right nums'; return; }
            const разница = Number(v) - Number(стр.applied_at && режим.get(id) === 'fix' ? стр.actual_qty : стр.current_qty);
            ячейка.textContent = (разница > 0 ? '+' : '') + штук(разница);
            ячейка.className = 'text-right nums ' +
                (разница < 0 ? 'diff-neg' : разница > 0 ? 'diff-pos' : 'opacity-50');
        });

        window.addEventListener('hashchange', показатьВкладку);
        document.addEventListener('input', ev => {
            if (ev.target.id === 'logSearch' && журнал) рисоватьЖурнал();
            if (ev.target.id === 'invSearch') { поиск = мелко(ev.target.value.trim()); фильтровать(); }
        });

        document.addEventListener('change', ev => {
            if (ev.target.id === 'bulkCost') общийСчёт = ev.target.value;
            if (ev.target.id === 'logCat') { логКат = ev.target.value; рисоватьЖурнал(); $('#logSearch')?.focus(); }
            if (ev.target.id === 'invCat') { катФильтр = ev.target.value; фильтровать(); $('#invSearch')?.focus(); }
            if (ev.target.dataset.cost && ведомость && можно()) запомнитьСтроку(ev.target.dataset.cost);
        });

        // Enter в строке = ✓: посчитал, набрал, подтвердил — не дотягиваясь до кнопки
        document.addEventListener('keydown', ev => {
            if (ev.key !== 'Enter') return;
            const id = ev.target.dataset?.fact ?? ev.target.dataset?.reason;
            if (!id || !черновик[id]) return;
            ev.preventDefault();
            document.querySelector(`[data-save-row="${id}"]`)?.click();
        });
    }

    // ?item=<id> — переход из карточки товара (ВГ 09.12): в списке только этот товар, курсор в «Факт»
    function кТовару(id) {
        if (!id || location.hash === '#log') return;
        const стр = строки.find(с => с.item_id === id);
        if (!стр) return Layout.showNotification(поЯзыку({ ru: 'Этого товара нет в инвентаризации',
            en: 'This item is not in the stocktaking', hi: 'यह सामान स्टॉक गिनती में नहीं है' }), 'warning');
        // клетка принта считается в сетке принта
        if (стр.print_id) return открытьСеткуПринта(стр.print_id);
        катФильтр = '';
        поиск = мелко(стр.name_ru);
        if ($('#invCat')) $('#invCat').value = '';
        if ($('#invSearch')) $('#invSearch').value = стр.name_ru;
        фильтровать();
        const tr = document.querySelector(`[data-row="${id}"]`);
        tr?.scrollIntoView({ block: 'center' });
        tr?.querySelector('[data-fact]:not([disabled])')?.focus();
    }

    async function init() {
        слушать();
        await перерисовать();
        await показатьВкладку();
        кТовару(new URLSearchParams(location.search).get('item'));
        // вернулись из карточки кнопкой «назад» — страница из кэша браузера со старыми остатками
        window.addEventListener('pageshow', ev => { if (ev.persisted) перерисовать(); });
    }

    return { init };
})();
