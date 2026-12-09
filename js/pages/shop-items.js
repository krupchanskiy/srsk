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

    let товары = [], категории = [], правка = null, фильтр = { поиск: '', кат: '', мало: false };
    let занято = false;
    const $ = s => document.querySelector(s);
    const можноМенять = () => !!window.hasPermission?.('shop_receive');

    async function загрузить() {
        const ответы = await Promise.all([
            Layout.db.from('shop_items')
                .select('id, name_ru, name_en, name_hi, translit, price, min_qty, source, photo_url, sample_photo_url, needs_rework, category_id, is_active')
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
        return true;
    }

    // поиск и категории — как в инвентаризации и кассе (ВГ 06.12): число товаров у категории,
    // «Без категории», поиск внутри выбранной категории, ё=е, латиница
    const БЕЗ_КАТ = '__none';
    const мелко = v => (v || '').toLowerCase().replace(/ё/g, 'е');
    const кодКат = и => и.category_id || БЕЗ_КАТ;

    function видимые() {
        const q = мелко(фильтр.поиск.trim());
        return товары.filter(и => {
            if (фильтр.кат && кодКат(и) !== фильтр.кат) return false;
            if (фильтр.мало && !(и.остаток <= Number(и.min_qty || 0))) return false;
            if (!q) return true;
            return [и.name_ru, и.name_en, и.name_hi, и.translit].some(н => мелко(н).includes(q));
        });
    }

    function рисовать() {
        const сколько = код => товары.filter(и => кодКат(и) === код).length;
        const вар = (код, имя) => `<option value="${e(код)}" ${код === фильтр.кат ? 'selected' : ''}>${e(имя)} (${сколько(код)})</option>`;
        $('#catFilter').innerHTML = `<option value="">${t('shop_all_categories')} (${товары.length})</option>` +
            категории.filter(к => сколько(к.id)).map(к => вар(к.id, Layout.getName(к))).join('') +
            (сколько(БЕЗ_КАТ) ? вар(БЕЗ_КАТ, тз('shop_no_category', 'Без категории')) : '');

        const имяКат = Object.fromEntries(категории.map(к => [к.id, Layout.getName(к)]));

        $('#itemsTbl').tBodies[0].innerHTML = видимые().map(и => {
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
        $('#fPrice').value = правка?.price ?? '';
        $('#fMin').value = правка?.min_qty ?? 0;
        $('#fSource').value = правка?.source || 'consignment';
        $('#fActive').checked = правка ? правка.is_active : true;
        рисоватьПродажу();
        рисоватьОстаток();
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
            category_id: $('#fCat').value || null,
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
            if (error) return Layout.showNotification(error.message, 'error');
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

    // Сколько на полке и переход в инвентаризацию прямо к этому товару (ВГ 09.12)
    function рисоватьОстаток() {
        $('#fStockRow')?.remove();
        if (!правка) return;
        $('#fActiveBox').insertAdjacentHTML('beforebegin', `
            <div class="flex items-center justify-between gap-3 flex-wrap" id="fStockRow">
                <span>${поЯзыку({ ru: 'На полке', en: 'On the shelf', hi: 'शेल्फ पर' })}:
                    <b class="nums ${Number(правка.остаток) < 0 ? 'text-error' : ''}">${штук(правка.остаток || 0)}</b>
                    ${поЯзыку({ ru: 'шт.', en: 'pcs', hi: 'नग' })}</span>
                <a class="btn btn-sm btn-outline" href="inventory.html?item=${e(правка.id)}">${поЯзыку({ ru: 'Инвентаризация', en: 'Stocktaking', hi: 'स्टॉक गिनती' })} →</a>
            </div>`);
    }

    // Снять с продажи (ВГ 09.12): при нуле — «Вы уверены?»; не ноль — переключатель остаётся включённым
    // и окно: убрать остаток можно в инвентаризации, кнопка ведёт к этому товару (база тоже не даст, мигр. 880)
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
            : поЯзыку({ ru: `На полке ${штук(ост)} шт. Чтобы снять с продажи, сначала уберите остаток. Сделать это можно в инвентаризации.`,
                        en: `${штук(ост)} on the shelf. Clear the stock first to take it off sale — you can do it in stocktaking.`,
                        hi: `शेल्फ पर ${штук(ост)}। बिक्री से हटाने से पहले स्टॉक हटाएँ — यह स्टॉक गिनती में होता है।` });
        let окно = $('#saleStopModal');
        if (!окно) {
            document.body.insertAdjacentHTML('beforeend', `
                <dialog id="saleStopModal" class="modal">
                    <div class="modal-box">
                        <h3 class="font-bold text-lg mb-3" id="saleStopTitle"></h3>
                        <p id="saleStopText"></p>
                        <div class="modal-action">
                            <button class="btn btn-ghost" onclick="saleStopModal.close()" id="saleStopCancel"></button>
                            <a class="btn" id="saleStopGo" style="background: var(--current-color); color: #fff;"></a>
                        </div>
                    </div>
                    <form method="dialog" class="modal-backdrop"><button>close</button></form>
                </dialog>`);
            окно = $('#saleStopModal');
        }
        $('#saleStopTitle').textContent = поЯзыку({ ru: 'Снять с продажи пока нельзя', en: 'Can’t take off sale yet', hi: 'अभी बिक्री से नहीं हटा सकते' });
        $('#saleStopText').textContent = текст;
        $('#saleStopCancel').textContent = t('cancel');
        $('#saleStopGo').textContent = поЯзыку({ ru: 'Перейти в инвентаризацию', en: 'Go to stocktaking', hi: 'स्टॉक गिनती पर जाएँ' });
        $('#saleStopGo').href = `inventory.html?item=${encodeURIComponent(правка.id)}`;
        окно.showModal();
    }

    function слушать() {
        document.addEventListener('click', ev => {
            const b = ev.target.closest('button');
            if (!b) return;
            if (b.dataset.edit) return открыть(b.dataset.edit);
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
        if (await загрузить()) рисовать();
    }

    return { init };
})();
