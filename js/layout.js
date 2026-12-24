// ==================== LAYOUT.JS ====================
// Общие компоненты: хедер, футер, меню, локации, модули

(function() {
'use strict';

// ==================== CONFIG ====================
// Используем централизованный Supabase клиент из config.js
const db = window.supabaseClient;

const DESKTOP_BP = 1200;
const AB_KITCHEN_SLUG = 'ab-kitchen';

// ==================== MODULES ====================
const modules = {
    kitchen: {
        id: 'kitchen',
        nameKey: 'module_kitchen',
        icon: '🍳',
        hasLocations: true,
        centeredSubmenu: true,   // пунктов много — по центру, а не от первого пункта верхнего меню (ВГ 25.09)
        defaultLocation: 'main',
        defaultPage: 'kitchen/menu.html',
        menuConfig: [
            { id: 'kitchen', items: [
                { id: 'menu', href: 'kitchen/menu.html' },
                { id: 'planner', href: 'kitchen/menu-board.html' },
                { id: 'menu_templates', href: 'kitchen/menu-templates.html' },
                { id: 'recipes', href: 'kitchen/recipes.html' },
                { id: 'products', href: 'kitchen/products.html' },
                { id: 'prices', href: 'kitchen/prices.html' },
                { id: 'cost', href: 'kitchen/cost.html' },
                // все упущения кухни в одном месте (ВГ 04.11)
                { id: 'data_check', href: 'kitchen/data-check.html' },
                // деньги департамента — в его модуле (ВГ 24.10); Кухня или Кафе — по выбранной кухне
                { id: 'dept_account', href: 'kitchen/account.html' }
            ]},
            { id: 'stock', items: [
                { id: 'stock_balance', href: 'stock/stock.html' },
                { id: 'requests', href: 'stock/requests.html' },
                { id: 'receive', href: 'stock/receive.html' },
                { id: 'issue', href: 'stock/issue.html' },
                { id: 'inventory', href: 'stock/inventory.html' },
                { id: 'stock_settings', href: 'stock/stock-settings.html' }
            ]},
            { id: 'team', items: [
                { id: 'vaishnavas_team', href: 'vaishnavas/team.html' }
            ]},
            { id: 'settings', items: [
                { id: 'dictionaries', href: 'kitchen/dictionaries.html' }
            ]}
        ]
    },
    housing: {
        id: 'housing',
        nameKey: 'module_housing',
        icon: '🏠',
        hasLocations: false,
        defaultPage: 'placement/timeline.html',
        menuConfig: [
            { id: 'vaishnavas', items: [
                { id: 'vaishnavas_all', href: 'vaishnavas/index.html' },
                { id: 'vaishnavas_guests', href: 'vaishnavas/guests.html' },
                { id: 'vaishnavas_team', href: 'vaishnavas/team.html' }
            ]},
            { id: 'placement', items: [
                { id: 'retreat_guests', href: 'vaishnavas/retreat-guests.html' },
                { id: 'retreat_prasad', href: 'vaishnavas/retreat-prasad.html' },
                { id: 'preliminary', href: 'vaishnavas/preliminary.html' },
                { id: 'groups', href: 'vaishnavas/groups.html' },
                { id: 'arrivals', href: 'placement/arrivals.html' },
                { id: 'departures', href: 'placement/departures.html' },
                { id: 'transfers', href: 'placement/transfers.html' }
            ]},
            { id: 'reception', items: [
                { id: 'timeline', href: 'placement/timeline.html' },
                { id: 'residents_list', href: 'reception/residents-list.html' },
                { id: 'prasad', href: 'reception/prasad.html' },
                { id: 'floor_plans', href: 'reception/floor-plan.html' },
                { id: 'bookings', href: 'placement/bookings.html' },
                { id: 'cleaning', href: 'reception/cleaning.html' },
                { id: 'form3', href: 'reception/form3.html' }
            ]},
            { id: 'settings', items: [
                { id: 'buildings', href: 'reception/buildings.html' },
                { id: 'rooms', href: 'reception/rooms.html' },
                { id: 'housing_dictionaries', href: 'reception/dictionaries.html' }
            ]}
        ]
    },
    crm: {
        id: 'crm',
        nameKey: 'module_crm',
        icon: '💼',
        hasLocations: false,
        defaultPage: 'crm/index.html',
        menuConfig: [
            { id: 'crm_sales', items: [
                { id: 'crm_kanban', href: 'crm/index.html' },
                { id: 'crm_deals', href: 'crm/deals.html' },
                { id: 'crm_tasks', href: 'crm/tasks.html', badgeKey: 'crm_today_tasks' },
                { id: 'crm_prepayments', href: 'crm/prepayments.html', badgeKey: 'crm_unconfirmed_prepayments' },
                // Шахматка — прямой вход в модуль «Проживание», у ОП только просмотр (ТЗ 1.10)
                { id: 'crm_timeline', href: 'placement/timeline.html' },
                { id: 'crm_retreat_prices', href: 'crm/retreat-prices.html' }
            ]},
            { id: 'crm_analytics', items: [
                { id: 'crm_dashboard', href: 'crm/dashboard.html' },
                { id: 'crm_activity_log', href: 'crm/activity-log.html' }
            ]},
            { id: 'crm_settings', items: [
                { id: 'crm_services', href: 'crm/services.html' },
                { id: 'crm_currencies', href: 'crm/currencies.html' },
                { id: 'crm_tags', href: 'crm/tags.html' },
                { id: 'crm_templates', href: 'crm/templates.html' },
                { id: 'crm_task_templates', href: 'crm/task-templates.html' },
                { id: 'crm_managers', href: 'crm/managers.html' },
                { id: 'crm_utm_links', href: 'crm/utm-links.html' }
            ]}
        ]
    },
    finance: {
        id: 'finance',
        nameKey: 'module_finance',
        icon: '💰',
        hasLocations: false,
        defaultPage: 'finance/index.html',
        // меню колонками по смыслу; строкой не разворачиваем и на широком экране — структура видна сразу (ВГ 24.12)
        menuGroups: {
            daily:    { ru: 'Каждый день', en: 'Every day', hi: 'रोज़ाना' },
            payouts:  { ru: 'Выплаты', en: 'Payouts', hi: 'भुगतान' },
            accounts: { ru: 'Счета', en: 'Accounts', hi: 'खाते' },
            reports:  { ru: 'Отчёты', en: 'Reports', hi: 'रिपोर्ट' }
        },
        menuConfig: [
            { id: 'fin_main', group: 'daily', items: [
                { id: 'fin_main', href: 'finance/index.html' }
            ]},
            { id: 'fin_dds', group: 'daily', items: [
                { id: 'fin_dds', href: 'finance/dds.html' }
            ]},
            { id: 'fin_inbox', group: 'daily', items: [
                { id: 'fin_inbox', href: 'finance/inbox.html' }
            ]},
            { id: 'fin_participants', group: 'daily', items: [
                { id: 'fin_participants', href: 'finance/participants.html' }
            ]},
            { id: 'fin_payroll', group: 'payouts', items: [
                { id: 'fin_payroll', href: 'finance/payroll.html' }
            ]},
            { id: 'fin_gate', group: 'payouts', items: [
                { id: 'fin_gate', href: 'finance/gate.html' }
            ]},
            { id: 'fin_sales_fee', group: 'payouts', items: [
                { id: 'fin_sales_fee', href: 'finance/sales-fee.html' }
            ]},
            { id: 'fin_accounts', group: 'accounts', items: [
                { id: 'fin_accounts', href: 'finance/accounts.html' }
            ]},
            { id: 'fin_reconciliation', group: 'accounts', items: [
                { id: 'fin_reconciliation', href: 'finance/reconciliation.html' }
            ]},
            { id: 'fin_dictionaries', group: 'accounts', items: [
                { id: 'fin_dictionaries', href: 'finance/dictionaries.html' }
            ]},
            { id: 'fin_itogi', group: 'reports', items: [
                { id: 'fin_itogi', href: 'finance/itogi.html' }
            ]},
            { id: 'fin_analytics', group: 'reports', items: [
                { id: 'fin_analytics', href: 'finance/analytics.html' }
            ]},
            { id: 'fin_maintenance', group: 'reports', items: [
                { id: 'fin_maintenance', href: 'finance/maintenance.html' }
            ]}
        ]
    },
    portal: {
        id: 'portal',
        nameKey: 'module_portal',
        icon: '👤',
        hasLocations: false,
        defaultPage: 'guest-portal/materials-admin.html',
        menuConfig: [
            { id: 'portal_content', items: [
                { id: 'portal_materials', href: 'guest-portal/materials-admin.html' }
            ]}
        ]
    },
    photos: {
        id: 'photos',
        nameKey: 'module_photos',
        icon: '📸',
        hasLocations: false,
        centeredSubmenu: true,
        defaultPage: 'photos/upload.html',
        menuConfig: [
            { id: 'photos', items: [
                { id: 'upload_photos', href: 'photos/upload.html' },
                { id: 'manage_photos', href: 'photos/manage.html' },
                { id: 'search_person', href: 'photos/search.html' }
            ]}
        ]
    },
    admin: {
        id: 'admin',
        nameKey: 'module_admin',
        icon: '⚙️',
        hasLocations: false,
        defaultPage: 'ashram/retreats.html',
        menuConfig: [
            { id: 'ashram', items: [
                { id: 'retreats', href: 'ashram/retreats.html' },
                { id: 'retreat_calendar', href: 'ashram/retreat-calendar.html' },
                { id: 'festivals', href: 'ashram/festivals.html' }
            ]},
            { id: 'dashboards', items: [
                { id: 'dashboard_vaishnavas', href: 'ashram/dashboard-vaishnavas.html' }
            ]},
            { id: 'access', items: [
                { id: 'user_management', href: 'settings/user-management.html' }
            ]},
            { id: 'fin_visas', items: [
                { id: 'fin_visas', href: 'settings/visas.html' }
            ]},
            { id: 'system', items: [
                { id: 'translations', href: 'settings/translations.html' }
            ]}
        ]
    },
    shop: {
        id: 'shop',
        nameKey: 'module_shop',
        icon: '🛍️',
        hasLocations: false,
        defaultPage: 'shop/till.html',
        // Пункты добавляются по мере готовности страниц — битых ссылок в меню быть не должно
        menuConfig: [
            { id: 'shop_sales', items: [
                { id: 'shop_till', href: 'shop/till.html' },
                { id: 'shop_shift', href: 'shop/shift.html' },
                { id: 'shop_returns', href: 'shop/returns.html' },
                { id: 'shop_help', href: 'shop/help.html' }
            ]},
            { id: 'shop_goods', items: [
                { id: 'shop_items', href: 'shop/items.html' },
                { id: 'shop_receive', href: 'shop/receive.html' },
                { id: 'shop_suppliers', href: 'shop/suppliers.html' },
                { id: 'shop_inventory', href: 'shop/inventory.html' }
            ]},
            { id: 'shop_money', items: [
                { id: 'shop_owners', href: 'shop/owners.html' },
                { id: 'shop_analytics', href: 'shop/analytics.html' },
                { id: 'dept_account', href: 'shop/account.html' }
            ]}
        ]
    },
    worship: {
        id: 'worship',
        nameKey: 'module_worship',
        icon: '🪔',
        hasLocations: false,
        defaultPage: 'worship/index.html',
        // Пункты добавляются по мере готовности страниц — битых ссылок в меню быть не должно
        menuConfig: [
            { id: 'worship_main', items: [
                { id: 'worship_home', href: 'worship/index.html' },
                { id: 'worship_standards', href: 'worship/standards.html' },
                { id: 'worship_schedule', href: 'worship/schedule.html' },
                { id: 'worship_library', href: 'worship/library.html' },
                { id: 'worship_gallery', href: 'worship/gallery.html' },
                { id: 'worship_kits', href: 'worship/kits.html' },
                { id: 'dept_account', href: 'worship/account.html' },
                // звёздочка вместо слова: знак закладок понятен всем и занимает меньше места
                { id: 'worship_bookmarks', href: 'worship/bookmarks.html', icon: 'star' }
            ]}
        ]
    },
    // Все департаменты в одном разделе (ВГ 18.10): плитки, у каждого «Счёт».
    // Выбор департамента — на самих страницах раздела, не в меню: департаментов много
    departments: {
        id: 'departments',
        nameKey: 'module_departments',
        icon: '🏛️',
        hasLocations: false,
        defaultPage: 'departments/index.html',
        menuConfig: [
            { id: 'departments', items: [
                { id: 'departments', href: 'departments/index.html' }
            ]}
        ]
    }
};

// ==================== PAGE PERMISSIONS MAP ====================
// Карта прав для доступа к страницам (v5 - RBAC refactor)
const pagePermissions = {
    // Kitchen
    'kitchen/menu.html': 'view_menu',
    'kitchen/menu-board.html': 'view_menu',
    'kitchen/menu-templates.html': 'view_menu_templates',
    'kitchen/recipes.html': 'view_recipes',
    'kitchen/recipe.html': 'view_recipes',
    'kitchen/recipe-edit.html': 'edit_recipe',
    'kitchen/products.html': 'view_products',
    'kitchen/prices.html': ['view_prices', 'edit_prices', 'edit_archived_prices'],
    'kitchen/cost.html': ['view_prices', 'edit_prices', 'edit_archived_prices'],
    'kitchen/data-check.html': ['view_prices', 'edit_prices', 'edit_archived_prices'],
    'kitchen/dictionaries.html': 'view_kitchen_dictionaries',

    // Stock
    'stock/stock.html': 'view_stock',
    'stock/requests.html': 'view_requests',
    'stock/receive.html': 'receive_stock',
    'stock/issue.html': 'issue_stock',
    'stock/inventory.html': ['conduct_inventory', 'view_stock'],
    'stock/stock-settings.html': 'view_stock_settings',

    // Vaishnavas
    'vaishnavas/index.html': 'view_vaishnavas',
    'vaishnavas/guests.html': 'view_guests',
    'vaishnavas/team.html': 'view_team',

    // Placement
    'placement/timeline.html': 'view_timeline',
    'placement/bookings.html': 'view_bookings',
    'vaishnavas/retreat-guests.html': 'view_retreat_guests',
    'vaishnavas/retreat-prasad.html': 'view_retreat_guests',
    'vaishnavas/preliminary.html': 'view_preliminary',
    'vaishnavas/groups.html': 'view_preliminary',
    'placement/arrivals.html': 'view_arrivals',
    'placement/departures.html': 'view_departures',
    'placement/transfers.html': 'view_transfers',

    // Reception
    'reception/residents-list.html': 'view_timeline',
    'reception/prasad.html': 'view_timeline',
    'reception/floor-plan.html': 'view_floor_plan',
    'reception/cleaning.html': 'view_cleaning',
    'reception/rooms.html': 'view_rooms',
    'reception/buildings.html': 'view_buildings',
    'reception/dictionaries.html': 'view_housing_dictionaries',
    'reception/form3.html': 'superuser_only_form3', // права ни у кого нет → видят только суперпользователи (ВГ 16.11)

    // Ashram
    'ashram/retreats.html': 'view_retreats',
    'ashram/retreat-calendar.html': 'view_retreats',
    'ashram/festivals.html': 'view_festivals',
    'ashram/dashboard-vaishnavas.html': 'view_retreats',
    
    // Photos
    'photos/upload.html': 'upload_photos',
    'photos/manage.html': 'upload_photos',
    'photos/search.html': 'upload_photos',

    // Settings
    'settings/translations.html': 'view_translations',
    'settings/user-management.html': 'manage_users',
    'settings/visas.html': 'superuser_only_visas', // права ни у кого нет → видят только суперпользователи (ВГ 22.12)

    // CRM - Продажи
    'crm/index.html': 'view_crm',
    'crm/deals.html': 'view_crm',
    'crm/deal.html': 'view_crm',
    'crm/tasks.html': 'view_crm',
    'crm/prepayments.html': 'view_crm',

    // CRM - Аналитика
    'crm/dashboard.html': 'view_crm_dashboard',
    'crm/activity-log.html': 'view_crm_dashboard',

    // CRM - Настройки
    'crm/services.html': 'edit_crm_settings',
    'crm/retreat-prices.html': 'view_crm',
    'crm/currencies.html': 'edit_crm_settings',
    'crm/tags.html': 'edit_crm_settings',
    'crm/templates.html': 'edit_crm_settings',
    'crm/task-templates.html': 'edit_crm_settings',
    'crm/managers.html': 'edit_crm_settings',
    'crm/utm-links.html': 'edit_crm_settings',

    // Portal (Профиль гостя)
    'guest-portal/materials-admin.html': 'edit_portal_materials',

    // Финансы (массив = достаточно любого из прав)
    // fin_account_user — только явная выдача (авто-выдачу главам сняли, мигр. 720); витрины
    // ДДС и счетов фильтруются функцией fin_can_see_account
    'finance/index.html': ['fin_admin', 'fin_observer', 'fin_account_user'],
    'finance/dds.html': ['fin_admin', 'fin_observer', 'fin_account_user'],
    'finance/inbox.html': 'fin_admin',
    'finance/gate.html': 'fin_admin',
    'finance/maintenance.html': ['fin_admin', 'fin_observer'],
    'finance/participants.html': ['fin_admin', 'fin_observer'],
    'finance/accounts.html': ['fin_admin', 'fin_observer', 'fin_account_user', 'fin_dept_viewer'],
    'finance/reconciliation.html': ['fin_admin', 'fin_observer'],
    'finance/analytics.html': ['fin_admin', 'fin_observer', 'fin_dept_viewer'],
    'finance/itogi.html': 'superuser_only_itogi', // права ни у кого нет → видят только суперпользователи (ВГ 26.11)
    'finance/dictionaries.html': 'fin_admin',
    'finance/payroll.html': 'fin_admin',
    'finance/sales-fee.html': ['fin_admin', 'fin_observer'],
    'finance/retreat-report.html': ['fin_admin', 'fin_observer', 'view_retreat_guests'],
    // Магазин
    'shop/till.html': 'shop_sell',
    'shop/shift.html': 'shop_sell',
    'shop/returns.html': 'shop_manage',
    'shop/help.html': 'shop_sell',
    'shop/items.html': ['shop_receive', 'shop_sell'],
    'shop/receive.html': 'shop_receive',
    'shop/suppliers.html': ['shop_receive', 'shop_manage'],
    'shop/inventory.html': 'shop_manage',
    'shop/owners.html': ['shop_settle', 'shop_receive'],
    'shop/analytics.html': 'shop_analytics',
    'worship/index.html': 'worship_view',
    // Департаменты: финансисты — все, глава и люди из списка «Кто видит» — свои (сервер проверяет, что департамент свой)
    'departments/index.html': ['fin_admin', 'fin_observer', 'fin_dept_viewer'],
    'departments/account.html': ['fin_admin', 'fin_observer', 'fin_dept_viewer'],
    // «Счёт» в модуле департамента: финансисты и кто видит департамент (сервер решает, какой)
    'kitchen/account.html': ['fin_admin', 'fin_observer', 'fin_dept_viewer'],
    'shop/account.html': ['fin_admin', 'fin_observer', 'fin_dept_viewer'],
    'worship/account.html': ['fin_admin', 'fin_observer', 'fin_dept_viewer'],
    'worship/standards.html': 'worship_view',
    'worship/schedule.html': 'worship_view',
    'worship/people.html': 'worship_view',
    'worship/load.html': 'worship_view',
    'worship/article.html': 'worship_view',
    'worship/edit.html': 'worship_write',
    'worship/library.html': 'worship_view',
    'worship/material.html': 'worship_view',
    'worship/gallery.html': 'worship_view',
    'worship/album.html': 'worship_view',
    'worship/search.html': 'worship_view',
    'worship/kits.html': 'worship_view',
    'worship/kit.html': 'worship_view',
    'worship/bookmarks.html': 'worship_view',
};

// Проверка права страницы: строка или массив (достаточно любого)
function hasPagePermission(requiredPerm) {
    if (!requiredPerm) return true;
    if (!window.hasPermission) return true;
    if (Array.isArray(requiredPerm)) return requiredPerm.some(p => window.hasPermission(p));
    return window.hasPermission(requiredPerm);
}

// ==================== STATE ====================
let currentModule, currentLang, currentLocation;
try {
    currentModule = localStorage.getItem('srsk_module') || 'kitchen';
    currentLang = localStorage.getItem('srsk_lang') || 'ru';
    currentLocation = localStorage.getItem('srsk_location') || 'main';
} catch {
    currentModule = 'kitchen';
    currentLang = 'ru';
    currentLocation = 'main';
}
let locations = [];
let translations = {}; // { key: { ru: '...', en: '...', hi: '...' } }

// Текущая страница (задаётся при инициализации)
let currentPage = { menuId: 'kitchen', itemId: null };

// Фильтровать меню по правам пользователя
function filterMenuByPermissions(menuConfig) {
    // Если пользователь не загружен или суперпользователь - показать всё
    if (!window.currentUser || window.currentUser.is_superuser) {
        return menuConfig;
    }

    // Фильтровать каждую секцию меню
    return menuConfig.map(section => {
        const filteredItems = section.items.filter(item => hasPagePermission(pagePermissions[item.href]));

        return {
            ...section,
            items: filteredItems
        };
    }).filter(section => section.items.length > 0); // Убрать пустые секции
}

// Проверка доступа к текущей странице (блокировка прямого перехода по URL)
function checkPageAccess() {
    if (!window.currentUser || window.currentUser.is_superuser) return;

    const path = window.location.pathname.replace(/^\//, '');
    const requiredPerm = pagePermissions[path];

    // Если для страницы указано требуемое право и у пользователя его нет — редирект
    if (requiredPerm && !hasPagePermission(requiredPerm)) {
        console.warn('⛔ Нет доступа к', path, '— требуется', requiredPerm);
        window.location.href = '/';
    }
}

// Ждать завершения auth-check.js (если он подключён)
function waitForAuth() {
    if (window.currentUser) return Promise.resolve();
    if (!window._authInProgress) return Promise.resolve();
    return new Promise(resolve => {
        window.addEventListener('authReady', resolve, { once: true });
    });
}

// Подпись пункта меню. У пункта с icon в узких местах (полоса подменю,
// подвал) — только значок; название остаётся в подсказке и для диктора.
const NAV_ICONS = {
    star: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="display:inline-block;vertical-align:-4px"><path d="M11.48 3.5a.56.56 0 011.04 0l2.13 5.11a.56.56 0 00.47.35l5.52.44c.5.04.7.66.32.99l-4.2 3.6a.56.56 0 00-.18.56l1.28 5.39a.56.56 0 01-.84.61l-4.73-2.89a.56.56 0 00-.59 0l-4.73 2.89a.56.56 0 01-.84-.61l1.28-5.39a.56.56 0 00-.18-.56l-4.2-3.6a.56.56 0 01.32-.99l5.52-.44a.56.56 0 00.47-.35l2.13-5.11z"/></svg>'
};
function navLabel(item, withText = false) {
    const text = t('nav_' + item.id);
    const icon = item.icon && NAV_ICONS[item.icon];
    if (!icon) return text;
    return withText ? `${icon} ${text}` : `${icon}<span class="sr-only">${text}</span>`;
}
const navTitle = item => item.icon ? ` title="${t('nav_' + item.id)}"` : '';

// Найти первый доступный модуль (для автопереключения)
function getFirstAccessibleModule() {
    const order = ['kitchen', 'housing', 'crm', 'finance', 'shop', 'worship', 'departments', 'photos', 'portal', 'admin'];
    for (const id of order) {
        // «Управление» — суперпользователю целиком, наблюдателю — то, что ему видно (ретриты, праздники)
        const config = filterMenuByPermissions(modules[id]?.menuConfig || []);
        if (config.some(s => s.items.length > 0)) return id;
    }
    return null;
}

// Получить текущий menuConfig (с фильтрацией по правам)
function getMenuConfig() {
    const baseConfig = modules[currentModule]?.menuConfig || modules.kitchen.menuConfig;
    return filterMenuByPermissions(baseConfig);
}

// Список подпапок модулей. Нужен только для подсказки: папку определяем
// по адресу страницы, а не по этому списку — раньше список перечислялся
// руками, и каждый новый модуль (магазин, поклонение) оказывался не внесён.
// Из-за этого на его страницах КАЖДАЯ ссылка меню теряла «../» и вела
// на несуществующий /worship/worship/standards.html.
const MODULE_FOLDERS = ['kitchen', 'stock', 'ashram', 'vaishnavas', 'placement', 'reception',
    'settings', 'crm', 'guest-portal', 'photos', 'finance', 'shop', 'worship', 'departments'];

// Определить текущую подпапку (если есть)
function getCurrentFolder() {
    // папку берём из самого адреса: /worship/article.html → worship,
    // /worship/ → тоже worship. Так новый модуль работает сразу,
    // без правки списка выше
    const части = window.location.pathname.split('/').filter(Boolean);
    if (!части.length) return null;                 // корень сайта
    const последний = части[части.length - 1];
    if (!последний.includes('.')) return последний; // адрес без имени файла
    return части.length >= 2 ? части[части.length - 2] : null;
}

// Определить базовый путь (находимся ли в подпапке)
function getBasePath() {
    return getCurrentFolder() ? '../' : '';
}

// Корректировать href с учётом текущего расположения
function adjustHref(href) {
    const currentFolder = getCurrentFolder();

    // Абсолютные пути уже корректны независимо от текущего раздела.
    if (href.startsWith('/')) return href;

    // Если мы в корне - ничего не меняем
    if (!currentFolder) return href;

    // Определить папку назначения из href
    const targetFolder = MODULE_FOLDERS.find(f => href.startsWith(f + '/'));

    // Если href ведёт в ту же папку где мы - убираем префикс папки
    if (targetFolder === currentFolder) {
        return href.replace(targetFolder + '/', '');
    }

    // Если href ведёт в другую папку или корень - добавляем ../
    if (!href.startsWith('../') && !href.startsWith('http')) {
        return '../' + href;
    }

    return href;
}

// ==================== HELPERS ====================
const $ = (sel, ctx = document) => ctx.querySelector(sel);
const $$ = (sel, ctx = document) => ctx.querySelectorAll(sel);
// тёмный оттенок цвета модуля для букв (см. color-init.js)
const ТЕКСТ_МОДУЛЯ = { '#f49800': '#9a5500', '#8b5cf6': '#6d28d9', '#10b981': '#047857',
                       '#0d9488': '#0f766e', '#0284c7': '#0369a1' };
const setColor = color => {
    document.documentElement.style.setProperty('--current-color', color);
    document.documentElement.style.setProperty('--current-color-text', ТЕКСТ_МОДУЛЯ[color] || color);
};

// ==================== DELEGATING WRAPPERS ====================
// Делегирование к Utils (из utils.js)
function pluralize(n, forms) {
    return Utils.pluralize(n, forms, currentLang);
}

function debounce(fn, delay) {
    return Utils.debounce(fn, delay);
}

function escapeHtml(str) {
    return Utils.escapeHtml(str);
}

// Делегирование к Translit (из translit.js)
function transliterate(text) {
    return Translit.ru(text);
}

function transliterateHindi(hindi) {
    return Translit.hi(hindi);
}

// Делегирование к AutoTranslate (из auto-translate.js)
function translate(text, from, to) {
    return AutoTranslate.translate(text, from, to);
}

function setupAutoTranslate(formSelector, fieldPrefixes) {
    return AutoTranslate.setup(formSelector, fieldPrefixes);
}

function resetAutoTranslate() {
    return AutoTranslate.reset();
}

// ==================== LOADER ====================
let loaderElement = null;

function showLoader() {
    if (loaderElement) return;

    loaderElement = document.createElement('div');
    loaderElement.id = 'page-loader';
    loaderElement.innerHTML = `
        <div class="fixed inset-0 bg-base-200/80 flex items-center justify-center z-40">
            <span class="loading loading-spinner loading-lg" style="color: var(--current-color);"></span>
        </div>
    `;
    document.body.appendChild(loaderElement);
}

function hideLoader() {
    if (!loaderElement) return;
    loaderElement.remove();
    loaderElement = null;
}

/** Получить локализованное имя объекта (name_ru, name_en, name_hi) */
function getName(item, lang = currentLang) {
    if (!item) return '';
    const name = item[`name_${lang}`];
    if (name) return name;
    // Fallback: хинди → английский → русский
    if (lang === 'hi') return item.name_en || item.name_ru || '';
    // Fallback: английский → русский
    return item.name_ru || '';
}

/** Имя человека с автотранслитерацией для не-русского языка */
function getPersonName(person, lang = currentLang) {
    if (!person) return '—';
    const name = person.spiritual_name || [person.first_name, person.last_name].filter(Boolean).join(' ').trim();
    return lang === 'ru' ? name : transliterate(name);
}

// ==================== TRANSLATIONS ====================
async function loadTranslations(retried = false) {
    // Сутки, а не час: переводы меняются редко, а при изменении всё равно
    // бампается номер в имени ключа ниже — и кэш сбрасывается сам
    const СУТКИ = 24 * 60 * 60 * 1000;

    const data = await Cache.getOrLoad('translations_v89', async () => {
        // Одним запросом, а не страницами по тысяче: PostgREST больше тысячи
        // строк за раз не отдаёт, и клиент ходил пять раз подряд, каждый раз
        // ожидая предыдущий ответ — это секунды до первой отрисовки
        const { data: словарь, error } = await db.rpc('app_translations');
        if (!error && словарь) {
            return Object.entries(словарь).map(([key, [ru, en, hi]]) => ({ key, ru, en, hi }));
        }

        // Запасной путь: если функции ещё нет (старая база), читаем как раньше
        console.warn('app_translations недоступна, читаю переводы страницами:', error?.message);
        const всё = [];
        let from = 0;
        const размерСтраницы = 1000;
        while (true) {
            const { data: кусок, error: ош } = await db.from('translations')
                .select('key, ru, en, hi')
                .range(from, from + размерСтраницы - 1);
            if (ош) { console.error('Error loading translations:', ош); return null; }
            if (!кусок || кусок.length === 0) break;
            всё.push(...кусок);
            if (кусок.length < размерСтраницы) break;
            from += размерСтраницы;
        }
        return всё;
    }, СУТКИ);

    if (!data) return;

    // Проверка на наличие новых переводов (для автоинвалидации устаревшего кэша)
    // Добавляйте сюда ключи новых обязательных переводов
    const requiredKeys = ['self_accommodation', 'nav_user_management', 'nav_retreat_prasad', 'purchased', 'nav_residents_list', 'nav_prasad', 'timeline_uncovered_title', 'expected_guests', 'timeline_no_retreat', 'fin_split_dept', 'fin_refine', 'fin_refine_spent', 'person_meal_period', 'retreat_report_title', 'retreats_cafe_eligible', 'retreat_report_finance_cafe', 'nav_prices', 'prices_title', 'nav_cost', 'cost_title', 'rental_add_retreat', 'timeline_whole_room', 'nav_data_check', 'nav_form3', 'nav_fin_itogi', 'nav_fin_visas'];
    const hasAllKeys = requiredKeys.every(key => data.some(row => row.key === key));

    if (!hasAllKeys && !retried) {
        // Кэш устарел, инвалидируем и перезагружаем (только 1 раз)
        Cache.invalidate('translations_v89');
        return loadTranslations(true);
    }

    // Преобразуем массив в объект { key: { ru, en, hi } }
    translations = {};
    data.forEach(row => {
        translations[row.key] = { ru: row.ru, en: row.en, hi: row.hi };
    });
}

function t(key, lang = currentLang) {
    const tr = translations[key];
    if (!tr) return key; // Возвращаем ключ если перевод не найден
    const val = tr[lang];
    if (val) return val;
    // Fallback: хинди → английский → русский
    if (lang === 'hi') return tr.en || tr.ru || key;
    // Fallback: английский → русский
    return tr.ru || key;
}

// Обновление всех элементов с data-i18n на странице
function updateAllTranslations() {
    $$('[data-i18n]').forEach(el => {
        const key = el.dataset.i18n;
        const val = t(key);
        if (val !== key) el.textContent = val;
    });

    $$('[data-i18n-placeholder]').forEach(el => {
        const key = el.dataset.i18nPlaceholder;
        const val = t(key);
        if (val !== key) el.placeholder = val;
    });

    $$('[data-i18n-title]').forEach(el => {
        const key = el.dataset.i18nTitle;
        const val = t(key);
        if (val !== key) el.title = val;
    });
}

// ==================== HEADER HTML ====================
function getHeaderHTML() {
    const menuConfig = getMenuConfig();
    const homeHref = 'index.html';

    return `
    <header class="bg-base-100 shadow-sm sticky top-0 z-50">
        <div class="container mx-auto px-4">
            <div class="flex items-center justify-between h-20" id="headerRow">

                <!-- Logo + Location/Module Selector -->
                <div class="flex items-center gap-3 flex-shrink-0 header-brand">
                    <a href="${adjustHref(homeHref)}" class="hover:opacity-80 transition-opacity"
                       aria-label="На главную">
                        <svg class="h-14 w-auto logo-svg" viewBox="0 0 122.03 312.54" xmlns="http://www.w3.org/2000/svg">
                            <path fill="var(--current-color)" d="M102,15.99h-15.18v81.89c0,6.21.12,11.58-.88,15.98-1.01,4.45-2.6,7.98-4.77,10.58-2.02,2.81-4.85,4.83-8.51,6.05-2.38,1-5.08,1.62-8.1,1.83-1.01.21-2.02.32-3.02.32h-.64c-3.81-.21-7.23-.83-10.25-1.83-3.81-1.22-7.02-3.13-9.62-5.73-2.65-2.81-4.56-6.44-5.73-10.89-1.22-4.4-1.83-9.83-1.83-16.3V15.99h-15.1v89.12c0,13.68,3.81,23.94,11.45,30.77,3.81,3.44,8.56,5.96,14.23,7.55,1.17.42,2.57.74,4.21.96-13.89,5.03-23.35,11.87-28.38,20.51-7.05,10.65-7.26,24.14-.64,40.46l41.34,100.45,39.91-100.45c6.41-16.32,6.2-29.82-.64-40.46-4.82-8.48-13.97-15.21-27.43-20.2,1.59-.43,3.18-.85,4.77-1.27,5.25-1.59,9.67-4.19,13.27-7.79,3.82-3.66,6.65-8.18,8.51-13.59,2.02-5.62,3.02-12.27,3.02-19.95V15.99M87.45,172.46c4.03,7.26,3.84,16.4-.56,27.43l-26.31,68.13-27.75-68.13c-4.61-11.03-4.8-20.17-.55-27.43,4.61-7.47,13.76-13.01,27.43-16.62,13.67,3.61,22.93,9.15,27.75,16.62"/>
                        </svg>
                    </a>

                    <!-- Desktop: full name + selector -->
                    <div class="hidden md:flex flex-col">
                        <a href="${adjustHref(homeHref)}" class="text-xl font-semibold whitespace-nowrap hover:opacity-80 transition-opacity"><span data-i18n="app_name">Шри Рупа Сева Кунджа</span></a>
                        <div class="relative location-selector" id="locationDesktop">
                            <button class="flex items-center justify-between gap-2 w-full text-xl opacity-70 hover:opacity-100 transition-opacity" data-toggle="location">
                                <span class="location-name">${currentModule === 'housing' ? t('module_housing') : currentModule === 'crm' ? t('module_crm') : currentModule === 'finance' ? t('module_finance') : currentModule === 'portal' ? t('module_portal') : currentModule === 'photos' ? t('module_photos') : currentModule === 'admin' ? t('module_admin') : currentModule === 'shop' ? t('module_shop') : currentModule === 'worship' ? t('module_worship') : currentModule === 'departments' ? t('module_departments') : ''}</span>
                                <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4 transition-transform location-arrow" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                    <path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7" />
                                </svg>
                            </button>
                            <div class="absolute top-full left-0 mt-1 bg-white rounded-lg shadow-lg py-1 w-full hidden z-50 location-dropdown"></div>
                        </div>
                    </div>

                    <!-- Mobile: короткое название + selector -->
                    <div class="flex items-center gap-2 md:hidden">
                        <span class="text-xl font-semibold whitespace-nowrap" data-i18n="app_name_short">ШРСК</span>
                        <span class="text-xl opacity-50">·</span>
                        <div class="relative location-selector" id="locationMobile">
                            <button class="flex items-center gap-1 text-xl opacity-70" data-toggle="location">
                                <span class="location-name">${currentModule === 'housing' ? t('module_housing') : currentModule === 'crm' ? t('module_crm') : currentModule === 'finance' ? t('module_finance') : currentModule === 'portal' ? t('module_portal') : currentModule === 'photos' ? t('module_photos') : currentModule === 'admin' ? t('module_admin') : currentModule === 'shop' ? t('module_shop') : currentModule === 'worship' ? t('module_worship') : currentModule === 'departments' ? t('module_departments') : ''}</span>
                                <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4 transition-transform location-arrow" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                    <path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7" />
                                </svg>
                            </button>
                            <div class="absolute top-full left-0 mt-1 bg-white rounded-lg shadow-lg py-1 min-w-44 hidden z-50 location-dropdown"></div>
                        </div>
                    </div>
                </div>

                <!-- Desktop Navigation -->
                <nav class="hidden desktop:flex items-center gap-2" id="mainNav">
                    ${menuConfig.map(({ id, items }) => {
                        // Single-item menu: direct link without submenu
                        if (items.length === 1) {
                            return `<a href="${adjustHref(items[0].href)}" class="nav-link px-5 py-6 text-base font-semibold tracking-wide uppercase ${id === currentPage.menuId ? 'active' : 'opacity-60'}" data-menu-id="${id}">${t('nav_' + id)}</a>`;
                        }
                        // Multi-item menu: submenu trigger
                        return `<a href="#" class="nav-link px-5 py-6 text-base font-semibold tracking-wide uppercase ${id === currentPage.menuId ? 'active' : 'opacity-60'}" data-submenu="${id}" data-menu-id="${id}">${t('nav_' + id)}</a>`;
                    }).join('')}
                </nav>

                <!-- Right: Language, User, Mobile Menu Button -->
                <div class="flex items-center gap-3 sm:gap-5">
                    <div class="hidden md:flex join nav-desktop-only">
                        <button class="join-item btn btn-sm lang-btn ${currentLang === 'ru' ? 'active' : ''}" data-lang="ru">RU</button>
                        <button class="join-item btn btn-sm lang-btn ${currentLang === 'en' ? 'active' : ''}" data-lang="en">EN</button>
                        <button class="join-item btn btn-sm lang-btn ${currentLang === 'hi' ? 'active' : ''}" data-lang="hi">HI</button>
                    </div>
                    <div class="hidden desktop:block nav-desktop-only">
                        <div class="w-10 h-10 rounded-full overflow-hidden ring-2 ring-base-200 bg-base-300">
                            <img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Ccircle cx='50' cy='50' r='50' fill='%23d1d5db'/%3E%3C/svg%3E" alt="User" class="w-full h-full object-cover" />
                        </div>
                    </div>
                    <button class="btn btn-ghost btn-sm hidden desktop:flex nav-desktop-only" onclick="Layout.logout()" title="${t('logout')}">
                        <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
                        </svg>
                    </button>
                    <button class="btn btn-ghost btn-md btn-square desktop:hidden" id="mobileMenuBtn"
                            aria-label="Меню">
                        <svg xmlns="http://www.w3.org/2000/svg" class="h-7 w-7 menu-icon" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M4 6h16M4 12h16M4 18h16" />
                        </svg>
                        <svg xmlns="http://www.w3.org/2000/svg" class="h-7 w-7 close-icon hidden" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>
            </div>

            <!-- Mobile Menu -->
            <div class="mobile-menu desktop:hidden border-t border-base-200" id="mobileMenu">
                <nav class="py-3 space-y-0" id="mobileNav"></nav>
                <div class="border-t border-base-200 py-4 px-4">
                    <div class="flex items-center justify-between mb-3">
                        <div class="flex items-center gap-3">
                            <div class="w-10 h-10 rounded-full overflow-hidden ring-2 ring-base-200 bg-base-300">
                                <img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Ccircle cx='50' cy='50' r='50' fill='%23d1d5db'/%3E%3C/svg%3E" alt="User" class="w-full h-full object-cover" />
                            </div>
                            <!-- TODO: заменить на данные из auth -->
                            <span class="font-medium" id="userName" data-i18n="user">Пользователь</span>
                        </div>
                        <button class="btn btn-ghost btn-sm" onclick="Layout.logout()" data-i18n="logout">Выход</button>
                    </div>
                    <div class="md:hidden join w-full">
                        <button class="join-item btn btn-sm lang-btn flex-1 ${currentLang === 'ru' ? 'active' : ''}" data-lang="ru">RU</button>
                        <button class="join-item btn btn-sm lang-btn flex-1 ${currentLang === 'en' ? 'active' : ''}" data-lang="en">EN</button>
                        <button class="join-item btn btn-sm lang-btn flex-1 ${currentLang === 'hi' ? 'active' : ''}" data-lang="hi">HI</button>
                    </div>
                </div>
            </div>
        </div>

        <!-- Submenu Bar (Desktop) -->
        <div class="-mt-1" id="submenuBar"></div>
    </header>`;
}

// ==================== FOOTER HTML ====================
function getFooterHTML() {
    const menuConfig = getMenuConfig();
    // Собираем ссылки из текущего раздела меню (второй уровень)
    const currentMenu = menuConfig.find(m => m.id === currentPage.menuId);
    // меню может оказаться пустым: прав на модуль нет, и Layout уже перенаправляет
    // в доступный раздел. Футер не должен падать, пока это происходит
    const footerLinks = (currentMenu || menuConfig[0])?.items || [];

    return `
    <footer class="bg-base-100 border-t border-base-200 mt-auto">
        <div class="container mx-auto px-4 py-6">
            <!-- Первый уровень меню -->
            <nav class="flex flex-wrap justify-center gap-4 sm:gap-6 mb-3" id="footerMainNav">
                ${menuConfig.map(menu => `
                    <a href="${adjustHref(menu.items[0].href)}" class="text-sm font-bold uppercase tracking-wide ${menu.id === currentPage.menuId ? 'text-primary' : 'opacity-60 hover:opacity-100'}" data-menu-id="${menu.id}">${t('nav_' + menu.id)}</a>
                `).join('')}
            </nav>

            <!-- Второй уровень меню (только если больше одного пункта) -->
            ${footerLinks.length > 1 ? `
            <nav class="flex flex-wrap justify-center gap-4 sm:gap-6 mb-4" id="footerNav">
                ${footerLinks.map(item => `
                    <a href="${adjustHref(item.href)}"${navTitle(item)} class="text-sm font-medium uppercase tracking-wide ${item.id === currentPage.itemId ? 'text-primary' : 'opacity-60 hover:opacity-100'}">${navLabel(item)}${item.badgeKey ? renderMenuItemBadge(item.id) : ''}</a>
                `).join('')}
            </nav>
            ` : '<div id="footerNav"></div>'}

            <!-- Кнопка наверх -->
            <div class="flex justify-center">
                <button onclick="window.scrollTo({top: 0, behavior: 'smooth'})" class="btn btn-ghost btn-sm gap-1 opacity-60 hover:opacity-100">
                    <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 15l7-7 7 7" />
                    </svg>
                    <span data-i18n="back_to_top">${t('back_to_top')}</span>
                </button>
            </div>

            <div class="text-center mt-4 text-xs opacity-40" id="footerMotto">${currentLang === 'ru' ? 'ниджа-никат̣а-нива̄сам̇ дехи говардхана твам' : 'nija-nikaṭa-nivāsaṁ dehi govardhana tvam'}</div>
        </div>
    </footer>

    <!-- Photo Modal -->
    <dialog id="photoModal" class="modal">
        <div class="modal-box max-w-3xl p-0">
            <button class="btn btn-sm btn-circle btn-ghost absolute right-2 top-2 z-10 bg-base-100/80" onclick="document.getElementById('photoModal').close()">✕</button>
            <img id="photoModalImage" src="" alt="" class="w-full h-auto rounded-lg">
        </div>
        <form method="dialog" class="modal-backdrop"><button>close</button></form>
    </dialog>`;
}

// ==================== HEADER FUNCTIONS ====================
function buildLocationOptions() {
    const isHousing = currentModule === 'housing';
    const isCrm = currentModule === 'crm';
    const isAdmin = currentModule === 'admin';

    $$('.location-dropdown').forEach(el => {
        // Очищаем содержимое
        el.replaceChildren();

        // Проверка кухонных прав
        const kitchenPerms = ['view_menu', 'view_menu_templates', 'view_recipes', 'view_products',
            'view_kitchen_dictionaries', 'view_stock', 'view_requests', 'receive_stock',
            'issue_stock', 'conduct_inventory', 'view_stock_settings'];
        const hasKitchenAccess = !window.hasPermission || kitchenPerms.some(p => window.hasPermission(p));

        if (hasKitchenAccess) {
            // Добавляем локации (кухни)
            locations.forEach(loc => {
                const button = document.createElement('button');
                button.className = 'w-full text-left px-4 py-2 hover:bg-base-200 text-base-content';
                if (!isHousing && !isCrm && !isAdmin && loc.slug === currentLocation) {
                    button.classList.add('font-medium');
                }
                button.dataset.loc = loc.slug;
                button.textContent = getName(loc); // безопасно
                el.appendChild(button);
            });

            // Разделитель
            const divider = document.createElement('div');
            divider.className = 'border-t border-base-200 my-1';
            el.appendChild(divider);
        }

        // Кнопка "Проживание" — только если есть хотя бы одно право на размещение
        const housingPerms = ['view_timeline', 'view_bookings', 'view_arrivals', 'view_departures',
            'view_transfers', 'view_floor_plan', 'view_cleaning', 'view_rooms', 'view_buildings'];
        if (!window.hasPermission || housingPerms.some(p => window.hasPermission(p))) {
            const housingBtn = document.createElement('button');
            housingBtn.className = 'w-full text-left px-4 py-2 hover:bg-base-200 text-base-content cursor-pointer';
            if (isHousing) {
                housingBtn.classList.add('font-medium');
            }
            housingBtn.dataset.module = 'housing';
            housingBtn.textContent = t('module_housing'); // безопасно
            el.appendChild(housingBtn);
        }

        // Кнопка "CRM" — только если есть view_crm
        if (!window.hasPermission || window.hasPermission('view_crm')) {
            const crmBtn = document.createElement('button');
            crmBtn.className = 'w-full text-left px-4 py-2 hover:bg-base-200 text-base-content cursor-pointer';
            if (isCrm) {
                crmBtn.classList.add('font-medium');
            }
            crmBtn.dataset.module = 'crm';
            crmBtn.textContent = t('module_crm'); // безопасно
            el.appendChild(crmBtn);
        }

        // Кнопка "Финансы" — финансисты; главам департаментов — «Аналитика» и «Счета» своего (ДДС им закрыт, мигр. 720)
        if (!window.hasPermission || ['fin_admin', 'fin_observer', 'fin_dept_viewer'].some(п => window.hasPermission(п))) {
            const finBtn = document.createElement('button');
            finBtn.className = 'w-full text-left px-4 py-2 hover:bg-base-200 text-base-content cursor-pointer';
            if (currentModule === 'finance') {
                finBtn.classList.add('font-medium');
            }
            finBtn.dataset.module = 'finance';
            finBtn.textContent = t('module_finance'); // безопасно
            el.appendChild(finBtn);
        }

        // Кнопка "Магазин" — по правам магазина
        if (!window.hasPermission || ['shop_sell', 'shop_manage', 'shop_receive']
                .some(п => window.hasPermission(п))) {
            const shopBtn = document.createElement('button');
            shopBtn.className = 'w-full text-left px-4 py-2 hover:bg-base-200 text-base-content cursor-pointer';
            if (currentModule === 'shop') shopBtn.classList.add('font-medium');
            shopBtn.dataset.module = 'shop';
            shopBtn.textContent = t('module_shop');     // безопасно
            el.appendChild(shopBtn);
        }

        // Кнопка "Поклонение" — по праву модуля; суперпользователь видит всегда
        if (!window.hasPermission || window.hasPermission('worship_view')) {
            const worshipBtn = document.createElement('button');
            worshipBtn.className = 'w-full text-left px-4 py-2 hover:bg-base-200 text-base-content cursor-pointer';
            if (currentModule === 'worship') {
                worshipBtn.classList.add('font-medium');
            }
            worshipBtn.dataset.module = 'worship';
            worshipBtn.textContent = t('module_worship'); // безопасно
            el.appendChild(worshipBtn);
        }

        // Кнопка "Департаменты" — финансисты и те, кто видит хотя бы один департамент
        if (!window.hasPermission || ['fin_admin', 'fin_observer', 'fin_dept_viewer']
                .some(п => window.hasPermission(п))) {
            const deptBtn = document.createElement('button');
            deptBtn.className = 'w-full text-left px-4 py-2 hover:bg-base-200 text-base-content cursor-pointer';
            if (currentModule === 'departments') deptBtn.classList.add('font-medium');
            deptBtn.dataset.module = 'departments';
            deptBtn.textContent = t('module_departments'); // безопасно
            el.appendChild(deptBtn);
        }

        // Кнопка "Фото" — только для пользователей с upload_photos
        if (window.hasPermission && window.hasPermission('upload_photos')) {
            const photosBtn = document.createElement('button');
            photosBtn.className = 'w-full text-left px-4 py-2 hover:bg-base-200 text-base-content cursor-pointer';
            if (currentModule === 'photos') {
                photosBtn.classList.add('font-medium');
            }
            photosBtn.dataset.module = 'photos';
            photosBtn.textContent = t('module_photos'); // безопасно
            el.appendChild(photosBtn);
        }

        // Кнопка "Профиль гостя" — только если есть edit_portal_materials
        if (!window.hasPermission || window.hasPermission('edit_portal_materials')) {
            const portalBtn = document.createElement('button');
            portalBtn.className = 'w-full text-left px-4 py-2 hover:bg-base-200 text-base-content cursor-pointer';
            if (currentModule === 'portal') {
                portalBtn.classList.add('font-medium');
            }
            portalBtn.dataset.module = 'portal';
            portalBtn.textContent = t('module_portal'); // безопасно
            el.appendChild(portalBtn);
        }

        // Кнопка "Управление" — суперпользователям и тем, кому видна хоть одна его страница (наблюдатель, мигр. 722)
        if (window.currentUser?.is_superuser || filterMenuByPermissions(modules.admin.menuConfig).length) {
            const adminBtn = document.createElement('button');
            adminBtn.className = 'w-full text-left px-4 py-2 hover:bg-base-200 text-base-content cursor-pointer';
            if (isAdmin) {
                adminBtn.classList.add('font-medium');
            }
            adminBtn.dataset.module = 'admin';
            adminBtn.textContent = t('module_admin'); // безопасно
            el.appendChild(adminBtn);
        }
    });
}

// Бейдж у пункта меню (например, счётчик неподтверждённых предоплат)
function renderMenuItemBadge(itemId) {
    return `<span class="menu-item-badge menu-item-badge-${itemId} inline-flex items-center justify-center ml-1.5 px-1.5 h-4 min-w-[16px] rounded-full bg-red-500 text-white text-[10px] font-bold hidden align-middle"></span>`;
}

function setMenuBadge(itemId, count) {
    const n = Number(count) || 0;
    document.querySelectorAll(`.menu-item-badge-${itemId}`).forEach(el => {
        el.textContent = n > 0 ? n : '';
        el.classList.toggle('hidden', n <= 0);
    });
}

// Красный счётчик «Мои задачи»: задачи на сегодня и просроченные (ТЗ 1.8).
// Отложенные (postponed_until в будущем) не считаются — они ещё «спят».
async function refreshTasksBadge() {
    if (!window.hasPermission?.('view_crm')) return;
    const vid = window.currentUser?.vaishnava_id;
    if (!vid) return;
    const today = DateUtils.toISO(new Date());
    const { data, error } = await db
        .from('crm_tasks')
        .select('id, postponed_until')
        .eq('assignee_id', vid)
        .is('completed_at', null)
        .lte('due_date', today);
    if (error) return;
    const count = (data || []).filter(t => !t.postponed_until || t.postponed_until <= today).length;
    setMenuBadge('crm_tasks', count);
}

async function refreshPrepaymentsBadge() {
    if (!window.hasPermission?.('view_crm')) return;
    const { data, error } = await db
        .from('crm_payments')
        .select('id, deal:deal_id(status)')
        .eq('is_confirmed', false)
        .eq('payment_type', 'org_fee');
    if (error) return;
    const allowed = ['invoiced', 'booked', 'checklist', 'ready', 'completed'];
    const count = (data || []).filter(p => allowed.includes(p.deal?.status)).length;
    setMenuBadge('crm_prepayments', count);
}

// Иконки пунктов меню с группами (Финансы)
const GROUP_MENU_ICONS = {
    fin_main: 'M2.25 12l8.954-8.955c.44-.439 1.152-.439 1.591 0L21.75 12M4.5 9.75v10.125c0 .621.504 1.125 1.125 1.125H9.75v-4.875c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21h4.125c.621 0 1.125-.504 1.125-1.125V9.75',
    fin_dds: 'M7.5 21L3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5',
    fin_inbox: 'M3 13.5h3.9a2.25 2.25 0 012 1.24l.2.52a2.25 2.25 0 002 1.24h1.8a2.25 2.25 0 002-1.24l.2-.52a2.25 2.25 0 012-1.24H21M3 13.5V18a2.25 2.25 0 002.25 2.25h13.5A2.25 2.25 0 0021 18v-4.5M3 13.5l2.7-7.9A2.25 2.25 0 017.8 4h8.4a2.25 2.25 0 012.1 1.6L21 13.5',
    fin_participants: 'M15 19.13a9.38 9.38 0 002.63.37 9.34 9.34 0 004.12-.95 4.13 4.13 0 00-7.53-2.49M15 19.13v-.01c0-1.11-.29-2.16-.79-3.07M15 19.13v.1A12.32 12.32 0 018.62 21c-2.33 0-4.51-.65-6.37-1.77v-.1a6.38 6.38 0 0111.96-3.08M12 6.38a3.38 3.38 0 11-6.75 0 3.38 3.38 0 016.75 0zm8.25 2.25a2.63 2.63 0 11-5.25 0 2.63 2.63 0 015.25 0z',
    fin_payroll: 'M2.25 6.75h19.5v10.5H2.25V6.75zM14.25 12a2.25 2.25 0 11-4.5 0 2.25 2.25 0 014.5 0zM5.25 12h.01M18.75 12h.01',
    fin_gate: 'M9 12h6m-6 4h6M9 4.5H6.75A2.25 2.25 0 004.5 6.75v12A2.25 2.25 0 006.75 21h10.5a2.25 2.25 0 002.25-2.25v-12a2.25 2.25 0 00-2.25-2.25H15M9 4.5A1.5 1.5 0 0110.5 3h3A1.5 1.5 0 0115 4.5v1.5H9V4.5z',
    fin_sales_fee: 'M19 5L5 19M9 6.75a2.25 2.25 0 11-4.5 0 2.25 2.25 0 014.5 0zM19.5 17.25a2.25 2.25 0 11-4.5 0 2.25 2.25 0 014.5 0z',
    fin_accounts: 'M12 3L3 8.25h18L12 3zM4.5 20.25h15M6 11.25v6M10 11.25v6M14 11.25v6M18 11.25v6',
    fin_reconciliation: 'M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z',
    fin_dictionaries: 'M12 6.04A8.97 8.97 0 006 3.75c-1.05 0-2.06.18-3 .51v14.25A8.99 8.99 0 016 18c2.3 0 4.41.87 6 2.29m0-14.25a8.97 8.97 0 016-2.29c1.05 0 2.06.18 3 .51v14.25A8.99 8.99 0 0018 18a8.97 8.97 0 00-6 2.29m0-14.25v14.25',
    fin_itogi: 'M9 7h6M9 11h6M9 15h3M5.25 3h13.5v18l-2.25-1.5L14.25 21 12 19.5 9.75 21 7.5 19.5 5.25 21V3z',
    fin_analytics: 'M4 20.25V13.5h3.5v6.75M10.25 20.25V8.25h3.5v12M16.5 20.25V3.75H20v16.5M3 20.25h18',
    fin_maintenance: 'M3.75 13.5L14.25 2.25 12 10.5h8.25L9.75 21.75 12 13.5H3.75z'
};

function buildMobileMenu() {
    const nav = $('#mobileNav');
    if (!nav) return;
    const menuConfig = getMenuConfig();

    const groups = modules[currentModule]?.menuGroups;
    nav.classList.toggle('nav-groups', !!groups);
    if (groups) {
        nav.innerHTML = Object.entries(groups).map(([key, title]) => {
            const menus = menuConfig.filter(m => m.group === key);
            if (!menus.length) return '';   // нет прав ни на один пункт
            return `<section class="nav-group" aria-labelledby="navGroup_${key}">
                <h2 class="nav-group-title" id="navGroup_${key}">${title[currentLang] || title.ru}</h2>
                ${menus.map(({ id, items }) => `<a href="${adjustHref(items[0].href)}" class="nav-group-link ${id === currentPage.menuId ? 'active' : ''}" ${id === currentPage.menuId ? 'aria-current="page"' : ''}><svg class="w-5 h-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke-width="1.7" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="${GROUP_MENU_ICONS[id]}"/></svg>${t('nav_' + id)}</a>`).join('')}
            </section>`;
        }).join('');
        return;
    }

    nav.innerHTML = menuConfig.map(({ id, items }) => {
        // Single-item menu: direct link
        if (items.length === 1) {
            return `
                <div class="mobile-nav-item">
                    <a href="${adjustHref(items[0].href)}" class="block px-4 py-3 text-base font-semibold uppercase tracking-wide hover:bg-base-200 rounded-lg ${id === currentPage.menuId ? 'text-primary' : ''}">${t('nav_' + id)}</a>
                </div>
            `;
        }
        // Multi-item menu: accordion
        return `
            <div class="mobile-nav-item ${id === currentPage.menuId ? 'open' : ''}" data-has-submenu>
                <button class="w-full flex items-center px-4 py-3 text-base font-semibold uppercase tracking-wide hover:bg-base-200 rounded-lg">
                    ${t('nav_' + id)}
                    <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4 ml-2 transition-transform arrow-icon" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                        <path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7" />
                    </svg>
                </button>
                <div class="submenu pl-4">
                    ${items.map(item => `<a href="${adjustHref(item.href)}" class="block px-4 py-3 text-base font-medium rounded-lg hover:bg-base-200 ${item.id === currentPage.itemId ? 'text-primary' : ''}">${navLabel(item, true)}${item.badgeKey ? renderMenuItemBadge(item.id) : ''}</a>`).join('')}
                </div>
            </div>
        `;
    }).join('');

    $$('.mobile-nav-item[data-has-submenu] button', nav).forEach(btn => {
        btn.addEventListener('click', () => {
            const item = btn.closest('.mobile-nav-item');
            const wasOpen = item.classList.contains('open');
            $$('.mobile-nav-item.open', nav).forEach(i => i.classList.remove('open'));
            if (!wasOpen) item.classList.add('open');
        });
    });
}

function buildSubmenuBar() {
    const bar = $('#submenuBar');
    if (!bar) return;
    const menuConfig = getMenuConfig();

    const centered = modules[currentModule]?.centeredSubmenu;
    bar.innerHTML = menuConfig.map(({ id, items }) => {
        // Don't render submenu for single-item menus
        if (items.length === 1) return '';
        return `
            <nav class="container mx-auto ${centered ? 'justify-center' : 'px-4'} flex items-center submenu-group ${id !== currentPage.menuId ? 'hidden' : ''}" data-group="${id}">
                ${items.map(item => `<a href="${adjustHref(item.href)}"${navTitle(item)} class="submenu-link px-5 py-2 text-base font-semibold tracking-wide uppercase ${item.id === currentPage.itemId ? 'active' : 'text-white/70 hover:text-white'}">${navLabel(item)}${item.badgeKey ? renderMenuItemBadge(item.id) : ''}</a>`).join('')}
            </nav>
        `;
    }).join('');

    // Пересчитать отступы после следующего кадра отрисовки (гарантирует завершение layout)
    requestAnimationFrame(() => {
        requestAnimationFrame(() => {
            initSubmenuMargins();
        });
    });

    // Пересчитать после загрузки шрифтов (кэш может вернуть данные до загрузки шрифтов)
    if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(() => {
            requestAnimationFrame(() => initSubmenuMargins());
        });
    }
}

// Перестроение desktop навигации (вызывается при смене языка/прав)
function buildMainNav() {
    const nav = $('#mainNav');
    if (!nav) return;
    const menuConfig = getMenuConfig();
    nav.innerHTML = menuConfig.map(({ id, items }) => {
        if (items.length === 1) {
            return `<a href="${adjustHref(items[0].href)}" class="nav-link px-5 py-6 text-base font-semibold tracking-wide uppercase ${id === currentPage.menuId ? 'active' : 'opacity-60'}" data-menu-id="${id}">${t('nav_' + id)}</a>`;
        }
        return `<a href="#" class="nav-link px-5 py-6 text-base font-semibold tracking-wide uppercase ${id === currentPage.menuId ? 'active' : 'opacity-60'}" data-submenu="${id}" data-menu-id="${id}">${t('nav_' + id)}</a>`;
    }).join('');
}

// ==================== LANGUAGE UPDATE ====================
function updateHeaderLanguage() {
    // Обновляем все элементы с data-i18n (включая app_name)
    updateAllTranslations();

    // Перестраиваем desktop навигацию (с учётом прав и языка)
    buildMainNav();

    // Обновляем название в селекторе
    if (currentModule === 'housing') {
        $$('.location-name').forEach(el => el.textContent = t('module_housing'));
    } else if (currentModule === 'crm') {
        $$('.location-name').forEach(el => el.textContent = t('module_crm'));
    } else if (currentModule === 'finance') {
        $$('.location-name').forEach(el => el.textContent = t('module_finance'));
    } else if (currentModule === 'portal') {
        $$('.location-name').forEach(el => el.textContent = t('module_portal'));
    } else if (currentModule === 'photos') {
        $$('.location-name').forEach(el => el.textContent = t('module_photos'));
    } else if (currentModule === 'admin') {
        $$('.location-name').forEach(el => el.textContent = t('module_admin'));
    } else if (currentModule === 'shop') {
        $$('.location-name').forEach(el => el.textContent = t('module_shop'));
    } else {
        const loc = locations.find(l => l.slug === currentLocation);
        if (loc) {
            $$('.location-name').forEach(el => el.textContent = getName(loc));
        }
    }

    // Обновляем выпадашку локаций
    buildLocationOptions();
}

function updateFooterLanguage() {
    const menuConfig = getMenuConfig();

    // Обновляем первый уровень меню
    const footerMainNav = $('#footerMainNav');
    if (footerMainNav) {
        footerMainNav.innerHTML = menuConfig.map(menu => `
            <a href="${adjustHref(menu.items[0].href)}" class="text-sm font-bold uppercase tracking-wide ${menu.id === currentPage.menuId ? 'text-primary' : 'opacity-60 hover:opacity-100'}" data-menu-id="${menu.id}">${t('nav_' + menu.id)}</a>
        `).join('');
    }

    // Обновляем второй уровень меню (только если больше одного пункта)
    const footerNav = $('#footerNav');
    if (footerNav) {
        const currentMenu = menuConfig.find(m => m.id === currentPage.menuId);
        const footerLinks = currentMenu ? currentMenu.items : menuConfig[0].items;

        // Показываем только если больше одного пункта
        if (footerLinks.length > 1) {
            footerNav.innerHTML = footerLinks.map(item => {
                const key = `nav_${item.id}`;
                return `<a href="${adjustHref(item.href)}" class="text-sm font-medium uppercase tracking-wide ${item.id === currentPage.itemId ? 'text-primary' : 'opacity-60 hover:opacity-100'}">${t(key)}</a>`;
            }).join('');
        } else {
            footerNav.innerHTML = '';
        }
    }

    // Обновляем девиз
    const footerMotto = $('#footerMotto');
    if (footerMotto) {
        footerMotto.textContent = currentLang === 'ru'
            ? 'ниджа-никат̣а-нива̄сам̇ дехи говардхана твам'
            : 'nija-nikaṭa-nivāsaṁ dehi govardhana tvam';
    }
}

// ==================== SUBMENU ALIGNMENT ====================
const submenuMargins = {};

function calcSubmenuMargin(groupId) {
    // Выравниваем подменю по левому краю первого пункта основного меню (кроме модулей с подменю по центру)
    if (modules[currentModule]?.centeredSubmenu) return 0;
    const firstNavLink = $('#mainNav .nav-link');
    const submenuBar = $('#submenuBar');
    const group = $(`.submenu-group[data-group="${groupId}"]`);
    if (!firstNavLink || !submenuBar || !group) return 0;

    const firstLink = group.querySelector('.submenu-link');
    if (!firstLink) return 0;

    const wasHidden = group.classList.contains('hidden');
    group.classList.remove('hidden');
    firstLink.style.transition = 'none';
    firstLink.style.marginLeft = '0';
    // Force reflow — нужно чтобы браузер применил стили до измерения позиции
    void firstLink.offsetWidth;

    const navLeftX = firstNavLink.getBoundingClientRect().left;
    const linkLeftX = firstLink.getBoundingClientRect().left;
    let margin = navLeftX - linkLeftX;

    // Отступ не должен выталкивать подменю за экран. У человека с одним
    // доступным модулем в верхнем меню одна ссылка, justify-between уносит
    // её к середине, и выравнивание давало отступ в полтысячи пикселей:
    // последние пункты подменю уезжали за край, и каждая страница модуля
    // получала горизонтальную прокрутку. У суперпользователя с восемью
    // модулями этого не видно — ссылка и так слева.
    const ширинаПолосы = submenuBar.clientWidth;
    const нужноМеста = group.scrollWidth;
    const запас = Math.max(0, ширинаПолосы - нужноМеста);
    margin = Math.max(0, Math.min(margin, запас));

    firstLink.style.marginLeft = margin + 'px';
    firstLink.style.transition = '';

    if (wasHidden) group.classList.add('hidden');

    return margin;
}

function initSubmenuMargins() {
    const menuConfig = getMenuConfig();
    menuConfig.forEach(({ id }) => {
        submenuMargins[id] = calcSubmenuMargin(id);
    });
}

function alignSubmenu() {
    const activeGroup = $('.submenu-group:not(.hidden)');
    if (!activeGroup) return;

    const groupId = activeGroup.dataset.group;
    const firstLink = activeGroup.querySelector('.submenu-link');
    if (!firstLink || !groupId) return;

    if (submenuMargins[groupId] !== undefined) {
        firstLink.style.marginLeft = submenuMargins[groupId] + 'px';
    }
}

// ==================== LOCATION ====================
function selectLocation(slug, isInitial = false) {
    const changed = currentLocation !== slug;
    currentLocation = slug;
    localStorage.setItem('srsk_location', slug);
    const loc = locations.find(l => l.slug === slug);
    if (!loc) return;

    // Обновляем название в селекторе (для модулей без локаций показываем название модуля)
    if (currentModule === 'housing') {
        $$('.location-name').forEach(el => el.textContent = t('module_housing'));
    } else if (currentModule === 'crm') {
        $$('.location-name').forEach(el => el.textContent = t('module_crm'));
    } else if (currentModule === 'finance') {
        $$('.location-name').forEach(el => el.textContent = t('module_finance'));
    } else if (currentModule === 'portal') {
        $$('.location-name').forEach(el => el.textContent = t('module_portal'));
    } else if (currentModule === 'photos') {
        $$('.location-name').forEach(el => el.textContent = t('module_photos'));
    } else if (currentModule === 'admin') {
        $$('.location-name').forEach(el => el.textContent = t('module_admin'));
    } else if (currentModule === 'shop') {
        $$('.location-name').forEach(el => el.textContent = t('module_shop'));
    } else {
        $$('.location-name').forEach(el => el.textContent = getName(loc));
        setColor(loc.color);
    }

    $$('.location-dropdown').forEach(d => d.classList.add('hidden'));
    $$('.location-arrow').forEach(a => a.classList.remove('rotate-180'));
    buildLocationOptions();

    // Вызываем колбэк страницы при смене локации (но не при инициализации)
    if (changed && !isInitial && typeof window.onLocationChange === 'function') {
        window.onLocationChange(slug);
    }
}

async function loadLocations() {
    const data = await Cache.getOrLoad('locations', async () => {
        const { data, error } = await db.from('locations').select('*');
        if (error) { console.error('Error loading locations:', error); return null; }
        return data;
    });

    if (!data) return;
    // Локация AB Kitchen принадлежит отдельному desktop-приложению.
    locations = data.filter(loc => loc.slug !== AB_KITCHEN_SLUG);

    if (!locations.some(loc => loc.slug === currentLocation)) {
        currentLocation = locations.find(loc => loc.slug === 'main')?.slug || locations[0]?.slug || 'main';
    }

    buildLocationOptions();
    selectLocation(currentLocation, true); // isInitial = true, чтобы не вызывать колбэк при загрузке
}

// ==================== USER INFO ====================
function updateUserInfo() {
    // Обновляем аватар и имя пользователя в header
    if (!window.currentUser) return;

    const photoUrl = window.currentUser.photo_url || "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Ccircle cx='50' cy='50' r='50' fill='%23d1d5db'/%3E%3C/svg%3E";
    const userName = window.currentUser.name || window.currentUser.email;
    const vaishnavaId = window.currentUser.vaishnava_id;

    // Обновляем аватары (desktop и mobile)
    $$('img[alt="User"]').forEach(img => {
        img.src = photoUrl;

        // Делаем аватар кликабельным
        if (vaishnavaId && !img.parentElement.classList.contains('avatar-link')) {
            const parent = img.parentElement;
            parent.classList.add('avatar-link', 'cursor-pointer', 'hover:opacity-80', 'transition-opacity');
            parent.addEventListener('click', () => {
                window.location.href = adjustHref('vaishnavas/person.html?id=' + vaishnavaId);
            });
        }
    });

    // Обновляем имя пользователя в мобильном меню
    const userNameEl = $('#userName');
    if (userNameEl) {
        userNameEl.textContent = userName;
    }
}

// ==================== EVENT HANDLERS ====================
// Сворачивание навигации по фактическому переполнению, а не по фикс. брейкпоинту.
// Меню меняется от модуля к модулю (у финансов 8 пунктов), и капитель + отступы
// перестают влезать в строку задолго до какого-либо одного порога.
function updateNavMode() {
    const row = $('#headerRow');
    const nav = $('#mainNav');
    if (!row || !nav || !nav.children.length) return;

    // Естественная ширина пунктов меню — меряем на клоне (nowrap, без сжатия),
    // чтобы результат не зависел от текущего состояния nav-compact (нет мигания)
    const probe = nav.cloneNode(true);
    probe.removeAttribute('id');
    probe.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;display:flex;white-space:nowrap;flex-wrap:nowrap;';
    document.body.appendChild(probe);
    const navNeeded = probe.scrollWidth;
    probe.remove();

    const brand = row.querySelector('.header-brand');
    const brandWidth = brand ? brand.getBoundingClientRect().width : 0;
    const RIGHT_RESERVE = 250;  // язык + аватар + выход + отступы
    const GAP = 56;             // зазоры между блоками + запас
    const available = row.clientWidth - brandWidth - RIGHT_RESERVE - GAP;

    document.documentElement.classList.toggle('nav-compact', !!modules[currentModule]?.menuGroups || navNeeded > available);
}

function initHeaderEvents() {
    // Mobile menu toggle
    const mobileMenuBtn = $('#mobileMenuBtn');
    if (mobileMenuBtn) {
        mobileMenuBtn.addEventListener('click', () => {
            $('#mobileMenu').classList.toggle('open');
            $('.menu-icon').classList.toggle('hidden');
            $('.close-icon').classList.toggle('hidden');
        });
    }

    // Location selector
    $$('[data-toggle="location"]').forEach(btn => {
        btn.addEventListener('click', () => {
            const selector = btn.closest('.location-selector');
            const dropdown = $('.location-dropdown', selector);
            const arrow = $('.location-arrow', selector);
            dropdown.classList.toggle('hidden');
            arrow.classList.toggle('rotate-180');
        });
    });

    // Global click handler
    document.addEventListener('click', e => {
        if (e.target.dataset.module) {
            // Клик на модуль (housing, crm) - переключаемся
            switchModule(e.target.dataset.module);
        } else if (e.target.dataset.loc) {
            // Клик на локацию (кухню) - если не в kitchen, сначала переключаемся
            if (currentModule !== 'kitchen') {
                currentModule = 'kitchen';
                localStorage.setItem('srsk_module', 'kitchen');
                // Выбираем локацию и переходим на страницу кухни
                localStorage.setItem('srsk_location', e.target.dataset.loc);
                window.location.href = adjustHref(modules.kitchen.defaultPage);
            } else {
                selectLocation(e.target.dataset.loc);
            }
        } else if (!e.target.closest('.location-selector')) {
            $$('.location-dropdown').forEach(d => d.classList.add('hidden'));
            $$('.location-arrow').forEach(a => a.classList.remove('rotate-180'));
        }
    });

    // Desktop nav (делегирование — buildMainNav() перезаписывает innerHTML)
    const mainNav = $('#mainNav');
    if (mainNav) {
        mainNav.addEventListener('click', e => {
            const link = e.target.closest('.nav-link');
            if (!link) return;
            const submenuId = link.dataset.submenu;

            // Single-item menus: allow navigation (don't preventDefault)
            if (!submenuId) return;

            // Multi-item menus: show submenu
            e.preventDefault();
            $$('.nav-link', mainNav).forEach(l => { l.classList.remove('active'); l.classList.add('opacity-60'); });
            link.classList.add('active');
            link.classList.remove('opacity-60');

            $$('.submenu-group').forEach(g => g.classList.add('hidden'));

            if (innerWidth >= DESKTOP_BP) {
                $('#submenuBar').classList.remove('hidden');
                const group = $(`.submenu-group[data-group="${submenuId}"]`);
                if (group) group.classList.remove('hidden');
                alignSubmenu();
            } else {
                $('#submenuBar').classList.add('hidden');
            }
        });
    }

    // Language switcher
    $$('.lang-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            currentLang = btn.dataset.lang;
            localStorage.setItem('srsk_lang', currentLang);

            // Обновляем весь интерфейс
            updateHeaderLanguage();
            updateFooterLanguage();
            buildMobileMenu();
            buildSubmenuBar();

            // Обновляем кнопки языка
            $$('.lang-btn').forEach(b => b.classList.toggle('active', b.dataset.lang === currentLang));

            // Вызываем колбэк страницы если он задан
            if (typeof window.onLanguageChange === 'function') {
                window.onLanguageChange(currentLang);
            }
        });
    });

    // Window resize with debounce
    addEventListener('resize', Utils.debounce(() => {
        updateNavMode();
        initSubmenuMargins();
    }, 150));

    // Первичная проверка вписываемости меню + пересчёт после подгрузки шрифта
    updateNavMode();
    if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(updateNavMode);
    }
    addEventListener('load', updateNavMode);
}

// ==================== MODULE SWITCHING ====================
function switchModule(moduleId) {
    if (!modules[moduleId]) return;

    currentModule = moduleId;
    localStorage.setItem('srsk_module', moduleId);

    // Переходим на главную страницу модуля; если она пользователю недоступна
    // (например, у роли «просмотр департамента» нет главной финансов) — на первую доступную
    const module = modules[moduleId];
    let target = module.defaultPage;
    if (window.currentUser && !window.currentUser.is_superuser && !hasPagePermission(pagePermissions[target])) {
        const first = filterMenuByPermissions(module.menuConfig || []).flatMap(s => s.items)[0];
        if (first) target = first.href;
    }
    window.location.href = adjustHref(target);
}

// ==================== INIT LAYOUT ====================
// GitHub Pages отдаёт HTML с max-age=600: после деплоя браузер ещё до 10 минут
// показывает старую разметку, а значит и старые ?v= у скриптов — человек тестирует
// вчерашний код и не понимает, почему правок нет. Один раз за сессию сверяем
// версии скриптов с сервером и, если разошлись, перезагружаем страницу.
async function ensureFreshPage() {
    const флаг = 'srsk_fresh:' + location.pathname;
    if (sessionStorage.getItem(флаг)) return;
    sessionStorage.setItem(флаг, '1');   // ставим до перезагрузки — цикл невозможен
    try {
        const версии = html => (html.match(/[\w-]+\.js\?v=\d+/g) || []).sort().join(',');
        const мои = versionsFromDom();
        if (!мои) return;
        const resp = await fetch(location.pathname + '?fresh=' + Date.now(), { cache: 'no-store' });
        if (!resp.ok) return;
        const серверные = версии(await resp.text());
        if (серверные && серверные !== мои) location.reload();
    } catch { /* нет сети — работаем с тем, что загружено */ }
}

function versionsFromDom() {
    return [...document.scripts]
        .map(s => (s.getAttribute('src') || '').match(/[\w-]+\.js\?v=\d+/))
        .filter(Boolean).map(m => m[0]).sort().join(',');
}

async function initLayout(page = { module: null, menuId: 'kitchen', itemId: null }) {
    ensureFreshPage();   // не ждём: если версии разошлись, страница перезагрузится

    // Устанавливаем модуль (из параметра или из localStorage)
    if (page.module) {
        currentModule = page.module;
        localStorage.setItem('srsk_module', currentModule);
    }

    currentPage = page;

    // Ждём переводы и авторизацию параллельно
    await Promise.all([loadTranslations(), waitForAuth()]);

    // Автовыбор доступного модуля (если текущий недоступен)
    if (window.currentUser && !window.currentUser.is_superuser) {
        const config = filterMenuByPermissions(modules[currentModule]?.menuConfig || []);
        const hasAccess = config.some(s => s.items.length > 0);
        if (!hasAccess) {
            const accessible = getFirstAccessibleModule();
            if (accessible) {
                currentModule = accessible;
                localStorage.setItem('srsk_module', currentModule);
            }
        }
    }

    // Проверка доступа к текущей странице
    checkPageAccess();

    // Вставляем хедер (уже с правильной фильтрацией по правам)
    const headerPlaceholder = $('#header-placeholder');
    if (headerPlaceholder) {
        headerPlaceholder.outerHTML = getHeaderHTML();
    }

    // Общие окна вопроса и ввода — на каждой странице, без копирования
    // разметки. Системные confirm() и prompt() во встроенных браузерах
    // (телеграм, почтовые клиенты) не показываются вовсе: confirm молча
    // отвечает «нет», prompt — пусто. Человек жмёт «Утвердить» и не видит
    // ничего. Поэтому вопрос задаётся разметкой страницы.
    if (!document.querySelector('#подтверждение')) {
        const окна = document.createElement('div');
        окна.innerHTML = `
            <dialog id="подтверждение" class="modal">
                <div class="modal-box max-w-md">
                    <h3 class="font-bold text-lg mb-2" id="пдЗаголовок"></h3>
                    <p class="text-sm whitespace-pre-line" id="пдТекст"></p>
                    <div class="modal-action">
                        <form method="dialog"><button class="btn btn-sm">Отмена</button></form>
                        <button class="btn btn-sm" id="пдДа"
                                style="background: var(--current-color); color:#fff;">Да</button>
                    </div>
                </div>
                <form method="dialog" class="modal-backdrop"><button>закрыть</button></form>
            </dialog>
            <dialog id="вводМодал" class="modal">
                <div class="modal-box max-w-md">
                    <h3 class="font-bold text-lg mb-1" id="ввЗаголовок"></h3>
                    <p class="text-sm opacity-70 mb-3" id="ввПодсказка"></p>
                    <input id="ввПоле" type="text" class="input input-bordered w-full" maxlength="300">
                    <textarea id="ввПолеДлинное" class="textarea textarea-bordered w-full" rows="3" hidden></textarea>
                    <div class="modal-action">
                        <form method="dialog"><button class="btn btn-sm">Отмена</button></form>
                        <button class="btn btn-sm" id="ввГотово"
                                style="background: var(--current-color); color:#fff;">Готово</button>
                    </div>
                </div>
                <form method="dialog" class="modal-backdrop"><button>закрыть</button></form>
            </dialog>`;
        document.body.append(...окна.children);
    }

    // Высота шапки — в CSS-переменную. Липкие панели страниц (панель
    // оформления в редакторе, шапки таблиц) опирались на цифру «64px»,
    // написанную руками, а шапка с подменю занимает 116: панель уезжала
    // под неё и пропадала насовсем, как только текст был длиннее экрана.
    const запомнитьВысотуШапки = () => {
        const шапка = document.querySelector('header');
        if (!шапка) return;
        document.documentElement.style.setProperty('--высота-шапки', шапка.offsetHeight + 'px');
    };
    запомнитьВысотуШапки();
    addEventListener('resize', Utils.debounce(запомнитьВысотуШапки, 150));
    // подменю досчитывается после отрисовки — меряем ещё раз
    setTimeout(запомнитьВысотуШапки, 300);

    // Вставляем футер
    const footerPlaceholder = $('#footer-placeholder');
    if (footerPlaceholder) {
        footerPlaceholder.outerHTML = getFooterHTML();
    }

    // Загружаем локации всегда (для выпадающего списка)
    await loadLocations();

    // Устанавливаем цвет для модулей без локаций
    if (currentModule === 'housing') {
        setColor('#8b5cf6');
        $$('.location-name').forEach(el => el.textContent = t('module_housing'));
    } else if (currentModule === 'crm') {
        setColor('#10b981');
        $$('.location-name').forEach(el => el.textContent = t('module_crm'));
    } else if (currentModule === 'finance') {
        setColor('#0d9488');
        $$('.location-name').forEach(el => el.textContent = t('module_finance'));
    } else if (currentModule === 'portal') {
        setColor('#147D30');
        $$('.location-name').forEach(el => el.textContent = t('module_portal'));
    } else if (currentModule === 'photos') {
        setColor('#ec4899');
        $$('.location-name').forEach(el => el.textContent = t('module_photos'));
    } else if (currentModule === 'admin') {
        setColor('#374151');
        $$('.location-name').forEach(el => el.textContent = t('module_admin'));
    } else if (currentModule === 'shop') {
        setColor('#0284c7');
        $$('.location-name').forEach(el => el.textContent = t('module_shop'));
    } else if (currentModule === 'worship') {
        setColor('#6b4226');
        $$('.location-name').forEach(el => el.textContent = t('module_worship'));
    } else if (currentModule === 'departments') {
        setColor('#4f46e5');
        $$('.location-name').forEach(el => el.textContent = t('module_departments'));
    }

    buildMobileMenu();
    buildSubmenuBar();
    initHeaderEvents();
    updateUserInfo();

    // На главной странице (без menuId) скрываем селектор локаций
    if (!page.menuId) {
        $$('.location-selector').forEach(el => el.classList.add('hidden'));
    }

    // Показываем submenu bar
    const submenuBar = $('#submenuBar');
    if (submenuBar) submenuBar.classList.remove('hidden');

    // Применяем переводы ко всем data-i18n элементам на странице
    updateAllTranslations();

    // Обновляем бейдж неподтверждённых предоплат (в фоне, не блокирует рендер)
    if (currentModule === 'crm') { refreshPrepaymentsBadge(); refreshTasksBadge(); }
    const home = /^\/(index\.html)?$/.test(location.pathname);
    if ((home || ['admin', 'finance'].includes(currentModule)) && window.currentUser?.is_superuser) showVisaReminder(home);

    return { db, currentLang, currentLocation, currentModule, locations };
}

/** Управление и Финансы: заявки e-FRRO ждут ответа (950), сроки виз и паспортов у команды и волонтёров (952) — ВГ 22.12 */
async function showVisaReminder(home) {
    if (location.pathname.includes('/settings/visas')) return;   // там свой список
    const now = new Date(), iso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const [apps, dates, again, ext] = await Promise.all([
        db.from('visa_applications').select('last_checked_at, ext_no, visa_people(data, vaishnava_id)').eq('kind', 'registration').in('status', ['submitted', 'action']),
        db.rpc('visa_deadlines'),
        // отказ, срок ожидания прошёл — пора вписать новый въезд и подать заново (958)
        db.from('visa_applications').select('visa_people(data)').eq('kind', 'registration').eq('status', 'draft').lte('wait_until', iso),
        db.rpc('visa_extensions'),   // пора продлевать визу (959)
    ]);
    const main = document.querySelector('main');
    if (apps.error || dates.error || again.error || ext.error || !main) { console.error('Напоминание о визах:', (apps.error || dates.error || again.error || ext.error)?.message); return; }
    const renew = ext.data.filter(x => ['plan', 'soon', 'late'].includes(x.state));
    const who = renew.length ? await db.from('visa_people').select('id, data').in('id', renew.map(x => x.person_id)) : { data: [] };
    const start = new Date(); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - 2);   // не смотрели 3 дня (ВГ 23.12)
    const due = apps.data.filter(a => !a.last_checked_at || new Date(a.last_checked_at) < start);
    const urgent = ['visa_over', 'visa_soon', 'left_check', 'passport_over', 'reg_soon']   /* visa_soon — за 30 дней, с отметкой о визаране за 14 (968) */;
    // Срок прошёл — красным и крупно, везде и на главной; въезд не записан или продление подано — жёлтым «проверить» (ВГ 23.12)
    const waits = new Set(apps.data.filter(a => a.ext_no).map(a => a.visa_people?.vaishnava_id));
    const past = r => r.issues.includes('visa_over'), ask = r => past(r) && ((r.tourist && !r.entry_exact && r.limit_why !== 'visa') || waits.has(r.vaishnava_id));
    const check = dates.data.filter(ask), over = dates.data.filter(r => !ask(r) && (past(r) || r.issues.includes('passport_over')));
    const late = dates.data.filter(r => !check.includes(r) && !over.includes(r) && r.issues.some(i => urgent.includes(i)));
    const esc = l => escapeHtml(l.map(r => r.who).join(', ')), link = '/settings/visas.html?tab=dates';
    const red = over.length ? `<a href="${link}" role="alert" class="block mb-4 rounded-xl px-5 py-4" style="background:#b91c1c;color:#fff"><strong class="block" style="font-size:22px;line-height:1.25">СРОК ПРОШЁЛ: ${esc(over)}</strong><span class="text-sm">Виза, пребывание или паспорт просрочены. Действовать сегодня, открыть «Визы»</span></a>` : '';
    const alarm = red + (check.length ? `<a href="${link}" class="block mb-4 rounded-xl px-5 py-3" style="background:#fffbeb;border:2px solid #f59e0b;color:#92400e"><strong class="block text-lg">Срочно проверить срок в Индии: ${esc(check)}</strong><span class="text-sm">Срок по расчёту прошёл, но въезд не записан или продление на рассмотрении</span></a>` : '');
    // Регистрация FRRO: 14 дней после въезда. С 7-го дня — самой первой плашкой везде, с 10-го красная (ВГ 23.12)
    const since = r => Math.round((new Date(iso + 'T00:00:00') - new Date(r.entry_on + 'T00:00:00')) / 86400000);
    const regs = dates.data.filter(r => r.issues.includes('reg_due') && since(r) >= 7).sort((a, b) => since(b) - since(a));
    const regBar = regs.length ? `<a href="${link}" role="alert" class="block mb-4 rounded-xl px-5 py-4" style="${since(regs[0]) >= 10 ? 'background:#b91c1c;color:#fff' : 'background:#fff7ed;border:2px solid #ea580c;color:#9a3412'}"><strong class="block" style="font-size:22px;line-height:1.25">ПОДАТЬ НА РЕГИСТРАЦИЮ FRRO: ${esc(regs)}</strong><span class="text-sm">${regs.map(r => { const n = 13 - since(r); return `${escapeHtml(r.who)}: ${n < 0 ? `срок прошёл, дней назад: ${-n}` : n ? `осталось дней: ${n}` : 'сегодня последний день'}`; }).join('; ')}. На подачу даётся 14 дней после въезда</span></a>` : '';
    // Тип визы неизвестен — жёлтым «узнать», а не тревога о регистрации (ВГ 24.12, 976)
    const ask5 = dates.data.filter(r => r.issues.includes('type_due'));
    const typeBar = ask5.length ? `<a href="${link}" class="block mb-4 rounded-xl px-5 py-3" style="background:#fffbeb;border:2px solid #f59e0b;color:#92400e"><strong class="block text-lg">Узнать тип визы: ${ask5.map(r => `${escapeHtml(r.who)}, заселился ${r.entry_on.slice(8)}.${r.entry_on.slice(5, 7)}`).join('; ')}</strong><span class="text-sm">Если виза не туристическая, на регистрацию FRRO даётся 14 дней после въезда</span></a>` : '';
    // Финансы: всё целиком — только на «Главной» и ДДС, на рабочих вкладках лишь просроченное и регистрация (ВГ 24.12)
    if (/\/finance\/(?!((index|dds)(\.html)?)?$)/.test(location.pathname)) { main.insertAdjacentHTML('afterbegin', regBar + red); return; }
    if (home) { main.insertAdjacentHTML('afterbegin', regBar + typeBar + alarm); return; }   // на главной — только беда
    // Осталось 7 дней и меньше — открыто; остальное свёрнуто в одну строку со счётчиками (ВГ 24.12)
    const w = new Date(); w.setDate(w.getDate() + 7);
    const week = `${w.getFullYear()}-${String(w.getMonth() + 1).padStart(2, '0')}-${String(w.getDate()).padStart(2, '0')}`;
    const dm = d => `${d.slice(8)}.${d.slice(5, 7)}`, has = i => dates.data.filter(r => r.issues.includes(i));
    const near = r => [r.issues.includes('visa_soon') && r.limit_on, r.issues.includes('reg_soon') && r.registration_until].filter(d => d && d <= week).sort()[0];
    const renewName = x => `${who.data?.find(p => p.id === x.person_id)?.data?.surname || '?'} (подать до ${dm(x.apply_by)})`;
    const bar = (tab, text, names) => names.length ? `<a href="../settings/visas.html?tab=${tab}" class="alert alert-warning mb-4 text-sm flex"><span>⚠ ${text}: ${escapeHtml(names.join(', '))}</span></a>` : '';
    const rest = [
        ['dates', 'сроки', 'Сроки виз и паспортов', late.filter(r => !near(r)).map(r => r.who)],
        ['fly', 'скоро улетают', 'Скоро улетают', has('fly_soon').map(r => r.who)],
        ['stamp', 'нет штампа', 'Нет штампа о въезде в Индию, срок неизвестен', has('no_entry').map(r => r.who)],
        ['visa', 'не внесён срок', 'Не внесён срок визы', has('no_visa').filter(r => r.tourist || r.entry_on <= iso).map(r => r.who)],
        ['check', 'проверить e-FRRO', 'Проверить статус на e-FRRO', due.map(a => a.visa_people?.data?.surname || '?')],
        ['again', 'подать заново', 'Подать в e-FRRO заново', again.data.map(a => a.visa_people?.data?.surname || '?')],
        ['renew', 'продлить', 'Пора продлевать визу', renew.filter(x => x.apply_by > week).map(renewName)],
    ].filter(x => x[3].length);
    main.insertAdjacentHTML('afterbegin', regBar + typeBar + alarm +
        bar('dates', 'Срок виз: осталось 7 дней и меньше', late.filter(near).map(r => `${r.who} (до ${dm(near(r))})`)) +
        bar('renew', 'Срочно подать на продление визы', renew.filter(x => x.apply_by <= week).map(renewName)) +
        (rest.length ? `<details class="group mb-4 rounded-xl text-sm" style="background:#fffbeb;border:1px solid #f59e0b;color:#92400e"><summary class="flex items-center gap-2 px-4 py-3 cursor-pointer"><span class="flex-1"><b>⚠ Визы, нужно сделать:</b> ${rest.map(x => `${x[1]} <b>${x[3].length}</b>`).join(' · ')}</span><svg class="w-5 h-5 shrink-0 group-open:rotate-180" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5"/></svg></summary><div class="px-4 pb-3">${rest.map(x => `<a href="../settings/visas.html?tab=${x[0]}" class="block py-2" style="border-top:1px solid #fde68a"><b class="underline">${x[2]}: ${x[3].length}</b><br>${escapeHtml(x[3].join(', '))}</a>`).join('')}</div></details>` : ''));
}

/** Универсальная система уведомлений */
function showNotification(message, type = 'info') {
    const colors = {
        info: 'alert-info',
        success: 'alert-success',
        warning: 'alert-warning',
        error: 'alert-error'
    };

    const toast = document.createElement('div');
    toast.className = 'toast toast-top toast-end z-[100]';
    toast.innerHTML = `
        <div class="alert ${colors[type] || colors.info} shadow-lg">
            <span>${escapeHtml(message)}</span>
        </div>
    `;
    // открытое модальное окно (<dialog>) лежит поверх всего — уведомление в body было бы под ним
    // и не видно (продавец магазина 12.12: «ОК не срабатывает»); кладём его в самое верхнее окно
    const окна = document.querySelectorAll('dialog[open]');
    (окна[окна.length - 1] || document.body).appendChild(toast);
    setTimeout(() => toast.remove(), 5000);
}

/** Унифицированная обработка ошибок */
function handleError(error, context = '') {
    const message = error?.message || String(error);
    console.error(`[${context}]`, error);

    // Используем showNotification для уведомления
    showNotification(context ? `${context}: ${message}` : message, 'error');
}

// Форматирование количества с округлением вверх
// g, ml, tsp, tbsp — до 1 знака после запятой
// остальные (kg, l, pcs, cup) — до 2 знаков
function formatQuantity(amount, unit) {
    if (['g', 'ml', 'tsp', 'tbsp'].includes(unit)) {
        return Math.ceil(amount * 10) / 10;
    }
    return Math.ceil(amount * 100) / 100;
}

// Заменить битое изображение на заглушку с инициалами
window.replacePhotoWithPlaceholder = function(img) {
    const initials = img.dataset.initials || '?';
    const placeholder = document.createElement('div');
    placeholder.className = 'w-10 h-10 rounded-full bg-gradient-to-br from-purple-500 to-pink-500 flex items-center justify-center text-white font-semibold';
    placeholder.textContent = initials;
    img.replaceWith(placeholder);
};

// Открыть модальное окно с фотографией
function openPhotoModal(photoUrl) {
    if (!photoUrl) return;
    const modal = document.getElementById('photoModal');
    const img = document.getElementById('photoModalImage');
    if (modal && img) {
        img.src = photoUrl;
        modal.showModal();
    }
}

// Выход из системы
async function logout() {
    try {
        const { error } = await db.auth.signOut();
        if (error) {
            console.error('Logout error:', error);
            showNotification(t('layout_logout_error'), 'error');
            return;
        }
        // запомненные карточка и права (auth-check.js) — не для следующего входа
        try { localStorage.removeItem('srsk_access_v1'); } catch (e) { /* ignore */ }
        // Редирект на страницу логина
        window.location.href = '/login.html';
    } catch (err) {
        console.error('Logout exception:', err);
        showNotification(t('layout_logout_error'), 'error');
    }
}

// Экспортируем в глобальную область
window.Layout = {
    init: initLayout,
    db,
    $,
    $$,
    getName,
    getPersonName,
    transliterate,
    transliterateHindi,
    translate,
    setupAutoTranslate,
    setColor,
    t,
    pluralize,
    debounce,
    escapeHtml,
    updateAllTranslations,
    switchModule,
    buildMainNav,
    showLoader,
    hideLoader,
    showNotification,
    handleError,
    formatQuantity,
    openPhotoModal,
    logout,
    updateUserInfo,
    setMenuBadge,
    refreshPrepaymentsBadge,
    refreshTasksBadge,
    get currentLang() { return currentLang; },
    get currentLocation() { return currentLocation; },
    get currentModule() { return currentModule; },
    get locations() { return locations; },
    get translations() { return translations; },
    get modules() { return modules; }
};

})();
