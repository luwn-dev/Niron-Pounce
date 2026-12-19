# Niron-Pounce — connecting MCP clients

Pounce speaks **Streamable HTTP** (`POST /mcp`) and, since 1.0.4, **stdio** through
`src/stdio.ts`. Stdio is the recommended mode on a desktop: no port, no firewall
rule, no relay in between — the client spawns one process and talks JSON-RPC to
it. HTTP is for clients that cannot spawn processes (Chatbox, phone, web) or for
the Cloudflare Worker.

## 1. Get a token

A fine-grained GitHub PAT with only the repositories and scopes you need
(`contents: read` for reads; add `contents: write` only if you also edit).

Put it in one of:

- `POUNCE_TOKEN` in the client's `env` block (simplest),
- `pounce.config.json` -> `"token"` (only if the file is not committed),
- a file referenced by `"tokenFile": "~/.pounce/token"` (recommended on a PC:
  one line, no token in config or client UI).

## 2. Stdio (VS Code + Roo Code, Claude Desktop, Cursor, Windsurf, Continue)

VS Code — Roo Code: **MCP Servers -> Edit JSON** (or `mcp_settings.json`) and add:

```json
{
  "mcpServers": {
    "pounce": {
      "command": "node",
      "args": ["C:/Users/you/Niron-Pounce/src/stdio.ts"],
      "env": {
        "POUNCE_TOKEN": "github_pat_...",
        "POUNCE_HEADER_TIMEOUT_MS": "300000"
      }
    }
  }
}
```

Claude Desktop (`claude_desktop_config.json`) — the same object, one level deeper
under `"mcpServers"`. Cursor/Windsurf/Continue use a similar `mcpServers` block.

Windows notes:

- Use forward slashes or doubled backslashes in the path.
- If `node` is not on the client's PATH, give the full path
(`C:/Program Files/nodejs/node.exe`). Node 24 LTS is recommended (minimum 22.18:
both run the TypeScript sources directly; Node 26 LTS is also supported).
- Nothing else to start: no `start.bat`, no port, no Windows Firewall prompt.

Alternative without editing client env: create `pounce.config.json` next to the
project (or `%USERPROFILE%\.pounce\config.json`):

```json
{ "tokenFile": "~/.pounce/token", "headerTimeoutMs": 300000, "retries": 1 }
```

## 3. Streamable HTTP (Chatbox, Roo Code with HTTP transport, remote)

```bash
# Windows CMD
set POUNCE_HEADER_TIMEOUT_MS=300000
start.bat

# Linux/macOS
POUNCE_HEADER_TIMEOUT_MS=300000 sh start.sh
```

Then in the client: transport **Streamable HTTP**, URL `http://127.0.0.1:8787/mcp`,
header `Authorization: Bearer <PAT>`. Roo Code entry for that mode:

```json
{
  "mcpServers": {
    "pounce": {
      "type": "streamable-http",
      "url": "http://127.0.0.1:8787/mcp",
      "headers": { "Authorization": "Bearer github_pat_..." }
    }
  }
}
```

Check it first:

```sh
curl -s "http://127.0.0.1:8787/health?format=json"
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8787/mcp   # 401 without a token
```

On the phone or laptop away from the PC use your own Worker URL
(`https://<worker>/mcp`), Tailscale Serve, or Cloudflare Tunnel + Access — see
[docs/DEPLOYMENT.md](DEPLOYMENT.md). If the client is stdio-only, point the
bridge at it: `POUNCE_URL=https://<worker>/mcp` in the stdio `env` (the bridge
then only handles JSON-RPC forwarding; tokens are not stored).

## 4. Chatbox

Chatbox Auto mode requests protocol `2026-07-28`, while the hosted GitHub MCP
endpoint negotiates `2025-11-25` and enforces `Mcp-Param-owner` / `Mcp-Param-repo`.
Chatbox does not send those headers in its Electron renderer, so repo-scoped
tools fail with `header mismatch: missing Mcp-Param-owner header`. Pounce fixes
the header mismatch with `normalize` (default on). For the most predictable
Chatbox setup:

```bash
# Windows CMD
set POUNCE_PROTOCOL_VERSION=2025-11-25
set POUNCE_LEGACY_DISCOVER=1
set POUNCE_AGGREGATE_TOOLS=1
set POUNCE_GET_TIMEOUT_MS=5000
start.bat

# Linux/macOS
POUNCE_PROTOCOL_VERSION=2025-11-25 \
POUNCE_LEGACY_DISCOVER=1 \
POUNCE_AGGREGATE_TOOLS=1 \
POUNCE_GET_TIMEOUT_MS=5000 \
sh start.sh
```

- `POUNCE_PROTOCOL_VERSION=2025-11-25` pins the legacy protocol and avoids
  modern-era `structuredContent` duplication.
- `POUNCE_LEGACY_DISCOVER=1` answers `server/discover` with a clean JSON-RPC
  `-32601` so Chatbox falls back to `initialize`.
- `POUNCE_AGGREGATE_TOOLS=1` merges `tools/list` pages for legacy clients.
- `POUNCE_GET_TIMEOUT_MS=5000` returns 405 instead of hanging when a server has
  no GET SSE stream.

Keep `normalize` enabled. If you use a reverse proxy, Tailscale Serve or Docker,
set `POUNCE_ALLOWED_HOSTS` (and `POUNCE_TRUST_PROXY=1` only behind a trusted
proxy).

## 5. Configuration reference

Precedence: **environment variables > config file > defaults**. The file is
`POUNCE_CONFIG`, else `./pounce.config.json`, else `~/.pounce/config.json`
(`%USERPROFILE%\.pounce\config.json` on Windows).

```json
{
  "port": 8787,
  "host": "127.0.0.1",
  "tokenFile": "~/.pounce/token",
  "heartbeatMs": 15000,
  "headerTimeoutMs": 300000,
  "maxBodyBytes": 5242880,
  "normalize": true,
  "sha256Fallback": true,
  "diagnose": false,
  "retries": 1,
  "protocolVersion": "2025-11-25",
  "allowedHosts": ["proxy.example"],
  "trustProxy": false,
  "legacyDiscover": false,
  "aggregateTools": false,
  "autoProtocol": false,
  "auth401": false,
  "getTimeoutMs": 0,
  "streamBodies": false,
  "url": "https://worker.example/mcp"
}
```

| Key | Variable | Default | Notes |
|---|---|---|---|
| `port` | `POUNCE_PORT` | 8787 | HTTP listener (loopback only by default) |
| `host` | `POUNCE_HOST` | 127.0.0.1 | HTTP listen address; `0.0.0.0` only in a container/trusted proxy |
| `token` | `POUNCE_TOKEN` | — | PAT; `GITHUB_TOKEN`/`GH_TOKEN` are fallbacks |
| `tokenFile` | `POUNCE_TOKEN_FILE` | — | file with the PAT, `~` expanded |
| `url` | `POUNCE_URL` | — | stdio mode only: forward to this HTTP endpoint instead of the in-process proxy |
| `heartbeatMs` | `POUNCE_HEARTBEAT_MS` | 15000 | SSE keep-alive interval, `0` disables |
| `headerTimeoutMs` | `POUNCE_HEADER_TIMEOUT_MS` | 300000 | upstream header timeout |
| `maxBodyBytes` | `POUNCE_MAX_BODY_BYTES` | 5242880 | POST body limit (5 MiB matches upstream) |
| `normalize` | `POUNCE_NORMALIZE` | true | fill `Mcp-Param-owner/repo` and `Mcp-Method`/`Mcp-Name` |
| `sha256Fallback` | `POUNCE_SHA256_FALLBACK` | false | verified read-only SHA-256 recovery |
| `diagnose` | `POUNCE_DIAG` | = fallback | append `[pounce:fallback:<reason>]` |
| `allowedOrigin` | `POUNCE_ALLOWED_ORIGIN` | unset | exact browser origin for CORS |
| `allowedHosts` | `POUNCE_ALLOWED_HOSTS` | unset | Host allowlist for reverse proxy/Tailscale/Docker |
| `trustProxy` | `POUNCE_TRUST_PROXY` | false | trust `X-Forwarded-Host` behind a trusted proxy |
| `upstream` | `POUNCE_UPSTREAM` | GitHub MCP | override the upstream endpoint |
| `protocolVersion` | `POUNCE_PROTOCOL_VERSION` | unset | pin `mcp-protocol-version` and `_meta` sent upstream |
| `retries` | `POUNCE_RETRIES` | 0 | retries for read-only methods only (`initialize`, `tools/list`, ...) |
| `legacyDiscover` | `POUNCE_LEGACY_DISCOVER` | false | answer `server/discover` with `-32601` |
| `aggregateTools` | `POUNCE_AGGREGATE_TOOLS` | false | merge `tools/list` pages |
| `autoProtocol` | `POUNCE_AUTO_PROTOCOL` | false | remember upstream protocol version and downgrade later requests |
| `auth401` | `POUNCE_AUTH_401` | false | map explicit upstream 401 tool errors to HTTP 401 |
| `getTimeoutMs` | `POUNCE_GET_TIMEOUT_MS` | 0 | GET timeout in ms; 0 disables; timeout returns 405 |
| `streamBodies` | `POUNCE_STREAM_BODIES` | false | stream POST bodies with a declared `Content-Length` over 1 MiB without parsing; the body limit is still enforced |
| `stdio` | `POUNCE_STDIO` | 0 | `1` = `src/local.ts` behaves like `src/stdio.ts` |

Boolean keys accept JSON `true`/`false`; in variables only `0` and `1`. Unknown
keys are rejected so a typo cannot be silently ignored.

## 6. When something still fails

| Symptom | What it usually is | Fix |
|---|---|---|
| Client says `MCP connection is unavailable` at start | the process never started (wrong `node` path, wrong file path) | run `node src/stdio.ts` in a terminal and feed it one line of JSON; fix the path in the client config |
| unavailable after ~30 s of silence | client-side timeout on a long tool call | `headerTimeoutMs` 300000 + keep-alive (HTTP mode); stdio mode has no idle proxy in between |
| unavailable only in the middle of long calls over a relay | TCP reset between you and the Worker | use stdio mode locally, or `retries: 1` for read-only methods |
| `401` | missing/invalid token, or token not allowed to the repo | check `POUNCE_TOKEN`, token scopes and `POUNCE_TOKEN_FILE` |
| `400` with a protocol message | the client sends a protocol version the upstream rejects | set `protocolVersion` (e.g. `2025-11-25` or `2025-06-18`) |
| `500` with `x-pounce-error: config` | a `POUNCE_*` value is invalid | the JSON body names the variable |
| tools fail with wrong repository | client does not send routing headers | keep `normalize: true` |
| `malformed Git blob SHA` on a read | upstream issue #4066 | `sha256Fallback: true` |
| `invalid Host header` behind proxy/Tailscale/Docker | Host is not loopback | set `allowedHosts` and/or `trustProxy` |
| Chatbox `missing Mcp-Param-owner` | Chatbox Auto mode omits headers | keep `normalize: true`; optionally pin `protocolVersion: "2025-11-25"` |

Diagnostics without a client:

```sh
curl -s http://127.0.0.1:8787/health?format=json
printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}' | POUNCE_TOKEN=... node src/stdio.ts
```
