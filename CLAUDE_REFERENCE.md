# TaskHub — Справочник деталей

> Читается по необходимости. Актуальные правила и запреты — в `CLAUDE.md`.

---

## Проект и стек
Внутренняя платформа управления задачами. Заменяет Google Sheets + Битрикс. Логика: Asana/Битрикс — бэклог, спринты, проекты, аналитика.

- **Frontend**: Next.js 16.2.7 (App Router) + TypeScript
- **UI**: Tailwind CSS (без UI библиотек)
- **БД**: Supabase (PostgreSQL) — проект `taskhub-prod`, ID: `zsmhyuvxldwedshjmvjg`
- **Auth**: Supabase Auth (email/password), **Real-time**: Supabase Realtime, **Files**: Supabase Storage
- **Деплой**: Vercel → **https://taskhub-ecru.vercel.app**

---

## Структура файлов
```
app/(auth)/login · register · forgot-password · reset-password
app/auth/confirm/route.ts  ← приём ссылок из писем Supabase (recovery, invite)
app/(dashboard)/dashboard · projects · projects/[id]/backlog|sprint|settings · my-tasks · admin
lib/supabase/client.ts · server.ts · admin.ts
lib/queries/projects.ts · tasks.ts · sprints.ts · comments.ts
lib/utils/time.ts  ← minutesToDisplay / displayToMinutes
components/backlog/ · sprint/ · task/ · modals/
types/index.ts · proxy.ts
```

---

## Дизайн

### CSS переменные
```
--bg: #0F1117       (фон страницы)
--surface: #181C27  (карточки, панели)
--surface2: #1F2436 (вложенные элементы)
--text: #E8EAF0     (основной текст)
--text2: #8892A4    (второстепенный текст)
--accent: #4F8EF7   (синий, акцент)
--green: #2DD4A0
--red: #F75C6E
--yellow: #F7C04F
--border: rgba(255,255,255,0.08)
```

### Шрифты
- `Geologica` — основной
- `JetBrains Mono` — числа, время, даты (`var(--font-mono)`)

---

## Роли
`admin` · `owner` (создатель проекта) · `manager` (назначается) · `member` · `viewer`

Регистрация: `pending` → admin подтверждает → `active`. До подтверждения вход заблокирован.

`owner` — тот кто создал проект (не admin автоматически).

---

## Восстановление пароля

Пароли лежат в Supabase Auth как bcrypt-хэш — прочитать нельзя, только перезаписать.

**Путь пользователя:** `/login` → «Забыли пароль?» → `/forgot-password` (`resetPasswordForEmail` с `redirectTo` на `/auth/confirm?next=/reset-password`) → письмо → `/auth/confirm` → `/reset-password` (`updateUser({ password })`).

`app/auth/confirm/route.ts` принимает оба формата ссылки: `token_hash` + `type` (`verifyOtp` — работает в любом браузере) и `code` (`exchangeCodeForSession` — PKCE, только в том браузере, где запрашивали). Без параметров — пропускает на `next`, чтобы клиент разобрал токены из хэша. Битая или просроченная ссылка → `/forgot-password?error=link|expired`.

`publicRoutes` в `proxy.ts`: `/login`, `/register`, `/forgot-password`, `/reset-password`, `/auth`. Новый маршрут без авторизации → добавлять сюда, иначе proxy отправит на `/login`.

**Сброс силами админа** — основной рабочий путь. Карточка пользователя в админке → «Сбросить пароль» → временный пароль на экране (`resetUserPassword` в `app/(dashboard)/admin/actions.ts`, Admin API, без писем и лимитов). Показывается один раз, себе сбросить нельзя, суперадмина трогает только суперадмин (`guardTarget`).

**Ограничения почты Supabase (free + встроенный провайдер)** — почему письмо не запасной вариант, а предмет отдельной настройки:
- `rate_limit_email_sent` = **2 письма в час на весь проект**. Меняется только после подключения своего SMTP.
- Шаблоны писем редактировать **запрещено**: Management API отвечает `Email template modification is not available for free tier projects using the default email provider`. Поэтому в письме дефолтный `{{ .ConfirmationURL }}` → PKCE-код → ссылка срабатывает только в том браузере, где её запросили.
- `smtp_max_frequency` = 60 с одному адресу, `mailer_otp_exp` = 3600 с, `password_min_length` = 6 (в UI требуем 8).
- Свой SMTP (Resend / Brevo / SES) снимает и лимит, и запрет на шаблон. Тогда шаблон recovery стоит перевести на `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=/reset-password` — `route.ts` это уже понимает, и ссылка начнёт открываться на любом устройстве.

**URL Configuration** (Dashboard): Site URL `https://taskhub-ecru.vercel.app`, Redirect URLs — `https://taskhub-ecru.vercel.app/**` и `http://localhost:3001/**`. Без них `redirectTo` игнорируется и ссылка ведёт на Site URL.

---

## База данных — полная схема

### profiles
```
id (UUID, FK auth.users) · full_name · login (unique) · role (admin|employee)
status (active|inactive|pending) · avatar_url · created_at
```

### projects
```
id · name · description · color · default_assignee_mode (creator|specific|manual)
default_assignee_id · week_cycle_type (mon-sun|custom|manual) · default_deadline
auto_recurring · created_by · created_at
```

### project_members
```
id · project_id · user_id · role (owner|manager|member|viewer) · UNIQUE(project_id, user_id)
```

### sprints
```
id · project_id · name · date_from · date_to · status (active|closed)
is_fixed (boolean, default false) · fixed_at (timestamptz) · fixed_task_ids (uuid[])
created_by · created_at
```

### sprint_columns
```
id · sprint_id · name · color · order_index
```

### tasks
```
id · project_id · title · description · type (task|epic) · status (backlog|sprint|done|deleted)
assignee_id · creator_id · deadline · time_estimate (минуты, integer) · parent_task_id · sprint_id
column_id · column_order · backlog_order · is_recurring · recurring_config (jsonb)
tags · workflow_status (new|in_progress|review|done|cancelled) · closed_at · created_at · updated_at
```

### comments
```
id · task_id · author_id · text · attachments (jsonb) · created_at
```

### task_history
```
id · task_id · user_id · action · old_value · new_value · created_at
```

### access_settings
```
id · user_id · visible_user_ids (uuid[])
```

### notifications
```
id · user_id · actor_id (FK profiles) · type · task_id · expense_request_id
data (jsonb) · is_read · created_at
```
Типы (CHECK на колонке, расширять вместе с `NotificationType` в `lib/notifications.ts`):
`task_assigned` · `assignee_changed` · `creator_changed` · `status_changed` · `comment_added`
`deadline_soon` · `deadline_overdue` · `expense_submitted` · `expense_decided` · `expense_comment` · `expense_paid`

**`actor_id` ссылается на `profiles`, а не на `auth.users`** — колокольчик подтягивает имя автора
через `profiles!notifications_actor_id_fkey`, и на `auth.users` PostgREST связь не находит (PGRST200).

**Исторический урок (28 сентября 2026).** Уведомления не создавались НИ РАЗУ с момента появления
функции: таблицу завели вручную, и она разошлась с кодом по трём пунктам — не было колонок
`actor_id` и `data` (PGRST204), CHECK разрешал только старые имена `assigned|commented|sprint_fixed|mentioned`
(23514), а `actor_id` ссылался на `auth.users` (PGRST200 при чтении). Сбой был невидим, потому что
результат `insert` не проверялся. Теперь `createNotifications` пишет ошибку в лог — **не убирать
эту проверку**, иначе следующее расхождение схемы снова будет молчать месяцами. Миграция
`20260928100000_notifications_missing_columns.sql`.

Клик по уведомлению о задаче ведёт на `/projects/<id>/backlog?task=<taskId>` — `BacklogBoard`
читает `?task=` и открывает карточку (иначе человек попадал в бэклог и искал задачу глазами).

---

## Ключевые механики

### Бэклог
- Все задачи со статусом `backlog`
- Эпики вверху с прогресс-баром подзадач (`subtask_total` / `subtask_done`)
- Drag & drop сортировка (`backlog_order`)
- Перенос в спринт: кнопка "В спринт" ИЛИ перетаскивание мышкой в спринт-панель (правая часть экрана)
- "Убрать из эпика": устанавливает `parent_task_id = null`, задача уходит на корневой уровень
- **Выполненных задач в бэклоге нет.** Как только `workflow_status` становится `done`/`cancelled`, задача из бэклога уводится в архив: `status='backlog'` → `status='done'` (см. `lib/queries/task-archive.ts`, `backlogArchivePatch`). Обратно: снятие статуса возвращает её в конец бэклога. Архив виден только в «Мои задачи» → колонка «Выполненные». Логика применяется во ВСЕХ точках смены статуса: `updateTask` (инлайн-дропдаун бэклога + драйвер) и `updateTaskWorkflowStatus` (инлайн-дропдаун «Мои задачи»). Задачи спринта не трогаются (их архивирует `closeSprint`).
- **Архив эпика** (`syncEpicSubtasksArchive`): при уходе эпика в архив его подзадачи не остаются сиротами. Выполненные подзадачи уходят в архив вместе с эпиком; невыполненные ОСТАЮТСЯ в бэклоге, но отвязываются (`parent_task_id=null`) — становятся самостоятельными задачами.

### Спринт (панель на странице бэклога)
- Эпики раскрываются, подзадачи внутри
- Drag & drop: top-level задачи сортируются, подзадачи перетаскиваются между эпиками
- Любую задачу/эпик можно вернуть в бэклог через "В бэклог" в меню
- **Создание задачи прямо на странице спринта**: в футере каждой колонки «+ Задача» — быстрый ввод (название + Enter, поле остаётся открытым) + «Подробнее» (полная `CreateTaskModal` с `skipCreate`). Задача создаётся `createSprintTask` со `status='sprint'`, `column_id` = колонка (добавлен параметр). В бэклоге не появляется (там только `status='backlog'`), видна в спринт-панели и в «Мои задачи». Оптимистичный `createInColumn` (temp id → реальный).
- **Инлайн статус/приоритет на карточке спринт-борда** (`SprintTaskCard`): портал-дропдауны прямо на карточке, без открытия drawer. Триггеры гасят `pointerdown`+`click` (иначе стартует drag / откроется drawer), закрываются по скроллу. Хендлеры (`handleInlineWorkflow`/`handleInlinePriority`) — оптимистичный `setTaskMap` + `updateTask`.
- **Связка статус ↔ колонка «Готово»**: смена статуса на `done` через инлайн-дропдаун переносит карточку в колонку с `role='done'` (через `moveTaskInSprint`); смена с `done` на другой статус в колонке «Готово» — в первую обычную колонку. Симметрично drag-поведению в `handleDragEnd`.
- **Живая эффективность**: в шапке спринт-панели бейдж «эффект. X%» по активному спринту, считается на клиенте из текущих задач (пересчёт вживую при смене статуса). Клик → портал-поповер с разбивкой по исполнителям. Формула — единый `computeEfficiency` в `lib/utils/efficiency.ts` (тот же, что в истории/аналитике): времяВыполненных / время(выполненных+невыполненных); без времени — по количеству; эпики/отменённые/удалённые исключены.

### Фиксация недели (Snapshot)
- Кнопка "Зафиксировать" в шапке спринт-панели на странице бэклога
- Доступна ЛЮБОМУ пользователю (не только admin)
- Перед фиксацией: проверка задач без дедлайна и без оценки времени (предупреждение, не блокирует)
- На confirm: сохраняет `{ is_fixed: true, fixed_at: now(), fixed_task_ids: [текущие task IDs] }`
- **Снапшот**: фиксирует список задач на момент нажатия для аналитики
- После фиксации: задачи ОСТАЮТСЯ свободными — можно добавлять, убирать в бэклог
- Бейдж "Зафиксировано 15 июн." показывается в шапке спринт-панели и в шапке спринт-доски
- `fixed_task_ids` используется аналитикой для сравнения "что было запланировано" vs "что выполнено"

### Спринт-доска (канбан)
- Колонки по дням недели (Пн-Сб) или кастомные
- Drag & drop карточек между колонками (`column_id`, `column_order`)
- Шапка показывает бейдж фиксации если `is_fixed = true` (read-only, кнопки фиксации тут нет)
- **ВАЖНО (кэш):** `getSprintData` завёрнут в `unstable_cache` (тег `tasks-${projectId}`), а `SprintBoard` — чисто оптимистичный, без `useEffect`-синка. Поэтому ЛЮБОЙ серверный экшен, меняющий колонки/задачи спринта, ОБЯЗАН вызвать `revalidateTag(\`tasks-${projectId}\`)`, иначе изменения записываются в БД, но при следующем заходе борд читает старый кэш и «схлопывает» задачи в первую колонку. Так был баг: `moveTaskInSprint`/`reorderSprintColumns` не ревалидировали.

### Аналитика эффективности
- **Доступ — проектный** (не по `access_settings`): админ («я») видит ВСЕ проекты; остальные — только проекты, где они участники (`project_members.user_id`). Внутри проекта видны все его участники. Данные грузятся на сервере: `getAnalyticsProjects(userId, isAdmin)` → список проектов, затем `getProjectAnalytics(projectId)` по каждому. Нет доступных проектов → redirect на `/dashboard`.
- `getProjectAnalytics` (в `lib/queries/analytics.ts`) возвращает `ProjectAnalytics { project_id, project_name, users, sprintsByUser, weekly }`: участники проекта, понедельные `SprintStat[]` каждого В ЭТОМ проекте, и `weekly: WeekPoint[]` — эффективность проекта в целом по неделям. Разбивка задач спринта по `assignee_id`. Кэш-теги: `sprints-<projectId>`, `members-<projectId>`, `profiles`.
- Компонент `AnalyticsView` получает `projects: ProjectAnalytics[]`. Селектор проекта (`ProjectSelect`, кастомный портал-дропдаун) — «Все проекты» (если проектов >1) или конкретный; при «Все» users/sprintsByUser мёржатся. Выбор проекта персистится (`usePersistedFilter`, ключ с `currentUserId`). Наверху — период текущей недели «Текущая неделя: dd.mm – dd.mm» (`fmtWeekRange`, `lib/utils/week.ts`). Два режима:
  - **Сводка** (`EfficiencySummary`, дефолт) — матрица строк × колонки-недели. **Строки зависят от выбора проекта:** «Все проекты» → строки = **проекты** (каждый проект ≈ ответственный за него; ячейка = эффективность проекта за неделю из `weekly`, агрегируется взвешенно по `total_tasks`); конкретный проект → строки = **сотрудники** этого проекта (ячейка считается через `computeEfficiency` по задачам сотрудника за неделю). `EfficiencySummary` универсальный — принимает `rows: SummaryRow[]` (`{id, name, color, avatarText, isProject, cells: {monday→{eff,active}}, ongoingFrom}`), `weeksCount`, `entityLabel`, `onOpenRow`. **Клик по строке-проекту** → выбирает этот проект (разворот в его сотрудников); **клик по сотруднику** → режим «По сотруднику». Ось недель выровнена по календарным неделям (понедельник ISO, `mondayOf`), непрерывная. Липкие крайние колонки: слева — название + спарклайн тренда + среднее %, справа — «Текущая» (период недели). Единый `overflow-auto`, `maxHeight:56vh`, автоскролл вправо. Ячейка = `EffPill` (цвет-порог `efficiencyColor`), пустая = «·». Аватар проекта — квадрат с иконкой-папкой, сотрудника — круг с буквой.
  - **Индикатор спринта на этой неделе**: точка на аватаре — зелёная = начал НОВЫЙ спринт на текущей неделе (`mondayOf(date_from) === currentMonday`), жёлтая = активный спринт тянется с прошлой недели (`ongoingFrom`), серая = не начат. В колонке «Текущая»: `EffPill` (начал) / «идёт с dd.mm» / «не начат». Чип-сводка «Начали спринт: X/Y» + «Средняя: N%». Управление — в верхней панели `AnalyticsView`: фильтр сотрудников (`UserFilter`, только в режиме конкретного проекта) + выбор недель `8/12/Всё`, оба персистятся.
  - **Графики внизу** (`AnalyticsCharts`) — SVG-линейные графики (area + линия + точки, цвет по последнему значению): секция «График по проектам» (по `weekly` каждого проекта) и «График по сотрудникам» (понедельная эффективность каждого).
  - **По сотруднику** — детальный вид: слева список, справа активный спринт + история недель выбранного.
- Использует `fixed_task_ids` для сравнения плана vs факта.
- **История — «замороженный» набор задач, но цифры пересчитываются вживую** из текущего состояния задач (правка задачи меняет цифры прошлого спринта). Поэтому в «Истории спринтов» задачи открываются в **режиме только для чтения**: `TaskDrawer` с пропом `readOnly` (все дропдауны/инпуты/комментарии заблокированы, бейдж «Только просмотр»). Данные тянет `getTaskForDrawer` (из `my-tasks/actions`). Реопен выполненной задачи делается вручную в бэклоге, чтобы не переписывать историю.

### Превращение задача ↔ эпик
- `convertTaskType(taskId, projectId, toType)` в `backlog/actions.ts`. Отличие эпик/задача — только `type` + связи.
- **Задача → эпик**: `type='epic'`; если была подзадачей — отвязываем (`parent_task_id=null`, эпик не вложенный), в бэклоге даём `backlog_order` в конец.
- **Эпик → задача**: подзадачи отвязываются (`parent_task_id=null`) и становятся самостоятельными (backlog — порядок в конец, sprint — сохраняют колонку); сам эпик → `type='task'`.
- UI: пункт в kebab-меню карточки (`onConvertType` в `task-card.tsx`) + кнопка у метки типа в `TaskDrawer` (кроме `readOnly`). Клиент полагается на `router.refresh()` + merge-эффект бэклога (структурная перестройка), без ручного оптимистичного пересбора.

### Назначение задач
- `creator_id` — постановщик (кто создал)
- `assignee_id` — исполнитель (кто выполняет)

### Мои задачи
- Агрегирует задачи со ВСЕХ проектов (бэклог + спринт), группирует по дедлайну в 6 колонок (+ «Выполненные»). Запрос: `getMyTasks` (`assignee_id` OR `creator_id`, кроме `deleted`).
- Фильтр по роли (исполнитель / постановщик, мультивыбор). **Дефолт — оба вкл. для всех** (и сотрудники раздают задачи друг другу, поэтому постановщик тоже важен). Сузить можно кнопками. См. `roleFilter` в `my-tasks-board.tsx`.

### Фильтр по исполнителю (общий компонент)
- `components/common/user-filter.tsx` (`UserFilter`) — портал-мультиселект по людям, есть на «Мои задачи», бэклоге, спринте.
- **Мои задачи**: у админа выбирает, ЧЬИ задачи агрегировать (`getTasksForUsers` / `fetchTasksForUsers`, только админ смотрит чужих); роль-чипы фильтруют отношение. Дефолт — текущий юзер.
- **Бэклог / Спринт**: фильтрует карточки по `assignee_id` (для всех, они и так видят все задачи проекта). **Важно:** при активном фильтре DnD ОТКЛЮЧАЕТСЯ (`useSensors(...(filterActive ? [] : [sensor]))`) — иначе переупорядочивание отфильтрованного подмножества сломает `backlog_order`/`column_order`.
- Кнопка фильтра на бэклоге — в верхней навигации (обёртка `BacklogView` держит состояние и передаёт `assigneeFilter` в `BacklogBoard`).
- Фильтр влияет и на спринт-панель (правая часть страницы бэклога): `SprintPanel` принимает `assigneeFilter`, фильтрует ТОЛЬКО отображение (`viewTasks` → дерево + статы/эффективность), а мутации (`onTasksChange`) всегда идут по полному `tasks`, иначе скрытые задачи потерялись бы из стейта.

### Повторяющиеся задачи
- `recurring_config: { day_of_week: 5, time_estimate_minutes: 120 }`
- При создании спринта: авто-добавление или кнопка "Добавить повторяющиеся"

### CRM → Ученики (`lib/crm/students.ts`)
- Счёт ведётся **не от Битрикса, а от отметки владельца** (`student_baseline`: 341 на 30.09.2026) плюс движения после неё. По воронкам Битрикса набирается ~386 — расхождение в незаполненных ФИО и не выведенных из воронки ушедших, поэтому прямой подсчёт не используется.
- Сделка = семья: учеников считаем по полям «ФИО ученика 1…4» (коды зафиксированы явно, в портале полно полей-дублей). Одинаковые имена внутри одной сделки схлопываются — их вписывают в два поля, и человек задваивался.
- **Плюс** — вход в «Зарегистрировать на платформу» (`C4:PREPARATION`) **из «Полная оплата есть»** (`WON`). Заведённые руками из «Неразобранное», «Новые написавшие номера», «Дубль» не в счёт.
- **Минус** — вход в «Запросили отчисление» (`C6:NEW`), но только если человек **до этого числился учеником**: либо мы сами его прибавляли (есть плюс после отметки), либо он пришёл со стадии из белого списка `STUDYING_STAGES` (воронка «Все ученики» и зачисление начиная с регистрации). Повторная отметка по той же сделке после последнего зачисления не в счёт.
- Почему список белый: 7–8 октября 2026 в отчисление разом отправили 40 старых сделок (33 заведены при переносе из AMO осенью 2025, 23 пришли из «Выбышие должники», 16 уже проходили отчисление раньше) и счётчик вычел 47 человек, из которых прибавлял он только одного. Незнакомая стадия теперь ученика не убавляет, строка видна в таблице с причиной.
- `reviewRecentMoves()` пересчитывает **все** движения после отметки по текущим правилам, строго по времени (решение по минусу зависит от того, кто числится на этот момент). Запускается после каждой синхронизации; при смене правил достаточно её прогона — записи обновятся. Раньше она считала по упрощённой логике и возвращала в счёт то, что синхронизация отсеяла.
- Движения не удаляются: не прошедшие отбор лежат с `counted=false` и `skip_reason`, в таблице показываются приглушённо.
- `manual_counted` — ручное решение после сверки с выгрузкой платформы; `null` значит «решает автоматика». Пересчёт такие строки не трогает. 13.10.2026 так сняты все 41 октябрьских отчислений: сверка с `globalos.kz/students/export` показала, что 32 человека отчислены ещё до 16.09, двое выпускники, трое на платформе не найдены, трое до сих пор учатся, а **ни одного совпадения с 15 реально ушедшими за период не нашлось** — в Битриксе свежие уходы не отмечают, там задним числом оформляют старые. Правила по стадиям этот случай не ловят: стадия говорит, где лежала карточка, а не учился ли человек.
- Выгрузка платформы: `https://globalos.kz/students/export?is_test=0&filter=all` (GET, нужна сессия), статусы «Активный», «Новенький», «Не подтвержден», «Отчислен», «Выпускник». Даты смены статуса в ней нет — кто ушёл за период, видно только сравнением двух выгрузок.
- Синхронизация ходит в Битрикс из `/api/crm`, обёрнута в `unstable_cache` на 10 минут (`crm-students`), иначе бьёт по лимитам на каждое открытие вкладки.

---

## Текущий прогресс

### ✅ Сделано
- Supabase: все таблицы, RLS политики, триггеры (updated_at, auto-profile)
- Auth: login, register, pending/active flow, восстановление пароля по письму
- Dashboard layout: sidebar + main
- Страница проектов (список + создание)
- Настройки проекта (участники, основные данные)
- Бэклог: список, эпики, drag&drop, cross-container, карточки
- Task Detail Drawer: просмотр/редактирование, комментарии real-time
- Создание задач: модалка с DatePicker, эпик, исполнитель
- Панель администратора: управление пользователями
- Sprint Panel: список задач спринта с эпиками, DnD, кнопка "Зафиксировать", снапшот фиксации
- Спринт-доска: канбан с колонками, DnD, бейдж фиксации
- "Убрать из эпика": в меню карточки (бэклог + спринт)
- Деплой: https://taskhub-ecru.vercel.app (Vercel builds временно скипаются через vercel.json)

### ⏳ Предстоит
- Аналитика эффективности (использует `fixed_task_ids`)
- My Tasks страница (доработки)
- Доработки панели администратора

---

## Drag & Drop — детальная архитектура

Реализован в `components/backlog/backlog-board.tsx` и `components/backlog/sprint-panel.tsx`.

### Multi-container DnD

```tsx
type DragPreview = { container: string; insertAt: number }
// container = 'root' | 'sprint' | epicId

const dragSourceRef = useRef<string>('root')   // откуда тащим
const dragCurrentRef = useRef<string>('root')  // где сейчас
```

- `handleDragStart` — сохраняет source в ref, сбрасывает preview
- `handleDragOver` — ТОЛЬКО обновляет `dragCurrentRef` и `dragPreview` (никогда `setTasks`!)
- `handleDragEnd` — все мутации состояния только здесь

### applyDragPreview с equality-check

```tsx
function applyDragPreview(next: DragPreview | null) {
  setDragPreview(prev => {
    if (!prev && !next) return prev
    if (prev && next && prev.container === next.container && prev.insertAt === next.insertAt) return prev
    return next
  })
}
```

### Dual-ref паттерн для эпиков

`setNodeRef` ставится на HEADER div (~66px) — для корректного измерения центра коллизии.
`transform` применяется к OUTER div — весь блок (header + subtasks) движется как одно целое.

```tsx
const { setNodeRef: sortableRef, transform, transition, isDragging, attributes, listeners } = useSortable({ id: epic.id })

// Outer div — получает transform + opacity
<div style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0 : 1 }}>
  // Header div — получает setNodeRef
  <div ref={sortableRef}>
    <TaskCard externalDragHandle={{ attributes, listeners }} sortableDisabled />
  </div>
</div>
```

### Сохранение порядка после cross-container drag

После `updateTask(parent_task_id)` ОБЯЗАТЕЛЬНО вызвать `reorderBacklog`:

```tsx
await updateTask(activeId, projectId, { parent_task_id: newParent })
await reorderBacklog(projectId, newTasks.map(t => t.id))
router.refresh()
```

Иначе `router.refresh()` восстановит старый `backlog_order` из БД.

---

## Паттерн: кастомный дропдаун

Всегда через `createPortal` + `position: fixed` если внутри overflow-контейнера.

```tsx
function MyDropdown({ value, onChange }) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const dropRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onOut = (e: MouseEvent) => {
      if (triggerRef.current?.contains(e.target as Node) || dropRef.current?.contains(e.target as Node)) return
      setOpen(false)
    }
    document.addEventListener('mousedown', onOut)
    return () => document.removeEventListener('mousedown', onOut)
  }, [open])

  function handleOpen(e: React.MouseEvent) {
    e.stopPropagation()
    if (!open) {
      const rect = triggerRef.current?.getBoundingClientRect()
      if (rect) setPos({ top: rect.bottom + 4, left: rect.left })
    }
    setOpen(o => !o)
  }

  return (
    <>
      <button ref={triggerRef} onClick={handleOpen}>...</button>
      {open && pos && createPortal(
        <div ref={dropRef} style={{ position: 'fixed', top: pos.top, left: pos.left, zIndex: 9999,
          background: 'var(--surface)', border: '1px solid rgba(255,255,255,0.1)',
          boxShadow: '0 8px 24px rgba(0,0,0,0.4)', animation: 'dropdownIn 0.12s ease-out' }}>
          ...options...
        </div>,
        document.body
      )}
    </>
  )
}
```

Готовые примеры: `components/admin-user-actions.tsx`, `components/projects/settings/members-section.tsx`, `components/backlog/task-card.tsx`.

---

## Паттерн: оптимистичные обновления

### Одно значение
```tsx
const [optimisticValue, setOptimisticValue] = useState(initialValue)

async function handleChange(next: string) {
  setOptimisticValue(next)
  try {
    await serverAction(next)
    router.refresh()
  } catch {
    setOptimisticValue(initialValue) // rollback
  }
}
```

### Список (добавление/удаление)
```tsx
const [optimisticList, setOptimisticList] = useState(initialList)
useEffect(() => { setOptimisticList(initialList) }, [initialList])

async function handleAdd(item) {
  setOptimisticList(prev => [...prev, item])
  try { await serverAction(item); router.refresh() }
  catch { setOptimisticList(prev => prev.filter(i => i.id !== item.id)) }
}

async function handleRemove(id) {
  setOptimisticList(prev => prev.filter(i => i.id !== id))
  try { await serverAction(id); router.refresh() }
  catch { setOptimisticList(initialList) }
}
```

---

## Паттерн: выравнивание колонок в списках

Фиксированный wrapper вместо minWidth на бейдже:
```tsx
<div style={{ width: 100 }}><Badge /></div>
```

Опциональные элементы — пустой placeholder той же ширины:
```tsx
<span style={{ width: 28 }}>{isSelf ? 'вы' : ''}</span>
```

### Бейдж «ожидают подтверждения»
- В сайдбаре у пункта «Пользователи» (админ) — счётчик profiles со `status='pending'` (`getPendingUsersCount`, админ-гейт). Обновление: опрос 30с + событие `window 'pending-users-changed'` (шлёт `admin-users-client` после смены статуса pending-юзера) + при навигации. Пропадает при 0.

### Персист фильтров
- Фильтры по людям приватны (клиентский стейт, не шарятся) и ЗАПОМИНАЮТСЯ между заходами через `usePersistedFilter` (`lib/hooks/use-persisted-filter.ts`) — localStorage, ключ содержит `userId` (+`projectId` для бэклога/спринта). Применяется: бэклог (`BacklogView`), спринт-борд (`SprintBoard`, добавлен проп `currentUserId`), «Мои задачи» (roleFilter + selectedUsers). SSR/первый рендер = дефолт, затем подтягивается сохранённое (краткий флеш допустим). Персист per-browser.

### Отдел — combobox с добавлением
- В профиле пользователя (`admin-user-drawer`) поле «Отдел» — кастомный combobox (`DepartmentCombobox`): список существующих отделов (distinct из `profiles.department`, передаётся пропом `departments` из `admin-users-client`) + поиск + «Добавить «X»» (вписать новый). Новый отдел сохраняется при сохранении профиля и появляется в списке. Отдельной таблицы отделов нет.

### Доступ к CRM
- `lib/utils/crm-access.ts` (`canAccessCrm`): CRM видят админы, должность «маркетолог» И отделы `Управление`/`Маркетинг`/`Отдел продаж` (`CRM_DEPARTMENTS`, сравнение lowercase+trim; «Управление» добавлено 08.12.2026 — руководство без роли админа). Тем же правилом открыты `/podskazchik`, `/predlozheniya`, `/api/crm`, и из этих же аккаунтов выбирается привязка хантеров (`hunters-v2.ts`, `crmProfiles`). Используется в сайдбаре (`sidebar-nav`) и гарде страницы (`crm/page`). В layout в профиль добавлен `department`.

### Заявки на расходы (`/expenses`)
Отдел просит купить — утверждающие разбирают заявки раз в неделю. Таблицы: `expense_requests`, `expense_request_comments`, `expense_request_activities` (миграция `20260925100000_expense_requests.sql`).

**Кто что видит.** Свои заявки — каждый. Все заявки и право решать — у `role = 'admin'` и у тех, кому выдан флаг `profiles.can_approve_expenses`. Бухгалтерии выдаётся отдельный флаг `profiles.can_pay_expenses`: она видит весь список и проставляет оплату, но решений не принимает — платит и решает не один и тот же человек. В RLS за видимость отвечает `can_see_all_expenses(uid)`, в server actions — `requirePayer` (оплата) против `requireApprover` (решения). Раздел для неё открывается сразу на вкладке «Ждут оплаты», а при одобрении заявки ей приходит уведомление. Флаг введён ради учредителя: раздел расходов нужен, а пользователи и CRM — нет. Выдаёт только суперадмин (`setCanApproveExpenses`), переключатель — в карточке пользователя в админке.

**Статусы:** `pending` → `approved` / `rejected` / `needs_info`, плюс `cancelled` (автор отозвал). Решение принимает любой из утверждающих в одиночку, второго подтверждения не требуется.

**Оплата — не статус, а свои поля** (`paid_at`, `paid_by`, `paid_amount`, `paid_note`): она следующий шаг после одобрения, а `paid_amount` отдельно от `amount`, потому что по факту покупают дешевле или дороже запрошенного. В таблице такая заявка показывается бейджем «Оплачено», хотя `status` остаётся `approved`.

**Номер** `ЗР-0042` — из `expense_request_number_seq`, сквозной, генерится дефолтом колонки.

**`department`** пишется копией из профиля в момент подачи: человек может перейти в другой отдел, а заявка должна остаться за прежним.

**RLS включён** (в отличие от остальных таблиц проекта) — речь о деньгах, и чужую заявку база не отдаст, даже если в коде появится дыра. Функция `can_approve_expenses(uid)` — `security definer`. Приложение при этом ходит сервисным ключом и проверяет права в `actions.ts` (`requireApprover`), как и везде.

**Уведомления** переиспользуют `notifications` — добавлена колонка `expense_request_id` и типы `expense_submitted`, `expense_decided`, `expense_comment`, `expense_paid`. Клик по такому уведомлению ведёт на `/expenses`.

Вложения кладутся в существующий бакет `task-attachments` (публичный, лимит 25 МБ), префикс `expenses/`.

### Чужие чаты (`/chaty`)
Сотрудник сообщает, что в WhatsApp-приложении ему приходит чат клиента, которого он не ведёт. Перенесено один к одному из макета `~/Система чатов/Макет чужих чатов` (вкладки «Что видит сотрудник» и «Что видите вы»). Таблица `chat_complaints` (миграция `20261209120000_chat_complaints.sql`), код: `app/(dashboard)/chaty/`, `components/chaty/chaty-client.tsx`, `lib/chaty/types.ts`, `lib/queries/chaty.ts`.

**Кто видит.** Все, кто вошёл (не `canAccessCrm`: менторам CRM закрыта, а чаты приходят и им). Вид решает роль: `admin` — весь список, счётчики, «Отдать на разбор», закрытие; остальные — форма и «Мои заявки». У пункта меню админам бейдж с числом новых (`getNewComplaintsCount`, опрос 30 с + событие `chat-complaints-changed`). На самой `/chaty` число шлёт страница (событие `chat-complaints-count` из списка с оптимистичными правками): server actions идут по одному, и пересчёт с сервера отставал на секунды.

**Статусы:** `new` → `queued` («Отдать на разбор», пачкой) → `fixed` / `rejected`. Подписи у сотрудника свои: Отправлена / Разбираем / Исправлено / Нужно уточнить (`STATUS_MY`), у руководителя — Новая / На разборе / Исправлено / Не наш случай (`STATUS_ADMIN`). Значения `status` и `reason` — данные под CHECK, переводятся только при выводе.

**Разбор идёт мимо приложения.** Сессия «Globalos: Чаты с клиентами» сервисным ключом пишет `sees`, `diagnosis`, `plan`, `done`, `answer`, `status`, `resolved_*` прямо в таблицу. Поэтому: колонки и значения статусов без согласования с ней не менять; чтение без `unstable_cache`; страница сама делает `router.refresh()` раз в минуту и при возврате на вкладку; оптимистичная правка держится, только пока статус в базе «отстаёт».

**Триггеры базы.** `chat_complaints_stamp` ставит `queued_at` и `resolved_at` при смене статуса (возврат в `new`/`queued` время закрытия стирает). `chat_complaints_notify` при переходе в `fixed`/`rejected` пишет автору уведомление `chat_complaint_resolved` (`data`: `complaint_id`, `status`) — так оно приходит, кто бы ни закрыл: кнопка в TaskHub или разбор. На INSERT не срабатывает: перенос истории никого не будит. Клик по уведомлению ведёт на `/chaty`.

**Номер** нормализуется на сервере (`normalizePhone`): только цифры, ведущая 8 → 7, 10 цифр → 7 впереди, дальше обязательно 76x/77x — иначе «не похож на казахстанский». Каждая пара «номер + подпись чата» — отдельная заявка. Повтор (у того же автора по тому же номеру уже есть `new`/`queued`) не создаётся: «Эта заявка уже у нас, статус: …».

**Данные бывают неполными:** у перенесённой истории нет `resolved_at` и `queued_at`, у части `author_id = null` (автора нет в `profiles`) — вид выводит закрытие без даты и подпись из `author_name`. RLS: своё или `is_admin()`; приложение ходит сервисным ключом и проверяет роль в `actions.ts`.

### Скрипты (`/skripty`, с 11.12.2026)
В меню один пункт «Скрипты» → `/skripty` в новой вкладке (`components/sidebar-nav.tsx`; виден при `canAccessCrm` или флаге `ekspert`,
который считает `app/(dashboard)/layout.tsx`; в демо пункта нет). Подпунктов в меню нет (замечание Марлена 11.12.2026): скрипт хантера —
прежний `/podskazchik` без изменений, скрипт эксперта — `/skripty/ekspert`. Кому открыты оба, в шапке обеих страниц переключатель
**«Хантер | Эксперт»** (`#role`, ссылки между страницами; подпись «подсказчик …» у логотипа тогда скрыта). Какие скрипты открыты, сервер
передаёт в данные страницы полем `skripty` (`['hantery', 'ekspert']`; у входа `/api/podskazchik?h=` — пусто). Страница с переключателем
ставит cookie `skripty=hantery|ekspert` (год), `app/skripty/route.ts` открывает по нему последний выбранный скрипт; без cookie
эксперт без админки → `/skripty/ekspert`, остальные → `/podskazchik`. Старые адреса и `/api/podskazchik?h=` не менялись.

**Скрипт эксперта** (`app/skripty/ekspert/route.ts`) — самостоятельная страница, как подсказчик. Доступ (`lib/skripty/dostup.ts`,
`isEkspert`): админы и почты из `app_settings.skripty_eksperty` (через запятую, кэш 5 мин; имён и почт в коде не держать).
Без входа → `/login?next=/skripty/ekspert`, чужим — 403, в демо — 404.

**Тексты** — листы «Эксперт — настройки / этапы / чек-листы / мотивы / карточки / итоги / справка» таблицы подсказчика
(`lib/skripty/ekspert-baza.ts`, `loadEkspert`, кэш 120 с, `?fresh=1` — без кэша). Правка — прямо в таблице, без пересборки.
Колонка «KZ вычитан»: жёлтая, пока носитель не поставил «да»; казахского текста нет — страница показывает русский. На KZ меняются
только фразы вслух и сообщения WhatsApp, подсказки эксперту остаются русскими.

**Журнал** — лист «Эксперт — журнал»: `?log=open|card|motiv|itog&id=&lang=&t=` (Время | Эксперт | Действие | ID | Язык | Подробности;
у карточки из поиска в «Подробностях» — что искали, у итога — мотив, поля клиента и время таймера).

**Вид** — `lib/skripty/ekspert-page.ts`, генерируется `v_taskhub.py` из `~/Desktop/Globalos/Отдел продаж и маркетинг/Стратегия продаж/
Исходники/подсказчик-эксперта/страница.html` — руками не править. Данные подставляются вместо `/*DATA*/null/*END*/`.

### CRM: автозаполнение расходов рекламы (с 10.12.2026)
Поля «Потрачено $ / Показы / Клики / Лиды» и курс в «Маркетинг → Расходы» заполняет крон `/api/cron/ad-autofill`
(`vercel.json` `0 4 * * *` = 09:00 Алматы, Hobby — в пределах часа), код — `lib/crm/ad-autofill.ts`.
- **Источник — выгрузки кабинетов в отдельных Google-таблицах** (адреса — константы в модуле): Google Ads
  «Кампании по дням» и «Посадочные по дням» (скрипт в кабинете, ~03:30), Meta «Объявления по дням» (Apps Script `МетаАналитика.js`, ~07:50).
  Сервисный аккаунт — читатель обеих. Колонки ищутся по заголовку; нет колонки — площадка пропускается с ошибкой.
- **Куда пишется (с 14.12.2026 — на источник, не на группу):** Google — по листу «Посадочные по дням» (скрипт кабинета
  v4.3, ставит Марлен): расход страницы — на её ссылку (`normalizeAdLink`, подстановки `{ignore}` и т. п. срезаются), остаток
  дня из «Кампаний по дням» (кампании без посадочной) — на `Googl`; посадочные больше итога дня ужимаются до него, лиды дня
  раздаются наибольшими остатками. Листа нет («Unable to parse range») — весь Google на `Googl`, без ошибки.
  Одна ссылка у Google и Meta — строка одна, цифры складываются.
  Meta — на ссылку объявления (колонки выгрузки «Ссылка объявления», «Лид-форма»; `normalizeAdLink`: https, без меток,
  якоря и «/» в конце, ссылки на fb.me/wa.me/instagram и т. п. = пусто) — в том виде, в каком сайт пишет источник заявки.
  Были лиды форм — расход, показы и клики делятся между ссылкой и `Форма` по доле лидов форм; объявление с лид-формой без
  лидов — целиком в `Форма`; без ссылки — `Форма` (если форма) или `Meta без ссылки`. Новая ссылка или воронка кода не требует.
- **Группа = сумма источников:** `buildSpend` группы берёт её источники и строку с именем группы (туда писали до 14.12.2026).
  Деньги на источниках — расход группы только читается, правится в карточке источника; иначе правится строка группы.
  Расход месяца на источник без заявок и не на группу — `marketing.unlinked`, жёлтая полоса «не привязан к источникам».
- **Устаревшие строки:** строка с пометкой площадки за день её выгрузки, которой в выгрузке нет (группа до 14.12, объявление
  остановили), обнуляется; поля «вручную» остаются (`staleCleared`). Так 14.12.2026 декабрьские `ПП`/`Квиз` ушли в ссылки.
- **Поля:** расход и показы как есть; клики — Google «Клики», Meta «Клики по ссылке»; лиды — Google
  `round(сумма конверсий дня)` (в конверсиях есть и загруженные из CRM события), Meta — лиды сайта + лиды форм.
- **Окно:** с `AUTOFILL_START` (2026-12-01) по вчера, только дни внутри выгрузки (30 дней): кабинеты задним
  числом уточняют цифры, поэтому дни переписываются каждый день. День без показов внутри выгрузки = нули.
  Упавшая выгрузка не пишет ничего (нулями не затирает). Месяц со снимком (`hasSnapshot`) не трогается.
- **Колонка G «Заполнено»:** `авто · Meta` / `вручную: Клики, Лиды` / `дубль`. Ручная правка в TaskHub (`saveSpendValue`)
  добавляет поле в «вручную», и автозаполнение его больше не меняет. Правка прямо в таблице пометки не ставит и
  будет перезаписана. `SpendInput` сохраняет только изменённое значение — клик по ячейке её не помечает.
  С 14.12.2026 — `авто · Meta` / `авто · Google` (`formatMark`, `markPlatform`); прежнее `авто` = Google у `Googl`, иначе Meta.
- **Повторы «дата|источник»** (следы старых сохранений): цифры пишутся в первую строку, повторы обнуляются с
  пометкой `дубль` — чтение склеивает их «последним ненулевым», и старая цифра перебила бы свежую.
- **Курс** — Нацбанк РК (`nationalbank.kz/rss/get_rates.cfm?fdate=ДД.ММ.ГГГГ`, на выходные — курс пятницы), только
  на дни без курса в H:I. До 10.12.2026 `saveRateValue` писал курс через append в A:B (16 строк июля–октября
  лежат там как «источник = число»), исправлено: запись в H:I.
- **Статус прогона** — K11:L11 `adAutofill` (JSON: время, окно, сколько строк, курсы, ошибки, `sources` — источники
  с пометками площадки на листе: по ним карточка пишет «Заполняется само из …»).
- Ручной прогон: `/api/cron/ad-autofill?key=<CRON_SECRET>&dry=1` — только показать (`changes`), `&from=YYYY-MM-DD`.
  Затронутые месяцы сбрасывают тег `crm:<месяц>`.
- **Вид во вкладке «Маркетинг РНП»** (макет утверждён 10.12.2026, `Реклама Facebook и Google/Исходники/макет автозаполнения.py`):
  - над карточками — полоса статуса (`autofillStrips`): зелёная, только если всё в порядке; жёлтая — расход не привязан
    к источникам (`marketing.unlinked`), курс Нацбанка не получен (`rateFailed`); красная — площадка не прочиталась или отстала от `to`,
    прогон сегодня не запускался (после 10:05). Под полосой — легенда цветов ячеек. Показ — месяц не заморожен, ≥ 2026-12;
  - в карточке канала автозаполнения (`adAutofill.sources`) у «Маркетинговых расходов» подпись «Заполняется само из …»
    и число ручных полей; у курса — «Курс Нацбанка РК · заполняется сам»;
  - ручное поле — `is-manual` (сплошная рамка) с точкой `manual-dot`, пометка ставится сразу, до ответа сервера;
  - стёртое ручное поле → `saveSpend` с `value: null`: пометка снимается, день перезапускается автозаполнением
    (`runAdAutofill({from,to,saveStatus:false})`, любой источник — прогон трогает только то, что есть в выгрузке).
    Стёртое авто-поле ничего не сохраняет;
  - демо: статус и пометки генерирует `lib/demo/crm-sheets.ts` (прогон «в 09:04»; с декабря Meta пишет на два источника
    группы Facebook, «Facebook — New landing» без заявок даёт жёлтую полосу; две ручные правки).

### CRM: кэш дашборда и процессорное время Vercel
Расчёт месяца — самая тяжёлая операция проекта: читает «Лиды», «Сделки», расходы, курс, настройки и строит воронку по дням и неделям для всех источников. Без кэша он повторялся на каждое открытие вкладки, и к октябрю 2026 проект съедал 3 ч 22 мин из 4 часов Fluid Active CPU, включённых в Hobby (три уведомления о 75 % подряд). Остальные лимиты были заняты не больше чем на половину.

`getCachedDashboard(month)` в `lib/crm/compute.ts` оборачивает расчёт в `unstable_cache` на `CRM_CACHE_SECONDS` (300) с тегами `crm` и `crm:<месяц>`. Один пересчёт обслуживает всех, кто открыл дашборд за эти пять минут.

**Кэш обязан сбрасываться на каждом сохранении** — иначе человек сохранит значение и увидит старое. В POST `/api/crm` это делает `dropCache(monthKey)`: расход и курс сбрасывают месяц из даты, план и заморозка — свой месяц, группы и исключённые источники — тег `crm` целиком (они влияют на все месяцы). В Next 16 `revalidateTag` требует вторым аргументом профиль cacheLife, используется `'max'`.

**Новая метрика в ответе дашборда — поле необязательное, и компонент обязан это переживать.**
Кэш живёт пять минут и переживает выкатку: сразу после деплоя приходит ответ, посчитанный
старым кодом, без нового поля. Так вкладка «Маркетинг РНП» легла целиком на
`Cannot read properties of undefined (reading 'dayValues')` при добавлении «Цены собеседования»
(02.11.2026). `ComputedRow` теперь не рисует строку без данных; у новых полей `SpendMetrics`
ставится `?`.

Кнопка «Обновить» шлёт `?fresh=1` — сбрасывает тег и считает заново. В шапке стоит отметка «данные на HH:MM» из поля `computedAt`, которое пишется в момент расчёта, а не ответа, — по ней видно возраст цифр. У замороженного месяца отметки нет: снимок не стареет.

Синхронизация движений учеников (`syncStudentMoves`) ходит в Битрикс и пишет в базу. Она тоже запускалась на каждое открытие вкладки — теперь обёрнута в `unstable_cache` на 600 секунд, то есть не чаще раза в десять минут на всех.

### CRM: фиксация месяца перед архивацией
4-го числа в 03:00 по Алматы Apps Script таблицы Битрикса уносит строки прошлого месяца в отдельный файл «Архив B24 - <Месяц> <Год>» и удаляет их из листов «Лиды» и «Сделки». `computeDashboardData` читает только рабочие листы, поэтому месяц обязан быть снят до этого.

`/api/cron/freeze` (`vercel.json`, `0 6 3 * *` — 3-го числа, 11:00 Алматы) берёт прошлый месяц, считает дашборд и пишет снимок в лист `Snapshots`. Идемпотентно: существующий снимок не перезаписывается, пустой месяц не фиксируется (409, чтобы расписание не затёрло месяц нулями). Авторизация как у `auto-fix-sprints` — `Authorization: Bearer CRON_SECRET`; ручной прогон `?key=<secret>&month=2026-10`.

**После архивации месяц не пересчитывается.** Рабочие листы уже пусты, поэтому «Пересчитать» и «Разморозить» по
такому месяцу отвечают 409 (`monthArchived` в `app/api/crm/route.ts`: в листе «Лиды» нет ни одной строки месяца):
пересчёт записал бы нули поверх снимка, разморозка показала бы пустой месяц. Поправить снимок закрытого месяца можно
только скриптом, который читает архивный файл (так 08.12.2026 переписали воронки октября и ноября: `readSheetRows`
с `GOOGLE_SPREADSHEET_ID` архива → `buildPipelineStats` по стадиям снимка → `writeSnapshot`).

**09.12.2026 — «Новая заявка» в снимках августа–ноября** (правило «вход только из начала воронки», раздел «CRM → Маркетинг РНП:
как считаются лиды»). Снимок не пересчитывался, из него **вычиталась разница**: по архиву считались старое правило
(все вердикты «засчитан») и новое (вердикты `lead_request_checks`, проверены все лиды месяцев), разница по дням и неделям
снималась с общего блока, источников, групп (сумма их источников) и `hunters[].leads`; CPL пересчитан. «Дубль» в этих
снимках не вычитался и при поправке не вычтен — так же, как в живом счёте (замечание 94). Сверка: старое правило по архиву
дало ровно число снимка в сентябре, октябре и ноябре. Август заморожен 02.09 по событиям, а не по уникальным лидам,
поэтому его число выше расчёта по архиву (1282 против 1209); вычтена та же разница. Статуса «Перенести в зачисление» в
августе ещё не было — по нему вычитать нечего.

| месяц | было | минус | стало |
|---|---|---|---|
| 2026-08 | 1282 | 23 | 1259 |
| 2026-09 | 1462 | 26 | 1436 |
| 2026-10 | 993 | 24 | 969 |
| 2026-11 | 1066 | 77 | 989 |

Прежние снимки лежат в том же листе `Snapshots` под ключами `bak-20261209:<месяц>` (`readSnapshot` ищет по точному
ключу, дашборд их не видит); откат — `writeSnapshot('<месяц>', await readSnapshot('bak-20261209:<месяц>'))`.
В ноябре 43 из 77 снятых карточек без источника — они уходят только из общего итога, не из строк источников.

### CRM: недели дашборда — суббота–пятница (14.12.2026, замечание 110)

- «Обзор», «План», «Воронки CRM», «Маркетинг РНП» режут месяц на недели сб–пт: `getLeadWeekGroups()`
  (`lib/crm/utils.ts`) в `computeDashboardData`. Заявки выходных разбирают в понедельник — так они
  в одной неделе с ним, и конверсия недели не рвётся. Подсказка — у заголовка столбца недели.
- Вкладка «Хантеры» (недели листа «Итоги» пн–сб, «Новая база» пн–вс) и «Ученики» (пн–вс) остались как были:
  на неделях хантеров держатся планы и выплаты.
- **Недели целиком (14.12.2026, замечание 111).** Крайние недели захватывают дни соседних месяцев: декабрь 2026 —
  28.11–04.12 … 26.12–01.01. Расчёт месяца и его снимок держат только свои дни (`computeDashboardData` режет по
  `getLeadWeekGroups`), недели пересобирает выдача: `action=data` в `app/api/crm/route.ts` → `stitchWeeks(base,
  [prev, next])` (`lib/crm/weeks.ts`). Чужие дни — из снимка соседа (`readSnapshots` читает лист один раз на три месяца),
  без снимка — из его живого расчёта (`getCachedDashboard`), если месяц уже начался; будущие дни — нули. Ряды
  соседа ищутся по имени (этап, источник, группа, хантер); нет ряда — нули. Доли и цены расходов недели —
  заново `spendRatios()`. Вызов до `dropRetiredMilestones`: цены собеседования и клиента берут этапы по месту.
  `weekDays` в ответе — полные недели, `weeks` — их подписи. Старые снимки (пн–вс) пересобираются той же сшивкой.
- **Итог, план, прогноз и «Обзор» — только дни месяца.** `total` не трогается. План и факт недели в «Плане» —
  `planWeeks()` = `ownWeekDays()` (`lib/crm/utils.ts`) и `ownWeekSums()`; ключ недели плана — её первый свой день,
  поэтому сохранённые веса не сдвинулись. «Обзор» (план по неделям, расходы) — тоже `ownWeekDays`.
- У крайней недели вместо слова «неделя» — «вкл. 3 дня ноября», в подсказке даты чужих дней (`weekExtra` в
  `crm-dashboard.tsx`). Средний курс недели — по своим дням (курс соседа не подтягивается).
- Воронки CRM считают первое попадание карточки на этап в пределах месяца: карточка, попавшая на этап и 30.11, и
  01.12, в крайней неделе может посчитаться дважды. Принято, на итог месяца не влияет.
- Проверено на настоящих данных: неделя 28.11–04.12 у декабря и у ноября даёт одинаковые цифры (257 заявок,
  $707 расходов), итоги месяцев не изменились.
- Ручные веса недель плана записаны ключом первого дня недели; старые ключи-понедельники находит
  `weekWeight()` (`lib/crm/plan.ts`) — у недели сб–пт те же рабочие дни, что у недели этого понедельника.

### CRM: удалённые в Битриксе лиды не считаются (14.12.2026, замечание 109)
`lib/crm/deleted-leads.ts`, `findDeletedLeads`. Удаление лида в Битриксе строки листа «Лиды» не убирает: пробные лиды
«Приведи друга» (08–09.12) числились в «Партнёрке» до старта программы. Перед расчётом `computeDashboardData` сверяет
все лиды месяца с Битриксом (`crm.lead.list` по 50 ID, пакеты по 50 команд параллельно, ~4 с на 2 700 лидов) и убирает
строки удалённых из всех разделов — «Воронок CRM», «Маркетинга РНП», «Хантеров». Удалённый — лида нет в Битриксе и он
не бывал в «Дубле»: склеенные дубли тоже пропадают из Битрикса, но считаются как раньше (замечание 94). Битрикс не
ответил за 10 с или упала команда пакета — её лиды считаются как раньше. «Удалённых» больше 50 и больше 5 % лидов
месяца — значит, сломан запрос, вычет не делается (`MAX_DELETED`; ID строки — `lead-<номер>`, Битриксу уходит номер). В демо сверки нет. Сделки не сверяются:
на 14.12 удалённых сделок в листе не было. Обновление после удаления — в течение 5 минут или кнопкой «Обновить».

### CRM → Воронки: карточка в стадии один раз за месяц
`lib/crm/pipelines.ts`, `firstEntries`. Листы «Лиды» и «Сделки» — лог событий, а не состояние. В октябре и ноябре 2026
роботы Битрикса гоняли пары лидов (новый и старый с тем же телефоном) по кругу между стадиями: до 2 800 строк на один лид
за вечер, 05.11 «Новая заявка (WhatsApp)» показывала 1 445 при 19 настоящих входах. Потом эти лиды объединили или
удалили, поэтому в истории стадий Битрикса их нет, а строки в листе остались. Сделки так же ходят «+» ↔ «договор
отправили оплата» почти каждое утро. Поэтому карточка (по ссылке, колонка B) считается в стадии один раз за месяц —
в день первого входа, как в «Маркетинге» и в `crm_stage_entries`. Строки без ссылки идут как есть.

**«Новая заявка (WhatsApp)» и «(Instagram)» — по правилу «Маркетинга»** (09.12.2026, замечание 95: «одна мера — одно
правило во всех разделах»). После первого входа `buildPipelineStats` пропускает строку через `keep` —
`requestStageFilter(dropped, verdicts)` из `marketing.ts`, та же `isCountedRequest`, что у «Маркетинга» и «Хантеров»:
вход только из начала воронки (вердикты `lead_request_checks`, иначе запасное правило по листу), без ушедших после заявки
в «Перенести в зачисление»; «Дубль» не вычитается. Поэтому `compute.ts` читает вердикты до построения воронок. Остальные
стадии считаются как раньше. Разница с «Маркетингом» остаётся одна: там обе стадии слиты в строку «Новая заявка
(WhatsApp)» и лид, побывавший в обеих, считается один раз (декабрь 1–9.12: 295 + 5 в «Воронках» против 297).
Декабрь до правки: 7.12 — 57, 8.12 — 54; после — 39 и 38 (+1 в Instagram).

Снимки августа–ноября поправлены тем же скриптом по архиву (только эти две строки «Лидов», копии — ключи
`bak-20261209p:<месяц>`, откат как у снимков «Маркетинга»). Октябрь и ноябрь: старый расчёт по архиву совпал со снимком
точно — записан новый. Сентябрь: снимок воронок был по событиям (1 496 + 63 при 1 439 + 60 по уникальным), а «Маркетинг»
сентября — по уникальным; записан расчёт по архиву по нынешнему правилу. Август: оба раздела заморожены по событиям и
совпадали (1 092 + 190 = 1 282) — вычтена разница нового правила, как в «Маркетинге», и они снова равны (1 259).

| месяц | WhatsApp было → стало | Instagram было → стало |
|---|---|---|
| 2026-08 | 1092 → 1079 | 190 → 180 |
| 2026-09 | 1496 → 1408 | 63 → 58 |
| 2026-10 | 993 → 969 | 26 → 24 |
| 2026-11 | 1065 → 988 | 26 → 19 |

**Почему снимок сентября 2026 не записался.** `writeSnapshot` обновлял строку через `updateRange` с `USER_ENTERED`, и Google превращал ключ «2026-09» в серийную дату 46266 — строка переставала находиться по месяцу, а дашборд показывал нули. Теперь запись только `RAW`, а `rowMonth` распознаёт числовые ключи старых строк. Та же ошибка видна в строках июля и августа.

### CRM: предоплаты 20 тыс (23.12.2026, замечание 128)
Бронь места с 3-й четверти: 3 тыс + 17 тыс, стадия воронки «Продажи» (Битрикс `UC_0HBV26`). Счётчик —
`buildPrepay20Stats` в `lib/crm/prepay20.ts`, поле `DashData.prepay20` (необязательное: в снимках до декабря 2026 его
нет). Показ — карточка «Предоплаты и полные оплаты» (`PaymentsCard`) в «Маркетинге РНП» сразу под ★-итогом: строки
«Предоплата 3 тыс», «Предоплата 20 тыс», «Полная оплата есть» по дням, неделям сб–пт и «Итогу» (замечание 129: одна
мера с одной строкой не годится — её сравнивают с соседними). 3 тыс и полные оплаты — строки ★-таблицы
(`marketing.overall`), не пересчёт; без `prepay20` (снимки до декабря) строка 20 тыс — нули. Во вкладке «Месяцы» —
строка «Предоплаты 20 тыс» (только общий итог, у групп её нет). Источника у сделки «Продаж» нет, поэтому по каналам
не делится.
- **Стадия — по признаку в имени**, не по точному названию. Её не переименовывают, а заводят заново и переносят сделки:
  «3 чтв 20К» (`UC_UE1H42`), с 21.12.2026 «3чтв 20К++++» (`UC_0HBV26`), с 25.12 «3 чт +20+++++++++» (`UC_BPODEM`).
  Отбор: лист «Сделки», воронка «Продажи» или пустая, имя стадии `/20\s*[кk]|\+\s*20/i` или код из `PREPAY20_CODES`,
  без тестовых; сделка — один раз за месяц, в день первого входа (`buildRowStat` = правило `firstEntries`), поэтому
  перенос из старой стадии брони в новую второй раз не считается. **Новую стадию брони — дописать код в
  `PREPAY20_CODES`, если имя не подходит под признак.**
- **Что стало с бронями** (25.12.2026, замечание 130): под строкой 20 тыс две подстроки `sub` (стиль `crm-sub-row`) —
  «из них полная оплата есть» (сделка после брони дошла до «Полная оплата есть» в «Продажах», в любой день) и «из них
  ждём полную оплату» (остальные). Обе стоят **в день брони**, вместе дают строку 20 тыс; в строке «Полная оплата есть»
  те же сделки стоят в день оплаты. Поля `DashData.prepay20Paid` / `prepay20Waiting` (необязательные). Снимок месяца
  замораживает разбивку: оплата декабрьской брони в январе в декабрьский снимок уже не попадёт.
- **Новая стадия в Битриксе пишется в лист кодом** (`UC_BPODEM`) и без воронки, пока лист «Воронки» не обновлён:
  интеграция берёт названия из него, а сам он обновляется только запуском `updatePipelinesAndStagesBitrix()` в
  привязанном скрипте таблицы, коды в именах меняет `fixStageIdsToNames()` (последние 500 строк, колонку воронки
  не заполняет — её достраивает `compute.ts` по «Воронкам»).
- **Декабрь 2026 сверен с историей стадий Битрикса** (`crm_stage_entries`): 14 сделок и там, и здесь. Четыре сделки
  оплатили 20 тыс 8–11.12, ещё в стадии «3 чтв» (там лежали и 3 тыс, и 6 тыс), — они посчитаны 21.12, в день переноса.
  Это сказано в подсказке строки.
- **Стадия без воронки.** Новую стадию скрипт Битрикса пишет в лист с пустой воронкой, пока её нет в листе «Воронки»
  (21.12.2026 — 48 строк «3чтв 20К++++» и «3 чтв не опт -----»). `compute.ts` подставляет воронку из листа «Воронки»,
  если стадия живёт ровно в одной, — для всех разделов. До этого «Воронки CRM» показывали у этих стадий 0 и 8 вместо 14 и 42.

### CRM → План: месячный план и недельная разбивка
Вкладка `plan` (`components/crm/plan-view.tsx`), расчёт — `lib/crm/plan.ts`, типы `MonthPlan`, `WeekPlanRow`, `CapacityRow` в `lib/crm/types.ts`.

**План хранится объектом, а не числом.** До октября 2026 в `Settings` лежало одно число — цель по заявкам. Теперь значение ключа `monthPlans` — `MonthPlan`: цель по сделкам, четыре норматива конверсии, средний чек, потолок CPL, режим разбивки, ручные веса недель и параметры мощности. Старое число читается как `manual: { leads: N }` (`normalizePlan`), поэтому прошлые месяцы не ломаются. Нормализация стоит и на входе API — с клиента приходит произвольный JSON.

**Метрики считаются вниз по воронке** от цели по сделкам (`planMetrics`): `pre = paid / pre2paid`, `held = pre / held2pre`, `app = held / app2held`, `leads = app / lead2app`. Значения из `manual` перекрывают рассчитанные — план может приходить сверху, а не выводиться из конверсий.

**Правка числа прямо в плитке** (`applyMetricEdit`). Правило, заданное владельцем: изменение одной суммы не двигает другие суммы — пересчитываются только проценты на стыках этой ступени. Поставили 1500 заявок вместо 1444 — назначенные, проведённые, предоплаты и цель стоят, а «заявка → назначено» становится 24,1 %. Правка «назначено» меняет две конверсии вокруг неё, правка оплат — `pre2paid` и `target`. Считается по неокруглённым ступеням (`rawMetrics`), иначе округление соседей ползёт при каждом редактировании. Деньги связаны множителем и потому ведут себя иначе: правка выручки меняет средний чек, правка бюджета — CPL, делится на округлённое число из плитки (иначе введённые $4 000 возвращаются как $3 999). Уведённые от норматива конверсии перечислены под плитками с кнопкой «Вернуть нормативы» (`convDrift`).

**План против факта.** Факт месяца — `monthFact`, из общей карточки. Сравнивается не с планом месяца, а с `planToDate`: ровная доля прошедших дней (сегодняшний день входит). Иначе первого числа всё было бы красным. Ровная, а не догоняющая разбивка — иначе провал первой недели задерёт планку текущей и отставание посчитается дважды. `metricStatus` даёт ✓ при выполнении, ≈ при 90–99 %, ✕ ниже; у рекламного бюджета знак обратный (`lowerIsBetter`): уложиться хорошо, перебрать плохо. Значки стоят в плитках, в колонке «Месяц» и в каждой недельной ячейке; прогноз на конец месяца по текущему темпу — строкой под плитками (`forecastMonth`).

**Продажи считаются по будням, заявки и расход — по календарю.** Факт сентября: в субботу и воскресенье ноль оплат, ноль проведённых собеседований, ноль выручки — а заявок приходит 13–24 % месячного потока, и реклама тратится все семь дней. Поэтому у `PLAN_METRICS` есть флаг `everyDay` (заявки и рекламный бюджет), а остальные метрики делятся и спрашиваются по рабочим дням (`isWorkday` — пн–пт). Это касается и распределения плана по неделям: короткая неделя 01.10–04.10 с двумя буднями получает план по оплатам как за два дня, а не за четыре. Раньше `workdays` исключал только воскресенье — по августовским данным суббота ещё работала, по сентябрьским уже нет.

**Факт внутри недели** сравнивается с её планом по доле прошедших дней (`elapsed` для заявок и расхода, `elapsedWork` для продаж), а не со всем недельным планом: у идущей недели иначе всегда горел бы крестик. У закрытой недели `elapsed` равен числу дней, поэтому сравнение идёт с полным планом, и рядом с фактом стоит отклонение. У недели, которая ещё не началась, факта нет вовсе — строка не рисуется.

**Про `manual` две ловушки, обе уже стреляли.** Деньги считаются от итоговых ступеней, а не от расчётных: иначе при ручной цели по заявкам бюджет брался от расчётного числа, и на экране «1 400 заявок» соседствовало с бюджетом на 1 806. И правка любого поля модели (цель, конверсии, чек, CPL) снимает `manual` целиком — `patchModel` в `plan-view`. Без этого залипшее из старого формата число заявок молча перекрывало расчёт: человек крутит конверсию, а цифра не двигается. Если ручное значение всё-таки стоит, плитка помечена «задано вручную».

**Факт по неделям не вводится руками** — берётся из уже посчитанного `DashData.marketing.overall` (`milestones[].weekValues` по именам стадий, `revenue.weekValues`, `spend.spent.weekValues`). Неделя закрывается сама, когда её последний день прошёл; у замороженного месяца закрыты все.

**Три режима разбивки** (`buildWeekPlan`):
- `even` — пропорционально дням недели, факт не влияет;
- `catch` (по умолчанию) — закрытые недели держат свой ровный план, а остаток цели (`план месяца − факт закрытых`) делится между открытыми по дням. Поэтому план впереди всегда сходится с целью: `факт закрытых + план открытых = цель`;
- `manual` — то же, но с множителем недели из `weights` (ключ — ISO первого дня недели).

**Вес принадлежит неделе, а не её состоянию.** Раньше закрытая неделя получала ровный план, и поставленный ей множитель 0,5 переставал действовать, как только она прошла: план прыгал со 103 на 194, а факт 102 получал крестик за план, которого этой неделе не ставили. Теперь закрытые недели тоже считаются по весам (`weightSum` по всем строкам), и множитель виден в шапке закрытой недели — иначе её план выглядит необъяснимым.

Сумма чисел по строке при этом расходится с планом месяца ровно на величину недобора — у закрытой недели показан её исходный план, а в итог идёт факт. Это не ошибка, под таблицей стоит пояснение.

**Проверка мощности** (`buildCapacity`) сверяет догоняющий план с двумя ограничениями: потолок заявок на ставку хантера (`hunters × cap ÷ callable`, по умолчанию 80 заявок со звонком на ставку) и слоты собеседований (`slots × рабочие дни недели`, воскресенье выходное). Узкими бывают оба ресурса по отдельности, поэтому подсказка разделена: `neededHunters` считается только при перегрузке по заявкам, `neededSlots` — при перегрузке по собеседованиям. Смешивать их нельзя: бывает неделя с 21 % загрузки обзвона и 227 % по слотам.

Вкладка «Обзор» больше не редактирует план — показывает цель из `planMetrics(data.plan).leads` и кнопку перехода на «План» (`onGoPlan`), чтобы источник плана был один.

**План ставится до начала месяца.** `getAvailableMonths` отдаёт 13 месяцев: следующий (с `future: true` и пометкой «· план» в подписи) плюс 12 прошедших. Дашборд по умолчанию открывает первый НЕ будущий месяц — иначе при загрузке показывался бы пустой следующий. На будущем месяце факт нулевой, поэтому «Обзор» не считает темп: статус заменяется на «Месяц ещё не начался», прогноз скрыт (иначе выходило бы «отстаём от плана» на месяце, который не начался).

### CRM → Каналы: эффективность источников
Отдельная вкладка `kanaly` (`components/crm/channels-table.tsx`, экспорт `ChannelsView`). Сначала жила блоком внутри «Маркетинга», но это самостоятельный вопрос — какой канал работает лучше, а не вступление к карточкам источников.

Сверху три вывода (`Findings`): где клиент дешевле всего, какой канал лучше доводит до оплаты, куда деньги уходят впустую. В лидеры по конверсии канал меньше 20 заявок не берётся — на пяти заявках «40 %» это случайность, а не канал. «Деньги впустую» = платный канал со сквозной ниже 0,8 средней (при равенстве — самый затратный), иначе самый большой поток заявок без единой оплаты.

Ниже таблица: строка на канал — заявки, конверсии «→ назначено» и «→ проведено», оплаты, сквозная заявка→оплата, расход, CPL, цена клиента, выручка, ROMI, доля в оплатах.

Берёт готовые `marketing.groups` и видимые `marketing.sources` (без тех, что входят в группы и исключённых) — ничего не пересчитывает с нуля. Ступени читаются по индексам `milestones`, оплаты — последняя ступень: у Instagram первая стадия называется иначе, по имени искать нельзя.

Пороги подсветки — не абсолютные, а относительно месяца: зелёная сквозная при ≥ 1,25 средней, красная при ≤ 0,6; цена клиента сравнивается со средней по платным каналам. ROMI зелёный от 400 %, красный ниже 100 %. Сортировка по цене клиента ставит нули (бесплатные каналы) в конец, иначе органика возглавляла бы рейтинг «самых дешёвых». Каналы меньше 5 заявок без оплат и расхода скрыты — это шум из опечаток в UTM.

### CRM: лист «Сделки» — это лог событий, а не список сделок
Одна карточка даёт строку на каждое изменение стадии, поэтому считать строки нельзя — получится число событий. `uniqueDeals` в `lib/crm/marketing.ts` оставляет одну строку на карточку, самую раннюю по времени: предоплата получена тогда, когда получена, а не когда отметку повторили.

**Предоплата считается только по воронке «Собеседование», и менять это нельзя.** Менеджер ставит стадию там, после чего карточка автоматически уезжает в «Продажи» с тем же названием стадии — это одно событие, а не два. Попытка считать обе воронки (5 октября 2026) была откачена: дедупликация по карточке тут не спасает, потому что повторная отметка приходит другим месяцем. Живой пример — сделка 12216: предоплата в «Собеседовании» 30 сентября, а в «Продажах» та же стадия всплыла 5 октября, уже после полной оплаты, и октябрь получил бы лишнюю предоплату.

Побочный эффект известен: сделки, заведённые сразу в «Продажах» (путь «Форма заполнена → Предоплата получена», минуя собеседование), в статистику предоплат не попадают — в сентябре таких было 13. Поправить это надёжно нельзя: после архивации месяца не видно, была ли у карточки отметка раньше.

`pipeline` у вехи с тех пор принимает и массив — на случай, если другая стадия действительно живёт в нескольких воронках.

Масштаб дублей по сентябрю: «Одобрен педсоветом» — 177 событий против **116** карточек, «Собеседование проведено» — 170 против 169, «Полная оплата есть» — 92 против 92 (там чисто, выручка не была завышена). Выручка и сводка продаж тоже пропущены через `uniqueDeals` на будущее.

Снимки месяцев, снятые до 5 октября 2026, посчитаны по старой методике — у сентября занижена предоплата и завышен педсовет. Пересчитываются только перезаписью снимка.

### CRM → Маркетинг РНП: этапы воронки
Заявка → собеседование назначено → проведено → предоплата → полная оплата (`MARKETING_MILESTONES`, `OVERALL_MILESTONES`
в `lib/crm/marketing.ts`). Строка CV под этапом — переход к следующему этапу, так что под «Предоплатой» — доля полной
оплаты от предоплаты. «Одобрен педсоветом» убран 07.12.2026 по слову Марлена; в замороженных месяцах он ещё лежит
в снимке и прячется при чтении (`dropRetiredMilestones`, `RETIRED_MILESTONES`). Потребители берут этапы по номерам
0–3 и последнему (`channels-table`, `overview-view`, `buildSpend`) — новый этап добавлять только перед оплатой и сверять их.

### CRM → Маркетинг РНП: как считаются лиды
Листы «Лиды» и «Сделки» — **журнал событий Битрикса**, а не карточки: строка = переход в стадию (D — новая стадия, F — предыдущая, B — ссылка с ID). Один лид даёт несколько строк.

Строки воронки «Маркетинг», берущиеся из листа «Лиды» (`Новая заявка (WhatsApp)`, `(Instagram)`, `Собеседование назначено`), считаются **по уникальным лидам** (`uniqueLeads` в `lib/crm/marketing.ts`):
- лид числится за днём **первого** своего события в этом месяце, повторные отбрасываются;
- уникальность считается **внутри месяца** — иначе цифры месяца зависели бы от соседнего;
- строки без ссылки на карточку (нет ID) считаются как есть, поодиночке.

Для «Новой заявки» дополнительно **вычитаются лиды, ушедшие позже своей заявки в «Перенести в зачисление»** (`DROP_AFTER_REQUEST_STAGES`, карта `buildDropAfterRequestMap`; тот же вычет и в заявках хантеров). Сравнение по `ts` (время события), поэтому важны обе колонки — дата и ссылка.
- «Перенести в зачисление»: из «Новое обращение» лид уезжает в «Новая заявка» автоматически через полчаса, а звонок колл-центра потом показывает, что человек уже учится у нас.
- «Дубль» **не вычитается** (вычитался утром 09.12.2026 по замечанию 87, вечером того же дня снят — замечание 94: карточки от обзвона «Базы» и так снимает проверка входа, ниже; в декабре 1–9.12 «Дубль» сверх них снимал ещё 57 заявок, 297 → 240, а в августе–ноябре снял бы 50 / 68 / 34 / 130). Что туда попадает: бизнес-процесс Битрикса сразу после «Новой заявки» уводит туда карточки, чей номер уже есть в CRM. Больше всего это обзвон старой базы: хантер пишет в WhatsApp, Wazzup заводит лид на ответ клиента, и тот проходит «Новую заявку». 7–8.12.2026 так было 58 → 36 и 57 → 27 заявок: из 53 снятых 34 — обзвон (исходящий звонок на номер до карточки), 8 — повтор в пределах 14 дней, 4 — без номера, 4 — вернулись спустя больше 14 дней, 3 — переведены сотрудником. Вернувшихся спустя больше 14 дней по правилу склейки надо считать новыми, но их уводит в «Дубль» сам бизнес-процесс — править его, а не счётчик (в листе нет телефонов, давность здесь не проверить). После «Дубля» до «Собеседование назначено» в декабре не дошёл ни один такой лид, поэтому исключения «вернули в работу» нет.

**Отметка ДО заявки не считается**: такого лида вернули в работу, и он честно новый (проверено на лиде 54888 — после возврата дошёл до собеседования).

Прямых переходов «Новая заявка» → «Перенести в зачисление» в данных не бывает: Битрикс всегда пишет промежуточный статус (в 21 случае из 28 — «Новое обращение»). Поэтому правило смотрит на **порядок событий**, а не на пару «предыдущий → текущий».

#### Откуда лид пришёл в «Новую заявку» (с 09.12.2026, решение Марлена)
Заявка — **только вход из начала воронки**. Белый список, а не чёрный: новый статус в Битриксе сам окажется «не заявкой».
- Считается: карточка создана сразу в «Новой заявке»; вход из «Новое обращение» (`UC_CWZ3WC`), «Новый лид» (`UC_9RF17B`),
  `UC_SMTAOH`, другой «Новой заявки» (`NEW` ↔ `UC_9UB980`); из «Инста Нет номера» (`UC_VP55T0`) — если карточке не больше суток
  (свежая заявка из Instagram, у которой появился номер).
- Не считается: вход из любого другого статуса (возврат из «Базы» `JUNK`, касания, «Думают», закрытые) и **новая карточка
  от звонка по «Базе»** — хантер звонит по старой карточке в «Базе», пишет в WhatsApp, Wazzup заводит новую карточку прямо
  в «Новой заявке». Признак: у новой карточки есть старая с тем же телефоном или контактом (меньший ID), по ней был
  исходящий звонок за 48 ч до создания новой (до +2 мин), и в момент звонка старая стояла в «Базе».

**Где решается.** `lib/crm/request-check.ts`: `classifyLeads` смотрит историю стадий, звонки и телефоны в Битриксе (batch,
до 50 лидов за раз), вердикт пишется в `lead_request_checks` (лид × месяц, считается один раз; `reason`: `ok`, `not_from_start`
+ прежний статус в `detail`, `base_call` + ID старой карточки, `no_entry`/`no_lead` — засчитаны). `loadRequestVerdicts` в
`computeDashboardData` берёт готовые вердикты и досчитывает до `CHECKS_PER_RUN` = 40 непроверенных за расчёт, начиная с
новых; лид моложе 3 минут ждёт следующего расчёта (звонок мог ещё не записаться). Сбой Битрикса не роняет дашборд.

**Пока вердикта нет — запасное правило по листу** (`requestCounts` в `marketing.ts`): F «Предыдущий статус» из начала воронки →
заявка; F пустой или «Инста Нет номера» → заявка, если от K «Дата создания» до события не больше суток. Одного листа мало:
«Базы» в F нет вовсе, возврат из неё приходит с **пустым** F, а новая карточка от звонка по «Базе» по листу неотличима от
настоящей. В декабре 2026 лист снял бы 9 заявок из 63, история Битрикса — все 63. В демо Битрикса нет — там всегда
запасное правило (заявки демо приходят из «Новое обращение» и засчитываются).

Декабрь 1–9.12.2026: без проверки входа — 360, с ней — 297 (7.12: 58 → 39, 8.12: 57 → 39). С вычетом «Дубля» было бы
256 → 240: бизнес-процесс уводит в «Дубль» большую часть карточек от обзвона «Базы», но не все.

Чего это НЕ касается: строк из листа «Сделки» (собеседование проведено, предоплата, педсовет, оплата), остальных стадий вкладки «Воронки CRM» (у него своё правило — ниже, «CRM → Воронки»; «Новая заявка» там с 09.12.2026 считается по этому же правилу), замороженных месяцев (снапшот отдаётся как есть; при разморозке пересчитается по новой логике). Исключение — поправка снимков августа–ноября 2026 от 09.12, раздел «CRM: фиксация месяца перед архивацией».

Эффект на сентябрь 2026: 1347 → 1270 (−73 дубля, −4 существующих клиента), CPL $1.85 → $1.97.

### CRM → Месяцы: сравнение месяцев (14.12.2026)

Вкладка после «Маркетинг РНП», перенос утверждённого макета (`Реклама Facebook и Google/Исходники/макет сравнения
месяцев.py` в папке «Отдел продаж и маркетинг»). Выбор месяца, «данные на…» и фиксация в шапке на ней скрыты: видны все
месяцы сразу.

- **Данные — те же, что у «Маркетинг РНП»** (решение Марлена 14.12): `lib/crm/months-compare.ts` берёт снимок месяца
  (`readSnapshots`), нет снимка — `getCachedDashboard`, затем `dropRetiredMilestones`. Ряды по дням из `marketing.overall` /
  `groups`: заявки, назначено, проведено, предоплата, полная оплата (вехи по позиции 0–4), `revenue.dayValues`,
  расход в тенге `spend.budgetKzt.dayValues`. Маршрут — `GET /api/crm?action=months-compare`.
- Месяцы с июля 2026 (`FIRST`), не больше 12, пустые в начале отрезаются. `elapsed` = вчерашнее число по Алматы.
- **Режимы:** «на ту же дату» — каждый месяц за 1–`elapsed` число (по умолчанию); «месяц целиком» — закрытые месяцы
  целиком, у идущего счётчики серые и без сравнения, на графиках он заштрихован.
- **Каналы по месяцам:** группы сводятся по `groupKey` (переименования «квиз» → «Квиз», «Google» → «Googl» — одна строка),
  остаются группы с расходом в одном из двух последних месяцев, порядок — как в последнем месяце. «Нет*» — месяц, где у
  группы ≥ 10 заявок и ноль расхода (расход был записан мимо группы); сноска перечисляет такие месяцы.
- Вид: `components/crm/months-view.tsx` + `months-view.css` (все правила под `.mv`, тёмная тема — `:root[data-theme="dark"] .mv`).
  Плитки: колонка не уже своей подписи, при ширине блока ≤ 1100 px — 3 × 2.

### CRM → Хантеры: нормы, записи и зарплата
Вкладка `hantery` — **вид v2** (с 02.12.2026, макет «Аналитика хантеров — ноябрь 2026 v2.html»):
`components/crm/hunters-v2.tsx` (обёртка: загрузка, запись, снимок), страница — HTML-строкой из
`lib/crm/hunters-v2-view.ts` (`renderHunters2`), поведение — `components/crm/hunters-v2-behaviour.ts`
(`attachHunters2`), стили — `components/crm/hunters-v2.css`, всё под классом `.hv2`. Так перенесён макет
один к одному (прецедент — подсказчик). Серверная часть — `lib/crm/hunters.ts` (звонки, снимок) +
`lib/crm/hunters-v2.ts` (собеседования по дням, связи, права), нормы по месяцам — `lib/crm/hunters-v2-cfg.ts`.
Старые `hunters-view/ui/pay/expert/roster.tsx` убраны. Тёмные стили — под `:root[data-theme="dark"] .hv2`.
**Праздники месяца ставят руководители руками** (замечание #124, 21.12.2026; сами не вычитаются). Хранятся в
`HvConfig.months[месяц].holidays` (дата → название), правятся в «Нормы и условия оплаты» (`holBlock` в
`hunters-v2-view.ts`, события — `saveHol` в `hunters-v2-behaviour.ts`, запись — `saveHunterCfg` с `holidays`,
`null` убирает день). Рабочий день — `isWorkday(iso, hol)` из `lib/utils/work-calendar.ts`: пн–пт без отмеченных
праздников (с #125 — по графику хантера, ниже). Праздник не входит ни в норму оклада (`computePay(card, pay, hol, off)`),
ни в планы наборов и записей; работа в него — отработка, как в выходной, столбец подписан «праздник».
Таблица РК (`rkHolidays`, `rkName`) — **только подсказка** кнопками «+ дата название»; каждый год дописывать
следующий по постановлению о переносах и сверять с egov.kz. Рабочие субботы по переносу не поддержаны.
Закрытые месяцы пересчитываются: `withLiveSettings` берёт праздники из настроек, вид выводит `weekdays` из
`r.days` + праздников. CRM → «План» (`plan.ts`) по-прежнему пн–пт. Лист отдела «Интеграция B24 звонки»
(`Рабочих дней` = `NETWORKDAYS` без праздников) расходится с TaskHub в месяцы с праздником.
**Выходные дни недели — у каждого хантера свои** (замечание #125, 21.12.2026): `HvPersonCfg.off` — дни 0 (пн) … 6 (вс),
по умолчанию `[5, 6]`, переносится на следующие месяцы, как остальные нормы (`resolvePerson`). Правится в нормах строкой
«Выходные дни» (кнопка `.offd`, всплывающая неделя `offHtml`/`openOff` в `hunters-v2-behaviour.ts`), сервер чистит через
`normOff` (хотя бы один рабочий день). Рабочий день хантера — `isWorkday(iso, hol, off)`; норма оклада — минуты × его
рабочие дни (шестидневка поднимает норму), план записей в день — `book ÷ (7 − выходных)`, план недели — `× отработанных
рабочих дней ÷ рабочих дней в неделе` (`planOf`, `weekPlan(…, pw)`). Работа в свой выходной — отработка; столбец тепловой
таблицы узкий, только если день выходной у всех. Праздники общие; праздник в выходной по графику план не уменьшает.
Блок экспертов — по-прежнему пн–пт.
**С какой даты действует график** (#126, 21.12.2026): `HvPersonCfg.offFrom` — дата внутри месяца, хранится только в месяце,
где задана (не в `FIELDS`, дальше не переносится; `-01` и чужой месяц сервер превращает в `null`). `schedOf(cfg, месяц, имя)`
(`hunters-v2-cfg.ts`) даёт `WorkSched {off, prev, from}`: с `from` — график месяца, до неё — график прошлого месяца;
совпали — смены нет. Всё считается по дням: `isWorkday`/`isOffDay`/`perWeekOn` принимают `Sched` (массив или `WorkSched`),
план недели — сумма долей по дням (`weekPlan(days, sched, perDay, perWeek)` в `hunters.ts`, `bookDayOn` во view), неделя со
сменой помечена `mix` и подписана «с {дата} новый график». В нормах — строка «График действует с» (`datePk` с ролью
`offFrom`, календарь ограничен `data-min`/`data-max` месяца).
Карточки «План и факт» (`.cards.pf`, 03.12.2026) выровнены общей сеткой строк (`subgrid`): `metric()` возвращает число своих
строк (`--r`), отсутствующая заметка — пустая строка, а не пропуск, иначе полосы соседних карточек разъедутся.

**Блок «Конверсия в запись: новые лиды и база»** (15.12.2026, макет «Аналитика хантеров — конверсия: новые от полученных, база
от обзвона, макет 15.12.2026.html»; первая версия — 09.12.2026) — после «Записей на консультацию по неделям». Две конверсии рядом.
**Новые лиды** — записи новых лидов по дню записи ÷ лиды, полученные за тот же период (те же «Заявки», что в «Плане»), норма 30%
(`NB_NORM`), цвет по ней. **База** — от обзвона: сколько лидов базы хантер «взял», не видно, поэтому запись засчитывается человеку,
которому он звонил, в неделю и месяц первого звонка, когда бы его ни записали; нормы и цвета нет (решение Марлена 15.12.2026).
Новый лид — карточка лида моложе 30 дней на момент первого звонка хантера в месяце. Новый лид прошлого месяца, которому тот же хантер
звонит по тому же лиду, в обзвон этого месяца не входит, а дозвон до него засчитывается месяцу первого звонка — поэтому закрытый
месяц читает и звонки следующего (только номера, которым звонили в нём самом). Расчёт — `lib/crm/hunters-newbase.ts` (`getNewBase`),
отдельный запрос `GET /api/crm?action=hunters-nb&month=` (`fresh=1` — сбросить), кэш `unstable_cache` (ключ `crm-hunters-nb2`), тег `crm-hunters-nb:<месяц>`:
30 минут у идущего месяца, сутки у закрытого. Раздел рисуется сразу, блок дорисовывается, когда готов (состояния `loading`/`error`
в `newBaseBlock`). Записи — лист «⚙ Записи» без 🔄, неделя пн–вс. В демо `getNewBase` возвращает `null` — блока нет.
Стили — в `hunters-v2.css` под `.hv2 .nb` (общие классы страницы перекрыты; клетки без оценки не получают класс `na`).

**Что на какой момент** (решение Марлена 03.12.2026). Наборы, разговор и часы в «Плане и факте» — **по вчерашний день**
и в плане, и в факте (`Stat.past`): неполный сегодняшний день в сравнение не входит. Записи, пришедшие, предоплаты, таблицы
по неделям и консультации экспертов — **на текущий момент**, те же числа, что в таблице собеседований: идущая неделя целиком,
вместе с записями на оставшиеся дни. Таблицы по дням — рабочий инструмент хантера: сегодняшняя клетка живая (рамка), в
«Среднее» входит завтра. Идущий период оценивает `pace()`: красным — только отставание от уже прошедшей части, «впереди»
(`weeks[].ahead`, записи без значка в «⚙ Записи») доходимость не портит.
Свежесть: идущий месяц кэшируется на 5 минут (`LIVE_SECONDS`, отметка времени в ключе — старое не отдаётся), прошлые — на 15;
страница сама перечитывает отчёт раз в 5 минут и при возврате на вкладку, но не пока человек печатает. После выкатки
вкладка сама переходит на новую сборку (`useReloadOnDeploy`, `components/common/use-reload-on-deploy.ts`): сверяет коммит сборки
`TASKHUB_BUILD_COMMIT` (next.config) с `/api/version` и перезагружается в фоне или при возврате на вкладку, не посреди ввода.
Без этого вкладка, открытая с утра, показывала исправленную вёрстку старой. «Среднее» закреплено
справа, дни прокручиваются под ним.
Выходные (15.12.2026): таблицы по дням показывают все дни месяца. Сб/вс без работы — клетка «вых» (столбец узкий, если в
этот день не работал никто). Работа в выходной (`workedOn`: исходящие или WhatsApp) — отработка: цифры в клетке, зелёная при
норме, иначе нейтральная, плана на выходной нет; в «Среднее за будний день» её цифры прибавляются, делитель — число будней
(`Stat.weDone`), «норма выполнена в N днях из M» не больше M.

**Четыре источника, склеиваются только здесь.** Сырые звонки телефонии — таблица «Интеграция B24
звонки» (`1Nq7EmiXI6r6MYoxENGX0TmIc_Qfpr9yDAVutRfNPZF8`): база — сырые листы `Звонки` и
`Звонки WhatsApp` (то, чего телефония не видит; строки с 4-й, имя сверяется по первому слову без
регистра — `waKey`, «33 сек» — секунды, число — минуты). Лист `<Месяц> <Год>: Звонки` производный,
его могут убрать (решение 02.12.2026): из него берутся только нормативы (блок «НОРМАТИВЫ НА МЕСЯЦ»,
шапка в третьей строке) и дни вне оценки, и при каждом пересчёте их копия пишется в K9:L9
(`hunterNorms`, по месяцам). Листа нет — берётся копия месяца, а нет и её — нормы последнего месяца
с копией (без первых дней и дней вне оценки), в шапке «… (копия)». Лист «Пользователи» TaskHub не читает. Записи, проведённые и предоплаты — лист
`Итоги` таблицы собеседований (`1rticueeQT_WDFCLdAYeBEZSmQhWTfmYaVPmUdwKOYQQ`), секции
«По хантерам» и «По экспертам»; имена там короткие, сводятся по первому слову.

**Разговор** = длительность исходящих + входящих со статусом «Отвечен», секунды без округления
(`_sec` в `Agg`); ожидание на линии у неотвеченных входящих не считается. Округление — только при выводе.

**Правило счёта одно на весь раздел:** набор = исходящие + принятые входящие − «Сбросил сам».
По нему спрашивают норму и начисляют оплату — так же, как красит дни лист месяца. Вторая цифра,
«без сбоев связи» (исходящие − «Сбросил сам» − ошибки связи и коды ответа), показывается рядом и
переключается в ставках: на ней видно, сколько наборов было живыми.

**Нормы спрашиваются только за прошедшие будние дни** и не раньше первого рабочего дня человека
(колонка первого дня в блоке нормативов). Дни вне оценки задаются там же строкой «Дни вне оценки»:
при сбое телефонии все исходящие помечаются «Сбросил сам», и день становится бессмысленным.
Первого числа месяца норма не оценивается вовсе — карточки показывают «—», а не красный ноль.

**Состав хантеров — только в таблице** (`МаркетингРасходы`, K5:L5, `[{name, share}]`): репозиторий
открытый, имена сотрудников в коде не держим. Доля ставки делит месячный план записей. Правится
состав в самом разделе, блок «Состав хантеров» → POST `saveHunters` (сбрасывает весь кэш CRM:
список влияет и на план с ёмкостью).

**Новый хантер всплывает сам.** `computeHunters` собирает кандидатов — тех, кого в списке нет, но
кто вписан в блок нормативов листа месяца, имеет записи на консультацию в «Итогах» или набрал за
месяц 400 и больше номеров. Нормативы — главный признак: туда человека вписывает РОП, когда он
выходит на звонки. Порог наборов — подстраховка и потому высокий: телефония стоит у половины
компании, и десятки наборов за месяц набирают кураторы и руководители (ноябрь 2026 при пороге 50
предлагал четверых, из них троих зря). Кандидаты приходят в `HunterReport.candidates`, полоса
наверху раздела предупреждает, кнопка «Добавить» дописывает человека в K5 с полной долей ставки.

**Ставки оплаты и планы записей — K7:L7** (`hunterSettings`: `pay` и `roles` на человека),
заметка месяца — K8:L8, копия нормативов — K9:L9 (правят их по-прежнему в листе месяца).
Сумма считается и на сервере (`computePay`), и в браузере тем же кодом — правка ставки видна
сразу, без пересчёта месяца. **Оклад — по разговору** (с ноября 2026, `TALK_BASE_FROM`):
`MIN(оклад, оклад × факт ÷ норма)`, факт — телефония + WhatsApp за весь месяц, выходные тоже;
норма — `talkNormMonth`: минут в будний день × все рабочие дни месяца, новенькому так же, дни вне оценки
не вычитаются. Человек без единой ставки — «—» в итоге, а не «0 ₸». Новому по умолчанию все ставки 0.

**Закрытый месяц — снимок.** Сырые звонки прошлых месяцев уезжают в архивную таблицу 4-го числа,
поэтому после окончания месяца `buildReport` всегда отдаёт снимок из листа `Snapshots`
(ключ `hunters:<месяц>`), а `withLiveSettings` подставляет в него живые ставки, планы, состав и
заметку: зарплату считают, когда месяц уже кончился. Фиксация сама — крон `/api/cron/freeze`
1, 2 и 3-го в 06:00 по Алматы (`0 1 1,2,3 * *`, один маршрут на всё): 1-го и 2-го
`freezeHunterMonth(…, 'refresh')`, 3-го — `'once'` и снимок воронки CRM. Вручную — кнопка в шапке
(`freezeHunters`, `force: true` → `'refresh'`); после изменения состава снимок пересобирают ей же,
пока звонки на месте. Защита от архива: если в новом расчёте наборов (по общим людям) меньше, чем
в снимке, ответ `kept` и снимок не трогается; звонков нет вовсе — `no-data`.

**Снимок хранит первичные данные дня** (с 02.12.2026, под новый вид раздела — макет v2): кроме
наборов и разговоров телефонии у `HunterDayStat` необязательные `sec` (секунды разговора без
округления), `hr` (наборы по часам 0–23 — исходящие без «Сбросил сам» и принятые входящие, как
`dialsByHourMonth_` таблицы звонков), `t0`/`t1` (первый и последний звонок, секунды от полуночи) и
WhatsApp по дням: `waN`, `waMin`, `waTalks` («да»), `waTalks60` («да» и от минуты). Поля
`official`/`real`/`talks` — только телефония; WhatsApp к ним прибавляют там, где он нужен.
В снимках до декабря 2026 этих полей нет.

**Копия сырых звонков месяца** — лист `CallsCopy` таблицы CRM (`lib/crm/calls-copy.ts`), строка на
месяц: `calls:<месяц>`, когда, сводка (`{calls, wa, users, chars}`), куски JSON по 45 000 знаков.
Пишется `freezeHunterMonth` вместе со снимком: «Звонки» (столбцы A, B, C, E, F, G, L; направление,
статус, исход и имена — словарём, время — секундами от начала месяца), «Звонки WhatsApp» месяца и
«Пользователи» (имя и роль). Та же защита: в сохранённой копии звонков больше — `kept`. Если живых
строк месяца уже нет (после архивации), `freezeHunterMonth` считает по копии (`from: 'copy'`), так что
«Пересобрать снимок» работает и после 4-го — этим путём закрытые месяцы переводятся на новые правила.
Ноябрь 2026: 15 809 звонков, ~560 тыс. знаков, пересчёт по копии совпал с живым. В демо копии нет.
`writeSnapshot` и копия добивают хвост строки пустыми строками, а не `null`: `null` API пропускает,
и куски прежнего, более длинного снимка ломали бы склейку JSON.

**Кэш 15 минут** (`getHunterReport`, тег `crm-hunters:<месяц>`): полный пересчёт читает больше
десяти тысяч строк звонков. Кнопка «Пересчитать» шлёт `?fresh=1`.

**Проведённое собеседование засчитывается тому, кто его назначил**, а не ответственному на
карточке (там эксперт). Связь — по id карточки сделки через самое раннее событие
«Собеседование назначено».

**Вид v2: данные сверх обычного отчёта** (`getHunterReportV2`, тот же кэш 15 минут и тег) — `report.v2`:
лист месяца таблицы собеседований (`Ноябрь 2026`: блоки «Неделя N», даты пн–сб через 4 колонки, строки
«<Имя> · итоги» × метрика) → эксперты по дням; «⚙ Записи» (дата E, отметка G ✅/💵/🔄, эксперт I, хантер K;
в I — **id пункта** списочного поля сделки `UF_CRM_DEAL_AMO_BYPOLPHDHOMEEESA` «На кого записано собеседование»,
не id пользователя: имя берётся из пунктов поля (`crm.deal.fields`, кэш 5 минут), лист «Пользователи» — запасной путь) → к кому записывал хантер, пришедшие и записи
эксперта; «⚙ Оплаты» → продажи по дню денег (`salesPrev` — с консультаций прошлых месяцев); блок «ПЛАН И ФАКТ»
листа месяца звонков → `sheetPay` (оклад и «к выплате» по листу). Хантер без строк в «Итогах» (новый) — записи и
пришедшие из блока «по хантерам» листа месяца, предоплаты — 💵 в «⚙ Записи» (`fromZap`). Итог месяца хантера —
сумма недель «Итогов» (недели уже обрезаны границей месяца, столбец месяца в листе считается так же), а не ячейка
столбца месяца: у строки, добавленной в лист позже, её формула бывает сбита (ноябрь 2026 — ссылалась на октябрь).
Порядок людей в разделе — порядок состава в K5. Причина сбоя у дня вне оценки — текст после «—» в ячейке
«Дни вне оценки»; без него подпись «сбой телефонии».

**Нормы и оплата по месяцам — K10:L10** (`hunterConfig`, `HvConfig`): `months[YYYY-MM].people[имя]` — поля
нормы (`dials`, `talkMin`, `hours`, `perHour`, `dayStart`/`dayEnd` в минутах, `book` + `bookUnit` week|day,
`heldPct`, у экспертов `expBook`, `conduct`, `salesWeek`, `conv`) и оплаты (`base`, `per` за пришедшего, `grid`:
id сетки, `'0'` — без бонуса, `''` — не выбрана); `months[...].grids` — сетки бонуса за неделю (ступени «от N
пришедших → сумма»). Поле, заданное в месяце, действует и дальше, пока его не поменяют (`resolvePerson`,
`fieldSource` → month/inherited/default); прошлые месяцы не пересчитываются. `dates[имя]` — первый и последний
рабочий день (в отчёте месяца, если работал хотя бы день). Ключ — ФИО из состава, у экспертов — имя как в «Итогах».
Ноябрь 2026 заполнен значениями макета 02.12.2026. Запись — POST `saveHunterCfg` (`HvPatch`, `patchHunterConfig`
читает свежую ячейку и сливает).

**Эксперты раздела** — `expertsOf` (`hunters-v2-cfg.ts`): эксперты листа месяца плюс добавленные в разделе
(`cfg.experts[имя]` — месяц, с которого показывать). Кандидаты — пункты поля «На кого записано собеседование»,
которых в листе месяца нет (`v2.more`): их записи взяты из «⚙ Записи» и вычтены у первого эксперта листа, куда их
кладёт таблица. Блок «Эксперты» под составом хантеров, там же инструкция; в Битрикс и таблицу TaskHub не пишет.
В клетках таблицы экспертов — факт и план за те же будние дни.

**Права.** `withAccess` (вне кэша): руководитель — тот, кто в `cfg.viewers` (id профилей, задаётся в разделе),
а пока список пуст (`null`) — админы (с 02.12.2026 список задан: два id). Руководитель получает настройки, связи и список аккаунтов CRM. Остальным
приходят нормы всех (по ним красятся клетки), но оклад, ставка и сетка — только свои; `pay` чужих карточек
обнулён, `settings` и `sheetPay` пусты. Консультации экспертов (`access.exp`) видят руководители и сами эксперты:
остальным сервер их не отдаёт, вместе с нормами экспертов. Чужая доля ставки тоже не уходит.
Блок норм (`norms`, с 04.12.2026): таблица со всеми, сетки, состав и эксперты — только руководителю; сотруднику —
`myNorms`, карточки с его нормами и оплатой; аккаунт не связан — блока нет. Запись настроек (`saveHunterCfg`, `saveHunterSettings`, `saveHunters`,
`saveHunterNote`) — только руководителю, иначе 403.

**Связь сотрудника CRM с аккаунтом** (`resolveLinks`): ручной выбор в `cfg.links` главнее (`''` — снят руками);
иначе совпали все слова ФИО с именем профиля → `full`; не вышло — с логином в грубой транслитерации (`latin()`:
«Иванова» = `ivanova`) → `full`; одно совпадение по имени → `name` (проверить); несколько → не выбран.
Хантер видит своё по этой связи. У `profiles` колонка `login`, не `email`.

Дни сбоя (`exceptDays`) с 01.12.2026 только помечаются: из оценки не убираются, недобор добирают в другие дни.

## Демо-копия

Копия платформы для показа работодателям (решение Марлена 24.10.2026). Рабочая версия — боевая:
все изменения вносятся туда, демо только повторяет код и структуру базы, данных своих не хранит.

**Из чего состоит**

| | где |
|---|---|
| Сайт | https://taskhub-demo-sigma.vercel.app — проект Vercel `taskhub-demo`, тот же репозиторий и ветка `main` |
| База | Supabase `taskhub-dev`, ref `jvjvugitvnowwfibrplp` |
| Пересборка | `scripts/demo-sync.py`, launchd `~/Library/LaunchAgents/local.taskhub-demo-sync.plist` |
| Данные | `scripts/demo_data.py` (задачи, расходы, ученики), `lib/demo/crm-sheets.ts` (листы CRM) |
| Журнал | `~/Library/Logs/taskhub-demo-sync.log`; при сбое — уведомление macOS «Демо TaskHub» |

**Вход для работодателей — без пароля:** https://taskhub-demo-sigma.vercel.app/api/demo (24.10.2026). Эту
ссылку и ставим в профили, резюме и Notion; сам пароль нигде не публикуем. Устроено в два шага:
- `app/api/demo/route.ts` — лёгкая страница 200: `<title>`, `og:title`/`og:description`/`og:url`,
  `noindex`, кнопка «Open the demo» и скрипт `location.replace('/api/demo/enter')`. Браузер уходит на вход
  сразу, боты превью скриптов не выполняют и берут карточку. Картинки `og:image` нет — в `public/`
  подходящей не нашлось. Раньше вход был прямо здесь (307 с кукой сессии ~4 КБ и переход на тяжёлый
  `/dashboard`), и превью-боты ссылку не открывали: Upwork писал «We can't access the link», LinkedIn
  Featured сохранял `/login`.
- `app/api/demo/enter/route.ts` — сам вход под `demo@taskhub.local` паролем из переменной `DEMO_PASSWORD`
  проекта Vercel `taskhub-demo`, затем `/dashboard`; если пароль общей учётки всё же сменили — возвращает
  его сервисным ключом (`createUnguardedAdminClient`) и входит снова.

Оба без `DEMO_MODE=1` отдают 404. На `/login` демо-сайта — кнопка «Войти в демо без пароля» (ведёт на
`/api/demo`). Сменился `DEMO_PASSWORD` в `.env.local.dev` — обновить и переменную у `taskhub-demo`.

**Вход:** `demo@taskhub.local` — администратор «Дана Алиева», видит всё. Пароль — `DEMO_PASSWORD` в
`.env.local.dev`, он общий для всех 16 демо-учёток `<логин>@taskhub.local` (логины — `LYUDI` в
`demo_data.py`). Под `saule@` видно, как платформу видит сотрудник без CRM; под `asel@` —
маркетолог с CRM; `nurlan@` — бухгалтерия с правом оплаты.

**Что происходит раз в неделю** — первым запуском новой недели, когда за Маком сидят (launchd
стартует `--if-due` каждый час и при входе, под `caffeinate -i`; пинг базы — раз в день, остальные
запуски молчат):
1. С боевой базы снимается схема (`scripts/baseline.py`) — через read-only эндпоинт Management API
   (`scripts/supabase_api.py`), запросы идут от `supabase_read_only_user` в read-only транзакции.
2. В демо-базе удаляется всё из `public` и накатывается свежая схема: новые таблицы, колонки,
   функции, политики доезжают сами.
3. Учётки приводятся к списку `LYUDI`: недостающие создаются, лишние (кто зарегистрировался в
   демо) удаляются, пароли сбрасываются. Вложения в бакете стираются.
4. Заливаются вымышленные данные с датами от сегодняшнего дня: текущий спринт всегда на этой
   неделе, десять закрытых недель истории, бэклог, расходы, инструкции, уведомления, ученики.
   Затем у ролей `anon` и `authenticated` отбирается запись в `public` («Только просмотр» ниже).
5. Сбрасывается кэш сайта: `POST DEMO_URL/api/revalidate` с `Authorization: Bearer DEMO_CRON_SECRET`
   и списком тегов. Без этого `unstable_cache` показывал бы прошлую неделю бесконечно.

Почему раз в неделю: так решил Марлен — TaskHub меняется не каждый день. Пересборка в начале недели
держит текущий спринт в пределах календарной недели. Цена: внутри недели данные не двигаются, спринт
в пятницу выглядит так же, как в понедельник утром. Посетители ничего не меняют — сайт только для просмотра (ниже).
Нужна пересборка раньше (показ, свежая доработка в бою) — `python3 scripts/demo-sync.py`.

**Пересборка только при живом Маке (04.11.2026).** До этого был один запуск в 07:00. Мак в это время
спит с закрытой крышкой и просыпается «тёмным пробуждением» на секунды: с 27.10 пересборка почти
каждый день падала по таймауту curl, а 03–04.11 успела стереть демо-базу и не залила новую — демо
по ссылке из профилей стояло пустым (ни одного проекта, пользователь «User»). Вручную при открытом
Маке та же пересборка прошла за 54 секунды. Теперь `--if-due` при простое больше `PROSTOY_MAX`
(15 мин без клавиатуры и мыши, `HIDIdleTime` из `ioreg`) пишет «пересборка отложена» и ждёт
следующего часа. Признак проблемы в журнале — `ОШИБКА: curl: (28) Operation timed out` на шагах 1–3.
Пустое демо проверяется входом: `/projects` показывает «All projects — 0».

**Что не копируется с боя:** строки таблиц (задачи, люди, расходы, разборы звонков, предложения),
`app_settings` (вебхук Битрикса, ключ Claude), `access_settings`. Компания и люди в демо
выдуманные, имена сверены с боевыми профилями — совпадений нет.

**DEMO_MODE=1** (переменная только у проекта `taskhub-demo`, проверка — `isDemo()` из `lib/demo/mode.ts`):
- `lib/crm/sheets.ts` отдаёт листы из `lib/demo/crm-sheets.ts`: «Лиды», «Сделки», «Воронки»,
  «МаркетингРасходы» (расходы, курс, настройки K1–K8), «Snapshots», а из таблиц хантеров —
  «Звонки», «Реакция на лиды», «По дням». Генерируются при первом обращении за день, хранятся в
  памяти экземпляра функции. Запись в них на демо-сайте запрещена (см. «Только просмотр» ниже).
- Хантеры в демо — `Мадина Нурланова`, `Тимур Беков`, `Камила Рахимова` (лист K5:L5), без них
  подставились бы `DEFAULT_HUNTERS` из `settings.ts` — там настоящие имена.
- Для вида v2 демо держит K10 (`hunterConfig` с позапрошлого месяца), листы месяца собеседований
  (эксперты по дням — из них же недели «Итогов»), «⚙ Записи» и «Пользователи»; блока «ПЛАН И ФАКТ» нет.
  Профилей CRM в демо нет: любой вошедший — руководитель.
- `syncStudentMoves` сразу выходит: иначе `reviewRecentMoves` переписал бы выдуманные движения
  в «сделка удалена или объединена». Ученики берутся из таблиц, которые заливает `demo_data.py`.
- В меню нет подсказчика и предложений (они на Google-таблицах Globalos), логотип «taskhub · демо»,
  ссылки на сделки Битрикса в «Учениках» выключены.
- Ключей Google у демо-сайта нет вовсе — ни одна ветка кода не может дойти до таблиц Globalos.

**Только просмотр** (24.10.2026, просьба Марлена: работодатель смотрит, но ничего не меняет).
Раньше посетитель мог создавать и править задачи, проекты, расходы, статьи, пользователей —
правки жили до пересборки и их видели следующие гости.

- **Где режется.** `lib/demo/read-only.ts`, `readOnlyFetch` — свой `fetch` для клиентов Supabase.
  Подключён в `createAdminClient()` (`lib/supabase/admin.ts`), серверном `createClient()`
  (`lib/supabase/server.ts`) и браузерном (`lib/supabase/client.ts`) — только при `isDemoReadOnly()`,
  на проде опции клиентов прежние. Права в базе не помогли бы: почти все действия пишут сервисным
  ключом. GET/HEAD проходят; любой другой метод получает ответ 403 `DEMO_READ_ONLY`
  («Демо-режим: только просмотр, изменения не сохраняются»), не уходя в сеть. Это REST
  insert/update/upsert/delete, **любой POST к rpc** (читающую rpc звать с `{ get: true }`),
  storage upload/update/move/copy/remove/createSignedUploadUrl, все `auth.admin` кроме чтения,
  `signUp`, `updateUser`, `resetPasswordForEmail`, OTP. Пропускаются: `/auth/v1/token` (вход,
  обновление токена), `/auth/v1/verify`, подписанные ссылки и список файлов хранилища.
  Выход (`/auth/v1/logout`) получает «готово» без запроса к серверу: учётка общая, `signOut()` со
  scope=global выбил бы всех, кто сейчас смотрит демо. Библиотеки превращают ответ в обычный
  `{ error }` — код действий не менялся: проверяющие запись бросают ошибку, остальные «успешно»
  ничего не делают.
- **Чтения работают:** `fetchTasksForUser(s)`, `getComments`, `getActivities`, `getNotifications`,
  `getTaskDrawerData`, `getTaskForDrawer`, `getMyProfile`, `getPendingUsersCount`, `fetchExpenseFeed`,
  `fetchArticleReaders`, `getTasksMissingData` — внутри только select. Записей при загрузке страниц
  (page/layout/lib/queries) нет; проверено 24.10.2026.
- **Интерфейс.** Над страницами — плашка `components/demo/read-only-bar.tsx` (в
  `app/(dashboard)/layout.tsx`, только в демо). На каждую попытку изменить — всплывающая подсказка
  с тем же текстом. Как она узнаёт:
  - упавший server action (статус 500): Next в продакшене прячет текст ошибки («An error occurred
    in the Server Components render…»), поэтому плашка подменяет такой ответ на `text/plain` с
    текстом демо — его Next отдаёт в `catch` как есть, и окна (инструкции, расходы и т. п.)
    показывают понятную ошибку вместо английской заглушки;
  - действие не проверило результат записи и ответило «успех»: сервер ставит куку
    `taskhub_demo_blocked` (`lib/demo/read-only-server.ts`), плашка её читает и стирает;
  - `/api/crm` POST отвечает 403 с заголовком `X-Demo-Read-Only: 1`;
  - браузерный клиент Supabase шлёт событие `taskhub:demo-blocked`.
  Оптимистичные правки у действий без отката остаются на экране до перезагрузки — подсказка
  объясняет, что они не сохранены. Восстановление из корзины (`startTransition`) в демо ошибку
  глотает, иначе страница ушла бы в `error.tsx`. Регистрация, «Забыли пароль» и смена пароля
  показывают текст демо в своей строке ошибки.
- **Браузеру признак нужен при сборке:** `next.config.ts` → `env.TASKHUB_DEMO_READ_ONLY`
  (из `DEMO_MODE` и `DEMO_WRITABLE`). Переменная `DEMO_MODE` у `taskhub-demo` доступна сборке
  (тип plain, production + preview).
- **Остальное:** `/api/crm` POST — 403 сразу; запись в листы CRM (`lib/crm/sheets.ts`) бросает
  `DemoReadOnlyError`; кроны `auto-fix-sprints` и `freeze` в демо выходят сразу (спринты,
  уведомления и снимки там такие, какими их залила пересборка).
- **Исключение одно:** `createUnguardedAdminClient()` — только для `app/api/demo/enter/route.ts`
  (вернуть пароль общей учётки). Больше нигде.
- **Второй рубеж — права демо-базы:** `scripts/demo-sync.py` после заливки отбирает у `anon` и
  `authenticated` INSERT/UPDATE/DELETE/TRUNCATE в `public` (константа `TOLKO_CHTENIE`, применено
  и 24.10.2026 вручную). Это закрывает прямые запросы к REST с публичным ключом и токеном
  демо-учётки мимо приложения. Сервисный ключ не затронут. Хранилище не закрыто: политика
  «auth users can upload attachments» на `storage.objects` осталась — файл, залитый напрямую,
  ни на что не ссылается и стирается пересборкой.
- **Новый способ записи** не через клиенты Supabase (Google-таблицы, внешние API, память
  экземпляра) обязан сам проверять `isDemoReadOnly()` или `assertDemoWritable()`.
- **Разрешить запись на время разработки.** Локально на демо-базе (`cp .env.local.dev .env.local`)
  `DEMO_MODE` не задан — запрет не действует, всё пишется как раньше. Нужно проверить демо-сайт
  с записью — запустить с `DEMO_MODE=1 DEMO_WRITABLE=1` (на Vercel `DEMO_WRITABLE` не ставить).
  Писать в демо-базу токеном пользователя мимо сервисного ключа (обычно не нужно) — вернуть права
  до пересборки: `grant insert, update, delete, truncate on all tables in schema public to anon,
  authenticated;` через `scripts/supabase_api.py` (`query(DEV_REF, ..., write=True)`).
- **Проверить вживую** без пуша: собрать с ключами демо-базы и `DEMO_MODE=1` (переменные окружения
  важнее `.env.local`, его не трогать), `next start -p 3005`, войти через `/api/demo`. После —
  обычная сборка, иначе в `.next` останется демо-версия.

**Добавил раздел или таблицу в бою** — допиши данные в `demo_data.py` (или генератор в
`lib/demo/`), иначе в демо раздел пустой. Колонка NOT NULL без default, которую генератор не
заполняет, уронит пересборку: придёт уведомление, в журнале будет ошибка вставки.

**Руками:** `python3 scripts/demo-sync.py` — пересобрать сейчас; `--ping` — только разбудить базу.
Бесплатный проект Supabase засыпает после недели без запросов — ежедневный пинг это и предотвращает.

### Английская версия (демо)
С 24.10.2026 демо-копия по-английски — её показывают иностранным работодателям. Язык задаётся при
сборке: `NEXT_PUBLIC_LOCALE=en` есть только у проекта Vercel `taskhub-demo`, в бою переменной нет.

- `lib/i18n/index.ts`: `t(ru, params?)` — ключ словаря сама русская строка, подстановки `{n}`;
  `tc(ctx, ru)` — ищет `ctx|ru` («заявка» — lead в CRM, request в расходах); `plural(n, one, few, many, ctx?)`;
  `INTL_LOCALE`; `numericDate(ru, date, withYear)` — даты, которые русский интерфейс пишет цифрами.
- Словари: `lib/i18n/en/common.ts` (глоссарий: меню, статусы, приоритеты, месяцы, дни) и по разделу —
  `shell`, `tasks`, `workspace` (аналитика, расходы, уведомления), `crm`, `demo`. Подключаются в
  `lib/i18n/en/index.ts`; при совпадении ключа побеждает подключённый позже, поэтому короткие общие
  слова в CRM идут через `tc('crm', …)`.
- Стадии и воронки CRM в `lib/crm` — данные, с ними сравнивает расчёт; переводятся только при выводе
  (`t(stage.name)`). Поэтому генератор `lib/demo/crm-sheets.ts` пишет стадии по-русски, а заголовки,
  источники и имена — по-английски. Отделы демо — английские, `canAccessCrm` знает Sales и Marketing.
- Проверка перевода (так делали 24.10): обойти все экраны демо в английском и искать кириллицу; на тех
  же данных снять русский текст до и после правки и сравнить побуквенно — бой не должен измениться.

### Закрытый /api/crm
`proxy.ts` пропускает `/api/*` без проверки (matcher исключает `api`). До 24.10.2026 `/api/crm`
отдавал без входа цифры CRM, отчёт по хантерам (имена и показатели) и принимал POST — заморозку
месяцев, планы, расходы. Теперь `allowed()` в начале GET и POST: вход через `auth.getUser()`,
активный профиль и `canAccessCrm`. Новые маршруты API с данными — так же.

### RLS: рекурсия в project_members
До 24.10.2026 политики `project_members` ссылались на саму `project_members`, и любой запрос к задачам,
проектам, спринтам и комментариям от имени пользователя падал с 42P17. Приложение этого не видело —
эти таблицы оно читает сервисным ключом, — но RLS как второй рубеж не работал. Миграция
`20261024100000_project_members_rls_recursion.sql`: проверка членства в security definer функциях
`is_project_member` / `is_project_owner`, они читают таблицу в обход RLS и рвут цикл. Там же закрыты
две дыры `members_insert`: сравнение `project_id` с самим собой (владелец любого проекта мог добавлять
людей в любой) и ветка «вписать себя куда угодно». Проверено на демо-базе токенами сотрудников:
участник видит задачи только своих проектов, вписать себя в чужой проект не может.

Попутно: публикация `supabase_realtime` пустая, поэтому подписка на новые комментарии в
`comments-section.tsx` не получает событий — живого обновления комментариев нет, только при открытии.

### /api/version
`GET /api/version` → `{ commit, env, demo }`: какой коммит на деплое. Проверка «доехало ли» без
входа: сравнить `commit` с `git rev-parse HEAD`. Работает и для демо-сайта. Им же пользуется `useReloadOnDeploy` — вкладка «Хантеров» перезагружается на новую сборку.
