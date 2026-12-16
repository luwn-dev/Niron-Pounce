# Setup

All settings are optional. Set local environment variables before starting the process, or declare Worker variables under `wrangler.toml` `[vars]` / Settings → Variables & Secrets. Do not store a GitHub PAT here; it belongs to the MCP client.

> Worker note: `wrangler deploy` rebuilds the Worker's bindings from configuration and removes plaintext variables created in the dashboard. Declare them in `wrangler.toml` under `[vars]` (secrets survive deploys, text variables do not). This repository ships `POUNCE_SHA256_FALLBACK = "1"` there.

| Variable | Default | Description |
|---|---|---|
| POUNCE_PORT | 8787 | Local port only (1–65535) |
| POUNCE_HEARTBEAT_MS | 15000 | SSE idle interval, 0 disables (0–120000) |
| POUNCE_MAX_BODY_BYTES | 1048576 | POST body limit (1024–16777216) |
| POUNCE_HEADER_TIMEOUT_MS | 60000 | Upstream response headers timeout (1000–300000) |
| POUNCE_NORMALIZE | 1 | 0 disables routing header correction |
| POUNCE_SHA256_FALLBACK | 0 | 1 enables the verified read-only SHA-256 REST fallback |
| POUNCE_DIAG | = SHA-256 fallback | 1 appends `[pounce:fallback:<reason>]` to an unrepaired error, 0 silences |
| POUNCE_ALLOWED_ORIGIN | unset | One exact HTTP(S) browser origin, without path; a trailing slash is tolerated and normalized |

Boolean variables accept only `0` and `1`; surrounding whitespace is ignored and an empty value counts as unset. An invalid value stops the process (local) or returns HTTP 500 with `x-pounce-error: config` and names the variable in the message (Worker).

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

## Acceptance

1. `GET /health` → 200, body `ok`. No token needed.
2. `GET /mcp` without `Authorization` → 401.
3. Configure the client with its own limited PAT, initialize, list tools, read a README in an authorized repository.
4. Compare a long call and a repository-specific read against a direct connection, with and without normalization.
5. For a write smoke test, only use a disposable repository and a narrowly scoped PAT.

Never expose the loopback HTTP server to the Internet or send a PAT over plaintext LAN HTTP. For mobile use, prefer your own HTTPS Worker; a phone's localhost is not your PC. Do not publish a PAT, private responses or session IDs.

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

The recovery is read-only, uses the same PAT, checks commit → tree → blob membership and the Git blob SHA-256, refuses symlinks/submodules, follows no redirects, and returns the original error unchanged on any mismatch.

## SHA-256 writes

Upstream `create_or_update_file` compares the supplied blob SHA against current repository metadata. It expects the 64-character blob id returned when reading the file — not the commit SHA, not an ETag, not a hash of the plain file bytes and not a truncated SHA.

1. Read the file with `get_file_contents` on the exact branch (use `ref: refs/heads/BRANCH`). For an immutable commit read use `sha` instead of a 64-digit `ref`.
2. Pass the file's whole current 64-character blob SHA in `create_or_update_file.sha`, with the same path and branch. Send plain text content, not base64. New files omit SHA.
3. On 409 or a stale SHA, re-read the file and reconcile your intended changes; never blindly overwrite or automatically repeat.
4. `push_files` uses the Git Data API and a non-force ref update; it has no per-file expected-SHA safeguard. Do not use it to bypass conflicts, branch protection, symlink warnings or permissions.
5. On 401/403 or an ambiguous network/5xx outcome, stop, inspect permissions and check whether the intended commit landed. Pounce never retries or reroutes writes.
