# Restrudel App (Phase 7 / Track A)

Upload a song, select a 3–10 s snippet in the waveform editor, get back
editable Strudel code in an embedded REPL. Design:
[docs/application_architecture.md](../docs/application_architecture.md).

```
app/
├─ frontend/   Vite, two pages: the start page on paper (plain JS), and the
│              earlier one at /classic.html (React)
└─ backend/    Node (plain ESM) WebSocket server (jobs, transcription, LLM codegen)
```

The pipeline per conversion:

```
browser: pick a song → it is uploaded once → select 3–10 s
backend: cut the selection with ffmpeg (16 kHz mono WAV, loudest sample at −1 dBFS)
         → transcribe (mock | local | runpod) → note events
         → a program finds their beat, and writes code on it: every note where it was
           heard and as long as it was heard
         → an LLM cleans it up (+ corpus priors + your guidance prompt)
         → both versions are read by the real engine and compared, note for note
browser: code in an embedded <strudel-editor> — play, edit, copy, regenerate
```

“Regenerate” (new guidance/BPM) reuses the cached transcription — only the LLM
stage re-runs, so it is fast and costs no GPU/transcription time.

## Prerequisites

- Node. The newest LTS version is right for everything; at least:

  | Folder | Node | Why |
  |---|---|---|
  | `app/backend/` | 22.13 | `node:sqlite` keeps the conversions over a restart. On Node 20 the server starts too, but forgets them. |
  | `app/frontend/` | 22.18 | The tests are TypeScript, and Node runs that by itself since 22.18 (in line 23 since 23.6). To build the page, Node 18 is enough. |
  | `data_gen/` | 20 | Tested with 20, 22, 24 and 26. |
- `npm install` run in **`data_gen/`** once (installs `@strudel/*`
  and the kabelsalat patch) — the backend packs `data_gen/strudel_eval.mjs` and
  the engine into the sandbox in which it validates generated code.
- `ffmpeg` and `ffprobe` on the `PATH`: the backend cuts the selection with them.
- For `TRANSCRIBER=local`: the repo `.venv` and `models/` (YourMT3) checkouts
  (see `scripts/fetch_yourmt3.py`).
- For real code generation: `ANTHROPIC_API_KEY` in `app/backend/.env`, or a
  logged-in `claude` CLI (headless fallback). `LLM_PROVIDER=fake` needs neither;
  with `LLM_FAKE_DAMAGE=1` or `2` its clean-up changes a note, once or twice.

## Development

Terminal 1 — backend (port 8787):

```sh
cd app/backend
npm install
cp .env.example .env   # optional; defaults are fine for mock mode
npm run dev
```

Terminal 2 — frontend (port 5173, proxies `/ws` to the backend):

```sh
cd app/frontend
npm install
npm run dev
```

Mock mode (`TRANSCRIBER=mock LLM_PROVIDER=fake`) exercises the entire flow with
no Python, no models and no API key. Set `MOCK_DELAY_MS=2000` to see the staged
progress UI.

## Backend

- **Protocol** ([src/protocol.mjs](backend/src/protocol.mjs), mirrored by
  [frontend/src/protocol.ts](frontend/src/protocol.ts)): JSON text frames plus
  one binary frame type for job creation
  (`[u32 header length][JSON header][WAV bytes]`). Job lifecycle:
  `queued → transcribing → generating → done | error`; `job.regenerate` bumps
  `revision` and never re-transcribes: it writes the code from the notes again,
  or, when it carries `code`, changes that text ("Change this code" below);
  `job.subscribe` reattaches after a reconnect and gets the current state resent.
  `job.notes` brings the notes before the code is written. Page and server can be of
  different age, because a page stays open after a deploy: the page says in the address
  of its socket what it knows (`/ws?protocol=2`), the server in its `hello`, and a new
  kind of message only goes to a page that knows it.
- **Jobs** ([src/jobs.mjs](backend/src/jobs.mjs)): TTL-swept (60 min), survive
  socket drops and a restart (next point). A conversion is a list of steps
  ([src/steps.mjs](backend/src/steps.mjs)): cut, listen, tell the page the notes,
  write. One runner measures each, writes down what came out, tells the page, and
  knows what happens when it fails or takes too long.
- **The line in front of the model** ([src/queue.mjs](backend/src/queue.mjs)): two
  snippets at a time go to a GPU (`GPU_AT_ONCE`), one to the model on this machine.
  First come, first served, but one visitor does not fill all places while others
  wait. `job.status` says in `before` how many are in line before this one. A
  conversion whose GPU does not answer twice in a row gives its place to the next
  and goes on asking for its result: the GPU has its snippet already.
- **Store** ([src/store.mjs](backend/src/store.mjs)): jobs, uploads and numbers
  in one SQLite file, through `node:sqlite`, so without a new dependency. The
  folder is `DATA_DIR`, or the one systemd makes for the service. After a start,
  finished jobs are there again and the others go on: the GPU is asked for the
  job it already has, and notes that are there are not transcribed again. A job
  during which the server died twice ends as `interrupted`. Without a folder,
  with a Node older than 22.13, or when the file cannot be opened, everything
  lives in memory as before, and one log line says so. `npm run dev` sets no
  folder; `DATA_DIR=data npm run dev` does. What is stored and for how long:
  [deploy/README.md](../deploy/README.md#what-is-stored-and-for-how-long).
- **Change this code** ([src/codegen/edit.mjs](backend/src/codegen/edit.mjs)):
  "darker bass, softer drums" about the code that stands on the visitor's sheet,
  with everything typed into it. The language model gets that code with numbered
  lines, the wish and the notes as background, and answers with the lines that
  change and nothing else, so every other line stays letter by letter. When a
  piece was marked, only its lines can come out different, whatever the answer
  says. The sandbox runs the new code; a bad answer gets one more try with the
  reason, and then the code stays as it was (`change_failed`). It counts as a
  regeneration in the limits and as `change` in the numbers. The code and the wish
  go to the language model and into no log.
- **Examples** ([src/examples.mjs](backend/src/examples.mjs)): the songs on the
  start page. They are on the server already, so the page names them
  (`example:<id>`) and uploads nothing. The answer to the marked part is kept in
  the store: such a job is `done` at once, and its result says in `madeAt` when it
  was made. Page and backend read the same list,
  [frontend/src/examples.json](frontend/src/examples.json). `npm run examples`
  has them converted ([deploy/README.md](../deploy/README.md#the-examples)); how
  to add one: [public/examples](frontend/public/examples/README.md).
- **Numbers** ([src/lib/measure.mjs](backend/src/lib/measure.mjs)): each step of a
  conversion (`cut`, `queue`, `transcribe`, `convert`, `llm`, `check`) leaves one
  row: how long, which error code, which model, tokens, GPU time, an estimated
  cost, and nothing of the song. `npm run stats` prints the last days as tables,
  and the limits in dollars count the same rows. A cost that nobody knows is
  `null`, never 0.
- **Many songs at once** ([src/run.mjs](backend/src/run.mjs)): `npm run convert`, the same
  steps for a list of songs, without a server. [How to use it](#many-songs-at-once).
- **Models** ([src/models.mjs](backend/src/models.mjs)): a table, and `TRANSCRIBER`
  names the entry that listens: `mock` (deterministic events), `local` (subprocess
  `scripts/yourmt3_transcribe.py`), `runpod` (the GPU worker in `gpu-worker/`). An
  entry says where the model runs, its checkpoints, its licence, what it can hear, how
  many snippets it takes at once and what its GPU costs. **A new model on a GPU is one
  new entry**, when its worker keeps the contract at the top of
  [src/transcribe/gpu.mjs](backend/src/transcribe/gpu.mjs).
- **Beat** ([src/score/grid.mjs](backend/src/score/grid.mjs)): a tempo that is wrong by
  one percent puts the last notes of a clip on another step. So the notes themselves say
  how fast the song is and where it begins, and what the GPU worker has measured is only
  the first guess. A bar gets 16 steps, 12 when the song stands on thirds, and 32 or 24
  when a slow song needs finer ones. A tempo that a visitor types in stays as it is.
  `node test/right_place.mjs` counts how many notes stand in the right place, for eight
  kinds of music, by the tempo that was said and by the notes themselves.
- **Writer** ([src/codegen/write.mjs](backend/src/codegen/write.mjs)): from the notes to
  code, the same every time. One voice per instrument, a line per drum, every length as
  it was heard. It asks the page's own writer for the shortest text
  ([frontend/src/sketch/write.js](frontend/src/sketch/write.js)), so what a visitor gets
  from a recording looks like the pieces in the library. `node test/whole_way.mjs`
  measures beat and writer together: songs of the training data's generator are heard as
  a model hears them, and what the code plays is compared with the song.
- **Clean-up** ([src/codegen/polish.mjs](backend/src/codegen/polish.mjs)), the usual
  way: our own program writes the code, and the language model makes it nicer to read
  and to hear. It may not change the song. So
  [src/score/notes.mjs](backend/src/score/notes.mjs) compares what both codes play in
  two rounds of the song: every pitch, time and length, every drum, the tempo, and whether a note is heard at all (has it a volume, does the page have its
  sound: `src/score/sounds.json`). With a difference the model gets the list of them and
  one more try. After that the visitor gets the code from before, with a sentence that
  says why. A change in words may change notes; the same comparison tells the visitor
  how many.
- **Code from the notes alone** (`llm`, one of the other ways,
  [src/llm/](backend/src/llm/)): port of
  `scripts/midi_to_strudel.py` — per-voice 16th-note grid text, system prompt
  with measured corpus priors (`analysis/results/`), the user's guidance
  spliced in as a style-only block, engine validation + event-density gate
  with up to 3 feedback retries. The `claude` CLI fallback runs without tools
  and in safe mode, because the visitor's guidance is part of its prompt.
- **Sandbox** ([src/sandbox/](backend/src/sandbox/)): validation *executes* what
  the LLM wrote, and the visitor's guidance influences that. The code therefore
  runs in QuickJS, a JavaScript engine compiled to WebAssembly, where it finds
  the Strudel engine and nothing else: no files, network, environment or
  processes, at most 128 MB. Around it is a child process with an empty
  environment and Node's permission flag, killed after 30 s, and after 10 s when
  it checks a change in words. Never evaluate generated code anywhere else on the
  server.
- **Limits**, per visitor (network address) and for all visitors together: how much
  money the GPU and the language model may cost ([src/budget.mjs](backend/src/budget.mjs)),
  and how often something may be used ([src/limits.mjs](backend/src/limits.mjs)).
  Everything that costs money goes through one question, `refused()` in
  [src/connection.mjs](backend/src/connection.mjs): is there room, is there money,
  has this visitor had enough? A refusal uses up nothing, and its sentence says
  until when. From its start on a job holds what it can cost, and at its end only
  what it has cost counts. The defaults:
  [deploy/README.md](../deploy/README.md#limits). `npm run dev` switches them off.
- **Origin** ([src/lib/origin.mjs](backend/src/lib/origin.mjs)): `/ws` and
  `/api/upload` only answer the page the backend serves itself, plus whatever
  `ALLOWED_ORIGINS` lists. That default is empty in production and the two Vite
  addresses outside it, which `npm run dev` needs. Programs that name no page
  are allowed.
- **Faults** ([src/protocol.mjs](backend/src/protocol.mjs) `ERR`): every failure
  travels as a code, and [lib/errors.ts](frontend/src/lib/errors.ts) turns each
  code into one sentence, for both pages. A new code needs a sentence there, or
  `test/error_codes.test.mjs` fails. Messages stay full sentences, so a page
  from before a deploy can show them unchanged.
- Tests: `npm test` (needs `data_gen/node_modules`; in a git worktree the
  tests fall back to the main checkout's `data_gen` automatically). A suite
  without its dependency skips itself, so a green `npm test` can mean nothing
  ran: check the `skipped` line. `node test/many_songs.mjs 200` is for the comparison of
  notes: songs of the training data's generator go through the converter, each is written
  in other words once and damaged once.

## Many songs at once

`npm run convert` in `app/backend` turns a list of songs into code, with the steps of the
website and without its server. It is the test bench: change one thing, run the same songs
again, and see song by song what is different.

```sh
npm run convert -- ~/songs/list.json --out ~/runs/today         # a list
npm run convert -- song.mp3 --start 30 --length 8 --out ~/runs/one   # one song
npm run convert -- --notes ~/runs/today --out ~/runs/new-writer # the notes of a run, written again
npm run convert -- --compare ~/runs/today ~/runs/new-writer     # what has changed
npm run convert                                                 # all options
```

**The list** is JSON, one song per line
([songs.example.json](backend/songs.example.json) has the two recordings of the start page):

```json
[
  { "id": "my-song", "file": "my-song.mp3", "start": 30, "length": 10 },
  { "id": "another", "file": "another.wav", "start": 0, "length": 8, "tempo": 128, "prompt": "darker bass" },
  { "id": "for-the-end", "file": "third.mp3", "start": 12, "length": 10, "locked": true }
]
```

`file` is seen from the list. `tempo` and `prompt` are what a visitor would type. A `locked`
song never runs by accident: only `--locked` runs the locked ones, and only them, and the
report says so. Keep the list, the songs and the runs outside of this repository.

**A run is a folder:** `report.txt` (one line per song), `rows.json` (the same and more, for
programs), `run.json` (version of the program, models, settings, songs; no keys and no
addresses), and in `songs/<id>/` what the model has heard (`notes.json`, `notes.mid`) and the
`code.js`. It is written after every song. After Ctrl-C or a crash **the same command goes
on**: a song that is done is never paid again, and a snippet that is at the GPU is asked for
and not sent twice. Songs that failed by our fault get another try, after the others. With
another version, other settings or another list the folder is refused.

**Money:** before the start it says for how many songs it can cost how much. `--limit 2` is
the most that this run may cost, in dollars, all its beginnings together; without it the
limit is 1. The run ends cleanly there, and a higher limit goes on. With
`TRANSCRIBER=mock LLM_PROVIDER=fake` nothing costs money. With `--notes` nobody listens, so
only the clean-up by the language model is paid, and with `--codegen m2s` not even that.

**Next to a server** it takes the same `.env`, and nothing else: no port, not its folder, not
its limits. It is at the GPU with one song at a time. The bill of the GPU is the same one, so
the limits of the website do not know what a run has cost.

The comparison has no opinion about the music. A grade for a song has its place in
[src/report.mjs](backend/src/report.mjs) (`NUMBERS`).

## Frontend

- Two pages with one set of rules, `src/lib/`: what is sent, what survives a
  reload, whose answer counts. `index.html` is the start page, plain JavaScript on
  a sheet of paper: [src/sketch/](frontend/src/sketch/README.md). `classic.html` is
  the earlier page in React; how it does things is described here.
- `public/library/` holds free scores as notes, for visitors who look for a piece
  instead of uploading one. The start page looks for them and writes their code all by
  itself; the server only sends the files. Where they are from and how the files are
  made: [library/](../library/README.md).
- Every piece has an address, `/?piece=5300478`. The server answers it with the start
  page like any other address, so a deploy needs nothing for it.
- The song is decoded in the browser (wavesurfer) for the waveform and the
  preview, and uploaded once, so every further selection is only a time range.
  The backend cuts it and deletes the song after an hour. While the upload is
  still running, or when it failed, the browser cuts the selection itself
  (`OfflineAudioContext`, 16 kHz mono PCM16 WAV) and sends only that. Both cuts
  bring the snippet to the same level (`lib/wav.ts` here, `lib/audio.mjs` there).
- Selection: wavesurfer v7 regions plugin, one region, drag/resize with
  min/max length 3–10 s enforced twice (plugin options + clamp on
  `region-updated`); loop playback via the `region-out` re-seek; space bar
  toggles play.
- The result embeds `@strudel/repl`'s `<strudel-editor>` (lazy-loaded chunk);
  play/stop is wired to the editor API since the bare component ships no
  transport controls.
- Server limits (3–10 s, payload size, prompt length) arrive in the `hello`
  message — the client never hardcodes them beyond fallback defaults.
- Tests: `npm test` runs `node --test test/*.test.ts`. Node strips the types itself
  — no build step and no test dependency. The page itself is driven
  in a real browser by
  [test/browser/](frontend/test/browser/README.md) (reload, locked phone,
  "Replace file", a server that is killed), which is where the `data-*`
  attributes on `<main>` are read.

## Production sketch (not built yet — A6)

`vite build` → static files behind Caddy (HTTPS); Caddy reverse-proxies `/ws`
(WebSocket upgrade) to the Node backend; secrets (`ANTHROPIC_API_KEY`, RunPod
credentials) live only in the server environment. See the architecture doc.
