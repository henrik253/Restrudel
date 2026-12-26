"""A small reader for MIDI files. Only used to check musicxml.py: for every piece, PDMX has the notes twice."""
from __future__ import annotations

from pathlib import Path


def notes_of(path: str | Path) -> tuple[int, list[tuple[int, int, int, bool]]]:
    """How many ticks a quarter has, and the notes: (begin, length, pitch, is it a drum), sorted."""
    data = Path(path).read_bytes()
    if data[:4] != b"MThd":
        raise ValueError("not a MIDI file")
    tracks, division = int.from_bytes(data[10:12], "big"), int.from_bytes(data[12:14], "big")
    at = 8 + int.from_bytes(data[4:8], "big")
    out: list[tuple[int, int, int, bool]] = []

    def number() -> int:
        nonlocal at
        value = 0
        while True:
            byte = data[at]
            at += 1
            value = value << 7 | byte & 127
            if byte < 128:
                return value

    for _ in range(tracks):
        end = at + 8 + int.from_bytes(data[at + 4:at + 8], "big")
        at += 8
        time = status = 0
        sounding: dict[tuple[int, int], list[int]] = {}
        while at < end:
            time += number()
            if data[at] >= 128:
                status = data[at]
                at += 1
            if status >= 0xF0:
                if status == 0xFF:
                    at += 1
                length = number()
                at += length
                continue
            kind, channel, key = status & 0xF0, status & 15, data[at]
            at += 1 if kind in (0xC0, 0xD0) else 2
            if kind == 0x90 and data[at - 1] > 0:
                sounding.setdefault((channel, key), []).append(time)
            elif kind in (0x80, 0x90) and sounding.get((channel, key)):
                begin = sounding[channel, key].pop(0)
                out.append((begin, time - begin, key, channel == 9))
        at = end
    return division, sorted(out)
