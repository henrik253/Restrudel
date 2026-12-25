#!/bin/sh
# A slow ffmpeg, so the backend's "cutting" stage lasts long enough to reload
# the page inside it. Point the backend at this file with FFMPEG_BIN.
# CUT_SLEEP seconds (default 8), then the real ffmpeg with the same arguments.
sleep "${CUT_SLEEP:-8}"
exec "${FFMPEG_REAL:-ffmpeg}" "$@"
