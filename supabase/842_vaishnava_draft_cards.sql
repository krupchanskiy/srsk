-- 842: черновые карточки (ВГ 29.11.2026). Каждый, кто у нас живёт, — карточка в справочнике,
-- а не «имя без карточки» на месте шахматки. Новый человек из брони или списка группы заводится
-- черновой карточкой (is_draft): в ней имя и что было в списке; паспорт и гражданство
-- дописываются потом (Form III). Пометка снимается сама, когда есть и номер паспорта
-- (vaishnava_documents.passport_number), и гражданство (vaishnavas.citizenship).
-- В «Гостях» справочника — вкладки «Полные» / «Черновые» со счётчиками.

alter table public.vaishnavas add column if not exists is_draft boolean not null default false;
comment on column public.vaishnavas.is_draft is
  'Черновая карточка: заведена из брони/списка группы, нет паспорта или гражданства. Снимается сама (842)';
create index if not exists vaishnavas_is_draft_idx on public.vaishnavas (is_draft) where is_draft;

-- Карточка полная: есть гражданство и номер паспорта
create or replace function public.vaishnava_is_complete(p_id uuid, p_citizenship text)
returns boolean language sql stable security definer set search_path = public as $$
    select nullif(trim(p_citizenship), '') is not null
       and exists (select 1 from vaishnava_documents d
                    where d.vaishnava_id = p_id and nullif(trim(d.passport_number), '') is not null);
$$;

-- В карточке вписали гражданство (паспорт уже есть) — пометка снимается
create or replace function public.trg_vaishnavas_draft_complete()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if new.is_draft and vaishnava_is_complete(new.id, new.citizenship) then
        new.is_draft := false;
    end if;
    return new;
end $$;

drop trigger if exists trg_vaishnavas_draft_complete on public.vaishnavas;
create trigger trg_vaishnavas_draft_complete
    before update of citizenship, is_draft on public.vaishnavas
    for each row execute function public.trg_vaishnavas_draft_complete();

-- Вписали паспорт (гражданство уже есть) — пометка снимается
create or replace function public.trg_documents_draft_complete()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if nullif(trim(new.passport_number), '') is not null then
        update vaishnavas v set is_draft = false
         where v.id = new.vaishnava_id and v.is_draft
           and nullif(trim(v.citizenship), '') is not null;
    end if;
    return new;
end $$;

drop trigger if exists trg_documents_draft_complete on public.vaishnava_documents;
create trigger trg_documents_draft_complete
    after insert or update of passport_number on public.vaishnava_documents
    for each row execute function public.trg_documents_draft_complete();

insert into translations (key, ru, en, hi) values
  ('vaishnavas_cards_all', 'Все', 'All', 'सभी'),
  ('vaishnavas_cards_full', 'Полные карточки', 'Complete cards', 'पूर्ण कार्ड'),
  ('vaishnavas_cards_draft', 'Черновые карточки', 'Draft cards', 'प्रारूप कार्ड'),
  ('vaishnavas_draft_badge', 'черновая', 'draft', 'प्रारूप'),
  ('vaishnavas_draft_hint', 'Черновая карточка — заведена из брони или списка группы. Станет полной, когда будут паспорт и гражданство', 'Draft card — created from a booking or group list. Becomes complete once passport and citizenship are filled', 'प्रारूप कार्ड — बुकिंग या समूह सूची से बना। पासपोर्ट और नागरिकता भरने पर पूर्ण होगा')
on conflict (key) do update set ru = excluded.ru, en = excluded.en, hi = excluded.hi;
