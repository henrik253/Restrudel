# Browser tests: a reload, a locked phone, a second song

The unit tests next door (`../*.test.ts`) prove the rules. These prove the
*app*: a real page in a real browser, reloaded, pulled offline, frozen like a
locked phone — and checked that the conversion is still there afterwards.

They need no GPU, no API key and no Python with the model: one small server,
`fake_gpu.mjs`, stands in for the RunPod endpoint and for the language model. The
backend asks both of them the same way as the real ones, the language model
through Anthropic's SDK.

## Why the page carries `data-` attributes

`<main>` carries `data-stage`, `data-job`, `data-upload` and `data-restored`
(see `src/App.tsx`). They exist for the driver here: it waits for a stage,
reads the job id before and after a reload and compares them. Nothing in the
app reads them, so please do not remove them without removing these tests too.

## The stack

Four things, each in its own terminal, all local:

```sh
# 1. the fake GPU, which is also the language model (port 9099)
node app/frontend/test/browser/fake_gpu.mjs

# 2. the backend (port 8787), talking to that one for both. "Cutting"
#    is slow enough to reload the page inside it, and when the backend ends, it
#    is started again, as systemd does it on the server.
mkdir -p app/frontend/test/browser/out
app/frontend/test/browser/backend.sh 2>&1 | tee app/frontend/test/browser/out/backend.log

# 3. the page. Either the dev server (port 5173) …
cd app/frontend && npm run dev
#    … or, for locked-phone, the built files (port 4173):
cd app/frontend && npm run build && npm run preview

# 4. a run (BASE_URL only when you use the built files)
BASE_URL=http://localhost:4173/ app/frontend/test/browser/run.sh locked-phone 4
```

**Use the built files for `locked-phone`.** Vite's dev client notices that its
own socket died while the page was frozen and reloads the page by itself; the
conversion comes back either way, but through the reload, not through the
page's own recovery. The built files have no dev client, which is what the live
site looks like. On a slow machine take them for every run: there the dev server
needs up to three minutes for Strudel's editor, once after each start.

`node` must be 23.6 or newer (the same version the unit tests need). Chrome is
taken from `CHROME_BIN` (default `google-chrome`); everything a run writes goes
to `OUT_DIR` (default `out/` next to this file, git-ignored): `NAME.json` with
every read, every step and the console, and `img/*.jpg`. A run that fails also
leaves what the page showed then: the read `failed`, and `img/NAME-failed.jpg`.

## The runs

| steps file | what it shows |
| --- | --- |
| `smoke` | the whole way: choose a file → convert → result |
| `example` | an example: the first conversion goes through the fake GPU, and from then on its answer opens at once, without an upload, with the GPU broken. Strudel's editor is there before the button is pressed. After a reload nobody can convert a part before the waveform shows which one is marked |
| `reload-uploading` | reload while the song is still going up (the uplink is throttled) |
| `reload-cutting` | reload while the server is cutting |
| `reload-transcribing` | reload while the model works |
| `reload-generating` | reload while the code is written |
| `reload-after-result` | reload when the result is already there |
| `offline` | the network is pulled mid-conversion and comes back |
| `locked-phone` | the page is hidden **and frozen** (its timers stop) and the network is gone for 20 s, then the phone is unlocked |
| `replace-file` | "Replace file" cancels the job and deletes the kept song |
| `double-tap` | two taps on the convert button on a slow line: one job, no error |
| `replace-at-once` | "Replace file" before the server has answered: the old job is cancelled, the next song converts |
| `second-selection` | another part of the same song: the first result stays, with what was typed into it, until the new one is there |
| `lost-upload` | the server has forgotten the song (its hour is over): the page sends it again by itself |
| `level` | the slider "Input level": −12 dBFS while the server cuts, −6 dBFS while the browser cuts, and the snippet that reaches the GPU is that loud |
| `server-restart` | the server is killed while the model works, and stopped while the code is written again: the page finds its conversion again both times, and the GPU has seen the snippet once |
| `notes` | the AI's clean-up changes a note, also when it is asked to correct that: the page shows the code without it and says why. Written again, it keeps every note, and there is nothing to say |
| `tempo` | a song at 100 beats a minute that was said to have 104.17: the code has 100. A tempo that is typed in then stays as it is, also with a digit behind the point |
| `money` | the limit in dollars is used up while a visitor has a code on the page, and then it is 0: another part and "Regenerate" are refused with a sentence, the code stays, and "Replace file" leads to an example that opens |

The runs above drive the earlier page, at `/classic.html`. The start page has its
own. They ask it with the short names in `inject/paper.js`.

| steps file | what it shows |
| --- | --- |
| `paper-smoke` | the whole way: choose a file → part → code |
| `paper-example` | the same as `example`, and after a reload the song and its code are still there |
| `paper-reload` | reload while the model works, and again when the code is there |
| `paper-drawing` | the song is drawn while its code is still being written, and stays as it is when the code comes; reload in between, and it is drawn again |
| `paper-crash` | on a wide screen: the server is killed while the code is written. It goes on, and the drawing stays; killed once more it gives up, the page says so, and *Write it once more* brings the code without the GPU |
| `paper-two` | two visitors and one place: the second reads that it is next, and has its turn when the GPU does not answer about the first any more, who still gets a code when it answers again. Then both at once |
| `paper-reload-uploading` | reload while the song is still going up |
| `paper-part` | two more parts of the same song, marked with the keys; "Stop" and "Back" bring back the first code |
| `paper-second` | a wrong file costs neither the song nor its code; while a second song is being read, nothing can be sent under its name; "Show the code" does not wait for the drawing; "Delete my song" leaves nothing on the device |
| `paper-faults` | the GPU breaks off, then hears nothing, then the network is pulled, once in the middle of a conversion that is stopped: each time the page says so, and one can go on |
| `paper-editor` | on a wide screen: type into the code, read about a mistake and about a sound that does not exist, play and stop with the keys; what was typed is still there after the connection broke |
| `paper-notes` | the AI's clean-up changes a note and corrects it; then it does so twice, and the code without it lies on the sheet, with a sentence about that under *Details* |
| `paper-beat` | a song that begins 2.4 s into the part, at a tempo that was said wrongly: the code has the right one, short notes and held ones; and whoever changes from the recording to the code and back stays at the same place in the music |
| `paper-words` | change the code in words while it plays: a wish, how many lines and how many notes are different then, *Undo* and *Redo*, a marked piece, an answer that goes beyond it, a language model that breaks off, *Cancel*; the same in the editor, into which nobody can type meanwhile |
| `paper-typed` | type into the code and reload at once; *Undo*, the tempo by a tap and by holding, the big window of a phone; "Delete my song" takes what was typed with it |
| `paper-more` | what is behind *More* and *Details*: words, model and level for the first version, the code before the AI, and writing it again on half the beat |
| `paper-money` | the limit in dollars is used up: another part is refused with a sentence, and *Find a piece* leads to one that opens; the code from before is as it was |
| `paper-paused` | the limit in dollars is 0: a wish is refused where it was typed and stays there, and the sample recording opens |
| `paper-find` | look for a piece on a phone, above its keyboard: from the first letter on, by its name, by its composer, with letters that are wrong, its other versions; nothing found; nothing of what was typed is sent or stored |
| `paper-piece` | open a piece: name, code, address, the way to the original; the first tap plays; *Faster*, Strudel's editor, *More like this*; Back leads to the piece before, and then to the same words in the search line |
| `paper-address` | somebody comes with the address of a piece, and reloads it; a piece that is written by hand; a number that no piece has |
| `paper-lost` | the index does not arrive, then the notes of a piece, then the network is pulled: each time the page says so, *Try again* works, and what is loaded already still opens and plays |
| `paper-keys` | on a wide screen, with the keys alone: to the search line, up and down, unfold the versions, Enter right after words that fit nothing, open, back to the list; at the end of the page no line stands beyond the paper |
| `paper-still` | a system that asks for less motion: nothing slides, and the code is there without being written |
| `paper-early` | the drawing takes long: a piece, *Listen* and a file work before there is any picture; the graphics chip forgets everything and comes back; a browser without one |
| `paper-both` | a song of one's own and a piece of the library: the song is still kept and its code is as it was |
| `paper-listen` | the page listens: what will happen is said before the browser asks, the microphone is open for as long as the ring closes and not longer, what it has heard is marked, played and turned into code; after a reload nobody asks for the microphone |
| `paper-leaving` | every way out closes the microphone: *Stop*, *Back*, the browser's own Back, another tab or a locked phone, a closed tab |
| `paper-deaf` | a refusal, silence, no microphone, one that another program has, a page without https: one sentence each, and a file still works |
| `paper-broke` | nothing to spend today or this month: said before the browser asks for the microphone, and before somebody marks a part of a file |

Each run clears `sessionStorage` and the IndexedDB database first, so one run
never inherits the previous one's song. The two runs of the examples and the four
about the money also start the backend with an empty data folder, because the
server keeps the answers of the examples, and what was spent. All other runs choose
a file of their own through the file input: the recording is one of the examples,
but the server is not told so, and it converts it like the song of any visitor.

What to look for in `out/NAME.json`: `reads[].job` must be the **same** id
before and after the interruption, `reads[].stage` must end in `result`, and
`run.sh` prints how many jobs the backend created: one per run, two in
`replace-at-once`, `second-selection`, `level`, `paper-second`, `money`,
`paper-example` and `paper-drawing`, three in `paper-part` and `example`, four in
`paper-faults` and `paper-two`, and none in the runs of the library, which needs no
server (`paper-both` also converts a song).
The server writes with every job which song and which part it is. `run.sh` also
prints how many snippets went to the GPU, which is what costs money. An example
that opens at once is no created job: the server writes "opened" for it, and no
snippet goes anywhere. In both runs, `steps` says how many milliseconds passed
from the press to the code.
`reads[].restored` tells the two recoveries apart: `1` means the page was
reloaded and took the song back out of IndexedDB, `0` means the same page
lived through it and only its socket had to come back.

## Steps the driver understands

`{size}` `{url}` `{inject}` `{net}` `{media}` `{hide}` `{show}` `{close}` `{tab}` `{signal}` `{fresh}` `{limits}`
`{tap}` `{file}` `{microphone}` `{type}` `{key}` `{again}` `{run}` `{until}` `{read}` `{gpu}`
`{polls}` `{hears}` `{breaks}` `{away}` `{llm}` `{asked}` `{reload}` `{save}` `{wait}` — the list with its
arguments is at the top of `drive.mjs`. `signal` ends the backend that
`backend.sh` has started, `fresh` also empties its data folder, `limits` starts it with
a setting of its own: the backend of these tests has no limits otherwise. `file` chooses a
recording from `public/examples/`; with `big` it becomes a WAV file of 5 MB, so
that a slow line needs a while for it. `microphone` lets the page open the microphone
from then on (without the step it is refused), and Chrome plays it one of those
recordings, or silence; `inject/microphone.js` counts how often the page has asked and
how many tracks are open. `close` closes the tab.
`polls` says how long the fake GPU works, `hears` which notes it finds, and
`breaks` lets it fail. `llm` says what the language model answers to a wish, after
how long, or with which error; `asked` checks what it was asked last. Asked to clean a
code up, the language model gives it back with other sounds, because the server compares
every note; with `damage` it changes one. `inject` puts a small script from `inject/` in front of
the page's own, for what a fast machine never shows: a picture that is not ready, answers
that take a second, a server that has lost the upload, a library that does not arrive, a
keyboard that lies over the lower part of the page. `media` says what the visitor's system asks for, for
example less motion. `hide` brings a second tab to the front and then freezes the page
(`Page.setWebLifecycleState`), which is as close to a locked phone as a desktop
browser gets: `document.visibilityState` is `hidden`, the page's timers stop,
and its socket dies without an `onclose` the page can act on. `show` wakes it
again, and the page then has to notice on its own that it is talking to nobody.

## The list of sounds

`sounds` is no test. It opens a piece and asks Strudel's editor for the names of all the
sounds that it has loaded, and `node sounds.mjs` writes them into
`app/backend/src/score/sounds.json`. By that list the server knows a note that nobody
would hear. Do both again after an update of `@strudel/repl`.

## What these runs cannot show

A real phone, Safari, and the sound. Chrome's freeze is not an iOS lock screen, the
keyboard in `inject/keyboard.js` is a grey box that behaves as Apple describes it,
and the audio in the result is never played here: nothing in this harness can
hear. And no real language model: the runs show what the page and the server do with
an answer, not how good the answers are.
