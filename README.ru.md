# Niron-Pounce

[English](README.md) · [0BSD](LICENSE)

**Прямой прокси для официального GitHub MCP.** Исправляет то, на чём реально спотыкаются MCP-клиенты:

1. **Заголовки маршрутизации.** Если клиент передаёт `owner`/`repo` только в аргументах JSON-RPC, прокси сам выставляет `Mcp-Param-owner` / `Mcp-Param-repo` из проверенных аргументов.
2. **Простои и долгие вызовы.** Между полными SSE-событиями идут комментарии `: keep-alive`. С 1.0.3 на аутентифицированные POST-вызовы прокси отвечает SSE-потоком **сразу**, и `: keep-alive` идут, пока GitHub ещё думает — долгие `push_files` больше не заканчиваются ошибкой `MCP connection is unavailable`.
3. **`contents API returned malformed Git blob SHA` при чтении** (issue #4066). Опциональное восстановление чтения через read-only REST с проверкой SHA-256 Git-блоба; записи через REST не идут никогда.

Автономный инструмент: ноль runtime-зависимостей, без SDK, сборщиков и других проектов.

`MCP клиент → Niron-Pounce → api.githubcopilot.com/mcp/`

**Статус: 1.0.3** — проверено на Cloudflare Worker с реальным MCP-клиентом: initialize, список инструментов, листинги, проверенное чтение файлов, keep-alive во время долгих вызовов.

## Быстрая проверка (30 секунд)

### Локально (Windows, Linux, macOS)

1. Установите Node.js 24 LTS (минимум 22.18).
2. `start.bat` в Windows, `sh start.sh` в Linux/macOS или `npm start`.
3. Адрес: `http://127.0.0.1:8787/mcp` (только loopback).

### Cloudflare Workers

Workers & Pages → создать Worker → подключить этот репозиторий → build `npm ci`, deploy `npm run deploy`. Локально: `npm ci`, `npx wrangler login`, `npm run deploy`.

### Подключение клиента

Remote MCP, транспорт Streamable HTTP, URL `https://<ваш-воркер>/mcp`, заголовок `Authorization: Bearer <PAT>` (fine-grained токен с минимальными правами).

### Проверка

```sh
curl -s -i https://<ваш-воркер>/health | head -n 8   # 200 ok + x-pounce-version: 1.0.3
curl -s -o /dev/null -w '%{http_code}\n' https://<ваш-воркер>/mcp   # 401 без токена
```

## Что чинит

| Симптом | Причина | Что делает Pounce |
|---|---|---|
| Инструменты репозитория ведут себя странно | нет заголовков `Mcp-Param-*` | подставляет их из проверенных аргументов (`POUNCE_NORMALIZE=0` отключает) |
| `MCP connection is unavailable` после паузы | нет keep-alive | комментарии `: keep-alive` между полными событиями (по умолчанию раз в 15 с) |
| `MCP connection is unavailable` внутри долгого вызова (`push_files`) | upstream молчит 10–60+ с, клиент не дожидается | **1.0.3:** SSE-поток с keep-alive начинается сразу для аутентифицированных вызовов; ответ upstream вливается в него; `POUNCE_HEADER_TIMEOUT_MS` поднят до 300 с в `wrangler.toml` |
| `malformed Git blob SHA` при чтении | upstream путает SHA-256 blob id с SHA-1 (issue #4066) | опциональное проверяемое восстановление: commit → tree → blob, сверка SHA-256, официальный формат ответа |
| Worker 500/1101 без объяснений | необработанные исключения, 204/304, гонки reader'ов | наружу ничего не вылетает: JSON 500 + `x-pounce-error` + редактированный `console.error`; ответы без тела для 204/205/304 |
| Кривая переменная ломает все запросы | `wrangler deploy` удаляет plaintext-переменные из дашборда | переменные живут в `wrangler.toml [vars]`, ошибка конфига называет переменную |
| Fallback молча не работает | — | `POUNCE_DIAG` добавляет `[pounce:fallback:<reason>]`: `ineligible`, `shape`, `content-shape`, `pattern`, `rest:<status>` |

## Честные ограничения

- PAT по-прежнему нужен и по-прежнему живёт в клиенте, а не в прокси.
- Keep-alive держит соединение клиента; он не ускоряет GitHub, не снимает secondary rate limits и не спасает, если клиентский таймаут сам по себе меньше времени работы upstream.
- Pounce — прокси, а не замена официальному GitHub MCP и не граница безопасности: работает с вашим токеном и вашими квотами.
- Восстановление SHA-256 — read-only, опционально, для обычных файлов < 1 МиБ и до 16 сегментов пути; симлинки, сабмодули, отказ в доступе и несовпадение хеша возвращают исходную ошибку.
- Ранний SSE применяется к аутентифицированным вызовам (есть `mcp-session-id`), кроме пути восстановления SHA-256; ответ `initialize` проходит без изменений.
- OAuth discovery, legacy SSE с двумя эндпоинтами и офлайн-доступ не поддерживаются.

## Настройки и остальное

Все параметры опциональны; `wrangler.toml` уже включает `POUNCE_SHA256_FALLBACK = "1"` и `POUNCE_HEADER_TIMEOUT_MS = "300000"`. Полная таблица: [docs/SETUP.md](docs/SETUP.md).

Безопасность: [SECURITY.md](SECURITY.md). Токены и тела запросов не пишутся в логи и хранилище; строки логов проходят редакцию; ответы с `Cache-Control: no-store`; observability включена в `wrangler.toml`, чтобы оператор видел вызовы и ошибки.

Разработка: `npm test`, `npm run typecheck`, `npm run build`, `npm run test:worker`, `npm run bench`.

История проверок: [docs/VALIDATION.md](docs/VALIDATION.md) · Заметки релизов: [docs/RELEASE_NOTES.md](docs/RELEASE_NOTES.md) · Изменения: [CHANGELOG.md](CHANGELOG.md) · Лицензия: [0BSD](LICENSE).
