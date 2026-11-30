-- 844: «Остаётся как гость с …» (ВГ 29.11.2026, группа БЧС). Человек из группы/ретрита
-- остаётся дальше за свой счёт: проживание делится на дату — часть ретрита до неё,
-- с неё — продолжение «Гость» без ретрита (гость без события). continues_from у продолжения
-- указывает на первую часть: шахматка рисует их одной полосой со сменой цвета,
-- «Выселить» закрывает обе. Человек передумал — меняют дату выезда у продолжения.
-- Внешний ключ не ставим: вторая ссылка residents→residents ломает встраивания PostgREST
-- (как с payer_id, 797); удалили первую часть — продолжение просто живёт само.

alter table public.residents add column if not exists continues_from uuid;
comment on column public.residents.continues_from is
  'Продолжение проживания: id первой части (ретрит/группа до даты). Одна полоса в шахматке (844)';
create index if not exists residents_continues_from_idx on public.residents (continues_from) where continues_from is not null;

insert into translations (key, ru, en, hi) values
  ('timeline_extend_btn', 'Остаётся как гость', 'Stays on as guest', 'अतिथि के रूप में रुकेगा'),
  ('timeline_extend_title', 'Остаётся как гость без события', 'Stays on as a guest (no event)', 'बिना कार्यक्रम अतिथि के रूप में रुकेगा'),
  ('timeline_extend_hint', 'До этой даты — как сейчас, с неё — гость без события за свой счёт. В шахматке одна полоса, «Выселить» закроет обе части. Уедет раньше — поменяйте дату выезда у части «Гость».', 'Until this date — as now, from it — a self-paying guest. One bar in the timeline; “Check out” closes both parts. Leaving earlier — change the check-out date of the guest part.', 'इस तिथि तक — जैसा अभी, इससे — स्वयं भुगतान करने वाला अतिथि। चार्ट में एक पट्टी; «चेक-आउट» दोनों भाग बंद करेगा।'),
  ('timeline_extend_from', 'Гость с', 'Guest from', 'अतिथि से'),
  ('timeline_extend_meals', 'Прасад у нас', 'Prasad with us', 'हमारे यहाँ प्रसाद'),
  ('timeline_extend_save', 'Продлить', 'Extend', 'बढ़ाएँ'),
  ('timeline_self_from', 'сам с {date}', 'self from {date}', '{date} से स्वयं'),
  ('timeline_extended_info', 'С {date} — гость без события, выезд {out}', 'From {date} — guest (no event), check-out {out}', '{date} से — अतिथि, चेक-आउट {out}'),
  ('timeline_extended_from', 'До {date} — {name}', 'Until {date} — {name}', '{date} तक — {name}'),
  ('timeline_extend_bad_from', 'Дата «Гость с» — после заезда и не позже нынешнего выезда {date}', '“Guest from” must be after check-in and not later than current check-out {date}', '«अतिथि से» चेक-इन के बाद और {date} से पहले होना चाहिए'),
  ('timeline_checkout_before_guest', 'Выезд не позже {date} — это ещё часть ретрита. Уберите продление (Удалить у части «Гость») или выберите дату позже.', 'Check-out by {date} is still the retreat part. Remove the extension (Delete on the guest part) or pick a later date.', '{date} तक चेक-आउट अभी रिट्रीट भाग है।')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi;
