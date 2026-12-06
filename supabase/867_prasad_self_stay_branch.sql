-- 867: «Прасад» — гости без события без номера (живут не у нас) отдельной веткой (ВГ 06.12.2026)
insert into translations (key, ru, en, hi)
select v.key, v.ru, v.en, v.hi from (values
    ('prasad_branch_none_self', 'Гости без события — самостоятельное проживание',
     'Guests without event — self-accommodation', 'बिना आयोजन के अतिथि — स्व-आवास')
) v(key, ru, en, hi) where not exists (select 1 from translations t where t.key = v.key);
