# scripts/dataset — fine-tuning data preparation

Builds the YourMT3+ fine-tuning corpus in the **exact format their training
code loads** (16 kHz mono WAV + `Note`/`NoteEvent` `.npy` + `yourmt3_indexes/
*_file_list.json`), and syncs it to Google Drive.

```
datasets/                          (gitignored; Drive-synced)
├── strudel_yourmt3_16k/<id>/      preprocess_strudel.py   corpus + sketches + LLM-enhanced
├── strudel_sounds/                the samples those songs play, downloaded once
├── lakh_yourmt3_16k/<id>/         prepare_lakh.py         electronic Lakh subset
├── slakh/ maestro_yourmt3_16k/ …  install_reference_sets.py   (their hosted sets)
├── yourmt3_indexes/*.json         the file lists their loaders read
├── strudel_corpus_test.json       two whole repositories — the Strudel TEST set
└── strudel_build_report.json      skip reasons, notes without a sound, alignment stats
```

## The scripts

| Script | What it does |
|---|---|
| `preprocess_strudel.py` | **Strudel → training data.** Corpus snippets (two whole repositories are the test set, `TEST_REPOS`), the raw sketches of `dataset/sketches_all.yaml` and the `dataset/enhanced_all.yaml` songs, where these files exist. Per song: 16 kHz mono render (`data_gen/render_offline.mjs`), ground-truth events (`data_gen/extract_labels.mjs`, same eval + tempo code path — aligned by construction, measured ≈ +0.3 ms), only the labels of notes that can be heard (`heard.py`), YourMT3 `.npy`s, MIDI, index entries (train/validation 95/5; **never test** — testing uses the reference sets' canonical test splits, the held-out repositories, and real recordings). |
| `prepare_lakh.py` | **Lakh MIDI (electronic subset) → labels** (+ placeholder audio). `--download` fetches lmd_full (~1.8 GB). Filter: drums present, ≥ 50 % of pitched notes on synth/electric programs, 30–600 s. Labels via their own `midi2note`. Audio is pluggable: `--render builtin` = toy synth placeholder; the real path is rendering through Surge XT / Vital / Dexed later. Without audio, entries stay in `lakh_staging_file_list.json` so loaders never see missing WAVs. |
| `install_reference_sets.py` | **Slakh / MAESTRO / EGMD** from YourMT3's own hosted, preprocessed 16 kHz archives (Zenodo/mirdata) — zero conversion. These are the **forgetting-mitigation** sets: mix them into fine-tuning batches (~20–50 %) so the model keeps piano/guitar/real-audio ability. ~30/19/36 GB. |
| `sync_drive.sh` | **datasets/ ↔ Google Drive** via rclone: `push`, `pull`, `check`. Credentials: one-time `rclone config` (browser OAuth) → `~/.config/rclone/rclone.conf`, machine-local, never in the repo. See the script header. |

## Quick start

```bash
# 0. one-time: model code + Drive login
.venv/bin/python scripts/fetch_yourmt3.py
brew install rclone && rclone config        # remote name: gdrive, type: drive

# 1. Strudel data (≈1,000 training songs: ~580 of the corpus, the rest sketches)
.venv/bin/python scripts/dataset/preprocess_strudel.py

# 2. electronic Lakh labels (audio rendering comes later)
.venv/bin/python scripts/dataset/prepare_lakh.py --download --limit 5000

# 3. reference sets for forgetting mitigation (big downloads)
.venv/bin/python scripts/dataset/install_reference_sets.py --sets egmd,maestro,slakh

# 4. store in Drive
scripts/dataset/sync_drive.sh push
```

Smoke-test flags: `--limit 5`, `--sources inspired`, `--index-only` (rebuild
JSONs without re-rendering).

## Design decisions (the fine-tuning gotchas, encoded)

- **16 kHz mono** everywhere — the model frontend's native format.
- **Programs land in the checkpoint's vocab buckets** (`MT3_FULL_PLUS`,
  `programs.py`): synthesizers → Synth Lead 80/81, below C3 (median of the voice)
  Synth Bass 38 (Electric Bass bucket); `note(...)` without `.s()` → Strudel's
  default triangle → 80; a recorded instrument (`piano`, `gm_oboe`) → its own
  program, also when it plays low. The table is `data_gen/instruments.json`.
- **Only what can be heard has a label.** The player names every note that is not in
  the WAV, and `heard.py` drops its label; `strudel_build_report.json` counts them
  by sound. A sound whose pitch nobody knows (a voice, a drum loop) has no label
  either.
- **Clap has no class in their GM drum vocab** (`GM_DRUM_NOTES`) — that's why
  the stock model misses 909 claps. `cp` maps to 40 (Electric Snare): trains
  as snare-class but stays distinct from `sd`=38 in the MIDI. Recovering a
  true clap class means extending the drum vocab (bigger change, later).
- **Binary velocity** (their synthetic-data convention).
- **Splits that never shift** — whole repositories for the test, so no author is in
  both sets; train/validation by a hash of the code.
- **Validity gate**: songs must evaluate through the real Strudel engine
  (queryArc) and render non-silent audio, or they're skipped and logged in
  `strudel_build_report.json`. In the corpus 582 of 731 pieces for the training and
  118 of 124 for the test have a label. Most of the others are no songs but programs,
  web pages and pieces of a tutorial.
- **At least 16 seconds of a song** (`--seconds`), and at least 8 cycles: a song that
  counts one beat as a cycle would be over after two seconds.
- **Alignment probe**: per song, first audible transient vs first label onset
  is measured and reported (warns if the median exceeds 30 ms).

## What was wrong with the data of the first training

The checkpoints of 2026 learned from songs in which some of the labelled notes cannot
be heard, and they were measured on such songs. The player left out what it could not
play and ended as if all was well, and the labels kept the note. Counted over the songs
of `v2mix`, which the programs of that time rebuild exactly:

| labelled notes without any sound | training + validation (974 songs, 60,793 notes) | test (48 songs, 6,535 notes) |
|---|---|---|
| the sound was not in the loaded banks (General MIDI, piano, …) | 9.6 % | 16.3 % |
| `supersaw`, `pulse` and effects such as `distort` | 2.0 % | 6.8 % |
| the song has more than 128 events | at most 0.9 % | 8.7 % |
| the song itself sets the volume to 0 | 0.1 % | 11.1 % |
| together, each note counted once | about 12 %, in 37 % of the songs | 42.9 %, in half of the songs |

The names were wrong as well: a sound that the old table did not know was called
Synth Lead, or Synth Bass when it was low. In the 48 test songs that is every fourth
pitched note (guitars, a piano, an oboe, strings), but nearly all of them are among the
silent ones: only 47 notes of one song sounded and had the wrong name.

And only 48 of the 124 real songs that are kept for the test were in it at all. The old
evaluator knew few of the rules of strudel.cc, so half of the songs did not run
(`setCps`, `all`, `samples`, `.piano`, a drawing), and twelve that ran were played at
half their speed (`.cpm`), the labels as well.

What follows for the numbers of the benchmark: base model and fine-tuned model heard
the same audio, so the comparison 0.21 → 0.46 stands. Both values are too low: of the
pitched notes in the test songs 62 % could not be heard by any model.

Repaired in December 2026: the evaluator follows Strudel's own REPL, the player plays
all of these sounds, names what it still cannot play, and those labels are dropped.
**The next training needs every song built again** (`preprocess_strudel.py` without
`--index-only`, which would keep the old labels), and a value measured on the new test
songs cannot be compared with 0.21 or 0.46: measure the old checkpoints on them again.

## What this does NOT do yet

- **Per-voice stems** for YourMT3's cross-stem mixing augmentation (highest-
  leverage next step: render each `$:`/`stack` voice separately).
- **Real synth rendering for Lakh** (Surge XT / Vital / Dexed presets).
- **Registering the datasets in their training config** — add a `"strudel"`
  preset to `amt/src/config/data_presets.py` pointing at these file lists
  when the fine-tuning run is set up.

## Colab notebook

For the Drive-first workflow (download reference sets into Drive, format docs,
dataset analysis, split-integrity checks): [notebooks/04_data_preparation.ipynb](../../notebooks/04_data_preparation.ipynb).
