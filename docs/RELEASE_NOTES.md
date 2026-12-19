# Release notes

How release notes are produced: `.github/workflows/release.yml` takes the section of `CHANGELOG.md` whose heading matches the tag (`v1.0.0` → `## 1.0.0`) and publishes it as the GitHub release body. Keep every section in this shape:

1. **What breaks without it** — one or two sentences, the user-visible symptom.
2. **What this release does** — short bullets, concrete behaviour.
3. **Install / upgrade** — the minimum commands.
4. **Verify** — two curls or one client action that proves it.
5. **Known limits** — what still does not work.

Write for someone who hit the error string and searched for it. No ecosystem names, no cross-project links, no "revolutionary".

---

## Template

```md
## <version>

<One sentence: the symptom this release removes.>

### Fixed
- <symptom> → <what the proxy does now>
- ...

### Changed
- ...

### Upgrade
<commands, or "nothing to do: the Worker redeploys on push to main">

### Verify
<curl /health, curl /mcp, one read call>

### Limits
- <what is still not covered>
```

---

## v1.0.0 — recommended text (replaces the auto-generated body)

### What breaks without it

Three failures hit real MCP clients talking to the hosted GitHub MCP endpoint: repository tools misbehave when a client sends `owner`/`repo` only inside the JSON-RPC arguments (no `Mcp-Param-owner` / `Mcp-Param-repo` headers), idle SSE connections die with `MCP connection is unavailable`, and SHA-256 repositories answer file reads with `contents API returned malformed Git blob SHA`.

### What this release does

- **Header normalization (optional, on by default).** `owner`/`repo` from a validated `tools/call` are copied into `Mcp-Param-owner` / `Mcp-Param-repo`. Disable with `POUNCE_NORMALIZE=0`.
- **SSE keep-alive.** `: keep-alive` comments are inserted between complete events only (default every 15 s; `POUNCE_HEARTBEAT_MS=0` disables). Event ids, line endings (CR, LF, CRLF) and session headers are preserved.
- **Verified SHA-256 read recovery (opt-in, shipped as `POUNCE_SHA256_FALLBACK = "1"` in `wrangler.toml`).** When upstream returns the exact SHA-256 error for a normal file, the proxy resolves the pinned commit → tree → blob over read-only REST, compares the Git blob SHA-256 with the reported value and answers in the official format. Writes never use REST; symlinks, submodules, permission errors and mismatches return the original error.
- **Worker hardening.** Nothing escapes the `fetch` handler: configuration problems return a JSON 500 with `x-pounce-error: config` naming the variable; unexpected errors return `x-pounce-error: internal` and a redacted `console.error` line. 204/205/304 upstream replies become null-body responses. Stream release, cancellation and the header timeout are exception-safe.
- **Diagnostics.** `POUNCE_DIAG` (defaults to the fallback flag) appends `[pounce:fallback:<reason>]` to an unrepaired error: `ineligible`, `shape`, `content-shape`, `pattern`, `rest:<status>`.
- **Deployment.** All `POUNCE_*` values live in `wrangler.toml` `[vars]`, because `wrangler deploy` drops plaintext variables created in the Cloudflare dashboard.

### Upgrade

Nothing to do for an existing Worker built from `main`: the deploy picks up `wrangler.toml`. For a manual deploy:

```sh
npm ci && npm run deploy
```

### Verify

```sh
curl -s -o /dev/null -w '%{http_code}\n' https://<worker>/health   # 200
curl -s -o /dev/null -w '%{http_code}\n' https://<worker>/mcp      # 401
```

Then read a file from a SHA-256 repository through the client: the answer starts with `successfully downloaded text file (SHA: …) — verified by Pounce`.

### Limits

- A PAT is still required, still belongs in the client, and is still the only authorization.
- Keep-alive cannot prevent all client or upstream timeouts, session expiry or network failures.
- The fallback covers regular files below 1 MiB and at most 16 path segments; it is not a substitute for server-side information-flow policies.
- Pounce is a proxy, not a replacement for the official GitHub MCP server.

---

## v1.0.1 — recommended text (docs and CI)

### What changed

- macOS was removed from the push CI matrix (runner stalls); macOS runs on demand through the `macOS (manual)` workflow. Windows runs the source tests without installing devDependencies.
- `npm test` bounds every test with `--test-timeout=20000`, so a stuck test fails by name instead of hanging; every workflow job has `timeout-minutes`; a new push cancels the superseded run for the same ref.
- README rewritten around problem → solution → quick check → limits; documentation no longer links to other projects; release notes moved to `docs/RELEASE_NOTES.md`.
- No Worker runtime change: the deploy only picks up the version bump.

### Upgrade

Nothing to do — the Worker redeploys on push to `main`.

---

## v1.0.8 — P0/P1 compatibility and deployment

### What breaks without it

Chatbox Auto mode fails repo-scoped tools with `header mismatch: missing Mcp-Param-owner header`; large `get_file_contents` responses exceed 1 MiB SSE limits on protocol `2026-07-28`; long `push_files` calls hit the old 60 s/1 MiB defaults; reverse proxies, Tailscale Serve and Docker are rejected by the loopback-only Host check.

### What this release does (P0/P1 only)

- **P0:** version 1.0.8; 5 MiB default body limit; 300 s default header timeout; SHA-256 fallback uses `_meta` for structured detection and returns `ResourceLink` for large files without duplicating the body; `POUNCE_HOST`/`POUNCE_ALLOWED_HOSTS`/`POUNCE_TRUST_PROXY`; Dockerfile/compose; Node 22/24/26 CI matrix and `ci-log.yml` gh api fix; Chatbox protocol pin, `POUNCE_LEGACY_DISCOVER=1`, `POUNCE_AGGREGATE_TOOLS=1`.
- **P1:** large-file `ResourceLink` thresholds (512 KiB modern / 1 MiB legacy); opt-in `POUNCE_STREAM_BODIES=1`; `POUNCE_AUTO_PROTOCOL=1`; arbitrary validated `Mcp-Param-*` forwarding; optional `POUNCE_AUTH_401=1` and `POUNCE_GET_TIMEOUT_MS`; deployment docs for Docker, Tailscale Serve, Cloudflare Tunnel + Access, reverse proxies and PaaS.
- **P2 deferred:** standalone binary spike (Bun/Deno compile or Node SEA), Go/Rust rewrite evaluation, optional ETag cache and upstream tool-semantics work are recorded in `docs/ROADMAP.md` and are **not** part of 1.0.8.

### Upgrade

Nothing to do for an existing Worker built from `main`: the deploy picks up `wrangler.toml`. For a manual deploy:

```sh
npm ci && npm run deploy
```

### Verify

```sh
curl -s -o /dev/null -w '%{http_code}\n' https://<worker>/health   # 200
curl -s -o /dev/null -w '%{http_code}\n' https://<worker>/mcp      # 401
```

Then read a file from a SHA-256 repository through the client: the answer starts with `successfully downloaded text file (SHA: …) — verified by Pounce`; a large file returns a `ResourceLink`.

### Limits

- A PAT is still required, still belongs in the client, and is still the only authorization.
- Keep-alive cannot prevent all client or upstream timeouts, session expiry or network failures.
- The SHA-256 fallback is read-only and opt-in; large files return a `ResourceLink` with a short-lived download URL.
- `POUNCE_STREAM_BODIES=1` skips normalization/SHA-256 candidate detection for bodies over 1 MiB.
- Pounce is a proxy, not a replacement for the official GitHub MCP server.
