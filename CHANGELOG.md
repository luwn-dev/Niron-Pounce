# Changelog

Release notes are generated from the matching `## <version>` section of this file by `.github/workflows/release.yml`.

## 1.0.8
### Fixed
- Large `get_file_contents` responses no longer duplicate the file body in `structuredContent` on protocol `2026-07-28`; files at or above 512 KiB (1 MiB on legacy protocol) return a `ResourceLink` with the Contents API download URL and size.
- SHA-256 read recovery now detects the structured protocol from `params._meta` first, then the `MCP-Protocol-Version` header, and treats protocol `2026-07-28` and newer as modern.
- Long `push_files` calls are no longer cut off by the old 1 MiB body limit or 60 s header timeout: defaults are now 5 MiB and 300 s.
- Local HTTP behind Docker, Tailscale Serve and reverse proxies no longer fails with `invalid Host header`: `POUNCE_HOST`/`--host`, `POUNCE_ALLOWED_HOSTS` and `POUNCE_TRUST_PROXY` are available; loopback remains the default.
- Chatbox Auto mode: `normalize` fills the missing `Mcp-Param-*` headers; `POUNCE_PROTOCOL_VERSION=2025-11-25` pins the legacy protocol; optional `POUNCE_LEGACY_DISCOVER=1` answers `server/discover` with JSON-RPC `-32601` and `POUNCE_AGGREGATE_TOOLS=1` merges `tools/list` pages.
- Optional `POUNCE_AUTH_401=1` maps explicit upstream 401 tool errors to HTTP 401; `POUNCE_GET_TIMEOUT_MS` returns 405 for a timed-out GET instead of hanging.
- Arbitrary validated `Mcp-Param-*` headers are forwarded; `POUNCE_AUTO_PROTOCOL=1` remembers the upstream `MCP-Protocol-Version` and downgrades later requests.
- `POUNCE_STREAM_BODIES=1` streams POST bodies with a declared `Content-Length` over 1 MiB without parsing them and still enforces `POUNCE_MAX_BODY_BYTES`.

### Added
- Docker: `Dockerfile` (Node 24 Alpine, non-root, healthcheck), `.dockerignore`, `docker-compose.yml`; deployment guide in `docs/CLIENTS.md` (Docker, Tailscale Serve, Cloudflare Tunnel + Access, reverse proxies, PaaS, PAT security).
- CI: Node 22/24/26 matrix, Docker build/smoke job, and `ci-log.yml` publishing the test log through the GitHub API.
- `stdio` is accepted as a boolean key in `pounce.config.json`; `/health?format=json` also reports host, allowed hosts, trust-proxy and allowed-origin settings.

### Upgrade
Nothing to do for an existing Worker built from `main`: the deploy picks up `wrangler.toml`. For a manual deploy:

```bash
npm ci && npm run deploy
```

### Verify
```bash
curl -s -o /dev/null -w '%{http_code}\n' https://<worker>/health   # 200
curl -s -o /dev/null -w '%{http_code}\n' https://<worker>/mcp      # 401
```

Then read a file from a SHA-256 repository through the client: the answer starts with `successfully downloaded text file (SHA: …) — verified by Pounce`; a large file returns a `ResourceLink`.

### Limits
- A PAT is still required, still belongs in the client, and is still the only authorization.
- Keep-alive cannot prevent all client or upstream timeouts, session expiry or network failures.
- The SHA-256 fallback is read-only and opt-in; large files return a `ResourceLink` with a short-lived download URL.
- `POUNCE_STREAM_BODIES=1` skips normalization and SHA-256 candidate detection for streamed bodies.
- Pounce is a proxy, not a replacement for the official GitHub MCP server.

## 1.0.7
- `npm run bench` restored to `node benchmarks/proxy.ts` (1.0.6 dropped the command name).
- The release workflow now also publishes the `npm test` output to `ci-last.log` on the `ci-log` branch, so a failing gate is readable without the Actions UI.
- No runtime change since 1.0.6.
## 1.0.6
- Regression tests for the 1.0.5 upstream parity (`tests/parity.test.ts`): toolset and read-only routes, the `features` query parameter, `Mcp-Method` / `Mcp-Name` projection, `X-MCP-Exclude-Tools` / `X-MCP-Features` forwarding, `_meta` protocol pinning, stateless early-SSE keep-alive and the empty-response error frame.
- No runtime change since 1.0.5.
## 1.0.5
- Parity with the hosted GitHub MCP server (`github/github-mcp-server` @ d1b59730), see `docs/UPSTREAM-PARITY.md`:
  - The hosted server is **stateless** (`StreamableHTTPOptions{Stateless: true}`), so the early-SSE keep-alive path no longer requires an `mcp-session-id` header - previously it only engaged for clients that happened to have a session, i.e. almost never. It is now used for every POST with an SSE `Accept` that expects a reply: `initialize` is still forwarded unchanged and notifications (no `id`) stay on the plain path.
  - Toolset and read-only routes are supported: `/mcp/readonly`, `/mcp/insiders`, `/mcp/readonly/insiders`, `/mcp/x/<toolset>` and the same with a mode, each forwarded to the matching upstream URL. Unknown shapes still return 404.
  - `?features=...` is forwarded (it was rejected with 400); any other query parameter is still rejected.
  - `X-MCP-Exclude-Tools` and `X-MCP-Features` are forwarded; `Mcp-Method` and `Mcp-Name` are now part of the forwarded header set.
  - `normalize` fills `Mcp-Method` and `Mcp-Name` (tools/call, prompts/get, resources/read) from the body when the client omits them, matching the server's own `WithMCPParse` derivation.
  - A pinned `protocolVersion` now rewrites `params._meta["io.modelcontextprotocol/protocolVersion"]` as well as the header, because the server prefers `_meta`.
  - An empty upstream answer on the early-SSE path becomes a JSON-RPC error frame (`pounce: empty upstream response`) instead of `data: {}`.
- CI: `ci-log.yml` publishes the source-test output to `ci-last.log` on the unprotected `ci-log` branch.
## 1.0.4
- `src/stdio.ts`: stdio transport for desktop clients (VS Code Roo Code, Claude Desktop, Cursor, Continue). It spawns nothing extra: each stdin JSON-RPC line goes through `createProxy` in-process, the response (JSON or SSE, with keep-alive comments dropped) is written back as one line, `mcp-session-id` and `mcp-protocol-version` are remembered between calls, and an upstream failure becomes a JSON-RPC error reply instead of silence. `POUNCE_URL` switches the bridge to a remote/Worker endpoint.
- `pounce.config.json` support (`src/configfile.ts`): port, token/tokenFile, url, heartbeat/timeout/size limits, normalize, SHA-256 fallback, diagnose, allowedOrigin, upstream, protocolVersion, retries. Search order `POUNCE_CONFIG`, `./pounce.config.json`, `~/.pounce/config.json`; environment variables override file values; unknown keys are rejected.
- New variables: `POUNCE_TOKEN`, `POUNCE_TOKEN_FILE`, `POUNCE_URL`, `POUNCE_UPSTREAM`, `POUNCE_PROTOCOL_VERSION`, `POUNCE_RETRIES` (retries for read-only JSON-RPC methods only), `POUNCE_STDIO`.
- `GET /health?format=json` returns the effective configuration; `/health` headers add `x-pounce-upstream` and `x-pounce-protocol`.
- `src/local.ts` is now a CLI: `--stdio`, `--port`, `--config`, `--help`. `npm run stdio` / `npm run mcp` start the stdio bridge.
- Docs: `docs/CLIENTS.md`, `docs/pounce.config.schema.json`, example `pounce.config.example.json`.
- No behaviour change for existing Worker deployments: new options are opt-in.
## 1.0.3
- Early SSE keep-alive: for authenticated POST calls (an `mcp-session-id` header is present and the call is not the SHA-256 repair path) the proxy answers `200 text/event-stream` immediately and emits `: keep-alive` comments every `POUNCE_HEARTBEAT_MS` while waiting for upstream, instead of staying silent until upstream headers arrive. This is the fix for client timeouts ("MCP connection is unavailable") on long `push_files` calls.
- Shipped `wrangler.toml` sets `POUNCE_HEADER_TIMEOUT_MS = "300000"` so long upstream tool calls are not aborted by the proxy before the client's own timeout.
- `/health` reports `x-pounce-version: 1.0.3`.
## 1.0.2
- Code cleanup, no behaviour change: exported the `Call` type used in public signatures, replaced a non-null assertion in proxy.ts with a narrowed local, named the REST timeout constant, and replaced an `as never` cast in local.ts with a typed `node:stream/web` stream.
## 1.0.1
- macOS removed from the push CI matrix (macOS runner jobs stalled for minutes); macOS is available on demand through the `macOS (manual)` workflow. Windows runs the source tests without installing devDependencies.
- `npm test` bounds every test with `--test-timeout=20000`; every workflow job has `timeout-minutes`; a new push cancels the superseded run for the same ref.
- README rewritten around problem -> solution -> quick check -> limits; documentation no longer links to other projects; release notes are kept in `CHANGELOG.md`.
- No Worker runtime change: the deployment only picks up the version bump.
## 1.0.0
- First stable release: GitHub MCP compatibility proxy for local Node and Cloudflare Workers.
- Verified end to end against the hosted GitHub MCP endpoint through the Cloudflare Worker and an MCP client: initialize, tool list, directory listings and SHA-256 file reads through the opt-in recovery.
- Worker hardening: no exception escapes the fetch handler (JSON 500 with `x-pounce-error: config|internal` plus a `console.error` line), null-body responses for 204/205/304, exception-safe stream release/enqueue/close, header timeout cleared on every path, stream setup failures cancel the upstream.
- Configuration: trimmed values, empty bindings treated as unset, trailing slash tolerated in POUNCE_ALLOWED_ORIGIN, new POUNCE_DIAG flag (defaults to the SHA-256 fallback value).
- SHA-256 fallback: lazily allocated frame buffer, 512 KiB frame cap, hex-table digest, HTTP status in REST errors, `[pounce:fallback:<reason>]` diagnostics, last-event-id veto removed for POST.
- Deployment: `POUNCE_SHA256_FALLBACK = "1"` declared in `wrangler.toml`.
- CI: lockfile refresh step before `npm ci`; tag-triggered release workflow.
