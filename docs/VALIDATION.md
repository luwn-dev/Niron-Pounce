# Release gates

- Automated Node tests: proxy routing, request limits, authorization, CORS, session forwarding, error sanitization, header normalization, SSE byte splits, timeout, cancellation, slow consumer, local HTTP bridge, Worker entrypoint, SHA-256 fallback, large-file ResourceLink, host/trust-proxy, legacy discover, tools/list aggregation, auto protocol, auth401, GET timeout and streamed bodies.
- Benchmark on Node v24.24.0, Linux x86_64, 10,000 iterations after 1,000 warmups; mocked upstream and response consumption included: direct p50/p95/p99 0.0056/0.0133/0.0982 ms; Pounce 0.0256/0.1394/0.3872 ms. No network and no Cloudflare CPU measurement. Reproduce with npm run bench.
- SSE heartbeat is not a guarantee of application-level timeout prevention.
- Wrangler dry-run build: 12.31 KiB / gzip 3.91 KiB (12,603 bytes in dist/index.js). Strict TypeScript check passed.
- Workerd integration with mocked GitHub: health, header normalization, session ID, fragmented SSE, idle heartbeat, SHA-256 fallback. Run npm run build followed by npm run test:worker.
- Review fixes: CR-only SSE separator heartbeat and HTTP 413 on chunked oversized local POST. npm audit reported zero known vulnerabilities at test time.
- GitHub Actions: [Linux, Windows, macOS success on RC code](https://github.com/luwn-dev/Niron-Pounce/actions/runs/49824092010).

## RC.2 SHA-256 regression
- 27 Node tests passed on Linux, strict TypeScript and Wrangler dry-run (23.90 KiB / gzip 7.00 KiB) passed.
- Workerd integration also exercises the SHA-256 recovery with mocked GitHub MCP and REST responses.
- Independently recomputed the Git SHA-256 of the existing Niron-Puppy README from its API-returned bytes; it matches the reported blob ID. The actual PAT/Chatbox/production Worker path was validated later, see 1.0.0 below.
- Recovery is explicitly opt-in and returns the original error for mismatched hashes, symlink/submodule entries, access errors and unrecognized replies.

## RC.3 write compatibility investigation (2026-12-16)

- Live GitHub Contents API via the repository connector on disposable branch [test/sha256-write-20261216](https://github.com/luwn-dev/Niron-Pounce/tree/test/sha256-write-20261216): created a temporary probe file, read its 64-character blob SHA, updated using that SHA, read and verified new content, attempted an update using the old SHA (409, file unchanged), deleted the probe using its current SHA (404 on subsequent read). No target project files or main were modified during the probe; the test branch is retained for audit. Its final tree hash equals the original base tree.
- Creation commit `7f13d3115beafd864eb7a5836b1e098a45a92087c0127669d7e0680e664a713b`; update `dd83946b586d23d3736f7520bb5ca9099b8731d0ec0f7663435ae72be34fb2c3`; cleanup `1ec08f1dcedd8c8f5903dcf38fb986a1461ff5bf118ee920f7c7be634be29ba0`.
- Current upstream source validates existing-file writes by exact blob SHA comparison; no SHA-1-only validation there. Known #2133 was fixed in #2134. The open SHA-256 fix #4067 concerns reads/ref handling.
- Regression tests: modern/legacy recovered read output, exact write requests including SHA-256, unchanged error/status responses and no write retry/REST recovery. This proves Pounce behavior with mocks; the live test was direct REST via connector, not Chatbox with a user PAT.

## 1.0.0 live verification (2026-12-16)

- Cloudflare Worker deployment (main, version from `79ae56a1` onward) behind the Chatbox MCP client: directory listings (`get_file_contents` on a folder) and verified file reads (`chain.md`, `README.md`, `vendor/genesis/unified/README.md`) returned "successfully downloaded text file (SHA: …) — verified by Pounce" with matching 64-character blob IDs.
- Root cause of the earlier silent no-op: `wrangler deploy` removed the dashboard-created plaintext `POUNCE_SHA256_FALLBACK`; the flag now lives in `wrangler.toml` `[vars]`. Confirmed by the in-band `[pounce:fallback:…]` diagnostics before the fix.
- Worker hardening landed in the same cycle: no exception escapes the fetch handler (JSON 500 + `x-pounce-error`), null-body replies for 204/205/304, exception-safe reader release, header-timeout cleanup, stream setup failure cancels upstream, redacted log lines.
- Not executed in the authoring environment: `npm test`/`npm run typecheck`/`npm run test:worker` (no Node available there); CI and the release workflow run them on every push and tag.

## 1.0.8 validation (2026-12-19)

- P0/P1 changes: version 1.0.8, 5 MiB default body limit, 300 s default header timeout, large-file `ResourceLink` without `structuredContent` duplication, `_meta`-aware structured detection, host/trust-proxy support, Dockerfile/compose, Node 22/24/26 CI matrix, `ci-log.yml` gh api publish, Chatbox protocol pin/legacy discover/tools aggregation, auto protocol, `Mcp-Param-*` forwarding, optional auth401/GET timeout/streamed bodies, deployment docs.
- Local gates: `npm test` (57 tests), `npm run typecheck`, `npm run build`, `npm run test:worker`, `npm run bench`, `docker build` and container `/health` smoke.
- P2 items (standalone binary spike, Go/Rust rewrite evaluation, optional ETag cache) are deferred in `docs/ROADMAP.md` and are not part of 1.0.8.
