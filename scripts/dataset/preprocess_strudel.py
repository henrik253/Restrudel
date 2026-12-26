#!/usr/bin/env python3
"""Build the Strudel training dataset in YourMT3's native format.

Sources
  corpus    pattern snippets extracted from corpus/github/*. Split is
            REPOSITORY-level (Track B B5, TEST_REPOS): held-out repos become
            the Strudel test set; every other repo feeds train/validation.
  inspired  songs from dataset/enhanced_all.yaml (LLM-enhanced recompositions,
            ids inspired_*) — optional per B4; may be absent.
  sketches  raw generate.mjs sketches from dataset/sketches_all.yaml
            (ids sketch_<seed>_<i>) — the direct-S1 timbre-coverage path,
            trainable without the LLM step.

Per song (under <data-home>/strudel_yourmt3_16k/<id>/):
  song.js           the Strudel source
  labels.json       ground-truth events from data_gen/extract_labels.mjs
  mix.wav           16 kHz mono render (data_gen/render_offline.mjs)
  render_report.json which events are not in mix.wav (their labels are dropped)
  *_notes.npy       YourMT3 Note list      (utils.note_event_dataclasses.Note)
  *_note_events.npy YourMT3 NoteEvent list (via utils.note2event)
  *.mid             the labels as MIDI (their note_event2midi; listenable)

plus <data-home>/yourmt3_indexes/strudel_{train,validation,test}_file_list.json
(train/validation 95/5, hash-split; NO test — see split_of) in the exact
shape their loaders expect. <data-home>/strudel_sounds/ keeps the
downloaded samples.

Fine-tuning gotchas handled here:
  - audio is 16 kHz MONO (the model frontend's format);
  - programs land in the checkpoint's vocab buckets (MT3_FULL_PLUS, see
    programs.py): synth voices -> Synth Lead 80/81, low ones -> Synth Bass 38,
    recorded instruments -> their own;
  - clap has NO class in their GM drum vocab -> cp maps to 40 (Electric
    Snare: same "Snare Drum" bucket as sd=38, but distinguishable in MIDI);
  - binary velocity (their convention for synthetic data);
  - onset alignment audio<->labels is measured per song and reported;
  - a note that the player could not play loses its label (heard.py), and
    strudel_build_report.json counts them by sound;
  - every song passes queryArc (extraction fails -> song skipped + logged).

Usage:
  .venv/bin/python scripts/dataset/preprocess_strudel.py                # everything
  .venv/bin/python scripts/dataset/preprocess_strudel.py --limit 5     # smoke test
  .venv/bin/python scripts/dataset/preprocess_strudel.py --index-only  # rebuild JSONs
"""
import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import wave
from collections import Counter
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from heard import heard, sound_name  # noqa: E402
from programs import DRUM_PITCH, assign_programs, base_sound  # noqa: E402

REPO = Path(__file__).resolve().parents[2]
NODE_TIMEOUT = {  # seconds per song
    "extract_labels.mjs": 180,  # corpus snippets can be pathological
    "render_offline.mjs": 900,  # 200 distorted supersaws in ten seconds of music take minutes
}

# ---------------------------------------------------------------- amt/src ---
def import_amt(amt_src: Path):
    """Put YourMT3's amt/src on sys.path and import what we need."""
    sys.path.insert(0, str(amt_src))
    from utils.note_event_dataclasses import Note  # noqa: F401
    from utils.note2event import note2note_event, validate_notes, trim_overlapping_notes
    from utils.midi import note_event2midi
    return Note, note2note_event, validate_notes, trim_overlapping_notes, note_event2midi


# ------------------------------------------------------- corpus collection ---
# Extraction mirrors notebooks/01_strudel_corpus_analysis.ipynb (the 855-snippet set).
EXTS = (".js", ".mjs", ".mdx", ".md", ".txt")
PLAY_IDIOM = re.compile(r"(\$:|setcps?\(|setcpm\(|\bstack\s*\(|\bnote\s*\(|\bsound\s*\(|\.s\s*\(|\bs\s*\(\s*[\"'`])")
SKIP_PATH = re.compile(r"(node_modules|/dist/|/build/|\.test\.|/krill|/parser|packages/.*/src/)", re.I)

# Repository-level test split (Track B B5). Whole repos are held out as the
# Strudel test set — never a per-snippet hash — so near-duplicate patterns within
# a repo can't straddle the boundary and generation never sees a test author.
# MUST stay identical to notebooks/01_strudel_corpus_analysis.ipynb (TEST_REPOS) and
# corpus/sources.yaml (split_role: test). Frozen 2026-07-15.
TEST_REPOS = {"strudel-songs-collection", "strudel_trance"}


def snippet_hash(code: str) -> str:
    return hashlib.md5(re.sub(r"\s+", "", code).encode()).hexdigest()


def extract_snippets(path: str, text: str):
    ext = os.path.splitext(path)[1].lower()
    found = []
    if ext in (".mjs", ".js"):
        found += re.findall(r"=\s*`(.*?)`", text, re.S)
    if ext in (".mdx", ".md"):
        found += re.findall(r"```[a-zA-Z]*\n(.*?)```", text, re.S)
    if not found and ext in (".js", ".mjs", ".txt"):
        found.append(text)
    return [s for s in found if PLAY_IDIOM.search(s) and 15 < len(s) < 20000]


def collect_corpus(corpus_dir: Path, test_fraction: float = 0.0):
    """Repository-level train/test split (Track B B5), stable + leak-safe.

    Returns (train_pool, test), BOTH with full entries (incl. code) because the
    test-repo snippets are RENDERED as the Strudel test set. Test membership is
    by REPOSITORY (TEST_REPOS), matching the analysis notebook (notebooks/
    01_strudel_corpus_analysis.ipynb, TEST_REPOS) and corpus/sources.yaml — so the
    analysis train-pool and this train-pool are the identical set, and no test
    author touches the distributions or the train/validation indexes. The legacy
    `test_fraction` arg is ignored (kept for call-site compatibility).
    """
    train_pool, test, seen = [], [], set()
    for dirpath, _, files in os.walk(corpus_dir):
        if "/.git" in dirpath:
            continue
        for fn in sorted(files):
            if not fn.endswith(EXTS):
                continue
            p = os.path.join(dirpath, fn)
            rel = os.path.relpath(p, corpus_dir)
            if SKIP_PATH.search("/" + rel):
                continue
            try:
                text = open(p, encoding="utf-8", errors="ignore").read()
            except OSError:
                continue
            for snip in extract_snippets(p, text):
                h = snippet_hash(snip)
                if h in seen:
                    continue
                seen.add(h)
                source = rel.split(os.sep)[0]
                entry = {"id": f"corpus_{h[:10]}", "hash": h, "path": rel,
                         "source": source, "code": snip}
                # Repo-level split: whole repos are test (see TEST_REPOS).
                if source in TEST_REPOS:
                    test.append(entry)
                else:
                    train_pool.append(entry)
    return train_pool, test


def collect_inspired(yaml_path: Path):
    import yaml
    if not yaml_path.exists():
        # Track B B1: the leak-tainted generated set (batches + *_all.yaml) was
        # purged because it was sampled from distributions computed over the
        # FULL corpus (test files included). It is regenerated train-side only
        # in B6, after the repo-level split (B5). Until then, run corpus-only.
        print(f"inspired: {yaml_path.name} absent (purged in Track B B1) -> 0 songs")
        return []
    doc = yaml.safe_load(open(yaml_path))
    return [{"id": s["id"], "hash": snippet_hash(s["code"]), "path": str(yaml_path.name),
             "code": s["code"]} for s in doc["songs"] or []]


def collect_sketches(yaml_path: Path):
    """Raw generate.mjs sketches (dataset/sketches_all.yaml) — the direct-S1 path.

    B4/B6 made the LLM-enhance step optional, so the timbre-coverage sketches
    must be trainable WITHOUT it: this ingests them directly. Ids get a
    `sketch_` prefix (raw yaml ids are `<seed>_<i>`), keeping them separable
    from their `inspired_<seed>_<i>` LLM-enhanced twins for the B8
    coverage-vs-LLM ablation.
    """
    import yaml
    if not yaml_path.exists():
        print(f"sketches: {yaml_path.name} absent (generate in B6) -> 0 songs")
        return []
    doc = yaml.safe_load(open(yaml_path))
    return [{"id": f"sketch_{s['id']}", "hash": snippet_hash(s["code"]),
             "path": str(yaml_path.name), "code": s["code"]} for s in doc["songs"] or []]


# ----------------------------------------------------------- song pipeline ---
RENDERED = (0, 3)  # render_offline.mjs: every note is in the WAV, or its report names those that are not
SILENT = 2


def run_node(script: str, song_js: Path, extra: list) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["node", str(REPO / "data_gen" / script), "--file", str(song_js), *extra],
        cwd=REPO / "data_gen", capture_output=True, text=True, timeout=NODE_TIMEOUT[script],
    )


def node_error(r: subprocess.CompletedProcess) -> str:
    """The actual Error line from a node crash, not the last stack frame."""
    text = (r.stderr or "") + (r.stdout or "")
    for line in text.splitlines():
        if re.search(r"(^\w*Error|not defined|not a function|WARNING)", line.strip()):
            return line.strip()[:160]
    lines = text.strip().splitlines()
    return lines[-1][:160] if lines else "?"


def first_audio_onset(wav_path: Path, threshold=0.02) -> float:
    """Time of the first sample above threshold — cheap alignment probe."""
    with wave.open(str(wav_path)) as w:
        sr, n = w.getframerate(), w.getnframes()
        x = np.frombuffer(w.readframes(n), dtype="<i2").astype(np.float32) / 32768
    idx = np.argmax(np.abs(x) > threshold)
    return float(idx / sr) if np.abs(x[idx]) > threshold else float("nan")


def build_song(song, out_dir: Path, cycles: int, seconds: float, amt, stats):
    Note, note2note_event, validate_notes, trim_overlapping_notes, note_event2midi = amt
    sid = song["id"]
    d = out_dir / sid
    d.mkdir(parents=True, exist_ok=True)
    song_js = d / "song.js"
    song_js.write_text(song["code"].rstrip() + "\n")

    # 1. ground-truth labels (also the validity gate)
    labels_json = d / "labels.json"
    r = run_node("extract_labels.mjs", song_js, ["--cycles", str(cycles), "--seconds", str(seconds), "--out", str(labels_json)])
    if r.returncode != 0:
        stats["failed_eval"].append((sid, node_error(r)))
        return None
    labels = json.loads(labels_json.read_text())
    usable = [e for e in labels["events"] if e["kind"] in ("pitched", "drum")]
    # MIDI/tokenizer pitch range is 0-127; generated patterns can exceed it
    # (fundamentals up there are beyond the 16 kHz render's Nyquist anyway).
    in_range = [e for e in usable if e["kind"] == "drum" or 0 <= e["pitch"] <= 127]
    stats["pitch_out_of_range"] += len(usable) - len(in_range)
    usable = in_range
    if not usable:
        stats["no_events"].append(sid)
        return None

    # 2. audio: 16 kHz mono, tempo identical to the labels by construction
    wav, report_json = d / "mix.wav", d / "render_report.json"
    report_json.unlink(missing_ok=True)
    render = ["--cycles", str(labels["cycles"]), "--sr", "16000", "--ch", "1", "--out", str(wav), "--report", str(report_json),
              "--cache", str(out_dir.parent / "strudel_sounds")]  # every sound is downloaded once, not once per song
    r = run_node("render_offline.mjs", song_js, render)
    if r.returncode not in RENDERED + (SILENT,):  # once more: a sound bank did not load, or the player stumbled under load
        r = run_node("render_offline.mjs", song_js, render)
    if r.returncode not in RENDERED:
        stats["failed_render"].append((sid, node_error(r)))
        return None
    report = json.loads(report_json.read_text())
    unlabelled, _ = heard([e for e in labels["events"] if e["kind"] == "sample"], labels, report)
    stats["sounds_without_a_label"].update(map(sound_name, unlabelled))
    usable, silent = heard(usable, labels, report)
    stats["notes"] += len(usable)
    if silent:
        stats["silent_notes_dropped"] += len(silent)
        stats["songs_with_silent_notes"] += 1
        stats["silent_notes_by_sound"].update(map(sound_name, silent))
    if not usable:
        stats["no_events"].append(sid)
        return None

    # 3. YourMT3 Note / NoteEvent files
    programs = assign_programs(usable)
    notes = []
    for ev in usable:
        if ev["kind"] == "drum":
            notes.append(Note(is_drum=True, program=128, onset=ev["t"],
                              offset=ev["t"] + 0.01, pitch=DRUM_PITCH[base_sound(ev)], velocity=1))
        else:
            notes.append(Note(is_drum=False, program=programs[base_sound(ev)],
                              onset=ev["t"], offset=ev["t"] + max(ev["dur"], 0.01),
                              pitch=ev["pitch"], velocity=1))
    notes = sorted(notes, key=lambda n: (n.onset, n.is_drum, n.pitch))
    notes = trim_overlapping_notes(notes)
    notes = validate_notes(notes)
    note_events = note2note_event(notes)

    program_list = sorted({n.program for n in notes if not n.is_drum})
    has_drum = any(n.is_drum for n in notes)
    notes_file = d / f"{sid}_notes.npy"
    note_events_file = d / f"{sid}_note_events.npy"
    duration = labels["duration_s"]
    np.save(notes_file, {"strudel_id": sid, "program": program_list + ([128] if has_drum else []),
                         "is_drum": [0] * len(program_list) + ([1] if has_drum else []),
                         "duration_sec": duration, "notes": notes},
            allow_pickle=True)
    np.save(note_events_file, {"strudel_id": sid, "program": program_list + ([128] if has_drum else []),
                               "is_drum": [0] * len(program_list) + ([1] if has_drum else []),
                               "duration_sec": duration, "note_events": note_events},
            allow_pickle=True)
    midi_file = d / f"{sid}.mid"
    note_event2midi(note_events, str(midi_file))

    # 4. alignment probe: first label onset vs first audible sample
    label_t0 = min(n.onset for n in notes)
    audio_t0 = first_audio_onset(wav)
    if not np.isnan(audio_t0):
        stats["onset_deltas"].append(audio_t0 - label_t0)

    with wave.open(str(wav)) as w:
        n_frames = w.getnframes()
    return {
        "strudel_id": sid,
        "n_frames": n_frames,
        "mix_audio_file": str(wav),
        "notes_file": str(notes_file),
        "note_events_file": str(note_events_file),
        "midi_file": str(midi_file),
        "program": program_list + ([128] if has_drum else []),
        "is_drum": [0] * len(program_list) + ([1] if has_drum else []),
    }


def split_of(song_hash: str) -> str:
    """train/validation 95/5 by an independent hash bit-range (stable forever).

    Applies to the TRAIN-ELIGIBLE songs only: the 80% corpus train-pool and the
    synthetic inspired songs. None of them may enter test — scoring on our own
    synthetic/enhanced data, or on corpus snippets whose statistics shaped the
    generator, would flatter the numbers. The Strudel test split is filled
    exclusively by the 20% held-out corpus snippets (see main / test_hashes);
    the rest of testing uses the reference sets' canonical test splits and real
    recordings.
    """
    v = int(song_hash[8:16], 16) / 0xFFFFFFFF
    return "validation" if 0.9 <= v < 0.95 else "train"


# ------------------------------------------------------------------- main ---
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data-home", type=Path, default=REPO / "datasets")
    ap.add_argument("--amt-src", type=Path, default=REPO / "models" / "YourMT3" / "amt" / "src")
    ap.add_argument("--corpus-dir", type=Path, default=REPO / "corpus" / "github",
                    help="corpus root (submodules must be initialized)")
    ap.add_argument("--test-fraction", type=float, default=0.2,
                    help="fraction of corpus snippets held out as the test set "
                         "(must match the analysis notebook's TEST_FRACTION)")
    ap.add_argument("--cycles", type=int, default=8)
    ap.add_argument("--seconds", type=float, default=16, help="more cycles for a fast song: at least so much music")
    ap.add_argument("--limit", type=int, help="stop after N songs (smoke test)")
    ap.add_argument("--sources", default="corpus,inspired,sketches")
    ap.add_argument("--index-only", action="store_true",
                    help="rebuild file lists from already-built song folders")
    args = ap.parse_args()

    if not args.amt_src.exists():
        sys.exit(f"amt/src not found at {args.amt_src} — run scripts/fetch_yourmt3.py "
                 f"or pass --amt-src")
    amt = import_amt(args.amt_src)

    out_dir = args.data_home / "strudel_yourmt3_16k"
    index_dir = args.data_home / "yourmt3_indexes"
    index_dir.mkdir(parents=True, exist_ok=True)

    songs = []
    test_hashes = set()  # corpus-test snippet hashes -> forced into the test split
    sources = args.sources.split(",")
    if "corpus" in sources:
        if not any(args.corpus_dir.glob("*/*")):
            sys.exit(f"{args.corpus_dir} is empty — run: git submodule update --init --recursive")
        train_pool, corpus_test = collect_corpus(args.corpus_dir, args.test_fraction)
        test_hashes = {s["hash"] for s in corpus_test}
        (args.data_home / "strudel_corpus_test.json").write_text(json.dumps({
            "note": "Whole repositories (repo-level split, Track B B5) held out "
                    "from the analysis distributions AND from train/validation; "
                    "rendered here as the Strudel TEST set (real held-out human "
                    "patterns from authors absent from training).",
            "test_repos": sorted(TEST_REPOS),
            "n_test": len(corpus_test), "n_train_pool": len(train_pool),
            "test": [{k: s[k] for k in ("id", "hash", "path", "source")} for s in corpus_test]},
            indent=2) + "\n")
        print(f"corpus: {len(train_pool)} train-pool + {len(corpus_test)} held-out test "
              f"-> strudel_corpus_test.json")
        songs += train_pool + corpus_test
    if "inspired" in sources:
        inspired = collect_inspired(REPO / "dataset" / "enhanced_all.yaml")
        print(f"inspired: {len(inspired)} songs")
        songs += inspired
    if "sketches" in sources:
        sketches = collect_sketches(REPO / "dataset" / "sketches_all.yaml")
        print(f"sketches: {len(sketches)} songs")
        songs += sketches
    if args.limit:
        songs = songs[: args.limit]

    stats = {"failed_eval": [], "failed_render": [], "no_events": [], "pitch_out_of_range": 0,
             "notes": 0, "silent_notes_dropped": 0, "songs_with_silent_notes": 0, "silent_notes_by_sound": Counter(),
             "sounds_without_a_label": Counter(), "onset_deltas": []}
    entries = {}

    if args.index_only:
        for song in songs:
            d = out_dir / song["id"]
            nf = d / f"{song['id']}_notes.npy"
            required = [nf, d / f"{song['id']}_note_events.npy", d / f"{song['id']}.mid", d / "mix.wav"]
            if not all(f.exists() for f in required):
                continue
            meta = np.load(nf, allow_pickle=True).item()
            with wave.open(str(d / "mix.wav")) as w:
                n_frames = w.getnframes()
            entries[song["hash"]] = {
                "strudel_id": song["id"], "n_frames": n_frames,
                "mix_audio_file": str(d / "mix.wav"), "notes_file": str(nf),
                "note_events_file": str(d / f"{song['id']}_note_events.npy"),
                "midi_file": str(d / f"{song['id']}.mid"),
                "program": meta["program"], "is_drum": meta["is_drum"]}
    else:
        for i, song in enumerate(songs):
            try:
                entry = build_song(song, out_dir, args.cycles, args.seconds, amt, stats)
            except subprocess.TimeoutExpired as e:
                stats["failed_render"].append((song["id"], f"node timeout ({e.timeout:.0f}s)"))
                entry = None
            except Exception as e:  # keep the batch going; log the song
                stats["failed_eval"].append((song["id"], f"{type(e).__name__}: {e}"))
                entry = None
            if entry:
                entries[song["hash"]] = entry
            if (i + 1) % 25 == 0 or i + 1 == len(songs):
                print(f"  [{i + 1}/{len(songs)}] ok={len(entries)} "
                      f"eval_fail={len(stats['failed_eval'])} render_fail={len(stats['failed_render'])} "
                      f"empty={len(stats['no_events'])}")

    # index files: corpus-test snippets -> test; everything else -> train/val
    splits = {"train": {}, "validation": {}, "test": {}}
    for h, entry in entries.items():
        split = "test" if h in test_hashes else split_of(h)
        s = splits[split]
        s[str(len(s))] = entry
    for split, file_list in splits.items():
        out = index_dir / f"strudel_{split}_file_list.json"
        out.write_text(json.dumps(file_list, indent=4) + "\n")
        print(f"wrote {out} ({len(file_list)} songs)")

    # report
    if stats["onset_deltas"]:
        d = np.array(stats["onset_deltas"])
        print(f"\nonset alignment (audio first-transient minus first label onset):")
        print(f"  median {np.median(d) * 1000:+.1f} ms | p90 {np.percentile(d, 90) * 1000:+.1f} ms "
              f"| n={len(d)}  (attack envelopes make small positive values expected)")
        if abs(np.median(d)) > 0.03:
            print("  WARNING: median > 30 ms — check tempo handling before training!")
    if stats["silent_notes_dropped"]:
        print(f"notes without a sound, labels dropped: {stats['silent_notes_dropped']} (kept: {stats['notes']}) in "
              f"{stats['songs_with_silent_notes']} songs: {dict(stats['silent_notes_by_sound'].most_common(12))}")
    if stats["sounds_without_a_label"]:
        print(f"sounds that are no drum and have no known pitch, no label: {sum(stats['sounds_without_a_label'].values())}: "
              f"{dict(stats['sounds_without_a_label'].most_common(12))}")
    for key in ("failed_eval", "failed_render", "no_events"):
        if stats[key]:
            print(f"{key}: {len(stats[key])}")
            for item in stats[key][:8]:
                print(f"   {item}")
    if not args.index_only:  # index-only runs have empty stats; keep the build's report
        (args.data_home / "strudel_build_report.json").write_text(json.dumps(
            {k: (sorted(v) if isinstance(v, set) else v) for k, v in stats.items()},
            indent=2, default=str) + "\n")


if __name__ == "__main__":
    main()
