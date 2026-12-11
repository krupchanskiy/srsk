-- Разово (ВГ, 11.12.2026): 18 сообщений из чатов, которые сторнировали и перепровели
-- без привязки к заявке — в чате висел 👎, хотя трата учтена. Привязка новых операций
-- к заявке ставит 👍 через триггер 884.
-- Не трогаем (👎 верный): бакалея 40 775 и молочка Гошалы 241 665 — повторы;
-- продукты в Матхуре 28 571 — отменены по просьбе Сундары Рупы;
-- «зп Папе 29 800» — Ашиш прислал исправленное сообщение 28 600, у него свой 👍.
-- Не трогаем (не перепроведены, решает ВГ): Гест-хаус → Джамбала Малика 15 000 и 200 (сторно 21.10).
INSERT INTO public.tg_draft_operations (draft_id, operation_id, role, seq)
SELECT v.draft_id::uuid, v.op::uuid, v.role, 2
  FROM (VALUES
  ('05b8e74c-0dfe-41d6-98a6-62e8236f9299','f59fec83-b78c-44f9-b39e-83af1ee50c80','transfer'),
  ('05b8e74c-0dfe-41d6-98a6-62e8236f9299','bb48a9c5-0f18-4672-b628-e332ce5ac845','dept_expense'),
  ('15a15007-9d65-48de-b25f-d51b9eacaf71','bdd9fd69-698c-483b-ac22-242c22323780','transfer'),
  ('2d2f627d-2cb4-444b-aeb2-765ce12038a8','4df62d87-70e1-4c7a-a504-875fce3d7999','transfer'),
  ('2d2f627d-2cb4-444b-aeb2-765ce12038a8','ecb7c788-516c-40c2-91d2-327e441a61cb','dept_expense'),
  ('3e12a789-53a4-4de1-98c3-727e5bed1ed7','7bdd2e93-27d9-4100-8daf-c6620cfa1829','transfer'),
  ('3e12a789-53a4-4de1-98c3-727e5bed1ed7','84650701-898f-4c02-904a-f427d683a020','dept_expense'),
  ('68780cfc-9273-4c95-935f-a673cab5736e','6a1f3c2e-8d4b-4e7a-9c11-0b5d2f7e6a04','transfer'),
  ('68780cfc-9273-4c95-935f-a673cab5736e','6a1f3c2e-8d4b-4e7a-9c11-0b5d2f7e6a05','dept_expense'),
  ('7c812341-c0ce-4437-8071-16c2b69f9eab','dce9c82b-8db3-435c-b43b-1c5737a761dc','transfer'),
  ('7e3863b8-70b7-4aed-9caa-967a51de7ff1','5b1e2c40-1a14-4c7e-9a2e-14102026a002','transfer'),
  ('889ac995-4a80-4402-9e7b-679eab61aafd','c7a51000-0000-4000-8000-000000000004','transfer'),
  ('889ac995-4a80-4402-9e7b-679eab61aafd','c7a51000-0000-4000-8000-000000000005','dept_expense'),
  ('906f687a-5449-475f-bf8e-1a89edc5c9c5','a5115000-0000-4000-8000-000000000003','transfer'),
  ('94e20df5-523f-49a3-9d2a-c4776429a4d8','a5115000-0000-4000-8000-000000000004','transfer'),
  ('954d4614-8b23-4149-9586-63476f76dddd','b5097000-0000-4000-8000-000000000003','transfer'),
  ('954d4614-8b23-4149-9586-63476f76dddd','b5097000-0000-4000-8000-000000000004','dept_expense'),
  ('9b24da42-1380-4513-8865-43686f11a827','56b8f04d-a1de-4fa0-9146-84669d790fab','transfer'),
  ('9b8e6f49-e339-476f-87b7-d3d43aee2a11','04634350-0657-4098-ab03-df9a0c7feabc','transfer'),
  ('dc150716-d091-4705-8530-2bc25c1ba995','6a1f3c2e-8d4b-4e7a-9c11-0b5d2f7e6a02','transfer'),
  ('dc5657f9-b43d-4839-b26b-2afbf941c9b4','2945a99d-d889-4182-b301-ad5c934e12af','transfer'),
  ('dc5657f9-b43d-4839-b26b-2afbf941c9b4','53a45206-2599-47cd-8b4e-dd6f25a4730a','dept_expense'),
  ('f40bde13-ced2-4fa3-a232-0307b1351b00','a1d0c2e0-0412-4c01-9a01-000000000011','transfer'),
  ('f40bde13-ced2-4fa3-a232-0307b1351b00','a1d0c2e0-0412-4c01-9a01-000000000012','dept_expense'),
  ('029e0061-5c40-4430-896a-ea0a539c9b26','d128500f-0000-4000-8000-000000000002','transfer'),
  ('029e0061-5c40-4430-896a-ea0a539c9b26','d128500f-0000-4000-8000-000000000003','dept_expense'),
  ('9406debf-4c00-496d-9a2f-95e23023cd9d','a1d0c2e0-0412-4c01-9a01-000000000021','transfer'),
  ('9406debf-4c00-496d-9a2f-95e23023cd9d','a1d0c2e0-0412-4c01-9a01-000000000022','dept_expense'),
  ('9406debf-4c00-496d-9a2f-95e23023cd9d','a1d0c2e0-0412-4c01-9a01-000000000031','transfer'),
  ('9406debf-4c00-496d-9a2f-95e23023cd9d','a1d0c2e0-0412-4c01-9a01-000000000032','dept_expense')
  ) v(draft_id, op, role)
 -- только операции в силе и ещё не привязанные ни к какой заявке
 WHERE EXISTS (SELECT 1 FROM public.fin_operations o WHERE o.id = v.op::uuid AND NOT o.is_reversed AND o.type::text <> 'reversal')
   AND NOT EXISTS (SELECT 1 FROM public.tg_draft_operations x WHERE x.operation_id = v.op::uuid)
   AND NOT EXISTS (SELECT 1 FROM public.tg_drafts x WHERE x.operation_id = v.op::uuid)
ON CONFLICT DO NOTHING;
