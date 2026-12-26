# data_gen

Node tooling that turns Strudel pattern strings into training samples.

- **Generation (Phase 4): `generate.mjs`** — synthesizes new Strudel code by
  sampling the corpus distributions in `analysis/results/`: function chains via
  P(head) → P(next | current) until `__END__`; call **content** via numeric/
  categorical stats (`arguments.json`) and, for note/sample sequences, a
  **variable-order back-off token Markov model** with temperature
  (`content_models.json`). Voices from corpus polyphony. Seeded (reproducible).

  ```bash
  node data_gen/generate.mjs --n 10 --seed 42                       # print to stdout
  node data_gen/generate.mjs --n 500 --seed 1 --out tmp/           # {seed}_{i}.js files
  node data_gen/generate.mjs --n 500 --seed 1 --yaml out.yaml      # one YAML file
  node data_gen/generate.mjs --n 10 --temp 0.5                     # more volatile content
  node data_gen/generate.mjs --n 10 --min-voices 3 --max-voices 5 --min-len 4  # denser/longer
  ```
  **Hyperparameters** (all optional, recorded in the YAML `params`):
  `--temp` (content volatility), `--min-voices`/`--max-voices` (voices per song),
  `--min-len`/`--max-len` (tokens per note/sample sequence). `--min-len 2` (the
  default) avoids the "single sound that just repeats" songs; raise the voice/len
  floors for richer patterns.

  A sketch asks only for **sounds that strudel.cc has** when it opens
  (`sounds.json`, written by `sound_names.mjs`): a name from somebody's own sample
  folder would be silence. With `--timbre-coverage` a drum voice gets one of 71 drum
  machines, and always one that has all of its sounds. Step numbers (`n`) of a melody
  always come with a scale: without one a synthesizer plays the same C again and again.

  `--yaml` writes `generator`, `params`, `count`, and `songs: [{id, seed, voices,
  code}]`, where each `code` is a YAML literal block scalar (`|`) — real newlines,
  no quote-escaping, no blank-line placeholders.

  > **Leakage note:** `analysis/results/` is built from only the **80% corpus
  > train-pool** (`notebooks/01_strudel_corpus_analysis.ipynb` holds 20% out), so nothing
  > `generate.mjs` samples can encode a held-out test snippet.

- **Enhancement: `enhance_samples.py` + `collate_enhanced.py`** — the raw sampler
  output is incoherent per-voice, so each sketch is rewritten into a coherent,
  musical Strudel REPL track. `enhance_samples.py` is the reproducible LLM path
  (Anthropic SDK if `ANTHROPIC_API_KEY` is set, else a logged-in `claude -p`),
  validating every candidate against the real engine (`extract_labels.mjs`) with
  retry. When no API/login is available, enhancement runs as **subagents** that
  write one validated `dataset/batches/batch_<N>/enhanced/<id>.js` per sketch (see
  the enhancement spec used per batch); `collate_enhanced.py` then re-validates
  those files and assembles that batch's `enhanced.yaml` plus the dataset-level
  `enhanced_all.yaml`. Songs are organised per sampling run — see
  [`../dataset/README.md`](../dataset/README.md).

  ```bash
  node generate.mjs --n 500 --seed 1000 --temp 0.2 \
       --yaml ../dataset/batches/batch_2/sketches.yaml
  python enhance_samples.py --batch 2  # LLM enhance (needs API key or claude login)
  python collate_enhanced.py --batch 2 # enhanced/*.js -> batch enhanced.yaml + *_all.yaml
  ```
  This replaces the old templated `inspire_from_yaml.py` (kept for reference): the
  enhancer keeps each sketch's sound palette and tempo feel instead of emitting a
  fixed random arrangement.

- **One evaluator: `strudel_eval.mjs`** — runs the code of a song for the labels, for
  the audio, and for the server's check of generated code. It follows the rules of
  strudel.cc: the tempo, muted voices, `S$:`, `all`, `each`. The programs for labels
  and audio also accept what the site adds for its users: own sounds (`samples`),
  drawings, `.piano()`. The server does not, because its code has to run in our own
  page. `test/strudel_eval.test.mjs` compares the evaluator with Strudel's own REPL,
  event by event. A song is a program: the songs of `corpus/` run here with all the
  rights of whoever starts these tools.

- **Labels (Part A): `extract_labels.mjs`** — evaluate a pattern → `queryArc` →
  every event as JSON: its number `i`, time, length, sound and the pitch that
  sounds. Exact, no audio needed; also the validity gate for generated code.

  ```bash
  node extract_labels.mjs --file song.js --cycles 8 --out labels.json
  ```
  With `--seconds 16` a fast song gets more cycles, until it has that much music:
  eight cycles of a song that counts one beat as a cycle last only two seconds.
  `instruments.json` says which sound is which drum or which General MIDI
  instrument. It is the one table for the labels and for the programs that the
  model learns (`scripts/dataset/programs.py`). A sound that is not in it, a voice
  or an excerpt of a record, has no pitch that anybody knows and gets no label.

- **Audio (Part B): `render_offline.mjs`** — the same pattern string → WAV with
  SuperDough driven by `node-web-audio-api`'s `OfflineAudioContext`: headless and
  faster than real time. It plays the synthesizers, the effects, the sounds that
  strudel.cc has loaded when it opens (General MIDI, piano, VCSL, drum machines)
  and Dirt-Samples. Demo:
  [`../notebooks/03_yourmt3_demo.ipynb`](../notebooks/03_yourmt3_demo.ipynb).

  ```bash
  node render_offline.mjs --code 'note("c2 eb2").s("sawtooth")' --out out.wav
  node render_offline.mjs --file song.js --cycles 8 --sr 16000 --ch 1 --out song.wav \
       --report report.json --cache sounds/
  ```
  `--report` names every event that is missing in the WAV and why. `--cache` keeps
  the downloaded sounds for the next song.

  | It ends with | |
  |---|---|
  | 0 | every note is in the WAV |
  | 3 | some notes are missing, the WAV is written: drop their labels (`scripts/dataset/heard.py`) |
  | 2 | the WAV is silent |
  | 1 | no WAV: the code does not run, or a sound could not be downloaded after three tries |

  Known limits: a note that is silent without an error is found only when nothing
  else sounds at the same time, and an effect that stops working in the middle of a
  song is not found at all.

  Most songs take a few seconds. Many notes with `supersaw`, `pulse`, `distort` or
  `crush` take longer: 192 distorted supersaws in eleven seconds of music needed
  three and a half minutes of processor time.

`npm install` in this folder once (a `postinstall` hook fixes `@kabelsalat/web`'s
broken entry point for Node), `npm test` for the tests (no internet needed).

See [../docs/roadmap.md](../docs/roadmap.md). Pure JS so it runs in Node (incl. Colab).
