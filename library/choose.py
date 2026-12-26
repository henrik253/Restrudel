#!/usr/bin/env python3
"""Which rows of PDMX may be in the library.

    python3 library/choose.py PDMX.csv WORK

writes WORK/rows.jsonl, one piece per line, and WORK/files.txt, the files that are needed
of the archives mid.tar.gz and mxl.tar.gz. fetch.py takes them out.

The rule, and why it is so strict: README.md in this folder.
"""
from __future__ import annotations

import csv
import json
import re
import sys
import unicodedata
from pathlib import Path

HERE = Path(__file__).parent
LATEST_DEATH = 1930
LEAST_VIEWS = 10  # what fewer people have opened, nobody has checked

# a free score of an old piece may be somebody's own version of it
ARRANGED = re.compile(r"\b(arr|arrg|arranged|arrangement|arranger|version|cover|remix|medley|adapted|adapt\w*|transcri\w*)\b")

# and some rows are no pieces at all, or jokes and dances of today made from one
NO_PIECE = re.compile(r"\b(jazz|swing|bossa|meme|remake|impossible|analysis|accompaniment|accomp|assignment|audition|practice|"
                      r"untitled|harmonic exercises|progressions|cadences|subject|persianized|yikes)\b")

# UTF-8 that somebody has read as Latin-1: "DvoÅ\x99ák"
BROKEN = re.compile("[\u00c2-\u00df][\u0080-\u00bf]|[\u00e0-\u00ef][\u0080-\u00bf]{2}")


def repaired(text: str | None) -> str:
    """The same text without broken letters, "NA" (nothing there) and doubled spaces."""
    text = BROKEN.sub(lambda m: m[0].encode("latin-1").decode("utf-8", "replace"), text or "")
    return "" if text == "NA" else re.sub(r"\s+", " ", text).strip()


def plain(text: str) -> str:
    """Small letters without accents, for comparing."""
    flat = "".join(c for c in unicodedata.normalize("NFKD", text) if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]+", " ", flat.lower()).strip()


def composers() -> dict[str, tuple[str, int, int]]:
    """Name in PDMX -> name, born, died."""
    with open(HERE / "composers.tsv", encoding="utf-8", newline="") as f:
        rows = list(csv.DictReader(f, delimiter="\t"))
    known = {r["name in PDMX"]: (r["name"], int(r["born"]), int(r["died"])) for r in rows}
    late = [name for name, _, died in known.values() if died > LATEST_DEATH]
    if late:
        raise SystemExit(f"died after {LATEST_DEATH}: {late}")
    return known


def number(text: str) -> float:
    try:
        return float(text)
    except ValueError:
        return 0.0


def main(table: str, work: str) -> None:
    csv.field_size_limit(10 ** 9)
    known = composers()
    out = []
    with open(table, encoding="utf-8", newline="") as f:
        for r in csv.DictReader(f):
            composer = known.get(repaired(r["artist_name"]))
            if not composer or r["license_conflict"] == "True" or r["is_original"] == "True":
                continue
            if r["subset:deduplicated"] != "True" or r["mid"] in ("", "NA") or r["mxl"] in ("", "NA"):
                continue
            title, subtitle = repaired(r["title"]), repaired(r["subtitle"])
            if ARRANGED.search(plain(f"{title} {subtitle} {repaired(r['composer_name'])}")) or NO_PIECE.search(plain(title)):
                continue
            views, ratings = int(number(r["n_views"])), int(number(r["n_ratings"]))
            if views < LEAST_VIEWS and not ratings:
                continue
            out.append({
                "id": Path(r["metadata"]).stem, "file": r["mid"][6:-4], "title": title, "work": repaired(r["song_name"]),
                "subtitle": subtitle, "composer": composer[0], "born": composer[1], "died": composer[2],
                "views": views, "ratings": ratings, "rating": number(r["rating"]), "license": r["license"],
                "metadata": r["metadata"][2:],
            })
    # most liked first; the number only keeps the order the same every time
    out.sort(key=lambda r: (-r["views"], int(r["id"])))
    folder = Path(work)
    folder.mkdir(parents=True, exist_ok=True)
    with open(folder / "rows.jsonl", "w", encoding="utf-8") as f:
        f.writelines(json.dumps(r, ensure_ascii=False) + "\n" for r in out)
    (folder / "files.txt").write_text("".join(f"mid/{r['file']}.mid\nmxl/{r['file']}.mxl\n" for r in out))
    print(f"{len(out)} pieces by {len({r['composer'] for r in out})} composers")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    main(*sys.argv[1:])
