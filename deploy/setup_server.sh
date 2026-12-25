#!/usr/bin/env bash
# One-shot Ubuntu server setup for the Restrudel app (roadmap A6).
#
#   sudo DOMAIN=your.domain.com ./deploy/setup_server.sh
#
# Optional overrides:
#   RUN_USER=<user>   the account that owns and runs the app   (default: the sudo caller)
#   APP_DIR=<path>    where the repo lives                     (default: /home/$RUN_USER/restrudel)
#
# Idempotent: safe to re-run after a code update (it re-installs deps, rebuilds
# the frontend, and restarts the services). The app itself is expected to be at
# APP_DIR already (rsync or git clone) — this script does not fetch code.
#
# What it sets up, and why a systemd service instead of a boot script:
# systemd restarts the backend on crash, orders it after the network, journals
# its logs (journalctl -u restrudel-backend), and starts it on boot — a
# boot-time script does only the last of those.
set -euo pipefail

DOMAIN="${DOMAIN:?usage: sudo DOMAIN=your.domain.com $0}"
RUN_USER="${RUN_USER:-${SUDO_USER:?run with sudo}}"
APP_DIR="${APP_DIR:-/home/$RUN_USER/restrudel}"
NODE_MAJOR=26   # at least 22.13: older versions have no node:sqlite, and conversions would live in memory only

say() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }

[[ $EUID -eq 0 ]] || { echo "run with sudo"; exit 1; }
[[ -f "$APP_DIR/app/backend/src/server.mjs" ]] || {
  echo "no app found at $APP_DIR — rsync/clone the repo there first"; exit 1;
}

# ---------------------------------------------------------------- packages ---
say "system packages (ffmpeg, python, build tools)"
apt-get update -q
apt-get install -y -q curl git ffmpeg python3-venv python3-pip debian-keyring \
  debian-archive-keyring apt-transport-https ca-certificates

if ! command -v node >/dev/null || [[ "$(node -v | cut -c2-3)" -lt $NODE_MAJOR ]]; then
  say "Node.js $NODE_MAJOR (NodeSource)"
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
  apt-get install -y -q nodejs
fi

if ! command -v caddy >/dev/null; then
  say "Caddy (official apt repo)"
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
    | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
    > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -q && apt-get install -y -q caddy
fi

# ------------------------------------------------------------- app installs ---
say "app dependencies (as $RUN_USER)"
sudo -u "$RUN_USER" bash -euo pipefail <<APP
cd "$APP_DIR"

# Submodule (no-op when the tree came via rsync with the files already present)
if [[ -d .git ]] && [[ ! -f vendor/MIDI-To-Strudel/Midi-to-Strudel.py ]]; then
  git submodule update --init vendor/MIDI-To-Strudel
fi

( cd app/backend  && npm ci --omit=dev )
( cd data_gen     && npm ci )                       # Strudel engine for validation
( cd app/frontend && npm ci && npm run build )      # static files for Caddy

# Python for MIDI-To-Strudel (its only dep is mido). The backend finds this
# via PYTHON_BIN, or the default APP_DIR/.venv/bin/python.
if [[ ! -x .venv/bin/python ]]; then python3 -m venv .venv; fi
.venv/bin/pip install -q --upgrade pip mido
APP

# --------------------------------------------------------------------- .env ---
ENV_FILE="$APP_DIR/app/backend/.env"
if [[ ! -f "$ENV_FILE" ]]; then
  say "creating $ENV_FILE template — FILL IN THE KEYS, then re-run"
  sudo -u "$RUN_USER" tee "$ENV_FILE" >/dev/null <<'ENV'
# Restrudel backend — secrets live here, never in git.
# Only the page this server serves itself may open a socket (deploy/README.md).
# The systemd unit sets NODE_ENV=production, which is what keeps the
# development addresses out; a backend started by hand needs PRODUCTION=1.
TRANSCRIBER=runpod
RUNPOD_API_KEY=
RUNPOD_ENDPOINT_ID=
RUNPOD_MODEL_VERSION=v2mix_s42-20260722
ANTHROPIC_API_KEY=
CODEGEN=m2s+polish
ENV
  chmod 600 "$ENV_FILE"
  exit 1
fi
chmod 600 "$ENV_FILE"

# ------------------------------------------------------------------ systemd ---
say "systemd service: restrudel-backend"
sed -e "s|__APP_DIR__|$APP_DIR|g" -e "s|__RUN_USER__|$RUN_USER|g" \
  "$APP_DIR/deploy/restrudel-backend.service" \
  > /etc/systemd/system/restrudel-backend.service
systemctl daemon-reload
systemctl enable --now restrudel-backend
systemctl restart restrudel-backend

# -------------------------------------------------------------------- caddy ---
say "Caddy vhost for $DOMAIN"
mkdir -p /etc/caddy
CADDYFILE=/etc/caddy/Caddyfile
# Does this server serve anything else? The names of the sites in the file, without ours and the welcome page of the package.
OTHER_SITES=$(grep -E '^[^[:space:]#{}(].*\{[[:space:]]*$' "$CADDYFILE" 2>/dev/null \
  | sed -E 's/[[:space:]]*\{[[:space:]]*$//' | grep -vxF -e "$DOMAIN" -e ':80' || true)
if [[ -n "$OTHER_SITES" ]]; then
  echo "$CADDYFILE has other sites too, so it stays as it is: $(paste -sd' ' <<<"$OTHER_SITES")"
  echo "compare its part for $DOMAIN with deploy/Caddyfile yourself"
else
  if [[ -f "$CADDYFILE" ]]; then cp -p "$CADDYFILE" "$CADDYFILE.before"; fi
  sed -e "s|__DOMAIN__|$DOMAIN|g" -e "s|__APP_DIR__|$APP_DIR|g" \
    "$APP_DIR/deploy/Caddyfile" > "$CADDYFILE"
fi
# The caddy user must be able to read the built frontend under /home/<user>/
usermod -aG "$RUN_USER" caddy 2>/dev/null || true
chmod g+x "/home/$RUN_USER"
systemctl enable caddy
systemctl reload caddy 2>/dev/null || systemctl restart caddy

# ------------------------------------------------------------------- verify ---
say "verifying"
HEALTH=$(curl -fsS --retry 20 --retry-delay 1 --retry-connrefused http://127.0.0.1:8787/healthz || true)
if [[ "$HEALTH" == *'"ok":true'* ]]; then
  echo "backend: OK (http://127.0.0.1:8787/healthz)"
else
  echo "backend: NOT healthy — check: journalctl -u restrudel-backend -n 50"; exit 1
fi
if [[ "$HEALTH" == *'"storage":"disk"'* ]]; then
  echo "storage: OK (a restart loses no conversion)"
else
  echo "storage: conversions are in memory only, a restart loses them — check: journalctl -u restrudel-backend -n 50"
fi
systemctl is-active --quiet caddy && echo "caddy: OK" || { echo "caddy: NOT running"; exit 1; }

# ---------------------------------------------------------------- examples ---
# Has every example song converted that nobody has converted yet, or only an
# older converter. Costs a few cents at most (deploy/README.md, "The examples").
say "the examples (a sleeping GPU needs a few minutes)"
sudo -u "$RUN_USER" bash -c "cd '$APP_DIR/app/backend' && npm run --silent examples" \
  || echo "examples: not all of them open at once yet. Whoever takes one has to wait for it, as for any other song. Try again: npm run examples in app/backend"

say "done — https://$DOMAIN (DNS A record must point here; Caddy fetches the cert on first hit)"
echo "logs:   journalctl -u restrudel-backend -f"
echo "update: rsync the repo, then re-run this script"
