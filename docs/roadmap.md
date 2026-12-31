# Restrudel — Roadmap (Draft v2)

Phases 0–6 (build the data, fine-tune YourMT3+) are **done**: two fine-tuned
variants were trained and fully benchmarked (run `comparison_20260713-222456`);
**strudel50** was the Phase 6 carry-forward model — since superseded by Phase
8's **v2mix_s42**, the model the app deploys (decided 2026-07-24). v1 headline
(old leaky split, later superseded by the leak-free B8 eval): corpus-test Synth
Lead F1 0.000→0.515, drums 0.53→0.84, multi-instr 0.52→0.84, at the cost of
−15 slakh / −11 maestro forgetting. The final v2mix numbers live in the README
chart and Drive (`comparison_20260722-050418/benchmark_results.json`).

> **🔥 Current priority: twin tracks (decided 2026-07-14).**
> - **Track A — Application (Phase 7):** full-stack app — React+Vite frontend,
>   Node backend on the personal server, model on **RunPod Serverless**
>   (scale-to-zero GPU VM). Frontend + backend merged (PR #6); **A1 GPU
>   worker, A5 similarity, A6 deploy remain.** Design:
>   [application_architecture.md](application_architecture.md).
> - **Track B — Model v2 (Phase 8):** B0–B8 core **done** — leak-free
>   repo-level split, timbre-coverage generation, NES-MDB + Surge renderer,
>   and **v2mix (seeds 42/1337) trained + benchmarked**: corpus multi_f
>   0.207→0.46, NES-MDB 0.068→0.61. Remaining: external real-EDM eval + ship
>   the winner into the app's model registry.
>
> The tracks run in parallel and meet at a versioned model registry: the app
> ships **v2mix_s42** (decided 2026-07-24; strudel50 retired) and swaps in
> newer Track B checkpoints as they win.

## Guiding principles
- **Data-driven, not random.** We do *not* generate uniform-random notes. We
  first measure which **sounds/synths/effects real Strudel songs actually use**,
  then weight synthetic generation toward that real distribution.
- **Scalable by default.** Prefer faster-than-realtime, batch-friendly tooling.
- **Aligned triples.** Every sample is produced from one source pattern string,
  yielding perfectly-aligned **(audio WAV, MIDI/events, Strudel code)**.
- **Large data off this machine — but only the large data.** Code, the fetched
  corpus (~MB of `.js`), analysis plots, and MIDI/events are small → they live in
  **git**. Only the **GB-scale WAV audio** goes to **Google Drive** (sync
  mechanism TBD when the audio phase lands — DVC was scaffolded then removed as
  unused).

## Environment decisions (locked)
- **Compute (Phase 1–2):** run **locally** (Node + Python), artifacts committed to
  the repo. No Drive, no Colab needed yet.
- **Compute (Phase 3–4, heavy):** local or a VM; Colab optional. The authored
  `notebooks/00_setup.ipynb` (Drive mount + Node) is kept for that stage.
- **Storage:** git for code + small artifacts (corpus, analysis, MIDI);
  **Google Drive (5 TB available)** for the heavy audio + reference datasets.
  **Sync mechanism decided:** the fetch/render runs **in Colab with Drive mounted**
  (`drive.mount('/content/drive')`, `DATA_HOME = MyDrive/restrudel/datasets`), so
  downloads and WAV renders land in Drive directly — never on this server or a
  local disk. `scripts/dataset/sync_drive.sh` (rclone) is the equivalent path for
  non-Colab machines. The claude.ai Google Drive MCP connector is **not** used for
  this — it is read/search only, not a bulk-storage backend.
- **Audio render (Part B):** `OfflineAudioContext` (faster-than-realtime) first;
  headless browser as proven fallback. Validated by a spike before we depend on it.
- **Training (Goal 2):** **fine-tune** the released YourMT3+ checkpoint — *not* train
  from scratch. Venue: **Colab primary** (native Drive mount, free/cheap GPU; the
  ~60M-param model fine-tunes on a single 16–24 GB GPU). **AWS deferred** — only a
  scale fallback if we outgrow Colab session limits.

---

## Part B in plain terms (audio rendering)
Turning a Strudel pattern into a WAV has two modes:
- **Real-time:** play it and record as it plays — a 60 s clip takes 60 s. Reliable
  but does not scale.
- **Offline / faster-than-realtime (our choice):** `OfflineAudioContext` renders
  as fast as the CPU allows (a 60 s clip in ~seconds). Needs a Web Audio engine
  that runs without a browser/soundcard — in Node that's `node-web-audio-api`.
  Open risk: does **SuperDough** (Strudel's synth) run cleanly on it? → **Phase 3
  spike** answers this before we commit; headless browser is the fallback.

---

## Phase 0 — Infrastructure & storage
**Outcome:** a Colab notebook that mounts Drive, a fixed Drive layout, repo skeleton.

- [x] Repo skeleton:
  - `data_gen/` — Node: pattern templates, label pipeline, audio renderer.
  - `analysis/` — corpus fetch + sound-distribution analysis.
  - `notebooks/` — Colab orchestration notebooks.
- [x] Colab notebook `notebooks/00_setup.ipynb`: mount Drive, install Node + deps,
      sanity-check the pattern→events path. *(authored; deferred to the audio phase)*
- [x] **Repo layout** (small artifacts, in git) — *landed in adapted form:*
      `dataset/batches/<N>/{sketches,enhanced}/` + aggregated
      `sketches_all.yaml`/`enhanced_all.yaml` instead of the sketch below;
      a per-sample `manifest.jsonl` never materialized (open leftover, Phase 4).
      Original sketch:
  ```
  corpus/            # raw fetched Strudel .js songs (Phase 1)
  analysis/out/      # distribution tables + plots (Phase 1)
  dataset/
    midi/{id}.mid
    events/{id}.json # haps + synth params used
    code/{id}.js     # the source pattern
    manifest.jsonl   # one row per sample → all artifacts + params + split
  ```
- [x] **Heavy audio → Google Drive:** decided & running — Colab mounts Drive
      (`DATA_HOME = MyDrive/restrudel/datasets`, everything renders/downloads
      straight into it); `scripts/dataset/sync_drive.sh` (rclone) is the
      non-Colab path. DVC was set up then removed as unused.
- [x] Reproducibility basics: Strudel packages pinned
      (`data_gen/package-lock.json`); seeded RNG (mulberry32), seed recorded
      per generated song.

## Phase 1 — Corpus collection & sound analysis  ⭐ (do this first)
**Outcome:** ranked distributions of which sounds/synths/effects real Strudel
songs use — the evidence that drives generation.

- [x] **Fetch all available Strudel songs** into `corpus/github/` (9 repos +
      Codeberg monorepo docs; ~100 MB, < 2 GB budget). → 855 unique snippets.
- [x] **Parse** each file and extract usage of (`notebooks/01_strudel_corpus_analysis.ipynb`):
  - sound sources: `s("...")` / `sound("...")` values, `n(...)`, synth waveforms
    (`sawtooth/square/triangle/sine/fm/...`) vs sample names
  - effects/params: `lpf`, `cutoff`, `resonance`, `room`, `delay`, `gain`,
    `adsr`/`attack/decay/sustain/release`, `vowel`, `crush`, etc.
  - structure: `stack` depth (polyphony), tempo/`cps`, scales/keys, mini-notation
    complexity
- [x] **Compute & PLOT distributions** → executed notebook + `analysis/out/`
      (sources, category_mix, top_synths, top_functions by category, banks,
      mini-notation, complexity).
- [x] Document findings in the notebook's markdown → feeds Phase 4 weights.

> **Decision gate:** review the distributions together before building generators,
> so templates target the real sound palette (e.g. if `sawtooth`+`lpf` dominates
> basslines, generate accordingly).

## Phase 2 — Label pipeline (Part A: pattern → MIDI/events)  ✅ DONE
**Outcome:** deterministic, exact labels from any pattern string — no audio needed.

- [x] Node labeler `data_gen/extract_labels.mjs`: evaluate pattern
      (`@strudel/transpiler` + `@strudel/mini`) → `queryArc` → haps → MIDI/events.
      Same eval + tempo code path as the renderer → aligned by construction
      (measured median onset skew ≈ +0.3 ms).
- [x] Haps → MIDI + raw haps/synth params dumped for each song; consumed by
      `preprocess_strudel.py` to write YourMT3 `.npy` targets.
- [x] Validity gate `data_gen/strudel_eval.mjs`: a song must evaluate in the real
      engine or it is skipped and logged in `strudel_build_report.json`.
- [x] Strudel package versions pinned (`data_gen/package-lock.json`).

## Phase 3 — Audio renderer (Part B: pattern → WAV), scalable  ✅ DONE
**Outcome:** batch WAV rendering, faster-than-realtime, aligned with Phase 2 labels.

- [x] **Spike:** run SuperDough under `node-web-audio-api` + `OfflineAudioContext`;
      render one known pattern; verify it sounds correct vs strudel.cc.
      → **passed**: `data_gen/render_offline.mjs` renders synths *and* sample
      banks (TR-909) offline; demoed end-to-end (Strudel → WAV → YourMT3+ →
      MIDI) in `notebooks/03_yourmt3_demo.ipynb`. What node-web-audio-api does
      differently from a browser is evened out at the top of the script.
- [x] Spike passed → batch renderer `data_gen/render_offline.mjs` (offline,
      faster-than-realtime); renders synths *and* sample banks. Fallback
      `render_browser.mjs` not needed.
- [x] Renders from the **same pattern string** used for labels (guarantees alignment).
- [x] Output standardized: 16 kHz mono WAV (matches the AMT front end).
- [x] What the renderer cannot play it names, and it ends with 3; before December
      2026 it left notes out and ended with 0 (Phase 8, B9).

## Phase 4 — Synthetic data generation  ✅ DONE (500 sampled + 500 enhanced)
**Outcome:** the actual training corpus of aligned triples — the data YourMT3+
gets fine-tuned on. Sampler, content synthesis, validity gate, and LLM enhancement
all landed; packaging into YourMT3 format continues in Phase 5.

### The pipeline, end to end

```
        (1) SOURCES              (2) ANALYSIS                (3) GENERATION
  corpus/github/*  ──────▶  01_strudel_corpus_analysis.ipynb ──▶  sample new Strudel code
  (git submodules today;      → analysis/results/*.json      from the measured
   websites/scrapes later)      (weights, probs, Markov)     distributions
                                                                   │
        (5) FINE-TUNE DATA           (4) RENDER & LABEL            ▼
  dataset/ + manifest.jsonl  ◀──  same code string → WAV      synthetic .js
  audio → Drive,                  (Phase 3 renderer) and      pattern files
  rest → git                      → MIDI/events (Phase 2)
```

The defining property: **we re-create Strudel code from the corpus's measured
probability distributions** — not uniform-random notes. Every generated song is
statistically shaped like real Strudel music, but synthetic, unlimited in
quantity, and perfectly labeled (the code *is* the ground truth).

### Stage by stage

**(1) Sources — pluggable.** Today: the 8 corpus submodules. Later: more repos,
strudel.cc shared links, forum scrapes. Adding a source only means re-running the
analysis; nothing downstream changes. Keep the source list in one place so the
pipeline stays extensible.

**(2) Analysis — already built.** `notebooks/01_strudel_corpus_analysis.ipynb` distills
the corpus into machine-readable distributions in `analysis/results/*.json`
(consistent envelope, `weight`/`prob` fields ready for sampling):
`sounds.json`, `functions.json`, `banks.json`, `mini_notation.json`,
`sound_categories.json`, `complexity.json`, `transitions.json` (depth-1/depth-2
Markov chains of what-follows-what).

**(3) Generation — the new build.** `data_gen/generate.mjs` samples from those
JSONs to emit new `.js` pattern files:
- [x] **Sampler core** (`data_gen/generate.mjs`): chain-building by walking
      `transitions.json` — draw the head from `heads`, then repeat
      P(next | current) over `depth1[current].successors` until `__END__`;
      argument content per function from `arguments.json` (numeric: observed
      common values or quantile interpolation; string: weighted observed
      strings). Guards: head/successor whitelists (JS noise, code-arg
      functions), one sound/pitch assignment per chain.
- [x] **Analysis upgraded for the sampler** (notebook §8b): chain **heads**,
      chain **ends** (`__END__`), and **per-function argument distributions** →
      `transitions.v2` + `arguments.json`.
- [x] **Content synthesis, not sampling** (notebook §8c → `content_models.json`):
      note/sample sequences inside `note`/`n`/`s`/`sound` are generated
      token-by-token — draw a length from P(count), then a **variable-order
      back-off Markov model** (condition on the longest seen prefix, back off to
      shorter contexts, then unigram) with **temperature** `t` (default 0.2) for
      volatility. Back-off fixes dominant-token alternation (`note` adjacent-repeat
      0.11→0.08, ≈ corpus 0.05); ~73% of sequence strings are novel.
- [ ] **Structure, still to do:** voices from `complexity.json` ✅; mini-notation
      *structure* (`[]`, `<>`, euclid, `*`) is not yet synthesized around the
      tokens (flat sequences for now); optional templates
      (bassline/arp/lead/drums) as skeletons; higher-order (depth-2) token model.
- [x] **Validity gate:** every generated pattern must evaluate in the Strudel
      engine (`data_gen/strudel_eval.mjs`) and render non-silent audio — else it is
      skipped and logged. On the corpus expect ~75–80% yield.
- [x] **LLM enhancement:** `data_gen/enhance_samples.py` + `collate_enhanced.py`
      turn the 500 raw sketches into 500 musically-richer "inspired" tracks
      (`dataset/batches/batch_<N>/enhanced/*.js` → each batch's `enhanced.yaml` →
      aggregated `dataset/enhanced_all.yaml`); these are the synthetic songs that
      actually enter the fine-tuning set.
- [x] **Reproducibility:** seeded RNG (mulberry32), seed recorded per song;
      - [ ] still to do: manifest row with seed + generator version per sample.

**(4) Render & label — reuse Phases 2–3.** For each generated code string:
labels via `queryArc` → MIDI/events (Phase 2), audio via the offline renderer →
16 kHz mono WAV (Phase 3). Same string in, so audio/labels can't drift.

**(5) Package for fine-tuning.** Write `dataset/{code,midi,events}/{id}.*` to
git, `dataset/audio/{id}.wav` to Drive, one manifest row per sample
(id, seed, template, sounds used, params, split). This is exactly what Phase 6
consumes.

### Order of work — ✅ all landed
1. [x] **Labeler** (`data_gen/extract_labels.mjs`) — also the validity gate.
2. [x] **Offline renderer** (`data_gen/render_offline.mjs`) — the main technical risk, retired.
3. [x] **Generator** (`data_gen/generate.mjs`) — sampler core + content synthesis.
4. [x] **Pilot batch (500 samples)** generated, LLM-enhanced, and checked against
       corpus stats (`notebooks/01_strudel_corpus_analysis.ipynb (§11)`).

## Phase 5 — Fine-tuning corpus (Goal 1 output)  ✅ DONE (core)
**Done 2026-07:** strudel (1083 songs) + EGMD + MAESTRO + Slakh all in Drive in
YourMT3 load format — 49.6k songs / 767 h / 238 GB total. The open items below
(Lakh real-synth rendering, per-voice stems, real hand-labeled eval set) were
**deferred into Phase 8**, where they are the core of the electronic shift.

**Outcome:** a training-ready dataset in **YourMT3+'s exact load format** (16 kHz
mono WAV + `Note`/`NoteEvent` `.npy` + `yourmt3_indexes/*_file_list.json`),
assembled **in Colab straight into a Drive-mounted store** — no heavy data on this
server or a local disk. Built by `scripts/dataset/` (see its README).

### Execution model (decided)
- Colab mounts Drive; `DATA_HOME = /content/drive/MyDrive/restrudel/datasets`.
  Downloads/extracts use the VM's fast ephemeral disk, then move into Drive.
- Orchestrated by `notebooks/04_data_preparation.ipynb` (download → format → EDA →
  split-integrity checks). 5 TB of Drive means every reference set fits.

### The data categories
- [x] **Strudel — generated (synthetic, target domain).** 500 sampled + 500
      LLM-enhanced tracks rendered to aligned WAV/MIDI by `preprocess_strudel.py`.
- [x] **Strudel — corpus (real, target domain).** Train-pool (697) → train/val;
      **held-out 20% (158) → the Strudel TEST set** (deterministic hash split,
      `analysis/results/corpus_test.json`; never rendered into train/val).
- [x] **Electronic — external, labeled.** **EGMD** (electronic drums, real
      WAV↔MIDI, 45.5k songs / 444 h) installed via `install_reference_sets.py`
      and used in Phase 6 training. The Lakh electronic subset
      (`prepare_lakh.py`, scaffolded) still needs **real audio via
      Surge XT / Vital / Dexed rendering** → deferred to **Phase 8 B3**.
- [x] **Acoustic — forgetting-mitigation reference sets.** MAESTRO (1,276
      songs / 199 h) + Slakh (1,710 songs / 118 h) in Drive from YourMT3's
      hosted 16 kHz archives; mixed at 25%/15% nominal into the Phase 6 runs.

### Remaining work
- [x] Run the Colab download of EGMD/MAESTRO/Slakh into Drive — done 2026-07-07
      (total incl. strudel: 49.6k songs / 767 h / 238 GB, index paths verified).
- [ ] **Real synth audio for the Lakh electronic subset** (Surge/Vital/Dexed) —
      the highest-leverage way to add labeled electronic timbres beyond Strudel.
      → **Phase 8 B3.**
- [ ] Per-voice stems for YourMT3's cross-stem mixing augmentation (render each
      `$:`/`stack` voice separately). → **Phase 8 B6.**
- [ ] Reserve a tiny **real** eval set (hand-labeled real electronic clips) — the
      honest generalization test alongside the Strudel holdout. → **Phase 8 B8.**
- [x] **EDA of the assembled categories** in notebook 04 §7 (electronic vs.
      Strudel-generated vs. Strudel-corpus; songs/hours per split).
- [x] Register a `"strudel"` preset in YourMT3's `amt/src/config/data_presets.py`
      pointing at these file lists — done by the marker-guarded setup cells in
      notebooks 05/06 ("restrudel presets v2"), applied at runtime on each VM.

## Phase 6 — Fine-tune YourMT3+ (Goal 2)  ✅ DONE
**Done 2026-07-14** (run `comparison_20260713-222456`, checkpoints on Drive):
two variants fine-tuned from the released checkpoint (3000 steps, bsz 8, LR 1e-4,
A100) — **strudel50** (55% eff. strudel draws) and **egmd50** — and benchmarked
3 models × 8 categories via `notebooks/06_benchmark.ipynb` (training itself:
`notebooks/05_finetune.ipynb`). strudel50 > egmd50 > base on **every** strudel
category → strudel50 carried forward (since superseded by Phase 8's
v2mix_s42). The v1 interpretation doc's adversarial critique produced the
accepted follow-up actions that became Phase 8's work list (the doc itself was
retired 2026-07-26; its accepted actions are fully absorbed below).

**Outcome:** a YourMT3+ checkpoint that beats the released baseline on synth/
electronic timbres.

*Why fine-tune, not train from scratch:* the paper trained on **2× A100 for 300K
steps** across 10 datasets, but the model is **small (~60M params, <2.5% over MT3)**.
Fine-tuning the released checkpoint on our synth data tests the thesis in
**hours of GPU, not days**, and our dataset (≤2 GB) + this model fit one GPU.

- [x] Get the released checkpoint + training code (`mimbres/YourMT3`); baseline
      fixed by benchmarking the base model across all 8 eval categories (nb06).
- [x] Adapt our dataset to YourMT3+'s I/O — `scripts/dataset/preprocess_strudel.py`
      renders 16 kHz WAV + `Note`/`NoteEvent` `.npy` + `yourmt3_indexes` file
      lists from the Phase 2 labels.
- [x] Fine-tune on **Colab** (A100, bf16, 3000 steps, bsz 8): two mix variants
      via `notebooks/05_finetune.ipynb`; checkpoints back to Drive.
- [x] Evaluate note-level F1 vs. baseline — `notebooks/06_benchmark.ipynb`,
      3 models × 8 categories. *Caveat: the eval is the Strudel holdout +
      references; the hand-labeled **real**-electronic eval is still missing →
      Phase 8 B0.*
- [x] AWS Spot escalation — **not needed**; Colab A100 sufficed (~3.5 h/variant).

## Phase 7 — Application (Track A) 🔥
**Outcome:** deployed web app — upload a song, drag-select an interval (~4–16
bars), get editable Strudel code in an embedded REPL, with an honest
"sketch, not transcription" framing. Full design (topology, contracts, latency/
cost budget, risks): [application_architecture.md](application_architecture.md).

**Stack (locked):** React+Vite frontend · Node backend on the personal server ·
RunPod Serverless GPU worker (scale-to-zero VM, **v2mix_s42** checkpoint on a
network volume) · repo layout `app/{frontend,backend,gpu-worker}`.

Work packages, in dependency order:
- [x] **A0 — Contracts & skeleton:** done 2026-07-17 (adapted): the contracts
      live as **code**, not schema files — `app/backend/src/protocol.mjs`
      mirrored by `app/frontend/src/protocol.ts`, exercised end-to-end by the
      backend's ws-smoke test. `app/{backend,frontend}` scaffolded
      (`app/README.md`). docker-compose still open → folded into A6.
- [ ] **A1 — GPU worker + RunPod integration** (plan agreed 2026-07-24; wire
      contract stays note-events JSON — the worker never returns raw MIDI):
  - [x] **A1a — worker package** (done 2026-07-24, verified on CPU against the
        released checkpoint: 8 s snippet → 45 events, load 8.3 s, infer 6.3 s;
        19 unit checks). Original scope: `app/gpu-worker/`: extract the proven
        inference path from `notebooks/06_benchmark.ipynb` into a RunPod
        `handler.py` (model loaded at container start; checkpoint read from
        `/runpod-volume/checkpoints/<model_version>/`) + librosa
        tempo/beat/downbeat estimation; `test_input.json` local CPU smoke
        test; slim CUDA-runtime Dockerfile built `--platform linux/amd64`,
        pushed to a registry.
  - [ ] **A1b — infra (operator steps):** RunPod network volume; upload
        **v2mix_s42** from Drive (verified 2026-07-24:
        `gdrive:restrudel/checkpoints/YourMT3+_fine_tuned_v2mix_s42_20260722-050418/`
        — `last.ckpt` 759 MB + `metadata.json`; temp pod + rclone); serverless
        endpoint (volume attached, min 0 / max 1 workers, FlashBoot on);
        endpoint ID + API key into the backend env (`RUNPOD_API_KEY` /
        `RUNPOD_ENDPOINT_ID`).
  - [x] **A1c — backend adapter** (done 2026-07-24; async run+poll, cancel,
        timeout, worker-error vs transport-error, 10 tests against a fake
        RunPod HTTP server). Original scope: implement the stub
        `app/backend/src/transcribe/runpod.mjs` — async `/run` + `/status`
        polling (a cold start can outlive the sync window), cancel/timeout
        handling, normalize to the canonical NoteEvent schema.
  - [ ] **A1d — measure** cold/warm latency + cost per conversion (feeds the
        decision gate below).
  - [ ] **A1e — model swappability (requirement, not a step):**
        `model_version` is config, not code — the backend env selects it, the
        worker resolves `/runpod-volume/checkpoints/<model_version>/`.
        Deploying a future model = upload a new checkpoint directory + flip
        the env var, zero code changes; transcriber and codegen stay
        pluggable adapters.
- [x] **A2 — Codegen:** done 2026-07-17, **decision changed (user): LLM-based,
      not rule-based** — port of `scripts/midi_to_strudel.py` to Node in
      `app/backend/src/llm/`: per-voice 16th-grid text description, system
      prompt carrying the measured `analysis/results/` priors, the user's
      guidance prompt spliced in (style-only), output validated in the real
      Strudel engine (killable child process running
      `data_gen/strudel_eval.mjs`) + event-density gate, ≤3 feedback retries.
      Still open (→ A5): the offline golden-triple regression harness
      (ground-truth events → codegen → render → spectral similarity).
- [x] **A3 — Backend:** done 2026-07-17 (adapted): **WebSocket** instead of
      SSE/poll (decided 2026-07-16), in-memory job store w/ TTL instead of
      SQLite (single server, low traffic; JSONL persistence seam noted for
      A6), and **no ffmpeg** — the browser cuts/downmixes/resamples the
      3–10 s snippet to 16 kHz mono WAV client-side. Transcriber adapters
      mock/local/runpod; size + snippet-length + prompt limits; regenerate
      re-runs only the LLM stage against cached events. 15 tests green
      (`app/backend`, `npm test`).
- [x] **A4 — Frontend:** done 2026-07-17: dark studio UI; upload →
      wavesurfer.js region selection (**3–10 s**, clamped, loop playback,
      spacebar), staged progress with narration + cancel, result in an
      embedded `@strudel/repl` editor with play/stop/copy, guidance-prompt
      disclosure, BPM correction + regenerate (no re-transcription),
      auto-reconnect with job resubscribe. Verified end-to-end in the browser
      on the mock path; real-LLM path pending credentials (claude CLI login
      expired on the dev machine / no API key).
- [ ] **A5 — Round-trip similarity score:** render the generated code, compare
      log-mel spectrograms vs. the input interval → 0–1 score in the UI; same
      harness doubles as A2's regression metric.
- [ ] **A6 — Deploy + feedback loop:** personal server behind Caddy/HTTPS;
      opt-in storage of uploaded intervals + scores → they become Track B's
      hardest real-world eval set.
- [ ] **A7 — Selectable MIDI→Strudel codegen + AI polish** (agreed
      2026-07-24; buildable offline against cached/mock events, parallel to
      A1):
  - [x] **A7a — events→MIDI module** (done 2026-07-24; hand-written type-1
        MIDI so the tool's constraints hold, 11 tests) `app/backend/src/midi/`: note events +
        tempo → `.mid` buffer (one track per program, drums on channel 9);
        unit-tested against golden Phase-2 label events.
  - [x] **A7b — MIDI-To-Strudel adapter** (done 2026-07-24; submodule pinned,
        subprocess per job in a scratch dir, engine-gated, 7 tests): pin
        `github.com/Emanuel-de-Jong/MIDI-To-Strudel` (GPL-3.0, Python, dep
        `mido`) as a shallow submodule, run as a **subprocess** per job
        (`Midi-to-Strudel.py -m job.mid --guess-instrument`, scratch dir);
        output gated by `strudel_eval.mjs`. Its 4/4-only limitation matches
        the pipeline's 4/4 assumption.
  - [x] **A7c — AI polish stage** (done 2026-07-24; carries the GM drum map the
        tool lacks; falls back to raw tool output and says so): reuse `app/backend/src/llm/` — input =
        tool output + the user's optional guidance prompt; instruction:
        readable/idiomatic, apply the guidance, **do not change the notes**;
        engine-validation + density gate; on failure fall back to the
        unpolished tool output. On by default, toggleable in the UI.
  - [x] **A7d — selection plumbing** (done 2026-07-24; WS field, config
        default, radio selector, mode-switch on regenerate): `codegen` field in the WS job protocol
        + frontend selector — **`m2s+polish` (default) | `m2s` (raw tool) |
        `llm` (the A2 path, kept)**; regenerate switches modes against cached
        events (no re-transcription, no GPU cost).
  - [ ] **A7e — end-to-end:** mock-path tests per adapter; one real snippet
        through upload → RunPod → MIDI → tool → polish → REPL; record
        latency + cost.
- [x] **A9 — Beta polish pass** (done 2026-07-26 — the app is officially
      **v0.9.0-beta**, labeled in the UI header and README):
  - [x] README: mermaid diagrams replaced with pre-rendered static SVGs
        (light+dark, `docs/assets/`) — no more oversized zoom control panels;
        beta status + release called out; retired both benchmark
        interpretation docs (v1 was leak-tainted; the final numbers live in
        the README chart + Drive `benchmark_results.json`).
  - [x] Selection stays live in the result view: the waveform is playable and
        adjustable while a result is shown; "New selection" replaced by a
        **"Transform selection"** button that converts the current selection
        directly.
  - [x] Debug features, separated from normal Options into their own
        **Developer (beta)** disclosure: transcription-model override
        (`auto | finetuned | base`, wired through the WS protocol to the
        RunPod worker's `model_version`; `RUNPOD_BASE_MODEL_VERSION` names
        the base checkpoint dir on the network volume) — and **advanced
        analytics** under the result's Details: the unenhanced (pre-polish)
        Strudel code, playable in its own REPL, so the LLM's contribution is
        verifiable.
- [x] **A10 — Genre classifier routing** (trained + integrated 2026-07-30):
      the `auto` model choice now routes each snippet to the right checkpoint.
      (The original librosa+logistic-regression plan was dropped for a head on
      the model we already run — no second feature pipeline in the worker.)
  - [x] Classifier: a **516-param head over the frozen base YourMT3+ encoder**
        (`notebooks/07_genre_classifier.ipynb`), trained on the exact
        fine-tuning splits; 4 classes (electronic, classic, acoustic_band,
        electronic_drums), 5 s crops. Test: acc 0.902 / macro-F1 0.852;
        **routed F1 0.770** vs 0.781 perfect router / 0.754 always-v2mix;
        electronic misrouted to base only 2.1 %. Export
        `models/classifier/genre_head_20260730-234704/` (Drive), committed
        into `app/gpu-worker/classifier/`.
  - [x] Worker (`genre_classifier.py`): `model_version: "auto"` scores up to
        three 5 s crops on the base encoder and routes to base iff
        P(classic)+P(acoustic_band) > τ = 0.30 (asymmetric misroute costs —
        not argmax); missing base checkpoint or head falls back to the
        fine-tuned model with the reason in the `classifier` payload block.
  - [x] App: backend sends `auto` + both version names to the worker
        (`RUNPOD_CLASSIFIER=0` restores the legacy pin-to-finetuned while an
        old worker image is deployed); the mock adapter fakes a decision so
        the flow demos without a GPU; the result's **Details** line shows
        which model ran and whether the genre classifier (with the class it
        heard) or a manual override picked it.
  - [ ] Deploy: upload the base checkpoint to the RunPod network volume as
        `base-2024/` **with its `model.json`** (released exp_id + project
        "2024" — see `app/gpu-worker/README.md`) and push the rebuilt worker
        image. Until then the backend copes by itself (2026-12-25): a worker
        that does not know `auto` gets the fine-tuned checkpoint's name instead.
- [x] **A8 — Upload-flow rework: backend-side snippet cutting** (done
      2026-07-24; supersedes A3's client-side slicing):
  - [x] Full song uploads to the backend **immediately on file select** via
        `POST /api/upload` (disk-backed `UploadStore`, TTL-swept); a range
        selection then sends only a text `job.create` with `{uploadId,
        snippet}` — no audio re-upload per selection.
  - [x] Backend cuts + downmixes + resamples to 16 kHz mono WAV (ffmpeg) in a
        new `cutting` job stage, then forwards it to the transcriber.
  - [x] Frontend keeps the wavesurfer UX, uploads in the background with
        progress, and **falls back to client-side cutting** if the upload has
        not finished or failed — so the binary path stays live.
  - [x] Limits server-side: upload size + duration caps, snippet range
        validated against the real track duration.
  - [ ] Why: snappier select→convert loop (re-select and re-transcribe
        without re-uploading), and the backend owns the canonical audio that
        A5 (similarity) and A6 (opt-in storage) need anyway.

- [x] **A11 — Sandbox + request limits for the public demo** (built
      2026-12-23; active on the server after the next deploy):
  - [x] The engine check no longer runs generated code in plain Node: it runs in
        QuickJS (WebAssembly) inside a child process with an empty environment
        and Node's permission flag; memory and time are limited
        (`app/backend/src/sandbox/`). Same verdict and event count as the
        old check on all 1,075 patterns tried (855 from the corpus, 200
        generated, 20 own songs); one check takes about 0.5 s instead of 0.3 s.
  - [x] Child processes (ffmpeg, the Python converter) no longer inherit API
        keys; the `claude` CLI fallback runs without tools.
  - [x] Limits per visitor and for all visitors together, on conversions,
        regenerations, uploads and running jobs (`app/backend/src/limits.mjs`,
        table in `deploy/README.md`); the UI says when to try again. The backend
        listens on 127.0.0.1 only.
  - [x] Fixed on the way: a regeneration stayed in state `done`, so it showed no
        progress and could not be cancelled.
  - [ ] Set a spending limit at Anthropic, and at RunPod no automatic payment: the
        backend counts dollars since A22, but what it counts is an estimate.
  - [ ] Left open: hardening of the systemd unit (own user, `ProtectHome`).

- [x] **A12 — Faults stay small** (architecture step 1, built 2026-12-24;
      active on the server after the next deploy):
  - [x] One broken or oversized frame ends only its own connection, and a helper
        program that exits before reading its input no longer takes the server
        with it (merged in #16).
  - [x] **A short network fault at the GPU no longer ends a conversion.**
        `transcribe/gpu.mjs` rides out dropped, hanging, 429 and 5xx status
        requests and keeps asking — the first poll after 1.5 s, then backing off
        3 s → 6 s → 10 s — until the existing 5-minute budget is spent. One
        status request may hang 10 s (`RUNPOD_REQUEST_TIMEOUT_MS`); the submit,
        which carries the audio, gets 60 s of its own. A hung request used to
        hold the single transcription slot for every visitor.
  - [x] **An answer that will not change fails at once**, with the code that
        says what happened: only timeouts, network faults, 429 and 5xx are
        retried. A 400 or an unknown job id used to be asked again for the whole
        budget and then reported as `gpu_timeout` — "too slow" — which was not
        what happened.
  - [x] **The price of riding a fault out** is gone since A26: a conversion that waits for
        a GPU that does not answer used to keep everybody else waiting for up to five minutes.
  - [x] **`/cancel` on every error path**, from one place in the adapter, so no
        path can forget it: a GPU job nobody waits for cannot keep billing. A
        job that is already finished on RunPod's side is left alone.
  - [x] **Own error codes instead of raw text:** `gpu_timeout`, `gpu_failed`,
        `nothing_heard` in `protocol.mjs`, one clear sentence each in
        `ErrorBanner.tsx` — which now has a sentence for *every* code of the
        protocol, not for twelve of nineteen. Backwards compatible: no code was
        removed, and every message on the wire stays a full sentence, so a page
        from before the deploy still shows something a visitor can read.
  - [x] **Only our own page may open a socket or upload a track**
        (`src/lib/origin.mjs`): a page from any other origin is refused with
        403, so the GPU budget stays ours. `ALLOWED_ORIGINS` keeps `npm run dev`
        working; on a real server that list is empty by default and the
        development addresses are added only outside production
        (`NODE_ENV=production` or `PRODUCTION=1`). CORS now echoes the allowed
        origin instead of `*`. Needs Caddy to pass the request's public address
        through, which it does.
  - [ ] **GitHub should run the whole suite itself** on every push and pull
        request, on Node 20, 22 and 24, with ffmpeg, the Strudel engine, the
        converter submodule and python installed
        (`.github/workflows/test.yml`) — and
        `scripts/ci/assert_no_skipped_tests.mjs` fails the job when a test
        skipped itself. The trap it closes: a skipped `describe` does not raise
        Node's `# skipped` counter at all, so the gate reads the TAP
        directives; and without the dependencies a "green" run tested nothing
        (measured: the upload suite without ffmpeg exits 0 with "tests 0").
        **Written and tested locally, not on GitHub:** the commit that carries
        the workflow file, the gate and its 9 tests cannot be pushed, because a
        token without the *Workflows* permission may not add
        `.github/workflows/*`. Until that permission is granted or the two files
        are added by hand, nothing on GitHub runs these tests.
  - [ ] Not provable on this machine: the retry behaviour against the real
        RunPod endpoint (no GPU here; it is measured against a fake endpoint),
        and any CI run at all, for the reason above.
  - [ ] Next (architecture step 2): a reload or a locked phone keeps the
        conversion; a new song never shows the old song's code.

- [x] **A13 — Nothing gets lost: reload, locked phone, second song**
      (architecture step 2, built 2026-12-24; active on the server after the
      next deploy):
  - [x] **A reload keeps the conversion.** The page writes the job id down the
        moment the server accepts it (`lib/keep.ts`, sessionStorage, per tab)
        and subscribes to it again on the first connection after the reload.
        The server side already allowed this; nobody used it — the page stored
        the *request* id and never read it back.
  - [x] **The song comes back too.** The picked file is kept in IndexedDB, so
        the waveform is there after a reload and an upload the server has
        forgotten is sent again — once, and the page shows it going up —
        instead of the dead end "that upload has expired". Two tabs share the
        one place for a song, so each only changes or deletes its own.
  - [x] **The hour on the page is a real hour.** The song and the job id are
        dropped by "Replace file", and otherwise by a timer that deletes them
        when the hour is up — the hour the server keeps an upload. A page that
        was asleep checks the age again when it comes back, and a tab that was
        closed in between deletes on the next visit. The footer says exactly
        that, including the "at the latest" part.
  - [x] **A dead connection is noticed.** A ping every 25 s with a pong
        expected (new `ping`/`pong` in `protocol.mjs`), plus a reconnect on
        `visibilitychange`, `online` and `pageshow` — a locked phone comes back
        to a live socket and re-subscribes to its job (`lib/ws.ts`, 11 tests).
        A snippet that is still going up on a slow line is not taken for
        silence.
  - [x] **A new song never shows the old song's code.** Every answer is tied to
        the job id (and revision) it belongs to; answers of a job that is no
        longer current are dropped (`lib/jobstate.ts`, 27 tests). The note for
        the next reload is written from the same decision, so a `job.accepted`
        that arrives after a second song has started cannot put the old job id
        into sessionStorage. A second pick aborts the first upload, and
        "Replace file" cancels the running conversion.
  - [x] **The moment between the tap and the answer.** On a phone it lasts a
        few tenths of a second, and a lot fits into it. The page is working
        from the tap on, so a double tap finds no second button. "Replace file"
        or "Cancel" before the server has named the job cancels it as soon as
        it is named. If the connection breaks just then, the button comes back
        and the page says why.
  - [x] `cutting` and `queued` count as working, so the page no longer flips
        back to the convert button for a moment. The result of the last
        selection stays up while the next one converts, with its music and with
        what was typed into the code; when the next one fails, it is still
        there, also after a reload.
  - [x] The logic lives in `lib/` (`keep.ts`, `jobstate.ts`, `ws.ts`, and since
        A17 `conversion.ts`), not in the screens, so the new frontend can take
        it over unchanged.
  - [x] Fixed on the way: the browser cut its fallback snippet from an 8 kHz
        decode (wavesurfer's default) and sent it to a model that listens at
        16 kHz; an upload interrupted by a reload held one of the four upload
        slots for ever.
  - [x] Proof, and it lives in the repo: `app/frontend/test/browser/` drives
        the real page in a headless Chrome against a fake GPU and a fake LLM
        (its README says how). The same conversion reloaded in each of its four
        stages (uploading, cutting, transcribing, generating) at phone size —
        the same job came back 4 times out of 4, each run created exactly one
        job on the server. The connection cut mid-conversion at desktop size,
        found again by itself. And the locked phone: the page hidden **and
        frozen** with the network gone for 20 s, then shown again — same job
        id, the result that arrived while it slept was on screen 1.5 s later,
        without a reload, one job on the server. Four more runs for what a fast
        machine never shows, with answers that take a second or an upload the
        server has lost: a double tap, "Replace file" before the answer, a
        second selection, and the song that is sent again. That is also why
        `<main>` carries `data-stage`/`data-job`/`data-upload`/`data-restored`.
  - [x] 122 of 122 backend tests, 55 frontend tests (`npm test` in
        `app/frontend`, Node ≥ 23.6, no new dependency), `npm run build` clean.
  - [ ] Not tested here: a real phone, Safari, and the sound. Chrome's freeze
        is the closest a desktop browser gets to a lock screen.
  - [x] Next (architecture step 3): conversions survive a server restart, and
        every step is measured: A16.

- [x] **A14 — Test page for the new look** (2026-12-24, branch `new-frontend`;
      the app itself did not change; after a deploy the page is at
      `/sketch.html`, and no page links to it):
  - [x] `app/frontend/sketch.html` + `app/frontend/src/sketch/` — a second Vite
        page, next to the app, in the paper-and-pencil look: every song draws a
        figure of its own from about 25 properties of its notes (one of seven
        shapes, the petals, the edge is the melody line, the colours come from
        the key, and while it plays each step of about two seconds leaves a ring
        that grows outwards). The same notes always draw the same picture.
        Plain ES modules, no library: 74 kB of script and 11 kB of HTML and CSS
        (gzipped), plus two fonts.
  - [x] A waiting animation for the time a conversion takes, and Strudel's own
        editor (`@strudel/repl`, loaded only when its button is pressed) on the
        code of the song, with a play button that works on a phone — the bare
        web component has none. If the download fails, the code of the song is
        shown with a link to strudel.cc, and the next press tries again.
  - [x] `scripts/try-the-new-frontend.sh` starts it on a laptop (Mac or Linux)
        and prints one address.
  - [x] Contrast measured in seven scenes, at rest and with music, against the
        WCAG AA limit (Strudel's own editor is not in the count).
        On a laptop (1440x900) all 350 texts pass, the lowest with 5.0:1. On a
        phone (390x844) 98 of 101 pass. The other three: a song name while it
        fades in, one that has scrolled behind the header, and one line of code
        at the edge of its box (4.46:1, the limit is 4.5:1).
  - [x] Next: the working screens (upload, marking, the real conversion) on this
        page: A17. It is the start page since A20.

- [x] **A15 — The right level for the model** (pull request 15 from July 2026,
      brought onto today's code 2026-12-25; active on the server after the next
      deploy):
  - [x] **Loud songs are no longer cut off.** Decoding a loud master gives
        samples beyond full scale. Written straight to 16 bit, their tops were
        flattened, and the model read the distortion as notes. The cut now stays
        in float, and one linear gain brings the loudest sample to −1 dBFS
        before it is rounded. A quiet selection is raised too, by at most 20 dB,
        so near-silence does not become loud noise. The server
        (`lib/audio.mjs`) and the browser (`lib/wav.ts`, when it cuts itself)
        follow the same rule; a test compares their files byte by byte.
  - [x] **"Input level" in the Developer part**, −24 to 0 dBFS, to hear how the
        level changes the result. The waveform and the preview follow it.
  - [x] ffmpeg now hands over bare samples instead of a WAV file. Older versions
        write a different header for float WAVs (`WAVE_FORMAT_EXTENSIBLE`), and
        with such a version every conversion would have ended in an error.
  - [x] Found on the way: on a phone the whole page scrolled sideways, because
        the zoom slider stuck out of its card.
  - [x] Every test app has an upload folder of its own; on the shared one, test
        files that ran at the same time deleted each other's uploads.
  - [x] Proof: 129 backend tests, 60 frontend tests, and the browser run `level`:
        with the slider at −12 and at −6 the snippet that reached the GPU peaked
        at −12.0 and −6.0 dBFS, once cut by the server and once by the browser.
        Eleven deliberate breaks of the rule, each one noticed.
  - [ ] Not measured yet: how much better the transcription gets. That is the
        first comparison for the command line (architecture step 8).

- [x] **A16 — A restart loses no conversion, and every step is measured**
      (architecture step 3, built 2026-12-25; active on the server after the
      next deploy):
  - [x] **Conversions are on the disk** (`src/store.mjs`): jobs, uploads and
        numbers in one SQLite file, through `node:sqlite`, so without a new
        dependency. After a start, finished conversions are there again for the
        rest of their hour, and the others go on where they were. The GPU is
        asked for the job it already has (RunPod keeps a result for 30 minutes),
        and notes that are there are not transcribed again. A conversion that
        goes on does not count a second time against anybody's limit.
  - [x] **A stop is not a crash.** `SIGTERM` parks what is running: the GPU works
        on, and no song is deleted. When the server has died twice during the
        same conversion, it does not try a third time; the page says so with an
        error of its own (`interrupted`).
  - [x] **No conversion fails because of the database.** With Node 20 or a folder
        that cannot be written, the server says so in one log line and works from
        memory. A damaged file is replaced by a new one. `/healthz` says `disk`
        or `memory`. (On a full disk conversions fail as before, because the
        converter needs a little room in `/tmp`.)
  - [x] **What is stored, and for how long** (table in `deploy/README.md`): song,
        name, guidance, notes and code are gone after the hour, and what was in
        the database is overwritten. When a delete fails, the next sweep tries it
        again: what the server does not know any more goes from the disk, too.
        The visitor's address is never written.
  - [x] **Measured:** one row for each step (`cut`, `queue`, `transcribe`,
        `convert`, `llm`, `check`) with its duration, error code, model version,
        tokens and `stop_reason`, the times of the GPU, and an estimated cost.
        The rows hold nothing of a song and stay for 90 days. `npm run stats`
        prints the last days as tables. A price we do not know is counted as not
        known, never as zero.
  - [x] **A rewrite that fails keeps the good code.** The server holds on to the
        last good result and hands it out after a reload; before, the page
        forgot the conversion.
  - [x] The systemd unit has a data folder (`StateDirectory`) and time to stop.
        `setup_server.sh` installs Node 26: `node:sqlite` needs 22.13, 20 is out
        of support, and 26 is supported until April 2029.
  - [x] Fixed on the way: a stop did not reach the GPU, because the process ended
        before the cancel was sent, and it left the songs in the temporary
        folder. A song whose file is gone is sent again by the page instead of
        "Something went wrong on our side". Lists of listeners were never
        removed.
  - [x] Proof: 190 backend tests on Node 22, 24 and 26 (on Node 20, which has no
        `node:sqlite`, 153 pass and the rest is skipped), 63 frontend tests,
        `npm run build` clean. `test/restart.test.mjs` ends a real server
        process, once with SIGKILL and once with SIGTERM, while six conversions
        are in six different stages: after the start each of them has its
        result, and the GPU has worked six times, not more. The browser run
        `server-restart` (phone size): the server is killed while the model
        works, and stopped while the code is written again and the page is
        loaded anew. The same conversion came back both times, without an error
        on the page, and the GPU got the snippet once. And 50 deliberate breaks
        of the code, each one noticed by a test; eleven of them only after a new
        test.
  - [x] The unit ran under systemd (2026-12-25, a user's service with the settings
        of the file, Node 26): after a crash in the middle of a conversion the
        server was back 3 s later and the conversion ended well; a restart in the
        middle took 0.2 s, a stop 0.3 s, and it never used more than 344 MB.
  - [ ] Not tested here: the real GPU endpoint and a real phone.
  - [ ] Left open: when the server dies, or is stopped, between sending a snippet
        and reading the id that the GPU gives it, that snippet is computed twice.
        A call to the language model that a restart breaks off is made again
        (about one cent). And an update installs into the folder the backend is
        running from; a new folder for each version would close that gap.
  - [x] Next (architecture step 4): examples that are ready at once, A18. The
        limit in dollars is its second half.

- [x] **A17 — The page in the paper look converts real songs** (built
      2026-12-25, branch `paper-app`; until A20 a second page at `/sketch.html`
      that no page linked to):
  - [x] **The whole way on one sheet.** Choose a song or drop it anywhere, mark 3
        to 10 seconds, and three steps are ticked off while the server works.
        Then the code stands on the sheet, next to the drawing of the song.
        *Recording* and *Code* go on at the same place in the music.
  - [x] **The code can be changed where it stands.** On a wide screen it is
        Strudel's own editor, on a phone the editor opens in a window of its
        own. The drawing follows the notes that the code plays now. A mistake is
        named in one line below the code, also a sound that does not exist, and
        the music goes on.
  - [x] **Both pages follow the same rules.** `lib/conversion.ts` holds what the
        hooks `useJob.ts`, `useTrack.ts` and `useConvert.ts` held before: what is
        sent, what survives a reload, whose answer counts. It knows nothing of
        React, so Node can test it.
  - [x] Found on the way: "Stop" without a connection never reached the server,
        and the GPU worked to the end for nobody. The page now tells the server
        as soon as the connection is back, if it is still open then.
  - [x] **Nothing of the visitor's gets lost or mixed up.** A wrong file costs
        neither the song nor its code. While another song is being read, nothing
        can be sent under its name. Typed code survives a broken connection.
        "Delete my song from this device" also deletes one that another tab has
        put there. Whoever does not want to watch the drawing come together
        presses "Show the code".
  - [x] **Without a server,** for looking at the page on a laptop: a small
        listener in the page writes the code (`ALONE=1`, set by
        `scripts/try-the-new-frontend.sh`).
  - [x] What changes with every note has a layer of its own. Before, every note
        that lit up painted the whole sheet again: 10 to 14 seconds of processor
        time for one picture on a machine without a graphics chip, now 0.7.
  - [x] Proof: 129 frontend tests, among them 35 for the rules, 22 for the
        notes and the drawing, 8 for the way from the server to the page. Seven
        browser runs of their own (`paper-*` in `app/frontend/test/browser/`): the
        whole way, a reload while the model works and while the song still goes
        up, other parts of the song, a second song after a wrong file, the
        editor, and four faults. All 15 runs of today's page pass as before.
  - [x] **The code can be read** (branch `readable-paper`): one statement per
        line, also in the graphics programs, the styles in `page.css`, formatted
        with Prettier. Without blanks and comments the old and the new files are
        identical, so nothing on the page has changed.
  - [ ] Not tested here: a real phone, Safari, a graphics chip, and the sound.
  - [x] Next: wishes in words, tempo, writing the code again, changing a marked
        piece of it, the choice of model, way of writing and input level, the
        details, and code changed by hand that survives a reload: A19.

- [x] **A18 — An example opens at once** (architecture step 4, first half, built
      2026-12-25, branch `arch-4-examples-and-money`; active on the server after
      the next deploy):
  - [x] **The answer is the real one, and it is kept.** Press an example, press
        the button, and the code is there that the converter once made of exactly
        this recording. Nothing is uploaded, no GPU and no language model is
        asked, and it works with every limit used up and with the GPU down.
        Another part, guidance or another model is a normal conversion.
  - [x] **An example is a song that the server has already**
        (`src/examples.mjs`): its id is `example:<id>`, and whoever looks up an
        upload finds it in the same way. A server that does not know it gets the
        recording from the page, like any other song.
  - [x] **When an answer is kept:** only the marked part, only when nothing else
        was changed, only when the conversion went well and the language model did
        its part. One answer per example, in a second version of the database;
        it goes when there is another recording or part, or when the example is off
        the list; a missing file or a mistake in the list takes none away. Both
        pages say that this part was converted before.
  - [x] **`npm run examples`** has every example converted, and again when the
        checkpoint, the language model or the converter is a new one.
        `setup_server.sh` calls it at the end of a deploy; what fails there is a
        sentence, not a failed deploy. Opened examples have a column of their own
        in `npm run stats`.
  - [x] **Recordings with known rights.** The old Für Elise had none and is gone.
        Two new ones, played by Strudel's own engine from the scores in
        `data_gen/examples/`: Für Elise and Open Window, 350 kB each instead of
        4.8 MB. Every note of the scores was found in them, and the loudest sample
        is at −1 dBFS. Sources, licences and how to add a song:
        `app/frontend/public/examples/README.md`.
  - [x] Found on the way: **the program that turns Strudel songs into training
        audio leaves out notes without failing.** One of three causes is repaired
        here (`data_gen/render_offline.mjs`): superdough stops the oldest sounds
        beyond 128, and offline every event is there before the first one is heard,
        so a song with more events than that lost notes.
  - [x] **The other two** (repaired in B9). The renderer could not play `supersaw`,
        `pulse` and some effects, and it did not know every sample name. The labels
        contained all these notes. Counted over the real songs, which the project's
        own tools rebuild exactly:

        | labelled notes without any sound | training + validation (974 songs, 60,793 notes) | test (48 songs, 6,535 notes) |
        |---|---|---|
        | sample name not in the banks | 9.6 % | 16.3 % |
        | `supersaw`, `pulse`, effects | 2.0 % | 6.8 % |
        | more than 128 events (repaired here) | at most 0.9 % | 8.7 % |
        | the song itself sets the volume to 0 (found in B9) | 0.1 % | 11.1 % |
        | together, each note counted once | about 12 %, in 37 % of the songs | 42.9 %, in half of the songs |

        What follows: both models heard the same test audio, so the comparison
        0.21 → 0.46 stands, but both values are probably too low.
  - [x] **Measured like a new visitor:** a new page every time, the built files,
        compression, a line of 9 Mbit/s with 60 ms, phone size, 23 visits. From the
        press on the button:

        | | the code is in the page | and drawn |
        |---|---|---|
        | today's page, after 2.5 s of looking at the song | 0.2 to 0.4 s | 0.3 to 0.6 s |
        | today's page, pressed as early as possible | 0.8 to 1.4 s | 1.0 to 1.5 s |
        | paper page | 0.2 to 1.0 s, once 3.5 s | 1.3 to 6.3 s |

        The first conversion of an example takes 21 to 23 s on today's page and 27 s on
        the paper page in the two test runs below, about 16 s of it waits that the test
        builds in (8 s of cutting, 8 s of a fake GPU). The test browser has no graphics
        chip, and the paper page needs one to draw quickly (in other runs up to 8 s); a
        real phone was not measured. Today's page loads Strudel's editor as soon as a
        song is picked. When it did so after the press, a new visitor waited 1.1 to
        2.3 s. The price: the button of an example works about 1.1 s after the tap on
        it, 0.2 s later than before.
  - [x] **Nobody converts a part by mistake:** "Transform selection" waits until the
        waveform is there. Before, a quick press after a reload took the first ten
        seconds instead of the marked part.
  - [x] Proof: 213 server tests (the last full run on Node 26.15.1; the deploy script
        installs Node 26), 138 page tests, and two browser runs (`example`,
        `paper-example`): the first time through the fake GPU, the second time in less
        than a second while the GPU is broken, the same code after a reload, and no
        upload in any of it. The other 22 runs choose a file of their own now, and
        pass. 45 deliberate faults in the new code: a test noticed each of them.
  - [ ] Not tested here: the real GPU endpoint. **Nobody has seen the real
        converter's answer to these two recordings yet**: after the deploy, open
        both examples and look at the code.
  - [x] Next (architecture step 4, second half): a limit in dollars next to the
        number of conversions per day, A22. The library, mainly classical, is A21.

- [x] **A19 — The code changes in words, and nothing typed gets lost** (built
      2026-12-25, branch `paper-change-with-words`; active on the server after the
      next deploy):
  - [x] **One line below the code:** "darker bass, softer drums". A few seconds
        later exactly that is different, and the music goes on. The highlighter
        runs over what has changed, and *Undo* says what it takes back. With a
        piece of the code marked, only that can change. An error is one sentence
        at the line, and the words stay in the field.
  - [x] **The server changes the code that is there** (`codegen/edit.mjs`), not the
        notes it came from. The language model sees the lines with numbers and
        writes only those that change; the server puts them in. So every other line
        is the same letter by letter, also what was typed by hand. A bad answer
        gets one more try with the reason, then the code stays as it was.
        `job.regenerate` without `code` does what it did before.
  - [x] **What is typed belongs to the visitor.** Every answer is a version of its
        own (`lib/versions.ts`), with what was typed into it. All of them are kept
        in the tab for the hour of the song: a reload in the middle of a word loses
        nothing, and "Delete my song" takes them along.
  - [x] **"− 96 +" beside Play** changes the tempo in the code, in the page and at
        once. That is not the beat that was heard wrong: for this, *More* below the
        code writes the same notes again on another beat.
  - [x] **More and Details,** behind two quiet words, hold what the earlier page has
        in its options and its details. The code before the AI can be put on the
        sheet and played.
  - [x] On a phone the line also stands at the foot of the code window, above the
        keyboard. Held sideways, the music is on the left and the code on the right.
  - [x] Without a server there is no language model, and nothing on the page speaks
        of it. Tempo, *Undo* and typed code work there as well.
  - [x] Found on the way: a stop before the server had taken a rewrite did not stop
        it; a wish that was lost with the connection was not mentioned; in a window
        made narrower the text and the editor stood side by side; an iPhone, which
        moves the page before it tells of its keyboard, could make the line fade
        while somebody writes in it; and a page that a slow computer had held up for
        ten seconds hung up on a server that had answered long ago.
  - [x] Proof: 240 server tests and 203 page tests, none skipped, and all 27 browser
        runs, two of them once more with the built files. Three are new. `paper-words`:
        a wish, a marked piece, an answer that goes beyond the piece, a language
        model that breaks off, *Cancel*. `paper-typed`: a reload in the middle of a
        word, the tempo, "Delete my song". `paper-more`: the same notes on half the
        beat, and the code before the AI. Also tried by hand: nine sizes from 320 to
        1440 px, a simulated phone keyboard, the Tab key alone, less motion, and no
        server. The text on the drawing keeps a contrast of 4.5:1 or more while the
        music plays.
  - [x] The page did not get slower to open. Nine visits each, in turn with the page
        of A20, on a busy test machine (median): text after 0.6 s with both, buttons
        after 2.6 s, and 2.8 s before. It loads 12 kB more.
  - [ ] Not tested here: **no real language model has answered a wish yet.** The
        runs show what the server and the page do with an answer, not how good the
        answers are. Also a real phone, Safari and the sound.
  - [x] For the limit in dollars (A22): a change in words is its own step in
        `npm run stats`. An estimate from the length of the question: 0.4 cents for
        usual code, 6 cents for the longest code that is allowed, with two attempts.

- [x] **A20 — The page on paper is the start page** (built 2026-12-25, branch
      `paper-start`; active on the server after the next deploy):
  - [x] **Two pages, two addresses.** `/` is the page on paper
        (`app/frontend/index.html`), `/classic.html` the React page from before; one
        quiet link in the footer leads there. The test address `/sketch.html` goes
        on working, because the server answers every address it does not know with
        the start page.
  - [x] **Opening it asks no other server.** Its two fonts came from Google, and the
        page stayed empty until Google had answered. They are part of the site now
        (`src/sketch/fonts.css`).
  - [x] **What others see when somebody sends the address:** a title, two sentences
        and a picture, which the page has drawn itself (`public/card.jpg`), and an
        icon of its own.
  - [x] **It answers sooner.** Before anything can be drawn or tapped, the page
        computes the grain of its paper. It did so in a slow way: 2.7 s on the test
        machine, 0.4 s now, and the same grain to the last byte.
  - [x] Proof: 14 browser runs, two of them with the built files. One converts a song
        on the earlier page and opens the start page: it says "… is ready", and one
        tap shows the code. Opened with an empty cache, the page asks for nothing
        outside its own address.
  - [x] Opened like a new visitor (phone size, 9 Mbit/s, two cores without a graphics
        chip, median of five): text to be seen after 0.4 s, buttons that answer after
        1.5 s. As the test page it took 0.9 s and 2.5 s; the earlier page takes 0.5 s
        and 0.4 s.
  - [ ] Next: buttons that answer before the first drawing is computed, and a small
        drawing to begin with where there is no graphics chip.
  - [ ] Not tested here: a real phone, Safari and a graphics chip.

- [x] **A21 — A library of free scores to look for** (the data: built 2026-12-25,
      branch `song-search`; on the page: 2026-12-26, branch `song-search-page`, active
      after the next deploy):
  - [x] **3,848 openings of old pieces, as notes.** The page writes the code by
        itself: no server, no graphics card, no recording. They are from PDMX, scores
        that volunteers have typed. Which ones, and why those: `library/README.md`.
  - [x] **The free label alone was not enough.** Every composer died in 1930 or
        earlier, everything stays out in which somebody else may have rights (2,432
        scores, most of them choir scores of one library), and so do files that hold
        another piece than their label says. The pieces that most people have opened
        were read one by one.
  - [x] **A line of code for every hand and instrument.** `write.js` takes a score
        with lines of its own: "right hand", "left hand", "violin 1", each with a
        sound that Strudel has. Code without such lines is the same letter by letter.
  - [x] **Finding a piece** (`src/sketch/library.ts`): `find` takes words in any
        order, their beginnings, other names ("Moonlight", "Elvira Madigan") and one
        wrong letter. Several scores of one work count as one, the best comes first.
        `open` gives the score with its code, `more` six pieces that are like it,
        `tips` eight for a day. When the library is built again while the page is
        open, a piece still opens with its own notes.
  - [x] Proof: every score was read from two files, and the notes agree. Real
        Strudel plays every single one exactly as its score says. 27 questions as
        visitors type them have the right piece first.
  - [x] **A search line on the start page,** the first thing one can touch. From the
        first letter on there are at most seven works, the best first, each with its own
        small figure and the letters that fit underlined. Several versions of a work are
        one row. When nothing fits, the page says why, and offers one's own song and
        three pieces. The list ends above the keyboard of a phone.
  - [x] **Eight pieces to start with,** others every day. They take the place of the
        five examples. One's own song stays the large dark button above them.
  - [x] **A piece opens at once,** without the waiting scene: its figure, its code, the
        way to the original score, and six pieces like it. It has an address,
        `/?piece=5300478`, that one can send to somebody. Back leads to the list with
        the same words.
  - [x] **No server is needed for this.** Everything is looked up in the browser, and
        nothing that somebody types is sent or stored.
  - [x] **The start is not slower.** The page loads 142 instead of 153 kB until it
        works. The search comes after it, and the index when somebody touches the line
        or when the page has been quiet for two seconds. On a processor four times
        slower than the one used here the rows stand 7 ms after a letter (half of 249
        letters; 95 of 100 within 72 ms), and a quarter of a second after the first one
        of a visit.
  - [x] Proof: 37 new unit tests. Seven new runs in a real browser: find a piece, open
        it, its address, a library that does not arrive, the keys alone, less motion,
        and next to a song of one's own. The 27 earlier runs still pass. Twenty searches
        typed as a visitor would ("mozzart", "beeth 5") have the right piece first
        whenever the library has it. Six pieces by numbers: the player gives exactly the
        notes of the score, and every line is loud enough to be heard.
  - [ ] Not tested here: how the pieces sound, a real phone, and Safari. A chat that
        shows a preview of a piece's address shows the picture of Restrudel, not the
        piece: the server would have to know the pieces for that.

- [x] **A22 — A limit in dollars** (architecture step 4, second half, built
      2026-12-26, branch `arch-4b-limit-in-dollars`; active on the server after the
      next deploy):
  - [x] **The server stops asking for paid work** when it has cost about $1 in 24
        hours or $10 in 30 days, and one visitor has at most a quarter of a day
        (`app/backend/src/budget.mjs`). All three are settings. Both times are windows
        that move along, so midnight brings no new money. `LIMIT_USD_PER_DAY=0` is the
        switch that stops everything that costs money.
  - [x] **What costs nothing goes on:** the pieces of the library, the examples that
        are converted already, and code written from the notes without the language
        model.
  - [x] **The sentence says why, until when, and what still works:** "This free demo
        has used its money for today. New conversions work again in about 5 hours. All
        pieces of the library still open.", and next to it *Find a piece*. The earlier
        page leads to its examples. A wish is refused where it was typed, and its
        words stay there.
  - [x] **A job holds money from its start on:** 4 cents for a conversion, 2 for the
        same notes written again, 1 to 6 for a change in words (the longer the code, the
        more). At its end only what was measured counts. So eight jobs at the same moment
        cannot all count on the last cent, and a cancelled one lets go when nothing works
        on it any more.
  - [x] **A cost that nobody knows is not free.** A GPU run without a price counts the
        time that we waited for it, a call to the language model without one 3 cents.
        When no GPU had the job, when the model refused, and for the stand-ins of a
        development machine it is 0.
  - [x] **A restart does not begin at zero.** Both sums are read from the numbers that
        A16 writes down anyway, so the database did not have to change. Whose money it
        was stays in memory only, for a day; the share of a visitor begins again.
  - [x] **A refusal uses up nothing,** and a conversion that fails because of us no
        longer counts as one of the visitor's.
  - [x] **To look at it:** the last line of `npm run stats`, and `/healthz`: which limit
        is in the way, and whether the last three conversions all failed because of us.
        `npm run examples` counts for no visitor, only for all together, and says at its
        end how much of the money is used.
  - [x] On the way: a limit or a price that is no plain number stops the start and is
        named. The other fixed limits are in the table of `deploy/README.md`.
  - [x] Proof: 318 server tests and 294 page tests pass, 77 of them new. Each of 72
        deliberate faults makes the test fail that is meant for it. In a real browser the
        new runs `money`, `paper-money` and `paper-paused` use the limit up, set it to 0
        and open what costs nothing; twelve older runs that touch the same places pass as
        before.
  - [ ] It is an estimate: the seconds that RunPod bills while a worker waits for the next
        job are not in it, and a conversion that is running is not broken off. So two
        ceilings outside of this program stay necessary (`deploy/README.md`, Limits).
  - [ ] Not tested here: the bills of RunPod and Anthropic next to our sum, a real phone,
        Safari.

- [x] **A23 — The page listens to a song that plays nearby, and answers sooner** (built
      2026-12-26, branch `listen`):
  - [x] **"Listen" next to "Your own song"**, and the first way when the search finds
        nothing: a song that somebody has only in an app plays on another device, and
        the page hears it. It says first what will happen; only the second press lets
        the browser ask for the microphone. A ring closes in 15 seconds with the sound
        drawn on it. What was heard is then a file like any other, with its loudest
        eight seconds marked.
  - [x] **The microphone is open while the ring closes, and not longer:** all its tracks
        are stopped at the end, by *Stop* and *Back*, and when the tab is left or closed
        (`app/frontend/src/sketch/microphone.ts`). What was heard leaves the browser
        like a chosen file does.
  - [x] **No money left is said before the work, not after it:** before the browser asks
        for the microphone, and before somebody marks a part of a file. The page asks
        `/healthz` for that.
  - [x] Refused, silence, no microphone, one that another program has, a page without
        https: one sentence each, and a file still works.
  - [x] **The buttons answer before the first drawing is made:** after 191 ms of
        processor time instead of 549, and the page stands still for 117 ms at
        most instead of 450 (headless Chrome, median of 8 visits each). The figure of a
        piece comes from the index and is not worked out again when its notes are here.
  - [x] On the way: the last words of the page end at the edges of the paper and do not
        run on over the board.
  - [x] Proof: 39 new page tests, 333 in all. Five new runs in a real browser:
        `paper-listen`, `paper-leaving`, `paper-deaf`, `paper-broke`, `paper-early`; the
        37 older ones pass. Each of 80 deliberate faults makes the test or run
        fail that is meant for it.
  - [ ] How well the model hears a room is not known: it has learned from clean files.
        `analysis/phone_in_a_room.py` makes such recordings out of songs whose notes are
        known, so that both can be scored the same way. That needs a graphics card.
  - [ ] Not tested here: a real phone with a real microphone, Safari, and the sound. When
        a song is "too quiet" is a guess until then.
- [x] **A24 — Same notes** (architecture step 5, built 2026-12-28, branch `same-notes`;
      active on the server after the next deploy):
  - [x] **The AI's clean-up may not change the song.** It makes the converter's code nicer
        to read and to hear, and until now nobody looked whether it still played the same.
        Now a program reads both codes with the real engine and compares them note for
        note, in two rounds of the song (`app/backend/src/score/notes.mjs`): pitch, time,
        length, drums, tempo, and whether a note is heard at all. One without volume, or
        with a sound that the page does not have, counts as missing (`sounds.json`, read
        out of Strudel's editor in a real browser by `test/browser/sounds.mjs`).
  - [x] **One correction, then the code from before.** With a difference the model gets the
        list ("voice 2, bar 3, step 5: e4 became f4") and one more try, never a third. After
        that the visitor gets the code without the clean-up and a sentence that says why:
        "The AI's clean-up changed 3 notes, so this is the code without it."
  - [x] **The code from before is good on its own** (`src/codegen/drums.mjs`). The converter
        writes drums as notes of an instrument and ends every voice with its own last note,
        so that a shorter one begins again too early. Now drums are drums that the machine
        has, and all voices are equally long. Both used to be the AI's work, and were
        missing whenever it failed.
  - [x] **"Change it" says what has become of the notes:** "2 lines are different. The notes
        are the same." The code from before is read while the AI writes.
  - [x] **Claude Haiku 5.5** with little effort to think, at a tenth of the price for a
        token (`LLM_MODEL`, `LLM_EFFORT`). An answer that is cut off, refused or slower than
        a minute has a name of its own. A call that fails at once is made once more.
  - [x] **To look at it:** `npm run stats` counts how the clean-ups have ended, in one word
        each: `same`, `repaired`, `notes_changed`, `not_valid`, `cut_off`, `refused`,
        `unavailable`.
  - [x] Reading two rounds and giving back every note takes as long as counting the notes
        of four bars did: 1.2 s instead of 1.3 s for a usual clip (5 bars), 3.9 s instead of
        3.5 s for the longest one (11 bars), on a small machine. The places of the notes in
        the text are left out now, because only an editor needs them.
  - [x] Proof: 300 songs from the generator with 12,379 notes (`test/many_songs.mjs`).
        Written in other words there was no false alarm, and one changed thing was found in
        all 300. 388 server tests (70 new) and 333 page tests, none skipped. 95 faults were
        put into the new code on purpose, one at a time, and a test fails for each. New runs
        in a real browser: `paper-notes` and `notes`, with an AI that changes a note.
  - [ ] Not tried here: the real model. How often it changes a note, and how often the
        correction helps, `npm run stats` says after the deploy.
  - [ ] Not judged: what a filter or an envelope does to the volume. A bass behind a very low
        filter counts as heard.
- [x] **A25 — Our own program writes the code** (architecture step 6, built 2026-12-28,
      branch `own-writer`; active on the server after the next deploy):
  - [x] **The notes say how fast a song is, and where it begins** (`app/backend/src/score/grid.mjs`).
        The GPU worker can only name a few tempos (117.2 or 125, and nothing between),
        sometimes it counts every second or third beat, and a visitor cuts a part anywhere. So
        three of ten notes stood on a wrong step before the AI was even asked. Now the tempo
        that was said is only where a search begins: the tempo and the beginning that bring all
        notes closest to a step win. A tempo that a visitor types in stays as it is.
  - [x] A bar has 16 steps, 12 for a shuffle, and 32 or 24 when a slow song has quick runs:
        5 of 100 clips of real songs need those.
  - [x] **Every note is as long as it was heard** (`src/codegen/write.mjs`). Until now each
        lasted until the next one of its instrument. Short notes get a `.clip(.5)`, held ones go
        on over the bar line, and a chord under a tune has a line of its own. The shortest text
        for it is found by the page's writer, the one that has written the library
        (`app/frontend/src/sketch/write.js`), so both look alike.
  - [x] **The recording and the code stand together on the page.** The result says in which
        second of the part its code begins (`offsetSec`). Whoever changes from one to the other
        stays at the same place in the music, and the light in the text follows both.
  - [x] **The comparison of A24 knows the new form:** a lost `.clip` is a difference now,
        because it changes how long the notes are. Every sign of our own text was taken out
        once, and each time it is noticed.
  - [x] **The borrowed converter is gone**, and with it Python on the server and a MIDI file
        for every conversion. An update needs nothing by hand. The set-up script has the
        examples converted again; until then visitors get the answers from before.
  - [x] **To look at it:** `npm run stats` counts how often the notes knew the tempo better:
        `as_said`, `corrected`, `another_beat`, `typed`.
  - [x] Proof, with notes that tremble as a model hears them, the borrowed converter against
        our own program:

        | how much is right | before | now |
        | --- | --- | --- |
        | notes that begin at the right time, 318 clips of 106 real songs | 60.9 % | 99.0 % |
        | … in the worst tenth of them | 6.4 % | 90.3 % |
        | notes that also end there | 18.6 % | 94.3 % |
        | letters of a code, on average | 440 | 368 |
        | the same for 300 songs of the generator: begin | 69.3 % | 98.2 % |
        | … in the worst tenth of them | 20.9 % | 82.9 % |
        | … also end there | 11.0 % | 96.0 % |
        | … letters | 418 | 231 |

        The real songs are the ones that no model was trained on. The last four lines are
        `node test/whole_way.mjs 300`, and `node test/right_place.mjs` measures the beat alone,
        for eight kinds of music: 43 to 74 % of the notes stood in the right place before, 95
        to 100 % do now, and no kind has become worse. 64 rules were taken out on purpose, one
        at a time, and a test fails for each.
  - [ ] **A visitor does not get the code sooner.** The writing itself is much quicker, but the
        check that plays the code takes most of the time, before as now: 1.2 s for a normal clip
        (1.4 s before) and 4.4 s for the longest (4.1 s before), without the AI.
  - [ ] **Not guessed: which beat is the first of a bar.** It was right in 56 of 100 clips of real
        songs, and nine of ten were asked for. So a code can begin with the second beat of a bar.
        What stands together in the song stands together in the code all the same.
  - [ ] Still wrong: rhythms that have no place on such steps. 23 of the 300 songs of the generator
        have fewer than nine of ten notes in the right place: 18 of them have notes on neither
        sixteenths nor thirds, for example five in a beat, and 3 have both at the same time. And
        a waltz has bars of four beats. A clip that is no whole number of bars has a pause at
        the end of its loop, as before.
  - [ ] Not tried here: the real model, and what it sounds like to somebody.

- [x] **A26 — Steps as a list, models as a table** (architecture step 7, built 2026-12-29,
      branch `steps-as-a-list`; active on the server after the next deploy):
  - [x] **A conversion is a list of steps** (`src/steps.mjs`): name, work, how long it may take,
        whether it may fail. One runner (`src/jobs.mjs`) measures every step, writes down what
        came out, tells the page and frees the place in line. For a visitor nothing changed;
        eleven tests of what a conversion did before were written first and pass before and after.
  - [x] **Every step has a last limit of its own:** 2 minutes to cut, 15 to listen, 8 to write.
        What a step calls has shorter ones. These are for the day when those do not work.
  - [x] **The models are a table** (`src/models.mjs`): where each one runs, its licence, what it
        can do, how many snippets it takes at once, its price. `TRANSCRIBER` names an entry, and
        a name that is none ends the start with a sentence. A test adds a second model with
        one entry and runs a whole conversion through it. The `.env` of today means what it meant.
  - [x] **Two snippets at a time go to the GPU** (`GPU_AT_ONCE`; the model on this machine
        takes one). First come, first served, but one visitor does not fill all places while
        others wait, and nobody waits for ever. The page says how many are before one's own,
        and that is true at that moment: the line is the order in which they will go in.
  - [x] **A GPU that does not answer keeps nobody else waiting.** After the second question
        without an answer the conversion gives its place back and goes on asking: the GPU has
        the snippet already, so asking needs no place. With one place the next visitor had a
        turn after 5 seconds.
  - [x] **The song is drawn before its code is there.** The notes go to the page as soon as they
        are known, on the grid that the code will have, so nothing moves when it comes. With
        6 seconds of listening and 6 of clean-up (a fake GPU, a fake AI) a visitor sees the
        song after 9 seconds instead of 17, and has the code after 18 instead of 22. When the
        code fails, the drawing stays, the page says what happened, and *Write it once more*
        tries only that.
  - [x] **A page from before a deploy goes on working, and so does a new page with a server from
        before.** Both say which protocol they speak (2; who says nothing has 1), and a new kind
        of message goes only to a page that knows it. Both pairs were tried in a browser.
  - [ ] **The endpoint has to take two as well:** *max workers* 2 at RunPod. With 1 the second
        snippet waits there instead of here, and the estimate of its price is too high.
  - [ ] Left open: a snippet that cannot even be handed over fails at once, as before, instead of
        waiting for the GPU. It is not sent twice, because nobody knows whether it has arrived.
  - [ ] Left out: that a visitor chooses between models of the table. There is one real one.

- [x] **A27 — The same conversion from the command line** (architecture step 8, built 2026-12-31,
      branch `command-line`). The test bench for a set of songs:
      [how to use it](../app/README.md#many-songs-at-once).
  - [x] **`npm run convert` turns a list of songs into code** (`src/run.mjs`), with the steps, the
        limits and the retries of the website: a run is a job manager of its own with a store
        of its own. A test converts the same song over the web socket and from the command
        line, in four ways, and gets the same code, the same notes and the same question to the GPU.
  - [x] **A run is a folder** with what was asked, one row per song, the notes, the MIDI and the
        code. After a crash or Ctrl-C the same command goes on, and nothing is paid twice.
  - [x] **Two runs next to each other,** song by song: notes, length of the code, seconds,
        dollars, errors. No grade for the music; its place is there.
  - [x] **A limit in dollars for each run** (1 without a word), said before the start. The limits
        and the database of the website are not touched.
  - [x] **The notes of an earlier run can be written again** without the GPU, so a change of the
        writer costs nothing and takes a second per song.
  - [x] **Locked songs** run only with `--locked`, and the report says that they did.
  - [ ] Not yet: the songs, and a grade for each.

> **Decision gate (after A1):** if real-mp3 transcription quality is unusable
> (domain gap), the app pivots to "Strudel-ish input first" demo scope while
> Track B closes the gap — the architecture doesn't change either way.

## Phase 8 — Model v2: shift to electronic music (Track B) 🔥
**Outcome:** a checkpoint that beats strudel50 on **real electronic music**
(not just Strudel-rendered audio), with forgetting no worse, measured on a
trustworthy eval. **Strict ordering (decided 2026-07-15): ground truth → data
reset → corpus growth → strategy rethink → split by repository → only then
generate → only then train** (the Phase 6 split leaked; regenerating before
re-splitting would bake the leak in again).

- [x] **B0 — Ground truth: what did the base model train on?** Done 2026-07-15.
      Base's entire synth-timbre experience = **~26 static Kontakt sample
      patches** (Slakh; 14 lead + 12 pad) — nothing live-synthesized.
      **Synth Bass (GM 38–39) was never seen at all** (Slakh skipped all 27
      synth-bass stems; the class folds into Electric Bass) — explains our
      Bass 0.000. Its own eval: Synth Lead F1 **0.820 in-domain → 0.023 on
      RWC-Pop** (Pad 0.413 → 0.009). E-GMD contributed electronic *drum-module*
      timbres only. Consequence: few static timbres from one renderer ⇒ the
      same cliff one renderer over — B2–B6 maximize timbre/renderer diversity.
- [x] **B1 — Purge the leak-tainted generated data.** Done 2026-07-15: removed
      `dataset/batches/` (2009 files) + `enhanced_all.yaml`/`sketches_all.yaml`;
      `scripts/dataset/purge_generated_drive.py` (dry-run by default) removes
      the Drive renders + index entries. Generator code and the real corpus
      untouched; regenerated train-side only in B6.
- [x] **B2 — Grow the corpus: scrape strudel.cc.** Done 2026-07-15 — **public
      supply is saturated**: strudel.cc's examples are already in-corpus (via
      the two Strudel-repo sources' `tunes.mjs`), no scrapeable public gallery
      exists, the GitHub ecosystem is tooling not songs, and the 4 candidate
      repos found are blocked on license or format. Built `corpus/sources.yaml`
      (pluggable manifest: 8 ingested + 4 candidates with blockers) +
      `scripts/corpus/add_sources.sh`. Real growth = generation (B6) + app
      uploads (A6).
- [x] **B3 — External labeled electronic data.** Survey done 2026-07-15;
      executed 2026-07-17 (locally — no Colab needed):
      - **NES-MDB built: 5,274 songs / 46.1 h / 5.5 GB**, official in-tarball
        split (4500/402/372); **synth bass (prog 38) in 4,670 songs** — the
        class Slakh dropped; render via ValleyBell/libvgm `vgm2wav` (VGMs loop
        → truncated to label duration); noise voice → GM drums on ch 9.
      - **Surge XT + DawDreamer work headless** (136× realtime, no xvfb);
        `scripts/dataset/render_synths.py` **implemented**: drives Surge's
        2855 live params for timbre coverage (`.fxp` preset load is VST2-only
        → parameter route instead); fixed stuck-voice tails, startup click,
        phantom labels from inaudible voices, pitch-bend/CC leakage; verified
        0/12 misaligned.
      - **GigaMIDI: 2,000 electronic MIDIs staged** — license is **CC BY-NC
        4.0** (thesis-OK, blocks commercial use); feedstock only, no audio.
      - Rejected: NSynth (static samples = Slakh trap), fluidsynth/SF2
        (sampled), BitMIDI/VGMusic (unlicensed).
      - [ ] Surge render of the GigaMIDI feedstock: wired into nb04
            (`DOWNLOAD['synth']`) but **never executed** at scale.
- [x] **B4 — Generation/augmentation strategy.** Done 2026-07-15. Decisions:
      **S1** timbre sampled for *coverage*, not corpus frequency (notes/rhythm
      keep the corpus distribution); **S2** add time-preserving audio-domain
      augmentation (mastering chain); **S3** drum-bank rotation; mini-notation
      structure not worth investing (vary density instead); LLM-enhance
      repurposed to timbre-diversification, optional + ablation-gated.
- [x] **B5 — Split by SOURCE, frozen.** Done 2026-07-15: leave-repositories-out
      — **TEST = strudel-songs-collection (eefano) + strudel_trance (honcoops)
      = 124 patterns, held-out authors; TRAIN = the other 6 sources (731)**;
      the two Strudel forks stay together in train (shared `tunes.mjs`).
      Source of truth: `TEST_REPOS` in `preprocess_strudel.py` + notebook 01,
      mirrored by `split_role` in `corpus/sources.yaml`. Distributions
      recomputed **train-side only** (all 10 `analysis/results/*.json`,
      `corpus_test.json` v2). Dedup audit (`dedup_audit.py`): 0 cross-boundary
      duplicates, max test→train Jaccard 0.208 — provably leak-free.
- [x] **B6 — Train-side generation + augmentation.** Tooling done 2026-07-15
      (S1 `generate.mjs --timbre-coverage`, S2 `scripts/dataset/augment_audio.py`,
      S3 bank rotation — all verified: 7 waveforms spread, onsets within
      ±50 ms, banks rotate); codex backend wired in `enhance_samples.py`
      (optional). Executed 2026-07-17 locally: batch_1 500 sketches → 424
      usable; **full strudel set rebuilt = 1,022 songs (929 train / 45 val /
      48 test) + 929 S2 aug train entries (1,858 train)**; onset alignment
      median +0.4 ms; split checks PASS (0 leak); drum-alias label bug fixed
      (`kick/sn/…` were labeled Synth Lead 81). ⚠️ test split = 48 songs —
      wide error bars in B8.
- [x] **B7 — Fine-tune v2.** Done 2026-07-22, run `*_20260722-050418`: mix
      strudel .45 / nesmdb .15 / slakh .20 / maestro .10 / egmd .10, LR 3e-5 +
      cosine warmup 1000, 10k steps, bf16, **two seeds 42 + 1337** (via
      `pl.seed_everything`; ~7.5 h each on A100); checkpoints (759 MB
      `last.ckpt` + `metadata.json`) in Drive under
      `checkpoints/YourMT3+_fine_tuned_v2mix_s{42,1337}_20260722-050418/`.
      Pipeline fixes merged en route (PR #4 + final 2026-07-22 merge):
      raw-sketch ingestion, S2 aug indexing (train lists only), preset
      sentinel replacement, NES-MDB rebuild. Strategy deep-think (still
      partially unexecuted — WiSE-FT, codegen ladder):
      [finetune_strategy_B7.md](finetune_strategy_B7.md).
- [x] **B8 — Benchmark v2.** Done 2026-07-23 (also in README). Note-level F1,
      base → v2mix_s42 / v2mix_s1337:

      | benchmark | multi_f | pooled onset_f |
      |---|---|---|
      | corpus test (48 songs) | 0.207 → **0.462** / 0.460 | 0.373 → 0.334 / 0.309 |
      | synthetic b1 (val-diag, 18) | 0.109 → 0.422 / **0.446** | 0.159 → 0.309 / 0.320 |
      | NES-MDB test (50) | 0.068 → **0.606** / 0.599 | 0.351 → **0.640** / 0.626 |

      Seeds agree within ~0.02 — reproducible. (Base corpus multi_f is 0.207
      on the leak-free 48-song repo-level split, vs 0.521 on the old leaky
      111-file Phase 6 eval.) **Ship decision made 2026-07-24: v2mix_s42 is
      the app's deployment model (strudel50 retired) — executed via Phase 7
      A1b.** Remaining eval work:
      - [ ] External real-EDM eval (hand-labeled clips; A6 opt-in uploads
            feed this).
      - [ ] Program confusion matrix, drums-excluded multi_f, per-class event
            counts.
- [x] **B9 — Training audio in which every labelled note can be heard** (built
      2026-12-26, branch `training-audio`). How it was before, in numbers:
      [scripts/dataset/README.md](../scripts/dataset/README.md).
  - [x] **What the player leaves out it names** (`render_offline.mjs --report`, exit
        code 3), and `preprocess_strudel.py` drops these labels and counts them.
  - [x] **It plays what was missing.** `supersaw`, `pulse` and the effects are
        AudioWorklets. node-web-audio-api could run them all the time, it only
        refuses the `data:` address in which superdough hands them over. And the
        banks are now those that strudel.cc has loaded when it opens: General MIDI,
        piano, VCSL, drum machines.
  - [x] **One table of instruments** (`data_gen/instruments.json`) for the labels and
        the programs. A guitar is no Synth Lead any more, a low piano no Synth Bass.
  - [x] Labelled notes whose sound is in none of the loaded banks:

        | | before | after |
        |---|---|---|
        | songs of people for the training (540 songs, 36,927 notes) | 7.2 % | 0 |
        | generated sketches (438 songs, 24,066 notes) | 13.3 % | 8.7 % |
        | test (51 songs, 6,796 notes) | 15.7 % | 0 |

        Played for real with the new player: all 64 test songs that have a label and a
        sound (the first training had 48), 7,671 labelled notes. 6,224 of them are in
        the audio. The other 1,447, in five songs, are silent in the song itself
        (volume 0), and their labels go. The table has 51 test songs, not 48, because
        three were completely silent before and had been left out.
  - [ ] **Before the next training:** build every song again, and measure the old
        checkpoints on the new test songs.
  - [x] **The generator asks only for sounds that exist** (branch `real-songs`). In
        500 sketches of the old one 28.9 % of the events named a sound that strudel.cc
        does not have (`fm` as a waveform, `emudrumulator_sawtooth`, words from other
        people's sample folders), 176 a chord as a note, 16 sketches had nothing at
        all to play, and a voice with `.scale("G4 minor")` lost half of its notes. In
        500 of the new one all of this is 0, and the drums come from 71 machines
        instead of 8. A melody of step numbers (`n`) always has a scale now: without
        one a synthesizer plays the same C again and again, 1,470 events in 48 of the
        500 sketches before, 351 now, all in voices that mix it with a drum.
  - [x] **More real songs, at their right speed** (branch `real-songs`). 60 of the
        124 test songs did not run in `strudel_eval.mjs`, although they run on
        strudel.cc. It now follows the rules of Strudel's own REPL, and a test
        compares the two event by event. 120 of the 124 give the same events in
        both. The other four run in neither without a browser (`initHydra`,
        `navigator.requestMIDIAccess`, twice `.euclidean`).

        | | before | after |
        |---|---|---|
        | test songs with a label | 65 of 124 | 118 of 124 |
        | songs for the training with a label | 544 of 731 | 582 of 731 |
        | test songs played at half their speed (`.cpm()`) | 12 | 0 |
        | drums without a label because the machine is in the name (`linndrum_bd`) | 546 in 7 songs | 0 |

        Played for real: 117 of the 118 test songs with a label (one is
        silent by itself), 33 minutes with 22,527 labelled notes. 20,317 of them are in
        the audio. 2,126 are silent in the song itself (volume 0), and 84 ask a guitar
        for notes below its recordings, which strudel.cc does not play either: these
        labels go. Of the songs for the training a sample was played, 26 of the 731: 20
        have a label, and all of their 1,308 notes are in the audio.

---

## Milestones
1. ✅ **M1 — Infra:** Colab mounts Drive; repo skeleton; Drive layout exists. (Ph 0)
2. ✅ **M2 — Analysis:** distributions of real Strudel sounds plotted & reviewed. (Ph 1)
3. ✅ **M3 — Labels:** pattern → MIDI/events working & verified. (Ph 2)
4. ✅ **M4 — Audio:** scalable WAV render validated (offline). (Ph 3)
5. ✅ **M5 — Dataset:** strudel + EGMD + MAESTRO + Slakh assembled in Drive in
   YourMT3 format (49.6k songs / 767 h). (Ph 4–5)
6. ✅ **M6 — Fine-tune:** strudel50 beats base on every Strudel category
   (Synth Lead 0.00→0.52, drums 0.53→0.84); benchmark + critique documented. (Ph 6)
7. 🔥 **M7 — App:** a real mp3 interval converts end-to-end to playable Strudel
   code in the deployed app (upload → RunPod → codegen → embedded REPL). (Ph 7)
8. 🎯 **M8 — Model v2:** a checkpoint beats strudel50 on the *external* real-
   electronic eval without worse forgetting, and ships in the app. (Ph 8)
   *Progress: v2mix (2 seeds) trained + benchmarked — corpus multi_f
   0.207→0.46, NES-MDB 0.068→0.61; external eval + ship remain.*

## Open questions / risks
- [x] SuperDough on `node-web-audio-api` — **resolved**: Phase 3 spike passed;
      `render_offline.mjs` renders synths, effects and sample banks.
- [x] Corpus size — do we also scrape strudel.cc / forums? **Resolved by B2
      (2026-07-15): the public supply is saturated; growth comes from
      generation (B6) and app uploads (A6), not scraping.**
- [x] Node-in-Colab ergonomics — **resolved in practice** across notebooks 00–06
      (apt/nvm Node install from Python cells, subprocess orchestration).
- [ ] How much timbre/FX to encode as labels vs. notes-only (affects events JSON).
      *(Phase 6 trained notes-only; synth params are dumped by the labeler but
      unused — revisit if codegen (Phase 7 A2) wants them.)*
- [x] Licensing of fetched corpus songs — **settled**: analysis-only; GPL repos
      referenced as shallow submodules, never vendored or redistributed.
- [x] Fine-tune integration risk — **resolved**: checkpoint loads and resumes
      cleanly; our labels matched the event-token format (Phase 6 completed).
