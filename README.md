# Niron-Pounce
A tiny, stateless GitHub MCP compatibility proxy with safe SSE heartbeat and optional repository-header normalization.
[Русский](README.ru.md) · [Specification](docs/SPECIFICATION.md) · [Security](SECURITY.md)

**1.0.0-rc.1** — automated tests use controlled upstreams; production Cloudflare and Chatbox compatibility still require validation. Not an alternative GitHub server.

## Local (Windows, Linux, macOS)
Install Node.js 24 LTS (minimum 22.18). Download/clone this repository. No npm install is needed to run locally.
- Windows: double-click `start.bat`.
- Linux/macOS: `sh start.sh`.
- Any platform: `npm start`.

Endpoint: `http://127.0.0.1:8787/mcp`. The process must remain running. Loopback only; an Android phone cannot use the PC's localhost. Use Cloudflare for Android, or a separately secured HTTPS tunnel with access controls; never expose plain HTTP with a PAT.

## Cloudflare
Install dev dependencies with `npm ci`, then `npm run dev` / `npm run deploy`. Or use Workers & Pages Git integration and this repository's Wrangler configuration. Deploy under your own account. Set only non-secret options if needed; the PAT is supplied by the MCP client. Free-tier limits apply, not guaranteed unlimited streaming.

## MCP client
Select Streamable HTTP, use the local or deployed HTTPS URL ending in /mcp, and set `Authorization: Bearer YOUR_PAT`. Use a least-privilege, expiring fine-grained PAT. Optional GitHub headers include `X-MCP-Readonly: true`. Do not send your PAT to an untrusted proxy.
Pounce passes MCP session/version/resume headers through and does not retry mutating operations. The experimental Mcp-Param owner/repo correction is enabled by default; disable if unnecessary.

## Options
| Setting | Default |
|---|---|
| POUNCE_PORT (local only) | 8787 |
| POUNCE_HEARTBEAT_MS | 15000 (0 disables) |
| POUNCE_MAX_BODY_BYTES | 1048576 |
| POUNCE_HEADER_TIMEOUT_MS | 60000 |
| POUNCE_NORMALIZE | 1 (0 disables) |
| POUNCE_ALLOWED_ORIGIN | unset; browser origins rejected |
Configure via local process environment or Worker vars. No credentials in configuration.

## Limitations
Heartbeat is an SSE comment only, injected after complete events while the client reads. Initial SSE BOM may be removed, and CR-only boundaries may gain an LF; event semantics are preserved. It cannot prevent client-level deadlines, timeouts before upstream response headers, GitHub session expiry, or network interruptions. No legacy dual-endpoint SSE, OAuth discovery/broker, offline GitHub access or generic forward proxy. GitHub remains responsible for authorization and execution.

## Development
`npm test`, `npm run bench`. See [validation](docs/VALIDATION.md). Local and Cloudflare adapters share the same core. No production dependencies.

0BSD · [Niron-SDO](https://github.com/luwn-dev/Niron-SDO) · [Niron-Genesis](https://github.com/luwn-dev/Niron-Genesis)
