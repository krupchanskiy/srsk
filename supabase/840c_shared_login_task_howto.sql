-- 840c: в задаче «Один вход на …» — где это сделать самой (право manage_duplicates, 840).
-- Строка добавляется в автоматику (839) и в 5 задач, поставленных 29.11.

do $mig$
declare v_def text; v_new text;
begin
  v_def := pg_get_functiondef('public.crm_create_shared_login_tasks()'::regprocedure);
  v_new := replace(v_def,
    $s$|| 'Ответ напишите в комментарии при закрытии задачи.',$s$,
    $s$|| 'Как узнаете — сделайте сами: в сделке «Профиль» → карточка человека → плашка «Возможно, одно лицо»: «Один человек — слить», «Семья…» или «Это разные люди» (спросит, чей вход).',$s$);
  if v_new = v_def then raise exception '840c: замена не нашлась'; end if;
  execute v_new;
end
$mig$;

update public.crm_tasks
   set description = replace(description, 'Ответ напишите в комментарии при закрытии задачи.',
       'Как узнаете — сделайте сами: в сделке «Профиль» → карточка человека → плашка «Возможно, одно лицо»: «Один человек — слить», «Семья…» или «Это разные люди» (спросит, чей вход).')
 where id in ('024a58af-a279-42f0-ab7d-49d5e77cb72f', 'e7e1789d-3526-4909-90b5-8319586cecfb',
              'bd4ea34b-7809-4e14-bffd-b2823fc556f5', '1769f426-03d5-4af0-9dc8-7a842ede928a',
              '96f13a26-93f7-4c8d-a245-d1f6f0ceb69d')
   and completed_at is null;
