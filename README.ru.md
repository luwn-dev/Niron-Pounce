# Niron-Pounce

[![CI](https://github.com/luwn-dev/Niron-Pounce/actions/workflows/ci.yml/badge.svg)](https://github.com/luwn-dev/Niron-Pounce/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/luwn-dev/Niron-Pounce)](https://github.com/luwn-dev/Niron-Pounce/releases)
[![License: 0BSD](https://img.shields.io/badge/license-0BSD-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-22.18%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![VirusTotal](https://img.shields.io/badge/VirusTotal-scan%20repo%20URL-394eff?logo=virustotal&logoColor=white)](https://www.virustotal.com/gui/home/url)

[English](README.md) · [0BSD](LICENSE)

**Прямой прокси для официального GitHub MCP.** Исправляет то, на чём реально спотыкаются MCP-клиенты, и добавляет проверяемое восстановление чтения:

1. **Заголовки маршрутизации.** Если клиент передаёт `owner`/`repo` только в аргументах JSON-RPC, прокси сам выставляет `Mcp-Param-owner` / `Mcp-Param-repo` из проверенных аргументов; остальные `Mcp-Param-*` пробрасываются.
2. **Простои и долгие вызовы.** Между полными SSE-событиями идут комментарии `: keep-alive`. С 1.0.3 на аутентифицированные POST-вызовы прокси отвечает SSE-потоком **сразу**, и `: keep-alive` идут, пока GitHub ещё думает — долгие `push_files` больше не заканчиваются ошибкой `MCP connection is unavailable`.
3. **Настольные транспорты.** С 1.0.4 есть **stdio-мост** (`src/stdio.ts`): MCP-клиент запускает один процесс Node, без порта, релея и правила firewall — самый надёжный способ на ПК с VS Code Roo Code, Claude Desktop, Cursor, Windsurf или Continue. Streamable HTTP (`POST /mcp`) остаётся для Chatbox, телефонов и Worker.
4. **`contents API returned malformed Git blob SHA` при чтении** (issue #4066). Опциональное проверяемое восстановление через read-only REST со сверкой SHA-256 Git-блоба; большие файлы возвращают `ResourceLink` вместо дублирования тела в `structuredContent`.
5. **Совместимость с Chatbox и современным протоколом.** `normalize` заполняет заголовки, которые Chatbox не отправляет; `POUNCE_PROTOCOL_VERSION=2025-11-25` фиксирует legacy-протокол; опциональные `POUNCE_LEGACY_DISCOVER=1` и `POUNCE_AGGREGATE_TOOLS=1` обрабатывают `server/discover` и пагинацию `tools/list`.
6. **Развёртывание.** Локальный loopback HTTP/stdio, Cloudflare Workers, Docker, Tailscale Serve, Cloudflare Tunnel, обратные прокси и контейнерные хостинги. См. [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

Автономный инструмент: ноль runtime-зависимостей, без SDK, сборщиков и других проектов.

```mermaid
flowchart LR
  C["MCP-клиент<br/>Roo Code · Claude Desktop · Chatbox"] -->|stdio JSON-RPC| S["src/stdio.ts"]
  C -->|Streamable HTTP POST /mcp| L["src/local.ts<br/>loopback или Docker"]
  C -->|HTTPS| W["Cloudflare Worker<br/>src/index.ts"]
  S --> P["createProxy<br/>src/proxy.ts"]
  L --> P
  W --> P
  P -->|HTTPS + PAT| G["api.githubcopilot.com/mcp/"]
  P -.->|опциональное восстановление SHA-256| R["api.github.com REST"]
```

```mermaid
sequenceDiagram
  participant C as MCP-клиент
  participant P as Niron-Pounce
  participant G as GitHub MCP
  participant R as GitHub REST (опционально)
  C->>P: POST /mcp (JSON-RPC, Bearer PAT)
  P->>P: проверка тела, нормализация Mcp-Param-*, pin/auto protocol
  alt долгий вызов с Accept: text/event-stream
    P-->>C: 200 text/event-stream + : keep-alive
  end
  P->>G: POST /mcp/ (заголовки и тело)
  G-->>P: JSON или SSE
  alt ошибка malformed Git blob SHA (опционально)
    P->>R: GET commit -> tree -> blob (read-only)
    R-->>P: проверенные байты или метаданные
    P-->>C: проверенный результат или ResourceLink
  else обычный ответ
    P-->>C: проброшенный JSON или SSE
  end
```

```mermaid
flowchart TD
  A[Запрос клиента] --> B{params._meta protocolVersion?}
  B -->|да| C[использовать значение из _meta]
  B -->|нет| D{MCP-Protocol-Version header?}
  D -->|да| E[использовать header]
  D -->|нет| F[legacy / по умолчанию]
  C --> G{"protocol >= 2026-07-28?"}
  E --> G
  G -->|да| H[modern: structuredContent, порог ResourceLink 512 КиБ]
  G -->|нет| I[legacy: только content, порог ResourceLink 1 МиБ]
```

**Статус: 1.0.8** — прокси проверен end-to-end через Cloudflare Worker с реальным MCP-клиентом (initialize, tools/list, листинги, проверенное чтение файлов, keep-alive во время долгих вызовов). 1.0.8 добавляет тела запросов до 5 МиБ, таймаут заголовков 300 с по умолчанию, `ResourceLink` для больших файлов, поддержку host/trust-proxy, Docker, CI на Node 22/24/26, флаги совместимости Chatbox и опциональную обработку auth/GET; локальные тесты, typecheck, сборка Worker, workerd-интеграция и Docker smoke проходят.

## Быстрая проверка (30 секунд)

### Локальный stdio (рекомендуется на ПК)

1. Установите Node.js 24 LTS (минимум 22.18; Node 26 LTS тоже поддерживается).
2. Укажите клиенту мост — VS Code Roo Code, `mcp_settings.json`:

```json
{
  "mcpServers": {
    "pounce": {
      "command": "node",
      "args": ["C:/Users/you/Niron-Pounce/src/stdio.ts"],
      "env": {"POUNCE_TOKEN": "github_pat_...", "POUNCE_HEADER_TIMEOUT_MS": "300000"}
    }
  }
}
```

3. Больше ничего запускать не нужно. JSON для Roo Code, Claude Desktop, Chatbox и HTTP-режима — в [docs/CLIENTS.md](docs/CLIENTS.md).

### Локальный HTTP (Chatbox, удалённые клиенты)

1. `start.bat` в Windows, `sh start.sh` в Linux/macOS или `npm start`.
2. Адрес: `http://127.0.0.1:8787/mcp` (только loopback), заголовок клиента `Authorization: Bearer <PAT>`.
3. `curl -s "http://127.0.0.1:8787/health?format=json"` показывает версию и действующие флаги.

### Docker

```bash
docker build -t niron-pounce:1.0.8 .
docker run --rm -p 127.0.0.1:8787:8787 \
  -e POUNCE_HOST=0.0.0.0 \
  -e POUNCE_ALLOWED_HOSTS=127.0.0.1:8787,localhost:8787 \
  -e POUNCE_TOKEN=github_pat_... \
  niron-pounce:1.0.8
```

Для stdio: `docker run -i --rm --init -e POUNCE_TOKEN=... niron-pounce:1.0.8 --stdio`. См. [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) про Tailscale Serve, Cloudflare Tunnel, обратные прокси и PaaS.

### Cloudflare Workers

```bash
# Дашборд: Workers & Pages -> создать Worker -> подключить этот репозиторий
# Build command: npm ci
# Deploy command: npm run deploy

# Или локально:
npm ci
npx wrangler login
npm run deploy
```

### Проверка

```bash
curl -s -i https://<ваш-воркер>/health | head -n 8   # 200 ok + x-pounce-version: 1.0.8
curl -s -o /dev/null -w '%{http_code}\n' https://<ваш-воркер>/mcp   # 401 без токена
```

## Что чинит

| Симптом | Причина | Что делает Pounce |
|---|---|---|
| `MCP connection is unavailable` на ПК, клиент не стартует или не переподключается | лишний хоп (релей, порт, firewall, спящее idle-соединение) | 1.0.4: stdio-мост — клиент сам запускает прокси, терять нечего |
| Инструменты репозитория ведут себя странно из клиентов без заголовков маршрутизации | нет `Mcp-Param-owner` / `Mcp-Param-repo` | подставляет их из проверенных аргументов `owner`/`repo` (`POUNCE_NORMALIZE=0` отключает); остальные `Mcp-Param-*` пробрасываются |
| `MCP connection is unavailable` после паузы | нет keep-alive через прокси/клиенты | комментарии `: keep-alive` между полными событиями (по умолчанию 15 с) |
| `MCP connection is unavailable` внутри долгого вызова (большой `push_files`) | upstream работает 10–60+ с до первого байта, клиент не дожидается | **1.0.3:** SSE-поток с keep-alive начинается сразу для аутентифицированных вызовов, ответ upstream вливается в него; **1.0.8:** таймаут заголовков 300 с и лимит тела 5 МиБ по умолчанию |
| Нестабильная сеть, случайный reset между вами и endpoint | одна ошибка соединения роняет вызов | `retries` (1.0.4) повторяет только **read-only** JSON-RPC методы (`initialize`, `tools/list`, ...); записи никогда не повторяются |
| Сессия умирает после того, как клиент отправляет версию протокола, которую upstream отвергает | passthrough `mcp-protocol-version` | `protocolVersion` фиксирует версию для upstream; `autoProtocol` запоминает версию upstream и понижает последующие запросы |
| `contents API returned malformed Git blob SHA "..."` при чтении | upstream путает SHA-256 blob id с SHA-1 (issue #4066) | опциональное проверяемое восстановление: pinned commit -> tree -> blob, сверка SHA-256 Git-блоба, официальный формат ответа; большие файлы возвращают `ResourceLink`; записи никогда не идут через REST |
| Chatbox `header mismatch: missing Mcp-Param-owner` / `server/discover` 400 | Chatbox Auto mode запрашивает 2026-07-28, а GitHub согласует 2025-11-25 и требует `Mcp-Param-*` | `normalize` заполняет заголовки; `POUNCE_PROTOCOL_VERSION=2025-11-25` фиксирует legacy; опциональные `POUNCE_LEGACY_DISCOVER=1` и `POUNCE_AGGREGATE_TOOLS=1` |
| `invalid Host header` за обратным прокси / Tailscale / Docker | локальный сервер принимал только loopback Host | `POUNCE_HOST`, `POUNCE_ALLOWED_HOSTS`, `POUNCE_TRUST_PROXY` (loopback остаётся по умолчанию) |
| Большой `get_file_contents` ломает 1 MiB SSE-клиенты | современный протокол дублирует тело в `structuredContent` | большие файлы возвращают `ResourceLink`; тело не дублируется в `structuredContent` |
| Worker 500 / 1101 без объяснения | необработанные исключения, правила 204/304, гонки reader'ов | наружу ничего не вылетает: JSON 500 с `x-pounce-error: config` или `internal` и редактированный `console.error`; ответы без тела; безопасное освобождение потока |
| Кривая переменная `POUNCE_*` ломает все запросы | `wrangler deploy` удаляет plaintext-переменные из дашборда | переменные живут в `wrangler.toml [vars]`; ошибка конфига называет переменную |
| Fallback молча не работает | — | `POUNCE_DIAG` (по умолчанию: флаг fallback) добавляет `[pounce:fallback:<reason>]` — `ineligible`, `shape`, `content-shape`, `pattern`, `rest:<status>` |

## Честные ограничения

- PAT по-прежнему нужен и по-прежнему живёт в MCP-клиенте (или в `pounce.config.json` / файле токена), а не в коде прокси.
- Keep-alive держит соединение клиента; он не ускоряет upstream, не снимает secondary rate limits GitHub и не исправляет клиентский таймаут, настроенный меньше времени работы upstream.
- Pounce — прокси, а не замена официальному GitHub MCP и не граница безопасности: работает с вашим токеном и вашими квотами.
- Восстановление SHA-256 — read-only, опционально, для обычных файлов; файлы ниже 512 КиБ на современном протоколе (1 МиБ на legacy) возвращаются inline, файлы от порога возвращают `ResourceLink`; симлинки, сабмодули, ошибки доступа и несовпадение хеша возвращают исходную ошибку.
- Ранний SSE применяется к аутентифицированным вызовам, которые не являются путём восстановления SHA-256 и не повторяются; ответы `initialize` проходят без изменений.
- Повторы применяются только к read-only JSON-RPC методам и только при `retries` > 0; вызовы инструментов, которые пишут, отправляются ровно один раз.
- `POUNCE_STREAM_BODIES=1` потоково передаёт POST-тела с объявленным `Content-Length` больше 1 МиБ без разбора, поэтому нормализация заголовков и поиск кандидатов SHA-256 для таких запросов пропускаются; лимит тела при этом соблюдается.
- `POUNCE_LEGACY_DISCOVER=1`, `POUNCE_AGGREGATE_TOOLS=1`, `POUNCE_AUTO_PROTOCOL=1`, `POUNCE_AUTH_401=1` и `POUNCE_GET_TIMEOUT_MS` — опциональные переключатели совместимости.
- Stdio-режим обрабатывает одну JSON-RPC строку за строку и возвращает ответы строками; серверные потоки (`GET /mcp` SSE) через stdio не реализованы.
- OAuth discovery, legacy SSE с двумя эндпоинтами и офлайн-доступ не поддерживаются.
- Docker stdio может оставлять orphan-контейнеры при падении клиента; используйте `--init` и предпочитайте HTTP-режим для долгих сессий.
- Отложено на будущие версии: standalone binary spike (Bun/Deno compile или Node SEA) и возможный переход на Go/Rust. См. [docs/ROADMAP.md](docs/ROADMAP.md).

## Настройки

Все параметры опциональны и могут жить в JSON-файле: `pounce.config.json` в каталоге проекта, `~/.pounce/config.json` или путь в `POUNCE_CONFIG`. Переменные окружения переопределяют файл. Начните с `pounce.config.example.json`; схема: [docs/pounce.config.schema.json](docs/pounce.config.schema.json). `wrangler.toml` содержит `POUNCE_SHA256_FALLBACK = "1"` и `POUNCE_HEADER_TIMEOUT_MS = "300000"`. Полная таблица: [docs/SETUP.md](docs/SETUP.md).

## Безопасность

См. [SECURITY.md](SECURITY.md). Токены и тела запросов не пишутся в логи и хранилище; строки логов проходят редакцию; ответы с `Cache-Control: no-store`; связь только с фиксированным upstream и опциональными read-only REST-путями; редиректы не следуются. Observability включена в `wrangler.toml`, чтобы оператор видел вызовы и ошибки. Бинарники не поставляются; если политика требует проверки VirusTotal, просканируйте URL репозитория или архив релиза на VirusTotal.

## Разработка

```bash
npm test              # node:test, зависимости не нужны
npm run typecheck
npm run build         # wrangler dry-run bundle
npm run test:worker   # mocked GitHub через workerd (miniflare), после build
npm run bench
```

История проверок: [docs/VALIDATION.md](docs/VALIDATION.md) · Заметки релизов: [docs/RELEASE_NOTES.md](docs/RELEASE_NOTES.md) · Клиенты: [docs/CLIENTS.md](docs/CLIENTS.md) · Развёртывание: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) · Изменения: [CHANGELOG.md](CHANGELOG.md) · Лицензия: [0BSD](LICENSE).
