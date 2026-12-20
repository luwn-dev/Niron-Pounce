# Niron-Pounce

[![CI](https://github.com/luwn-dev/Niron-Pounce/actions/workflows/ci.yml/badge.svg)](https://github.com/luwn-dev/Niron-Pounce/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/luwn-dev/Niron-Pounce)](https://github.com/luwn-dev/Niron-Pounce/releases)
[![License: 0BSD](https://img.shields.io/badge/license-0BSD-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-22.18%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![VirusTotal](https://img.shields.io/badge/VirusTotal-release%20archive%20report-394eff?logo=virustotal&logoColor=white)](https://www.virustotal.com/gui/file/80c0eb624961c030ec72a34c83ad513521565f6b73526241d9feff6d3b59c162)

**Drop-in proxy for the official GitHub MCP endpoint.** Fixes the failures real MCP clients hit and adds a verified read recovery:

1. **Routing headers.** Clients that send `owner`/`repo` only inside the JSON-RPC arguments get `Mcp-Param-owner` / `Mcp-Param-repo` filled in from the validated arguments; other `Mcp-Param-*` headers are forwarded.
2. **Idle and slow calls.** `: keep-alive` comments are sent between complete SSE events, and since 1.0.3 the proxy answers authenticated POST calls with an SSE stream **immediately** — keep-alive comments flow while upstream is still working, so long `push_files` calls no longer end in `MCP connection is unavailable`.
3. **Desktop transports.** Since 1.0.4 there is a **stdio bridge** (`src/stdio.ts`): the MCP client spawns one Node process, no port, no relay, no firewall rule — the most reliable way to run it on a PC with VS Code Roo Code, Claude Desktop, Cursor, Windsurf or Continue. Streamable HTTP (`POST /mcp`) stays for Chatbox, phones and the Worker.
4. **`contents API returned malformed Git blob SHA` on reads** (GitHub MCP issue #4066). An opt-in, cryptographically verified recovery re-reads the file through read-only REST and checks the Git blob SHA-256 against the reported value. Large files return a `ResourceLink` instead of duplicating the body in `structuredContent`.
5. **Chatbox and modern-protocol compatibility.** `normalize` fills the headers Chatbox omits; `POUNCE_PROTOCOL_VERSION=2025-11-25` pins the legacy protocol; optional `POUNCE_LEGACY_DISCOVER=1` and `POUNCE_AGGREGATE_TOOLS=1` handle `server/discover` and legacy `tools/list` pagination.
6. **Deployment.** Local loopback HTTP/stdio, Cloudflare Workers, Docker, Tailscale Serve, Cloudflare Tunnel, reverse proxies and container hosts. See [docs/CLIENTS.md](docs/CLIENTS.md#7-deployment).

Standalone and self-hosted: zero runtime dependencies, no SDK, no build toolchain, nothing from any other project required.

```mermaid
flowchart LR
  C["MCP client<br/>Roo Code · Claude Desktop · Chatbox"] -->|stdio JSON-RPC| S["src/stdio.ts"]
  C -->|Streamable HTTP POST /mcp| L["src/local.ts<br/>loopback or Docker"]
  C -->|HTTPS| W["Cloudflare Worker<br/>src/index.ts"]
  S --> P["createProxy<br/>src/proxy.ts"]
  L --> P
  W --> P
  P -->|HTTPS + PAT| G["api.githubcopilot.com/mcp/"]
  P -.->|opt-in SHA-256 read recovery| R["api.github.com REST"]
```

```mermaid
sequenceDiagram
  participant C as MCP client
  participant P as Niron-Pounce
  participant G as GitHub MCP
  participant R as GitHub REST (opt-in)
  C->>P: POST /mcp (JSON-RPC, Bearer PAT)
  P->>P: validate body, normalize Mcp-Param-*, pin/auto protocol
  alt long call with Accept: text/event-stream
    P-->>C: 200 text/event-stream + : keep-alive
  end
  P->>G: POST /mcp/ (forwarded headers and body)
  G-->>P: JSON or SSE
  alt SHA-256 malformed blob error (opt-in)
    P->>R: GET commit -> tree -> blob (read-only)
    R-->>P: verified bytes or metadata
    P-->>C: verified result or ResourceLink
  else normal response
    P-->>C: forwarded JSON or SSE
  end
```

```mermaid
flowchart TD
  A[Client request] --> B{params._meta protocolVersion?}
  B -->|yes| C[use _meta value]
  B -->|no| D{MCP-Protocol-Version header?}
  D -->|yes| E[use header]
  D -->|no| F[legacy / default]
  C --> G{"protocol >= 2026-07-28?"}
  E --> G
  G -->|yes| H[modern: structuredContent, 512 KiB ResourceLink threshold]
  G -->|no| I[legacy: content-only, 1 MiB ResourceLink threshold]
```

**Status: 1.0.8** — the proxy has been verified end to end through a Cloudflare Worker with a real MCP client (initialize, tools/list, directory listings, verified file reads, keep-alive during long calls). 1.0.8 adds 5 MiB request bodies, a 300 s default header timeout, large-file `ResourceLink`, host/trust-proxy support, Docker, Node 22/24/26 CI, Chatbox compatibility flags and optional auth/GET handling; the local test suite, typecheck, Worker build, workerd integration and Docker smoke pass.

## Quick check (30 seconds)

### Local stdio (recommended on a desktop)

1. Install Node.js 24 LTS (minimum 22.18; Node 26 LTS is also supported).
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

### Docker

```bash
docker build -t niron-pounce:1.0.8 .
docker run --rm -p 127.0.0.1:8787:8787 \
  -e POUNCE_HOST=0.0.0.0 \
  -e POUNCE_ALLOWED_HOSTS=127.0.0.1:8787,localhost:8787 \
  -e POUNCE_TOKEN=github_pat_... \
  niron-pounce:1.0.8
```

For stdio: `docker run -i --rm --init -e POUNCE_TOKEN=... niron-pounce:1.0.8 --stdio`. See [docs/CLIENTS.md](docs/CLIENTS.md#7-deployment) for Tailscale Serve, Cloudflare Tunnel, reverse proxies and PaaS.

### Cloudflare Workers

```bash
# Dashboard: Workers & Pages -> create a Worker -> connect this repository
# Build command: npm ci
# Deploy command: npm run deploy

# Or locally:
npm ci
npx wrangler login
npm run deploy
```

### Smoke checks

```bash
curl -s -i https://<your-worker>/health | head -n 8          # 200 ok + x-pounce-version: 1.0.8 etc.
curl -s -o /dev/null -w '%{http_code}\n' https://<your-worker>/mcp   # 401 without a token
```

## What it fixes

| Symptom | Cause | What Pounce does |
|---|---|---|
| `MCP connection is unavailable` on a PC, client cannot start or reconnect | extra hop (relay, port, firewall, sleeping idle connection) | 1.0.4: stdio bridge — the client spawns the proxy itself, there is no connection to lose |
| Repo tools misbehave from clients without routing headers | `Mcp-Param-owner` / `Mcp-Param-repo` missing | fills them from validated `owner`/`repo` arguments (`POUNCE_NORMALIZE=0` disables); other `Mcp-Param-*` headers are forwarded |
| `MCP connection is unavailable` after an idle pause | no keep-alive through proxies/clients | `: keep-alive` comments between complete events (default 15 s) |
| `MCP connection is unavailable` during a long tool call (large `push_files`) | upstream works for 10-60+ s before its first byte; the client times out waiting | **1.0.3:** an SSE stream with keep-alive comments starts immediately for authenticated calls, upstream SSE/JSON is forwarded into it; **1.0.8:** default header timeout 300 s and request body limit 5 MiB |
| Flaky link, transient reset between you and the endpoint | single connection error drops the call | `retries` (1.0.4) repeats **read-only** JSON-RPC methods (`initialize`, `tools/list`, ...) only; writes are never repeated |
| Session dies after the client sends a protocol version upstream rejects | `mcp-protocol-version` passthrough | `protocolVersion` pins the version sent upstream; `autoProtocol` remembers the upstream version and downgrades later requests |
| `contents API returned malformed Git blob SHA "..."` on read | upstream mixes SHA-256 blob ids with SHA-1 handling (issue #4066) | opt-in verified recovery: pinned commit -> tree -> blob, Git blob SHA-256 compared, official answer format; large files return `ResourceLink`; writes never use REST |
| Chatbox `header mismatch: missing Mcp-Param-owner` / `server/discover` 400 | Chatbox Auto mode requests 2026-07-28 while GitHub negotiates 2025-11-25 and enforces `Mcp-Param-*` | `normalize` fills the headers; `POUNCE_PROTOCOL_VERSION=2025-11-25` pins legacy; optional `POUNCE_LEGACY_DISCOVER=1` and `POUNCE_AGGREGATE_TOOLS=1` |
| `invalid Host header` behind a reverse proxy / Tailscale / Docker | local server only accepted loopback Host | `POUNCE_HOST`, `POUNCE_ALLOWED_HOSTS`, `POUNCE_TRUST_PROXY` (loopback remains the default) |
| Large `get_file_contents` breaks 1 MiB SSE clients | modern protocol duplicates the body in `structuredContent` | large files return a `ResourceLink`; no body duplication in `structuredContent` |
| Worker 500 / 1101 with no explanation | uncaught exceptions, 204/304 body rules, reader races | nothing escapes `fetch`: JSON 500 with `x-pounce-error: config` or `internal` and a redacted `console.error` line; null-body replies; exception-safe stream release |
| Bad `POUNCE_*` binding breaks every request | `wrangler deploy` drops dashboard plaintext variables | variables live in `wrangler.toml [vars]`; config errors name the variable |
| Fallback silently not applied | — | `POUNCE_DIAG` (default: fallback flag) appends `[pounce:fallback:<reason>]` — `ineligible`, `shape`, `content-shape`, `pattern`, `rest:<status>` |

## Honest limits

- A GitHub PAT is still required and still belongs in the MCP client (or in `pounce.config.json` / a token file), not in the proxy code.
- Keep-alive keeps the client connection open; it cannot make upstream faster, cannot prevent GitHub secondary rate limits, and cannot fix a client-side timeout configured shorter than the upstream work.
- Pounce is a proxy, not a replacement for the official GitHub MCP server and not a security boundary: it runs with your token and your account's quotas.
- The SHA-256 recovery is read-only, opt-in, for regular files; files below 512 KiB on modern protocol (1 MiB on legacy) are returned inline, files at or above the threshold return a `ResourceLink`; symlinks, submodules, permission errors and hash mismatches return the original error.
- Early SSE applies to authenticated calls that are not the SHA-256 repair path and are not retried; `initialize` responses are forwarded unchanged.
- Retries apply to read-only JSON-RPC methods only and only when `retries` > 0; tool calls that write are sent exactly once.
- `POUNCE_STREAM_BODIES=1` streams POST bodies with a declared `Content-Length` over 1 MiB without parsing them, so header normalization and SHA-256 candidate detection are skipped for those requests; the body limit is still enforced.
- `POUNCE_LEGACY_DISCOVER=1`, `POUNCE_AGGREGATE_TOOLS=1`, `POUNCE_AUTO_PROTOCOL=1`, `POUNCE_AUTH_401=1` and `POUNCE_GET_TIMEOUT_MS` are opt-in compatibility switches.
- Stdio mode handles one JSON-RPC line per line and forwards replies as lines; server-initiated streams (`GET /mcp` SSE) are not implemented over stdio.
- OAuth discovery, legacy dual-endpoint SSE and offline GitHub access are unsupported.
- Docker stdio can leave orphan containers if the client crashes; use `--init` and prefer HTTP mode for long-lived sessions.
- Deferred to future versions: standalone binary spike (Bun/Deno compile or Node SEA) and a possible Go/Rust rewrite. See [docs/ROADMAP.md](docs/ROADMAP.md).

## Configuration

All settings are optional and can live in a JSON file: `pounce.config.json` in the project directory, `~/.pounce/config.json`, or the path in `POUNCE_CONFIG`. Environment variables override the file. Start from `pounce.config.example.json`; schema: [docs/pounce.config.schema.json](docs/pounce.config.schema.json). `wrangler.toml` ships `POUNCE_SHA256_FALLBACK = "1"` and `POUNCE_HEADER_TIMEOUT_MS = "300000"`. Full table: [docs/SETUP.md](docs/SETUP.md).

## Security

See [SECURITY.md](SECURITY.md). No token or request body is written to logs or storage; log lines pass through a redaction filter; responses are `Cache-Control: no-store`; only the fixed upstream and the opt-in read-only REST paths are contacted; redirects are never followed. Observability is enabled in `wrangler.toml` so the operator can see invocations and errors. No binary is shipped; release archives are checked on VirusTotal by the `VirusTotal` workflow when the `VIRUSTOTAL_API_KEY` repository secret is configured, and the report link and detection counts are appended to the release notes.

## Develop

```bash
npm test              # node:test suite, no dependencies required
npm run typecheck
npm run build         # wrangler dry-run bundle
npm run test:worker   # mocked GitHub through workerd (miniflare), after build
npm run bench
```

Clients and deployment: [docs/CLIENTS.md](docs/CLIENTS.md) · Changes: [CHANGELOG.md](CHANGELOG.md) · License: [0BSD](LICENSE).
