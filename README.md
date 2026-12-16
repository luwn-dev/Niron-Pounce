# Niron-Pounce

[![CI](https://github.com/luwn-dev/Niron-Pounce/actions/workflows/ci.yml/badge.svg)](https://github.com/luwn-dev/Niron-Pounce/actions/workflows/ci.yml) · [Русский](README.ru.md) · [0BSD](LICENSE)

A lightweight, self-hosted compatibility proxy for the official GitHub MCP server. It fixes repository routing headers (experimental) and inserts safe SSE keep-alive comments during idle periods.

`MCP client → Niron-Pounce → api.githubcopilot.com/mcp/`

**Status: 1.0.0-rc.3.** Automated tests and a live GitHub REST write probe passed; end-to-end Chatbox/hosted MCP compatibility is not yet confirmed.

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

If file reads fail with `contents API returned malformed Git blob SHA`, enable the experimental compatibility fix on **your own** installation: set `POUNCE_SHA256_FALLBACK=1` in Worker runtime variables and redeploy, or set it in your local shell before launching. Reuse your existing URL and PAT. This is disabled by default; only enable when your deployment may use the official REST API with the client's PAT and does not rely on MCP-specific information-flow restrictions.

Only the exact SHA-256 error for a normal file is recovered, using an immutable commit/tree lookup and verified Git blob hash. No writes, no symlink/submodule dereferencing, no arbitrary destinations, no fallback on access denial. Files below 1 MiB, up to 16 path segments. The recovery is read-only; existing write tools still use the official MCP endpoint and its authorization checks. See [SHA-256 write troubleshooting](docs/SETUP.md#sha-256-writes). Disable with `0`; remove once GitHub fixes [#4066](https://github.com/github/github-mcp-server/issues/4066).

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
- Configuration variables and limits: [Setup guide](docs/SETUP.md).

RC.1 was verified on Linux, Windows and macOS CI: 20 automated tests; TypeScript check, Worker dry-run and mocked workerd integration on Linux. Worker bundle 12.31 KiB (3.91 KiB gzip); zero production dependencies. Mocked benchmark p95 0.139 ms (not network latency). RC.2/RC.3 add SHA-256 regression tests; live Chatbox/Worker acceptance remains outstanding.

```sh
npm ci
npm test
npm run typecheck
npm run build
npm run test:worker
npm run bench
```

[Validation details](docs/VALIDATION.md) · [Security policy](SECURITY.md) · [Niron-SDO](https://github.com/luwn-dev/Niron-SDO) · [Niron-Genesis](https://github.com/luwn-dev/Niron-Genesis)
