"""Do the notes that musicxml.py has read agree with the MIDI file of the same piece?

Both files were written by MuseScore from the same score, but the MIDI file is a
performance: repeats are played, a trill is many notes, a chord may be broken, and a
grace note takes its time from the note behind it. So a note agrees when the MIDI
file has the same pitch at the same moment; one with such a sign on it may come a
little later, but not after its own end.
"""
from __future__ import annotations

from bisect import bisect_left
from pathlib import Path

from midi import notes_of
from musicxml import QUARTER, Note

NEAR = 3  # of 480 to a quarter: tuplets are rounded in one file and not in the other


def agreement(notes: list[Note], path: str | Path) -> float:
    """The share of these notes that the MIDI file has. They may be any piece of the score: when repeats have been
    played before it, it stands later in the MIDI file."""
    division, played = notes_of(path)
    if not notes:
        return 0.0
    when: dict[int, list[int]] = {}
    for at, _, pitch, _ in played:
        when.setdefault(pitch, []).append(round(at * QUARTER / division))
    first = [n for n in notes if not n.free][:1] or notes[:1]
    # where it can stand: a later one only if the one written here does not fit
    shifts = [0] + [at - first[0].at for at in when.get(first[0].pitch, ()) if at - first[0].at > NEAR]
    best = 0.0
    for shift in shifts:
        best = max(best, sum(_has(when.get(n.pitch, ()), n, shift) for n in notes) / len(notes))
        if best > 0.995:
            break
    return best


def _has(times, note: Note, shift: int) -> bool:
    from_ = note.at + shift
    i = bisect_left(times, from_ - NEAR)
    return i < len(times) and times[i] <= from_ + (max(NEAR, note.long) if note.free else NEAR)
