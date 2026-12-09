-- 883: «Приехал раньше сам» (ВГ 09.12.2026, свадьба, ГД №5 и №23) — зеркало «Остаётся как гость» (844).
-- Человек приехал раньше мероприятия: до заезда группы — гость без события за свой счёт,
-- с него — место группы. Первая часть — «Гость» без ретрита, место группы ссылается на неё
-- через continues_from: одна полоса в шахматке, «Выселить» закрывает обе.
-- Отметку о приезде ставят на первой части — место группы получает её само (иначе висит бронью).

create or replace function public.residents_pass_arrival_to_continuation()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.arrived_at is not null and old.arrived_at is null then
    update residents set arrived_at = new.arrived_at,
           status = case when status = 'booked' then 'confirmed' else status end
     where continues_from = new.id and check_in = new.check_out
       and arrived_at is null and status <> 'cancelled';
  elsif new.arrived_at is null and old.arrived_at is not null then
    -- «Не приехал» на первой части снимает и отметку у продолжения, если она пришла отсюда
    update residents set arrived_at = null
     where continues_from = new.id and check_in = new.check_out
       and arrived_at = old.arrived_at and status <> 'checked_out';
  end if;
  return new;
end $$;

drop trigger if exists residents_pass_arrival_to_continuation on public.residents;
create trigger residents_pass_arrival_to_continuation
  after update of arrived_at on public.residents
  for each row when (old.arrived_at is distinct from new.arrived_at)
  execute function public.residents_pass_arrival_to_continuation();

insert into translations (key, ru, en, hi) values
  ('timeline_early_btn', 'Приехал раньше сам', 'Arrived early (self-paid)', 'पहले आए (स्वयं भुगतान)'),
  ('timeline_early_title', 'Приехал раньше — сам за свой счёт', 'Arrived early — self-paid', 'पहले आए — स्वयं भुगतान'),
  ('timeline_early_hint', 'До заезда группы — гость без события за свой счёт, с него — место группы, как сейчас. В шахматке одна полоса, «Выселить» закроет обе части.', 'Until the group check-in — a self-paying guest (no event), from it — the group place as now. One bar in the timeline; “Check out” closes both parts.', 'समूह चेक-इन तक — स्वयं भुगतान अतिथि, उससे — समूह का स्थान। चार्ट में एक पट्टी; «चेक-आउट» दोनों भाग बंद करेगा।'),
  ('timeline_early_link', 'Уже живёт в номере — это он(а):', 'Already staying in the room — this is the person:', 'पहले से कमरे में रह रहे हैं — यह व्यक्ति:'),
  ('timeline_early_link_none', 'Нет, завести новую часть', 'No, create a new part', 'नहीं, नया भाग बनाएँ'),
  ('timeline_early_from', 'Заезд (сам)', 'Check-in (self)', 'चेक-इन (स्वयं)'),
  ('timeline_early_group_from', 'Группа с', 'Group from', 'समूह से'),
  ('timeline_early_bad_from', 'Заезд (сам) — раньше заезда группы {date}', 'Self check-in must be before the group check-in {date}', 'स्वयं चेक-इन समूह चेक-इन {date} से पहले होना चाहिए'),
  ('timeline_early_bad_group_from', '«Группа с» — не раньше {in} и до выезда {out}', '“Group from” — not before {in} and before check-out {out}', '«समूह से» — {in} से पहले नहीं और चेक-आउट {out} से पहले'),
  ('timeline_early_info', 'С {date} — {name}, выезд {out}', 'From {date} — {name}, check-out {out}', '{date} से — {name}, चेक-आउट {out}'),
  ('timeline_guest_no_event', 'гость без события', 'guest (no event)', 'अतिथि (बिना कार्यक्रम)'),
  ('timeline_from_date', 'с {date}', 'from {date}', '{date} से'),
  ('timeline_group_from', '{name} с {date}', '{name} from {date}', '{date} से {name}'),
  ('timeline_checkout_before_group', 'Выезд не позже {date} — до заезда группы. Выселите часть «Гость», а место группы удалите или отдайте другому.', 'Check-out by {date} is before the group check-in. Check out the guest part and delete or reassign the group place.', '{date} तक चेक-आउट समूह चेक-इन से पहले है।')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi;
