#!/bin/sh
# Starts the test page for the new Restrudel look on your own machine (Mac or Linux).
#
#   ./scripts/try-the-new-frontend.sh          (or: sh scripts/try-the-new-frontend.sh)
#   PORT=5200 ./scripts/try-the-new-frontend.sh   if something already uses the port
#
# Needs Node 18 or newer, and the internet the first time (npm install, the two fonts,
# and Strudel's sounds). No server of ours is called and nothing is uploaded: a song you
# pick stays on your machine, and a small listener in the page writes its code (ALONE=1).
# The real model does that only where the Restrudel server runs. Stop it with Ctrl+C.
set -eu

here=$(cd "$(dirname "$0")/.." && pwd)
front="$here/app/frontend"
port=${PORT:-5173}

[ -d "$front" ] || { echo "No app/frontend next to this script. Run it from inside the repository."; exit 1; }
command -v node >/dev/null 2>&1 || { echo "Node is missing. Get it from https://nodejs.org (the LTS button) and run this again."; exit 1; }
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 18 ] || { echo "Node $(node -v) is too old. Please install Node 18 or newer from https://nodejs.org"; exit 1; }

cd "$front"

# somebody else's server on the same port would answer instead of ours
if ! node -e 'const s=require("net").createServer();s.once("error",()=>process.exit(1));s.listen(+process.argv[1],"127.0.0.1",()=>s.close(()=>process.exit(0)))' "$port" 2>/dev/null; then
  echo "Port $port is already taken by something else. Try:  PORT=5200 $0"
  exit 1
fi

if [ ! -x node_modules/.bin/vite ]; then
  echo "Installing what the page needs. The first time this takes a few minutes."
  if [ -f package-lock.json ]; then npm ci; else npm install; fi
fi

ALONE=1 ./node_modules/.bin/vite --port "$port" --strictPort --logLevel warn &
server=$!
trap 'kill "$server" 2>/dev/null || true' INT TERM EXIT

# wait until our own page answers: the marker makes sure it is ours and not another server
tries=0
until node -e 'fetch("http://127.0.0.1:"+process.argv[1]+"/sketch.html").then(r=>r.text()).then(t=>process.exit(t.includes("src/sketch/main.js")?0:1)).catch(()=>process.exit(1))' "$port" 2>/dev/null; do
  tries=$((tries + 1))
  if ! kill -0 "$server" 2>/dev/null || [ "$tries" -ge 90 ]; then
    echo "The page did not start. Try another port:  PORT=5200 $0"
    exit 1
  fi
  sleep 1
done

echo
echo "  Open this:  http://localhost:$port/sketch.html"
echo
echo "  Choose a song of your own, mark a part and turn it into code, or play an example."
echo "  Here a small listener in the page writes the code, and it misses many notes."
echo "  The real model does it on the website, after the next deploy."
echo

wait "$server"
