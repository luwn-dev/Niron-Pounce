# Niron-Pounce

[![CI](https://github.com/luwn-dev/Niron-Pounce/actions/workflows/ci.yml/badge.svg)](https://github.com/luwn-dev/Niron-Pounce/actions/workflows/ci.yml) · [Русский](README.ru.md) · [0BSD](LICENSE)

A lightweight, self-hosted compatibility proxy for the official GitHub MCP server. It fixes repository routing headers (experimental), inserts safe SSE keep-alive comments during idle periods and can recover `contents API returned malformed Git blob SHA` file reads.

`MCP client → Niron-Pounce → api.githubcopilot.com/mcp/`

**Status: 1.0.0.** Verified end to end against the hosted GitHub MCP endpoint through a Cloudflare Worker and an MCP client (Chatbox): initialize, tool listing, directory listings, and SHA-256 file reads with the opt-in recovery enabled. CI runs the test suite, TypeScript check, Worker dry-run bundle and mocked workerd integration on Linux, Windows and macOS.

## What it covers

| Problem | What Pounce does |
|---|---|
| Clients omit the `mcp-param-owner` / `mcp-param-repo` routing headers the hosted server expects | Optional normalization fills them from validated `owner`/`repo` tool arguments (`POUNCE_NORMALIZE=0` disables) |
| Idle SSЕ streams die on proxy/client timeouts | Keep-alive comments only at complete event boundaries, with backpressure and cancellation |
| `contents API returned malformed Git blob SHA` for SHA-256 repositories (GitHub MCP #4066) | Opt-in verified read recovery: pinned commit → tree → blob, blob hash checked against the reported SHA-256, immutable commit URI, official-style status text. Writes never use REST |
| Worker crashes (Cloudflare 1101/1102) that hide the cause | No exception escapes `fetch`: JSON 500 with `x-pounce-error: config\|internal` and a `console.error` line; stream setup failures cancel the upstream; one-shot exception-safe reader release |
| Upstream 204/205/304 replies | Returned as null-body responses (passing a stream there throws) |
| Oversized or malformed requests, redirected upstreams, slow headers | Bounded body (413), strict JSON-RPC object check, `redirect: 'manual'` (502), header timeout with cancellation, no retries |
| Fallback that silently does not apply | `POUNCE_DIAG` (defaults to the fallback flag) appends `[pounce:fallback:<reason>]` with reason `ineligible`, `shape`, `content-shape`, `pattern` or `rest:<status>` |

## Quick start

### 1. Local — Windows, Linux, macOS

1. Install [Node.js 24 LTS](https://nodejs.org/en/download) (minimum 22.18).
2. Download or clone this repository and extract it if needed.
3. Windows: double-click `start.bat`. Linux/macOS: run `sh start.sh`. Alternatively, run `npm start` in the project directory.
4. Keep the process running. The MCP endpoint is `http://127.0.0.1:8787/mcp`.

No npm dependencies are needed for local execution. Localhost is accessible only on the same computer; for a phone, use Cloudflare.

### 2. Cloudflare Workers — recommended for Android

**Dashboard (no terminal):**

1. Sign in to [Cloudflare](https://dash.cloudflare.com/) → Workers & Pages → create a Worker → connect GitHub.
2. Select this repository (or your fork) and its production branch (`main`).
3. Root directory: repository root. Build command: `npm ci`. Deploy command: `npm run deploy`.
4. Deploy and copy your actual HTTPS Worker URL. Append `/mcp`, e.g. `https://niron-pounce.YOUR-SUBDOMAIN.workers.dev/mcp`.

Alternatively, from the project directory:

```sh
npm ci
npx wrangler login
npm run deploy
```

Deploy to your own account. No GitHub PAT is required in Worker settings. Cloudflare plan limits apply.

> **Variables:** `wrangler deploy` replaces the Worker's bindings with the configuration and **drops plaintext variables created in the dashboard**. Declare them in `wrangler.toml` under `[vars]` (this repository ships `POUNCE_SHA256_FALLBACK = "1"`). Secrets survive deploys; text variables do not.

### 3. Connect an MCP client (e.g. Chatbox)

Create a [fine-grained GitHub PAT](https://github.com/settings/personal-access-tokens/new) with an expiry, access to the repositories you need, and the minimum permissions for your tools (e.g. Contents: read-only for file reads).

Add a remote MCP server in the client:

| Field | Value |
|---|---|
| Name | Niron-Pounce |
| Transport | Streamable HTTP (not legacy SSE) |
| URL | Local or deployed URL ending in `/mcp` |
| Header name | `Authorization` |
| Header value | `Bearer YOUR_PAT` |

Optional header: `X-MCP-Readonly: true` for read-only GitHub tools. The PAT's permissions still apply. Use the actual token only in your trusted client's secure configuration; never put it in a URL, source code, issue, or public log.

## SHA-256 repositories (GitHub MCP issue #4066)

The compatibility fix is enabled in `wrangler.toml` (`POUNCE_SHA256_FALLBACK = "1"`) and can be toggled per deployment (`0` disables). For local runs: `POUNCE_SHA256_FALLBACK=1 sh start.sh`.

Only the exact SHA-256 error for a normal file is recovered, using an immutable commit/tree lookup and verified Git blob hash. No writes, no symlink/submodule dereferencing, no arbitrary destinations, no fallback on access denial. Files below 1 MiB, up to 16 path segments. The recovery is read-only; write tools still use the official MCP endpoint and its authorization checks. See [SHA-256 write troubleshooting](docs/SETUP.md#sha-256-writes). Remove once GitHub fixes [#4066](https://github.com/github/github-mcp-server/issues/4066).

If a read still fails, the error text ends with `[pounce:fallback:<reason>]`: `ineligible` (request was not a repairable `get_file_contents` call), `shape` / `content-shape` (unexpected response shape), `pattern` (error text changed upstream), `rest:<status>` (REST rejected the token, e.g. 401/403/404, or timed out). Set `POUNCE_DIAG=0` to silence the suffix.

## Security and scope

- Only the fixed official GitHub MCP HTTPS endpoint and the opt-in read-only GitHub REST API are used. Arbitrary destinations and redirects are blocked.
- The application does not persist or log PATs, session IDs or request bodies; responses use `Cache-Control: no-store`. The host/operator can still inspect traffic, so self-host and disable request/body logging.
- Local mode listens on loopback only and checks Host. Unapproved browser Origins are rejected; request size is bounded. CORS is not authentication.
- SSE heartbeat is inserted only at completed event boundaries, with backpressure and cancellation handling. MCP session/version/resume headers are forwarded. No automatic retries of calls.
- GitHub authorizes tools and REST calls with the same PAT. The optional REST fallback is not equivalent to additional MCP server-side information-flow policies. A public Worker is reachable by others presenting their own PAT, so protect its access and quotas if needed.
Pounce is not a replacement GitHub server. Heartbeat cannot prevent all client/upstream deadlines, network failures or session expiry. Normalization is experimental, not an official GitHub requirement. OAuth discovery, legacy dual-endpoint SSE and offline GitHub access are unsupported.

## Checks and troubleshooting

- Open `/health` on your deployed host: expected HTTP 200 / `ok`. This checks the proxy only.
- An unauthenticated request to `/mcp` should return 401. With your PAT, initialize the connection, list tools and try reading a README in a permitted repository.
- 401/403: check your token, permissions and allowed Origin; 502: check upstream availability. If direct GitHub MCP works but Pounce fails, try disabling normalization (`POUNCE_NORMALIZE=0`).
- 500 with `x-pounce-error: config|internal` and a JSON-RPC error body: the Worker could not build its configuration (bad `POUNCE_*` value) or hit an internal failure; the exact reason is in the `message` and in `console.error` (visible in `wrangler tail` / dashboard logs).
- Configuration variables and limits: [Setup guide](docs/SETUP.md).

```sh
npm ci
npm test
npm run typecheck
npm run build
npm run test:worker
npm run bench
```

[Validation details](docs/VALIDATION.md) · [Security policy](SECURITY.md) · [Niron-SDO](https://github.com/luwn-dev/Niron-SDO) · [Niron-Genesis](https://github.com/luwn-dev/Niron-Genesis)
