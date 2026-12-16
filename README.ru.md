# Niron-Pounce

[![CI](https://github.com/luwn-dev/Niron-Pounce/actions/workflows/ci.yml/badge.svg)](https://github.com/luwn-dev/Niron-Pounce/actions/workflows/ci.yml) · [English](README.md) · [Лицензия 0BSD](LICENSE)

Легкий прокси для официального GitHub MCP Server. Исправляет заголовки owner/repo (экспериментальная функция) и поддерживает открытый SSE-поток с помощью heartbeat при простое.

`MCP-клиент → Niron-Pounce → api.githubcopilot.com/mcp/`

**Версия 1.0.0-rc.1.** Автоматические тесты пройдены; реальная совместимость с GitHub и Chatbox еще не подтверждена.

## Быстрый запуск

### 1. На компьютере — Windows, Linux, macOS

1. Установи [Node.js 24 LTS](https://nodejs.org/en/download) (минимум 22.18).
2. Скачай репозиторий (Code → Download ZIP) и распакуй.
3. Windows: запусти `start.bat`. Linux/macOS: `sh start.sh`. Или выполни `npm start` в папке проекта.
4. Не закрывай окно. Адрес MCP: `http://127.0.0.1:8787/mcp`.

Для запуска npm-пакеты не нужны. Адрес доступен только на этом компьютере; для телефона используй Cloudflare.

### 2. В Cloudflare Workers — удобно для Android

**Через сайт (без терминала):**

1. Войди в [Cloudflare](https://dash.cloudflare.com/) → Workers & Pages → создай Worker → подключи GitHub.
2. Выбери этот репозиторий или свой fork, ветку `main` после слияния изменений (`release/1.0.0-rc.1` для кандидата).
3. Root directory: корень репозитория. Build command: `npm ci`. Deploy command: `npm run deploy`.
4. Нажми Deploy и скопируй полученный HTTPS-адрес Worker. Добавь `/mcp`, например `https://niron-pounce.ТВОЙ-ПОДДОМЕН.workers.dev/mcp`.

Или через терминал в папке проекта:

```sh
npm ci
npx wrangler login
npm run deploy
```

Разворачивай на своем аккаунте. GitHub PAT в настройки Worker добавлять не нужно. Действуют лимиты тарифа Cloudflare.

### 3. Настройка MCP-клиента (например, Chatbox)

Создай [fine-grained GitHub PAT](https://github.com/settings/personal-access-tokens/new) со сроком действия, доступом только к нужным репозиториям и минимальными правами (например, Contents: read-only для чтения файлов).

В настройках MCP добавь удаленный сервер:

| Поле | Значение |
|---|---|
| Имя | Niron-Pounce |
| Тип | Streamable HTTP (не старый SSE) |
| URL | Локальный или облачный адрес с `/mcp` |
| Имя HTTP-заголовка | `Authorization` |
| Значение | `Bearer YOUR_PAT` |

Дополнительно можно указать `X-MCP-Readonly: true` для режима чтения. Права самого токена остаются в силе. Не добавляй токен в URL, репозиторий, логи или публичные сообщения.

## Безопасность и ограничения

- Запросы передаются только на официальный HTTPS-адрес GitHub. Произвольные адреса и переадресации запрещены.
- Само приложение не сохраняет и не логирует PAT, идентификаторы сессий или тела запросов; ответы не кэшируются. Владелец хостинга технически может видеть трафик — используй свою инфраструктуру и не включай логирование содержимого.
- Локальный режим слушает только loopback и проверяет Host. Неизвестные браузерные Origin блокируются, размер запроса ограничен. CORS не заменяет авторизацию.
- Heartbeat вставляется только между завершенными SSE-событиями. Поддерживаются управление потоком, отмена чтения и передача MCP-заголовков. Автоматических повторов вызовов нет.
- Права доступа проверяет GitHub. Pounce их не расширяет. Публичный Worker доступен также другим пользователям с их PAT; при необходимости настрой защиту доступа и лимиты.

Прокси не заменяет GitHub MCP. Heartbeat не гарантирует устранение всех таймаутов и обрывов. Коррекция заголовков экспериментальная. OAuth, старый двухадресный SSE и работа с GitHub офлайн не поддерживаются.

## Проверки

- Открой `/health` на адресе прокси: ожидается HTTP 200 и текст `ok`. Это проверка процесса, а не GitHub.
- Запрос к `/mcp` без токена должен вернуть 401. С токеном проверь подключение, список инструментов и чтение README доступного репозитория.
- При 401/403 проверь токен, права и Origin; при 502 — доступность GitHub. Если прямое подключение работает, а прокси нет, попробуй `POUNCE_NORMALIZE=0`.
- Переменные окружения и лимиты: [инструкция по настройке](docs/SETUP.md).

**Результаты:** 20 автотестов на Linux, Windows и macOS; проверка TypeScript, сборка Worker и интеграционный тест workerd на Linux. Размер сборки — 12,31 КиБ (3,91 КиБ gzip); 0 runtime-зависимостей. p95 локального теста с mock-upstream — 0,139 мс (не сетевая задержка). Реальные испытания GitHub и Chatbox еще впереди.

```sh
npm ci
npm test
npm run typecheck
npm run build
npm run test:worker
npm run bench
```

[Отчет о проверках](docs/VALIDATION.md) · [Безопасность](SECURITY.md) · [Niron-SDO](https://github.com/luwn-dev/Niron-SDO) · [Niron-Genesis](https://github.com/luwn-dev/Niron-Genesis)
