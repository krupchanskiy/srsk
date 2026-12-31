-- Меню Финансов в две полосы: названия групп верхней строки (ВГ 31.12.2026)
insert into translations (key, ru, en, hi) values
    ('nav_fin_daily', 'Каждый день', 'Every day', 'रोज़ाना'),
    ('nav_fin_payouts', 'Выплаты', 'Payouts', 'भुगतान'),
    ('nav_fin_accounts_group', 'Счета', 'Accounts', 'खाते'),
    ('nav_fin_reports', 'Отчёты', 'Reports', 'रिपोर्ट')
on conflict (key) do nothing;
