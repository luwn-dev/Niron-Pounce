# Niron-Pounce vs github-mcp-server (upstream parity)

Reference read at `github/github-mcp-server` @ `d1b59730` (December 2026, latest
release `v2.4.1`): `pkg/http/handler.go`, `pkg/http/headers/headers.go`,
`pkg/http/middleware/request_config.go`, `pkg/http/middleware/mcp_parse.go`,
`pkg/http/middleware/body_limit.go`, `pkg/github/repositories.go`,
`pkg/github/repositories_helper.go`, `pkg/inventory/typed_schema.go`,
`docs/remote-server.md`, `docs/streamable-http.md`.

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
  do not send them. Pounce 1.0.8 also forwards arbitrary validated `Mcp-Param-*`
  headers for future annotations.
- Protocol version: `params._meta["io.modelcontextprotocol/protocolVersion"]`
  wins over the `MCP-Protocol-Version` header. Pinning `protocolVersion` in
  Pounce rewrites **both**, so a client that insists on a newer date cannot
  keep a stale value in the body. `autoProtocol` remembers the upstream
  `MCP-Protocol-Version` and downgrades later requests to it.
- Max request body: upstream `DefaultMaxRequestBodyBytes = 5 MiB`. Pounce 1.0.8
  raises its default from 1 MiB to 5 MiB to match; `POUNCE_STREAM_BODIES=1`
  streams POST bodies with a declared `Content-Length` over 1 MiB without
  parsing them and still enforces the body limit.
- Typed output / `structuredContent` is exposed only for negotiated protocol
  `2026-07-28` or newer. Pounce's SHA-256 fallback mirrors that gate using
  `_meta` first, then the header.

## Upstream issues that shape Pounce behaviour

| Issue | Effect | Pounce answer |
|---|---|---|
| [#4066](https://github.com/github/github-mcp-server/issues/4066) malformed Git blob SHA on read | every read in a SHA-256 repository fails | opt-in verified read-only recovery (`sha256Fallback`); PR [#4067](https://github.com/github/github-mcp-server/issues/4067) still open |
| [#3603](https://github.com/github/github-mcp-server/issues/3603) `get_file_contents` doubles payload on `2026-07-28` | ~470 KB–1 MB files exceed 1 MiB SSE limits | large files return a `ResourceLink`; no body duplication in `structuredContent` |
| [#2179](https://github.com/github/github-mcp-server/issues/2179) `push_files` takes ~70 s | client timeouts | early SSE keep-alive, 300 s default header timeout, 5 MiB body limit |
| [#4155](https://github.com/github/github-mcp-server/issues/4155) a panic in a tool handler kills the whole server | connection drops mid-call | stdio bridge keeps the process alive and answers with a JSON-RPC error; HTTP mode reports 502 instead of a reset |
| [#4056](https://github.com/github/github-mcp-server/issues/4056) a write returns 500 but is saved | a naive retry writes twice | Pounce never retries `tools/call`; `retries` applies to read-only methods only |
| [#4081](https://github.com/github/github-mcp-server/issues/4081) invalid Host header behind a reverse proxy | local HTTP refuses non-loopback Host | `POUNCE_ALLOWED_HOSTS` and `POUNCE_TRUST_PROXY`; loopback remains the default |
| [#4003](https://github.com/github/github-mcp-server/issues/4003) connection fails in chats constantly | idle/long calls cut | keep-alive comments, 300 s header timeout, stdio transport |
| [#4007](https://github.com/github/github-mcp-server/issues/4007) / Chatbox [#4007](https://github.com/chatboxai/chatbox/issues/4007), [#4158](https://github.com/chatboxai/chatbox/issues/4158) missing `Mcp-Param-owner` | repo-scoped tools fail in Chatbox Auto mode | `normalize` fills owner/repo; `POUNCE_PROTOCOL_VERSION=2025-11-25` pins legacy |
| Chatbox [#4139](https://github.com/chatboxai/chatbox/issues/4139) legacy `tools/list` only first page | tools after page 1 disappear | optional `POUNCE_AGGREGATE_TOOLS=1` merges pages |
| Chatbox [#3802](https://github.com/chatboxai/chatbox/issues/3802) GET SSE hang | client hangs when GET SSE is absent | optional `POUNCE_GET_TIMEOUT_MS` returns 405 instead of hanging |
| [#3624](https://github.com/github/github-mcp-server/issues/3624) repeated list-valued headers discard values | later header lines lost | Fetch `Headers` combines repeated headers; Pounce forwards the combined value |
| [#4151](https://github.com/github/github-mcp-server/issues/4151) ETagTransport ignores Vary | wrong cached representation | Pounce does not cache responses |
| [#3677](https://github.com/github/github-mcp-server/issues/3677) auth failures returned as `isError` | OAuth clients cannot refresh | optional `POUNCE_AUTH_401=1` maps explicit 401 tool errors to HTTP 401 |
| [#3747](https://github.com/github/github-mcp-server/issues/3747) `GITHUB_READ_ONLY=yes` silently off | write tools exposed | Pounce boolean flags accept only `0`/`1` and reject invalid values |
| [#3761](https://github.com/github/github-mcp-server/issues/3761) config typos silently ignored | misspelled exclude/features ignored | Pounce rejects unknown config keys and invalid values |
| [#3864](https://github.com/github/github-mcp-server/issues/3864) directory `structuredContent` array | object-only clients reject | upstream tool behaviour; Pounce passes through |
| [#3748](https://github.com/github/github-mcp-server/issues/3748) tokenised download URLs in directory listings | bearer URL in model context | upstream tool behaviour; large-file `ResourceLink` follows upstream's explicit download path |

## Still different on purpose

- Pounce answers `/health` and `/health?format=json`; the official server answers
  `/_ping`. A client that needs `/_ping` can use the Worker/upstream directly.
- `subscriptions/listen` is rejected upstream; Pounce forwards the rejection.
- OAuth discovery is not implemented: Pounce expects a PAT in `Authorization`.
- Pounce does not implement upstream tool semantics (issue/PR/release tools,
  MCP Apps, OAuth, scope challenges); it is a transport/compatibility proxy.
