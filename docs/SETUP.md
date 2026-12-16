# Setup / Настройка

Quick start: [English](../README.md) · [Русский](../README.ru.md).

All settings are optional. Set local environment variables before starting the process or configure Worker runtime variables under Settings → Variables & Secrets. Do not store a GitHub PAT here; it belongs to the MCP client.

> Worker note: `wrangler deploy` rebuilds the Worker's bindings from configuration and removes plaintext variables created in the dashboard. Declare them in `wrangler.toml` under `[vars]` (secrets survive deploys, text variables do not). This repository ships `POUNCE_SHA256_FALLBACK = "1"` there.
>
> Важно: `wrangler deploy` удаляет текстовые переменные, заданные в дашборде. Задавай их в `wrangler.toml` в секции `[vars]`; секреты переживают деплой, обычные переменные — нет.

Все параметры необязательны. Задавай их в окружении перед запуском либо в настройках Worker (Settings → Variables & Secrets). GitHub PAT хранится в настройках MCP-клиента, а не прокси.

| Variable | Default | Description / Описание |
|---|---|---|
| POUNCE_PORT | 8787 | Local port only / Локальный порт (1–65535) |
| POUNCE_HEARTBEAT_MS | 15000 | SSE idle interval, 0 disables / Интервал heartbeat, 0 отключает (0–120000) |
| POUNCE_MAX_BODY_BYTES | 1048576 | POST body size / Лимит тела POST (1024–16777216) |
| POUNCE_HEADER_TIMEOUT_MS | 60000 | Upstream response headers timeout / Ожидание заголовков upstream (1000–300000) |
| POUNCE_NORMALIZE | 1 | 0 disables routing header correction / 0 отключает коррекцию |
| POUNCE_SHA256_FALLBACK | 0 | 1 enables verified read-only SHA-256 REST fallback, self-hosted opt-in only / 1 включает резервное чтение с проверкой SHA-256 |
| POUNCE_DIAG | = SHA-256 fallback | 1 appends `[pounce:fallback:<reason>]` to an unrepaired error, 0 silences / 1 добавляет причину к тексту ошибки |
| POUNCE_ALLOWED_ORIGIN | unset | One exact HTTP(S) browser origin, without path or trailing slash (a trailing slash is tolerated and normalized) / Один точный браузерный origin, без пути; завершающий слеш допускается |

Boolean variables accept only `0` and `1`; surrounding whitespace is ignored and an empty value counts as unset.

Example (Windows CMD, the project directory):

```bat
set POUNCE_NORMALIZE=0
start.bat
```

Example (PowerShell):

```powershell
$env:POUNCE_NORMALIZE = "0"
.\start.bat
```

Example (Linux/macOS):

```sh
POUNCE_NORMALIZE=0 sh start.sh
```

## Acceptance / Приемка

1. GET /health → 200, ok. No token needed. / Проверка процесса, без токена.
2. GET /mcp without Authorization → 401. / Проверка обязательного Bearer.
3. Configure the client using its own limited PAT, initialize, list tools, read a README in an authorized repository. / Проверь подключение, список инструментов и чтение README.
4. Compare a long call and a repository-specific read with direct GitHub MCP, then with Pounce, both with and without normalization. / Сравни прямое подключение, прокси и отключенную нормализацию.
5. For a write smoke test, only use a disposable repository and a narrowly scoped PAT. / Проверяй запись только в тестовом репозитории с минимальными правами.

Never expose the loopback HTTP server to the Internet or send a PAT over plaintext LAN HTTP. For mobile use, prefer your own HTTPS Worker; a phone's localhost is not your PC. Do not publish a PAT, private responses or session IDs.

Для автоматического деплоя также есть ручной GitHub Actions workflow Deploy Worker: настрой секреты CLOUDFLARE_API_TOKEN (с правами на деплой Worker) и CLOUDFLARE_ACCOUNT_ID в своем репозитории, затем запусти workflow. Эти значения относятся к Cloudflare — не к GitHub PAT. / The manual Deploy Worker workflow uses those Cloudflare deployment secrets only.

Sources / Документация: [Cloudflare build configuration](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/), [GitHub MCP remote server](https://github.com/github/github-mcp-server/blob/main/docs/remote-server.md), [MCP Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports).

For SHA-256 compatibility, keep `POUNCE_SHA256_FALLBACK = "1"` in `wrangler.toml` `[vars]` (or in Worker runtime variables, remembering that `wrangler deploy` drops dashboard text variables). On Windows CMD: `set POUNCE_SHA256_FALLBACK=1` then `start.bat`. On PowerShell: `$env:POUNCE_SHA256_FALLBACK="1"` then `.\start.bat`. On Linux/macOS: `POUNCE_SHA256_FALLBACK=1 sh start.sh`. See README for security scope.

## SHA-256 writes

Upstream `create_or_update_file` compares the supplied blob SHA against current Contents API metadata. It accepts a SHA-256 blob ID as returned by the API; do not use the commit SHA, ETag, a truncated SHA or a SHA computed over plain file bytes. The opt-in read recovery returns the official-style SHA status and structured content for protocol 2026-07-28.

1. Read the file with `get_file_contents` on the exact branch (use `ref: refs/heads/BRANCH`). For an immutable commit read use `sha` instead of a 64-digit `ref` while upstream PR #4067 is pending.
2. Pass the file's whole current 64-character blob SHA in `create_or_update_file.sha`, with the same path and branch. Send plain text content, not base64. New files omit SHA.
3. For 409 or stale SHA, reread and reconcile your intended changes; never blindly overwrite or automatically repeat.
4. `push_files` uses the Git Data API and a non-force ref update; useful for grouped, reviewed changes on an isolated branch. It does not provide the per-file expected-SHA safeguard of `create_or_update_file`. Do not use it to bypass conflicts, branch protection, symlink warnings or permissions.
5. On 401/403 or ambiguous network/5xx outcome, stop and inspect permissions or check whether the intended commit landed. Pounce does not retry or reroute writes.

По-русски: перед обновлением читай файл именно из целевой ветки, передавай весь blob SHA (64 символа), а не SHA коммита, и обычный текст. При конфликте перечитай файл и согласуй изменения; не подставляй чужой или устаревший SHA. Для группы проверенных изменений можно использовать `push_files` в отдельной ветке, но он не заменяет проверку SHA каждого файла. При неоднозначном исходе проверь историю, прежде чем повторять запись.

References: [read bug #4066](https://github.com/github/github-mcp-server/issues/4066), [open upstream PR #4067](https://github.com/github/github-mcp-server/pull/4067), [historical write validation issue #2133 (fixed in #2134)](https://github.com/github/github-mcp-server/issues/2133), [GitHub Contents API](https://docs.github.com/en/rest/repos/contents#create-or-update-file-contents).
