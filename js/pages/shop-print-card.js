/**
 * Карточка принта (ВГ 09.12): один принт футболки — фото «Перед» и «Спина»,
 * сетка «цвет × размер». Каждая клетка — обычный товар shop_items со своим
 * остатком и ценой: касса, приход и инвентаризация работают с ней как с товаром.
 *
 * Цвета заранее не заводятся: продавец добавляет в принт только те цвета,
 * которые реально есть, и только те размеры, что пришли. Новый цвет попадает
 * в общий справочник, английское название подставляется автопереводом.
 *
 * Цена: у принта — по умолчанию, под размером можно вписать свою (XXL дороже);
 * она ставится всем клеткам этого размера.
 */
const ShopPrintCard = (() => {
    const e = str => Layout.escapeHtml(str ?? '');
    const { штук } = ShopUtils;
    const $ = s => document.querySelector(s);
    const я = поЯзыку;

    let принт = null;          // строка shop_prints или null для нового
    let клетки = [];           // товары-клетки принта с остатком
    let цвета = [], размеры = [], категории = [];
    let строки = [];           // color_id строк сетки по порядку
    let новые = new Set();     // 'цвет|размер' — клетки, которые создать при сохранении
    // «Убрать размер» (продавец 12.12): клетку с нулём на полке можно убрать из сетки.
    // Без истории она удаляется, с историей — снимается с продажи и в сетке не показывается;
    // «+» на её месте возвращает ту же клетку в продажу.
    let убрать = new Set(), режимУбрать = false;
    let цены = {};             // size_id → { value, правили }
    let фото = { front: null, back: null };   // новые снимки до сохранения
    let адреса = {};
    let занято = false, после = null, открытьТовар = null, ruБыло = '';

    const ключ = (ц, р) => `${ц}|${р}`;
    // фон — цвет футболки, надпись белая на тёмном и чёрная на светлом
    function заливка(hex) {
        if (!Utils.isValidColor(hex) || !/^#[0-9a-f]{6}$/i.test(hex)) return '';
        const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
        const тёмный = (0.299 * r + 0.587 * g + 0.114 * b) < 150;
        return `background:${hex};color:${тёмный ? '#fff' : '#111'};`;
    }
    const видна = к => к.is_active || Number(к.остаток) !== 0;
    const клетка = (ц, р) => клетки.find(к => к.color_id === ц && к.size_id === р && видна(к));
    const скрытая = (ц, р) => клетки.find(к => к.color_id === ц && к.size_id === р && !видна(к));
    const имяЦвета = ц => Layout.getName(цвета.find(x => x.id === ц) || {});

    /** Принты для списков: [{...принт, клетки:[...]}]. Товары — уже с остатком. */
    async function загрузитьПринты(товары) {
        const ответы = await Promise.all([
            Layout.db.from('shop_prints').select('*').order('name_ru'),
            Layout.db.from('shop_colors').select('*').order('sort_order').order('name_ru'),
            Layout.db.from('shop_sizes').select('*').eq('is_active', true).order('sort_order'),
        ]);
        if (ShopUtils.ошибка(ответы, 'Принты')) return null;
        цвета = ответы[1].data || [];
        размеры = ответы[2].data || [];
        return (ответы[0].data || []).map(п => ({ ...п, клетки: товары.filter(и => и.print_id === п.id) }));
    }

    function открыть(п, параметры) {
        ({ категории, после, открытьТовар } = параметры);
        принт = п;
        клетки = п ? [...п.клетки] : [];
        строки = [...new Set(клетки.filter(видна)
            .sort((a, b) => (цвета.find(x => x.id === a.color_id)?.sort_order ?? 0) - (цвета.find(x => x.id === b.color_id)?.sort_order ?? 0))
            .map(к => к.color_id))];
        новые = new Set();
        убрать = new Set();
        режимУбрать = false;
        цены = {};
        фото = { front: null, back: null };
        ruБыло = п?.name_ru || '';

        $('#pTitle').textContent = п ? я({ ru: 'Принт', en: 'Print', hi: 'प्रिंट' }) : я({ ru: 'Новый принт', en: 'New print', hi: 'नया प्रिंट' });
        $('#pName').value = п?.name_ru || '';
        $('#pNameEn').value = п?.name_en || '';
        $('#pPrice').value = п?.price ?? '';
        $('#pActive').checked = п ? п.is_active : true;
        $('#pCat').innerHTML = категории.map(к => `<option value="${к.id}" ${к.id === (п?.category_id || категорияОдежды()) ? 'selected' : ''}>${e(Layout.getName(к))}</option>`).join('');
        $('#pNewColor').hidden = true;
        рисоватьФото();
        рисоватьСетку();
        printModal.showModal();
    }

    const категорияОдежды = () => категории.find(к => /одежд/i.test(к.name_ru))?.id;

    // ---------- фото ----------
    function рисоватьФото() {
        for (const сторона of ['front', 'back']) {
            if (адреса[сторона]) { URL.revokeObjectURL(адреса[сторона]); адреса[сторона] = null; }
            const адрес = фото[сторона] ? (адреса[сторона] = URL.createObjectURL(фото[сторона]))
                : ShopUtils.миниатюра(принт?.[`photo_${сторона}_url`], 400, 266);
            $(`#pPrev_${сторона}`).innerHTML = адрес ? `<img src="${e(адрес)}" alt="">`
                : `<span class="text-sm opacity-50">${сторона === 'front' ? я({ ru: 'Перед', en: 'Front', hi: 'सामने' }) : я({ ru: 'Спина', en: 'Back', hi: 'पीछे' })}</span>`;
        }
        $('#pFrontLabel').textContent = я({ ru: 'Перед — главное фото на кассе', en: 'Front — main photo at the till', hi: 'सामने — कैश पर मुख्य फोटो' });
        $('#pBackLabel').textContent = я({ ru: 'Спина', en: 'Back', hi: 'पीछे' });
    }

    // ---------- сетка ----------
    function рисоватьСетку() {
        const поУмолч = Number($('#pPrice').value) || 0;
        const шапка = `<tr><th class="text-left">${я({ ru: 'Цвет', en: 'Colour', hi: 'रंग' })}</th>${размеры.map(р => `<th class="text-center">${e(р.code)}</th>`).join('')}</tr>`;

        const тело = строки.map(ц => {
            const цв = цвета.find(x => x.id === ц) || {};
            const ячейки = размеры.map(р => {
                const к = клетка(ц, р.id);
                if (к && режимУбрать) {
                    if (Number(к.остаток) !== 0) return `<td class="text-center"><button type="button" class="btn btn-xs btn-ghost nums" disabled
                        title="${я({ ru: 'На полке не ноль — убрать нельзя', en: 'Stock is not zero', hi: 'स्टॉक शून्य नहीं' })}">${штук(к.остаток)}</button></td>`;
                    const отмечена = убрать.has(к.id);
                    return `<td class="text-center"><button type="button" class="btn btn-xs ${отмечена ? 'btn-error' : 'btn-outline btn-error'}" data-rm="${к.id}"
                        title="${я({ ru: 'Убрать этот размер', en: 'Remove this size', hi: 'यह साइज़ हटाएँ' })}">✕</button></td>`;
                }
                if (к) {
                    const мало = к.остаток <= Number(к.min_qty || 0);
                    return `<td class="text-center"><button type="button" class="btn btn-xs btn-ghost nums ${мало ? 'text-warning font-semibold' : ''} ${к.is_active ? '' : 'opacity-50'}"
                        data-cell="${к.id}" title="${e(к.name_ru)}">${штук(к.остаток)}</button></td>`;
                }
                const нов = новые.has(ключ(ц, р.id));
                return `<td class="text-center"><button type="button" class="btn btn-xs ${нов ? 'btn-success' : 'btn-ghost opacity-40'}" data-add="${ключ(ц, р.id)}"
                    title="${нов ? я({ ru: 'Будет добавлен — нажмите, чтобы убрать', en: 'Will be added — click to remove', hi: 'जोड़ा जाएगा' }) : я({ ru: 'Добавить этот размер', en: 'Add this size', hi: 'यह साइज़ जोड़ें' })}">${нов ? '✓' : '+'}</button></td>`;
            }).join('');
            // название цвета залито этим цветом, как на бланке печати (ВГ 09.12)
            return `<tr><td class="whitespace-nowrap"><span class="color-fill" style="${заливка(цв.hex)}">${e(Layout.getName(цв))}</span></td>${ячейки}</tr>`;
        }).join('');

        const ценыСтрока = `<tr><td class="opacity-70">${я({ ru: 'Цена, ₹', en: 'Price, ₹', hi: 'मूल्य, ₹' })}</td>${размеры.map(р => {
            const сейчас = цены[р.id];
            let знач = сейчас?.правили ? сейчас.value : '';
            if (!сейчас?.правили) {
                // своя цена размера — если у всех его клеток одна цена и она не равна цене принта
                const ц = [...new Set(клетки.filter(к => к.size_id === р.id).map(к => Number(к.price)))];
                if (ц.length === 1 && ц[0] !== поУмолч) знач = ц[0];
            }
            return `<td><input type="number" min="0" class="input input-bordered input-xs w-full nums text-center px-1" data-size-price="${р.id}" value="${знач}" placeholder="${поУмолч || ''}"></td>`;
        }).join('')}</tr>`;

        const свободные = цвета.filter(ц => ц.is_active && !строки.includes(ц.id));
        $('#pGrid').innerHTML = `<thead>${шапка}</thead><tbody>${тело || `<tr><td colspan="${размеры.length + 1}" class="text-center opacity-60 py-3">${я({ ru: 'Добавьте цвет, который есть в наличии', en: 'Add a colour you have in stock', hi: 'उपलब्ध रंग जोड़ें' })}</td></tr>`}${ценыСтрока}</tbody>`;
        $('#pAddColor').innerHTML = `<option value="">${я({ ru: '+ Добавить цвет…', en: '+ Add colour…', hi: '+ रंग जोड़ें…' })}</option>` +
            свободные.map(ц => `<option value="${ц.id}">${e(Layout.getName(ц))}</option>`).join('') +
            `<option value="__new">${я({ ru: 'Новый цвет…', en: 'New colour…', hi: 'नया रंग…' })}</option>`;
        $('#pRemoveMode').textContent = режимУбрать
            ? я({ ru: 'Готово', en: 'Done', hi: 'हो गया' })
            : я({ ru: 'Убрать размер', en: 'Remove a size', hi: 'साइज़ हटाएँ' });
        $('#pRemoveMode').hidden = !клетки.some(видна);
        $('#pGridHint').textContent = режимУбрать ? я({
            ru: `Нажмите ✕ у размера, которого больше не будет (только где на полке 0) — он уберётся при «Сохранить».${убрать.size ? ` Отмечено: ${убрать.size}.` : ''}`,
            en: `Tap ✕ on a size you no longer carry (zero stock only) — removed on Save.${убрать.size ? ` Marked: ${убрать.size}.` : ''}`,
            hi: `जो साइज़ अब नहीं रहेगा उस पर ✕ दबाएँ (केवल शून्य स्टॉक) — सहेजने पर हटेगा।` }) : я({
            ru: 'Цифра — сколько на полке; нажмите, чтобы открыть клетку как товар. «+» — добавить размер этого цвета. Пустая цена = цена принта.',
            en: 'Number = on the shelf; click to open the cell as an item. "+" adds this size. Empty price = print price.',
            hi: 'संख्या = शेल्फ पर; खोलने के लिए दबाएँ। "+" साइज़ जोड़ता है। खाली मूल्य = प्रिंट मूल्य।' });
    }

    // Перевод цвета. Одно слово MyMemory переводит плохо («Белая» → «Whiteboard»),
    // поэтому частые цвета — по словарю (по началу слова), остальные — в связке
    // со словом «футболка», которое потом вырезается.
    // [начало русского слова, English, цвет заливки] — цвет подставляется сам (ВГ 09.12),
    // поправить можно квадратиком палитры. Английское название тоже узнаётся (Navy, Olive…)
    const ЦВЕТА_EN = [
        ['тёмно-син', 'Navy', '#1f2a44'], ['темно-син', 'Navy', '#1f2a44'], ['бел', 'White', '#ffffff'],
        ['черн', 'Black', '#1f2937'], ['чёрн', 'Black', '#1f2937'], ['син', 'Blue', '#2563eb'],
        ['голуб', 'Light blue', '#7dd3fc'], ['олив', 'Olive', '#6b7a3a'], ['салат', 'Lime', '#a3e635'],
        ['мят', 'Mint', '#98e0c3'], ['зел', 'Green', '#15803d'], ['красн', 'Red', '#dc2626'],
        ['бордо', 'Maroon', '#7f1d1d'], ['жёлт', 'Yellow', '#facc15'], ['желт', 'Yellow', '#facc15'],
        ['оранж', 'Orange', '#f97316'], ['розов', 'Pink', '#f9a8d4'], ['сер', 'Grey', '#9ca3af'],
        ['беж', 'Beige', '#e7d8bf'], ['коричн', 'Brown', '#7c4a2d'], ['фиолет', 'Purple', '#7e22ce'],
        ['хаки', 'Khaki', '#b5a26a'], ['лук', 'Onion', '#c9a0a0'], ['горчич', 'Mustard', '#d4a017'],
        ['шафран', 'Saffron', '#f4a300'],
    ];
    const поСловарю = ru => {
        const м = ru.toLowerCase().trim();
        return ЦВЕТА_EN.find(([начало, en]) => м.startsWith(начало) || м === en.toLowerCase());
    };
    async function переводЦвета(ru) {
        const найден = поСловарю(ru);
        if (найден) return найден[1];
        const en = await AutoTranslate.translate(`${ru} футболка`, 'ru', 'en');
        const чисто = en.replace(/\b(t-?shirts?|shirts?|tee)\b/gi, '').replace(/\s+/g, ' ').trim();
        return чисто ? чисто[0].toUpperCase() + чисто.slice(1) : '';
    }

    async function новыйЦвет() {
        const ru = $('#pColorRu').value.trim();
        if (!ru) return Layout.showNotification(я({ ru: 'Впишите название цвета', en: 'Enter a colour name', hi: 'रंग का नाम लिखें' }), 'warning');
        const уже = цвета.find(ц => ц.name_ru.toLowerCase() === ru.toLowerCase());
        if (уже) { добавитьСтроку(уже.id); return; }
        const en = $('#pColorEn').value.trim() || await переводЦвета(ru);
        const { data, error } = await Layout.db.from('shop_colors')
            .insert({ name_ru: ru, name_en: en || null, hex: $('#pColorHex').value || null, sort_order: (цвета.at(-1)?.sort_order || 0) + 10 })
            .select('*').single();
        if (error) return Layout.handleError(error, я({ ru: 'Новый цвет', en: 'New colour', hi: 'नया रंग' }));
        цвета.push(data);
        добавитьСтроку(data.id);
    }

    function добавитьСтроку(id) {
        if (!строки.includes(id)) строки.push(id);
        $('#pNewColor').hidden = true;
        $('#pColorRu').value = $('#pColorEn').value = '';
        рисоватьСетку();
    }

    // ---------- сохранение ----------
    async function сохранить() {
        if (занято) return;
        const имя = $('#pName').value.trim();
        if (!имя) return Layout.showNotification(Layout.t('shop_enter_name'), 'warning');
        const цена = Number($('#pPrice').value);
        if ($('#pPrice').value === '' || !(цена >= 0)) return Layout.showNotification(Layout.t('shop_enter_price'), 'warning');
        занято = true;
        $('#pSave').setAttribute('disabled', 'disabled');
        try { await записать(имя, цена); }
        finally { занято = false; $('#pSave').removeAttribute('disabled'); }
    }

    async function записать(имя, цена) {
        const старая = принт ? Number(принт.price) : null;
        const поля = {
            name_ru: имя,
            name_en: $('#pNameEn').value.trim() || null,
            category_id: $('#pCat').value || null,
            price: цена,
            is_active: $('#pActive').checked,
            translit: window.Translit ? Translit.ru(имя).toLowerCase() : имя.toLowerCase(),
            updated_at: new Date().toISOString(),
        };
        let id = принт?.id;
        const ответ = id
            ? await Layout.db.from('shop_prints').update(поля).eq('id', id)
            : await Layout.db.from('shop_prints').insert(поля).select('id').single();
        if (ответ.error) return Layout.handleError(ответ.error, я({ ru: 'Сохранение принта', en: 'Saving print', hi: 'प्रिंट सहेजना' }));
        id = id || ответ.data.id;

        for (const сторона of ['front', 'back']) {
            const файл = фото[сторона];
            if (!файл) continue;
            const имяФайла = `print_${id}_${сторона}_${Date.now()}.jpg`;
            const { error } = await Layout.db.storage.from('shop-photos')
                .upload(имяФайла, файл, { contentType: файл.type || 'image/jpeg', cacheControl: '3600' });
            if (error) { Layout.showNotification(Layout.t('shop_photo_failed') + ' ' + error.message, 'warning'); continue; }
            const { data: { publicUrl } } = Layout.db.storage.from('shop-photos').getPublicUrl(имяФайла);
            await Layout.db.from('shop_prints').update({ [`photo_${сторона}_url`]: publicUrl }).eq('id', id);
        }

        // цена размера: вписанная под размером, иначе цена принта
        const ценаРазмера = р => цены[р]?.правили && цены[р].value !== '' ? Number(цены[р].value) : цена;

        // новые клетки: источник и сигнал — как у остальных клеток принта
        const образец = клетки[0];
        const вернуть = [...новые].map(к => { const [ц, р] = к.split('|'); return скрытая(ц, р); }).filter(Boolean);
        for (const к of вернуть) {
            const { error } = await Layout.db.from('shop_items').update({ is_active: true, updated_at: new Date().toISOString() }).eq('id', к.id);
            if (error) return Layout.handleError(error, я({ ru: 'Вернуть размер', en: 'Restore size', hi: 'साइज़ वापस' }));
        }
        const вставить = [...новые].filter(к => { const [ц, р] = к.split('|'); return !скрытая(ц, р); }).map(к => {
            const [ц, р] = к.split('|');
            return { print_id: id, color_id: ц, size_id: р, name_ru: имя, price: ценаРазмера(р),
                source: образец?.source || 'purchase', min_qty: образец?.min_qty ?? 0, is_active: true };
        });
        if (вставить.length) {
            const { error } = await Layout.db.from('shop_items').insert(вставить);
            if (error) return Layout.handleError(error, я({ ru: 'Новые размеры', en: 'New sizes', hi: 'नए साइज़' }));
        }

        // убранные размеры: без истории — удалить, с историей — снять с продажи (остаток ноль)
        for (const кид of убрать) {
            const { error: нельзя } = await Layout.db.rpc('shop_delete_item', { p_item: кид });
            if (!нельзя) continue;
            const { error } = await Layout.db.from('shop_items').update({ is_active: false, updated_at: new Date().toISOString() }).eq('id', кид);
            if (error) return Layout.handleError(error, я({ ru: 'Убрать размер', en: 'Remove size', hi: 'साइज़ हटाएँ' }));
        }

        // цены существующих клеток: правленый размер — всем его клеткам; новая цена
        // принта — тем клеткам, что стояли по старой цене принта
        const обновить = [];
        for (const к of клетки) {
            const правили = цены[к.size_id]?.правили;
            const нужно = правили ? ценаРазмера(к.size_id)
                : (старая !== null && старая !== цена && Number(к.price) === старая) ? цена : null;
            if (нужно !== null && Number(к.price) !== нужно) обновить.push([к.id, нужно]);
        }
        for (const [кид, ц] of обновить) {
            const { error } = await Layout.db.from('shop_items').update({ price: ц, updated_at: new Date().toISOString() }).eq('id', кид);
            if (error) return Layout.handleError(error, я({ ru: 'Цена размера', en: 'Size price', hi: 'साइज़ मूल्य' }));
        }

        printModal.close();
        Layout.showNotification(Layout.t('shop_saved'), 'success');
        await после?.();
    }

    function слушать() {
        $('#printModal').addEventListener('click', ev => {
            const b = ev.target.closest('button');
            if (!b) return;
            if (b.dataset.add) {
                новые.has(b.dataset.add) ? новые.delete(b.dataset.add) : новые.add(b.dataset.add);
                return рисоватьСетку();
            }
            if (b.dataset.cell) { printModal.close(); return открытьТовар?.(b.dataset.cell); }
            if (b.dataset.rm) {
                убрать.has(b.dataset.rm) ? убрать.delete(b.dataset.rm) : убрать.add(b.dataset.rm);
                return рисоватьСетку();
            }
            if (b.id === 'pRemoveMode') { режимУбрать = !режимУбрать; return рисоватьСетку(); }
            if (b.id === 'pSave') return сохранить();
            if (b.id === 'pColorAdd') return новыйЦвет();
        });
        $('#pAddColor').addEventListener('change', ev => {
            const v = ev.target.value;
            ev.target.value = '';
            if (v === '__new') { $('#pNewColor').hidden = false; $('#pColorRu').focus(); return; }
            if (v) добавитьСтроку(v);
        });
        $('#pColorRu').addEventListener('change', async ev => {
            const ru = ev.target.value.trim();
            const найден = ru && поСловарю(ru);
            if (найден) $('#pColorHex').value = найден[2];
            if (ru && !$('#pColorEn').value.trim()) $('#pColorEn').value = await переводЦвета(ru);
        });
        // английское название принта — автопереводом, пока его не правили руками
        $('#pName').addEventListener('change', async ev => {
            const ru = ev.target.value.trim();
            const en = $('#pNameEn').value.trim();
            if (ru && (!en || en === ruБыло)) {
                $('#pNameEn').value = /[а-яё]/i.test(ru) ? await AutoTranslate.translate(ru, 'ru', 'en') : ru;
            }
            ruБыло = ru;
        });
        $('#pPrice').addEventListener('input', () => рисоватьСетку());
        $('#pGrid').addEventListener('input', ev => {
            const р = ev.target.dataset.sizePrice;
            if (р) цены[р] = { value: ev.target.value, правили: true };
        });
        for (const сторона of ['front', 'back']) {
            $(`#pFile_${сторона}`).addEventListener('change', async ev => {
                const файл = ev.target.files?.[0];
                ev.target.value = '';
                if (!файл) return;
                const снимок = await PhotoEditor.open(файл, { соотношение: 1.5 });
                if (!снимок) return;
                фото[сторона] = снимок;
                рисоватьФото();
            });
        }
    }

    return { загрузитьПринты, открыть, слушать, цвета: () => цвета, размеры: () => размеры };
})();
