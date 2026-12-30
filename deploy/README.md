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
again. It installs Node 26, ffmpeg, Caddy and all npm deps, builds the frontend,
installs + starts both services, and health-checks the result.

Node 26 is supported until April 2029. A server that still has an older version
gets the new one from the script. The backend itself also starts on Node 20, but
keeps conversions in memory there: `node:sqlite` needs 22.13.

## Updating

Get the new code into the folder, then run the same script again. It keeps
`app/backend/.env`. On a server with a git clone:

```bash
cd ~/restrudel && git pull && sudo DOMAIN=your.domain.com ./deploy/setup_server.sh
```

Or from your machine, with rsync:

```bash
# sync the code, then re-run the script on the server
rsync -avz --delete --exclude '.git' --exclude 'node_modules' --exclude '.venv' \
  --exclude 'models' --exclude 'datasets' --exclude 'dataset' --exclude 'runs' \
  --include 'app/frontend/public/examples/*.mp3' \
  --exclude '*.wav' --exclude '*.mp3' --exclude '.claude' --exclude '.env' \
  ./ user@server:/home/user/restrudel/
ssh user@server 'cd restrudel && sudo DOMAIN=your.domain.com ./deploy/setup_server.sh'
```

(`--delete` mirrors code but leaves everything excluded untouched: the
server-installed `node_modules`, and the server's own `app/backend/.env` with the
keys.)

Since 2026-12-28 the server needs no Python: our own program writes the code. An
update from before that needs nothing by hand. What is left of the tool that did it,
the folders `vendor/` and `.venv/`, is not used any more, and you can delete it. (`git
pull` may say that it could not remove `vendor/MIDI-To-Strudel`.)

What `.env` says stays valid, also when the default has changed. One that was made
before 2026-12-28 names `LLM_MODEL=claude-haiku-4-5`. The default is `claude-haiku-5-5`
now, at a tenth of the price per token: change that line, or take it out, and start the
service again.

### From a version of July 2026 or older

Look at these once, before the first update:

- **Copy `app/backend/.env` to a place outside the folder.** An `rsync --delete`
  without the excludes above deletes it.
- **Node:** the script replaces the server's Node by version 26. If other
  programs on this server use Node, look at them first.
- **Caddy:** when `/etc/caddy/Caddyfile` has other sites too, the script leaves it
  as it is and says so. Otherwise it writes the file anew and keeps the old one as
  `Caddyfile.before`.
- **The GPU worker** has an image of its own (`app/gpu-worker/README.md`), and an
  older one goes on working: the backend notices that it does not know the genre
  router, asks for the fine-tuned model instead and says so in the log.
- **The examples:** at its end the script has the two examples of the start page
  converted, by the GPU and the language model like any song. That needs working
  keys in `app/backend/.env`, and an endpoint that may start a worker (a sleeping
  one wakes up by itself). Otherwise the script says so after about ten minutes at
  the most, and everything else is online all the same. Try again with
  `npm run examples` in `app/backend`.
- Conversions that run during this update are lost, later updates lose none (next
  part).

Then convert one song on the page. When it stays at "waiting for a GPU worker",
look at the endpoint in the RunPod console: after two weeks without a request
RunPod sets the number of its workers to 0, and only you can raise it again.

## A restart loses no conversion

An update, `systemctl restart`, a crash, a reboot: the page says "reconnecting …"
for a few seconds, then the conversion goes on. A snippet that is already at the
GPU is not paid twice, because the backend knows the GPU's job id and asks for
that result (RunPod keeps it for 30 minutes). A conversion that goes on does not
count again in the limits below.

- When the server died twice during the same conversion, it does not try a third
  time. The visitor reads that the server broke off and can start again.
- **The first update to this version is the exception:** the version before it
  keeps conversions in memory and forgets them when it stops. Pick a quiet
  moment.
- Later updates lose nothing. Only while the script installs packages, a
  conversion can come out without the language model's part: then the visitor
  gets the code as the converter wrote it.
- `curl -s localhost:8787/healthz` must say `"storage":"disk"`, and the script
  checks it. With `"memory"` conversions still work, but a restart loses what is
  running, and the last conversions from before stay in `restrudel.db`. The log
  says why: `journalctl -u restrudel-backend | grep -E 'in memory only|cannot write'`.
  Repair it and restart, or stop the backend and delete the folder below.

## The examples

The start page offers a few recordings. The marked part of each is converted
once; from then on it opens at once, without the GPU, the language model or a
wait, also when the limits are used up, the money too, or the GPU is down.
Everything else about them (another part, guidance, another model) is a normal
conversion.

- `setup_server.sh` has them converted at its end: `npm run examples` in
  `app/backend`, as the account of the backend. It asks for those that have no
  answer yet, and for those that another checkpoint, language model or converter
  has made, and prints what came of each one. An answer costs about 1 to 4 cents
  (an estimate, most of it for waking up the GPU). It counts in the limits for all
  visitors together, in none for a single one, and the last line says how much of
  the money is used now. When it fails, or the money of the day is used up, the
  deploy goes on, and the first visitor waits as for any other song. What is there
  stays, so call it again later.
- `npm run examples -- --again` asks for all of them again,
  `npm run examples -- --again fur-elise` for one. **Look at the code after such a
  run**, because every visitor gets it: open the example on the page.
- Ask for all of them again when a new image of the GPU worker is online, or a
  checkpoint has come onto its network volume. The server cannot see that, and the
  genre router may choose another model for a piano piece then.
- Raise `CONVERTER` in `src/examples.mjs` when the code of the converter itself
  got better. Until the next `npm run examples` visitors keep the old answer.
- A new recording, another part or an example that is taken off the list makes
  its old answer go with the next start. A missing file or a mistake in the list
  does not: the log says what is left out, and after the repair the answer is
  there again. How to add a song: `app/frontend/public/examples/README.md`.
- `curl -s localhost:8787/healthz` says how many are on the list and how many
  open at once.

## What is stored, and for how long

Everything is in `/var/lib/restrudel`. systemd creates the folder, and only the
account of the backend can read it.

| what | gone |
|---|---|
| uploaded songs (`uploads/`) | one hour after their last use |
| conversions: name of the song, guidance, snippet, notes, code, and for a change in words the visitor's own code and wish (`restrudel.db`) | one hour after they ended |
| the answers of the example songs: notes and code (`restrudel.db`) | when the recording, its part or the answer is replaced |
| one row of numbers per step: which step, start, duration, error code, model, tokens, GPU time, estimated cost (`restrudel.db`) | after 90 days (`KEEP_NUMBERS_DAYS`, 31 at least: the limit for a month counts them) |
| the visitor's network address | never stored |

- What is deleted from the database is overwritten, not only marked as free. Its
  log (`restrudel.db-wal`) is cut off within a minute.
- What cannot be deleted at once is deleted a few minutes later. A damaged
  database is deleted as a whole, and a new one begins.
- A backend that is switched off deletes nothing. At its next start it first
  removes what is older than the hour.
- The numbers hold nothing of a song. They name the conversion by its random id.
- **Leave this folder out of backups.** A copy would keep songs longer than the
  hour. Nothing in it is needed to set up a new server.
- Going back to a version from before December 25, 2026: delete the folder by
  hand. That version does not know it, so the last songs would stay there.
- Going back to a version from before the examples had answers (the database says
  `PRAGMA user_version` 2, that version knows 1): stop the backend and delete the
  folder as well. Otherwise it works from memory only, and says so in the log.

## What a conversion takes and costs

```bash
cd app/backend && npm run stats -- --days 7    # on the server
```

prints a table per day (conversions, failed, rewrites, examples that opened at
once, cost) and per step (how many, failed, median and 90th percentile), how the
AI's clean-ups have ended, the errors by their code, and what the limits below have counted: "The limits count
$0.21 of $1 in the last 24 hours, $1.80 of $10 in the last 30 days." Run it as the
account of the backend, at any time.

The table "tempo" says how well the GPU worker has guessed the speed of the songs:
`as_said`, `corrected` (a little, by the notes), `another_beat` (it had counted other
notes as the beat, for example those on every third eighth), `typed` (by the visitor).

A clean-up ends in one of these words: `same` (it plays the same), `repaired` (the same
after one correction), and for the visitor without a clean-up `notes_changed`,
`not_valid` (the code did not run), `cut_off`, `refused` or `unavailable`.

The cost is an **estimate**: GPU seconds times `GPU_USD_PER_HOUR` (0.75), plus
tokens times the prices in `src/llm/prices.mjs`. The seconds that RunPod bills
while a worker waits for the next job are not in it. When a price is not known,
the table says how many runs are missing; it does not count them as free. The
limits count such a run with about the most it can have cost, so their sum can be
higher than the one in the table.

## Limits

Every conversion costs GPU and LLM time, so the backend limits how much money that
is, and how often something is used. A visitor is a network address (IPv6: the /64
network). It lives in memory and is never logged or stored.

### In dollars

| what | default | variable in `app/backend/.env` |
|---|---|---|
| all visitors, in any 24 hours | $1 | `LIMIT_USD_PER_DAY` |
| all visitors, in any 30 days | $10 | `LIMIT_USD_PER_MONTH` |
| one visitor, in any 24 hours | a quarter of the day, so $0.25 | `LIMIT_USD_PER_VISITOR` |

- When the money is used up, nothing new is converted, and the page says until
  when. What costs nothing goes on: the pieces of the library, the examples that
  are ready, and code written from the notes without the language model.
- **`LIMIT_USD_PER_DAY=0` and a restart stop everything that costs money.** The page
  then says that the demo is paused.
- A job holds money from its start on: 4 cents for a conversion, 2 for the same
  notes written again, 1 to 6 for a change in words (the longer the code, the more).
  At its end only what it has cost counts. So jobs that run at the same time cannot
  all count on the last cent.
- The sums come from the numbers in the database, so a restart does not begin at
  zero. The share of a visitor does, because nobody writes down whose job it was.
  With `"storage":"memory"` everything begins at zero.
- `curl -s localhost:8787/healthz` says `"budget":"ok"`, or which limit is in the
  way (`"day"`, `"month"`), and on the server itself the sums in dollars.
- **It is an estimate** (see above), and a conversion that is running is not broken
  off. Two ceilings do not depend on this program, so set them as well:
  - **Anthropic:** a monthly spend limit in the console.
  - **RunPod:** no automatic payment ("auto-pay"), so that only what is paid in can
    be spent, and few "max workers" at the endpoint. With 1, the second of two
    songs waits at RunPod, and our estimate counts that wait as if it cost money.
    With 2 both are listened to at the same time, which is what `GPU_AT_ONCE`
    expects. Keep a small balance there: when it
    stays at zero, RunPod may delete the network volume with the checkpoints.

### In numbers

These counts are in memory, and a restart sets them to zero.

| what | default | variable in `app/backend/.env` |
|---|---|---|
| conversions per visitor and hour | 20 | `LIMIT_CONVERSIONS_PER_HOUR` |
| regenerations and changes in words per visitor and hour | 40 | `LIMIT_REGENERATIONS_PER_HOUR` |
| uploads per visitor and hour | 30 | `LIMIT_UPLOADS_PER_HOUR` |
| examples that open at once, per visitor and hour | 200 | `LIMIT_EXAMPLES_PER_HOUR` |
| conversions per day, all visitors | 300 | `LIMIT_CONVERSIONS_PER_DAY` |
| regenerations and changes in words per day, all visitors | 600 | `LIMIT_REGENERATIONS_PER_DAY` |
| code that is to be changed in words | 20,000 characters | – (`config.mjs`) |
| each check of a change in words | 10 seconds | – (`config.mjs`) |
| running at once: all / one visitor | 8 / 3 | – (`config.mjs`) |
| opened examples, all visitors, in the same hour | 1,000 | – (`config.mjs`) |
| uploads arriving at once / stored | 4 / 2 GB | – (`config.mjs`) |

- A conversion that fails because of us (no GPU, no language model, an error of the
  server) does not count as one of the visitor's. Its money does: it was spent.
- An example that is converted already costs nothing and counts in none of the
  other limits. It has two of its own because every opened one takes some room for
  an hour. Beyond 1,000 the oldest go that nobody has worked on.
- A limit has to be a plain number, like `5` or `0.25`; a remark behind `#` is
  fine. With anything else the backend does not start, and the log names the
  setting.
- The visitor's address comes from Caddy (`X-Forwarded-For`), so the backend
  listens on 127.0.0.1 only. If you ever put another proxy in front of Caddy
  (Cloudflare, for example), change `visitorOf` in `src/limits.mjs` too: it would
  take all visitors for one.

## Who may open a socket

Only the page this server serves itself may open a socket on `/ws` or upload a
track to `/api/upload`. A page from any other origin is refused with **403**
(`src/lib/origin.mjs`), so the GPU budget stays ours. Three things follow for a
deploy:

- **Caddy must pass the public address of the request through to the backend** —
  it does by default. A proxy that rewrites it to `127.0.0.1:8787` would refuse
  every visitor instead; every refusal is logged.
- `ALLOWED_ORIGINS` is the list of *other* origins that may talk to the backend.
  On a real server it is **empty by default**: the development addresses that
  `npm run dev` needs are added only while the backend is not in production.
  Production means `NODE_ENV=production` — `restrudel-backend.service` sets it —
  or `PRODUCTION=1` in `app/backend/.env` for a backend started some other way.
  Set `ALLOWED_ORIGINS` only to add a second site of your own.
- Requests that name no page at all stay allowed: `curl`, the health check and
  the tests are programs, and a browser always names the page it came from.

## Operations

| what | how |
|---|---|
| backend logs (live) | `journalctl -u restrudel-backend -f` |
| restart after .env change | `sudo systemctl restart restrudel-backend` |
| service status | `systemctl status restrudel-backend caddy` |
| health check | `curl -s localhost:8787/healthz` |
| numbers of the last week, and how much of the money is used | `npm run stats` in `app/backend` |
| stop everything that costs money | `LIMIT_USD_PER_DAY=0` in `app/backend/.env`, then restart |
| examples: have the missing ones converted | `npm run examples` in `app/backend` |
| Caddy/TLS logs | `journalctl -u caddy -f` |

## Files

- `setup_server.sh` — the idempotent one-shot installer (re-run after updates).
- `restrudel-backend.service` — systemd unit template (`__APP_DIR__`,
  `__RUN_USER__` substituted at install).
- `Caddyfile` — vhost template (`__DOMAIN__`, `__APP_DIR__` substituted): the
  built pages (`/` is the start page, `/classic.html` the earlier one, and an
  address that does not exist shows the start page), `/ws` + `/api/*` +
  `/healthz` proxied to the backend, automatic HTTPS.
