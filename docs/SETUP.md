# Setup

All settings are optional. They can come from a JSON file (`pounce.config.json`), from environment variables, or from Worker variables under `wrangler.toml` `[vars]` / Settings -> Variables & Secrets. Precedence: **environment > file > defaults**.

## Config file (local Node only)

Search order: `POUNCE_CONFIG` (explicit path), `./pounce.config.json`, `~/.pounce/config.json` (`%USERPROFILE%\.pounce\config.json` on Windows). Copy `pounce.config.example.json` and edit. Unknown keys are rejected; boolean keys use JSON `true`/`false`; strings and numbers are converted to the matching `POUNCE_*` variable; `allowedHosts` is an array of strings.

```json
{
  "port": 8787,
  "stdio": false,
  "host": "127.0.0.1",
  "tokenFile": "~/.pounce/token",
  "heartbeatMs": 15000,
  "headerTimeoutMs": 300000,
  "maxBodyBytes": 5242880,
  "retries": 1
}
```

Schema: `docs/pounce.config.schema.json`. Client recipes: `docs/CLIENTS.md`. Deployment recipes: `docs/DEPLOYMENT.md`.

## Variables

| Variable | Default | Description |
|---|---|---|
| POUNCE_PORT | 8787 | Local HTTP port only (1-65535); ignored in stdio mode |
| POUNCE_HOST | 127.0.0.1 | Local HTTP listen address; use `0.0.0.0` only in a container or behind a trusted proxy |
| POUNCE_TOKEN | unset | GitHub PAT for the stdio bridge; `GITHUB_TOKEN`/`GH_TOKEN` are fallbacks |
| POUNCE_TOKEN_FILE | unset | File containing the PAT (`~` expanded), used when POUNCE_TOKEN is empty |
| POUNCE_URL | unset | stdio mode: forward to this HTTP endpoint instead of the in-process proxy |
| POUNCE_STDIO | 0 | `1` makes `src/local.ts` behave like `src/stdio.ts` |
| POUNCE_HEARTBEAT_MS | 15000 | SSE idle interval, 0 disables (0-120000) |
| POUNCE_MAX_BODY_BYTES | 5242880 | POST body limit (1024-16777216); 5 MiB matches the upstream default |
| POUNCE_HEADER_TIMEOUT_MS | 300000 | Upstream response headers timeout (1000-300000) |
| POUNCE_NORMALIZE | 1 | 0 disables routing header correction |
| POUNCE_SHA256_FALLBACK | 0 | 1 enables the verified read-only SHA-256 REST fallback |
| POUNCE_DIAG | = SHA-256 fallback | 1 appends `[pounce:fallback:<reason>]` to an unrepaired error, 0 silences |
| POUNCE_ALLOWED_ORIGIN | unset | One exact HTTP(S) browser origin, without path; a trailing slash is tolerated and normalized |
| POUNCE_ALLOWED_HOSTS | unset | Comma-separated Host allowlist for reverse proxies, Tailscale Serve and Docker (e.g. `proxy.example,localhost:8787`) |
| POUNCE_TRUST_PROXY | 0 | 1 trusts `X-Forwarded-Host` from a reverse proxy; only enable behind a trusted proxy |
| POUNCE_UPSTREAM | GitHub MCP | Override the upstream endpoint (HTTP(S) URL, no fragment) |
| POUNCE_PROTOCOL_VERSION | unset | Pin the `mcp-protocol-version` header and `_meta` value sent upstream (`YYYY-MM-DD`) |
| POUNCE_RETRIES | 0 | Retries (0-5) for read-only JSON-RPC methods after a connection error; writes are never retried |
| POUNCE_LEGACY_DISCOVER | 0 | 1 answers `server/discover` with a clean JSON-RPC `-32601` so legacy clients fall back to `initialize` |
| POUNCE_AGGREGATE_TOOLS | 0 | 1 follows `tools/list` `nextCursor` pages and returns one merged list (JSON responses) |
| POUNCE_AUTO_PROTOCOL | 0 | 1 remembers the upstream `MCP-Protocol-Version` and downgrades later requests to it |
| POUNCE_AUTH_401 | 0 | 1 maps explicit upstream `401`/`Bad credentials` tool errors to HTTP 401 with `WWW-Authenticate: Bearer` |
| POUNCE_GET_TIMEOUT_MS | 0 | 0 disables; otherwise GET requests time out after this many ms and return 405 instead of hanging |
| POUNCE_STREAM_BODIES | 0 | 1 streams POST bodies with a declared `Content-Length` over 1 MiB without parsing them (skips normalization and SHA-256 candidate detection for those requests); the body limit is still enforced |

Boolean variables accept only `0` and `1`; surrounding whitespace is ignored and an empty value counts as unset. An invalid value stops the process (local) or returns HTTP 500 with `x-pounce-error: config` and names the variable in the message (Worker).

> Worker note: `wrangler deploy` rebuilds the Worker's bindings from configuration and removes plaintext variables created in the dashboard. Declare them in `wrangler.toml` under `[vars]` (secrets survive deploys, text variables do not). This repository ships `POUNCE_SHA256_FALLBACK = "1"` and `POUNCE_HEADER_TIMEOUT_MS = "300000"` there.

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

HTTP mode command line (`src/local.ts`):

```sh
node src/local.ts --port 8787 --host 127.0.0.1 --config ./pounce.config.json
node src/local.ts --stdio          # same as node src/stdio.ts
node src/local.ts --help
```

## Acceptance

1. `GET /health` -> 200, body `ok`. `GET /health?format=json` -> 200, JSON with the effective configuration. No token needed.
2. `GET /mcp` without `Authorization` -> 401.
3. Stdio: `printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}' | POUNCE_TOKEN=... node src/stdio.ts` prints one JSON-RPC line.
4. Configure the client with its own limited PAT, initialize, list tools, read a README in an authorized repository.
5. Compare a long call and a repository-specific read against a direct connection, with and without normalization.
6. For a write smoke test, only use a disposable repository and a narrowly scoped PAT.

Never expose the loopback HTTP server to the Internet or send a PAT over plaintext LAN HTTP. For mobile use, prefer your own HTTPS Worker, Tailscale Serve or Cloudflare Tunnel + Access; a phone's localhost is not your PC. Do not publish a PAT, private responses or session IDs.

For automatic deployment there is a manual `Deploy Worker` workflow: configure the repository secrets `CLOUDFLARE_API_TOKEN` (Worker deploy permission) and `CLOUDFLARE_ACCOUNT_ID`, then run the workflow. Those belong to Cloudflare, not to the GitHub PAT.

## SHA-256 compatibility (issue #4066)

Keep `POUNCE_SHA256_FALLBACK = "1"` in `wrangler.toml` `[vars]`; for local runs use `POUNCE_SHA256_FALLBACK=1 sh start.sh`, `set POUNCE_SHA256_FALLBACK=1` before `start.bat`, or `$env:POUNCE_SHA256_FALLBACK="1"` in PowerShell.

If a read still fails, the error text ends with `[pounce:fallback:<reason>]`:

| Reason | Meaning |
|---|---|
| `ineligible` | the request was not a repairable `get_file_contents` call (wrong tool, lockdown header, path/name validation failed) |
| `shape`, `content-shape` | the JSON-RPC error shape from upstream was unexpected |
| `pattern` | the error text no longer matches the known upstream message |
| `rest:<status>` | the REST lookup was rejected or failed (401/403/404, timeout, size limit) |

The recovery is read-only, uses the same PAT, checks commit -> tree -> blob membership and the Git blob SHA-256, refuses symlinks/submodules, follows no redirects, and returns the original error unchanged on any mismatch. Files below 512 KiB on modern protocol (1 MiB on legacy) are returned inline; files at or above the threshold return a `ResourceLink` with the Contents API download URL and size, so the body is not duplicated in `structuredContent`.

## SHA-256 writes

Upstream `create_or_update_file` compares the supplied blob SHA against current repository metadata. It expects the 64-character blob id returned when reading the file - not the commit SHA, not an ETag, not a hash of the plain file bytes and not a truncated SHA.

1. Read the file with `get_file_contents` on the exact branch (use `ref: refs/heads/BRANCH`). For an immutable commit read use `sha` instead of a 64-digit `ref`.
2. Pass the file's whole current 64-character blob SHA in `create_or_update_file.sha`, with the same path and branch. Send plain text content, not base64. New files omit SHA.
3. On 409 or a stale SHA, re-read the file and reconcile your intended changes; never blindly overwrite or automatically repeat.
4. `push_files` uses the Git Data API and a non-force ref update; it has no per-file expected-SHA safeguard. Do not use it to bypass conflicts, branch protection, symlink warnings or permissions.
5. On 401/403 or an ambiguous network/5xx outcome, stop, inspect permissions and check whether the intended commit landed. Pounce never retries or reroutes writes.
