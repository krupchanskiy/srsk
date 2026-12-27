// «Цвета» над «Шахматкой» и «Расписанием»: наведение показывает список, нажатие оставляет открытым
document.addEventListener('click', ev => {
    const btn = document.querySelector('.bt-colors > button');
    if (!btn) return;
    if (btn.contains(ev.target)) btn.setAttribute('aria-expanded', btn.getAttribute('aria-expanded') !== 'true');
    else if (!ev.target.closest('.bt-pop')) btn.setAttribute('aria-expanded', 'false');
});
document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape') document.querySelector('.bt-colors > button')?.setAttribute('aria-expanded', 'false');
});
