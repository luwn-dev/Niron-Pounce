# Setup / Настройка

Quick start: [English](../README.md) · [Русский](../README.ru.md).

All settings are optional. Set local environment variables before starting the process or configure Worker runtime variables under Settings → Variables & Secrets. Do not store a GitHub PAT here; it belongs to the MCP client.

Все параметры необязательны. Задавай их в окружении перед запуском либо в настройках Worker (Settings → Variables & Secrets). GitHub PAT хранится в настройках MCP-клиента, а не прокси.

| Variable | Default | Description / Описание |
|---|---|---|
| POUNCE_PORT | 8787 | Local port only / Локальный порт (1–65535) |
| POUNCE_HEARTBEAT_MS | 15000 | SSE idle interval, 0 disables / Интервал heartbeat, 0 отключает (0–120000) |
| POUNCE_MAX_BODY_BYTES | 1048576 | POST body size / Лимит тела POST (1024–16777216) |
| POUNCE_HEADER_TIMEOUT_MS | 60000 | Upstream response headers timeout / Ожидание заголовков upstream (1000–300000) |
| POUNCE_NORMALIZE | 1 | 0 disables routing header correction / 0 отключает коррекцию |
| POUNCE_SHA256_FALLBACK | 0 | 1 enables verified read-only SHA-256 REST fallback, self-hosted opt-in only / 1 включает резервное чтение с проверкой SHA-256 |
| POUNCE_ALLOWED_ORIGIN | unset | One exact HTTP(S) browser origin, without path or trailing slash / Один точный браузерный origin, без пути и завершающего слеша |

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

For SHA-256 compatibility, set `POUNCE_SHA256_FALLBACK=1` in Worker runtime variables and redeploy. On Windows CMD: `set POUNCE_SHA256_FALLBACK=1` then `start.bat`. On PowerShell: `$env:POUNCE_SHA256_FALLBACK="1"` then `.\start.bat`. On Linux/macOS: `POUNCE_SHA256_FALLBACK=1 sh start.sh`. See README for security scope.
