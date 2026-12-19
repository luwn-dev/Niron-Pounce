# Roadmap

## Current

- 1.0.x: transport and compatibility proxy for the hosted GitHub MCP endpoint — stdio bridge, local HTTP, Cloudflare Worker, Docker, large-file `ResourceLink`, SHA-256 read recovery and opt-in compatibility switches.

## Deferred to future versions

- **Standalone binary spike** — evaluate `bun build --compile`, `deno compile` or Node SEA to run without a separately installed Node.js. Measure binary size, startup, memory and compatibility with `node:http`, `node:stream`, `node:readline`, `node:fs` and the Worker build.
- **Go/Rust rewrite evaluation** — only if a future requirement needs a single static binary, <10 MB RAM, <10 ms startup, very high RPS or platforms without Node. Go is the pragmatic candidate (stdlib HTTP/SSE/JSON/crypto, easy cross-compilation, close to upstream); Rust is the maximum-performance option. No rewrite is planned for 1.0.x.
- **Optional ETag cache** — only if a future deployment needs repeated REST reads; must key by `Vary` headers and authorization.
- **Upstream tool-semantics work** — issue/PR/release tools, MCP Apps, OAuth, scope challenges and other upstream features remain out of scope for this lightweight transport proxy.
