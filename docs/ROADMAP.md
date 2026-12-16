# Implementation plan
1. Proxy core: write tests for exact routes, method/auth/origin rejection, byte-preserving normalization, session headers, limits and redirects; observe failure; implement createProxy(options) -> (Request) => Promise<Response>; run tests.
2. Stream core: write tests for split events, UTF-8 bytes, CRLF, idle, abort and EOF; observe failure; implement withHeartbeat(stream, interval) -> ReadableStream; run tests.
3. Node adapter: test with real localhost HTTP traffic, disconnect, host checks; implement createLocalServer(handler); run suite.
4. Worker adapter and configuration; CI, launch scripts, docs, benchmark, security audit.
5. Verify local and Workers runtime independently; test live GitHub and Chatbox with least-privilege test PAT, publish stable only after gates. No credentials in artifacts.
