# Changelog
## 1.0.0-rc.2
- Opt-in SHA-256 file-read recovery for GitHub MCP #4066 on local and Worker transports; verify pinned tree and blob hash, preserve original errors on failure.
- Add JSON/SSE regression and fail-closed tests; document compatibility configuration and limits.
## 1.0.0-rc.1
- Shared GitHub MCP proxy core with PAT passthrough, optional owner/repo header correction and bounded request parsing.
- SSE idle comments at complete event boundaries, cancellation and backpressure.
- Cloudflare Worker and local Node server, Windows and Unix launchers.
- Automated tests, reproducible benchmark and bilingual setup docs.
- Stable release remains gated on actual upstream and client verification.
