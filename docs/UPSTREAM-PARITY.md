# Niron-Pounce vs github-mcp-server (upstream parity)

Reference read at `github/github-mcp-server` @ `d1b59730` (December 2026):
`pkg/http/handler.go`, `pkg/http/headers/headers.go`,
`pkg/http/middleware/request_config.go`, `pkg/http/middleware/mcp_parse.go`,
`docs/remote-server.md`.

## What the hosted endpoint really is

- `NewStreamableHTTPHandler(..., Stateless: true)` — the hosted server keeps **no
  session state**. There is no `Mcp-Session-Id` to lose, so a proxy must not
  require one (Pounce 1.0.3 did that for the early-SSE path; fixed in 1.0.5).
- Routes are mounted as `/{readonly,insiders,...}` and `/x/{toolset}` on top of
  `/mcp`: `/mcp/`, `/mcp/readonly`, `/mcp/insiders`, `/mcp/readonly/insiders`,
  `/mcp/x/<toolset>`, `/mcp/x/<toolset>/readonly|insiders|readonly/insiders`, and
  `/mcp/x/all`. Pounce 1.0.5 accepts exactly these shapes and forwards them.
- Request knobs are headers: `X-MCP-Readonly`, `X-MCP-Toolsets`, `X-MCP-Tools`,
  `X-MCP-Lockdown`, `X-MCP-Insiders`, `X-MCP-Exclude-Tools`, `X-MCP-Features`, plus
  the `?features=` query parameter. Pounce forwards all of them (1.0.5 added the
  last three; the query parameter was previously rejected with 400).
- `Mcp-Method` / `Mcp-Name` mirror the JSON-RPC method and primitive name;
  `Mcp-Param-*` carries projected arguments (`Mcp-Param-owner`, `Mcp-Param-repo`).
  The server derives the same data from the body (`WithMCPParse`), so Pounce now
  fills the headers when a client omits them (`normalize`), which keeps
  per-request inventory filtering and repo-scoped auth working for clients that
  do not send them.
- Protocol version: `params._meta["io.modelcontextprotocol/protocolVersion"]`
  wins over the `MCP-Protocol-Version` header. Pinning `protocolVersion` in
  Pounce now rewrites **both**, so a client that insists on a newer date cannot
  keep a stale value in the body.
- Max request body, scope challenges and PAT-scope filtering are server-side;
  Pounce's own `maxBodyBytes` (1 MiB default) stays below them on purpose.

## Upstream issues that shape Pounce behaviour

| Issue | Effect | Pounce answer |
|---|---|---|
| [#4066](https://github.com/github/github-mcp-server/issues/4066) malformed Git blob SHA on read | every read in a SHA-256 repository fails | opt-in verified read-only recovery (`sha256Fallback`) |
| [#4155](https://github.com/github/github-mcp-server/issues/4155) a panic in a tool handler kills the whole server | the connection drops mid-call, the client says "MCP connection is unavailable" | stdio bridge keeps the process alive and answers with a JSON-RPC error; HTTP mode reports 502 instead of a reset |
| [#4056](https://github.com/github/github-mcp-server/issues/4056) a write returns 500 but is saved | a naive retry writes twice | Pounce never retries `tools/call`; `retries` applies to read-only methods only |
| [#4081](https://github.com/github/github-mcp-server/issues/4081) invalid Host header behind a reverse proxy | local HTTP refuses non-loopback Host | Pounce's local server stays loopback-only on purpose; use the Worker or stdio behind a proxy |
| [#4003](https://github.com/github/github-mcp-server/issues/4003) connection fails in chats constantly | idle/long calls cut | keep-alive comments, 300 s header timeout, stdio transport |

## Still different on purpose

- Pounce answers `/health` and `/health?format=json`; the official server answers
  `/_ping`. A client that needs `/_ping` can use the Worker/upstream directly.
- `subscriptions/listen` is rejected upstream; Pounce forwards the rejection.
- OAuth discovery is not implemented: Pounce expects a PAT in `Authorization`.
