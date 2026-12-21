# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Проект

**ШРСК** (Sri Rupa Seva Kunja) — веб-приложение для управления ашрамом.

- **Stack**: Vanilla JS + DaisyUI 4.x + Tailwind CSS + Supabase (без сборки, CDN)
- **Production**: https://in.rupaseva.com
- **Supabase Project ID (prod)**: `mymrijdfqeevoaocbzfy`
- **Supabase Project ID (dev)**: `vzuiwpeovnzfokekdetq`
- **Языки интерфейса**: русский, английский, хинди
- **Деплой**: GitHub Pages из main (~1-2 мин), нет шага сборки

### AWS (Rekognition)

- **Account**: srsk (8188-1114-2778)
- **Region**: `ap-south-1` (Mumbai)
- **IAM user**: `srsk-rekognition` (policy: `SrskRekognitionOnly`)
- **Ключи**: сохранены в Supabase Edge Function Secrets (`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`)

### Supabase CLI

- **Version**: 2.75.0
- **Access token**: сохранён в `.env.local` (в `.gitignore`)
- **Деплой Edge Functions**: `supabase functions deploy <name> --project-ref mymrijdfqeevoaocbzfy --no-verify-jwt`

---

## Команды

```bash
npm run serve          # Локальный сервер на :3000
npm test               # Все Playwright-тесты
npm run test:headed    # Тесты с браузером
npm run test:ui        # Тесты с UI-интерфейсом
npm run test:kitchen   # Только тесты кухни
npm run test:vaishnavas # Только тесты вайшнавов
npm run test:housing   # Только тесты размещения
npm run test:stock     # Только тесты склада

# Один тест:
npx playwright test tests/kitchen.spec.js --grep "название теста"
```

Тесты в `tests/*.spec.js`, Playwright config в `playwright.config.js`, base URL `http://localhost:3000`, locale `ru-RU`.

---

## Документация

### Ядро системы
| Файл | Содержание |
|------|------------|
| [docs/architecture.md](docs/architecture.md) | Структура проекта, модули, инициализация |
| [docs/auth.md](docs/auth.md) | Авторизация, права, роли |
| [docs/utilities.md](docs/utilities.md) | Layout.*, Utils.*, Cache.*, CrmUtils.*, DateUtils.* |
| [docs/patterns.md](docs/patterns.md) | Паттерны кода: формы, таблицы, модалки |
| [docs/database.md](docs/database.md) | Таблицы БД, связи, типичные запросы |

### Модули
| Файл | Содержание |
|------|------------|
| [docs/modules/kitchen.md](docs/modules/kitchen.md) | Рецепты, меню, продукты, склад |
| [docs/modules/housing.md](docs/modules/housing.md) | Люди, размещение, ресепшен |
| [docs/modules/crm.md](docs/modules/crm.md) | Воронка продаж, сделки, задачи |
| [docs/modules/guest-portal.md](docs/modules/guest-portal.md) | Портал гостя (отдельный дизайн) |
| [docs/modules/worship.md](docs/modules/worship.md) | Поклонение: стандарты, утверждение, замечания |
| [docs/modules/electricity.md](docs/modules/electricity.md) | Поддержание ШРСК: электричество, обслуживание, долг Стройке |

---

## Архитектура

### Структура страницы

Каждая HTML-страница загружает скрипты в строгом порядке:

```html
<head>
    <script src="js/color-init.js"></script>   <!-- ПЕРВЫМ — тема модуля (FOUC prevention) -->
</head>
<body>
    <div id="header-placeholder"></div>
    <main>...</main>
    <div id="footer-placeholder"></div>

    <script src="js/config.js"></script>        <!-- Supabase credentials -->
    <script src="js/cache.js"></script>
    <script src="js/utils.js"></script>
    <script src="js/layout.js"></script>
    <script src="js/date-utils.js"></script>    <!-- Опционально -->
    <script src="js/auth-check.js"></script>    <!-- Опционально: авторизация -->
    <script src="js/pages/timeline.js"></script> <!-- Опционально: page-specific JS -->
    <script>
        async function init() {
            await Layout.init({ module: 'housing', menuId: 'placement', itemId: 'timeline' });
            // загрузка данных...
        }
        init();
    </script>
</body>
```

### Глобальные объекты (доступны после init)

| Объект | Файл | Назначение |
|--------|------|------------|
| `Layout` | layout.js | Центральный хаб: `.db`, `.t()`, `.getName()`, `.handleError()`, `.showNotification()`, `.escapeHtml()`, `.pluralize()`, `.debounce()` |
| `DateUtils` | date-utils.js | `.parseDate()`, `.toISO()`, `.formatDate()`, `.formatDateRange()` |
| `Cache` | cache.js | `.getOrLoad(key, loaderFn, ttl)`, `.invalidate(key)` |
| `Utils` | utils.js | `.isValidColor()`, `escapeHtml()` |
| `CrmUtils` | crm-utils.js | Статусы воронки, иконки, форматирование денег |
| `VaishnavasUtils` | vaishnavas-utils.js | Рендер списков людей |
| `Translit` | translit.js | `.ru()` (кириллица→латиница), `.hi()` (деванагари→IAST) |
| `AutoTranslate` | auto-translate.js | Автоперевод через MyMemory API |
| `window.currentUser` | auth-check.js | Профиль, права текущего пользователя |
| `window.hasPermission(code)` | auth-check.js | Проверка права по коду |

На каждой странице в `<script>` блоке принято определять короткие алиасы:
```javascript
const t = key => Layout.t(key);       // перевод
const e = str => Layout.escapeHtml(str); // XSS-безопасный текст в шаблонах
```

### Page-specific JS (`js/pages/`)

Тяжёлая логика страниц вынесена в отдельные файлы:

| JS-файл | HTML-страница |
|---------|--------------|
| `preliminary.js` | `vaishnavas/preliminary.html` — управление регистрациями на ретрит |
| `timeline.js` | `placement/timeline.html` — шахматка размещения |
| `person.js` | `vaishnavas/person.html` — профиль вайшнава |
| `retreat-guests.js` | `vaishnavas/retreat-guests.html` — гости ретрита |
| `bookings.js` | `placement/bookings.html` — бронирования |
| `kitchen-menu.js` | `kitchen/menu.html` — планирование меню |
| `kitchen-menu-board.js` | `kitchen/menu-board.html` — доска меню |
| `stock-requests.js` | `stock/requests.html` — заявки на склад |
| `departures.js` | `placement/departures.html` — логистика отъездов |

### Работа с БД

```javascript
const { data, error } = await Layout.db
    .from('vaishnavas')
    .select('id, spiritual_name, first_name, last_name')
    .order('spiritual_name');

if (error) { Layout.handleError(error, 'Загрузка'); return; }

Layout.getName(item)  // item.name_ru | name_en | name_hi
Layout.t('save')      // "Сохранить" (i18n)
```

### Модули

| Модуль | Цвет | Папки |
|--------|------|-------|
| Kitchen | #f49800 | kitchen/, stock/ |
| Housing | #8b5cf6 | vaishnavas/, placement/, reception/ |
| CRM | #10b981 | crm/ |
| Admin | #374151 | ashram/, settings/ (только superuser) |
| Worship | #9b2226 | worship/ (стандарты пуджарского отдела) |
| Guest Portal | — | guest-portal/ (отдельная конфигурация и дизайн) |

Цвет модуля задаётся CSS-переменной `--current-color` через `color-init.js`.

### Guest Portal (`guest-portal/`)

Отдельное приложение для гостей ашрама — **не** использует `Layout`, `auth-check.js` и другие глобальные объекты основного приложения. Своя инфраструктура:

- `portal-layout.js` — вместо `Layout` (свой `PortalLayout.t()`, `PortalLayout.showNotification()`)
- `portal-auth.js` — авторизация гостей (`PortalAuth.logout()`)
- `portal-data.js` — загрузка данных (ретриты, меню, трансферы, фото)
- `portal-index.js` — основная страница дашборда (`guest-portal/index.html`)
- Кэш JS: `<script src="js/portal-index.js?v=N">` — **обновлять `?v=N`** при изменениях
- Сворачиваемые блоки — через нативный `<details>`/`<summary>`, CSS: `details:not([open]) .details-chevron { transform: rotate(-90deg); }`
- Стиль заголовков блоков: `font-size: 18px; font-weight: 700; text-transform: uppercase; letter-spacing: 1.5px;`

---

## Ключевые правила

### Имена вайшнавов
```javascript
// spiritual_name → first_name + last_name
const name = vaishnava.spiritual_name ||
             `${vaishnava.first_name || ''} ${vaishnava.last_name || ''}`.trim();
```

### ⚠️ ДАТЫ И ВРЕМЯ — ВСЕГДА ЛОКАЛЬНОЕ ВРЕМЯ! НИКОГДА НЕ UTC!

**Дата-only строки** (`YYYY-MM-DD`) — ВСЕГДА через `DateUtils.parseDate()`:
```javascript
// Правильно — парсит как локальное время (добавляет T00:00:00)
const d = DateUtils.parseDate('2026-02-09');

// Неправильно — new Date('YYYY-MM-DD') парсит как UTC → сдвиг на -1 день!
const d = new Date('2026-02-09');  // ❌
```

**Колонки, требующие parseDate**: `start_date`, `end_date`, `check_in`, `check_out`, `birth_date`, `date`, `period_from`, `period_to`, `due_date`, `inventory_date`, `problem_date`.

**Timestamps** (`flight_datetime`, `created_at`, `updated_at`) — безопасны с `new Date()`.

**Клонирование Date-объектов** (`new Date(existingDateObj)`) — безопасно, не менять.

**Получение ISO-даты**: `DateUtils.toISO(date)` вместо `toISOString().split('T')[0]`.

**ВАЖНО:** datetime-local инпуты сохраняют время БЕЗ таймзоны → PostgreSQL TIMESTAMPTZ хранит его как UTC. При чтении из БД приходит `+00:00`, и `new Date()` сдвигает на таймзону браузера. Поэтому ВСЕГДА используй `.slice(0, 16)` перед `new Date()` для значений из TIMESTAMPTZ — это убирает ложную таймзону и парсит как локальное время.

### Приоритет дат размещения

Даты заезда/выезда гостя определяются цепочкой fallback (`js/pages/preliminary.js`):

```
resident.check_in/check_out       ← существующее размещение (DATE)
→ arrival/departure_datetime      ← индивидуальная дата приезда/отъезда (TIMESTAMPTZ, .slice(0,10))
→ guest_transfers.flight_datetime ← дата рейса (TIMESTAMPTZ, .slice(0,10))
→ retreat.start_date/end_date     ← даты ретрита (DATE)
```

Занятость комнат считается по **пиковой одновременной** загрузке (sweep line), а не по суммарному количеству проживавших.

### CHECK constraints в БД

```
retreat_registrations.status: 'guest' | 'team' | 'volunteer' | 'vip' | 'cancelled'
retreat_registrations.meal_type: 'prasad' | 'self' | 'child'
```

Отправка других значений → ошибка 400 от Supabase.

### Категории резидентов и цвета шахматки

Таблица `resident_categories` определяет цвета баров в `timeline.html`:

| Категория | Цвет | ID |
|-----------|------|----|
| Команда | #10b981 (зелёный) | `10c4c929-...` |
| Гость | #3b82f6 (синий) | `6ad3bfdd-...` |
| Участник ретрита | #8b5cf6 (фиолетовый) | `a825c26c-...` |
| Волонтёр | #f59e0b (оранжевый) | `cdb7a43e-...` |
| Важный гость | #f76a3b (красный) | `ab57efc9-...` |

При заселении `category_id` назначается автоматически через `STATUS_CATEGORY_MAP` в `preliminary.js`:
- `reg.status = 'guest'` → Участник ретрита
- `reg.status = 'team'` → Команда
- `reg.status = 'volunteer'` → Волонтёр
- `reg.status = 'vip'` → Важный гость
- fallback → Гость

### Трансферы: 4 направления

```
arrival           ← из аэропорта (рейс прилёта)
arrival_retreat   ← на ретрит (если НЕ сразу из аэропорта, direct_arrival=false)
departure_retreat ← с ретрита (если НЕ сразу в аэропорт, direct_departure=false)
departure         ← в аэропорт (рейс вылета)
```

На одного гостя может быть от 0 до 4 трансферов.

### Иконки — только SVG, не эмодзи!

В интерфейсе используются **inline SVG** (Heroicons-стиль) — `<svg>` с `<path stroke-linecap="round">`. Эмодзи (✈️, 🚐, 🏠 и т.д.) **не использовать** — заменять на SVG-иконки. Для такси/трансфера используется фирменная иконка «шашечки» (TAXI-car SVG из `placement/transfers.html`).

### XSS защита
```javascript
Layout.escapeHtml(user.name)                    // экранировать пользовательские данные
Utils.isValidColor(color) ? color : '#ccc'      // валидировать цвета
```

Также доступна функция `e()` как короткий алиас для `escapeHtml` в шаблонах.

### Права доступа и Auth-First Rendering

**Auth-First**: `Layout.init()` ждёт auth-check.js через `Promise.all([loadTranslations(), waitForAuth()])` перед рендером навигации. Всё рендерится один раз — без flash.

```javascript
// Проверка прав в коде
if (!window.hasPermission?.('edit_products')) return;
if (window.currentUser?.is_superuser) { ... }
```

**HTML-атрибуты**:
- `data-permission="edit_products"` — скрыть элемент если НЕТ права
- `data-no-permission="edit_products"` — показать элемент если НЕТ права (обратная логика)

**Навигация фильтруется по правам**: `pagePermissions` в layout.js (50+ записей путь→право), `filterMenuByPermissions()`, `buildLocationOptions()`. Если модуль недоступен — автопереключение через `getFirstAccessibleModule()`.

Подробнее: [docs/auth.md](docs/auth.md), [docs/roles-permissions.md](docs/roles-permissions.md).

### Event delegation (паттерн для действий в шаблонах)
```javascript
// В HTML: data-action="delete" data-id="${id}"
document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    switch (btn.dataset.action) {
        case 'delete': handleDelete(btn.dataset.id); break;
    }
});
```

Для контейнеров, которые перерисовываются — флаг `_delegated` для предотвращения дублирования слушателей.

### Кэширование
```javascript
const buildings = await Cache.getOrLoad('buildings', () => loadBuildings(), 60000);
Cache.invalidate('buildings');
```

Ключи кэша: `buildings`, `buildings_with_rooms`, `buildings_names`, `rooms`, `retreats`, `all_retreats`, `translations_v5`.

---

## Ключевые таблицы БД

### Связь: ретрит → регистрация → трансферы → размещение

```
retreats (start_date, end_date)
  └─ retreat_registrations (vaishnava_id, arrival_datetime, departure_datetime,
                            meal_type, status, direct_arrival, direct_departure)
       └─ guest_transfers (direction, flight_datetime, flight_number, needs_transfer)
            direction: 'arrival' | 'arrival_retreat' | 'departure_retreat' | 'departure'

vaishnavas (spiritual_name, first_name, last_name, gender, phone, email, ...)
  └─ residents (room_id, retreat_id, check_in DATE, check_out DATE, status, category_id)
       └─ rooms (number, capacity, building_id, floor)
            └─ buildings (name_ru, name_en, name_hi)
```

### CRM воронка
```
crm_deals: lead → working → invoiced → booked → checklist → ready → completed (+ cancelled)
```

### CRM: автозадачи и шаблоны

`crm_task_templates (retreat_id, trigger_status, title, days_offset, priority, is_active)` —
шаблоны задач. Триггер `crm_auto_tasks()` на `crm_deals` создаёт задачи в `crm_tasks`
при **входе сделки в стадию** (INSERT или UPDATE со сменой статуса).

**Переопределение**: если у ретрита есть активные шаблоны для стадии — они **полностью
перекрывают** дефолтные (`retreat_id IS NULL`) для этой стадии. Плейсхолдер `{guest}`
в `title` подставляется именем гостя.

**Менеджеры**: `crm_manager_queue` — источник списка активных менеджеров для
выпадашек и round-robin (`CrmUtils.getNextManager(retreatId)`).

---

## ⚠️ Боевая среда — единственная

Dev-проекта нет: `mymrijdfqeevoaocbzfy` — это живые деньги, живые гости и живой сайт.
Деплой автоматический: push в `main` оказывается на https://in.rupaseva.com через 1–2 минуты,
без ревью и без промежуточной среды.

**Правила, обязательные для любой сессии:**

1. **Сухой прогон перед любой записью в БД.** MCP `execute_sql` коммитит по умолчанию,
   поэтому проверка делается одним вызовом с транзакцией:
   ```sql
   begin;  /* ... запрос ... */  rollback;
   ```
   Посмотреть результат, и только потом выполнять по-настоящему.
2. **Никакого UPDATE/DELETE без WHERE по конкретным id.** Массовые правки данных —
   только после того, как отдельным SELECT показано, сколько строк и каких заденет.
3. **Финансовые данные меняются через RPC `fin_*`, а не прямым SQL.** У них есть
   проверки, идемпотентность и журнал; прямой UPDATE их обходит и ломает сходимость.
   Исключение — точечные исправления данных, и только после сухого прогона.
4. **Перед правкой логики расчётов — измерить влияние.** Воспроизвести старую и новую
   формулу на реальных данных за период и сравнить числа (как делалось для едоков
   и для авансов). Правка расчёта без замера «до/после» не выкладывается.
5. **Проверять роль, а не только себя.** Функции `fin_*` работают под правами
   пользователя; проверка делается симуляцией:
   ```sql
   select set_config('request.jwt.claims', json_build_object('sub','<user_id>','role','authenticated')::text, true);
   ```
6. **Кэш JS.** После правки любого `js/*.js` поднять `?v=N` во **всех** HTML, где он
   подключён (`grep -rl`), иначе у части людей останется старый код.
7. **Проверить, что выложилось.** После push дождаться и убедиться:
   `curl -s https://in.rupaseva.com/<страница> | grep -o '<файл>?v=[0-9]*'`
8. **Правки данных — от имени того, кто просит.** Журналы (история брони `resident_change_log`,
   `fin_audit_log` и др.) берут автора из `auth.uid()`; у прямого SQL его нет → «автоматически».
   Поэтому в КАЖДЫЙ `execute_sql`, который меняет данные (INSERT/UPDATE/DELETE, вызов `fin_*`),
   первой строкой в том же вызове ставить автора по пользователю компьютера (`whoami`):
   ```sql
   select set_config('request.jwt.claims', json_build_object('sub','<user_id>')::text, true);
   ```
   | `whoami` | Кто | user_id |
   |----------|-----|---------|
   | `vanamaligopaldas` | Ванамали Гопал дас | `8b7c3cfb-9ba8-4ea6-9c94-652c6ee33746` |
   | `adrian` | Ачинтья Кришна дас | `2160b531-4e37-4d2a-ba46-cc1ee230cfeb` |

   Другой пользователь компьютера — спросить, от чьего имени, не угадывать.

**Бэкапы.** План Pro: суточные бэкапы, хранение 7 дней. PITR как аддон —
уточнять статус перед рискованными операциями. Восстановление теряет весь день,
поэтому дешевле не ошибиться, чем откатываться.

---

## Миграции

SQL-миграции в `supabase/` нумеруются `001_` — `161_`. Новые миграции через MCP:

```javascript
mcp__supabase__apply_migration({ project_id: 'mymrijdfqeevoaocbzfy', name: '140_description', query: 'SQL...' })
```

Другие MCP-операции:
```javascript
mcp__supabase__execute_sql({ project_id, query })
mcp__supabase__list_tables({ project_id, schemas: ['public'] })
mcp__supabase__get_logs({ project_id, service: 'auth' })
mcp__supabase__get_advisors({ project_id, type: 'security' })
```

---

## Частые проблемы

| Проблема | Решение |
|----------|---------|
| Лимит 1000 записей | Пагинация через `.range()` |
| Кэш переводов устарел | `Cache.invalidate('translations_v5')` |
| RLS ошибка | Использовать `.select()` вместо `.single()` |
| N+1 запросы | Загрузить всё через `.in()`, группировать на клиенте |
| Tailwind desktop | `tailwind.config = { theme: { extend: { screens: { 'desktop': '1200px' } } } }` |
| Кэш JS после деплоя | Обновить `?v=N` в `<script src="...js?v=N">` |
| Меню/навигация не обновляется | Бампать `layout.js?v=N` во ВСЕХ HTML (`sed -i '' 's\|v=N\|v=N+1\|g'`), иначе браузеры держат старое меню |
| `departures.js` formatDateTime | Своя реализация (DD.MM HH:MM), не заменять на DateUtils |
| `crm-utils.js` formatDateTime | Принимает полные timestamps, не менять на parseDate |

---

## Язык

Весь код, комментарии и коммиты — на русском языке.

# Важные принципы

**Tradeoff:** These guidelines bias toward caution over speed. For trivial tasks, use judgment.

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:
- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:
- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

## 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:
```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

---

**These guidelines are working if:** fewer unnecessary changes in diffs, fewer rewrites due to overcomplication, and clarifying questions come before implementation rather than after mistakes.