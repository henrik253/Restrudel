#!/bin/bash
# backend.sh — the backend of the browser tests: it talks to the fake GPU, which
# also plays the language model (fake_gpu.mjs), so no key is needed and nothing is
# paid. It keeps its conversions in a data folder of its own.
# Whenever it ends it is started again after three seconds, as systemd does it on
# the server (Restart=on-failure, RestartSec=3). `server-restart` ends it, by the
# process id in $OUT_DIR/backend.pid.
#
# It has no limits, or, from the next start on, those that stand in
# $OUT_DIR/limits (the step {limits} in drive.mjs writes them).
#
# Environment: OUT_DIR (default ./out), CUT_SLEEP (seconds the server cuts,
# default 8: long enough to reload the page inside it), and whatever the backend
# itself reads.
set -u
DIR=$(cd "$(dirname "$0")" && pwd)
OUT=${OUT_DIR:-$DIR/out}
mkdir -p "$OUT"

export TRANSCRIBER=runpod RUNPOD_BASE_URL=http://127.0.0.1:9099 RUNPOD_ENDPOINT_ID=fake RUNPOD_API_KEY=fake
export LLM_PROVIDER=auto ANTHROPIC_BASE_URL=http://127.0.0.1:9099 ANTHROPIC_API_KEY=fake
# Reading a code takes a second, but not next to a browser that draws without a graphics card.
export CHANGE_CHECK_TIMEOUT_MS=30000
export DATA_DIR=${DATA_DIR-$OUT/data}
export FFMPEG_BIN=$DIR/ffmpeg-slow.sh FFMPEG_REAL=${FFMPEG_REAL:-$(command -v ffmpeg)} CUT_SLEEP=${CUT_SLEEP:-8}

SERVER=
trap 'kill $SERVER 2>/dev/null; exit' INT TERM
while true; do
  env $(cat "$OUT/limits" 2>/dev/null || echo LIMITS=off) node "$DIR/../../../backend/src/server.mjs" &
  SERVER=$!
  echo $SERVER > "$OUT/backend.pid"
  wait $SERVER
  echo "the backend has ended (exit code $?), it starts again in 3 s"
  sleep 3
done
