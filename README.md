# Niron-Pounce

**Drop-in proxy for the official GitHub MCP endpoint.** Fixes two things that break real MCP clients and adds a verified read recovery for SHA-256 repositories:

1. **Routing headers.** Many clients (Chatbox included) send `owner`/`repo` only inside the JSON-RPC arguments, while the hosted server expects `Mcp-Param-owner` / `Mcp-Param-repo` headers. Pounce fills them from the validated arguments.
2. **Idle SSE streams.** Long pauses between events end in `MCP connection is unavailable`. Pounce inserts `: keep-alive` comments between complete events, never inside an event.
3. **`contents API returned malformed Git blob SHA` on reads** (GitHub MCP issue #4066). An opt-in, cryptographically verified recovery re-reads the file through read-only REST and checks the Git blob SHA-256 against the reported value.

Standalone and self-hosted: zero runtime dependencies, no SDK, no build toolchain, nothing from any other project required.

`MCP client → Niron-Pounce → api.githubcopilot.com/mcp/`

**Status: 1.0.1** — verified end to end through a Cloudflare Worker with a real MCP client: initialize, tools/list, directory listings and verified file reads.

## Quick check (30 seconds)

### Local (Windows, Linux, macOS)

1. Install Node.js 24 LTS (minimum 22.18).
2. `start.bat` on Windows, `sh start.sh` on Linux/macOS, or `npm start`.
3. Endpoint: `http://127.0.0.1:8787/mcp` (loopback only).

### Cloudflare Workers

Workers & Pages → create a Worker → connect this repository → build `npm ci`, deploy `npm run deploy`. Or locally: `npm ci`, `npx wrangler login`, `npm run deploy`.

### Connect the client

Remote MCP server, Streamable HTTP, URL `https://<your-worker>/mcp` (or the local URL), header `Authorization: Bearer <PAT>` — a fine-grained token with access only to the repositories and scopes you need.

### Smoke checks

```sh
curl -s -o /dev/null -w '%{http_code}\n' https://<your-worker>/health   # 200
curl -s -o /dev/null -w '%{http_code}\n' https://<your-worker>/mcp      # 401 without a token
curl -s -X POST https://<your-worker>/mcp \
  -H 'Authorization: Bearer <PAT>' -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'                   # tool list
```

## What it fixes

| Symptom | Cause | What Pounce does |
|---|---|---|
| Repo tools misbehave from clients that do not send routing headers | `Mcp-Param-owner` / `Mcp-Param-repo` missing on the request | fills them from validated `owner`/`repo` arguments (`POUNCE_NORMALIZE=0` disables) |
| `MCP connection is unavailable` after an idle pause | no keep-alive through proxies/clients | `: keep-alive` comments between complete events (default 15 s, `POUNCE_HEARTBEAT_MS=0` disables) |
| `contents API returned malformed Git blob SHA "…"` on read | upstream mixes SHA-256 blob ids with SHA-1 handling (issue #4066) | opt-in verified recovery: pinned commit → tree → blob, Git blob SHA-256 compared with the reported value, answer returned in the official format. Writes never use REST |
| Worker 500 / 1101 with no explanation | uncaught exceptions, 204/304 body rules, reader races | nothing escapes `fetch`: JSON 500 with `x-pounce-error: config\|internal` and a `console.error` line; null-body replies; exception-safe stream release; header timeout cleared on every path |
| A bad `POUNCE_*` binding turns every request into an opaque failure | `wrangler deploy` drops plaintext variables created in the dashboard | variables live in `wrangler.toml [vars]`; config errors name the variable |
| Oversized or malformed requests, redirected upstreams, slow headers | — | bounded body (413), strict JSON-RPC object check, `redirect: 'manual'` (502), header timeout with cancellation, no retries |
| Fallback silently not applied | — | `POUNCE_DIAG` (default: the fallback flag) appends `[pounce:fallback:<reason>]` — `ineligible`, `shape`, `content-shape`, `pattern`, `rest:<status>` |

## Honest limits

- A GitHub PAT is still required and still belongs in the MCP client, not in the proxy.
- Keep-alive cannot prevent every client or upstream timeout, session expiry or network failure.
- Pounce is a proxy, not a replacement for the official GitHub MCP server and not a security boundary: it runs with your token and your account's quotas.
- The SHA-256 recovery is read-only, opt-in, and only for regular files below 1 MiB with up to 16 path segments; symlinks, submodules, permission errors and any hash mismatch return the original error.
- Normalization is a compatibility workaround, not an official requirement.
- OAuth discovery, legacy dual-endpoint SSE and offline GitHub access are unsupported.

## Configuration

All settings are optional; defaults work. `POUNCE_SHA256_FALLBACK = "1"` is shipped in `wrangler.toml` for the Worker deployment (`0` disables). Full table, limits and acceptance steps: [docs/SETUP.md](docs/SETUP.md).

## Security

See [SECURITY.md](SECURITY.md). No token or request body is written to logs or storage; log lines pass through a redaction filter; responses are `Cache-Control: no-store`; only the fixed upstream and the opt-in read-only REST paths are contacted; redirects are never followed.

## Develop

```sh
npm test              # node:test suite, no dependencies required
npm run typecheck
npm run build         # wrangler dry-run bundle
npm run test:worker   # mocked GitHub through workerd (miniflare)
npm run bench         # mocked proxy benchmark
```

Validation history: [docs/VALIDATION.md](docs/VALIDATION.md) · Release notes: [docs/RELEASE_NOTES.md](docs/RELEASE_NOTES.md) · Changes: [CHANGELOG.md](CHANGELOG.md) · License: [0BSD](LICENSE).
