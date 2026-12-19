# Deployment

Pounce is a lightweight HTTP/stdio proxy. Choose the deployment that matches the
client and the network; keep the PAT on the client or in a secret store, and use
TLS for anything that leaves loopback.

## Local Node (default)

- **stdio** — best for desktop clients (Roo Code, Claude Desktop, Cursor,
  Windsurf, Continue). No port, no firewall rule. See [CLIENTS.md](CLIENTS.md).
- **HTTP** — `node src/local.ts` or `start.bat` / `start.sh`. Binds
  `127.0.0.1:8787` by default. Use `--host` / `POUNCE_HOST` only when you
  intentionally expose it to a container or a trusted proxy.

## Docker

The image runs Node 24 Alpine, contains no runtime dependencies and runs as the
non-root `node` user.

```sh
docker build -t niron-pounce:1.0.8 .
docker run --rm -p 127.0.0.1:8787:8787 \
  -e POUNCE_HOST=0.0.0.0 \
  -e POUNCE_ALLOWED_HOSTS=127.0.0.1:8787,localhost:8787 \
  -e POUNCE_TOKEN=github_pat_... \
  niron-pounce:1.0.8
```

- **HTTP mode** needs `POUNCE_HOST=0.0.0.0` inside the container; the published
  port stays on `127.0.0.1` unless you deliberately expose it.
- **stdio mode**: `docker run -i --rm --init -e POUNCE_TOKEN=... niron-pounce:1.0.8 --stdio`.
  `--init` helps signal handling; prefer HTTP mode for long-lived sessions
  because a crashed client can leave an orphan container on some Docker Desktop
  setups.
- **Hardening**: `--read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges`.
  The proxy does not write files.
- **Multi-arch**: `docker buildx build --platform linux/amd64,linux/arm64 -t <registry>/niron-pounce:1.0.8 .`
- **Compose**: `POUNCE_TOKEN=... docker compose up -d` uses `docker-compose.yml`
  with `init`, read-only rootfs, healthcheck and loopback port publishing.
- **Podman**: no OAuth callback is used (PAT only), so the podman OAuth issue
  does not apply. Publish the port and set `POUNCE_HOST=0.0.0.0` as with Docker.

## Tailscale Serve

Tailscale Serve gives tailnet devices private HTTPS to a local HTTP backend.
Tailscale Serve only supports `http://127.0.0.1` as the proxy target.

```sh
# Pounce on loopback
POUNCE_TOKEN=... node src/local.ts --port 8787

# In another terminal: private HTTPS on the tailnet
tailscale serve --bg https / http://127.0.0.1:8787
```

The client uses `https://<machine>.<tailnet>.ts.net/mcp`. Because the Host
header is the tailnet name, allow it:

```sh
POUNCE_ALLOWED_HOSTS=<machine>.<tailnet>.ts.net node src/local.ts --port 8787
```

If Tailscale terminates TLS and forwards `X-Forwarded-Host`, set
`POUNCE_TRUST_PROXY=1` only when the listener is reachable exclusively through
Tailscale. Do not use Tailscale Funnel for a PAT-bearing endpoint unless you add
an independent access-control layer; Funnel is public.

## Cloudflare Tunnel + Access

`cloudflared` exposes a local HTTP server through Cloudflare without a public IP.
Put Cloudflare Access in front of the hostname so only your identity can reach
it.

```sh
cloudflared tunnel --url http://127.0.0.1:8787
```

Set `POUNCE_ALLOWED_HOSTS=<public-hostname>` (and `POUNCE_TRUST_PROXY=1` if the
tunnel forwards `X-Forwarded-Host`). Keep the PAT in the client; Access protects
the endpoint, not the GitHub token.

## Reverse proxy (Caddy / Nginx / Traefik)

Terminate TLS at the proxy, forward to `127.0.0.1:8787`, and set:

```sh
POUNCE_ALLOWED_HOSTS=mcp.example.com
POUNCE_TRUST_PROXY=1
```

Only enable `POUNCE_TRUST_PROXY` when the proxy is the only path to the listener.
Add authentication/rate limiting at the proxy if the endpoint is not private.

## Cloudflare Workers

The existing Worker deployment is the simplest always-on remote option: no
server, no Node runtime, global edge. `wrangler.toml` ships
`POUNCE_SHA256_FALLBACK = "1"` and `POUNCE_HEADER_TIMEOUT_MS = "300000"`.
Cloudflare Workers accepts request bodies up to 100 MB on Free/Pro; the proxy's
own default is 5 MiB. Use Cloudflare Access or a custom domain with TLS.

## Container hosts / PaaS

Any platform that runs a Docker image works: Fly.io, Render, Railway, Koyeb,
Google Cloud Run, Azure Container Apps, AWS App Runner/ECS. Set:

- `POUNCE_HOST=0.0.0.0`
- `POUNCE_ALLOWED_HOSTS=<public-hostname>`
- `POUNCE_TOKEN` as a secret (or mount a token file)
- `POUNCE_HEADER_TIMEOUT_MS=300000`
- healthcheck on `/health`

Watch cold starts and platform request timeouts for long `push_files` calls.

## Security checklist

- Use a fine-grained PAT with the minimum repository and scope access.
- Never put a PAT in argv, shell history, logs or a committed config file; use
  `POUNCE_TOKEN_FILE` or a secret manager.
- Use TLS for any non-loopback listener (Tailscale Serve, Cloudflare Tunnel,
  reverse proxy, PaaS).
- Keep `POUNCE_ALLOWED_HOSTS` narrow; do not use wildcards.
- Enable `POUNCE_TRUST_PROXY` only behind a trusted proxy.
- Keep `POUNCE_SHA256_FALLBACK` off where MCP information-flow/lockdown policies
  are required.
- Do not expose the loopback HTTP server directly to the Internet.
