#!/bin/bash
# run.sh NAME [GPU_POLLS] — one browser run, plus the backend lines it caused.
#
#   NAME        a file in steps/ (without .json), e.g. locked-phone
#   GPU_POLLS   how often the fake GPU reports IN_PROGRESS before it answers
#               (4 ≈ a slow transcription, 0 ≈ an instant one)
#
# Environment: OUT_DIR (default ./out), BACKEND_LOG (default $OUT_DIR/backend.log),
# BASE_URL, CHROME_BIN, CHROME_LOCK (a lock file, when only one browser may run
# at a time).
# See README.md for the stack this expects to be running.
set -u
NAME=${1:?usage: run.sh NAME [GPU_POLLS]}
POLLS=${2:-4}
DIR=$(cd "$(dirname "$0")" && pwd)
OUT=${OUT_DIR:-$DIR/out}
LOG=${BACKEND_LOG:-$OUT/backend.log}
mkdir -p "$OUT"
echo "$POLLS" > "$OUT/gpu_polls"
BEFORE=$( [ -f "$LOG" ] && wc -l < "$LOG" || echo 0 )
GPU_BEFORE=$( [ -f "$OUT/gpu.log" ] && wc -l < "$OUT/gpu.log" || echo 0 )

RUN=(node "$DIR/drive.mjs" "$NAME" "$DIR/steps/$NAME.json")
if [ -n "${CHROME_LOCK:-}" ]; then
  OUT_DIR=$OUT timeout 500 flock "$CHROME_LOCK" "${RUN[@]}"
else
  OUT_DIR=$OUT timeout 500 "${RUN[@]}"
fi
CODE=$?

if [ -f "$LOG" ]; then
  echo "--- backend lines caused by this run:"
  tail -n +$((BEFORE + 1)) "$LOG" | tee "$OUT/$NAME-backend.log"
  echo "--- jobs created in this run: $(tail -n +$((BEFORE + 1)) "$LOG" | grep -c 'created')"
  echo "--- snippets sent to the GPU: $(tail -n +$((GPU_BEFORE + 1)) "$OUT/gpu.log" | grep -c ' run -> ')"
fi
exit $CODE
