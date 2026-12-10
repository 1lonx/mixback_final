# Mixback — backend (этап 4)

REST API для Mixback: аккаунты и сессии, проекты с версиями микса, комментарии на таймкодах, AI-чек-лист правок, каталог звукорежиссёров, заказы, отзывы и чат.

**Стек:** Node.js 24 · Express 5 · TypeScript (strict) · SQLite (better-sqlite3) · zod · multer · helmet · express-rate-limit · vitest + supertest.

Полный контракт, по которому написаны сервер и клиент, лежит в [`../docs/API-CONTRACT.md`](../docs/API-CONTRACT.md).

## Быстрый старт

```bash
cd server
npm install
cp .env.example .env        # при необходимости поправьте значения
npm run dev                 # http://localhost:4000, при SEED_DEMO=true зальёт демо-данные
```

Проверка: `curl http://localhost:4000/api/health` → `{"status":"ok",…}`.
Демо-аккаунты (при `SEED_DEMO=true` и пустой БД): `demo@mixback.app` (звукорежиссёр), `artist@mixback.app` (артист), пароль `demo1234`.

| Команда                                       | Что делает                                        |
| --------------------------------------------- | ------------------------------------------------- |
| `npm run dev`                                 | запуск с перезагрузкой (tsx watch)                |
| `npm run build` / `npm start`                 | сборка в `dist/` (esbuild, один файл) и запуск    |
| `npm test` / `npm run test:coverage`          | интеграционные и unit-тесты, покрытие             |
| `npm run lint` · `format:check` · `typecheck` | ESLint (strict-type-checked), Prettier, tsc       |
| `npm run check`                               | всё вместе + сборка                               |
| `npm run db:seed`                             | залить демо-данные в пустую БД вручную            |
| `npm run sync:shared` / `check:shared`        | скопировать / проверить общий код из `client/src` |

## Подготовка базы данных

Отдельной СУБД ставить не нужно: SQLite — это файл (`DATABASE_PATH`, по умолчанию `./data/mixback.db`). При старте сервер сам создаёт папку и файл и **применяет миграции** (`src/db/migrations.ts`; версия схемы лежит в `PRAGMA user_version`, поэтому повторный запуск ничего не ломает). Включены `foreign_keys`, WAL и `busy_timeout`. Загруженные файлы лежат в `UPLOADS_DIR` под сгенерированными именами.

Чтобы сбросить БД — остановите сервер и удалите папку `data/`. Демо-данные: `SEED_DEMO=true npm run dev` или `npm run db:seed`.

> На хостинге с эфемерной файловой системой (бесплатный тариф Render и т. п.) подключите постоянный диск и укажите `DATABASE_PATH=/data/mixback.db`, `UPLOADS_DIR=/data/uploads`, иначе данные пропадут при перезапуске. Альтернатива — Fly.io с volume. Пример для Docker: `docker run -p 4000:4000 -v mixback-data:/data -e CORS_ORIGINS=https://frontend.example mixback-server`.

## Переменные окружения

См. `.env.example`. Конфигурация проверяется zod-схемой при старте; при ошибке сервер печатает понятное сообщение и завершается.

| Переменная                               | По умолчанию                | Назначение                                                                           |
| ---------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------ |
| `PORT`                                   | `4000`                      | порт                                                                                 |
| `NODE_ENV`                               | `development`               | в `production` обязателен `CORS_ORIGINS`                                             |
| `DATABASE_PATH`                          | `./data/mixback.db`         | файл SQLite (`:memory:` — для тестов)                                                |
| `UPLOADS_DIR`                            | `./data/uploads`            | папка с аудио и обложками                                                            |
| `CORS_ORIGINS`                           | пусто                       | белый список адресов фронтенда через запятую, без слэша на конце                     |
| `SESSION_TTL_DAYS`                       | `7`                         | срок жизни сессии                                                                    |
| `SEED_DEMO`                              | `false`                     | залить демо-данные в пустую БД                                                       |
| `LLM_API_KEY`                            | —                           | ключ OpenAI-совместимого API (OpenAI, Groq, OpenRouter…); включает AI-чек-лист       |
| `LLM_BASE_URL`                           | `https://api.openai.com/v1` | другой провайдер или локальный Ollama (ключ тогда не нужен)                          |
| `LLM_MODEL`                              | `gpt-4o-mini`               | модель для чек-листа                                                                 |
| `TRUST_PROXY`                            | `0`                         | число прокси перед сервером (Render/Fly: `1`) — нужно для rate-limit по реальному IP |
| `LOG_LEVEL`                              | `info`                      | `silent` · `error` · `info` · `debug`                                                |
| `RATE_LIMIT_MAX` / `AUTH_RATE_LIMIT_MAX` | `300` / `30`                | запросов в минуту с одного IP: всего / на `/api/auth/*`                              |

## Архитектура

```
src/
├─ config/         zod-разбор env → типизированный Config
├─ db/             подключение, миграции (user_version), демо-данные
├─ repositories/   чистый параметризованный SQL, маппинг строк → типы домена
├─ services/       бизнес-логика: права, машина состояний заказа, чек-лист, загрузки
├─ routes/         тонкие HTTP-обработчики: разбор запроса → сервис → ответ
├─ middleware/     auth (Bearer), validate (zod), errors (единый формат), rate-limit
├─ storage/        файлы на диске, имена только серверные, выдача с Range
├─ shared/         общий с клиентом код: схемы zod, типы, чек-лист-правила, sniff аудио
├─ app.ts          createApp(deps) — без listen, чтобы тестировать через supertest
└─ index.ts        запуск, seed, graceful shutdown (SIGINT/SIGTERM)
```

Слои строго однонаправленные: `routes → services → repositories → db`. Сервисы получают зависимости (БД, время, `fetch`, хранилище) через `Deps`, поэтому в тестах время «двигается», а LLM подменяется.

**Общий код с клиентом.** Схемы валидации (`shared/lib/schemas.ts`), типы домена и правила чек-листа — точные копии файлов из `client/src`; одна и та же zod-схема проверяет форму на клиенте и данные на сервере. `npm run check:shared` падает, если копии разошлись (запускается в `npm run check`), `npm run sync:shared` их обновляет.

## Модель данных

| Таблица          | Ключевые поля                                                                                                           | Связи                               |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `users`          | `id`, `email` (unique), `name`, `salt`, `password_hash` (scrypt)                                                        | —                                   |
| `sessions`       | `token_hash` (sha256), `user_id`, `expires_at`                                                                          | `user` ON DELETE CASCADE            |
| `login_attempts` | `key` (e-mail), `count`, `locked_until`                                                                                 | —                                   |
| `projects`       | `title`, `artist`, `description`, `status`, `owner_id`                                                                  | `owner` → users (CASCADE)           |
| `members`        | PK (`project_id`, `user_id`), `role` owner/artist                                                                       | projects, users (CASCADE)           |
| `versions`       | `project_id`, `number` (unique в проекте), `file_url`, `stored_name`, `duration_sec`, `peaks` (JSON), `lufs`, `peak_db` | project (CASCADE)                   |
| `comments`       | `version_id`, `author_id`, `time_sec`, `text`, `resolved`                                                               | version, user (CASCADE)             |
| `checklists`     | PK `version_id`, `items` (JSON), `generated_at`                                                                         | version (CASCADE)                   |
| `engineers`      | PK `user_id`, `headline`, `bio`, `genres` (JSON), `published`, `cover_name`                                             | user (CASCADE)                      |
| `services`       | `engineer_id`, `kind`, `title`, `price_rub`, `days`, `position`                                                         | engineer (CASCADE)                  |
| `portfolio`      | `engineer_id`, `title`, `genre`, `file_url`, `stored_name`, `peaks`                                                     | engineer (CASCADE)                  |
| `orders`         | `engineer_id`, `client_id`, `service_*` (снимок услуги), `status`, `project_id`                                         | users (CASCADE), project (SET NULL) |
| `reviews`        | `order_id` (unique), `engineer_id`, `author_id`, `rating` 1–5                                                           | order, users (CASCADE)              |
| `messages`       | `order_id`, `author_id`, `text`                                                                                         | order, user (CASCADE)               |

Основной ресурс с полным CRUD — **Project** (`POST/GET/PATCH/DELETE /api/projects…`), вокруг него Version, Comment, Member. Удаление проекта, аккаунта и т. д. каскадно убирает зависимые строки (внешние ключи), а сервисы дополнительно удаляют файлы с диска.

## Документация API

Префикс `/api`, JSON. Авторизация: `Authorization: Bearer <token>` (токен приходит из register/login/password; в БД хранится только sha256-хеш). 🔒 — нужен токен, 👁 — необязателен.

**Ошибки** — всегда один формат:

```json
{
  "error": {
    "code": "VALIDATION",
    "message": "Проверьте заполнение полей",
    "fieldErrors": { "title": "Название — минимум 2 символа" }
  }
}
```

| Статус          | Когда                                                      | Коды                                                                                                                                                                        |
| --------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400             | валидация, битый JSON                                      | `VALIDATION`, `SELF_ORDER`                                                                                                                                                  |
| 401             | нет/просрочен токен, неверный пароль                       | `UNAUTHORIZED`, `BAD_CREDENTIALS`                                                                                                                                           |
| 403             | нет прав (артист пытается изменить проект и т. п.)         | `FORBIDDEN`                                                                                                                                                                 |
| 404             | нет ресурса **или** он чужой (существование не раскрываем) | `NOT_FOUND`, `USER_NOT_FOUND`                                                                                                                                               |
| 409             | конфликт состояния                                         | `EMAIL_TAKEN`, `ALREADY_MEMBER`, `DUPLICATE_ORDER`, `INVALID_TRANSITION`, `NO_VERSION`, `NOT_COMPLETED`, `ALREADY_REVIEWED`, `ORDER_CLOSED`, `NO_PROFILE`, `PORTFOLIO_FULL` |
| 413 / 415 / 416 | слишком большой файл / не аудио / неверный Range           | `PAYLOAD_TOO_LARGE`, `IMAGE_TOO_LARGE`, `UNSUPPORTED_MEDIA`, `RANGE_NOT_SATISFIABLE`                                                                                        |
| 429             | перебор пароля (+ `Retry-After`) / лимит запросов          | `TOO_MANY_ATTEMPTS`, `RATE_LIMITED`                                                                                                                                         |
| 500             | непредвиденное (без деталей наружу)                        | `INTERNAL`                                                                                                                                                                  |

### Служебные и аккаунт

| Метод и путь                  | Тело → ответ                                                                                                          |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `GET /api/health`             | → `200 {"status":"ok","uptimeSec":12,"db":"ok"}`                                                                      |
| `POST /api/auth/register`     | `{name,email,password}` → `201 {"user":{"id","email","name"},"token":"…"}`                                            |
| `POST /api/auth/login`        | `{email,password}` → `200` тот же вид; неверно → `401 BAD_CREDENTIALS`; 5 ошибок → `429` на 60 с                      |
| `POST /api/auth/logout` 🔒    | → `204`                                                                                                               |
| `GET /api/auth/me` 👁          | → `200 {"user":{…}}` или `{"user":null}`                                                                              |
| `GET /api/auth/profile` 🔒    | → `{user, createdAt, stats:{projectsOwned,projectsShared,versions,comments,resolved}, session:{createdAt,expiresAt}}` |
| `PATCH /api/auth/profile` 🔒  | `{name}` → `200 User`                                                                                                 |
| `POST /api/auth/password` 🔒  | `{currentPassword,newPassword}` → `200 Session` (старые токены перестают работать)                                    |
| `DELETE /api/auth/account` 🔒 | `{password}` → `204`, каскад по всем данным и файлам                                                                  |

### Проекты и версии

| Метод и путь                                  | Параметры / тело → ответ                                                                                                 |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/projects` 🔒                        | `?q=&status=all\|active\|approved\|archived&sort=updated\|title\|comments` → `ProjectSummary[]`                          |
| `POST /api/projects` 🔒                       | `{title,artist,description}` → `201 Project`                                                                             |
| `GET /api/projects/:id` 🔒                    | → `{project, role, members[], versions[]}`                                                                               |
| `PATCH /api/projects/:id` 🔒 владелец         | частичный `{title?,artist?,description?,status?}` → `200 Project`                                                        |
| `DELETE /api/projects/:id` 🔒 владелец        | → `204`                                                                                                                  |
| `POST /api/projects/:id/members` 🔒 владелец  | `{email}` → `201 Member[]`                                                                                               |
| `POST /api/projects/:id/versions` 🔒 владелец | `multipart/form-data`: `file`, `note`, `fileName`, `analysis` (JSON `{durationSec,peaks[],lufs,peakDb}`) → `201 Version` |
| `GET /api/versions/:id/audio` 🔒 участник     | → аудио-поток, `Range` → `206`                                                                                           |

Пример:

```bash
curl -X POST http://localhost:4000/api/projects \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"title":"Ночной город","artist":"Лера К.","description":"Нужен вокал"}'
# 201
# {"id":"p_3fa1c09b2d4e","title":"Ночной город","artist":"Лера К.","description":"Нужен вокал",
#  "status":"active","ownerId":"u_…","createdAt":"2026-12-07T…","updatedAt":"2026-12-07T…"}
```

### Комментарии и чек-лист

| Метод и путь                                                  | Тело → ответ                                                                       |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `GET /api/versions/:id/comments` 🔒                           | → `Comment[]` по времени                                                           |
| `POST /api/versions/:id/comments` 🔒                          | `{timeSec,text}` → `201 Comment`                                                   |
| `PATCH /api/comments/:id` 🔒                                  | `{text?,resolved?}` → `200 Comment` (текст — автор; «решено» — автор или владелец) |
| `DELETE /api/comments/:id` 🔒                                 | → `204` (автор или владелец)                                                       |
| `GET /api/versions/:id/checklist` 🔒                          | → `Checklist` или `null`                                                           |
| `POST /api/versions/:id/checklist/generate` 🔒 владелец       | → `200 Checklist` (отмеченные пункты сохраняются)                                  |
| `PATCH /api/versions/:id/checklist/items/:itemId` 🔒 владелец | `{done}` → `200 Checklist`                                                         |

### Каталог звукорежиссёров

| Метод и путь                        | Тело → ответ                                                                                                      |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `GET /api/engineers` 👁              | `?q=&kind=&genre=&maxPrice=&sort=rating\|price\|orders` → `EngineerSummary[]` (только опубликованные)             |
| `GET /api/engineers/count` 👁        | → `{"count":5}`                                                                                                   |
| `GET /api/engineers/me` 🔒          | → `{profile, portfolio[]}` или `null`                                                                             |
| `PUT /api/engineers/me` 🔒          | `{headline,bio,genres[],services[],published}` → `200 EngineerProfile`                                            |
| `PUT /api/engineers/me/cover` 🔒    | `multipart`: `image` (jpeg/png/webp ≤ 400 КБ) → `200 EngineerProfile`                                             |
| `DELETE /api/engineers/me/cover` 🔒 | → `200 EngineerProfile`                                                                                           |
| `POST /api/engineers/me/tracks` 🔒  | `multipart`: `file`, `fileName`, `title`, `genre`, `description`, `analysis` → `201 PortfolioTrack` (не больше 8) |
| `DELETE /api/tracks/:id` 🔒         | → `204`                                                                                                           |
| `GET /api/engineers/:userId` 👁      | → `EngineerDetail` (неопубликованный — только владельцу)                                                          |
| `GET /api/engineers/:userId/cover`  | → картинка (публично, кэш 5 мин)                                                                                  |
| `GET /api/tracks/:id/audio` 👁       | → аудио с `Range` (публично, если профиль опубликован)                                                            |

### Заказы

| Метод и путь                              | Тело → ответ                                                                                                         |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `GET /api/orders` 🔒                      | `?side=client\|engineer&status=all\|pending\|in_progress\|delivered\|completed\|declined\|cancelled` → `OrderView[]` |
| `POST /api/orders` 🔒                     | `{engineerId,serviceId,brief}` → `201 Order`                                                                         |
| `GET /api/orders/:id` 🔒                  | → `OrderDetail` (только две стороны)                                                                                 |
| `POST /api/orders/:id/actions` 🔒         | `{action}` → `200 OrderDetail`                                                                                       |
| `POST /api/orders/:id/review` 🔒 заказчик | `{rating 1–5,text}` → `201 Review`                                                                                   |
| `GET /api/orders/:id/messages` 🔒         | → `Message[]`                                                                                                        |
| `POST /api/orders/:id/messages` 🔒        | `{text}` → `201 Message`                                                                                             |

Машина состояний заказа (`services/orders.ts`, `TRANSITIONS`):

```
pending ──accept (инженер)──▶ in_progress ──deliver (инженер)──▶ delivered ──complete (клиент)──▶ completed
   │                              ▲   │                              │
   ├─decline (инженер)▶ declined  │   └─cancel (клиент)▶ cancelled   └─revise (клиент)──▶ in_progress
   └─cancel (клиент)──▶ cancelled └──────────────────────────────────────────────────────────────┘
```

`accept` создаёт проект (инженер — владелец, заказчик — артист); `deliver` невозможен, пока в проекте нет ни одной версии; `cancel` архивирует проект, `complete` помечает его утверждённым.

## Функция повышенной сложности

1. **Загрузка и обработка файлов.** Приём multipart (лимит 60 МБ), проверка расширения **и сигнатуры** (RIFF/OggS/fLaC/ID3/MPEG/ftyp — HTML под видом `.mp3` получает 415), валидация анализа (длительность, пики, LUFS), хранение под серверным именем вне публичной папки, выдача с `Range` (перемотка волны), удаление файлов вместе с записью.
2. **AI-чек-лист (OpenAI-совместимый API).** `POST …/checklist/generate` отправляет открытые комментарии в `/chat/completions` провайдера (`LLM_BASE_URL`, `LLM_MODEL`), просит строгий JSON — группы правок по категориям. Ответ **не доверяется**: валидируется zod-схемой, каждый комментарий должен попасть ровно в один пункт, идентификаторы проверяются по списку; комментарии объявлены данными, а не инструкциями (защита от prompt injection). Таймаут 15 с. При отсутствии ключа, ошибке сети, таймауте или невалидном ответе автоматически используется правиловый алгоритм (`shared/lib/checklist.ts`) — функция всегда работает.
3. **Авторизация и разграничение доступа** — роли owner/artist на проекте, стороны заказа, владелец профиля.

## Безопасность

- Пароли: scrypt (N=16384, r=8, p=1), индивидуальная соль, сравнение `timingSafeEqual`; для несуществующего e-mail выполняется «холостой» хеш — по времени ответа нельзя понять, кто зарегистрирован. Политика пароля — та же zod-схема, что на клиенте.
- Сессии: 32 случайных байта, в БД только sha256-хеш; срок 7 дней; смена пароля отзывает все сессии; просроченные чистятся.
- Перебор: 5 неверных попыток на e-mail → блокировка на 60 с (хранится в БД, переживает перезапуск), плюс rate-limit по IP (общий и строже на `/api/auth/*`), отдельный лимит на загрузки.
- Ввод: zod на каждом теле и query, `cleanText` убирает управляющие и bidi-символы, параметризованный SQL везде, JSON ≤ 100 КБ, лимиты multipart, ограничение числа пиков.
- Доступ: чужие проекты/заказы/версии → 404, проверка прав на каждом ресурсе, роль никогда не берётся из запроса; права на загрузку проверяются **до** приёма файла.
- Файлы: имена генерирует только сервер (регулярка при каждом обращении к диску — path traversal невозможен), `nosniff`, `Content-Disposition: inline`, `Cache-Control: private` для закрытых.
- HTTP: helmet (HSTS, nosniff, frame-ancestors и др.), строгий CORS по белому списку, `x-powered-by` отключён, ошибки 500 без стека, в логах нет паролей, токенов и тел запросов.
- Оставшиеся риски: токен лежит в `localStorage` клиента (закрывается строгой CSP, см. SECURITY.md); SQLite — один писатель, для высокой нагрузки нужна PostgreSQL (репозитории изолируют SQL).

## Тесты

`npm test` — 78 тестов, ~2 с, БД `:memory:` и временные папки (прод-данных тесты не касаются):

- **Интеграционные API** (supertest): полный CRUD проектов; ошибки валидации (400 + `fieldErrors`); 404 несуществующего и чужого ресурса; 401 без токена; 403 прав артиста; загрузка WAV, нумерация версий, `Range` 206/416; HTML под видом mp3 → 415; блокировка перебора 429 + `Retry-After`; просрочка сессии (управляемые часы); смена пароля гасит токены; каскад при удалении аккаунта (включая файлы); весь жизненный цикл заказа → отзыв → рейтинг; чат; CORS и preflight; лимит запросов; демо-данные.
- **Unit:** конфиг, scrypt/токены, машина состояний заказа, разбор ответа LLM и откат на правила (fetch замокан), sniff картинок, защита имён файлов.
- Покрытие (v8): ~96 % операторов, ~98 % строк (`npm run test:coverage`).

## Деплой

Любой хостинг Node.js или Docker (`Dockerfile` — multi-stage, пользователь `node`, `HEALTHCHECK`, том `/data`). Минимум переменных: `NODE_ENV=production`, `CORS_ORIGINS=https://<фронтенд>`, `DATABASE_PATH` и `UPLOADS_DIR` на постоянном диске, `TRUST_PROXY=1`. Опционально `LLM_API_KEY`. Health-check — `GET /api/health`.
