# Контракт HTTP API Mixback (источник правды для server/ и client/)

Базовый префикс: `/api`. Формат: JSON (`Content-Type: application/json`), кроме загрузок файлов (`multipart/form-data`) и выдачи аудио/картинок.
Типы тел ответов — ровно типы из `client/src/types/domain.ts` (имена полей не менять). Валидация тел — zod-схемы из `client/src/lib/schemas.ts` (копия в `server/src/shared/`, синхронизируется `npm run sync:shared`).

## Авторизация

`Authorization: Bearer <token>`. Токен — случайные 32 байта (hex), выданные при register/login/changePassword. В БД хранится только SHA-256 хеш токена, срок жизни 7 дней. У пользователя может быть несколько сессий (несколько устройств). `logout` удаляет только текущую. Смена пароля удаляет все остальные сессии и выдаёт новый токен. Удаление аккаунта удаляет всё.
Почему Bearer, а не cookie: фронтенд и API живут на разных доменах (GitHub Pages + хостинг API); cross-site cookie ломается в Safari/Firefox. Компромисс (токен в localStorage доступен XSS) закрывается строгой CSP, описан в SECURITY.md.

## Формат ошибок

Любой статус ≥ 400:

```json
{ "error": { "code": "VALIDATION", "message": "Проверьте заполнение полей", "fieldErrors": { "email": "…" } } }
```

`fieldErrors` — необязательное. Коды и статусы те же, что в `client/src/api/local/createLocalApi.ts`: `VALIDATION` 400, `UNAUTHORIZED` 401, `BAD_CREDENTIALS` 401, `FORBIDDEN` 403, `NOT_FOUND` 404, `EMAIL_TAKEN` 409, `USER_NOT_FOUND` 404, `ALREADY_MEMBER` 409, `NO_PROFILE` 409, `PORTFOLIO_FULL` 409, `SELF_ORDER` 400, `DUPLICATE_ORDER` 409, `INVALID_TRANSITION` 409, `NO_VERSION` 409, `NOT_COMPLETED` 409, `ALREADY_REVIEWED` 409, `ORDER_CLOSED` 409, `IMAGE_TOO_LARGE` 413, `PAYLOAD_TOO_LARGE` 413, `UNSUPPORTED_MEDIA` 415, `TOO_MANY_ATTEMPTS` 429 (+ заголовок `Retry-After`), `RATE_LIMITED` 429, `INTERNAL` 500. Тексты сообщений на русском, как в локальной реализации (клиент показывает `message` как есть). Стек и детали 500 наружу не отдаются. Несуществующий маршрут → 404 `NOT_FOUND`. Битый JSON → 400 `VALIDATION`.

Правило «не раскрывать существование»: чужой проект/заказ/версия → 404 (как в мок-API).

## Маршруты

`🔒` — нужен токен. `👁` — токен необязателен (если есть, учитывается).

### Служебные
| Метод | Путь | Ответ |
| --- | --- | --- |
| GET | `/api/health` | `200 {status:"ok", uptimeSec, db:"ok"}` (для хостинга и CI) |

### Auth
| Метод | Путь | Тело → ответ |
| --- | --- | --- |
| POST | `/api/auth/register` | `{name,email,password}` → `201 Session` (`{user,token}`) |
| POST | `/api/auth/login` | `{email,password}` → `200 Session` |
| POST | `/api/auth/logout` 🔒 | → `204` |
| GET | `/api/auth/me` 👁 | → `200 {user: User \| null}` (без/с просроченным токеном — `{user:null}`, не 401) |
| GET | `/api/auth/profile` 🔒 | → `200 Profile` |
| PATCH | `/api/auth/profile` 🔒 | `{name}` → `200 User` (обновляет authorName в комментариях/отзывах/сообщениях) |
| POST | `/api/auth/password` 🔒 | `{currentPassword,newPassword}` → `200 Session` (новый токен) |
| DELETE | `/api/auth/account` 🔒 | `{password}` → `204` (каскад: проекты, версии и файлы, комментарии, профиль, заказы…) |

Блокировка перебора: 5 неудачных попыток на e-mail (включая несуществующие) → 429 `TOO_MANY_ATTEMPTS` на 60 с; тот же счётчик для смены пароля/удаления аккаунта (ключ — e-mail пользователя). Плюс общий rate-limit по IP (например 300 запросов/мин, на `/auth/*` строже).

### Проекты
| Метод | Путь | Тело/запрос → ответ |
| --- | --- | --- |
| GET | `/api/projects?q=&status=all\|active\|approved\|archived&sort=updated\|title\|comments` 🔒 | → `ProjectSummary[]` |
| POST | `/api/projects` 🔒 | `{title,artist,description}` → `201 Project` (status=active, создатель — owner) |
| GET | `/api/projects/:id` 🔒 | → `ProjectDetail` |
| PATCH | `/api/projects/:id` 🔒 owner | частичный `{title?,artist?,description?,status?}` → `200 Project` |
| DELETE | `/api/projects/:id` 🔒 owner | → `204` (каскад + удаление файлов) |
| POST | `/api/projects/:id/members` 🔒 owner | `{email}` → `201 Member[]` |

### Версии (загрузка аудио)
| Метод | Путь | Тело → ответ |
| --- | --- | --- |
| POST | `/api/projects/:id/versions` 🔒 owner | `multipart/form-data`: `file` (аудио), `note` (строка), `fileName`, `analysis` (JSON-строка `{durationSec,peaks:number[],lufs,peakDb}`) → `201 Version` |
| GET | `/api/versions/:id/audio` 🔒 участник | → поток аудио, поддержка `Range` (206), `Content-Type` по сигнатуре, `Cache-Control: private` |

`fileUrl` у загруженных версий: `srv:<versionId>`; у демо-данных: `demo/<имя>` (статика клиента). Сервер проверяет: размер ≤ 60 МБ, расширение ∈ mp3/wav/ogg/flac/m4a, **сигнатура файла** (порт `client/src/lib/audio/sniff.ts`), `analysis` валиден (peaks — до 2000 чисел, durationSec 0<…≤7200, lufs/peakDb конечные). Файл на диске лежит под сгенерированным именем вне публичного корня; имя от клиента нигде в путях не используется.

### Комментарии
| Метод | Путь | Тело → ответ |
| --- | --- | --- |
| GET | `/api/versions/:id/comments` 🔒 | → `Comment[]` (по timeSec) |
| POST | `/api/versions/:id/comments` 🔒 | `{timeSec,text}` → `201 Comment` |
| PATCH | `/api/comments/:id` 🔒 | `{text?,resolved?}` → `200 Comment` (права как в мок-API) |
| DELETE | `/api/comments/:id` 🔒 | → `204` |

### Чек-лист (AI)
| Метод | Путь | Тело → ответ |
| --- | --- | --- |
| GET | `/api/versions/:id/checklist` 🔒 | → `200 Checklist \| null` |
| POST | `/api/versions/:id/checklist/generate` 🔒 owner | → `200 Checklist` (LLM по OpenAI-совместимому API, если задан `LLM_API_KEY` или `LLM_BASE_URL`; иначе/при сбое — правила из `shared/checklist.ts`; отмеченные `done` пункты сохраняются) |
| PATCH | `/api/versions/:id/checklist/items/:itemId` 🔒 owner | `{done:boolean}` → `200 Checklist` |

### Звукорежиссёры (маркетплейс)
| Метод | Путь | Тело/запрос → ответ |
| --- | --- | --- |
| GET | `/api/engineers?q=&kind=all\|mixing\|…&genre=all\|Поп\|…&maxPrice=&sort=rating\|price\|orders` 👁 | → `EngineerSummary[]` (только published) |
| GET | `/api/engineers/count` 👁 | → `200 {count:number}` |
| GET | `/api/engineers/me` 🔒 | → `200 MyEngineer \| null` |
| PUT | `/api/engineers/me` 🔒 | `EngineerInput` → `200 EngineerProfile` |
| PUT | `/api/engineers/me/cover` 🔒 | `multipart`: `image` (jpeg/png/webp ≤ 400 КБ) → `200 EngineerProfile` |
| DELETE | `/api/engineers/me/cover` 🔒 | → `200 EngineerProfile` |
| POST | `/api/engineers/me/tracks` 🔒 | `multipart`: `file`, `fileName`, `title`, `genre`, `description`, `analysis` → `201 PortfolioTrack` |
| DELETE | `/api/tracks/:id` 🔒 владелец | → `204` |
| GET | `/api/engineers/:userId` 👁 | → `EngineerDetail` (неопубликованный — только себе, иначе 404) |
| GET | `/api/engineers/:userId/cover` | → картинка (публично, `Cache-Control: public, max-age=300`; 404, если нет) |
| GET | `/api/tracks/:id/audio` 👁 | → поток аудио с Range; доступен всем, если профиль опубликован, иначе только владельцу |

`coverUrl` в EngineerProfile/EngineerSummary: `null` или относительный путь `/api/engineers/<userId>/cover?v=<updatedAtMs>` (клиент добавляет к базе API). `fileUrl` трека: `srv:<trackId>` или `demo/<имя>`.

### Заказы
| Метод | Путь | Тело/запрос → ответ |
| --- | --- | --- |
| GET | `/api/orders?side=client\|engineer&status=all\|pending\|…` 🔒 | → `OrderView[]` |
| POST | `/api/orders` 🔒 | `{engineerId,serviceId,brief}` → `201 Order` |
| GET | `/api/orders/:id` 🔒 | → `OrderDetail` |
| POST | `/api/orders/:id/actions` 🔒 | `{action: accept\|decline\|cancel\|deliver\|revise\|complete}` → `200 OrderDetail` |
| POST | `/api/orders/:id/review` 🔒 клиент | `{rating,text}` → `201 Review` |
| GET | `/api/orders/:id/messages` 🔒 | → `Message[]` (по createdAt) |
| POST | `/api/orders/:id/messages` 🔒 | `{text}` → `201 Message` |

Бизнес-правила — ровно как в `createLocalApi.ts` (машина состояний заказа `TRANSITIONS`, создание проекта при `accept`, запрет `deliver` без версии, дубль заказа, самозаказ, отзыв только после completed и один раз, закрытый заказ — писать нельзя и т. д.). Всё, что `createLocalApi` делает, сервер делает так же и так же отвечает.

## Конфигурация сервера (env)

`PORT` (4000), `NODE_ENV`, `DATABASE_PATH` (`./data/mixback.db`; `:memory:` в тестах), `UPLOADS_DIR` (`./data/uploads`), `CORS_ORIGINS` (список через запятую, строгий белый список), `SESSION_TTL_DAYS` (7), `SEED_DEMO` (`true` → при пустой БД залить демо-данные), `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL` (`gpt-4o-mini`) — необязательно, `TRUST_PROXY`, `LOG_LEVEL`. Файл `server/.env.example` без секретов. Конфиг парсится zod-схемой при старте; при ошибке — понятное сообщение и выход.

## Клиент

`VITE_API_URL` задан → HTTP-клиент (`createHttpApi`); не задан → прежний мок (`createLocalApi`) — чтобы GitHub Pages-демо и unit-тесты продолжали работать без сервера. Токен клиент хранит в localStorage (`mixback.token`), добавляет в заголовок, при 401 с `UNAUTHORIZED` сбрасывает сессию. Сетевые ошибки → `networkError()`. Аудио с токеном: `fetch` → `blob` → `URL.createObjectURL` (в `audioUrl`).
