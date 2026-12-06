-- 865: предупреждение о двойном учёте — заявка на питание (без имён) и те же люди
-- в шахматке с питанием (Зябловы, ВГ 06.12.2026). Сравнение по фамилии — MealGroupEditor.findDoubles.
-- И отлучка на странице «Прасад».
insert into translations (key, ru, en, hi)
select v.key, v.ru, v.en, v.hi
  from (values
    ('mge_double_ask',
     'Похоже, эти люди уже стоят в шахматке с питанием — кухня посчитает их дважды:',
     'These people seem to be in the timeline with meals already — the kitchen will count them twice:',
     'लगता है ये लोग पहले से भोजन के साथ टाइमलाइन में हैं — रसोई इन्हें दो बार गिनेगी:'),
    ('mge_double_ask_end', 'Всё равно сохранить заявку?', 'Save the request anyway?', 'फिर भी अनुरोध सहेजें?'),
    ('prasad_double_meal', 'Заявка на питание и те же люди в шахматке', 'Meal request and the same people in the timeline', 'भोजन अनुरोध और वही लोग टाइमलाइन में'),
    ('prasad_double_meal_hint',
     'кухня считает их дважды — уберите заявку или людей из шахматки',
     'the kitchen counts them twice — remove the request or the people from the timeline',
     'रसोई इन्हें दो बार गिनती है — अनुरोध या टाइमलाइन से लोगों को हटाएँ'),
    -- «Прасад»: в день отлучки вместо галочки — прочерк и «Отлучка до …» (Ниламани Прия, 06.12)
    ('prasad_skip_hint', 'Снято отлучкой в шахматке', 'Removed by an absence in the timeline', 'टाइमलाइन में अनुपस्थिति से हटाया गया'),
    ('prasad_skip_until', 'Отлучка до', 'Away until', 'अनुपस्थित तक')
  ) v(key, ru, en, hi)
 where not exists (select 1 from translations t where t.key = v.key);
