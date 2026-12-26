#!/usr/bin/env python3
"""Takes the chosen files out of PDMX's archives, without storing the archives (2.3 GB).

    python3 library/fetch.py WORK

reads WORK/rows.jsonl (choose.py) and writes WORK/mid/, WORK/mxl/ and WORK/sources.jsonl.
What is there already is not fetched again; it needs a quarter of an hour.
"""
from __future__ import annotations

import json
import sys
import tarfile
import urllib.request
from pathlib import Path

ARCHIVE = "https://zenodo.org/records/15571083/files/{}.tar.gz?download=1"


def members(name: str):
    """The files of an archive one after another, while it is being loaded."""
    request = urllib.request.Request(ARCHIVE.format(name), headers={"User-Agent": "research-agent/1.0"})
    with urllib.request.urlopen(request, timeout=120) as answer, tarfile.open(fileobj=answer, mode="r|gz") as tar:
        for m in tar:
            if m.isfile():
                yield m.name.removeprefix("./"), tar.extractfile(m)


def files(work: Path, name: str, wanted: set[str]) -> None:
    wanted = {x for x in wanted if not (work / x).exists()}
    print(f"{name}: {len(wanted)} files are missing", flush=True)
    for path, data in members(name) if wanted else ():
        if path in wanted:
            target = work / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data.read())
            wanted.discard(path)
            if not wanted:
                break
    if wanted:
        print(f"{name}: {len(wanted)} files are not in the archive")


def sources(work: Path, wanted: dict[str, str]) -> None:
    """Who uploaded a piece, for the link to it; what this person wrote about it, for there it says when the version is by
    somebody else; and how many bars and which key the score has, to know whether the file is really this score."""
    out = work / "sources.jsonl"
    known = {json.loads(line)["id"] for line in out.open(encoding="utf-8")} if out.exists() else set()
    wanted = {path: number for path, number in wanted.items() if number not in known}
    print(f"metadata: {len(wanted)} files are missing", flush=True)
    with out.open("a", encoding="utf-8") as f:
        for path, data in members("metadata") if wanted else ():
            if path in wanted:
                score = (json.loads(data.read()).get("data") or {}).get("score") or {}
                f.write(json.dumps({"id": wanted.pop(path), "user": (score.get("user") or {}).get("id"),
                                    "text": score.get("body") or score.get("description") or "",
                                    "bars": score.get("measures"), "key": score.get("keysig")}) + "\n")
                if not wanted:
                    break


def main(folder: str) -> None:
    work = Path(folder)
    rows = [json.loads(line) for line in (work / "rows.jsonl").open(encoding="utf-8")]
    sources(work, {r["metadata"]: r["id"] for r in rows})
    files(work, "mid", {f"mid/{r['file']}.mid" for r in rows})
    files(work, "mxl", {f"mxl/{r['file']}.mxl" for r in rows})


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    main(sys.argv[1])
