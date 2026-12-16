/**
 * Окно удаления места (ВГ 16.12.2026). Вместо простого confirm:
 *  - «Не приехал?» — кнопка «Не приехал / отказ» (если вызывающий её дал): место не удаляется,
 *    открывается экран отметки, он сам снимает бронь, регистрацию и сделку (мигр. 570);
 *  - регистрация на событие, у которой после удаления не останется мест
 *    (resident_delete_reg_check, мигр. 890): оставить (поставят заново / удаляют временно)
 *    или снять. Авторегистрация (завела шахматка) — по умолчанию «снять», ручная — «оставить».
 *    Есть деньги по событию или живая сделка — снять нельзя, только пояснение.
 *
 * const r = await ResidentDeleteGuard.ask({ residentIds, question, noShow });
 *   r.ok — удалять; r.noShow — нажали «Не приехал» (вызывающий открывает свой экран);
 *   после удачного удаления: await ResidentDeleteGuard.applyRegs(r.regs)
 */
const ResidentDeleteGuard = (() => {
    const tf = (k, f) => { const v = Layout.t(k); return v && v !== k ? v : f; };
    const e = s => Layout.escapeHtml(s ?? '');
    let dlg = null;

    function ensureDialog() {
        if (dlg) return dlg;
        dlg = document.createElement('dialog');
        dlg.className = 'modal';
        dlg.innerHTML = `<div class="modal-box max-w-lg">
            <h3 class="font-bold text-lg mb-3" data-rdg="q"></h3>
            <div data-rdg="noshow" class="hidden mb-3 p-3 rounded-lg border border-warning/50 bg-warning/10 text-sm"></div>
            <div data-rdg="regs" class="hidden mb-3 text-sm"></div>
            <div class="modal-action">
                <button type="button" class="btn btn-ghost" data-rdg="cancel">${e(tf('cancel', 'Отмена'))}</button>
                <button type="button" class="btn btn-error" data-rdg="ok">${e(tf('delete', 'Удалить'))}</button>
            </div>
        </div><form method="dialog" class="modal-backdrop"><button>close</button></form>`;
        document.body.appendChild(dlg);
        return dlg;
    }

    // Строка про одного человека: выбор или пояснение, почему снять нельзя
    function personBlock(p, i, many) {
        const кто = many ? `<b>${e(p.name)}</b> — ` : '';
        if (p.has_money || p.has_deal) {
            const why = p.has_money
                ? tf('rdg_has_money', 'есть начисления или оплаты по событию — регистрация остаётся, разберитесь в Финансах')
                : tf('rdg_has_deal', 'есть сделка в CRM — регистрация остаётся, отмена через CRM');
            return `<div class="py-1">${кто}<span class="opacity-70">${e(why)}</span></div>`;
        }
        const снять = p.auto;   // авторегистрацию завела шахматка — по умолчанию снимаем
        return `<div class="py-1">${кто}
            <label class="flex items-start gap-2 cursor-pointer mt-1"><input type="radio" class="radio radio-sm mt-0.5" name="rdg${i}" value="keep" ${снять ? '' : 'checked'}>
                <span>${e(tf('rdg_keep', 'Оставить регистрацию'))} <span class="opacity-60">— ${e(tf('rdg_keep_hint', 'поставлю место заново / удаляю временно; останется в «Предварительном заселении»'))}</span></span></label>
            <label class="flex items-start gap-2 cursor-pointer mt-1"><input type="radio" class="radio radio-sm mt-0.5" name="rdg${i}" value="drop" ${снять ? 'checked' : ''}>
                <span>${e(tf('rdg_drop', 'Снять регистрацию'))} <span class="opacity-60">— ${e(tf('rdg_drop_hint', 'не участвует в событии'))}</span></span></label>
        </div>`;
    }

    async function ask({ residentIds, question, noShow = false }) {
        const ids = (residentIds || []).filter(Boolean);
        const { data, error } = ids.length
            ? await Layout.db.rpc('resident_delete_reg_check', { p_residents: ids })
            : { data: [] };
        if (error) console.warn('resident_delete_reg_check', error);
        const people = data || [];

        const d = ensureDialog();
        d.querySelector('[data-rdg="q"]').textContent = question || tf('confirm_delete_entry', 'Удалить запись?');

        const ns = d.querySelector('[data-rdg="noshow"]');
        ns.classList.toggle('hidden', !noShow);
        ns.innerHTML = noShow ? `<div class="mb-2">${e(tf('rdg_noshow_hint', 'Человек не приехал? Тогда лучше не удалять, а отметить «Не приехал»: место останется в истории, кухня перестанет его считать.'))}</div>
            <button type="button" class="btn btn-sm btn-warning" data-rdg="noshow-btn">${e(tf('timeline_no_show', 'Не приехал / отказ'))}</button>` : '';

        const rg = d.querySelector('[data-rdg="regs"]');
        rg.classList.toggle('hidden', !people.length);
        if (people.length) {
            const событие = [...new Set(people.map(p => p.retreat_name))].join(', ');
            const head = people.length === 1
                ? `${tf('rdg_one', 'У человека есть регистрация на')} «${событие}», ${tf('rdg_no_places', 'других мест на нём не останется')}:`
                : `${tf('rdg_many', 'У этих людей есть регистрация на')} «${событие}», ${tf('rdg_no_places_many', 'других мест на нём не останется')}:`;
            rg.innerHTML = `<div class="font-medium mb-1">${e(head)}</div>` + people.map((p, i) => personBlock(p, i, people.length > 1)).join('');
        } else rg.innerHTML = '';

        return new Promise(resolve => {
            const done = r => { d.close(); resolve(r); };
            d.querySelector('[data-rdg="cancel"]').onclick = () => done({ ok: false });
            d.onclose = () => resolve({ ok: false });   // крестик/фон; повторный resolve не сработает
            const nb = d.querySelector('[data-rdg="noshow-btn"]');
            if (nb) nb.onclick = () => done({ ok: false, noShow: true });
            d.querySelector('[data-rdg="ok"]').onclick = () => {
                const regs = [];
                people.forEach((p, i) => {
                    const v = d.querySelector(`input[name="rdg${i}"]:checked`)?.value;
                    if (v === 'drop') regs.push({ ids: p.regs, auto: p.auto });
                });
                done({ ok: true, regs });
            };
            d.showModal();
        });
    }

    // Снять выбранные регистрации: авторегистрацию — как делает триггер при перестановке места
    // (is_deleted, новое место на событие её вернёт), ручную — статусом «Отменён»
    async function applyRegs(regs) {
        for (const r of regs || []) {
            const q = Layout.db.from('retreat_registrations');
            const { error } = await (r.auto ? q.update({ is_deleted: true }) : q.update({ status: 'cancelled' })).in('id', r.ids);
            if (error) Layout.handleError(error, tf('rdg_drop', 'Снять регистрацию'));
        }
    }

    return { ask, applyRegs };
})();
