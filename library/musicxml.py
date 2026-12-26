"""Reads a MusicXML file: what sounds, when, and in which hand or instrument.

`read(path)` gives back a `Piece`. Nothing is chosen here and nothing is made
simpler, except this:

- Pitches are the ones that sound: a clarinet in B flat is written a whole tone
  higher than it sounds.
- Tied notes are one note.
- Grace notes are left out, and a trill or a tremolo is its plain note.
- Notes that are not printed are left out. They are tricks for the playback: a chord
  broken by hand, a drum roll, a note without sound that keeps the time. But when most
  of a staff is hidden, it is an instrument that shall only be heard: `doubt`.

All times are whole numbers, 480 to a quarter note. Every bar begins where the one
before it ends, in the order of the pages: a repeat is written down, not played.

A staff of a part is a line of its own. A piano has two, one for each hand. When a
hand reaches over to the other staff, its notes are printed there; the number of the
voice still says whose they are: MuseScore, which wrote all files of PDMX, gives
voices 1 to 4 to the first staff, 5 to 8 to the second, and so on. Files of other
programs have no such rule, there the staff counts.
"""
from __future__ import annotations

import re
import xml.etree.ElementTree as ET
import zipfile
from collections import Counter
from dataclasses import dataclass, field, replace
from fractions import Fraction
from pathlib import Path

QUARTER = 480
STEPS = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
LENGTHS = {"breve": 1920 * 2, "whole": 1920, "half": 960, "quarter": 480, "eighth": 240, "16th": 120, "32nd": 60,
           "64th": 30, "128th": 15}
# signs that let a player begin a note a little later, or play more than one
FREE = {"arpeggiate", "trill-mark", "turn", "inverted-turn", "delayed-turn", "mordent", "inverted-mordent",
        "schleifer", "tremolo", "shake", "wavy-line", "glissando", "slide"}
LOUD = 80  # MIDI velocity of a note when the score says nothing (mf)


@dataclass
class Staff:
    """One staff of one part: a hand, or an instrument."""

    part: int
    name: str        # as the file has it: "Violin I", "Piano"
    of: int          # how many staves the part has
    number: int      # which of them this one is, from 0
    program: int     # General MIDI, from 0
    drums: bool = False


@dataclass
class Note:
    at: int
    long: int
    pitch: int       # MIDI number; for a drum the key of the General MIDI kit
    staff: int       # number in Piece.staves
    voice: int
    loud: int = LOUD
    drum: bool = False
    free: bool = False  # a grace note before it, a trill, a broken chord: nobody plays it exactly here
    doubt: bool = False  # hidden in print, or the end of a tie that has no beginning: does it sound? See compare.py


@dataclass
class Bar:
    at: int
    long: int        # how long it really is
    over: int = 4    # the meter
    under: int = 4
    fifths: int = 0  # the key: sharps, or flats below zero
    mode: str = ""   # "major", "minor", or nothing
    starts: bool = False  # a repeat begins here
    ends: str = ""   # "repeat", "double", "final": what stands at its end

    @property
    def full(self) -> int:
        """How long it should be."""
        return self.over * 4 * QUARTER // self.under


@dataclass
class Piece:
    title: str = ""
    credits: dict[str, list[str]] = field(default_factory=dict)
    rights: list[str] = field(default_factory=list)  # what the file itself says about them
    measures: int = 0  # bars as they are written; `bars` counts them as one would hear them
    staves: list[Staff] = field(default_factory=list)
    bars: list[Bar] = field(default_factory=list)
    notes: list[Note] = field(default_factory=list)
    tempos: list[tuple[int, float]] = field(default_factory=list)  # (when, quarters in a minute)
    words: list[tuple[int, str]] = field(default_factory=list)     # (when, text above the staff)


def root_of(path: str | Path) -> ET.Element:
    """The XML of a file, packed (.mxl) or not."""
    data = Path(path).read_bytes()
    if data[:2] == b"PK":
        with zipfile.ZipFile(path) as pack:
            names = [n for n in pack.namelist() if not n.startswith("META-INF")]
            data = pack.read(next(n for n in names if n.endswith((".xml", ".musicxml"))))
    return ET.fromstring(data)


def _number(text: str | None, other: float = 0) -> float:
    try:
        return float(text)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return other


def _whole(text: str | None, other: int = 0) -> int:
    return int(_number(text, other))


class _Part:
    """What is true at the place where one is reading: every part has its own."""

    def __init__(self) -> None:
        self.divisions = 1
        self.shift = 0      # half tones from the written to the sounding pitch
        self.loud = LOUD
        self.staves = 1

    def ticks(self, e: ET.Element) -> Fraction:
        """How long a note, a rest or a step in the file is. The number in the file is a whole one. Seven notes in the
        time of four do not fit into whole numbers, but the kind of note says how long they are."""
        long = Fraction(_whole(e.findtext("duration")) * QUARTER, self.divisions)
        change = e.find("time-modification")
        if change is not None and e.findtext("type") in LENGTHS:
            dots = len(e.findall("dot"))
            exact = Fraction(LENGTHS[e.findtext("type")] * (2 ** (dots + 1) - 1), 2 ** dots) * Fraction(
                _whole(change.findtext("normal-notes"), 1) or 1, _whole(change.findtext("actual-notes"), 1) or 1)
            if abs(exact - long) * self.divisions <= 1.5 * QUARTER:
                return exact
        return long


def read(path: str | Path) -> Piece:
    return understand(root_of(path))


def understand(root: ET.Element) -> Piece:
    piece = Piece(title=(root.findtext("work/work-title") or root.findtext("movement-title") or "").strip())
    for credit in root.iter("credit"):
        kind = (credit.findtext("credit-type") or "other").strip()
        text = " ".join(" ".join(w.itertext()) for w in credit.findall("credit-words"))
        if text.strip():
            piece.credits.setdefault(kind, []).append(re.sub(r"\s+", " ", text).strip())
    piece.rights = [re.sub(r"\s+", " ", e.text).strip() for e in root.iter("rights") if e.text]

    heads = {p.get("id"): p for p in root.iter("score-part")}
    by_voice = any("MuseScore" in (x.text or "") for x in root.iter("software"))
    measures: list[dict] = []   # per bar: how long, and what stands on its bar lines
    found: list[tuple[int, int, Note, bool, bool]] = []  # bar, moment in it, note, tied to the one before, to the next
    hidden: Counter[int] = Counter()  # per staff: notes that are not printed, less those that are
    broken: set[tuple[int, int, Fraction]] = set()  # chords that are played one tone after the other, in both hands
    tempos: list[tuple[int, int, float]] = []
    words: list[tuple[int, int, str]] = []
    for part_number, part in enumerate(root.findall("part")):
        head = heads.get(part.get("id"))
        name, programs, keys = _instruments(head)
        now = _Part()
        first = len(piece.staves)
        highest = 0  # staff
        graces: set[int] = set()  # voices with a grace note just before
        after: set[int] = set()   # and those that have had their note since
        for i, measure in enumerate(part.findall("measure")):
            while len(measures) <= i:
                measures.append({"long": 0})
            bar = measures[i]
            at = begin = Fraction(0)
            for e in measure:
                if e.tag == "note":
                    if e.find("grace") is not None:
                        voice = _whole(e.findtext("voice"), 1)
                        graces.add(voice)
                        after.discard(voice)
                        continue
                    long = now.ticks(e)
                    if e.find("chord") is None:
                        graces -= after
                        after = set()
                        begin = at
                        at += long
                    if e.find("rest") is not None or long <= 0:
                        continue
                    voice = _whole(e.findtext("voice"), 1)
                    staff = max(0, (voice - 1) // 4)
                    if not by_voice or staff >= now.staves:
                        staff = max(0, _whole(e.findtext("staff"), 1) - 1)
                    highest = max(highest, staff)
                    pitch, drum = _pitch(e, now.shift, keys)
                    if pitch is None:
                        continue
                    ties = {t.get("type") for t in e.findall("tie")}
                    own = e.get("dynamics")
                    loud = _velocity(own) if own else now.loud
                    signs = {x.tag for n in e.findall("notations") for x in n.iter()}
                    if "arpeggiate" in signs:
                        broken.add((part_number, i, max(begin, 0)))
                    note = Note(0, long, pitch, first + staff, voice, loud, drum, voice in graces or bool(signs & FREE),
                                e.get("print-object") == "no")
                    hidden[first + staff] += (1 if note.doubt else -1)
                    found.append((i, max(begin, 0), note, "stop" in ties, "start" in ties))
                    after.add(voice)
                elif e.tag == "backup":
                    at -= now.ticks(e)
                elif e.tag == "forward":
                    at += now.ticks(e)
                elif e.tag == "attributes":
                    _attributes(e, now, bar)
                elif e.tag == "direction":
                    off = round(_number(e.findtext("offset")) * QUARTER / now.divisions)
                    sound = e.find("sound")
                    if sound is not None:
                        if sound.get("tempo"):
                            tempos.append((i, at + off, _number(sound.get("tempo"))))
                        if sound.get("dynamics"):
                            now.loud = _velocity(sound.get("dynamics"))
                    for w in e.iter("words"):
                        if (w.text or "").strip():
                            words.append((i, at + off, re.sub(r"\s+", " ", w.text or "").strip()))
                elif e.tag == "sound":
                    if e.get("tempo"):
                        tempos.append((i, at, _number(e.get("tempo"))))
                elif e.tag == "barline":
                    _barline(e, bar)
            # whatever happened in between: at the end of a bar the file is at its end
            bar["long"] = max(bar["long"], at)
        for number in range(max(now.staves, highest + 1)):
            piece.staves.append(Staff(part_number, name, max(now.staves, highest + 1), number, programs[0] if programs else 0))

    piece.measures = len(measures)
    _place(piece, measures)
    # of two at the same moment the later one counts; 450 quarter notes in a minute is a slip of the finger
    piece.tempos = sorted({piece.bars[i].at + round(at): bpm for i, at, bpm in tempos if 15 <= bpm <= 400}.items())
    piece.words = sorted(((piece.bars[i].at + round(at), text) for i, at, text in words), key=lambda w: w[0])
    for i, at, note, *_ in found:
        note.free = note.free or (piece.staves[note.staff].part, i, at) in broken
    _join(piece, [x for x in found if not x[2].doubt or hidden[x[2].staff] > 0])
    piece.bars = _regular(piece.bars)
    for staff in piece.staves:
        mine = [n for n in piece.notes if piece.staves[n.staff] is staff]
        staff.drums = bool(mine) and all(n.drum for n in mine)
    return piece


def _instruments(head: ET.Element | None) -> tuple[str, list[int], dict[str, int]]:
    """Name, General MIDI programs, and for a drum kit the key of every instrument in it."""
    if head is None:
        return "", [], {}
    keys, programs = {}, []
    for m in head.findall("midi-instrument"):
        programs.append(_whole(m.findtext("midi-program"), 1) - 1)
        if m.findtext("midi-unpitched"):
            keys[m.get("id") or ""] = _whole(m.findtext("midi-unpitched")) - 1
    return re.sub(r"\s+", " ", head.findtext("part-name") or "").strip(), programs, keys


def _pitch(e: ET.Element, shift: int, keys: dict[str, int]) -> tuple[int | None, bool]:
    p = e.find("pitch")
    if p is not None:
        step = STEPS.get((p.findtext("step") or "").strip())
        if step is None:
            return None, False
        return 12 * (_whole(p.findtext("octave"), 4) + 1) + step + round(_number(p.findtext("alter"))) + shift, False
    if e.find("unpitched") is not None:
        which = e.find("instrument")
        return keys.get(which.get("id") if which is not None else "", 37), True
    return None, False


def _velocity(percent: str | None) -> int:
    """MusicXML counts loudness in hundredths of a MIDI velocity of 90."""
    return max(1, min(127, round(_number(percent, 89) * 0.9)))


def _attributes(e: ET.Element, now: _Part, bar: dict) -> None:
    if e.findtext("divisions"):
        now.divisions = max(1, _whole(e.findtext("divisions"), 1))
    if e.findtext("staves"):
        now.staves = max(1, _whole(e.findtext("staves"), 1))
    t = e.find("transpose")
    if t is not None:
        now.shift = _whole(t.findtext("chromatic")) + 12 * _whole(t.findtext("octave-change"))
    time = e.find("time")
    if time is not None and time.findtext("beats"):
        over = sum(_whole(x) for x in re.findall(r"\d+", time.findtext("beats") or ""))
        bar.setdefault("time", (over or 4, _whole(time.findtext("beat-type"), 4) or 4))
    key = e.find("key")
    # a transposing part has another key on paper: the one of a part that sounds as written counts
    if key is not None and key.findtext("fifths") is not None:
        right = now.shift % 12 == 0
        if "key" not in bar or (right and not bar["key"][2]):
            bar["key"] = (_whole(key.findtext("fifths")), (key.findtext("mode") or "").strip(), right, now.shift)


def _barline(e: ET.Element, bar: dict) -> None:
    repeat = e.find("repeat")
    turn = repeat.get("direction") if repeat is not None else ""
    style = e.findtext("bar-style") or ""
    if e.get("location") == "left":
        bar["starts"] = bar.get("starts") or turn == "forward"
        return
    ending = e.find("ending")
    first = ending is not None and ending.get("type") == "stop" and (ending.get("number") or "").startswith("1")
    # behind the bars for the first time one goes back, also when somebody has forgotten the sign
    if turn == "backward" or first:
        bar["ends"] = "repeat"
    elif style in ("light-light", "light-heavy", "heavy-light", "heavy-heavy") and bar.get("ends") != "repeat":
        bar["ends"] = "double" if style == "light-light" else "final"


def _place(piece: Piece, measures: list[dict]) -> None:
    """Puts the bars one after another."""
    at, meter, key = 0, (4, 4), (0, "")
    for m in measures:
        meter = m.get("time", meter)
        if "key" in m:
            fifths, mode, right, shift = m["key"]
            key = (fifths if right else _sounding(fifths, shift), mode)
        bar = Bar(at, round(m["long"]), *meter, *key, starts=bool(m.get("starts")), ends=m.get("ends", ""))
        if not bar.long or abs(bar.long - bar.full) < 8:
            bar.long = bar.full
        piece.bars.append(bar)
        at += bar.long


def _regular(bars: list[Bar]) -> list[Bar]:
    """Bars as one would count them. Old music is often written with a line after every second bar only; and sometimes
    the signature says 4/4 while three quarters stand in nearly every bar."""
    usual = Counter((b.over, b.under, b.long) for b in bars if b.long)
    (over, under, long), often = usual.most_common(1)[0] if usual else ((4, 4, 0), 0)
    unit = 4 * QUARTER // under
    if (over, long) == (over, unit):  # one half note in a bar: two quarters
        unit //= 2
        for b in bars:
            if b.long == long and (b.over, b.under) == (over, under):
                b.over, b.under = 2, 2 * under
    elif often >= 0.6 * len(bars) and long < over * unit and long % unit == 0:
        for b in bars:
            if (b.over, b.under, b.long) == (over, under, long):
                b.over = long // unit
    out = []
    for b in bars:
        many = b.long // b.full if b.long % b.full == 0 and b.long <= 8 * b.full else 1
        for k in range(max(1, many)):
            out.append(replace(b, at=b.at + k * b.full, long=b.long // max(1, many), starts=b.starts and not k,
                               ends=b.ends if k == max(1, many) - 1 else ""))
    return out


def _sounding(fifths: int, shift: int) -> int:
    """The key that sounds when one with so many sharps is written and everything sounds `shift` half tones higher."""
    k = (fifths + 7 * shift) % 12
    return k - 12 if k > 6 else k


def _join(piece: Piece, found: list[tuple[int, int, Note, bool, bool]]) -> None:
    """Moments in the whole piece instead of the bar; tied notes become one."""
    held: dict[tuple[int, int], list[Note]] = {}
    for i, at, note, back, on in found:
        note.at, note.long = piece.bars[i].at + round(at), max(1, round(note.long))
        key = (piece.staves[note.staff].part, note.pitch)
        before = None
        if back:
            # the voice may change under a tie; the one that ends here is the right one
            waiting = [n for n in held.get(key, []) if abs(n.at + n.long - note.at) <= 1]
            before = next((n for n in waiting if n.voice == note.voice), waiting[0] if waiting else None)
        if before is not None:
            before.long = note.at + note.long - before.at
            if not on:
                held[key].remove(before)
            continue
        note.doubt = note.doubt or back
        piece.notes.append(note)
        if on:
            held.setdefault(key, []).append(note)
    piece.notes.sort(key=lambda n: (n.at, n.pitch, n.staff))
