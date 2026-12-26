#!/usr/bin/env python3
"""Reads the chosen files and writes the opening of every piece as a score.

    python3 library/read.py WORK            what has changed in the tables, and what is new
    python3 library/read.py WORK --again    everything, a quarter of an hour
    python3 library/read.py WORK 5522509    only this one, printed for reading

reads WORK/rows.jsonl (choose.py), WORK/mid/, WORK/mxl/, WORK/sources.jsonl (fetch.py), pieces.tsv and themes.tsv;
writes WORK/scores.jsonl. A break does no harm: it goes on where it stopped.
"""
from __future__ import annotations

import csv
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from compare import Played, set_octaves, settle  # noqa: E402
from musicxml import Piece, read  # noqa: E402
from openings import find_theme, opening, plain  # noqa: E402

HERE = Path(__file__).parent
AGREE = 0.98  # so many notes have to be in the MIDI file as well
FEW = 0.95    # so many are enough when all but two are there: four bars have only forty notes
EXACT = 0.88  # so many have to be there at the very same moment

# Every score was marked as free by the person who uploaded it. Some say something else themselves: "© 2012", or the name
# of another licence next to them. Who is right, nobody can tell from here, so they stay out.
CLAIM = re.compile(r"©|\bcopyright\b|all rights reserved|direitos reservados|don't copy|\bC(?:PDL|CARH)\b", re.I)
FREE = re.compile(r"\bno copyright|free of known copyright|public domain(?! library)", re.I)
LICENCE = re.compile(r"\bcc[ -]by\b|\bby-nc\b|\bnc-sa\b|creative commons attribution|CPDL\) licen[sc]e", re.I)
# The choir scores of one account are from the Choral Public Domain Library, where every edition has a licence of its own.
# The mark does not say which, so only those of them stay that say in the score that they are free.
CHOIRS = 33131263


def claimed(piece: Piece, user: int | None, text: str) -> str:
    """Why a score may not be as free as its mark says, or nothing."""
    printed = piece.rights + [t for texts in piece.credits.values() for t in texts]
    free = any(FREE.search(t) for t in printed)
    if LICENCE.search(text) or any(LICENCE.search(t) or CLAIM.search(t) and not FREE.search(t) for t in printed):
        return "somebody claims rights in it"
    return "an edition with a licence of its own" if user == CHOIRS and not free else ""


def mixed_up(piece: Piece, source: dict, title: str) -> bool:
    """The label and the file do not always belong together: "Albinoni" says the one, and in the other is a jazz piece of
    1936. PDMX's table knows how many bars and which key the labelled score has. When both are different, the file holds
    something else. When only one is, somebody has changed the score later, or moved it to the old pitch of A = 415 Hz."""
    m = re.match(r"([A-G])(\S*) major", source.get("key") or "")
    if not m or not piece.bars or source.get("bars") == piece.measures or "415" in title:
        return False
    signs = 7 * (m[2].endswith(("♯", "\u00af")) - m[2].endswith(("♭", "\u00ad")))  # some are stored in a broken way
    return ("FCGDAEB".index(m[1]) - 1 + signs - piece.bars[0].fifths) % 12 != 0


def decided() -> dict[str, dict[str, str]]:
    """What a reader has decided by hand, for each piece (pieces.tsv)."""
    with open(HERE / "pieces.tsv", encoding="utf-8", newline="") as f:
        return {r["id"]: {k: (v or "").strip() for k, v in r.items()} for r in csv.DictReader(f, delimiter="\t")}


def famous() -> list[tuple[str, re.Pattern, list[int]]]:
    """Melodies that everybody knows and that do not stand at the beginning (themes.tsv): composer, words, steps."""
    def pitch(name: str) -> int:
        letter, sign, octave = re.fullmatch(r"([a-g])([#b]?)(\d)", name).groups()
        return 12 * int(octave) + "c d ef g a b".index(letter) + {"#": 1, "b": -1, "": 0}[sign]
    out = []
    with open(HERE / "themes.tsv", encoding="utf-8", newline="") as f:
        for r in csv.DictReader(f, delimiter="\t"):
            tones = [pitch(x) for x in r["notes"].split()]
            out.append((r["composer"], re.compile(r["words"]), [b - a for a, b in zip(tones, tones[1:])]))
    return out


FAMOUS = famous()


def score_of(row: dict, work: Path, hand: dict[str, str], source: dict) -> dict:
    """The score of one piece, or why there is none."""
    title = f"{row['title']} {row['subtitle']} {row['work']}"
    try:
        piece = read(work / f"mxl/{row['file']}.mxl")
        if why := claimed(piece, source.get("user"), source.get("text", "")):
            return {"why": why}
        if mixed_up(piece, source, title):
            return {"why": "the file holds another score than its label says"}
        played = Played(work / f"mid/{row['file']}.mid")
        octaves = set_octaves(piece, played)
        settle(piece, played)
        start = hand.get("from", "")
        for composer, words, steps in [] if start else FAMOUS:
            if row["composer"].endswith(composer) and words.search(plain(title) + " "):
                start = start or find_theme(piece, steps)
        o = opening(piece, start, title, int(hand.get("bars") or 0), int(hand.get("bpm") or 0))
    except ValueError as e:
        return {"why": str(e)}
    except (KeyError, IndexError, StopIteration, OSError, SyntaxError) as e:  # a broken file; ParseError is a SyntaxError
        return {"why": f"the file cannot be read ({type(e).__name__})"}
    chosen = o.pop("chosen")
    exact, agree = played.agreement(chosen)
    missing = round((1 - agree) * len(chosen))
    if exact < EXACT or agree < (FEW if missing <= 2 else AGREE):
        return {"why": f"only {min(agree, exact):.1%} of the notes are in both files"}
    return {**o, "agree": round(exact, 4), "octaves": octaves,
            "credits": [t for kind in ("title", "subtitle") for t in piece.credits.get(kind, [])][:3]}


def main(folder: str, *more: str) -> None:
    work = Path(folder)
    rows = [json.loads(line) for line in (work / "rows.jsonl").open(encoding="utf-8")]
    hand = decided()
    source = {o["id"]: o for o in map(json.loads, (work / "sources.jsonl").open(encoding="utf-8"))}
    asked = {r["id"]: [hand.get(r["id"], {}).get(k, "") for k in ("from", "bars", "bpm")] for r in rows}
    if more and more[0] != "--again":
        for r in rows:
            if r["id"] in more:
                print(json.dumps({**r, **score_of(r, work, hand.get(r["id"], {}), source.get(r["id"], {}))}, ensure_ascii=False))
        return
    out = work / "scores.jsonl"
    known = {}
    if out.exists() and not more:
        for line in out.open(encoding="utf-8"):
            o = json.loads(line)
            if asked.get(o["id"]) == o["asked"]:
                known[o["id"]] = line
    todo = [r for r in rows if r["id"] not in known and (work / f"mxl/{r['file']}.mxl").exists() and (work / f"mid/{r['file']}.mid").exists()]
    print(f"{len(known)} are there, {len(todo)} to read", flush=True)
    with out.open("w", encoding="utf-8") as f:
        f.writelines(known.values())
        f.flush()
        for i, r in enumerate(todo, 1):
            o = {"id": r["id"], "asked": asked[r["id"]], **score_of(r, work, hand.get(r["id"], {}), source.get(r["id"], {}))}
            f.write(json.dumps(o, ensure_ascii=False) + "\n")
            if i % 100 == 0:
                f.flush()
                print(i, flush=True)
    results = [json.loads(line) for line in out.open(encoding="utf-8")]
    print(f"{sum('notes' in o for o in results)} scores, {sum('why' in o for o in results)} without")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    main(*sys.argv[1:])
