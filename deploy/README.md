# Deploying Restrudel (roadmap A6)

```
your.domain.com ──HTTPS (Caddy, auto-TLS)──┐
                                            ├─ /            → app/frontend/dist  (static)
                                            ├─ /ws /api /healthz → Node backend :8787 (systemd)
                                            └─ backend ──HTTPS──▶ RunPod Serverless (GPU)
```

Nothing GPU-related runs on this server — the model lives on RunPod; the
server runs only the backend and Caddy, both as systemd services (start on
boot, restart on crash, logs in journald).

## First deploy

1. Get the code onto the server (rsync or git clone), e.g. `/home/<user>/restrudel`.
2. Point your domain's **A record** at the server's IP.
3. Run the setup:

```bash
sudo DOMAIN=your.domain.com ./deploy/setup_server.sh
```

On the first run it creates `app/backend/.env` as a template and stops — fill
in `RUNPOD_API_KEY`, `RUNPOD_ENDPOINT_ID`, `ANTHROPIC_API_KEY`, then run it
again. It installs Node 20, ffmpeg, Caddy, the Python venv (`mido`), all npm
deps, builds the frontend, installs + starts both services, and health-checks
the result.

## Updating

```bash
# from your machine: sync the code, then re-run the script on the server
rsync -avz --delete --exclude '.git' --exclude 'node_modules' --exclude '.venv' \
  --exclude 'models' --exclude 'datasets' --exclude 'dataset' --exclude 'runs' \
  --include 'app/frontend/public/examples/*.mp3' \
  --exclude '*.wav' --exclude '*.mp3' --exclude '.claude' --exclude '.env' \
  ./ user@server:/home/user/restrudel/
ssh user@server 'cd restrudel && sudo DOMAIN=your.domain.com ./deploy/setup_server.sh'
```

(`--delete` mirrors code but leaves everything excluded untouched: the
server-installed dirs `node_modules` and `.venv`, and the server's own
`app/backend/.env` with the keys.)

## Limits

Every conversion costs GPU and LLM time, so the backend limits how much is used.
A visitor is a network address (IPv6: the /64 network). Counts live in memory and
are never logged; a restart sets them to zero.

| what | default | variable in `app/backend/.env` |
|---|---|---|
| conversions per visitor and hour | 20 | `LIMIT_CONVERSIONS_PER_HOUR` |
| regenerations per visitor and hour | 40 | `LIMIT_REGENERATIONS_PER_HOUR` |
| uploads per visitor and hour | 30 | `LIMIT_UPLOADS_PER_HOUR` |
| conversions per day, all visitors | 300 | `LIMIT_CONVERSIONS_PER_DAY` |
| regenerations per day, all visitors | 600 | `LIMIT_REGENERATIONS_PER_DAY` |
| running at once: all / one visitor | 8 / 3 | – (`config.mjs`) |
| uploads arriving at once / stored | 4 / 2 GB | – (`config.mjs`) |

- Lower the two daily numbers if the bill is too high; `0` closes the demo.
- The backend counts requests, not dollars. Set a **spending limit at RunPod and
  at Anthropic** as well: that is the only hard stop.
- The visitor's address comes from Caddy (`X-Forwarded-For`), so the backend
  listens on 127.0.0.1 only. If you ever put another proxy in front of Caddy
  (Cloudflare, for example), change `visitorOf` in `src/limits.mjs` too: it would
  take all visitors for one.

## Who may open a socket

Another website could otherwise run conversions on our budget from its own
visitors' browsers: a WebSocket handshake is not stopped by the browser and has
no CORS preflight. So `/ws` and `/api/upload` compare the request's `Origin`
with the `Host` it was addressed to and refuse a mismatch with **403**
(`src/lib/origin.mjs`). Three things follow:

- **Caddy must pass the Host header through** — it does by default. A proxy that
  rewrites `Host` to `127.0.0.1:8787` would refuse every visitor; the log line
  then reads `refused a socket on /ws from origin https://…`.
- `ALLOWED_ORIGINS` adds exceptions (default: Vite's dev server on :5173, which
  `npm run dev` needs). `ALLOWED_ORIGINS=` drops them on a production server.
- Requests without an `Origin` stay allowed — `curl`, the health check and the
  tests are programs, and a browser always sends one.

## Operations

| what | how |
|---|---|
| backend logs (live) | `journalctl -u restrudel-backend -f` |
| restart after .env change | `sudo systemctl restart restrudel-backend` |
| service status | `systemctl status restrudel-backend caddy` |
| health check | `curl -s localhost:8787/healthz` |
| Caddy/TLS logs | `journalctl -u caddy -f` |

## Files

- `setup_server.sh` — the idempotent one-shot installer (re-run after updates).
- `restrudel-backend.service` — systemd unit template (`__APP_DIR__`,
  `__RUN_USER__` substituted at install).
- `Caddyfile` — vhost template (`__DOMAIN__`, `__APP_DIR__` substituted):
  static SPA with `index.html` fallback, `/ws` + `/api/*` + `/healthz`
  proxied to the backend, automatic HTTPS.
