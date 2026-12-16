-- 891: Form III — «живёт не у нас, Form III подаём мы» (ВГ 16.12, Нандасута дас)
-- Человек живёт на стороне и не питается: в шахматку его не ставим (иначе попадёт в прасад),
-- анкета висит на портале невыписанной до его отъезда — в сверке это не расхождение.
-- Уедет — вписать «выезд был», анкета уйдёт на портал вместе с остальными.
alter table public.form3_entries
    add column if not exists lives_outside boolean not null default false;

comment on column public.form3_entries.lives_outside is 'Живёт не у нас, без проживания в шахматке, Form III подаём мы: в сверке с порталом — не расхождение';
