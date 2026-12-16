// Залог мероприятия (ВГ 16.12, мигр. 887): деньги, которые держим до конца события.
// Не доход и не расход; исходы — зачесть в оплату организатору, удержать (доход), вернуть.
// Показывается в окне «Начислить группе» и в карточке организатора
const FinBail = (() => {
    const e = s => Layout.escapeHtml(s ?? '');
    const money = (v, c) => FinUtils.fmtMoney(v, c);
    const дата = s => s ? `${s.slice(8, 10)}.${s.slice(5, 7)}` : '';

    async function load(retreatId) {
        const { data, error } = await Layout.db.rpc('fin_bail_get', { p_retreat: retreatId });
        if (error) return null;
        return data;
    }

    // Итог по валютам: держим / зачтено / удержано / возвращено
    function summary(d) {
        const by = {};
        for (const x of d?.items || []) {
            const s = by[x.currency] ||= { held: 0, applied: 0, retained: 0, returned: 0, bail: 0 };
            if (x.kind === 'bail') s.bail += Number(x.amount);
            if (x.kind === 'applied') s.applied += Number(x.amount);
            if (x.kind === 'retained') s.retained += Number(x.amount);
            if (x.kind === 'return') s.returned += Number(x.amount);
        }
        for (const [c, s] of Object.entries(by)) s.held = Number(d.held?.[c]) || 0;
        return by;
    }

    // ctx: { retreatId, payerId, payerName, onChange }
    async function render(el, ctx) {
        if (!el) return;
        const d = await load(ctx.retreatId);
        if (!d?.items?.length) { el.innerHTML = ''; return; }
        const by = summary(d);
        const история = d.items.filter(x => x.kind !== 'bail').map(x => `<li>${дата(x.occurred_on)} — ${
            x.kind === 'applied' ? `зачтено в оплату ${e(x.participant || '')}`
            : x.kind === 'retained' ? `удержано${x.comment ? `: ${e(x.comment)}` : ''}`
            : `возвращено${x.comment && x.comment !== 'Возврат залога' ? `: ${e(x.comment)}` : ''} · ${e(x.account_name)}`
        } <span class="font-mono">${money(x.amount, x.currency)}</span></li>`).join('');
        const приходы = d.items.filter(x => x.kind === 'bail' && !x.reason)
            .map(x => `${дата(x.occurred_on)}, ${e(x.account_name)}${x.comment ? ` — ${e(x.comment)}` : ''}`).join('; ');
        el.innerHTML = Object.entries(by).map(([c, s]) => `
            <div class="border border-warning/40 bg-warning/5 rounded-lg p-2 text-sm">
                <div class="flex flex-wrap items-center gap-2">
                    <span class="font-semibold">Залог</span>
                    ${s.held > 0 ? `<span>держим <b class="font-mono">${money(s.held, c)}</b></span>` : '<span class="opacity-70">весь залог разобран</span>'}
                    ${приходы ? `<span class="text-xs opacity-60">(${приходы})</span>` : ''}
                    ${s.held > 0 ? `<span class="ml-auto flex gap-1">
                        <button type="button" class="btn btn-xs btn-primary" data-bail="apply" data-cur="${c}" ${ctx.payerId ? '' : 'disabled title="Сначала назначьте организатора"'}>Зачесть в оплату</button>
                        <button type="button" class="btn btn-xs" data-bail="retain" data-cur="${c}">Удержать</button>
                        <button type="button" class="btn btn-xs" data-bail="return" data-cur="${c}">Вернуть</button>
                    </span>` : ''}
                </div>
                <div class="text-xs opacity-60">Залог — не доход: держим до конца мероприятия, потом зачитываем в оплату, удерживаем за ущерб или возвращаем</div>
                ${история ? `<ul class="text-xs mt-1 list-disc ml-4">${история}</ul>` : ''}
            </div>`).join('');
        el.onclick = ev => {
            const b = ev.target.closest('[data-bail]');
            if (b) open(b.dataset.bail, b.dataset.cur, d, ctx);
        };
    }

    function dialog() {
        let dlg = document.getElementById('finBailDlg');
        if (dlg) return dlg;
        dlg = document.createElement('dialog');
        dlg.id = 'finBailDlg';
        dlg.className = 'modal';
        dlg.innerHTML = `<div class="modal-box max-w-md"><h3 class="font-bold text-lg mb-2" id="fbTitle"></h3>
            <div id="fbHint" class="text-sm opacity-70 mb-3"></div><div id="fbBody" class="space-y-2"></div>
            <div class="modal-action"><button type="button" class="btn btn-sm" data-fb-close>Отмена</button>
            <button type="button" class="btn btn-sm btn-primary" id="fbOk"></button></div></div>`;
        document.body.appendChild(dlg);
        dlg.addEventListener('click', ev => { if (ev.target.closest('[data-fb-close]')) dlg.close(); });
        return dlg;
    }

    function open(mode, cur, d, ctx) {
        const held = Number(d.held?.[cur]) || 0;
        // зачёт и удержание режут приход «Залог»: берём самый крупный в этой валюте
        const bail = d.items.filter(x => x.kind === 'bail' && x.currency === cur)
            .sort((a, b) => Number(b.amount) - Number(a.amount))[0];
        const max = mode === 'return' ? held : Math.min(held, Number(bail?.amount) || 0);
        const dlg = dialog();
        const поле = (id, label, html) => `<label class="form-control"><span class="label-text text-sm">${label}</span>${html}</label>`;
        document.getElementById('fbTitle').textContent =
            mode === 'apply' ? 'Зачесть залог в оплату' : mode === 'retain' ? 'Удержать из залога' : 'Вернуть залог';
        document.getElementById('fbHint').innerHTML = mode === 'apply'
            ? `Залог станет платежом <b>${e(ctx.payerName || '')}</b> и уменьшит долг группы. Тот же счёт и дата, что у залога`
            : mode === 'retain' ? 'Удержанное — доход ШРСК («Удержание из залога»). Остальное остаётся залогом'
            : 'Выдача денег — не расход: в «Итогах» не считается';
        document.getElementById('fbBody').innerHTML =
            поле('fbAmount', `Сумма (держим ${money(held, cur)})`, `<input type="number" id="fbAmount" class="input input-bordered input-sm" min="0" max="${max}" step="1" value="${max}">`) +
            (mode === 'retain' ? поле('fbWhy', 'За что удерживаем', '<input type="text" id="fbWhy" class="input input-bordered input-sm" placeholder="например: разбитая посуда на кухне">') : '') +
            (mode === 'return' ? поле('fbAcc', 'С какого счёта выдали', `<select id="fbAcc" class="select select-bordered select-sm">${FinUtils.accountOptions(bail?.account_id, a => a.currency_code === cur)}</select>`)
                + поле('fbDate', 'Дата', `<input type="date" id="fbDate" class="input input-bordered input-sm" value="${FinUtils.todayISO()}">`)
                + поле('fbCmt', 'Комментарий', '<input type="text" id="fbCmt" class="input input-bordered input-sm" placeholder="кому, как">') : '');
        const ok = document.getElementById('fbOk');
        ok.textContent = mode === 'apply' ? 'Зачесть' : mode === 'retain' ? 'Удержать' : 'Вернуть';
        const reqId = FinUtils.newRequestId();
        ok.onclick = async () => {
            const amount = Number(document.getElementById('fbAmount').value) || 0;
            if (amount <= 0 || amount > max + 0.001) { Layout.showNotification(`Сумма от 1 до ${money(max, cur)}`, 'warning'); return; }
            let res;
            ok.disabled = true;
            if (mode === 'return') {
                res = await FinUtils.rpc('fin_bail_return', { request_id: reqId, retreat_id: ctx.retreatId,
                    account_id: document.getElementById('fbAcc').value, amount,
                    occurred_on: document.getElementById('fbDate').value, comment: document.getElementById('fbCmt').value });
            } else {
                const why = document.getElementById('fbWhy')?.value.trim();
                if (mode === 'retain' && !why) { ok.disabled = false; Layout.showNotification('Напишите, за что удерживаем', 'warning'); return; }
                res = await FinUtils.rpc('fin_bail_settle', { request_id: reqId, operation_id: bail.operation_id,
                    apply_amount: mode === 'apply' ? amount : 0, payer_id: mode === 'apply' ? ctx.payerId : null,
                    retain_amount: mode === 'retain' ? amount : 0, retain_reason: mode === 'retain' ? why : null });
            }
            ok.disabled = false;
            if (!res?.ok) { Layout.showNotification(res?.error?.message || 'Ошибка', 'error'); return; }
            dlg.close();
            Layout.showNotification(mode === 'apply' ? 'Залог зачтён в оплату' : mode === 'retain' ? 'Удержано из залога' : 'Залог возвращён', 'success');
            await FinUtils.reloadAccounts?.();
            ctx.onChange?.();
        };
        dlg.showModal();
    }

    return { load, summary, render };
})();
window.FinBail = FinBail;
