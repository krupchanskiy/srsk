-- 893: Form III — напоминание по анкетам людей, которые живут не у нас (ВГ 16.12, Ананда Вардхана Свами)
-- Анкета висит на портале невыписанной; срок 180 дней от регистрации. За 7 дней до конца — вопрос «что делаем?»
-- во вкладке «Выписка» Form III: выписать («выезд был»), оставить ещё (напомнить с даты), продлить (новая регистрация —
-- счёт 180 дней заново), живёт у нас (привязать к проживанию в шахматке).
alter table public.form3_entries
    add column if not exists outside_since date,
    add column if not exists outside_remind_on date;

comment on column public.form3_entries.outside_since is 'Живёт не у нас: дата новой регистрации после «Продлить» — 180 дней считаются от неё (иначе от submitted_at / arrival_date)';
comment on column public.form3_entries.outside_remind_on is 'Живёт не у нас: «Оставить ещё» — снова спросить «что делаем?» с этой даты';
