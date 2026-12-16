/**
 * Каталог товаров магазина: цены, остатки, фото, сигнал «заканчивается».
 *
 * Цена живёт здесь и только здесь — одна на все партии, как договорились в ТЗ.
 * Меняете цену — она сразу действует на кассе, в том числе для товара, который
 * уже лежит на полке из старой поставки.
 */
const ShopItems = (() => {
    const e = str => Layout.escapeHtml(str ?? '');
    const t = key => Layout.t(key);
    const { деньги, штук } = ShopUtils;

    let товары = [], категории = [], принты = [], правка = null, фильтр = { поиск: '', кат: '', мало: false };
    let занято = false;
    const $ = s => document.querySelector(s);
    const можноМенять = () => !!window.hasPermission?.('shop_receive');

    async function загрузить() {
        const ответы = await Promise.all([
            Layout.db.from('shop_items')
                .select('id, name_ru, name_en, name_hi, translit, price, min_qty, source, photo_url, sample_photo_url, needs_rework, category_id, is_active, print_id, color_id, size_id')
                .order('name_ru'),
            Layout.db.from('shop_categories').select('id, name_ru, name_en, name_hi')
                .eq('is_active', true).order('sort_order'),
            Layout.db.from('shop_v_stock').select('item_id, qty'),
        ]);
        if (ShopUtils.ошибка(ответы, t('shop_err_load_items'))) return false;

        const [{ data: ит }, { data: кат }, { data: ост }] = ответы;
        категории = кат || [];
        const остатки = Object.fromEntries((ост || []).map(с => [с.item_id, Number(с.qty)]));
        товары = (ит || []).map(и => ({ ...и, остаток: остатки[и.id] ?? 0 }));
        // принт одежды (ВГ 09.12) — одна строка списка вместо россыпи клеток «цвет × размер»
        const п = await ShopPrintCard.загрузитьПринты(товары);
        if (!п) return false;
        принты = п;
        return true;
    }

    // поиск и категории — как в инвентаризации и кассе (ВГ 06.12): число товаров у категории,
    // «Без категории», поиск внутри выбранной категории, ё=е, латиница
    const БЕЗ_КАТ = '__none';
    const мелко = v => (v || '').toLowerCase().replace(/ё/g, 'е');
    const кодКат = и => и.category_id || БЕЗ_КАТ;

    const малоУ = и => и.остаток <= Number(и.min_qty || 0);

    // строки списка: обычные товары и принты (клетки принта отдельно не показываются)
    function строкиСписка() {
        const свои = товары.filter(и => !и.print_id).map(и => ({ ...и, принт: false }));
        const п = принты.map(п => ({ ...п, принт: true, клетки: п.клетки,
            остаток: п.клетки.reduce((s, к) => s + к.остаток, 0),
            цвета: п.клетки.map(к => Layout.getName(ShopPrintCard.цвета().find(ц => ц.id === к.color_id) || {})) }));
        return [...свои, ...п].sort((a, b) => a.name_ru.localeCompare(b.name_ru, 'ru'));
    }

    function видимые() {
        const q = мелко(фильтр.поиск.trim());
        return строкиСписка().filter(и => {
            if (фильтр.кат && кодКат(и) !== фильтр.кат) return false;
            if (фильтр.мало && !(и.принт ? и.клетки.some(малоУ) : малоУ(и))) return false;
            if (!q) return true;
            return [и.name_ru, и.name_en, и.name_hi, и.translit, ...(и.цвета || [])].some(н => мелко(н).includes(q));
        });
    }

    function рисовать() {
        const все = строкиСписка();
        const сколько = код => все.filter(и => кодКат(и) === код).length;
        const вар = (код, имя) => `<option value="${e(код)}" ${код === фильтр.кат ? 'selected' : ''}>${e(имя)} (${сколько(код)})</option>`;
        $('#catFilter').innerHTML = `<option value="">${t('shop_all_categories')} (${все.length})</option>` +
            категории.filter(к => сколько(к.id)).map(к => вар(к.id, Layout.getName(к))).join('') +
            (сколько(БЕЗ_КАТ) ? вар(БЕЗ_КАТ, тз('shop_no_category', 'Без категории')) : '');

        const имяКат = Object.fromEntries(категории.map(к => [к.id, Layout.getName(к)]));

        $('#itemsTbl').tBodies[0].innerHTML = видимые().map(и => {
            if (и.принт) return строкаПринта(и, имяКат);
            const мало = и.остаток <= Number(и.min_qty || 0);
            return `
            <tr class="${и.is_active ? '' : 'opacity-50'}">
                <td class="head" data-label="">
                    <div class="flex items-center gap-3">
                        ${(и.photo_url || и.sample_photo_url)
                            ? `<img class="thumb" src="${e(ShopUtils.миниатюра(и.photo_url || и.sample_photo_url))}" alt="" loading="lazy">`
                            : '<span class="thumb-empty bg-base-200 text-xs opacity-40">—</span>'}
                        <span>${e(Layout.getName(и))}
                            ${и.needs_rework ? `<span class="badge badge-sm badge-outline ml-1">${поЯзыку({ ru: 'доработка', en: 'reworked', hi: 'सुधार' })}</span>` : ''}
                            ${и.is_active ? '' : `<span class="badge badge-sm ml-1">${t('shop_withdrawn')}</span>`}</span>
                    </div>
                </td>
                <td data-label="${t('shop_category')}" class="opacity-70">${e(имяКат[и.category_id] || '—')}</td>
                <td data-label="${t('price')}" class="text-right nums font-semibold">${деньги(и.price)}</td>
                <td data-label="${t('shop_stock_col')}" class="text-right nums ${мало ? 'text-warning font-semibold' : ''}">
                    ${штук(и.остаток)}${мало ? ' ⚠' : ''}</td>
                <td data-label="${t('shop_min_qty_col')}" class="text-right nums opacity-60">${штук(и.min_qty)}</td>
                <td data-label="${t('shop_source')}">
                    <span class="badge badge-sm ${и.source === 'own' ? 'badge-secondary' : 'badge-ghost'}">
                        ${и.source === 'own' ? t('shop_ours') : и.source === 'purchase' ? (t('shop_purchase_kind') === 'shop_purchase_kind' ? 'Закупка ШРСК' : t('shop_purchase_kind')) : t('shop_consignment')}</span></td>
                <td data-label="" class="text-right">
                    ${можноМенять() ? `<button class="btn btn-ghost btn-xs" data-edit="${и.id}">${t('shop_edit')}</button>` : ''}
                </td>
            </tr>`;
        }).join('') || `<tr><td colspan="7" class="text-center opacity-60 py-6">${t('shop_nothing_found')}</td></tr>`;
    }

    function строкаПринта(п, имяКат) {
        const фото = п.photo_front_url || п.клетки.find(к => к.photo_url)?.photo_url;
        const цены = п.клетки.map(к => Number(к.price));
        const мин = цены.length ? Math.min(...цены) : Number(п.price);
        const макс = цены.length ? Math.max(...цены) : Number(п.price);
        const мало = п.клетки.filter(малоУ).length;
        const ист = п.клетки[0]?.source;
        return `
            <tr class="${п.is_active ? '' : 'opacity-50'}">
                <td class="head" data-label="">
                    <div class="flex items-center gap-3">
                        ${фото ? `<img class="thumb" src="${e(ShopUtils.миниатюра(фото))}" alt="" loading="lazy">`
                            : '<span class="thumb-empty bg-base-200 text-xs opacity-40">—</span>'}
                        <span>${e(Layout.getName(п))}
                            <span class="badge badge-sm badge-outline ml-1">${поЯзыку({ ru: 'принт', en: 'print', hi: 'प्रिंट' })} · ${п.клетки.length}</span>
                            ${п.is_active ? '' : `<span class="badge badge-sm ml-1">${t('shop_withdrawn')}</span>`}</span>
                    </div>
                </td>
                <td data-label="${t('shop_category')}" class="opacity-70">${e(имяКат[п.category_id] || '—')}</td>
                <td data-label="${t('price')}" class="text-right nums font-semibold">${мин !== макс ? поЯзыку({ ru: 'от ', en: 'from ', hi: '' }) : ''}${деньги(мин)}</td>
                <td data-label="${t('shop_stock_col')}" class="text-right nums ${мало ? 'text-warning font-semibold' : ''}">
                    ${штук(п.остаток)}${мало ? ' ⚠' : ''}</td>
                <td data-label="${t('shop_min_qty_col')}" class="text-right nums opacity-60">${мало ? поЯзыку({ ru: `мало: ${мало}`, en: `low: ${мало}`, hi: `कम: ${мало}` }) : '—'}</td>
                <td data-label="${t('shop_source')}">
                    ${ист ? `<span class="badge badge-sm ${ист === 'own' ? 'badge-secondary' : 'badge-ghost'}">
                        ${ист === 'own' ? t('shop_ours') : ист === 'purchase' ? (t('shop_purchase_kind') === 'shop_purchase_kind' ? 'Закупка ШРСК' : t('shop_purchase_kind')) : t('shop_consignment')}</span>` : ''}</td>
                <td data-label="" class="text-right">
                    <button class="btn btn-ghost btn-xs" data-print="${п.id}">${поЯзыку({ ru: 'Открыть', en: 'Open', hi: 'खोलें' })}</button>
                </td>
            </tr>`;
    }

    const открытьПринт = id => ShopPrintCard.открыть(id ? принты.find(п => п.id === id) : null, {
        категории, открытьТовар: открыть,
        после: async () => { if (await загрузить()) рисовать(); },
    });

    // ---------- фото ----------
    let новоеФото = null;          // правленый снимок, ждёт «Сохранить»
    let адресНового = null;

    // образец, как купили (до доработки) — второе фото, по нему закупают (ВГ 19.11)
    let новыйОбразец = null, адресОбразца = null;
    function рисоватьОбразец() {
        if (адресОбразца) { URL.revokeObjectURL(адресОбразца); адресОбразца = null; }
        const адрес = новыйОбразец ? (адресОбразца = URL.createObjectURL(новыйОбразец)) : правка?.sample_photo_url;
        $('#fSamplePrev').innerHTML = адрес ? `<img src="${e(адрес)}" alt="">` : '';
        $('#fSampleLabel').textContent = поЯзыку({ ru: 'Как покупаем (до доработки)', en: 'As bought (before rework)', hi: 'जैसा खरीदते हैं (सुधार से पहले)' });
        $('#fSamplePick').textContent = адрес
            ? поЯзыку({ ru: 'Заменить фото', en: 'Replace photo', hi: 'चित्र बदलें' })
            : поЯзыку({ ru: 'Выбрать фото', en: 'Choose photo', hi: 'चित्र चुनें' });
        $('#fSampleHint').textContent = поЯзыку({
            ru: 'Это фото закупщик показывает продавцу: вот такой товар нам нужен.',
            en: 'The buyer shows this photo to the seller: this is the item we need.',
            hi: 'यह फोटो खरीदार विक्रेता को दिखाता है: हमें ऐसा सामान चाहिए।' });
    }

    function рисоватьФото() {
        if (адресНового) { URL.revokeObjectURL(адресНового); адресНового = null; }
        const своё = новоеФото ? (адресНового = URL.createObjectURL(новоеФото)) : правка?.photo_url;
        // своего фото нет — везде (касса, списки, инвентаризация) показывается
        // фото образца; в карточке показываем его же, чтобы было видно, что подхватилось
        const доработка = $('#fRework').checked;
        const образец = своё || !доработка ? null : (новыйОбразец ? адресОбразца : правка?.sample_photo_url);
        const адрес = своё || образец;
        $('#fPhotoLabel').textContent = доработка
            ? поЯзыку({ ru: 'Фото готового товара', en: 'Finished item photo', hi: 'तैयार सामान की फोटो' })
            : поЯзыку({ ru: 'Фото', en: 'Photo', hi: 'फोटो' });
        $('#fPhotoHint').textContent = образец
            ? поЯзыку({ ru: 'Готового фото нет — пока на кассе показывается фото «как покупаем».',
                en: 'No finished photo yet — the till shows the "as bought" photo for now.',
                hi: 'तैयार फोटो नहीं — अभी कैश पर "जैसा खरीदते हैं" फोटो दिखती है।' })
            : доработка
            ? поЯзыку({ ru: 'Таким товар лежит на полке — по этому фото его выбирают на кассе.',
                en: 'How the item looks on the shelf — picked by this photo at the till.',
                hi: 'शेल्फ पर सामान ऐसा दिखता है — कैश पर इसी फोटो से चुना जाता है।' })
            : поЯзыку({ ru: 'Одно фото на всё: по нему выбирают на кассе и закупают у продавца.',
                en: 'One photo for everything: used at the till and when buying from the seller.',
                hi: 'एक फोटो सबके लिए: कैश पर और विक्रेता से खरीदते समय।' });
        $('#fPhotoPrev').innerHTML = адрес
            ? `<img src="${e(адрес)}" alt="">`
            : `<svg xmlns="http://www.w3.org/2000/svg" class="h-8 w-8 opacity-30" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                   <path stroke-linecap="round" stroke-linejoin="round" d="m2.25 15.75 5.159-5.159a2.25 2.25 0 0 1 3.182 0l5.159 5.159m-1.5-1.5 1.409-1.409a2.25 2.25 0 0 1 3.182 0l2.909 2.909M3.75 21h16.5A1.5 1.5 0 0 0 21.75 19.5V4.5A1.5 1.5 0 0 0 20.25 3H3.75A1.5 1.5 0 0 0 2.25 4.5v15A1.5 1.5 0 0 0 3.75 21Zm9-12.75h.008v.008h-.008V8.25Z" /></svg>`;
        $('#fPhotoPick').textContent = своё
            ? поЯзыку({ ru: 'Заменить фото', en: 'Replace photo', hi: 'चित्र बदलें' })
            : поЯзыку({ ru: 'Выбрать фото', en: 'Choose photo', hi: 'चित्र चुनें' });
        $('#fPhotoEditLabel').textContent = поЯзыку({ ru: 'Править', en: 'Edit', hi: 'संपादित करें' });
        $('#fPhotoEdit').hidden = !адрес;
        // само превью тоже открывает правку, а пустое — выбор снимка
        $('#fPhotoPrev').title = адрес ? поЯзыку({ ru: 'Повернуть, обрезать, поправить свет',
            en: 'Rotate, crop, adjust light', hi: 'घुमाएँ, काटें, रोशनी ठीक करें' }) : '';
    }

    /** Правка: нового снимка, если он уже выбран, иначе того, что лежит в каталоге. */
    async function править(источник) {
        const снимок = await PhotoEditor.open(источник, { соотношение: 1.5 });
        if (!снимок) return;
        новоеФото = снимок;
        рисоватьФото();
    }

    function открыть(id) {
        правка = id ? товары.find(и => и.id === id) : null;
        $('#modalTitle').textContent = правка ? t('shop_item') : t('shop_new_item');
        $('#fName').value = правка?.name_ru || '';
        // клетка принта: название и категория берутся из принта (их правят в карточке принта)
        const клетка = !!правка?.print_id;
        $('#fName').disabled = клетка;
        $('#fCat').disabled = клетка;
        $('#fCellHint').hidden = !клетка;
        $('#fCellHint').textContent = поЯзыку({ ru: 'Клетка принта: название, категория и фото «Перед»/«Спина» — в карточке принта. Здесь — цена этой клетки, сигнал и фото этого цвета.',
            en: 'Print cell: name, category and front/back photos are in the print card. Here: this cell\'s price, alert and colour photo.',
            hi: 'प्रिंट सेल: नाम, श्रेणी और फोटो प्रिंट कार्ड में हैं।' });
        $('#fPrice').value = правка?.price ?? '';
        $('#fMin').value = правка?.min_qty ?? 0;
        $('#fSource').value = правка?.source || 'consignment';
        $('#fActive').checked = правка ? правка.is_active : true;
        рисоватьПродажу();
        рисоватьОстаток();
        рисоватьЭкономику();
        $('#fRework').checked = !!правка?.needs_rework;
        $('#fSampleBox').hidden = !правка?.needs_rework;
        $('#fReworkLabel').textContent = поЯзыку({ ru: 'Товар с доработкой (нужно второе фото)',
            en: 'Reworked item (second photo needed)',
            hi: 'सुधार किया हुआ सामान (दूसरी फोटो चाहिए)' });
        $('#deleteItem').hidden = !правка;
        $('#deleteItem').textContent = тз('shop_delete_item', 'Удалить');
        $('#fPhoto').value = '';
        новоеФото = null;
        новыйОбразец = null;
        рисоватьОбразец();
        рисоватьФото();          // после образца: без своего фото показывает его
        $('#fCat').innerHTML = категории.map(к =>
            `<option value="${к.id}" ${к.id === правка?.category_id ? 'selected' : ''}>
                ${e(Layout.getName(к))}</option>`).join('');
        itemModal.showModal();
    }

    async function сохранить() {
        if (занято) return;
        const имя = $('#fName').value.trim();
        if (!имя) return Layout.showNotification(t('shop_enter_name'), 'warning');
        const цена = Number($('#fPrice').value);
        if (!(цена >= 0)) return Layout.showNotification(t('shop_enter_price'), 'warning');

        const поля = {
            name_ru: имя,
            category_id: $('#fCat').value || null,     // у клетки триггер вернёт имя и категорию принта
            price: цена,
            min_qty: Number($('#fMin').value) || 0,
            source: $('#fSource').value,
            is_active: $('#fActive').checked,
            needs_rework: $('#fRework').checked,
            translit: window.Translit ? Translit.ru(имя).toLowerCase() : (правка?.translit ?? null),
            updated_at: new Date().toISOString(),
        };

        занято = true;                       // второй клик — второй товар в каталоге
        $('#saveItem').setAttribute('disabled', 'disabled');
        try {
            await записать(поля);
        } finally {
            занято = false;
            $('#saveItem').removeAttribute('disabled');
        }
    }

    async function записать(поля) {
        let id = правка?.id;
        if (id) {
            const { error } = await Layout.db.from('shop_items').update(поля).eq('id', id);
            if (error) return Layout.handleError(error, t('shop_err_save_item'));
        } else {
            const { data, error } = await Layout.db.from('shop_items').insert(поля).select('id').single();
            if (error) return Layout.handleError(error, t('shop_err_create_item'));
            id = data.id;
        }

        const файл = новоеФото;
        if (файл) {
            const имяФайла = `${id}_${Date.now()}.${файл.type === 'image/jpeg' ? 'jpg'
                : (файл.name?.split('.').pop() || 'jpg').toLowerCase()}`;
            const { error: ош } = await Layout.db.storage.from('shop-photos')
                .upload(имяФайла, файл, { contentType: файл.type, cacheControl: '3600' });
            if (ош) {
                // фото не критично для торговли, но молчать нельзя — на рецептах это стоило полугода
                Layout.showNotification(t('shop_photo_failed') + ' ' + ош.message, 'warning');
            } else {
                const { data: { publicUrl } } = Layout.db.storage.from('shop-photos').getPublicUrl(имяФайла);
                await Layout.db.from('shop_items').update({ photo_url: publicUrl }).eq('id', id);
            }
        }

        if (новыйОбразец && поля.needs_rework) {
            const имяОбразца = `${id}_sample_${Date.now()}.jpg`;
            const { error: ош } = await Layout.db.storage.from('shop-photos')
                .upload(имяОбразца, новыйОбразец, { contentType: новыйОбразец.type || 'image/jpeg', cacheControl: '3600' });
            if (ош) {
                Layout.showNotification(t('shop_photo_failed') + ' ' + ош.message, 'warning');
            } else {
                const { data: { publicUrl } } = Layout.db.storage.from('shop-photos').getPublicUrl(имяОбразца);
                await Layout.db.from('shop_items').update({ sample_photo_url: publicUrl }).eq('id', id);
            }
        }

        itemModal.close();
        Layout.showNotification(t('shop_saved'), 'success');
        if (await загрузить()) рисовать();
    }

    const тз = (key, запас) => { const v = t(key); return v !== key ? v : запас; };

    // «Удалить» — карточка заведена по ошибке (ВГ 06.12). Товар с историей
    // (приход, остатки, продажи, списания, подсчёты) база удалить не даст — его снимают с продажи.
    async function удалить() {
        if (!правка || занято) return;
        if (!confirm(тз('shop_delete_item_confirm', 'Удалить товар «%s» насовсем? Это для карточки, заведённой по ошибке.')
            .replace('%s', правка.name_ru))) return;
        // второе подтверждение (ВГ 09.12): удаление не отменить
        if (!confirm(тз('shop_delete_item_confirm2', 'Точно удалить «%s»? Вернуть карточку будет нельзя.')
            .replace('%s', правка.name_ru))) return;
        занято = true;
        $('#deleteItem').setAttribute('disabled', 'disabled');
        try {
            const { error } = await Layout.db.rpc('shop_delete_item', { p_item: правка.id });
            // окно карточки открыто модально — уведомление оказалось бы под ним и не было видно (продавец 12.12)
            if (error) return alert(error.message);
            itemModal.close();
            Layout.showNotification(тз('shop_item_deleted', 'Товар удалён'), 'success');
            if (await загрузить()) рисовать();
        } finally {
            занято = false;
            $('#deleteItem').removeAttribute('disabled');
        }
    }

    // «В продаже» — переключатель (ВГ 09.12): цвет и подпись по состоянию, правило нуля (мигр. 880) — в подсказке
    function рисоватьПродажу() {
        const вкл = $('#fActive').checked;
        $('#fActiveBox').classList.toggle('on', вкл);
        $('#fActiveBox').classList.toggle('off', !вкл);
        $('#fActiveTitle').textContent = вкл
            ? поЯзыку({ ru: 'В продаже', en: 'On sale', hi: 'बिक्री में' })
            : поЯзыку({ ru: 'Снят с продажи', en: 'Not on sale', hi: 'बिक्री से हटाया' });
        $('#fActiveHint').textContent = вкл
            ? поЯзыку({ ru: 'Виден на кассе', en: 'Shown at the till', hi: 'कैश पर दिखता है' })
            : поЯзыку({ ru: 'На кассе не виден. Снять можно только при нулевом остатке',
                       en: 'Hidden at the till. Can be taken off sale only at zero stock',
                       hi: 'कैश पर नहीं दिखता। केवल शून्य स्टॉक पर हटाया जा सकता है' });
    }

    // Сколько на полке и одна кнопка «Изменить остаток» (ВГ 09.12): списать, вернуть владельцу, пересчитать —
    // это действия с товаром, а не инвентаризация; после них карточка остаётся открытой, остаток обновляется
    const заведующий = () => !!window.hasPermission?.('shop_manage');
    function рисоватьОстаток() {
        $('#fStockRow')?.remove();
        if (!правка) return;
        ($('#fEcon') || $('#fActiveBox')).insertAdjacentHTML('beforebegin', `
            <div class="flex items-center justify-between gap-3 flex-wrap" id="fStockRow">
                <span>${поЯзыку({ ru: 'На полке', en: 'On the shelf', hi: 'शेल्फ पर' })}:
                    <b class="nums ${Number(правка.остаток) < 0 ? 'text-error' : ''}">${штук(правка.остаток || 0)}</b>
                    ${поЯзыку({ ru: 'шт.', en: 'pcs', hi: 'नग' })}</span>
                ${заведующий() ? `<button type="button" class="btn btn-sm btn-outline" id="fStockChange">${поЯзыку({ ru: 'Изменить остаток', en: 'Change stock', hi: 'स्टॉक बदलें' })}</button>` : ''}
            </div>`);
    }

    // Закупка, прибыль и история (ВГ 16.12): последняя цена закупки, прибыль со штуки по текущей
    // цене продажи; ниже раскрывающиеся «Закупки» (видно, как менялась цена) и «Продажи».
    // Только тем, кто принимает товар или смотрит аналитику: продавцу закупочные цены не нужны.
    const видитЗакупку = () => ['shop_receive', 'shop_manage', 'shop_analytics'].some(к => window.hasPermission?.(к));
    let экономикаДля = null, последняяЗакупка = null, имена = null;
    const ВИД_ПРИХОДА = {
        purchase:    { ru: 'Закупка ШРСК',       en: 'SRSK purchase',     hi: 'SRSK खरीद' },
        consignment: { ru: 'От владельца',        en: 'From owner',        hi: 'मालिक से' },
        own:         { ru: 'Выпуск Мастерской',   en: 'Workshop output',   hi: 'वर्कशॉप' },
        nocost:      { ru: 'Без цены закупки',    en: 'No purchase price', hi: 'खरीद मूल्य नहीं' },
    };
    const датаКор = д => DateUtils.formatShort(д);

    function рисоватьПрибыль() {
        const место = $('#fProfit');
        if (!место) return;
        const цена = Number($('#fPrice').value) || 0;
        if (!последняяЗакупка) {
            место.innerHTML = `<span class="opacity-70">${поЯзыку({ ru: 'Цена закупки неизвестна — прибыль не посчитать',
                en: 'Purchase price unknown — profit cannot be calculated', hi: 'खरीद मूल्य अज्ञात — लाभ नहीं निकाल सकते' })}</span>`;
            return;
        }
        const закупка = Number(последняяЗакупка.cost_price);
        const прибыль = цена - закупка;
        const процент = цена > 0 ? Math.round(прибыль / цена * 100) : 0;
        место.innerHTML = `
            <div class="grid grid-cols-2 gap-2">
                <div class="rounded-lg bg-base-200 px-3 py-2">
                    <div class="text-xs">${поЯзыку({ ru: 'Цена закупки', en: 'Purchase price', hi: 'खरीद मूल्य' })}</div>
                    <div class="font-semibold nums">${деньги(закупка)}</div>
                    <div class="text-xs">${e(поЯзыку(ВИД_ПРИХОДА[последняяЗакупка.kind] || {}))} · ${датаКор(DateUtils.parseDate(последняяЗакупка.received_on))}</div>
                </div>
                <div class="rounded-lg px-3 py-2 ${прибыль < 0 ? 'bg-error/10 text-error' : 'bg-success/10'}">
                    <div class="text-xs">${поЯзыку({ ru: 'Прибыль со штуки', en: 'Profit per piece', hi: 'प्रति नग लाभ' })}</div>
                    <div class="font-semibold nums">${деньги(прибыль)}</div>
                    <div class="text-xs">${поЯзыку({ ru: `${процент}% от цены продажи ${деньги(цена)}`,
                        en: `${процент}% of sale price ${деньги(цена)}`, hi: `बिक्री मूल्य ${деньги(цена)} का ${процент}%` })}</div>
                </div>
            </div>`;
    }

    async function рисоватьЭкономику() {
        $('#fEcon')?.remove();
        последняяЗакупка = null;
        экономикаДля = правка?.id || null;
        if (!правка || !видитЗакупку()) return;
        const id = правка.id;
        $('#fActiveBox').insertAdjacentHTML('beforebegin', `
            <div class="flex flex-col gap-2" id="fEcon">
                <div id="fProfit" class="text-sm opacity-70">${t('loading') === 'loading' ? 'Загрузка…' : t('loading')}</div>
            </div>`);
        const ответы = await Promise.all([
            Layout.db.from('shop_receipt_items')
                .select('qty, cost_price, list_price, discount_pct, shop_receipts!inner(number, received_on, kind, owner_id, supplier_id, created_at)')
                .eq('item_id', id),
            Layout.db.from('shop_sale_items')
                .select('qty, price, shop_sales!inner(number, sold_at, status)')
                .eq('item_id', id).eq('shop_sales.status', 'posted'),
            имена ? { data: null } : Layout.db.from('shop_v_owners').select('id, name'),
            имена ? { data: null } : Layout.db.from('shop_suppliers').select('id, name'),
        ]);
        if (экономикаДля !== id) return;            // пока грузили, открыли другой товар
        if (ShopUtils.ошибка(ответы, поЯзыку({ ru: 'История товара', en: 'Item history', hi: 'सामान का इतिहास' }))) return;
        const [{ data: зак }, { data: прод }, { data: вл }, { data: пост }] = ответы;
        if (!имена) имена = Object.fromEntries([...(вл || []), ...(пост || [])].map(x => [x.id, x.name]));

        // закупки: новые сверху; изменение цены — против предыдущей закупки с ценой
        const закупки = (зак || []).map(з => ({ ...з, ...з.shop_receipts }))
            .sort((а, б) => (б.received_on || '').localeCompare(а.received_on || '') || б.number - а.number);
        последняяЗакупка = закупки.find(з => з.cost_price !== null) || null;
        const строкиЗак = закупки.map((з, i) => {
            const пред = закупки.slice(i + 1).find(x => x.cost_price !== null);
            const сдвиг = з.cost_price !== null && пред ? Number(з.cost_price) - Number(пред.cost_price) : 0;
            const откуда = имена[з.supplier_id] || имена[з.owner_id] || '';
            return `<tr>
                <td class="nums whitespace-nowrap">${датаКор(DateUtils.parseDate(з.received_on))}</td>
                <td>${e(поЯзыку(ВИД_ПРИХОДА[з.kind] || {}))}${откуда ? `<div class="text-xs">${e(откуда)}</div>` : ''}</td>
                <td class="text-right nums">${штук(з.qty)}</td>
                <td class="text-right nums whitespace-nowrap">${з.cost_price === null ? '—' : деньги(з.cost_price)}
                    ${сдвиг ? `<div class="text-xs ${сдвиг > 0 ? 'text-error' : 'text-success'}">${сдвиг > 0 ? '↑ +' : '↓ '}${деньги(сдвиг)}</div>` : ''}</td>
            </tr>`;
        }).join('');

        const продажи = (прод || []).map(п => ({ ...п, ...п.shop_sales }))
            .sort((а, б) => (б.sold_at || '').localeCompare(а.sold_at || ''));
        const продано = продажи.reduce((с, п) => с + Number(п.qty), 0);
        const выручка = продажи.reduce((с, п) => с + Number(п.qty) * Number(п.price), 0);
        const строкиПрод = продажи.map(п => `<tr>
                <td class="nums whitespace-nowrap">${датаКор(new Date(п.sold_at))}</td>
                <td class="nums">№ ${п.number}</td>
                <td class="text-right nums">${штук(п.qty)}</td>
                <td class="text-right nums">${деньги(п.price)}</td>
                <td class="text-right nums">${деньги(Number(п.qty) * Number(п.price))}</td>
            </tr>`).join('');

        const раскрыть = (заголовок, итог, шапка, тело) => `
            <details class="rounded-lg border border-base-300">
                <summary class="cursor-pointer px-3 py-2 flex items-center justify-between gap-2 text-sm">
                    <span class="font-semibold">${заголовок}</span><span class="nums">${итог}</span></summary>
                <div class="max-h-60 overflow-y-auto border-t border-base-300">
                    <table class="table table-xs"><thead><tr>${шапка}</tr></thead><tbody>${тело}</tbody></table>
                </div>
            </details>`;
        const П = (ru, en, hi) => поЯзыку({ ru, en, hi });
        $('#fEcon').innerHTML = `
            <div id="fProfit"></div>
            ${закупки.length ? раскрыть(П('История закупок', 'Purchase history', 'खरीद इतिहास'),
                П(`${закупки.length} приход.`, `${закупки.length} receipts`, `${закупки.length} प्राप्ति`),
                `<th>${П('Дата', 'Date', 'तारीख')}</th><th>${П('Откуда', 'From', 'कहाँ से')}</th>
                 <th class="text-right">${П('Шт.', 'Pcs', 'नग')}</th><th class="text-right">${П('Закупка', 'Cost', 'खरीद')}</th>`, строкиЗак)
              : `<div class="text-xs opacity-70">${П('Приходов этого товара ещё не было', 'No receipts of this item yet', 'अभी तक कोई प्राप्ति नहीं')}</div>`}
            ${продажи.length ? раскрыть(П('История продаж', 'Sales history', 'बिक्री इतिहास'),
                П(`${штук(продано)} шт. · ${деньги(выручка)}`, `${штук(продано)} pcs · ${деньги(выручка)}`, `${штук(продано)} नग · ${деньги(выручка)}`),
                `<th>${П('Дата', 'Date', 'तारीख')}</th><th>${П('Чек', 'Sale', 'बिक्री')}</th>
                 <th class="text-right">${П('Шт.', 'Pcs', 'नग')}</th><th class="text-right">${П('Цена', 'Price', 'मूल्य')}</th>
                 <th class="text-right">${П('Сумма', 'Total', 'कुल')}</th>`, строкиПрод)
              : `<div class="text-xs opacity-70">${П('Продаж пока не было', 'No sales yet', 'अभी तक कोई बिक्री नहीं')}</div>`}`;
        рисоватьПрибыль();
    }

    // Окно «Что случилось с товаром?»: шаг 1 — вариант, шаг 2 — сколько и комментарий
    const ВАРИАНТЫ = [
        { код: 'damage',  ru: 'Испортился, брак',      en: 'Damaged, defective',   hi: 'खराब, दोषपूर्ण',   под: { ru: 'списание: порча', en: 'write-off: damage', hi: 'बट्टे खाते: खराब' } },
        { код: 'loss',    ru: 'Потерялся',             en: 'Lost',                 hi: 'खो गया',          под: { ru: 'списание: утеря', en: 'write-off: loss', hi: 'बट्टे खाते: खोया' } },
        { код: 'gift',    ru: 'Подарили',              en: 'Given as a gift',      hi: 'उपहार दिया',       под: { ru: 'списание: подарок', en: 'write-off: gift', hi: 'बट्टे खाते: उपहार' } },
        { код: 'service', ru: 'Отдали на служение',    en: 'Given for service',    hi: 'सेवा में दिया',      под: { ru: 'списание: на служение', en: 'write-off: service', hi: 'बट्टे खाते: सेवा' } },
        { код: 'return',  ru: 'Вернули владельцу',     en: 'Returned to the owner', hi: 'मालिक को लौटाया',   под: { ru: 'чужой товар', en: 'consigned item', hi: 'दूसरे का सामान' } },
        { код: 'recount', ru: 'На полке другое число', en: 'Shelf count differs',  hi: 'शेल्फ पर अलग संख्या', под: { ru: 'пересчитать в инвентаризации', en: 'recount in stocktaking', hi: 'स्टॉक गिनती में गिनें' } },
    ];
    // «Добавить товар» (ВГ 16.12): инвентаризация — сверка, а добавляют к карточке товара.
    // Нашли на полке — излишек сверки (как в инвентаризации, с причиной в журнале);
    // пришёл новый — приход «Без цены закупки» к этой карточке.
    const ДОБАВИТЬ = [
        { код: 'found',   ru: 'Нашли на полке — не было в учёте', en: 'Found on the shelf — not in records', hi: 'शेल्फ पर मिला — रिकॉर्ड में नहीं था',
          под: { ru: 'излишек сверки: к остатку прибавится, причина — в журнал', en: 'stocktaking surplus: added to stock, reason logged', hi: 'स्टॉक गिनती अधिशेष' } },
        { код: 'arrived', ru: 'Пришёл новый товар', en: 'New stock arrived', hi: 'नया सामान आया',
          под: { ru: 'приход без цены закупки', en: 'receipt without purchase price', hi: 'बिना खरीद मूल्य के प्राप्ति' } },
    ];
    let владельцы = [];   // [{ owner_id, name, qty }] — чужой товар этого товара на полке

    function окноОстатка() {
        let окно = $('#stockModal');
        if (!окно) {
            document.body.insertAdjacentHTML('beforeend', `
                <dialog id="stockModal" class="modal">
                    <div class="modal-box" id="stockBox"></div>
                    <form method="dialog" class="modal-backdrop"><button>close</button></form>
                </dialog>`);
            окно = $('#stockModal');
        }
        return окно;
    }

    async function открытьОстаток() {
        if (!правка) return;
        const { data, error } = await Layout.db.from('shop_v_owner_stock')
            .select('owner_id, qty').eq('item_id', правка.id).gt('qty', 0);
        if (error) return Layout.handleError(error, поЯзыку({ ru: 'Владельцы товара', en: 'Item owners', hi: 'सामान के मालिक' }));
        владельцы = data || [];
        if (владельцы.length) {
            const { data: имена } = await Layout.db.from('shop_v_owner_report').select('owner_id, name')
                .in('owner_id', владельцы.map(в => в.owner_id));
            владельцы.forEach(в => { в.name = (имена || []).find(и => и.owner_id === в.owner_id)?.name || '—'; });
        }
        const окно = окноОстатка();
        меню();
        окно.showModal();
    }

    function меню() {
        const ост = Number(правка.остаток || 0);
        const видно = В => В.код === 'recount' || (ост > 0 && (В.код !== 'return' || владельцы.length));
        $('#stockBox').innerHTML = `
            <h3 class="font-bold text-lg mb-1">${поЯзыку({ ru: 'Что случилось с товаром?', en: 'What happened to the item?', hi: 'सामान के साथ क्या हुआ?' })}</h3>
            <p class="text-sm mb-3">${e(Layout.getName(правка))} · ${поЯзыку({ ru: 'на полке', en: 'on the shelf', hi: 'शेल्फ पर' })} ${штук(ост)}</p>
            <div class="text-xs font-semibold uppercase tracking-wide mb-1">${поЯзыку({ ru: 'Добавить товар', en: 'Add stock', hi: 'सामान जोड़ें' })}</div>
            <div class="flex flex-col gap-2 mb-4">
                ${ДОБАВИТЬ.filter(В => В.код !== 'arrived' || window.hasPermission?.('shop_receive')).map(В => `
                    <button type="button" class="btn btn-outline btn-success h-auto min-h-12 py-2 justify-start text-left normal-case" data-stock-opt="${В.код}">
                        <span class="flex flex-col items-start">
                            <span class="font-semibold">+ ${поЯзыку(В)}</span>
                            <span class="text-xs font-normal">${поЯзыку(В.под)}</span>
                        </span>
                    </button>`).join('')}
            </div>
            <div class="text-xs font-semibold uppercase tracking-wide mb-1">${поЯзыку({ ru: 'Убрать или исправить', en: 'Remove or correct', hi: 'हटाएँ या सुधारें' })}</div>
            <div class="flex flex-col gap-2">
                ${ВАРИАНТЫ.filter(видно).map(В => `
                    <button type="button" class="btn btn-outline h-auto min-h-12 py-2 justify-start text-left normal-case" data-stock-opt="${В.код}">
                        <span class="flex flex-col items-start">
                            <span class="font-semibold">${поЯзыку(В)}</span>
                            <span class="text-xs font-normal">${поЯзыку(В.под)}</span>
                        </span>
                    </button>`).join('')}
            </div>
            <div class="modal-action"><button type="button" class="btn btn-ghost" data-stock-close>${t('cancel')}</button></div>`;
    }

    function шагДобавить(код) {
        const В = ДОБАВИТЬ.find(в => в.код === код);
        const нашли = код === 'found';
        const ост = Number(правка.остаток || 0);
        $('#stockBox').innerHTML = `
            <h3 class="font-bold text-lg mb-1">+ ${поЯзыку(В)}</h3>
            <p class="text-sm mb-3">${поЯзыку(В.под)}</p>
            <div class="flex flex-col gap-3">
                <label class="form-control">
                    <div class="label py-1"><span class="label-text text-sm">${поЯзыку({ ru: 'Сколько добавить, шт.', en: 'How many to add', hi: 'कितने जोड़ें' })}</span></div>
                    <input type="number" class="input input-bordered nums" id="stQty" min="0" step="0.001" inputmode="decimal">
                </label>
                <div class="text-sm" id="stWill">${поЯзыку({ ru: 'На полке сейчас', en: 'On the shelf now', hi: 'अभी शेल्फ पर' })}: <b class="nums">${штук(ост)}</b></div>
                <label class="form-control">
                    <div class="label py-1"><span class="label-text text-sm">${нашли
                        ? поЯзыку({ ru: 'Почему не было в учёте (обязательно)', en: 'Why it was not in records (required)', hi: 'रिकॉर्ड में क्यों नहीं था (ज़रूरी)' })
                        : t('comment')}</span></div>
                    <input type="text" class="input input-bordered" id="stNote"
                           placeholder="${поЯзыку(нашли ? { ru: 'не заметили, лежало в коробке', en: 'missed, was in a box', hi: 'नहीं देखा, डिब्बे में था' }
                                                         : { ru: 'откуда пришёл', en: 'where it came from', hi: 'कहाँ से आया' })}">
                </label>
            </div>
            <div class="modal-action justify-between">
                <button type="button" class="btn btn-ghost" data-stock-back>${поЯзыку({ ru: 'Назад', en: 'Back', hi: 'वापस' })}</button>
                <button type="button" class="btn" data-stock-add="${код}" style="background: var(--current-color); color: #fff;">
                    ${поЯзыку({ ru: 'Добавить', en: 'Add', hi: 'जोड़ें' })}</button>
            </div>`;
        $('#stQty').addEventListener('input', ev => {
            const н = Number(ev.target.value) || 0;
            $('#stWill').innerHTML = н > 0
                ? `${поЯзыку({ ru: 'Станет на полке', en: 'Will be on the shelf', hi: 'शेल्फ पर होगा' })}: ${штук(ост)} + ${штук(н)} = <b class="nums">${штук(ост + н)}</b>`
                : `${поЯзыку({ ru: 'На полке сейчас', en: 'On the shelf now', hi: 'अभी शेल्फ पर' })}: <b class="nums">${штук(ост)}</b>`;
        });
        $('#stQty').focus();
    }

    async function добавить(код) {
        const кол = Number($('#stQty').value);
        if (!(кол > 0)) { $('#stQty').focus(); return Layout.showNotification(t('shop_enter_qty'), 'warning'); }
        const примечание = $('#stNote').value.trim();
        if (код === 'found' && !примечание) {
            $('#stNote').focus();
            return Layout.showNotification(поЯзыку({ ru: 'Напишите, почему товара не было в учёте', en: 'Write why it was not in records', hi: 'लिखें कि यह रिकॉर्ड में क्यों नहीं था' }), 'warning');
        }
        if (занятоОст) return;
        занятоОст = true;
        const id = правка.id;
        try {
            let error;
            if (код === 'found') {
                // излишек сверки: факт = учёт из базы + найденное, как «Пересчитать» в инвентаризации
                const { data: ст, error: ош } = await Layout.db.from('shop_v_stock').select('qty').eq('item_id', id);
                if (ош) return Layout.handleError(ош, поЯзыку({ ru: 'Остаток', en: 'Stock', hi: 'स्टॉक' }));
                const учёт = Number(ст?.[0]?.qty || 0);
                ({ error } = await Layout.db.rpc('shop_count_item', { payload: {
                    item_id: id, actual_qty: учёт + кол, recount: true,
                    reason: поЯзыку({ ru: 'Нашли на полке', en: 'Found on the shelf', hi: 'शेल्फ पर मिला' }) + ` +${штук(кол)}: ${примечание}` } }));
            } else {
                ({ error } = await Layout.db.rpc('shop_receive_goods', { payload: {
                    kind: 'nocost', note: примечание || null, items: [{ item_id: id, qty: кол }] } }));
            }
            if (error) return Layout.handleError(error, поЯзыку({ ru: 'Добавить товар', en: 'Add stock', hi: 'सामान जोड़ें' }));
            $('#stockModal').close();
            Layout.showNotification(поЯзыку({ ru: `Добавлено ${штук(кол)} шт.`, en: `Added ${штук(кол)}`, hi: `${штук(кол)} जोड़े गए` }), 'success');
            if (await загрузить()) {
                рисовать();
                правка = товары.find(и => и.id === id) || правка;
                рисоватьОстаток();
                рисоватьЭкономику();
            }
        } finally {
            занятоОст = false;
        }
    }

    function шаг(код) {
        if (код === 'found' || код === 'arrived') return шагДобавить(код);
        if (код === 'recount') { location.href = `inventory.html?item=${encodeURIComponent(правка.id)}`; return; }
        const В = ВАРИАНТЫ.find(в => в.код === код);
        const возврат = код === 'return';
        const ост = Number(правка.остаток || 0);
        const макс = возврат ? Number(владельцы[0].qty) : ост;
        $('#stockBox').innerHTML = `
            <h3 class="font-bold text-lg mb-3">${поЯзыку(В)}</h3>
            <div class="flex flex-col gap-3">
                ${возврат && владельцы.length > 1 ? `
                <label class="form-control">
                    <div class="label py-1"><span class="label-text text-sm">${поЯзыку({ ru: 'Владелец', en: 'Owner', hi: 'मालिक' })}</span></div>
                    <select class="select select-bordered" id="stOwner">
                        ${владельцы.map(в => `<option value="${e(в.owner_id)}" data-qty="${Number(в.qty)}">${e(в.name)} · ${штук(в.qty)}</option>`).join('')}
                    </select>
                </label>` : ''}
                <label class="form-control">
                    <div class="label py-1"><span class="label-text text-sm">${поЯзыку({ ru: 'Сколько, шт.', en: 'How many', hi: 'कितने' })}</span></div>
                    <input type="number" class="input input-bordered nums" id="stQty" min="0" step="0.001" inputmode="decimal" value="${макс}">
                </label>
                ${!возврат && владельцы.length ? `
                <label class="form-control">
                    <div class="label py-1"><span class="label-text text-sm">${t('shop_foreign_whose_cost')}</span></div>
                    <select class="select select-bordered" id="stCost">
                        <option value="">${t('shop_as_agreed')}</option>
                        <option value="us">${t('shop_compensate_owner')}</option>
                        <option value="owner">${t('shop_at_owner_cost')}</option>
                    </select>
                </label>` : ''}
                <label class="form-control">
                    <div class="label py-1"><span class="label-text text-sm">${t('comment')}</span></div>
                    <input type="text" class="input input-bordered" id="stNote"
                           placeholder="${поЯзыку(возврат ? { ru: 'брак, не продаётся', en: 'defect, not selling', hi: 'दोष, नहीं बिकता' } : { ru: 'что случилось', en: 'what happened', hi: 'क्या हुआ' })}">
                </label>
            </div>
            <div class="modal-action justify-between">
                <button type="button" class="btn btn-ghost" data-stock-back>${поЯзыку({ ru: 'Назад', en: 'Back', hi: 'वापस' })}</button>
                <button type="button" class="btn" data-stock-go="${код}" style="background: var(--current-color); color: #fff;">
                    ${поЯзыку(возврат ? { ru: 'Вернуть', en: 'Return', hi: 'लौटाएँ' } : { ru: 'Списать', en: 'Write off', hi: 'बट्टे खाते डालें' })}</button>
            </div>`;
        $('#stOwner')?.addEventListener('change', ev => { $('#stQty').value = ev.target.selectedOptions[0].dataset.qty; });
        $('#stQty').focus();
    }

    let занятоОст = false;
    async function провести(код) {
        const кол = Number($('#stQty').value);
        if (!(кол > 0)) { $('#stQty').focus(); return Layout.showNotification(t('shop_enter_qty'), 'warning'); }
        if (занятоОст) return;
        занятоОст = true;
        const id = правка.id;
        try {
            const примечание = $('#stNote').value.trim() || null;
            const { error } = код === 'return'
                ? await Layout.db.rpc('shop_return_to_owner', { payload: {
                    owner_id: $('#stOwner')?.value || владельцы[0].owner_id,
                    items: [{ item_id: id, qty: кол }], note: примечание } })
                : await Layout.db.rpc('shop_writeoff', { payload: {
                    item_id: id, qty: кол, reason: код,
                    at_whose_cost: $('#stCost')?.value || null, note: примечание } });
            if (error) return Layout.handleError(error, поЯзыку({ ru: 'Изменить остаток', en: 'Change stock', hi: 'स्टॉक बदलें' }));
            $('#stockModal').close();
            Layout.showNotification(поЯзыку(код === 'return'
                ? { ru: 'Возвращено владельцу', en: 'Returned to the owner', hi: 'मालिक को लौटाया' }
                : { ru: 'Списано', en: 'Written off', hi: 'बट्टे खाते में डाला' }), 'success');
            // карточка остаётся открытой: остаток из базы, дальше можно снять с продажи
            if (await загрузить()) {
                рисовать();
                правка = товары.find(и => и.id === id) || правка;
                рисоватьОстаток();
            }
        } finally {
            занятоОст = false;
        }
    }

    // Снять с продажи (ВГ 09.12): при нуле — «Вы уверены?»; не ноль — переключатель остаётся включённым
    // и окно «сначала уберите остаток» с той же кнопкой «Изменить остаток» (база тоже не даст, мигр. 880)
    function сменаПродажи() {
        const поле = $('#fActive');
        if (поле.checked || !правка?.is_active) return рисоватьПродажу();
        const ост = Number(правка.остаток || 0);
        if (ост === 0) {
            if (!confirm(поЯзыку({
                ru: `Вы уверены, что хотите снять «${правка.name_ru}» с продажи? На кассе он пропадёт.`,
                en: `Take “${правка.name_en || правка.name_ru}” off sale? It will disappear from the till.`,
                hi: `क्या आप “${правка.name_hi || правка.name_ru}” को बिक्री से हटाना चाहते हैं? यह कैश पर नहीं दिखेगा।` }))) {
                поле.checked = true;
            }
            return рисоватьПродажу();
        }
        поле.checked = true;
        рисоватьПродажу();
        const текст = ост < 0
            ? поЯзыку({ ru: `В учёте минус ${штук(-ост)} — продано больше, чем принято. Чтобы снять с продажи, пересчитайте товар в инвентаризации и напишите, откуда минус.`,
                        en: `Stock is ${штук(ост)} — more sold than received. To take it off sale, recount it in stocktaking and write why.`,
                        hi: `स्टॉक ${штук(ост)} है — प्राप्त से अधिक बिका। बिक्री से हटाने के लिए स्टॉक गिनती में फिर से गिनें और कारण लिखें।` })
            : поЯзыку({ ru: `На полке ${штук(ост)} шт. Чтобы снять с продажи, сначала уберите остаток.`,
                        en: `${штук(ост)} on the shelf. Clear the stock first to take it off sale.`,
                        hi: `शेल्फ पर ${штук(ост)}। बिक्री से हटाने से पहले स्टॉक हटाएँ।` });
        const окно = окноОстатка();
        $('#stockBox').innerHTML = `
            <h3 class="font-bold text-lg mb-3">${поЯзыку({ ru: 'Снять с продажи пока нельзя', en: 'Can’t take off sale yet', hi: 'अभी बिक्री से नहीं हटा सकते' })}</h3>
            <p>${e(текст)}</p>
            <div class="modal-action">
                <button type="button" class="btn btn-ghost" data-stock-close>${t('cancel')}</button>
                ${заведующий() ? `<button type="button" class="btn" data-stock-open style="background: var(--current-color); color: #fff;">${поЯзыку({ ru: 'Изменить остаток', en: 'Change stock', hi: 'स्टॉक बदलें' })}</button>` : ''}
            </div>`;
        окно.showModal();
    }

    // кнопки окна остатка — один слушатель на документ
    document.addEventListener('click', ev => {
        const b = ev.target.closest('button');
        if (!b) return;
        if (b.id === 'fStockChange' || b.dataset.stockOpen !== undefined) { ev.preventDefault(); return открытьОстаток(); }
        if (b.dataset.stockClose !== undefined) return $('#stockModal')?.close();
        if (b.dataset.stockBack !== undefined) return меню();
        if (b.dataset.stockOpt) return шаг(b.dataset.stockOpt);
        if (b.dataset.stockGo) return провести(b.dataset.stockGo);
        if (b.dataset.stockAdd) return добавить(b.dataset.stockAdd);
    });

    function слушать() {
        document.addEventListener('click', ev => {
            const b = ev.target.closest('button');
            if (!b) return;
            if (b.dataset.edit) return открыть(b.dataset.edit);
            if (b.dataset.print) return открытьПринт(b.dataset.print);
            if (b.id === 'newPrint') return открытьПринт(null);
            if (b.id === 'newItem') return открыть(null);
            if (b.id === 'saveItem') return сохранить();
            if (b.id === 'deleteItem') return удалить();
            if (b.id === 'fPhotoEdit') return править(новоеФото || правка?.photo_url || ($('#fRework').checked ? новыйОбразец || правка?.sample_photo_url : null));
            if (b.id === 'fPhotoPrev') {
                const снимок = новоеФото || правка?.photo_url || ($('#fRework').checked ? новыйОбразец || правка?.sample_photo_url : null);
                if (снимок) return править(снимок);
                return $('#fPhoto').click();
            }
        });
        // выбрали снимок — сразу в редактор: повернуть и обрезать удобнее до сохранения
        $('#fPhoto').addEventListener('change', async ev => {
            const файл = ev.target.files?.[0];
            ev.target.value = '';            // тот же файл можно выбрать ещё раз
            if (файл) await править(файл);
        });
        $('#fSample').addEventListener('change', async ev => {
            const файл = ev.target.files?.[0];
            ev.target.value = '';
            if (!файл) return;
            const снимок = await PhotoEditor.open(файл, { соотношение: 1.5 });
            if (!снимок) return;
            новыйОбразец = снимок;
            рисоватьОбразец();
            рисоватьФото();
        });
        $('#fActive').addEventListener('change', сменаПродажи);
        $('#fPrice').addEventListener('input', рисоватьПрибыль);
        $('#fRework').addEventListener('change', ev => {
            $('#fSampleBox').hidden = !ev.target.checked;
            рисоватьФото();
        });
        $('#q').addEventListener('input', ev => { фильтр.поиск = ev.target.value; рисовать(); });
        $('#catFilter').addEventListener('change', ev => { фильтр.кат = ev.target.value; рисовать(); });
        $('#onlyLow').addEventListener('change', ev => { фильтр.мало = ev.target.checked; рисовать(); });
    }

    async function init() {
        слушать();
        ShopPrintCard.слушать();
        if (!await загрузить()) return;
        рисовать();
        // переход из инвентаризации (ВГ 16.12): сразу открыть карточку товара или принта,
        // а закрыли все окна — вернуться обратно к сверке
        const п = new URLSearchParams(location.search);
        const товар = п.get('item'), принт = п.get('print');
        if (товар && товары.some(и => и.id === товар)) открыть(товар);
        else if (принт && принты.some(x => x.id === принт)) открытьПринт(принт);
        else return;
        if (п.get('from') !== 'inventory') return;
        const назад = () => setTimeout(() => {
            if (!document.querySelector('dialog[open]')) history.length > 1 ? history.back() : (location.href = 'inventory.html');
        }, 0);
        ['#itemModal', '#printModal'].forEach(с => $(с).addEventListener('close', назад));
    }

    return { init };
})();
