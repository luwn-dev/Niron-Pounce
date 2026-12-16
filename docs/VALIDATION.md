# Release gates
- Automated Node tests: proxy routing, request limits, authorization, CORS, session forwarding, error sanitization, header normalization, SSE byte splits, timeout, cancellation, slow consumer, local HTTP bridge, Worker entrypoint.
- Benchmark on Node v24.24.0, Linux x86_64, 10,000 iterations after 1,000 warmups; mocked upstream and response consumption included: direct p50/p95/p99 0.0056/0.0133/0.0982 ms; Pounce 0.0256/0.1394/0.3872 ms. No network and no Cloudflare CPU measurement. Reproduce with npm run bench.
- Still required for 1.0.0: real GitHub PAT initialization, tools/list and read-only call in a test repo, write operation only in disposable repo, compare direct connection with normalization enabled/disabled, Chatbox Android and Desktop, deployed Cloudflare Workers free-tier validation (long SSE and timeout), Windows launch on actual machine, final security review.
- SSE heartbeat is not a guarantee of application-level timeout prevention.
- Wrangler dry-run build: 12.31 KiB / gzip 3.91 KiB (12,603 bytes in dist/index.js). Strict TypeScript check passed.
- Workerd integration with mocked GitHub: health, header normalization, session ID, fragmented SSE, idle heartbeat. Run npm run build followed by npm run test:worker.
- Review fixes: CR-only SSE separator heartbeat and HTTP 413 on chunked oversized local POST. npm audit reported zero known vulnerabilities at test time.

- GitHub Actions: [Linux, Windows, macOS success on RC code](https://github.com/luwn-dev/Niron-Pounce/actions/runs/49824092010). Actual Chatbox/production deployment still unverified.
