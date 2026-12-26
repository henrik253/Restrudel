"""From a whole piece to a score of this site: a few bars that belong together, a line for every
hand or instrument, and a tempo. What a score is: app/frontend/src/sketch/README.md.

`opening(piece, start=...)` gives back the score, or a `ValueError` that says why there is none.
"""
from __future__ import annotations

import re
import unicodedata
from statistics import median

from musicxml import QUARTER, Bar, Note, Piece, Staff

MOST_BARS = 16      # as many cycles are read by the page (LONGEST in score.ts)
LEAST_BARS = 4
SECONDS = 26.0      # about so long, longer only when four bars take longer
MOST_LINES = 6


# ---------------------------------------------------------------- tempo

# Beats in a minute that a word means. The first word that is found counts, so the more exact ones come first.
WORDS = [
    (r"prestissimo", 184), (r"presto", 168), (r"vivacissimo", 168), (r"allegro assai|allegro molto|molto allegro", 150),
    (r"allegro (ma )?(non|ne) tr?oppo|allegro moderato", 112), (r"allegro maestoso", 112), (r"allegrissimo", 160),
    (r"vivace|vivo|vif|lebhaft|schnell|rasch", 144), (r"allegretto", 104), (r"allegro|animato|anime|con brio", 126),
    (r"andantino", 84), (r"andante", 76), (r"larghetto", 63), (r"adagietto", 66), (r"adagio", 58),
    (r"largo|lentissimo", 48), (r"lento|lent|langsam|grave", 52), (r"sostenuto|maestoso", 76),
    (r"moderato|modere|massig|comodo", 96), (r"gigue|giga|jig|saltarello|tarantell\w*", 132),
    (r"courante|corrente", 120), (r"gavott?e|bourree|passepied|rigaudon|galop|polka|ecossaise", 126),
    (r"mazurka|scherzo", 144), (r"waltz(es)?|valse|walzer|vals|landler", 156), (r"menuett?o?|minuett?o?|minuet", 116),
    (r"march|marche|marsch|marcia", 108), (r"polonaise", 92), (r"sarabande?", 56), (r"allemande", 72),
    (r"siciliana|sicilienne|siciliano|pastorale", 60), (r"air|aria|arioso", 66),
    (r"nocturne|berceuse|lullaby|wiegenlied|cradle song|elegie|elegy|requiem|lacrimosa|lacrymosa|ave maria", 60),
    (r"tango|habanera", 60), (r"rag|ragtime|two step|cakewalk", 88), (r"choral|chorale|hymn", 76),
]
OTHERWISE = 96  # nobody says anything


def plain(text: str) -> str:
    """Small letters without accents, for comparing."""
    flat = "".join(c for c in unicodedata.normalize("NFKD", text) if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]+", " ", flat.lower()).strip()


def word_tempo(*texts: str) -> int | None:
    for text in texts:
        text = plain(text)
        for pattern, bpm in WORDS:
            if re.search(rf"\b({pattern})\b", text):
                return bpm
    return None


def beat_of(bar: Bar) -> float:
    """Beats in a bar, as the page counts them: 6/8 is counted in two, 3/8 is one and a half quarter notes."""
    if bar.under >= 8 and bar.over > 3 and bar.over % 3 == 0:
        return bar.over / 3
    return bar.over * 4 / bar.under


def _pace(bar: Bar, bpm: int) -> float:
    """A word says how fast the beat is that one conducts. This is what the beat of the page is then."""
    if bar.under <= 2:
        return bpm * 1.6            # half notes, and the page counts quarters
    if bar.under >= 8 and bar.over > 3 and bar.over % 3 == 0:
        return bpm * (0.6 if bpm <= 84 else 0.85)  # slow ones are conducted in eighths
    return bpm * 0.6 if bar.under >= 8 else bpm


def tempo(piece: Piece, start: int, end: int, title: str) -> int:
    """Beats in a minute between two moments: what the score says in numbers, else in words, else what its name means."""
    bar = next(b for b in piece.bars if b.at + b.long > start)
    beat = bar.full / beat_of(bar)
    first = piece.bars[min(2, len(piece.bars) - 1)].at
    words = [t for at, t in piece.words if at <= max(start, first)]
    said = word_tempo(*reversed(words))
    how_long: dict[float, int] = {}
    known = [t for t in piece.tempos if t[0] < end]
    for (at, bpm), after in zip(known, [t[0] for t in known[1:]] + [end]):
        long = min(end, after) - max(start, at)
        if long > 0:
            how_long[bpm] = how_long.get(bpm, 0) + long
    if how_long:
        quarters = max(how_long, key=lambda bpm: how_long[bpm])
        bpm = quarters * QUARTER / beat
        # 120 is what the program writes when nobody has thought about it, and an Adagio is never three times as fast
        idle = quarters == 120 and said and (said <= 84 or said >= 144)
        wrong = said and not 0.33 < bpm / _pace(bar, said) < 3
        if not idle and not wrong:
            return max(20, min(300, round(bpm)))
    said = said or word_tempo(title)
    return round(_pace(bar, said)) if said else OTHERWISE


# ---------------------------------------------------------------- which bars

def moments(piece: Piece) -> list[int]:
    """For every bar: how many things begin in it, counted in every staff by itself."""
    count = [set() for _ in piece.bars]
    i = 0
    for n in piece.notes:
        while i + 1 < len(piece.bars) and piece.bars[i + 1].at <= n.at:
            i += 1
        count[i].add((n.at, n.staff))
    return [len(c) for c in count]


def first_bar(piece: Piece) -> int:
    """Where the music begins: not in empty bars, and not in a long note before the piece."""
    many = moments(piece)
    i = next((i for i, n in enumerate(many) if n), 0)
    while i + LEAST_BARS < len(many):
        if piece.bars[i].long < piece.bars[i].full * 0.9:
            break  # an upbeat has few notes, and that is right
        usual = median(many[i + 1:i + 1 + MOST_BARS])
        if many[i] >= 0.25 * usual or many[i] > 3:
            break
        i += 1
    entry = _entry(piece, i)
    return entry if entry is not None else i


def _entry(piece: Piece, start: int) -> int | None:
    """A song, or a solo with a piano: the bar in which the singer begins, when that is later than one would wait."""
    parts: dict[int, list[int]] = {}
    for k, staff in enumerate(piece.staves):
        parts.setdefault(staff.part, []).append(k)
    keys = [p for p, staves in parts.items() if len(staves) > 1]
    solo = [staves[0] for p, staves in parts.items() if len(staves) == 1 and not piece.staves[staves[0]].drums]
    if len(keys) != 1 or not solo or len(solo) > 4:
        return None
    at = min((n.at for n in piece.notes if n.staff in solo), default=None)
    if at is None:
        return None
    entry = max(i for i, b in enumerate(piece.bars) if b.at <= at)
    if entry <= start:
        return None
    # what comes before in seconds
    before = (at - piece.bars[start].at) / QUARTER * 60 / _quarters(piece, piece.bars[start].at)
    return entry if before > 0.3 * SECONDS else None


def _quarters(piece: Piece, at: int) -> float:
    return next((bpm for when, bpm in reversed(piece.tempos) if when <= at), 100.0)


def window(piece: Piece, start: int, bpm_of) -> tuple[int, int, bool]:
    """From which bar to which (not included), and whether the first one is an upbeat."""
    bars = piece.bars
    upbeat = start + 1 < len(bars) and bars[start].long < bars[start].full * 0.98 and not bars[start].ends
    first = start + 1 if upbeat else start
    meter = (bars[first].over, bars[first].under)
    count, ends = 0, []
    while first + count < len(bars) and count < MOST_BARS - upbeat:
        bar = bars[first + count]
        if (bar.over, bar.under) != meter or bar.long > bar.full:
            break
        short = bar.long < bar.full
        if short and not (bar.ends or first + count == len(bars) - 1):
            break
        count += 1
        after = bars[first + count] if first + count < len(bars) else None
        if bar.ends or after is None or after.starts or (after.over, after.under) != meter:
            ends.append(count)
        if short or (bar.ends == "repeat" and count >= LEAST_BARS):
            break
    if count < LEAST_BARS and not (count >= 2 and first + count >= len(bars)):
        raise ValueError(f"only {count} bars in one meter")
    seconds = bars[first].full / QUARTER * 60 / bpm_of(first, first + count)
    most = min(count, max(LEAST_BARS, int(SECONDS / seconds + 0.5)))
    # up to the last sign that something ends here, if that is not after a few seconds
    good = [n for n in ends if LEAST_BARS <= n <= most and (n * seconds >= 0.3 * SECONDS or n == most)]
    count = good[-1] if good else next((n for n in (16, 12, 8, 4) if n <= most), most)
    return start, first + count, upbeat


# ---------------------------------------------------------------- lines

SOUNDS = (
    ["piano"] * 4 + ["gm_epiano1", "gm_epiano2", "gm_harpsichord", "gm_clavinet"]
    + ["gm_celesta", "gm_glockenspiel", "gm_music_box", "gm_vibraphone", "gm_marimba", "gm_xylophone",
       "gm_tubular_bells", "gm_dulcimer"]
    + ["gm_drawbar_organ", "gm_percussive_organ", "gm_rock_organ", "gm_church_organ", "gm_reed_organ",
       "gm_accordion", "gm_harmonica", "gm_bandoneon"]
    + ["gm_acoustic_guitar_nylon", "gm_acoustic_guitar_steel", "gm_electric_guitar_jazz", "gm_electric_guitar_clean",
       "gm_electric_guitar_muted", "gm_overdriven_guitar", "gm_distortion_guitar", "gm_guitar_harmonics"]
    + ["gm_acoustic_bass", "gm_electric_bass_finger", "gm_electric_bass_pick", "gm_fretless_bass", "gm_slap_bass_1",
       "gm_slap_bass_2", "gm_synth_bass_1", "gm_synth_bass_2"]
    + ["gm_violin", "gm_viola", "gm_cello", "gm_contrabass", "gm_tremolo_strings", "gm_pizzicato_strings",
       "gm_orchestral_harp", "gm_timpani"]
    + ["gm_string_ensemble_1", "gm_string_ensemble_2", "gm_synth_strings_1", "gm_synth_strings_2", "gm_choir_aahs",
       "gm_voice_oohs", "gm_synth_choir", "gm_orchestra_hit"]
    + ["gm_trumpet", "gm_trombone", "gm_tuba", "gm_muted_trumpet", "gm_french_horn", "gm_brass_section",
       "gm_synth_brass_1", "gm_synth_brass_2"]
    + ["gm_soprano_sax", "gm_alto_sax", "gm_tenor_sax", "gm_baritone_sax", "gm_oboe", "gm_english_horn", "gm_bassoon",
       "gm_clarinet"]
    + ["gm_piccolo", "gm_flute", "gm_recorder", "gm_pan_flute", "gm_blown_bottle", "gm_shakuhachi", "gm_whistle",
       "gm_ocarina"]
)
FOLK = {104: "gm_sitar", 105: "gm_banjo", 106: "gm_shamisen", 107: "gm_koto", 108: "gm_kalimba", 109: "gm_bagpipe",
        110: "gm_fiddle", 111: "gm_shanai", 112: "gm_tinkle_bell", 114: "gm_steel_drums"}

NAMES = {
    "piano": "piano", "gm_epiano1": "electric piano", "gm_epiano2": "electric piano", "gm_drawbar_organ": "organ",
    "gm_percussive_organ": "organ", "gm_rock_organ": "organ", "gm_church_organ": "organ", "gm_reed_organ": "organ",
    "gm_acoustic_guitar_nylon": "guitar", "gm_acoustic_guitar_steel": "guitar", "gm_electric_guitar_jazz": "guitar",
    "gm_electric_guitar_clean": "guitar", "gm_electric_guitar_muted": "guitar", "gm_overdriven_guitar": "guitar",
    "gm_distortion_guitar": "guitar", "gm_guitar_harmonics": "guitar", "gm_acoustic_bass": "bass",
    "gm_electric_bass_finger": "bass", "gm_electric_bass_pick": "bass", "gm_fretless_bass": "bass",
    "gm_slap_bass_1": "bass", "gm_slap_bass_2": "bass", "gm_synth_bass_1": "bass", "gm_synth_bass_2": "bass",
    "gm_contrabass": "double bass", "gm_tremolo_strings": "strings", "gm_pizzicato_strings": "plucked strings",
    "gm_orchestral_harp": "harp", "gm_string_ensemble_1": "strings", "gm_string_ensemble_2": "strings",
    "gm_synth_strings_1": "strings", "gm_synth_strings_2": "strings", "gm_choir_aahs": "voice", "gm_voice_oohs": "voice",
    "gm_synth_choir": "voice", "gm_orchestra_hit": "orchestra", "gm_french_horn": "horn", "gm_muted_trumpet": "trumpet",
    "gm_brass_section": "brass", "gm_synth_brass_1": "brass", "gm_synth_brass_2": "brass",
    "gm_soprano_sax": "saxophone", "gm_alto_sax": "saxophone", "gm_tenor_sax": "saxophone",
    "gm_baritone_sax": "saxophone", "gm_blown_bottle": "bottle", "gm_tubular_bells": "bells", "gm_fiddle": "violin",
}
SINGERS = [
    ("soprano", r"s\d?|sop|sopr\w*|cantus|canto|superius|discant\w*|treble|descant"),
    ("alto", r"a\d?|alt|alto\w*|altus|contralto|alti|mezzo\w*"),
    ("tenor", r"t\d?|ten|tenor\w*"),
    ("bass", r"b\d?|bas|bass|basso|basses|bassus|bassi|baritone?|baryton|bar"),
]
STRINGS = [("violin", r"violin\w*|vln|vl|vn|geige|violon"), ("viola", r"viola|viole|vla|bratsche|alto"),
           ("cello", r"violoncell\w*|cello\w*|vc|vlc"), ("double bass", r"contrabass\w*|double bass|kontrabass|cb|db|bassi?|violone")]
FAMILY = {"flute": "woodwinds", "piccolo": "woodwinds", "recorder": "woodwinds", "oboe": "woodwinds",
          "english horn": "woodwinds", "clarinet": "woodwinds", "bassoon": "woodwinds", "saxophone": "woodwinds",
          "horn": "brass", "trumpet": "brass", "trombone": "brass", "tuba": "brass", "brass": "brass",
          "violin": "strings", "viola": "strings", "cello": "low strings", "double bass": "low strings",
          "strings": "strings", "plucked strings": "strings"}


def sound_of(program: int) -> str:
    return SOUNDS[program] if program < len(SOUNDS) else FOLK.get(program, "piano")


def name_of(staff: Staff, sound: str) -> str:
    """A plain English name; the file may have it in any language."""
    if staff.of > 1 and sound not in ("gm_choir_aahs", "gm_voice_oohs", "gm_synth_choir"):
        if staff.of == 2:
            return ("right hand", "left hand")[staff.number]
        if staff.of == 3 and "organ" in sound:
            return ("right hand", "left hand", "pedal")[staff.number]
        return "right hand" if staff.number == 0 else "left hand" if staff.number == staff.of - 1 else "middle"
    if staff.of > 1:
        return ("upper voices", "lower voices")[min(1, staff.number)]
    own = plain(staff.name)
    sung = "choir" in sound or "voice" in sound or sound == "piano" or "organ" in sound or "strings" in sound
    for name, pattern in SINGERS if sung else []:
        if re.match(rf"({pattern})\b", own):
            return name
    if "strings" in sound or "string_ensemble" in sound:
        for name, pattern in STRINGS:
            if re.match(rf"({pattern})\b", own):
                return name
    return NAMES.get(sound, sound.removeprefix("gm_").replace("_", " "))


class Line:
    def __init__(self, name: str, sound: str, notes: list[Note]) -> None:
        self.name, self.sound, self.notes = name, sound, notes

    @property
    def high(self) -> float:
        return sum(n.pitch for n in self.notes) / len(self.notes)


def lines_of(piece: Piece, notes: list[Note]) -> list[Line]:
    """One line for every staff that sounds in these bars; at most six."""
    lines = []
    for k, staff in enumerate(piece.staves):
        mine = [n for n in notes if n.staff == k]
        if not mine:
            continue
        if staff.drums:
            lines.append(Line("drums", "", mine))
            continue
        sound = sound_of(staff.program)
        lines.append(Line(name_of(staff, sound), sound, mine))
    tuned = [x for x in lines if x.sound]
    if len(lines) > MOST_LINES:
        lines = [x for x in lines if not x.sound] + _without_doubles(tuned)
    for key in (lambda x: (x.name, x.sound), lambda x: FAMILY.get(x.name, x.name)):
        while len(lines) > MOST_LINES:
            pair = _pair(lines, key)
            if not pair:
                break
            a, b = pair
            lines[a] = _joined(lines[a], lines[b], key(lines[a]))
            del lines[b]
    if len(lines) > MOST_LINES:
        raise ValueError(f"{len(lines)} lines")
    _number(lines)
    return lines


def _without_doubles(lines: list[Line]) -> list[Line]:
    """An instrument that plays the same as another one, also in another octave, is left out."""
    keep: list[tuple[Line, set]] = []
    for line in lines:
        mine = {(n.at, n.pitch % 12) for n in line.notes}
        if not any(len(mine & other) >= 0.85 * max(len(mine), len(other)) for _, other in keep):
            keep.append((line, mine))
    return [line for line, _ in keep]


def _pair(lines: list[Line], key) -> tuple[int, int] | None:
    """The two lines of one kind that together have the fewest notes."""
    pairs = [(len(a.notes) + len(b.notes), i, j) for i, a in enumerate(lines) for j, b in enumerate(lines)
             if i < j and a.sound and b.sound and key(a) == key(b)]
    return min(pairs)[1:] if pairs else None


def _joined(a: Line, b: Line, key) -> Line:
    name = key if isinstance(key, str) else a.name
    sound = a.sound if a.sound == b.sound else {"woodwinds": "gm_clarinet", "brass": "gm_brass_section",
                                                "strings": "gm_string_ensemble_1",
                                                "low strings": "gm_string_ensemble_1"}.get(name, a.sound)
    return Line(name, sound, sorted(a.notes + b.notes, key=lambda n: (n.at, n.pitch)))


def _number(lines: list[Line]) -> None:
    """violin, violin -> violin 1, violin 2"""
    for name in {x.name for x in lines}:
        same = [x for x in lines if x.name == name]
        if len(same) > 1:
            for k, x in enumerate(same, 1):
                x.name = f"{name} {k}"


# ---------------------------------------------------------------- the score

# the keys of the General MIDI drum kit, as the page names them (score.ts)
DRUMS = {35: -1, 36: -1, 38: -2, 40: -2, 42: -3, 44: -3, 46: -4, 39: -5, 37: -6, 41: -7, 43: -7, 45: -7, 47: -7,
         48: -7, 50: -7, 49: -8, 51: -8, 52: -8, 53: -8, 55: -8, 57: -8, 59: -8}


def loudness(velocity: int) -> int:
    """1 to 100. The steps between soft and loud are smaller than on paper: here they only colour the drawing and say
    which line steps back."""
    return round(35 + 60 * velocity / 127)


def opening(piece: Piece, start: str = "", title: str = "", bars: int = 0) -> dict:
    """The score, and what one may want to know about it. start: the number of a bar, counted from 1, the upbeat not
    counted; "4:3.5" begins in bar 4 on beat three and a half, and what comes before is not played. bars: how many,
    if somebody has decided it."""
    if not piece.notes:
        raise ValueError("no notes")
    offset = 1 if piece.bars[0].long < piece.bars[0].full * 0.98 and len(piece.bars) > 1 else 0
    skip = 0
    if start:
        number, _, beat = start.partition(":")
        a = int(number) - 1 + offset if int(number) else 0
        skip = round((float(beat or 1) - 1) * QUARTER * 4 / piece.bars[a].under)
    else:
        a = first_bar(piece)

    def quarters(i: int, j: int) -> float:
        bar = piece.bars[i]
        return tempo(piece, bar.at, piece.bars[j - 1].at + 1, title) * (bar.full / beat_of(bar)) / QUARTER

    for tried in range(12):
        try:
            a, b, upbeat = window(piece, a, quarters)
            break
        except ValueError:
            # another meter, or a short passage before the piece: go on behind it
            if start or tried == 11 or a + 1 >= len(piece.bars):
                raise
            a += 1
    first = a + 1 if upbeat else a
    if bars:
        b = min(len(piece.bars), a + bars)
    main = piece.bars[first]
    beat = beat_of(main)
    unit = main.full / beat                    # ticks in a beat of the page
    begin = main.at - main.full if upbeat else main.at
    count = b - first + upbeat
    end = begin + count * main.full
    real = min(end, piece.bars[b - 1].at + piece.bars[b - 1].long)
    notes = [n for n in piece.notes if begin + skip <= n.at < real and n.at >= piece.bars[a].at]
    if len(notes) < 8:
        raise ValueError(f"only {len(notes)} notes")
    lines = lines_of(piece, notes)
    out, taken = [], {}
    for k, line in enumerate(lines):
        for n in line.notes:
            at, long = round((n.at - begin) / unit * 100), max(1, round((min(n.at + n.long, end) - n.at) / unit * 100))
            pitch = DRUMS.get(n.pitch, -6) if n.drum else n.pitch
            key = (at, pitch, k)
            if key in taken:  # two voices on one key
                taken[key][1] = max(taken[key][1], long)
                continue
            taken[key] = note = [at, long, pitch, loudness(n.loud), k]
            out.append(note)
    out.sort(key=lambda n: (n[0], n[2], n[4]))
    fifths, mode = main.fifths, main.mode
    return {
        "bars": count, "beat": beat, "bpm": tempo(piece, main.at, piece.bars[b - 1].at + 1, title),
        "meter": f"{main.over}/{main.under}", "fifths": fifths, "mode": mode, "from": a + 1 - offset, "of": len(piece.bars),
        "upbeat": bool(upbeat or skip), "lines": [{"name": x.name, "sound": x.sound} for x in lines], "notes": out,
        "chosen": notes,
    }
