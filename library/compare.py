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
from musicxml import QUARTER, Note, Piece

NEAR = 3  # of 480 to a quarter: tuplets are rounded in one file and not in the other


class Played:
    """The MIDI file of a piece: for every pitch the moments at which it begins."""

    def __init__(self, path: str | Path) -> None:
        division, notes = notes_of(path)
        self.when: dict[int, list[int]] = {}
        for at, _, pitch, _ in notes:
            self.when.setdefault(pitch, []).append(round(at * QUARTER / division))

    def has(self, note: Note, later: int = 0, higher: int = 0) -> bool:
        times = self.when.get(note.pitch + higher, ())
        at = note.at + later
        i = bisect_left(times, at - NEAR)
        return i < len(times) and times[i] <= at + (max(NEAR, note.long) if note.free else NEAR)

    def agreement(self, notes: list[Note]) -> tuple[float, float]:
        """The share of these notes that the MIDI file has, and the share that it has when a note may also come up to a
        quarter of a beat too early or too late: behind an ornament, or in a broken chord that is over on the beat. The
        notes may be any passage of the score: when repeats have been played before it, it stands later in the MIDI
        file."""
        if not notes:
            return 0.0, 0.0
        first = next((n for n in notes if not n.free), notes[0])
        later = [at - first.at for at in self.when.get(first.pitch, ()) if at - first.at > NEAR]
        best, there = 0.0, 0
        for shift in [0, *later]:
            share = sum(self.has(n, shift) for n in notes) / len(notes)
            if share > best:
                best, there = share, shift
            if best > 0.995:
                break
        return best, sum(self.has(n, there) or self._about(n, there) for n in notes) / len(notes)

    def _about(self, note: Note, later: int) -> bool:
        times = self.when.get(note.pitch, ())
        i = bisect_left(times, note.at + later - QUARTER // 4)
        return i < len(times) and times[i] <= note.at + later + QUARTER // 4


def set_octaves(piece: Piece, played: Played) -> int:
    """The part of a tenor is often written an octave higher than it sounds, and only the playback knows that. Puts such
    staves where they sound, and says how many there were."""
    changed = 0
    for k, _ in enumerate(piece.staves):
        mine = [n for n in piece.notes if n.staff == k]
        some = [n for n in mine if not n.free and not n.drum][:60]
        if not some or sum(played.has(n) for n in some) >= 0.5 * len(some):
            continue
        for higher in (-12, 12, -24, 24):
            if sum(played.has(n, higher=higher) for n in some) >= 0.9 * len(some):
                for n in mine:
                    n.pitch += higher
                changed += 1
                break
    return changed


def settle(piece: Piece, played: Played) -> None:
    """Hidden notes, and ends of ties that have no beginning: they stay if the MIDI file has them. Behind the first
    repeat it is not known where to look: there the staff does as it did before."""
    end = next((b.at + b.long for b in piece.bars if b.ends == "repeat"), piece.bars[-1].at + piece.bars[-1].long)
    sound: dict[int, list[bool]] = {}
    for n in piece.notes:
        if n.doubt and n.at < end:
            sound.setdefault(n.staff, []).append(played.has(n))
    piece.notes = [n for n in piece.notes if not n.doubt or (
        played.has(n) if n.at < end else sum(sound.get(n.staff, [False])) > 0.5 * len(sound.get(n.staff, [False])))]
