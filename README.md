# Niron-Pounce

**Drop-in proxy for the official GitHub MCP endpoint.** Fixes the failures real MCP clients hit and adds a verified read recovery:

1. **Routing headers.** Clients that send `owner`/`repo` only inside the JSON-RPC arguments get `Mcp-Param-owner` / `Mcp-Param-repo` filled in from the validated arguments.
2. **Idle and slow calls.** `: keep-alive` comments are sent between complete SSE events, and since 1.0.3 the proxy answers authenticated POST calls with an SSE stream **immediately** — keep-alive comments flow while upstream is still working, so long `push_files` calls no longer end in `MCP connection is unavailable`.
3. **Desktop transports.** Since 1.0.4 there is a **stdio bridge** (`src/stdio.ts`): the MCP client spawns one Node process, no port, no relay, no firewall rule — the most reliable way to run it on a PC with VS Code Roo Code, Claude Desktop, Cursor, Windsurf or Continue. Streamable HTTP (`POST /mcp`) stays for Chatbox, phones and the Worker.
4. **`contents API returned malformed Git blob SHA` on reads** (GitHub MCP issue #4066). An opt-in, cryptographically verified recovery re-reads the file through read-only REST and checks the Git blob SHA-256 against the reported value.

Standalone and self-hosted: zero runtime dependencies, no SDK, no build toolchain, nothing from any other project required.

`MCP client -> Niron-Pounce -> api.githubcopilot.com/mcp/`

**Status: 1.0.4** — verified end to end through a Cloudflare Worker with a real MCP client: initialize, tools/list, directory listings, verified file reads, and sustained keep-alive during long tool calls. 1.0.4 adds the stdio transport and `pounce.config.json`.

## Quick check (30 seconds)

### Local stdio (recommended on a desktop)

1. Install Node.js 24 LTS (minimum 22.18).
2. Point the client at the bridge — VS Code Roo Code, `mcp_settings.json`:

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

3. Nothing else to start. Per-client JSON for Roo Code, Claude Desktop, Chatbox and the HTTP mode is in [docs/CLIENTS.md](docs/CLIENTS.md).

### Local HTTP (Chatbox, remote clients)

1. `start.bat` on Windows, `sh start.sh` on Linux/macOS, or `npm start`.
2. Endpoint: `http://127.0.0.1:8787/mcp` (loopback only), client header `Authorization: Bearer <PAT>`.
3. `curl -s "http://127.0.0.1:8787/health?format=json"` shows the version and effective flags.

### Cloudflare Workers

Workers & Pages -> create a Worker -> connect this repository -> build `npm ci`, deploy `npm run deploy`. Or locally: `npm ci`, `npx wrangler login`, `npm run deploy`.

### Smoke checks

```sh
curl -s -i https://<your-worker>/health | head -n 8          # 200 ok + x-pounce-version: 1.0.4 etc.
curl -s -o /dev/null -w '%{http_code}\n' https://<your-worker>/mcp   # 401 without a token
```

## What it fixes

| Symptom | Cause | What Pounce does |
|---|---|---|
| `MCP connection is unavailable` on a PC, client cannot start or reconnect | extra hop (relay, port, firewall, sleeping idle connection) | 1.0.4: stdio bridge — the client spawns the proxy itself, there is no connection to lose |
| Repo tools misbehave from clients without routing headers | `Mcp-Param-owner` / `Mcp-Param-repo` missing | fills them from validated `owner`/`repo` arguments (`POUNCE_NORMALIZE=0` disables) |
| `MCP connection is unavailable` after an idle pause | no keep-alive through proxies/clients | `: keep-alive` comments between complete events (default 15 s) |
| `MCP connection is unavailable` during a long tool call (large `push_files`) | upstream works for 10-60+ s before its first byte; the client times out waiting | **1.0.3:** an SSE stream with keep-alive comments starts immediately for authenticated calls, upstream SSE/JSON is forwarded into it; `POUNCE_HEADER_TIMEOUT_MS` raised to 300 s in `wrangler.toml` |
| Flaky link, transient reset between you and the endpoint | single connection error drops the call | `retries` (1.0.4) repeats **read-only** JSON-RPC methods (`initialize`, `tools/list`, ...) only; writes are never repeated |
| Session dies after the client sends a protocol version upstream rejects | `mcp-protocol-version` passthrough | `protocolVersion` pins the version sent upstream |
| `contents API returned malformed Git blob SHA "..."` on read | upstream mixes SHA-256 blob ids with SHA-1 handling (issue #4066) | opt-in verified recovery: pinned commit -> tree -> blob, Git blob SHA-256 compared, official answer format; writes never use REST |
| Worker 500 / 1101 with no explanation | uncaught exceptions, 204/304 body rules, reader races | nothing escapes `fetch`: JSON 500 with `x-pounce-error: config|internal` and a redacted `console.error` line; null-body replies; exception-safe stream release |
| Bad `POUNCE_*` binding breaks every request | `wrangler deploy` drops dashboard plaintext variables | variables live in `wrangler.toml [vars]`; config errors name the variable |
| Fallback silently not applied | — | `POUNCE_DIAG` (default: fallback flag) appends `[pounce:fallback:<reason>]` — `ineligible`, `shape`, `content-shape`, `pattern`, `rest:<status>` |

## Honest limits

- A GitHub PAT is still required and still belongs in the MCP client (or in `pounce.config.json` / a token file), not in the proxy code.
- Keep-alive keeps the client connection open; it cannot make upstream faster, cannot prevent GitHub secondary rate limits, and cannot fix a client-side timeout configured shorter than the upstream work.
- Pounce is a proxy, not a replacement for the official GitHub MCP server and not a security boundary: it runs with your token and your account's quotas.
- The SHA-256 recovery is read-only, opt-in, for regular files below 1 MiB with up to 16 path segments; symlinks, submodules, permission errors and hash mismatches return the original error.
- Early SSE applies to authenticated calls (`mcp-session-id` present) that are not the SHA-256 repair path and are not retried; `initialize` responses are forwarded unchanged.
- Retries apply to read-only JSON-RPC methods only and only when `retries` > 0; tool calls that write are sent exactly once.
- Stdio mode handles one JSON-RPC line per line and forwards replies as lines; server-initiated streams (`GET /mcp` SSE) are not implemented over stdio.
- OAuth discovery, legacy dual-endpoint SSE and offline GitHub access are unsupported.

## Configuration

All settings are optional and can live in a JSON file: `pounce.config.json` in the project directory, `~/.pounce/config.json`, or the path in `POUNCE_CONFIG`. Environment variables override the file. Start from `pounce.config.example.json`; schema: [docs/pounce.config.schema.json](docs/pounce.config.schema.json). `wrangler.toml` ships `POUNCE_SHA256_FALLBACK = "1"` and `POUNCE_HEADER_TIMEOUT_MS = "300000"`. Full table: [docs/SETUP.md](docs/SETUP.md).

## Security

See [SECURITY.md](SECURITY.md). No token or request body is written to logs or storage; log lines pass through a redaction filter; responses are `Cache-Control: no-store`; only the fixed upstream and the opt-in read-only REST paths are contacted; redirects are never followed. Observability is enabled in `wrangler.toml` so the operator can see invocations and errors.

## Develop

```sh
npm test              # node:test suite, no dependencies required
npm run typecheck
npm run build         # wrangler dry-run bundle
npm run test:worker   # mocked GitHub through workerd (miniflare)
npm run bench
```

Validation history: [docs/VALIDATION.md](docs/VALIDATION.md) · Release notes: [docs/RELEASE_NOTES.md](docs/RELEASE_NOTES.md) · Clients: [docs/CLIENTS.md](docs/CLIENTS.md) · Changes: [CHANGELOG.md](CHANGELOG.md) · License: [0BSD](LICENSE).
