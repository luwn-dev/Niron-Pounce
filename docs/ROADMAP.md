# Implementation plan

1. Proxy core: write tests for exact routes, method/auth/origin rejection, byte-preserving normalization, session headers, limits and redirects; observe failure; implement createProxy(options) -> (Request) => Promise<Response>; run tests.
2. Stream core: write tests for split events, UTF-8 bytes, CRLF, idle, abort and EOF; observe failure; implement withHeartbeat(stream, interval) -> ReadableStream; run tests.
3. Node adapter: test with real localhost HTTP traffic, disconnect, host checks; implement createLocalServer(handler); run suite.
4. Worker adapter and configuration; CI, launch scripts, docs, benchmark, security audit.
5. Verify local and Workers runtime independently; test live GitHub and Chatbox with least-privilege test PAT, publish stable only after gates. No credentials in artifacts.

## Deferred to future versions (P2, not in 1.0.8)

These items were intentionally excluded from 1.0.8 and are tracked here for a
future release:

- **Standalone binary spike** — evaluate `bun build --compile`, `deno compile`
  or Node SEA to run without a separately installed Node.js. Measure binary
  size, startup, memory and compatibility with `node:http`, `node:stream`,
  `node:readline`, `node:fs` and the Worker build.
- **Go/Rust rewrite evaluation** — only if a future requirement needs a single
  static binary, <10 MB RAM, <10 ms startup, very high RPS or platforms without
  Node. Go is the pragmatic candidate (stdlib HTTP/SSE/JSON/crypto, easy
  cross-compilation, close to upstream); Rust is the maximum-performance option.
  No rewrite is planned for 1.0.x.
- **Optional ETag cache** — only if a future deployment needs repeated REST
  reads; must key by `Vary` headers and authorization.
- **Upstream tool-semantics work** — issue/PR/release tools, MCP Apps, OAuth,
  scope challenges and other upstream features remain out of scope for this
  lightweight transport proxy.
