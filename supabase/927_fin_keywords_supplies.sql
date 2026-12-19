-- 927: перлит, поддоны, сетка — «Расходные материалы» (решение ВГ 19.12.2026)
update fin_categories set keywords = keywords || array['перлит','поддон','сетк'] where code = 'dept_supplies';
