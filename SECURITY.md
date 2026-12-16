# Security

Deploy only to infrastructure you control. Pounce forwards the client-supplied PAT to the fixed official GitHub MCP HTTPS destination — and, only when the SHA-256 fallback is enabled, to read-only `api.github.com` GET endpoints for the single repository named in the validated call. The runtime operator can still inspect traffic. Use a short-lived least-privilege PAT and prefer GitHub's read-only header where applicable.

Application code never writes the Authorization header or request bodies to logs or storage. `console.error` lines (configuration errors, unexpected internal errors) pass through a redaction filter that replaces bearer tokens and long opaque strings. Responses use `Cache-Control: no-store`. Disable platform request/body logging and never share PATs or session IDs in issues.

Local mode binds to `127.0.0.1`, checks `Host`, and rejects browser `Origin` unless an exact origin is configured (`POUNCE_ALLOWED_ORIGIN`, a trailing slash is normalized away). Cloud mode rejects unapproved `Origin` the same way. No arbitrary upstream and no redirect following (`redirect: 'manual'`, 3xx become 502). CORS is not an authentication mechanism. Request bodies are bounded (`POUNCE_MAX_BODY_BYTES`, 413 on overflow); no automatic retries; no caching. Transport disconnect closes proxy resources; it does not send an MCP cancellation. Unexpected failures return a JSON-RPC 500 with `x-pounce-error: config|internal` instead of escaping the handler.

Report vulnerabilities privately through the repository owner. Not a security-certified product. Cloud HTTP request quotas and abuse protection remain operator responsibilities.

## SHA-256 fallback

The fallback code default is **off**; the shipped Cloudflare configuration (`wrangler.toml` → `[vars] POUNCE_SHA256_FALLBACK = "1"`) enables it for this repository's Worker. Set it to `0` (and remove it from configuration) to disable; note that `wrangler deploy` drops plaintext variables created in the Cloudflare dashboard, so a dashboard-set toggle silently disappears on the next CI deploy.

When enabled, the fallback runs only after a correlated, exact upstream tool error (`get_file_contents` response with the `malformed Git blob SHA "<64 hex>"` message) for the same JSON-RPC id. It never runs on a permission denial, on non-file tools, on traversal-like paths, or when `X-MCP-Lockdown` is present, and it never covers writes. It uses the same PAT and fixed REST GET paths (`/repos/{owner}/{repo}`, `/git/ref`, `/git/tags`, `/commits`, `/git/trees`, `/git/blobs`) with `redirect: 'manual'`.

It refuses symlinks and submodules (only `100644`/`100755` blob entries), requires non-truncated trees, verifies commit → tree membership and the Git blob SHA-256 of the fetched bytes against the reported value, and bounds everything: file < 1 MiB, tree/commit JSON ≤ 4 MiB, ≤ 16 path segments, 15 s REST timeout, 512 KiB response frame. On any mismatch or REST failure the original upstream error is returned unchanged.

The fallback is not a substitute for MCP-specific information-flow or lockdown policies; do not enable it in deployments that require them. With `POUNCE_DIAG` (default: the fallback value) the requesting client may additionally see a `[pounce:fallback:<reason>]` suffix (`ineligible`, `shape`, `content-shape`, `pattern`, `rest:<status>`) on an unrepaired error; it contains no token or repository data beyond the caller's own request.
